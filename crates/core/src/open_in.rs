//! Opening a result of the project in a program of the user's own: a 3MF in Bambu
//! Studio, a sketch in the Arduino IDE, a STEP file in Autodesk Fusion. The page
//! names the program and the result, never a path. openform looks for the program
//! where its installer puts it, and asks before it starts it.
//!
//! - Bambu Studio and the Arduino IDE take the file as their argument.
//! - Fusion takes a `fusion360://` link, which the system hands to it:
//!   <https://help.autodesk.com/cloudhelp/ENU/Fusion-360-API/files/OpeningFilesFromWebPage_UM.htm>

use std::env;
use std::ffi::OsString;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::Context;
use openform_contracts::id::ProjectId;
use openform_gate::Wanted;
use openform_processes::{Environment, Program};
use sha2::{Digest as _, Sha256};

use crate::handler::Core;
use openform_contracts::project::Access;

/// The longest sketch file that openform copies.
const LONGEST: u64 = 2 * 1024 * 1024;
/// Where openform notes what it put into a copy of a sketch, to know later
/// whether somebody has changed it.
const NOTE: &str = ".openform-copy";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum App {
    Bambu,
    Arduino,
    Fusion,
}

const APPS: [App; 3] = [App::Bambu, App::Arduino, App::Fusion];

impl App {
    fn id(self) -> &'static str {
        match self {
            Self::Bambu => "bambu",
            Self::Arduino => "arduino",
            Self::Fusion => "fusion",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Bambu => "Bambu Studio",
            Self::Arduino => "Arduino IDE",
            Self::Fusion => "Autodesk Fusion",
        }
    }

    /// The maker's own page to get it from.
    fn page(self) -> &'static str {
        match self {
            Self::Bambu => "https://bambulab.com/en/download/studio",
            Self::Arduino => "https://www.arduino.cc/en/software/",
            Self::Fusion => "https://www.autodesk.com/products/fusion-360/personal",
        }
    }

    fn takes(self) -> &'static str {
        match self {
            Self::Bambu => ".3mf",
            Self::Arduino => ".ino",
            Self::Fusion => ".step",
        }
    }
}

/// Where to get a program, by the name the page uses for it: one that takes a file,
/// or an AI program by its short name.
pub fn page_of(id: &str) -> Option<&'static str> {
    let app = APPS.into_iter().find(|app| app.id() == id);
    app.map(App::page).or(match id {
        "claude" => Some("https://code.claude.com/docs/en/setup"),
        "codex" => Some("https://developers.openai.com/codex/cli"),
        "opencode" => Some("https://opencode.ai/download"),
        "gemini" => Some("https://antigravity.google/docs/cli"),
        "grok" => Some("https://x.ai/cli"),
        _ => None,
    })
}

/// The programs that are on this computer, by the names the page uses, and where
/// each is.
pub fn found() -> Vec<(&'static str, PathBuf)> {
    let env = |name: &str| env::var_os(name);
    let here = APPS
        .into_iter()
        .filter_map(|app| Some((app.id(), find(app, &env)?)));
    here.collect()
}

