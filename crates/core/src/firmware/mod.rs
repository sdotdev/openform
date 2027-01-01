//! Builds the project's sketch for its board, an Arduino Uno,
//! Nano or Mega 2560, an ESP32-S3 or a Raspberry Pi Pico,
//! with openform's compilers. The steps are those of the cores' `platform.txt`.
//! What differs for the ESP32-S3 and ESP32-C3 is in `esp32.rs`.
//!
//! The sketch is every `.ino`, `.cpp`, `.c` and `.h` file directly in the
//! project's `firmware` folder. It may include only its own files and those of
//! the compiler, so that a build never copies another file of this computer into
//! the project, or shows it in a mistake. For that:
//!
//! - Only a copy of the sketch, in openform's own folder, is compiled.
//! - What gcc and the assembler say they opened is judged by its name alone: it
//!   starts with a folder that openform passed, and never goes up. openform does
//!   not look the name up, where it could find another file than was opened.
//! - No include may be written as a path from the top of this or another computer.
//! - Each file of the sketch is compiled to assembler text, that text is checked,
//!   and exactly that text is assembled. It gets no link-time optimisation, which
//!   would compile it a second time, unchecked. The assembler says which files it
//!   opened, and a build that opened another one is refused.
//! - A file of the sketch never gets a prepared header (`.gch`): openform's own
//!   empty file is included first, and gcc takes a prepared one only as the first.
//! - The compiler's own files are compiled without the sketch's folder to include
//!   from.
//! - Mistakes never quote a source file.

mod esp32;
mod pico;
mod sketch;
#[cfg(test)]
mod tests;

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::firmware::{BuildStage, BuildStep, Mistake};
use openform_engines::{
    ESP32_BOOT_APP, ESP32_COMPILER, ESP32_ESPTOOL, PICO_COMPILER, PICO_CORE, UNO_COMPILER,
    UNO_CORE, UNO_LIBRARIES, UNO_MEGA_VARIANT, UNO_NANO_VARIANT, UNO_VARIANT,
};
use openform_gate::{EnginePermit, Refused};
use openform_processes::{Caps, Environment, Launcher, Program};

/// The folder of the sketch, in the project.
pub(crate) const FOLDER: &str = "firmware";
/// What each AVR board has, after its bootloader, as Arduino's `boards.txt`
/// gives it. A Nano leaves room for the older, larger bootloader.
const UNO_ROOM: (u32, u32) = (32_256, 2_048);
const NANO_ROOM: (u32, u32) = (30_720, 2_048);
const MEGA_ROOM: (u32, u32) = (253_952, 8_192);
/// The longest that one step of a build may take.
const LONGEST: Duration = Duration::from_secs(60);
/// The longest that a whole build may take.
const WHOLE: Duration = Duration::from_secs(300);
/// The most memory that a program of the compiler may take, and the largest file
/// that it may write.
const MEMORY: u64 = 2 << 30;
const LARGEST: u64 = 256 << 20;
/// The most files and letters that a sketch may have.
const FILES: usize = 200;
const LETTERS: usize = 1 << 20;
/// The most that is read of what a step says.
const SAID: u64 = 1 << 20;

/// Given to every file for an AVR board, with the board's own name and chip.
const DEFINES: [&str; 3] = ["-DF_CPU=16000000L", "-DARDUINO=10607", "-DARDUINO_ARCH_AVR"];
const C: [&str; 2] = ["-std=gnu11", "-fno-fat-lto-objects"];
const CPP: [&str; 5] = [
    "-std=gnu++11",
    "-fpermissive",
    "-fno-exceptions",
    "-fno-threadsafe-statics",
    "-Wno-error=narrowing",
];
/// Assembler directives that could copy a file into the firmware, and those that
/// could spell one of them or write it another way. The assembler ignores case.
const REFUSED: [&str; 7] = [
    ".incbin",
    ".include",
    ".macro",
    ".irp",
    ".irep",
    ".altmacro",
    ".mri",
];
/// The day of the ESP32 core's release, so that the same sketch gives the same
/// firmware.
const CORE_DATE: &str = "1794700800";
/// openform's own empty header, which every file of the sketch includes first.
/// `+` keeps it apart from the sketch's names.
const FIRST: &str = "openform+first.h";
/// The largest object file of the sketch that is read. An Uno holds far less.
const OBJECT: u64 = 16 << 20;
/// What an object file of the sketch may not hold, and what it would do.
const MARKS: [(&[u8], &str); 4] = [
    (b".gnu.lto", LTO),
    (b"__gnu_lto", LTO),
    (b".gnu_debuglink", LINK),
    (b".gnu_debugaltlink", LINK),
];
const LTO: &str = "code for the compiler's link-time optimisation, which openform cannot check";
const LINK: &str = "the name of another file for the linker to open";
/// How many of the compiler's own files are compiled at once.
const AT_ONCE: usize = 4;

