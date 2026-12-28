//! Builds the project's sketch for an Arduino Uno with openform's compiler. The
//! steps are those of Arduino's `platform.txt`, which trial 0.7 showed give the
//! same firmware as arduino-cli.
//!
//! The sketch is every `.ino`, `.cpp`, `.c` and `.h` file directly in the
//! project's `firmware` folder. It may include only its own files and those of
//! the compiler, so that a build never copies another file of this computer into
//! the project.

mod sketch;
#[cfg(test)]
mod tests;

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::firmware::Mistake;
use openform_engines::{UNO_COMPILER, UNO_CORE, UNO_LIBRARIES, UNO_VARIANT};
use openform_gate::{EnginePermit, Refused};
use openform_processes::{Environment, Launcher, Program};

/// The folder of the sketch, in the project.
pub(crate) const FOLDER: &str = "firmware";
/// What an Uno has, after its bootloader.
const FLASH: u32 = 32_256;
const RAM: u32 = 2_048;
/// The longest that one step of a build may take.
const LONGEST: Duration = Duration::from_secs(60);
/// The most that is read of what a step says.
const SAID: u64 = 1 << 20;

const DEFINES: [&str; 5] = [
    "-DF_CPU=16000000L",
    "-DARDUINO=10607",
    "-DARDUINO_AVR_UNO",
    "-DARDUINO_ARCH_AVR",
    "-mmcu=atmega328p",
];
const C: [&str; 2] = ["-std=gnu11", "-fno-fat-lto-objects"];
const CPP: [&str; 5] = [
    "-std=gnu++11",
    "-fpermissive",
    "-fno-exceptions",
    "-fno-threadsafe-statics",
    "-Wno-error=narrowing",
];
/// Assembler directives that could copy a file into the firmware, and those that
/// could spell one of them.
const REFUSED: [&str; 5] = [".incbin", ".include", ".macro", ".irp", ".altmacro"];

/// One file of the sketch: its path in the project, and its text.
pub(crate) type Source = (String, String);

pub(crate) struct Built {
    pub hex: Vec<u8>,
    pub flash: u32,
    pub ram: u32,
}

pub(crate) enum Failed {
    /// Of the sketch, for the user or an agent to put right.
    Sketch(Vec<Mistake>),
    /// Of openform, or of this computer.
    Other(CommandError),
}

/// What one build needs.
pub(crate) struct Build<'a> {
    /// Asks the gate to let the compiler's programs run. Given the engine's
    /// folder and the first program.
    pub allow: &'a dyn Fn(&Path, &Program) -> Result<EnginePermit, Refused>,
    pub launcher: &'a Launcher,
    /// The installed compiler.
    pub engine: PathBuf,
    /// An empty folder of openform's own, which the caller removes.
    pub work: PathBuf,
}

/// Whether a file in the sketch's folder belongs to the sketch.
pub(crate) fn is_source(name: &str) -> bool {
    let plain = name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "._- ".contains(c));
    let kinds = [".ino", ".cpp", ".c", ".h", ".hpp"];
    plain && !name.starts_with(['.', '-']) && kinds.iter().any(|kind| name.ends_with(kind))
}

fn mistake(text: impl Into<String>) -> Failed {
    Failed::Sketch(vec![Mistake {
        file: None,
        line: None,
        column: None,
        text: text.into(),
    }])
}

fn broken(why: impl std::fmt::Display) -> Failed {
    let mut message = format!("openform could not run its Arduino compiler: {why}");
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        message.push_str(" On this Mac it needs Apple's Rosetta.");
    }
    Failed::Other(CommandError {
        code: ErrorCode::Internal,
        message,
        next_step: "Remove the Arduino compiler in Settings and download it again.".into(),
        conflicts: vec![],
    })
}

struct Ran {
    ok: bool,
    out: String,
    err: String,
    /// It said more than is read, so `err` is only its beginning.
    cut: bool,
}

struct Compiler<'a> {
    build: &'a Build<'a>,
    permit: EnginePermit,
}