/// Where the program is, where its installer usually puts it.
fn find(app: App, env: &dyn Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    let under = |name: &str, rest: &[&str]| {
        let mut path = PathBuf::from(env(name)?);
        path.extend(rest);
        path.is_absolute().then_some(path)
    };
    let fixed = |path: &str| Some(PathBuf::from(path));
    let places: Vec<Option<PathBuf>> = if cfg!(windows) {
        match app {
            App::Bambu => vec![under("ProgramFiles", &["Bambu Studio", "bambu-studio.exe"])],
            App::Arduino => vec![
                under(
                    "LOCALAPPDATA",
                    &["Programs", "Arduino IDE", "Arduino IDE.exe"],
                ),
                under("ProgramFiles", &["Arduino IDE", "Arduino IDE.exe"]),
            ],
            // Each version of Fusion is in a folder of its own with a long name.
            App::Fusion => ["LOCALAPPDATA", "ProgramFiles"]
                .iter()
                .filter_map(|v| under(v, &["Autodesk", "webdeploy", "production"]))
                .filter_map(|folder| fs::read_dir(folder).ok())
                .flat_map(|all| all.flatten())
                .map(|one| Some(one.path().join("FusionLauncher.exe")))
                .collect(),
        }
    } else if cfg!(target_os = "macos") {
        let apps = |rest: &str| {
            [
                fixed(&format!("/Applications/{rest}")),
                under("HOME", &["Applications", rest]),
            ]
        };
        match app {
            App::Bambu => apps("BambuStudio.app/Contents/MacOS/BambuStudio").into(),
            App::Arduino => apps("Arduino IDE.app/Contents/MacOS/Arduino IDE").into(),
            App::Fusion => apps("Autodesk Fusion.app")
                .into_iter()
                .chain(apps("Autodesk Fusion 360.app"))
                .collect(),
        }
    } else {
        match app {
            App::Bambu => vec![
                fixed("/usr/bin/bambu-studio"),
                fixed("/var/lib/flatpak/exports/bin/com.bambulab.BambuStudio"),
            ],
            App::Arduino => vec![
                fixed("/usr/bin/arduino-ide"),
                fixed("/var/lib/flatpak/exports/bin/cc.arduino.IDE2"),
            ],
            // Autodesk has no Fusion for Linux.
            App::Fusion => vec![],
        }
    };
    places.into_iter().flatten().find(|path| path.exists())
}

/// What to start so that the program opens the file.
fn start_of(app: App, at: &Path, file: &Path) -> Option<Program> {
    let (path, args) = match app {
        App::Bambu | App::Arduino => (at.to_owned(), vec![file.as_os_str().to_owned()]),
        App::Fusion => {
            let link = fusion_link(file.to_str()?);
            if cfg!(windows) {
                let system = PathBuf::from(env::var_os("SystemRoot")?).join("System32");
                let args = vec!["url.dll,FileProtocolHandler".into(), link.into()];
                (system.join("rundll32.exe"), args)
            } else {
                (PathBuf::from("/usr/bin/open"), vec![link.into()])
            }
        }
    };
    // Not the project's folder, where a file could stand in for one of the program's.
    let folder = path.parent()?.to_owned();
    Some(Program {
        path,
        args,
        folder,
        environment: Environment::clean(),
    })
}

fn fusion_link(file: &str) -> String {
    let mut link = String::from("fusion360://host/?command=open&file=");
    for byte in file.replace('\\', "/").bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            link.push(byte.into());
        } else {
            let _ = write!(link, "%{byte:02X}");
        }
    }
    link
}

fn refused(code: ErrorCode, message: impl Into<String>, next_step: &str) -> CommandError {
    CommandError {
        code,
        message: message.into(),
        next_step: next_step.into(),
        conflicts: vec![],
    }
}

/// The file at this path of the project, if it is one and does not lead out of it.
fn inside(root: &Path, path: &str) -> Option<PathBuf> {
    let mut file = root.to_owned();
    file.extend(path.split('/'));
    let real = fs::canonicalize(&file).ok()?;
    let held = real.starts_with(fs::canonicalize(root).ok()?) && real.is_file();
    held.then_some(file)
}

fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Whether the file is still the one that the result's record says.
fn as_written(file: &Path, sha256: &str) -> bool {
    fs::read(file).is_ok_and(|bytes| hash(&bytes) == sha256)
}

/// What [`Core::open_in`] needs to know of a result.
pub(crate) struct Found {
    pub root: PathBuf,
    pub sketch: bool,
    /// The record says that openform's export wrote it. Another's project, or an
    /// agent that writes the project's files, can say that of any file. What
    /// protects the user is that the page writes the file anew just before it
    /// opens it.
    pub exported: bool,
    /// Each file's path in the project, and its SHA-256.
    pub files: Vec<(String, String)>,
    pub access: Access,
}