/// The board that a build is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Board {
    Uno,
    /// An Arduino Nano, or a copy of it such as Elegoo's.
    Nano,
    /// An Arduino Mega 2560, or a copy of it such as Elegoo's.
    Mega,
    Esp32S3,
    Esp32C3,
    /// A Raspberry Pi Pico, with the RP2040.
    Pico,
}

impl Board {
    /// Its compiler's engine.
    pub(crate) fn engine(self) -> &'static str {
        match self {
            Self::Uno | Self::Nano | Self::Mega => crate::engines::UNO,
            Self::Esp32S3 => crate::engines::ESP32,
            Self::Esp32C3 => crate::engines::ESP32_C3,
            Self::Pico => crate::engines::PICO,
        }
    }

    pub(crate) fn compiler(self) -> &'static str {
        match self {
            Self::Uno | Self::Nano | Self::Mega => "Arduino compiler",
            Self::Esp32S3 => "ESP32-S3 compiler",
            Self::Esp32C3 => "ESP32-C3 compiler",
            Self::Pico => "Raspberry Pi Pico compiler",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Uno => "an Uno",
            Self::Nano => "a Nano",
            Self::Mega => "a Mega 2560",
            Self::Esp32S3 => "an ESP32-S3",
            Self::Esp32C3 => "an ESP32-C3",
            Self::Pico => "a Raspberry Pi Pico",
        }
    }

    /// The most program and memory that fit.
    pub(crate) fn room(self) -> (u32, u32) {
        match self {
            Self::Uno => UNO_ROOM,
            Self::Nano => NANO_ROOM,
            Self::Mega => MEGA_ROOM,
            Self::Esp32S3 | Self::Esp32C3 => (esp32::FLASH, esp32::RAM),
            Self::Pico => (pico::FLASH, pico::RAM),
        }
    }

    fn machine(self) -> &'static str {
        match self {
            Self::Uno | Self::Nano => "-mmcu=atmega328p",
            Self::Mega => "-mmcu=atmega2560",
            Self::Esp32S3 => esp32::Chip::S3.machine(),
            Self::Esp32C3 => esp32::Chip::C3.machine(),
            Self::Pico => pico::MACHINE,
        }
    }
}

impl Board {
    /// Which ESP32 it is, for those that are one.
    fn esp32(self) -> esp32::Chip {
        match self {
            Self::Esp32C3 => esp32::Chip::C3,
            _ => esp32::Chip::S3,
        }
    }

    /// The name that a sketch can ask for, on an AVR board.
    fn define(self) -> &'static str {
        match self {
            Self::Nano => "-DARDUINO_AVR_NANO",
            Self::Mega => "-DARDUINO_AVR_MEGA2560",
            _ => "-DARDUINO_AVR_UNO",
        }
    }

    /// Where the core says what an AVR board's pins are, the first first.
    fn variants(self) -> &'static [&'static str] {
        match self {
            Self::Nano => &[UNO_NANO_VARIANT, UNO_VARIANT],
            Self::Mega => &[UNO_MEGA_VARIANT],
            _ => &[UNO_VARIANT],
        }
    }
}

/// One file of the sketch: its path in the project, and its text.
pub(crate) type Source = (String, String);

pub(crate) struct Built {
    /// An AVR board's `.hex`, the whole flash of an ESP32-S3, or a Pico's
    /// `.bin`.
    pub firmware: Vec<u8>,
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
    pub board: Board,
    /// Asks the gate to let the compiler's programs run. Given the engine's
    /// folder and the first program.
    pub allow: &'a (dyn Fn(&Path, &Program) -> Result<EnginePermit, Refused> + Sync),
    pub launcher: &'a Launcher,
    /// The installed compiler.
    pub engine: PathBuf,
    /// An empty folder of openform's own, which the caller removes.
    pub work: PathBuf,
    /// Told how far the build is.
    pub tell: &'a (dyn Fn(BuildStep) + Sync),
    /// Whether the user has stopped this build.
    pub stopped: &'a (dyn Fn() -> bool + Sync),
    /// When it was begun.
    pub begun: Instant,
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
    Failed::Other(CommandError {
        code: ErrorCode::Internal,
        message: format!("openform could not run its compiler: {why}"),
        next_step: match cfg!(all(target_os = "macos", target_arch = "aarch64")) {
            // Arduino's compiler for the Uno is made for Intel Macs.
            true => "Remove the compiler in Settings and download it again. The Arduino Uno's needs Apple's Rosetta.",
            false => "Remove the compiler in Settings and download it again.",
        }
        .into(),
        conflicts: vec![],
    })
}