impl Compiler<'_> {
    fn tool(&self, name: &str) -> PathBuf {
        let name = format!("avr-{name}{}", std::env::consts::EXE_SUFFIX);
        self.build.engine.join(UNO_COMPILER).join(name)
    }

    fn run(&self, tool: &str, args: Vec<String>) -> Result<Ran, Failed> {
        let work = &self.build.work;
        let mut environment = Environment::clean();
        for name in ["TMPDIR", "TEMP", "TMP"] {
            environment = environment.with(name, work);
        }
        let program = Program {
            path: self.tool(tool),
            args: args.into_iter().map(Into::into).collect(),
            folder: work.clone(),
            environment: environment.with("LC_ALL", "C"),
        };
        let mut running = self
            .permit
            .start(self.build.launcher, &program)
            .map_err(broken)?;
        running.close_input();
        let read = |from: Option<Box<dyn Read + Send>>| {
            thread::spawn(move || {
                let mut said = Vec::new();
                let mut cut = false;
                if let Some(mut from) = from {
                    drop((&mut from).take(SAID).read_to_end(&mut said));
                    // The rest is read and dropped, so that it never waits.
                    let rest = std::io::copy(&mut from, &mut std::io::sink());
                    cut = rest.map_or(true, |bytes| bytes > 0);
                }
                (String::from_utf8_lossy(&said).into_owned(), cut)
            })
        };
        let out = read(running.stdout.take().map(|s| Box::new(s) as _));
        let err = read(running.stderr.take().map(|s| Box::new(s) as _));
        let begun = Instant::now();
        let ended = loop {
            if let Some(ended) = running.ended() {
                break ended;
            }
            if begun.elapsed() > LONGEST {
                running.stop();
                return Err(mistake(
                    "The build took longer than a minute, so it was stopped.",
                ));
            }
            thread::sleep(Duration::from_millis(5));
        };
        let (out, _) = out.join().unwrap_or_default();
        // A reader that failed saw nothing, which is as good as cut off.
        let (err, cut) = err.join().unwrap_or((String::new(), true));
        Ok(Ran {
            ok: ended.code == Some(0),
            out,
            err,
            cut,
        })
    }
}

/// Where a file is, as an argument. Below the work folder it is relative, so
/// that mistakes name the project's own path.
fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