/// Goes into a folder of this name, and makes it when there is none. A link is not one.
fn own_folder(folder: &mut PathBuf, name: &str) -> Result<(), String> {
    folder.push(name);
    match fs::symlink_metadata(&*folder) {
        Ok(found) if found.is_dir() => Ok(()),
        Ok(_) => Err(format!("{} is not a folder.", folder.display())),
        Err(_) => fs::create_dir(folder).map_err(|e| e.to_string()),
    }
}

/// Whether a file is there. A link or a folder in its place is refused.
fn ordinary_or_none(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(found) if found.is_file() => Ok(true),
        Ok(_) => Err(format!("{} is not a file.", path.display())),
        Err(_) => Ok(false),
    }
}

/// Copies a sketch to `exports/arduino/<name>/<name>.ino`, because the Arduino IDE
/// wants a sketch in a folder of its own name. A copy that somebody has changed
/// stays as it is. Gives the copy, and whether it was left alone.
fn copy_sketch(root: &Path, files: &[String]) -> Result<(PathBuf, bool), String> {
    let main = files.iter().find(|f| f.ends_with(".ino"));
    let main = main.ok_or("This sketch has no .ino file.")?;
    let file_name = |path: &str| path.rsplit('/').next().unwrap_or(path).to_owned();
    let name = file_name(main);
    let stem = name.strip_suffix(".ino").unwrap_or_default();
    if matches!(stem, "" | "." | "..") {
        return Err("The sketch has no name of its own.".into());
    }
    let mut folder = root.to_owned();
    for part in ["exports", "arduino", stem] {
        own_folder(&mut folder, part)?;
    }
    // A file keeps its place beside the .ino, so that `#include "src/x.h"` works.
    let beside = main.strip_suffix(name.as_str()).unwrap_or_default();
    let note = folder.join(NOTE);
    // Looked at before it is read or written, so that neither follows a link.
    ordinary_or_none(&note)?;
    let written = fs::read_to_string(&note).unwrap_or_default();
    let mut new_note = String::new();
    let mut kept = false;
    for path in files {
        let source = inside(root, path).ok_or_else(|| format!("{path} is not in the project."))?;
        if fs::metadata(&source).map_err(|e| e.to_string())?.len() > LONGEST {
            return Err(format!("{path} is too large for a sketch."));
        }
        let bytes = fs::read(&source).map_err(|e| e.to_string())?;
        let name = match path.strip_prefix(beside) {
            Some(below) => below.to_owned(),
            None => file_name(path),
        };
        let mut to = folder.clone();
        let mut parts = name.split('/').peekable();
        while let Some(part) = parts.next() {
            if parts.peek().is_some() {
                own_folder(&mut to, part)?;
            } else {
                to.push(part);
            }
        }
        let before = written
            .lines()
            .find_map(|l| l.strip_suffix(name.as_str())?.strip_suffix(' '));
        let theirs = if ordinary_or_none(&to)? {
            let now = hash(&fs::read(&to).map_err(|e| e.to_string())?);
            now != hash(&bytes) && before != Some(now.as_str())
        } else {
            false
        };
        if theirs {
            kept = true;
            if let Some(before) = before {
                let _ = writeln!(new_note, "{before} {name}");
            }
        } else {
            crate::files::write(&to, &bytes).map_err(|e| e.to_string())?;
            let _ = writeln!(new_note, "{} {name}", hash(&bytes));
        }
    }
    crate::files::write(&note, new_note.as_bytes()).map_err(|e| e.to_string())?;
    Ok((folder.join(name), kept))
}