struct Ran {
    ok: bool,
    out: String,
    err: String,
    /// It said more than is read, so `err` is only its beginning.
    cut: bool,
    /// `err` as it was written, for the names of files.
    raw: Vec<u8>,
}

struct Compiler<'a> {
    build: &'a Build<'a>,
    permit: EnginePermit,
}

impl Compiler<'_> {
    fn run(&self, tool: &str, args: Vec<String>) -> Result<Ran, Failed> {
        let work = &self.build.work;
        let mut environment = Environment::clean();
        for name in ["TMPDIR", "TEMP", "TMP"] {
            environment = environment.with(name, work);
        }
        // The core of an ESP32-S3 says when it was built. The sketch's own files
        // still get the true time.
        if args.iter().any(|arg| arg == "-DARDUINO_CORE_BUILD") {
            environment = environment.with("SOURCE_DATE_EPOCH", CORE_DATE);
        }
        let program = Program {
            path: self.build.tool(tool),
            args: args.into_iter().map(Into::into).collect(),
            folder: work.clone(),
            environment: environment.with("LC_ALL", "C"),
        };
        self.go_on()?;
        let caps = Caps {
            memory: MEMORY,
            file: LARGEST,
        };
        let mut running = self
            .permit
            .start_capped(self.build.launcher, &program, caps)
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
                (said, cut)
            })
        };
        let out = read(running.stdout.take().map(|s| Box::new(s) as _));
        let err = read(running.stderr.take().map(|s| Box::new(s) as _));
        let begun = Instant::now();
        let ended = loop {
            if let Some(ended) = running.ended() {
                break ended;
            }
            if let Err(stopped) = self.go_on() {
                running.stop();
                return Err(stopped);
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
        let (raw, cut) = err.join().unwrap_or((Vec::new(), true));
        Ok(Ran {
            ok: ended.code == Some(0),
            out: String::from_utf8_lossy(&out).into_owned(),
            err: String::from_utf8_lossy(&raw).into_owned(),
            cut,
            raw,
        })
    }

    fn tell(&self, stage: BuildStage, done: usize, total: usize, file: Option<&Path>) {
        let name = file.and_then(|f| f.file_name());
        (self.build.tell)(BuildStep {
            stage,
            done: done.try_into().unwrap_or(u32::MAX),
            total: total.try_into().unwrap_or(u32::MAX),
            file: name.map(|n| n.to_string_lossy().into_owned()),
        });
    }

    /// Fails once the user has stopped the build, or it has taken too long.
    fn go_on(&self) -> Result<(), Failed> {
        if (self.build.stopped)() {
            return Err(mistake("The build was stopped."));
        }
        if self.build.begun.elapsed() > WHOLE {
            return Err(mistake(
                "The build took longer than five minutes, so it was stopped.",
            ));
        }
        Ok(())
    }
}

/// Where a file is, as an argument. Below the work folder it is relative, so
/// that mistakes name the project's own path.
fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