impl Build<'_> {
    pub(crate) fn run(&self, sources: &[Source]) -> Result<Built, Failed> {
        let tabs: Vec<Source> = sources
            .iter()
            .filter(|(path, _)| path.ends_with(".ino"))
            .cloned()
            .collect();
        let mut units = Vec::new();
        for (path, contents) in sources {
            self.write(path, contents)?;
            if path.ends_with(".c") || path.ends_with(".cpp") {
                units.push(path.clone());
            }
        }
        if !tabs.is_empty() {
            self.write("sketch.cpp", &sketch::join(&tabs))?;
            units.insert(0, "sketch.cpp".into());
        }
        if units.is_empty() {
            return Err(mistake(format!(
                "There is no sketch. Write one in {FOLDER}/, such as {FOLDER}/main.ino."
            )));
        }
        let libraries = sketch::libraries(sources.iter().map(|(_, text)| text.as_str()));

        let first = Program {
            path: self
                .engine
                .join(UNO_COMPILER)
                .join(format!("avr-g++{}", std::env::consts::EXE_SUFFIX)),
            args: Vec::new(),
            folder: self.work.clone(),
            environment: Environment::clean(),
        };
        let permit = (self.allow)(&self.engine, &first).map_err(broken)?;
        let compiler = Compiler {
            build: self,
            permit,
        };

        let mut includes = vec![
            format!("-I{}", text(&self.engine.join(UNO_CORE))),
            format!("-I{}", text(&self.engine.join(UNO_VARIANT))),
        ];
        let library = |name: &str| self.engine.join(UNO_LIBRARIES).join(name).join("src");
        includes.extend(libraries.iter().map(|l| format!("-I{}", text(&library(l)))));
        includes.push(format!("-I{FOLDER}"));

        // The user's files first: they are where mistakes are.
        let mut objects = Vec::new();
        let mut mistakes = Vec::new();
        for (index, unit) in units.iter().enumerate() {
            mistakes.extend(self.look(&compiler, unit, &includes)?);
            if mistakes.is_empty() {
                let object = format!("user{index}.o");
                let ran = compile(&compiler, unit, &object, &includes)?;
                if !ran.ok {
                    mistakes.extend(self.said(&ran.err));
                }
                objects.push(object);
            }
        }
        if !mistakes.is_empty() {
            mistakes.dedup();
            return Err(Failed::Sketch(mistakes));
        }

        for name in &libraries {
            for source in files(&library(name)) {
                let object = format!("lib{}.o", objects.len());
                let ran = compile(&compiler, &text(&source), &object, &includes)?;
                if !ran.ok {
                    return Err(broken(ran.err));
                }
                objects.push(object);
            }
        }
        let mut core = vec!["rcs".to_owned(), "core.a".to_owned()];
        for (index, source) in files(&self.engine.join(UNO_CORE)).iter().enumerate() {
            let object = format!("core{index}.o");
            let ran = compile(&compiler, &text(source), &object, &includes)?;
            if !ran.ok {
                return Err(broken(ran.err));
            }
            core.push(object);
        }
        let ran = compiler.run("gcc-ar", core)?;
        if !ran.ok {
            return Err(broken(ran.err));
        }

        let mut link: Vec<String> = [
            "-w",
            "-Os",
            "-g",
            "-flto",
            "-fuse-linker-plugin",
            "-Wl,--gc-sections",
            "-mmcu=atmega328p",
            "-o",
            "firmware.elf",
        ]
        .map(String::from)
        .into();
        link.extend(objects);
        link.extend(["core.a", "-L.", "-lm"].map(String::from));
        let ran = compiler.run("gcc", link)?;
        if !ran.ok {
            return Err(Failed::Sketch(self.said(&ran.err)));
        }
        let ran = compiler.run("size", vec!["-A".into(), "firmware.elf".into()])?;
        if !ran.ok {
            return Err(broken(ran.err));
        }
        let (flash, ram) = sizes(&ran.out);
        for (used, most, what) in [(flash, FLASH, "program space"), (ram, RAM, "memory")] {
            if used > most {
                return Err(mistake(format!(
                    "The sketch is too big for an Uno: it needs {used} bytes of {what}, and there are {most}."
                )));
            }
        }
        let args = [
            "-O",
            "ihex",
            "-R",
            ".eeprom",
            "firmware.elf",
            "firmware.hex",
        ];
        let ran = compiler.run("objcopy", args.map(String::from).into())?;
        if !ran.ok {
            return Err(broken(ran.err));
        }
        let hex = fs::read(self.work.join("firmware.hex")).map_err(broken)?;
        Ok(Built { hex, flash, ram })
    }

    fn write(&self, path: &str, contents: &str) -> Result<(), Failed> {
        let to = self.work.join(path);
        let folder = to.parent().unwrap_or(&self.work);
        fs::create_dir_all(folder)
            .and_then(|()| fs::write(&to, contents))
            .map_err(broken)
    }

    /// Before a file of the user's is compiled for real: every file that it
    /// includes, and the assembler text that it makes.
    fn look(
        &self,
        compiler: &Compiler<'_>,
        unit: &str,
        includes: &[String],
    ) -> Result<Vec<Mistake>, Failed> {
        let extra = ["-S", "-fno-lto", "-H", "-o", "look.s"];
        let ran = run_compiler(compiler, unit, &extra, includes)?;
        let inside = |name: &str| {
            let at = self.work.join(name);
            let roots = [self.work.join(FOLDER), self.engine.clone()];
            fs::canonicalize(at).is_ok_and(|at| {
                roots
                    .iter()
                    .filter_map(|root| fs::canonicalize(root).ok())
                    .any(|root| at.starts_with(root))
            })
        };
        let outside = ran.err.lines().any(|line| {
            line.strip_prefix('.')
                .is_some_and(|rest| !inside(rest.trim_start_matches('.').trim_start()))
        });
        // What was not read could name such a file.
        if ran.cut {
            return Ok(vec![Mistake {
                file: None,
                line: None,
                column: None,
                text: "The sketch includes files more often than openform can check, so it does not build it.".into(),
            }]);
        }
        if outside {
            return Ok(vec![Mistake {
                file: None,
                line: None,
                column: None,
                text: "The sketch includes a file that is neither in its own folder nor part of the compiler, so openform does not build it.".into(),
            }]);
        }
        if !ran.ok {
            return Ok(self.said(&ran.err));
        }
        let made = fs::read_to_string(self.work.join("look.s")).map_err(broken)?;
        if let Some(word) = REFUSED.iter().find(|word| made.contains(*word)) {
            return Ok(vec![Mistake {
                file: None,
                line: None,
                column: None,
                text: format!(
                    "The sketch uses the assembler's {word}, which can copy any file into the firmware, so openform does not build it."
                ),
            }]);
        }
        Ok(Vec::new())
    }

    /// The mistakes in what a step said. Only the sketch's own are passed on.
    fn said(&self, err: &str) -> Vec<Mistake> {
        let mut found: Vec<_> = err.lines().filter_map(parse).collect();
        found.dedup();
        if found.is_empty() {
            // Such as a function that is declared and never written.
            let work = text(&self.work);
            let lines: Vec<_> = err
                .lines()
                .filter(|l| l.contains("error:") || l.contains("undefined reference"))
                .take(5)
                .map(|l| l.replace(&work, ""))
                .collect();
            let text = match lines.is_empty() {
                true => "The compiler stopped without saying why.".into(),
                false => lines.join("\n"),
            };
            found.push(Mistake {
                file: None,
                line: None,
                column: None,
                text,
            });
        }
        found
    }
}