impl Core {
    /// Asks the user, then opens a result of the project in one of their programs.
    /// Waits for the answer, so call it from a thread that may wait.
    pub fn open_in(
        &self,
        project_id: &ProjectId,
        program: &str,
        artifact: &str,
    ) -> Result<String, CommandError> {
        let app = APPS.into_iter().find(|a| a.id() == program);
        let app = app.ok_or_else(|| {
            refused(
                ErrorCode::Invalid,
                "openform does not know that program.",
                "",
            )
        })?;
        let at = find(app, &|name: &str| env::var_os(name)).ok_or_else(|| {
            refused(
                ErrorCode::NotFound,
                format!("{} was not found on this computer.", app.name()),
                "Install it, then try again.",
            )
        })?;
        let Found {
            root,
            sketch,
            exported,
            files,
            access,
        } = self.files_of(project_id, artifact)?;
        let paths: Vec<String> = files.iter().map(|(path, _)| path.clone()).collect();
        let gone = || {
            refused(
                ErrorCode::NotFound,
                format!("There is no {} file to open.", app.takes()),
                "Write it again.",
            )
        };
        let mut left = String::new();
        let mut because = "You pressed the button.".to_owned();
        let file = if app == App::Arduino {
            if !sketch {
                return Err(gone());
            }
            if access != Access::ReadWrite {
                return Err(refused(
                    ErrorCode::NotAllowed,
                    "This project is open for reading only.",
                    "Close the other window that has it.",
                ));
            }
            let (copy, kept) = copy_sketch(&root, &paths)
                .map_err(|why| refused(ErrorCode::Invalid, why, "Look at the folder."))?;
            because = format!(
                "You pressed the button. openform has put a copy of the sketch in {}.",
                copy.parent().unwrap_or(&copy).display()
            );
            if kept {
                left = " You changed the copy in exports/arduino, so it was left as it is.".into();
            }
            (copy, None)
        } else {
            // Only what openform itself wrote goes to these programs. A 3MF or STEP
            // file of somebody else's can carry settings and scripts.
            let found = files.iter().find(|(path, _)| path.ends_with(app.takes()));
            let (path, sha256) = found.filter(|_| exported).ok_or_else(gone)?;
            inside(&root, path)
                .filter(|_| path.starts_with("exports/"))
                .map(|file| (file, Some(sha256.clone())))
                .ok_or_else(gone)?
        };
        let (file, sha256) = file;
        let start = start_of(app, &at, &file).ok_or_else(gone)?;
        let title = format!("Open in {}", app.name());
        // The question takes the file's print first, so that no change after the
        // check below goes unseen.
        let wanted = Wanted::open_in(&title, &start, &file).because(&because);
        if let Some(sha256) = sha256
            && !as_written(&file, &sha256)
        {
            return Err(refused(
                ErrorCode::Conflict,
                "The file was changed after openform wrote it, so it was not opened.",
                "Write it again.",
            ));
        }
        let context = Context {
            project_id: Some(project_id.clone()),
            ..Context::default()
        };
        let mut permit = self.ask(project_id, &context, wanted)?;
        permit.hand_over(&start).map_err(|why| {
            refused(
                ErrorCode::Internal,
                format!("{} did not start: {why}.", app.name()),
                "Open the file from the project's folder yourself.",
            )
        })?;
        Ok(format!("Sent to {}.{left}", app.name()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sketch_is_copied_into_a_folder_of_its_name_and_a_changed_copy_stays() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        fs::create_dir(root.join("firmware")).unwrap();
        let source = root.join("firmware/arm.ino");
        fs::write(&source, "one").unwrap();
        let files = vec!["firmware/arm.ino".to_owned()];

        let (copy, kept) = copy_sketch(root, &files).unwrap();
        assert_eq!(
            copy,
            root.join("exports")
                .join("arduino")
                .join("arm")
                .join("arm.ino")
        );
        assert!(!kept);

        // The project's sketch moved on, and the copy was not touched: it follows.
        fs::write(&source, "two").unwrap();
        assert!(!copy_sketch(root, &files).unwrap().1);
        assert_eq!(fs::read_to_string(&copy).unwrap(), "two");

        // Somebody changed the copy: it stays, also the next time.
        fs::write(&copy, "mine").unwrap();
        fs::write(&source, "three").unwrap();
        assert!(copy_sketch(root, &files).unwrap().1);
        assert!(copy_sketch(root, &files).unwrap().1);
        assert_eq!(fs::read_to_string(&copy).unwrap(), "mine");
    }

    #[cfg(unix)]
    #[test]
    fn nothing_is_copied_or_opened_through_a_link_out_of_the_project() {
        let project = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        fs::write(elsewhere.path().join("secret.ino"), "x").unwrap();
        let root = project.path();
        std::os::unix::fs::symlink(elsewhere.path(), root.join("firmware")).unwrap();
        assert_eq!(inside(root, "firmware/secret.ino"), None);
        assert!(copy_sketch(root, &["firmware/secret.ino".to_owned()]).is_err());

        fs::remove_dir_all(root.join("exports")).unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), root.join("exports")).unwrap();
        fs::write(root.join("arm.ino"), "x").unwrap();
        assert!(copy_sketch(root, &["arm.ino".to_owned()]).is_err());
        assert!(!elsewhere.path().join("arduino").exists());
    }