impl Build<'_> {
    fn tool(&self, name: &str) -> PathBuf {
        let exe = std::env::consts::EXE_SUFFIX;
        let (folder, name) = match self.board {
            Board::Uno | Board::Nano | Board::Mega => (UNO_COMPILER, format!("avr-{name}{exe}")),
            Board::Esp32S3 | Board::Esp32C3 if name == "esptool" => {
                return self.engine.join(format!("{ESP32_ESPTOOL}{exe}"));
            }
            Board::Esp32S3 => (ESP32_COMPILER, format!("xtensa-esp32s3-elf-{name}{exe}")),
            Board::Esp32C3 => (ESP32_COMPILER, format!("riscv32-esp-elf-{name}{exe}")),
            Board::Pico => (PICO_COMPILER, format!("arm-none-eabi-{name}{exe}")),
        };
        self.engine.join(folder).join(name)
    }

    /// The arguments that every file of a language gets.
    fn flags(&self, source: &str) -> (&'static str, Vec<String>) {
        let (tool, language) = match source.rsplit_once('.').map(|s| s.1) {
            Some("cpp") => ("g++", "cpp"),
            Some("S") => ("gcc", "asm"),
            _ => ("gcc", "c"),
        };
        let mut args = match self.board {
            Board::Uno | Board::Nano | Board::Mega => {
                let flags: &[&str] = match language {
                    "cpp" => &CPP,
                    "asm" => &[],
                    _ => &C,
                };
                // A caret line quotes the source file, which `#line` can point anywhere.
                let always = [
                    "-g",
                    "-Os",
                    "-w",
                    "-ffunction-sections",
                    "-fdata-sections",
                    "-fno-diagnostics-show-caret",
                    // A file is named by the folder it was found in, not by where links lead.
                    "-fno-canonical-system-headers",
                ];
                always
                    .iter()
                    .chain(flags)
                    .chain(&DEFINES)
                    .chain(&[self.board.define(), self.board.machine()])
                    .map(|a| (*a).to_owned())
                    .collect()
            }
            Board::Esp32S3 | Board::Esp32C3 => {
                esp32::flags(self.board.esp32(), &self.engine, &self.work, language)
            }
            Board::Pico => pico::flags(&self.engine, &self.work, language),
        };
        if language == "asm" {
            args.extend(["-x", "assembler-with-cpp"].map(String::from));
        }
        (tool, args)
    }

    pub(crate) fn run(&self, sources: &[Source]) -> Result<Built, Failed> {
        let tabs: Vec<Source> = sources
            .iter()
            .filter(|(path, _)| path.ends_with(".ino"))
            .cloned()
            .collect();
        let letters: usize = sources.iter().map(|(_, text)| text.len()).sum();
        if sources.len() > FILES || letters > LETTERS {
            return Err(mistake(format!(
                "The sketch is larger than openform builds: at most {FILES} files and 1 MB together."
            )));
        }
        // An include is opened before it can be refused, and on Windows one of
        // another computer would make this one contact it.
        if let Some((path, line)) = sources
            .iter()
            .find_map(|(path, text)| Some((path, sketch::absolute_include(text)?)))
        {
            return Err(Failed::Sketch(vec![Mistake {
                file: Some(path.clone()),
                line: Some(line),
                column: None,
                text: "An include cannot name a path from the top of this or another computer. Name a file of the sketch or of the compiler.".into(),
            }]));
        }
        let mut units = Vec::new();
        // Nothing but the sketch's own kinds of file reaches the work folder.
        // esptool, which starts there, would read an `esptool.cfg`, `setup.cfg`
        // or `tox.ini` of the project.
        let of_the_sketch = |path: &str| path.rsplit('/').next().is_some_and(is_source);
        for (path, contents) in sources.iter().filter(|(path, _)| of_the_sketch(path)) {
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
        self.write(FIRST, "")?;
        let texts = sources.iter().map(|(_, text)| text.as_str());
        let libraries: Vec<PathBuf> = match self.board {
            Board::Uno | Board::Nano | Board::Mega => sketch::libraries(texts)
                .into_iter()
                .map(|name| self.engine.join(UNO_LIBRARIES).join(name).join("src"))
                .collect(),
            Board::Esp32S3 | Board::Esp32C3 => esp32::libraries(&self.engine, texts),
            Board::Pico => pico::libraries(&self.engine, texts),
        };

        let first = Program {
            path: self.tool("g++"),
            args: Vec::new(),
            folder: self.work.clone(),
            environment: Environment::clean(),
        };
        let permit = (self.allow)(&self.engine, &first).map_err(broken)?;
        let compiler = Compiler {
            build: self,
            permit,
        };

        let (core, mut includes) = match self.board {
            Board::Uno | Board::Nano | Board::Mega => (
                self.engine.join(UNO_CORE),
                [UNO_CORE]
                    .iter()
                    .chain(self.board.variants())
                    .map(|folder| format!("-I{}", text(&self.engine.join(folder))))
                    .collect(),
            ),
            Board::Esp32S3 | Board::Esp32C3 => (
                self.engine.join(openform_engines::ESP32_CORE),
                esp32::includes(self.board.esp32(), &self.engine),
            ),
            Board::Pico => (
                self.engine.join(PICO_CORE).join("cores/rp2040"),
                pico::includes(&self.engine),
            ),
        };
        includes.extend(libraries.iter().map(|l| format!("-I{}", text(l))));
        // Only the sketch may include from its folder: a header there named like
        // one of the compiler's must not reach the compiler's own files.
        let mut own = includes.clone();
        own.push(format!("-I{FOLDER}"));

        // The folders that the sketch's files may come from, as gcc writes them.
        // With the same flags, as they choose among the compiler's own folders.
        let (_, mut ask) = self.flags("sketch.cpp");
        ask.extend(["-E", "-v", "-x", "c++", "-o", "first.i"].map(String::from));
        ask.extend(own.iter().cloned());
        ask.push(FIRST.into());
        let ran = compiler.run("g++", ask)?;
        let mut folders = searched(&ran.err);
        if !ran.ok || folders.is_empty() {
            return Err(broken("it did not say where its own files are"));
        }
        folders.push(format!("{FOLDER}/"));

        // The user's files first: they are where mistakes are.
        let mut objects = Vec::new();
        let mut mistakes = Vec::new();
        for (index, unit) in units.iter().enumerate() {
            // The joined tabs are openform's own file, and are named as the sketch.
            let shown = tabs
                .first()
                .filter(|_| unit == "sketch.cpp")
                .map_or(unit.as_str(), |(path, _)| path.as_str());
            compiler.tell(
                BuildStage::Sketch,
                index,
                units.len(),
                Some(Path::new(shown)),
            );
            let checked = format!("user{index}.s");
            let found = self.check(&compiler, unit, &checked, &own, &folders)?;
            if !found.is_empty() {
                mistakes.extend(found);
            } else if mistakes.is_empty() {
                let object = format!("user{index}.o");
                mistakes.extend(self.assemble(&compiler, unit, &checked, &object, &folders)?);
                objects.push(object);
            }
        }
        if !mistakes.is_empty() {
            mistakes.dedup();
            return Err(Failed::Sketch(mistakes));
        }

        let mut theirs = Vec::new();
        for library in &libraries {
            for source in files(library) {
                let object = format!("lib{}.o", theirs.len());
                theirs.push((source, object));
            }
        }
        objects.extend(theirs.iter().map(|(_, object)| object.clone()));
        let mut archive = vec!["rcs".to_owned(), "core.a".to_owned()];
        for (index, source) in files(&core).into_iter().enumerate() {
            let object = format!("core{index}.o");
            archive.push(object.clone());
            theirs.push((source, object));
        }
        compile_all(&compiler, &theirs, &includes)?;
        compiler.tell(BuildStage::Link, 0, 0, None);
        // The Uno's files hold code for link-time optimisation, which its plain
        // `ar` cannot list.
        let ar = match self.board {
            Board::Uno | Board::Nano | Board::Mega => "gcc-ar",
            Board::Esp32S3 | Board::Esp32C3 | Board::Pico => "ar",
        };
        let ran = compiler.run(ar, archive)?;
        if !ran.ok {
            return Err(broken("it could not put its own files together"));
        }

        if self.board == Board::Pico {
            let boot = pico::boot(&self.engine, &self.work).map_err(broken)?;
            if !compiler.run("gcc", boot)?.ok {
                return Err(broken("it could not compile the boot stage"));
            }
        }
        let (tool, link) = match self.board {
            Board::Uno | Board::Nano | Board::Mega => {
                ("gcc", avr_link(self.board.machine(), objects))
            }
            Board::Esp32S3 | Board::Esp32C3 => (
                "g++",
                esp32::link(self.board.esp32(), &self.engine, &self.work, objects),
            ),
            Board::Pico => ("g++", pico::link(&self.engine, &self.work, objects)),
        };
        let ran = compiler.run(tool, link)?;
        if !ran.ok {
            return Err(Failed::Sketch(self.said(&ran.err)));
        }
        let ran = compiler.run("size", vec!["-A".into(), "firmware.elf".into()])?;
        if !ran.ok {
            return Err(broken("it could not measure the firmware"));
        }
        let (flash, ram) = match self.board {
            Board::Uno | Board::Nano | Board::Mega => sizes(&ran.out),
            Board::Esp32S3 | Board::Esp32C3 => esp32::sizes(&ran.out),
            Board::Pico => pico::sizes(&ran.out),
        };
        let (most_flash, most_ram) = self.board.room();
        for (used, most, what) in [
            (flash, most_flash, "program space"),
            (ram, most_ram, "memory"),
        ] {
            if used > most {
                return Err(mistake(format!(
                    "The sketch is too big for {}: it needs {used} bytes of {what}, and there are {most}.",
                    self.board.name()
                )));
            }
        }
        let firmware = match self.board {
            Board::Uno | Board::Nano | Board::Mega => self.hex(&compiler)?,
            Board::Esp32S3 | Board::Esp32C3 => self.image(&compiler)?,
            Board::Pico => self.bin(&compiler)?,
        };
        Ok(Built {
            firmware,
            flash,
            ram,
        })
    }

    fn hex(&self, compiler: &Compiler<'_>) -> Result<Vec<u8>, Failed> {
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
            return Err(broken("it could not write the firmware"));
        }
        fs::read(self.work.join("firmware.hex")).map_err(broken)
    }

    fn bin(&self, compiler: &Compiler<'_>) -> Result<Vec<u8>, Failed> {
        let args = ["-O", "binary", "firmware.elf", "firmware.bin"];
        if !compiler.run("objcopy", args.map(String::from).into())?.ok {
            return Err(broken("it could not write the firmware"));
        }
        fs::read(self.work.join("firmware.bin")).map_err(broken)
    }

    /// The merged flash of an ESP32.
    fn image(&self, compiler: &Compiler<'_>) -> Result<Vec<u8>, Failed> {
        let steps = [
            (esp32::bootloader(&self.engine), "bootloader.bin"),
            ("firmware.elf".to_owned(), "app.bin"),
        ];
        for (index, (from, to)) in steps.into_iter().enumerate() {
            let ran = compiler.run(
                "esptool",
                esp32::image(self.board.esp32(), from, to, index == 1),
            )?;
            if !ran.ok {
                return Err(broken("it could not write the firmware"));
            }
        }
        let read = |path: PathBuf| fs::read(path).map_err(broken);
        esp32::merge(
            &read(self.work.join("bootloader.bin"))?,
            &read(self.engine.join(ESP32_BOOT_APP))?,
            &read(self.work.join("app.bin"))?,
        )
        .ok_or_else(|| broken("its parts do not fit in the flash"))
    }

    fn write(&self, path: &str, contents: &str) -> Result<(), Failed> {
        let to = self.work.join(path);
        let folder = to.parent().unwrap_or(&self.work);
        fs::create_dir_all(folder)
            .and_then(|()| fs::write(&to, contents))
            .map_err(broken)
    }

    /// Compiles a file of the user's to the assembler text `to`, and checks every
    /// file that it included, and that text.
    fn check(
        &self,
        compiler: &Compiler<'_>,
        unit: &str,
        to: &str,
        includes: &[String],
        folders: &[String],
    ) -> Result<Vec<Mistake>, Failed> {
        let extra = ["-S", "-fno-lto", "-H", "-include", FIRST, "-o", to];
        let ran = run_compiler(compiler, unit, &extra, includes)?;
        let outside = !only_below(&ran.raw, folders);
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
        // The sketch's own letters can make this no UTF-8. The directives are
        // ASCII, so they are found all the same.
        let made = fs::read(self.work.join(to)).map_err(broken)?;
        let made = String::from_utf8_lossy(&made).to_ascii_lowercase();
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

    /// Makes the object file of the text that was checked, and of nothing else.
    fn assemble(
        &self,
        compiler: &Compiler<'_>,
        unit: &str,
        checked: &str,
        object: &str,
        folders: &[String],
    ) -> Result<Vec<Mistake>, Failed> {
        let opened = format!("{object}.d");
        let list = format!("-Wa,--MD,{opened}");
        let args = ["-c", self.board.machine(), &list, "-o", object, checked];
        let ran = compiler.run("gcc", args.map(String::from).into())?;
        if !ran.ok {
            // The assembler lists nothing when it fails, so only what it says
            // about the checked text is passed on: a message about another file
            // could quote it.
            let about = format!("{checked}:");
            let said: Vec<&str> = ran
                .err
                .lines()
                .filter(|line| line.starts_with(&about))
                .collect();
            let mut found = self.said(&said.join("\n"));
            for mistake in &mut found {
                if mistake.file.is_none() {
                    mistake.text =
                        format!("The assembler code in {unit} is wrong: {}", mistake.text);
                }
            }
            return Ok(found);
        }
        // What it opened: the checked text, and the sources that the text names
        // for its line numbers, the first of them by its name alone.
        let name = unit.rsplit('/').next().unwrap_or(unit);
        let ours = fs::read(self.work.join(opened)).ok().is_some_and(|list| {
            listed(&list).is_some_and(|files| {
                files.iter().all(|file| {
                    file == checked || file == unit || file == name || below(file, folders)
                })
            })
        });
        if !ours {
            return Ok(vec![Mistake {
                file: None,
                line: None,
                column: None,
                text: format!(
                    "The assembler code in {unit} opens a file that is not the sketch's, so openform does not build it."
                ),
            }]);
        }
        // Compiled code for link-time optimisation, written by hand, would reach
        // the linker's compiler without any check.
        let made = self.work.join(object);
        if fs::metadata(&made).map_err(broken)?.len() > OBJECT {
            return Ok(vec![Mistake {
                file: None,
                line: None,
                column: None,
                text: format!(
                    "The assembler code in {unit} makes far more than {} holds.",
                    self.board.name()
                ),
            }]);
        }
        let bytes = fs::read(made).map_err(broken)?;
        let holds = |mark: &[u8]| bytes.windows(mark.len()).any(|at| at == mark);
        if let Some((_, what)) = MARKS.iter().find(|(mark, _)| holds(mark)) {
            return Ok(vec![Mistake {
                file: None,
                line: None,
                column: None,
                text: format!("The sketch holds {what}, so openform does not build it."),
            }]);
        }
        Ok(Vec::new())
    }

    /// The mistakes in what a step said. Only the words of the compiler's own
    /// error lines are passed on, without paths of this computer.
    fn said(&self, err: &str) -> Vec<Mistake> {
        // The linker names files by the folder's real path.
        let real = fs::canonicalize(&self.work).unwrap_or_else(|_| self.work.clone());
        let folders = [
            format!("{}/", text(&real)),
            format!("{}/", text(&self.work)),
        ];
        let lines: Vec<String> = err
            .lines()
            .map(|line| {
                folders
                    .iter()
                    .fold(line.to_owned(), |line, folder| line.replace(folder, ""))
            })
            .collect();
        let mut found: Vec<_> = lines.iter().filter_map(|l| parse(l)).collect();
        found.dedup();
        if found.is_empty() {
            // Such as a function that is declared and never written.
            let words: Vec<_> = lines
                .iter()
                .filter_map(|line| {
                    ["error: ", "Error: "]
                        .iter()
                        .find_map(|mark| line.split_once(mark).map(|(_, words)| words))
                        .or_else(|| line.find("undefined reference").map(|at| &line[at..]))
                })
                .take(5)
                .collect();
            // The linker says some things without the word "error", such as a
            // library that it cannot find.
            let mut words: Vec<String> = words.into_iter().map(str::to_owned).collect();
            if words.iter().all(|w| w.starts_with("ld returned")) {
                let engine = text(&self.engine);
                let engines = [format!("{engine}/"), format!("{engine}\\"), engine];
                let linker = lines.iter().filter_map(|line| {
                    let at = ["ld: ", "ld.exe: "]
                        .iter()
                        .find_map(|mark| line.split_once(mark).map(|(_, said)| said))?;
                    Some(
                        engines
                            .iter()
                            .fold(at.to_owned(), |line, folder| line.replace(folder, "")),
                    )
                });
                words.splice(0..0, linker.take(5));
            }
            let text = match words.is_empty() {
                true => "The compiler stopped without saying why.".into(),
                false => words.join("\n"),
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

/// The folders that gcc takes files from, as it writes them, from what `-v`
/// makes it say. Each ends with a slash.
fn searched(said: &str) -> Vec<String> {
    said.lines()
        .skip_while(|line| !line.starts_with("#include <...> search starts here:"))
        .skip(1)
        .take_while(|line| !line.starts_with("End of search list."))
        .filter_map(|line| line.strip_prefix(' '))
        .filter(|folder| Path::new(folder).is_absolute())
        .map(|folder| format!("{}/", slashed(folder.trim_end_matches('\r'))))
        .collect()
}

/// Windows's compiler writes both kinds of slash.
fn slashed(path: &str) -> String {
    match cfg!(windows) {
        true => path.replace('\\', "/"),
        false => path.to_owned(),
    }
}

/// Whether a name that gcc or the assembler wrote is below one of these folders.
/// Only the name is judged: a look at the disk could find another file.
fn below(name: &str, folders: &[String]) -> bool {
    let name = slashed(name);
    folders.iter().any(|folder| {
        name.strip_prefix(folder.as_str())
            .is_some_and(|rest| !rest.is_empty() && rest.split('/').all(|part| part != ".."))
    })
}

/// Whether gcc's list of included files, from `-H`, holds only files below these
/// folders. Dots and a space mark a file, and `!` a prepared header that was
/// loaded, which openform never takes. The list that gcc may add after them, of
/// headers without guards, holds paths alone.
fn only_below(said: &[u8], folders: &[String]) -> bool {
    said.split(|byte| *byte == b'\n').all(|line| {
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        let dots = line.iter().take_while(|byte| **byte == b'.').count();
        let rest = &line[dots..];
        if rest.starts_with(b"!") || (dots > 0 && rest.starts_with(b"x ")) {
            return false;
        }
        match rest.strip_prefix(b" ") {
            Some(name) if dots > 0 => std::str::from_utf8(name)
                .is_ok_and(|name| name.trim_start_matches("./") == FIRST || below(name, folders)),
            _ => true,
        }
    })
}

/// The files in the assembler's list of what it opened, which is written for
/// `make`: `object: files`, with `\ ` for a space.
fn listed(list: &[u8]) -> Option<Vec<String>> {
    let list = std::str::from_utf8(list).ok()?;
    let (_, files) = list.split_once(':')?;
    let files = files
        .replace("\\\r\n", " ")
        .replace("\\\n", " ")
        .replace("$$", "$");
    let mut found = vec![String::new()];
    let mut letters = files.chars().peekable();
    while let Some(letter) = letters.next() {
        let word = found.last_mut()?;
        match letter {
            '\\' if matches!(letters.peek(), Some(' ' | '#')) => word.extend(letters.next()),
            c if c.is_whitespace() => found.push(String::new()),
            c => word.push(c),
        }
    }
    found.retain(|word| !word.is_empty());
    Some(found)
}

/// `firmware/a.ino:3:5: error: ...`, and the linker's `firmware/a.ino:3:
/// undefined reference to ...`.
fn parse(line: &str) -> Option<Mistake> {
    // Only a file of the sketch, by the path that it has in the project.
    if !line.starts_with(&format!("{FOLDER}/")) {
        return None;
    }
    let (file, rest) = line.split_once(':')?;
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
    let (tool, mut args) = compiler.build.flags(source);
    args.extend(includes.iter().cloned());
    args.extend(extra.iter().map(|a| (*a).to_owned()));
    args.push(source.to_owned());
    compiler.run(tool, args)
}

fn avr_link(machine: &str, objects: Vec<String>) -> Vec<String> {
    let mut link: Vec<String> = [
        "-w",
        "-Os",
        "-g",
        "-flto",
        "-fuse-linker-plugin",
        "-fno-diagnostics-show-caret",
        "-Wl,--gc-sections",
        machine,
        "-o",
        "firmware.elf",
    ]
    .map(String::from)
    .into();
    link.extend(objects);
    link.extend(["core.a", "-L.", "-lm"].map(String::from));
    link
}

/// Compiles the compiler's own files, a few at once.
fn compile_all(
    compiler: &Compiler<'_>,
    files: &[(PathBuf, String)],
    includes: &[String],
) -> Result<(), Failed> {
    let next = AtomicUsize::new(0);
    // One lock for the count and the telling of it, so that it never goes back.
    let done = Mutex::new(0);
    compiler.tell(BuildStage::Arduino, 0, files.len(), None);
    let work = || {
        while let Some((source, object)) = files.get(next.fetch_add(1, Ordering::Relaxed)) {
            let extra: &[&str] = match compiler.build.board {
                Board::Uno | Board::Nano | Board::Mega => &["-c", "-flto", "-o", object],
                Board::Esp32S3 | Board::Esp32C3 => &["-c", "-DARDUINO_CORE_BUILD", "-o", object],
                Board::Pico => &["-c", "-o", object],
            };
            let ran = run_compiler(compiler, &text(source), extra, includes)?;
            if !ran.ok {
                return Err(broken("it did not compile its own files"));
            }
            let mut done = done
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            *done += 1;
            compiler.tell(BuildStage::Arduino, *done, files.len(), Some(source));
        }
        Ok(())
    };
    let at_once = thread::available_parallelism().map_or(1, |n| n.get().min(AT_ONCE));
    thread::scope(|scope| {
        let workers: Vec<_> = (0..at_once).map(|_| scope.spawn(work)).collect();
        workers.into_iter().try_for_each(|worker| {
            worker
                .join()
                .unwrap_or_else(|_| Err(broken("a step of the build ended early")))
        })
    })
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