/// `firmware/a.ino:3:5: error: ...`, and the linker's `firmware/a.ino:3:
/// undefined reference to ...`.
fn parse(line: &str) -> Option<Mistake> {
    let at = line.find(&format!("{FOLDER}/"))?;
    let (file, rest) = line[at..].split_once(':')?;
    let (number, rest) = rest.split_once(':')?;
    let line_number = number.parse().ok()?;
    let (column, rest) = match rest.split_once(':') {
        Some((column, rest)) if column.parse::<u32>().is_ok() => (column.parse().ok(), rest),
        _ => (None, rest),
    };
    let rest = rest.trim();
    let message = rest
        .strip_prefix("error: ")
        .or_else(|| rest.strip_prefix("fatal error: "))
        .or_else(|| rest.starts_with("undefined reference").then_some(rest))?;
    Some(Mistake {
        file: Some(file.to_owned()),
        line: Some(line_number),
        column,
        text: message.to_owned(),
    })
}

fn run_compiler(
    compiler: &Compiler<'_>,
    source: &str,
    extra: &[&str],
    includes: &[String],
) -> Result<Ran, Failed> {
    let (tool, flags): (_, &[&str]) = match source.rsplit_once('.').map(|s| s.1) {
        Some("cpp") => ("g++", &CPP),
        Some("S") => ("gcc", &["-x", "assembler-with-cpp"]),
        _ => ("gcc", &C),
    };
    let mut args: Vec<String> = ["-g", "-Os", "-w", "-ffunction-sections", "-fdata-sections"]
        .iter()
        .chain(flags)
        .chain(&DEFINES)
        .map(|a| (*a).to_owned())
        .collect();
    args.extend(includes.iter().cloned());
    args.extend(extra.iter().map(|a| (*a).to_owned()));
    args.push(source.to_owned());
    compiler.run(tool, args)
}

fn compile(
    compiler: &Compiler<'_>,
    source: &str,
    object: &str,
    includes: &[String],
) -> Result<Ran, Failed> {
    run_compiler(compiler, source, &["-c", "-flto", "-o", object], includes)
}

/// Every source file below a folder of the compiler, in order of its path.
fn files(folder: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            found.extend(files(&path));
        } else if path
            .extension()
            .is_some_and(|e| e == "c" || e == "cpp" || e == "S")
        {
            found.push(path);
        }
    }
    found.sort();
    found
}

/// Program space and memory, from `avr-size -A`.
fn sizes(said: &str) -> (u32, u32) {
    let of = |name: &str| {
        said.lines()
            .find_map(|line| {
                let mut words = line.split_whitespace();
                (words.next() == Some(name)).then(|| words.next()?.parse().ok())?
            })
            .unwrap_or(0)
    };
    (of(".text") + of(".data"), of(".data") + of(".bss"))
}