    #[test]
    fn a_sketch_keeps_its_folders() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        fs::create_dir_all(root.join("firmware/src")).unwrap();
        fs::write(root.join("firmware/arm.ino"), "main").unwrap();
        fs::write(root.join("firmware/src/arm.h"), "header").unwrap();
        let files = ["firmware/arm.ino", "firmware/src/arm.h"].map(str::to_owned);
        let (copy, _) = copy_sketch(root, &files).unwrap();
        let header = copy.parent().unwrap().join("src").join("arm.h");
        assert_eq!(fs::read_to_string(header).unwrap(), "header");
    }

    #[cfg(unix)]
    #[test]
    fn the_note_of_a_copy_is_not_written_through_a_link() {
        let project = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let theirs = elsewhere.path().join("theirs");
        fs::write(&theirs, "keep").unwrap();
        let root = project.path();
        fs::write(root.join("arm.ino"), "x").unwrap();
        fs::create_dir_all(root.join("exports/arduino/arm")).unwrap();
        std::os::unix::fs::symlink(&theirs, root.join("exports/arduino/arm").join(NOTE)).unwrap();
        assert!(copy_sketch(root, &["arm.ino".to_owned()]).is_err());
        assert_eq!(fs::read_to_string(&theirs).unwrap(), "keep");
    }

    #[test]
    fn a_changed_export_and_a_sketch_without_a_name_are_refused() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path();
        let file = root.join("a.3mf");
        fs::write(&file, "made").unwrap();
        let sha256 = hash(b"made");
        assert!(as_written(&file, &sha256));
        fs::write(&file, "other").unwrap();
        assert!(!as_written(&file, &sha256));
        for name in [".ino", "..ino", "...ino"] {
            fs::write(root.join(name), "x").unwrap();
            assert!(copy_sketch(root, &[name.to_owned()]).is_err(), "{name}");
        }
        assert!(!root.join("exports/arduino.ino").exists());
    }

    #[test]
    fn a_link_for_fusion_holds_the_whole_path_as_one_value() {
        assert_eq!(
            fusion_link(r"C:\My arm\a&b.step"),
            "fusion360://host/?command=open&file=C%3A%2FMy%20arm%2Fa%26b.step"
        );
    }

    #[test]
    fn only_a_program_that_is_there_is_found() {
        let nowhere = tempfile::tempdir().unwrap();
        let env = |_: &str| Some(nowhere.path().as_os_str().to_owned());
        if cfg!(windows) {
            assert!(APPS.into_iter().all(|app| find(app, &env).is_none()));
        }
    }
}
