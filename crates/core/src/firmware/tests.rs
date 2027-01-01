use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use base64::Engine as _;
use base64::prelude::BASE64_STANDARD;
use openform_contracts::artifact::Content;
use openform_contracts::command::{
    Answer, Command, CommandError, CommandResult, ErrorCode, Request,
};
use openform_contracts::engine::EngineState;
use openform_contracts::event::Source;
use openform_contracts::firmware::{FirmwareBuild, Mistake};
use openform_contracts::id::{CommandId, ProjectId};
use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
use tempfile::TempDir;

use super::*;
use crate::agents::Computer;
use crate::agents::tests::supervisor;
use crate::handler::Core;

struct Bench {
    dir: TempDir,
    core: Core,
    project: ProjectId,
}

fn ask(core: &Core, command: Command) -> Result<Answer, CommandError> {
    let command_id = CommandId::new();
    match core
        .handle(Request {
            command_id,
            command,
        })
        .result
    {
        CommandResult::Done { answer } => Ok(answer),
        CommandResult::Failed { error } => Err(error),
    }
}

impl Bench {
    fn new() -> Self {
        // A user's folder can have such a name, and openform's own is below it.
        let dir = tempfile::Builder::new()
            .prefix("é ü 日 ")
            .tempdir()
            .unwrap();
        let mut computer = Computer::this();
        computer.supervisor = supervisor();
        let core = Core::on(dir.path().join("data"), Source::Test, computer);
        let create = Command::CreateProject {
            folder: dir.path().join("arm").to_str().unwrap().into(),
            name: "Arm".into(),
        };
        let Ok(Answer::Project(opened)) = ask(&core, create) else {
            panic!("no project");
        };
        let project = opened.project.manifest.id;
        Self { dir, core, project }
    }

    fn folder(&self) -> PathBuf {
        self.dir.path().join("arm").join(FOLDER)
    }

    fn sketch(&self, files: &[(&str, &str)]) {
        let folder = self.folder();
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        for (name, text) in files {
            fs::write(folder.join(name), text).unwrap();
        }
    }

    fn build(&self) -> Result<FirmwareBuild, CommandError> {
        let project_id = self.project.clone();
        match ask(&self.core, Command::BuildFirmware { project_id })? {
            Answer::Built(built) => Ok(*built),
            other => panic!("{other:?}"),
        }
    }

    /// The one mistake of a build that must fail.
    fn refused(&self) -> Mistake {
        let built = self.build().unwrap();
        assert!(built.saved.is_none(), "{built:?}");
        built.mistakes[0].clone()
    }

    /// Puts the board that the twin would call `model` into the design.
    fn hold(&self, model: &str) {
        let part = include_str!("../../../../tests/fixtures/projects/v4/parts/board.json")
            .replace("uno-r3", model);
        let instance = include_str!("../../../../tests/fixtures/projects/v4/instances/board.json");
        let records = [
            ProjectRecord::Part(serde_json::from_str(&part).unwrap()),
            ProjectRecord::Instance(serde_json::from_str(instance).unwrap()),
        ];
        let edits = records
            .map(|record| Edit::Write {
                record: Box::new(record),
                based_on: None,
            })
            .into();
        let project_id = self.project.clone();
        ask(&self.core, Command::ChangeProject { project_id, edits }).unwrap();
    }

    fn compiler(&self) -> EngineState {
        self.state_of("arduino-uno")
    }

    fn state_of(&self, id: &str) -> EngineState {
        let Ok(Answer::Engines(engines)) = ask(&self.core, Command::ReadEngines) else {
            panic!("no engines");
        };
        let found = engines.list.into_iter().find(|e| e.id == id);
        found.unwrap().state
    }
}

#[test]
fn without_the_compiler_the_user_is_asked_for_it() {
    let bench = Bench::new();
    bench.sketch(&[("main.ino", "void setup() {}\nvoid loop() {}\n")]);
    assert_eq!(bench.compiler(), EngineState::Absent);
    assert_eq!(bench.build().unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(bench.compiler(), EngineState::Wanted);
    // With an ESP32-S3 in the design, it is the other compiler that is needed.
    assert_eq!(bench.state_of("esp32-s3"), EngineState::Absent);
    bench.hold("esp32-s3");
    assert_eq!(bench.build().unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(bench.state_of("esp32-s3"), EngineState::Wanted);
}

#[test]
fn what_only_the_linker_says_is_passed_on_without_the_compilers_folder() {
    let dir = TempDir::new().unwrap();
    let engine = dir.path().join("engine");
    let launcher = Launcher {
        supervisor: supervisor(),
        notes: dir.path().join("notes"),
    };
    let allow =
        |_: &Path, _: &Program| -> Result<EnginePermit, Refused> { Err(Refused::Withdrawn) };
    let build = Build {
        board: Board::Esp32S3,
        allow: &allow,
        launcher: &launcher,
        engine: engine.clone(),
        work: dir.path().join("work"),
        tell: &|_| {},
        stopped: &|| false,
        begun: Instant::now(),
    };
    let said = format!(
        "{0}/gcc/bin/ld.exe: cannot find {0}/sdk/lib/libx.a: No such file\ncollect2.exe: error: ld returned 1 exit status\n",
        engine.to_str().unwrap()
    );
    assert_eq!(
        build.said(&said)[0].text,
        "cannot find sdk/lib/libx.a: No such file\nld returned 1 exit status"
    );
}

#[test]
fn what_the_compiler_says_is_read() {
    let found = parse("firmware/a.ino:3:5: error: 'x' was not declared").unwrap();
    assert_eq!(
        (found.file.as_deref(), found.line, found.column),
        (Some("firmware/a.ino"), Some(3), Some(5))
    );
    let found = parse("firmware/a.ino:7: undefined reference to `go()'").unwrap();
    assert_eq!((found.line, found.column), (Some(7), None));
    assert!(parse("firmware/a.ino:3:5: note: declared here").is_none());
    assert!(parse("/usr/include/stdio.h:3:5: error: no").is_none());
    assert!(parse("/x/firmware/a.ino:3:5: error: no").is_none());
    assert_eq!(sizes(".data 4 8\n.text 100 0\n.bss 2 0\n"), (104, 6));
    assert!(is_source("arm.ino") && is_source("keys.h"));
    for other in ["arm.hex", "-x.cpp", ".hidden.ino", "a\nb.c", "boot.S"] {
        assert!(!is_source(other), "{other}");
    }
}

const ARM: &str = "#include <Servo.h>\nServo arm;\nvoid setup() {\n  arm.attach(9);\n  Serial.begin(9600);\n}\nvoid loop() {\n  move(angle);\n}\n";
const MOVE: &str = "#include \"angle.h\"\nvoid move(int to) { arm.write(to); delay(15); }\n";

/// The real compiler. Run with `--ignored`; it needs the internet.
#[test]
#[ignore = "downloads about 60 MB from downloads.arduino.cc"]
fn the_real_compiler_builds_a_sketch_and_names_mistakes() {
    let bench = Bench::new();
    let install = Command::InstallEngine {
        engine_id: "arduino-uno".into(),
    };
    ask(&bench.core, install).unwrap();
    while bench.compiler() == EngineState::Downloading {
        thread::sleep(Duration::from_millis(200));
    }
    assert_eq!(bench.compiler(), EngineState::Installed);

    // Tabs, a header, a library, and a function used before it is written.
    bench.sketch(&[
        ("arm.ino", ARM),
        ("move.ino", MOVE),
        ("angle.h", "const int angle = 90;\n"),
    ]);
    // `angle` is used in a tab that comes before the one that includes it.
    let early = bench.refused();
    assert_eq!(
        (early.file.as_deref(), early.line),
        (Some("firmware/arm.ino"), Some(8)),
        "{early:?}"
    );
    let arm = format!("#include \"angle.h\"\n{ARM}");
    bench.sketch(&[
        ("arm.ino", &arm),
        ("move.ino", MOVE),
        ("angle.h", "#pragma once\nconst int angle = 90;\n"),
    ]);
    let begun = std::time::Instant::now();
    let built = bench.build().unwrap();
    let _ =
        std::io::stdout().write_all(format!("a build took {:.1?}\n", begun.elapsed()).as_bytes());
    assert_eq!(built.mistakes, []);
    assert!(
        built.flash_bytes > 1_000 && built.ram_bytes > 9,
        "{built:?}"
    );
    let saved = built.saved.unwrap();
    assert_eq!(saved.result.version, 1);
    let read = Command::ReadResult {
        project_id: bench.project.clone(),
        result: saved.result.clone(),
        path: "firmware.hex".parse().unwrap(),
    };
    let Ok(Answer::File(Content::Text(hex))) = ask(&bench.core, read) else {
        panic!("no firmware");
    };
    assert!(hex.starts_with(':') && hex.trim_end().ends_with(":00000001FF"));
    // The same again is the same version.
    assert_eq!(bench.build().unwrap().saved.unwrap().result.version, 1);

    bench.sketch(&[("main.ino", "void setup() {}\nvoid loop() {\n  nope();\n}\n")]);
    let wrong = bench.refused();
    assert_eq!(
        (wrong.file.as_deref(), wrong.line),
        (Some("firmware/main.ino"), Some(3)),
        "{wrong:?}"
    );

    bench.sketch(&[(
        "main.ino",
        "void gone();\nvoid setup() { gone(); }\nvoid loop() {}\n",
    )]);
    assert!(bench.refused().text.contains("gone"));

    bench.sketch(&[(
        "main.cpp",
        "#include <Arduino.h>\nconst uint8_t big[20000] PROGMEM = {1};\nconst uint8_t more[20000] PROGMEM = {1};\n\
         void setup() {}\nvoid loop() { PORTB = pgm_read_byte(&big[millis() % 20000]) + pgm_read_byte(&more[millis() % 20000]); }\n",
    )]);
    let big = bench.refused();
    assert!(big.text.contains("too big"), "{big:?}");

    // Nothing else of this computer gets into the firmware.
    // In a folder with a plain name: Windows's compiler cannot open a path with
    // other letters, and it is to be refused, not to fail.
    let outside = TempDir::new().unwrap();
    let secret = outside.path().join("secret.h");
    // The text could be taken for an error line, if the compiler quoted it.
    fs::write(&secret, "const char secret[] = \"error: hidden\";\n").unwrap();
    // The same beside the project, for the include that goes up to it.
    fs::copy(&secret, bench.dir.path().join("secret.h")).unwrap();
    let secret = secret.to_str().unwrap().replace('\\', "/");
    for include in [
        format!("#define P \"{secret}\"\n#include P"),
        "#include \"../../../secret.h\"".into(),
    ] {
        let sketch = format!("{include}\nvoid setup() {{}}\nvoid loop() {{}}\n");
        bench.sketch(&[("main.ino", &sketch)]);
        let refused = bench.refused();
        assert!(refused.text.contains("includes a file"), "{refused:?}");
    }
    // Nor when so many includes come first that the list of them is cut off.
    let many = format!(
        "{}#define P \"{secret}\"\n#include P\nvoid setup() {{}}\nvoid loop() {{}}\n",
        "#include \"many.h\"\n".repeat(60)
    );
    bench.sketch(&[
        ("main.ino", &many),
        ("empty.h", ""),
        ("many.h", &"#include \"empty.h\"\n".repeat(1_000)),
    ]);
    let refused = bench.refused();
    assert!(refused.text.contains("more often"), "{refused:?}");
    the_five_ways_to_read_another_file(&bench, &secret);
    another_name_and_a_prepared_header(&bench, &secret);
    #[cfg(unix)]
    another_file_than_was_checked(&bench, &secret);

    stop_ends_a_running_build(&bench);

    assert!(
        !Path::new(&bench.dir.path().join("data/builds"))
            .read_dir()
            .unwrap()
            .any(|_| true)
    );
}

/// The Stop button, pressed while the compiler is at its own files.
fn stop_ends_a_running_build(bench: &Bench) {
    bench.sketch(&[("main.ino", "void setup() {}\nvoid loop() {}\n")]);
    let work = bench.dir.path().join("data/builds");
    let work = work.join(std::process::id().to_string());
    let mistake = thread::scope(|scope| {
        let build = scope.spawn(|| bench.refused());
        while !work.join("core0.o").exists() {
            assert!(!build.is_finished(), "it ended before Stop was pressed");
            thread::sleep(Duration::from_millis(2));
        }
        ask(&bench.core, Command::StopBuild).unwrap();
        build.join().unwrap()
    });
    assert_eq!(mistake.text, "The build was stopped.");
}

/// What the security read of 28 December tried. `secret` holds
/// "hidden".
fn the_five_ways_to_read_another_file(bench: &Bench, secret: &str) {
    // The bytes of "hidden" as the firmware file would hold them.
    const HIDDEN: &str = "68696464656E";
    let kept_out = |what: &str| {
        let built = bench.build().unwrap();
        let said = format!("{:?}", built.mistakes);
        assert!(!said.contains("hidden"), "{what}: {said}");
        if let Some(saved) = built.saved {
            let read = Command::ReadResult {
                project_id: bench.project.clone(),
                result: saved.result,
                path: "firmware.hex".parse().unwrap(),
            };
            let Ok(Answer::File(Content::Text(hex))) = ask(&bench.core, read) else {
                panic!("no firmware");
            };
            let data: String = hex
                .lines()
                .map(|l| &l[9..l.len().saturating_sub(2).max(9)])
                .collect();
            assert!(!data.contains(HIDDEN), "{what}");
        }
        built.mistakes
    };
    let main = "void setup() {}\nvoid loop() {}\n";
    let asm = |directive: &str| format!("asm(\"{directive} \\\"{secret}\\\"\");");

    // 1. A header of the sketch named like one of the compiler's own. The sketch
    // sees nothing in it, and the compiler's own files would.
    let mine = format!("#define MINE\n#include <Arduino.h>\n{main}");
    for hidden in [
        asm(".incbin"),
        format!("#define P \"{secret}\"\n#include P"),
    ] {
        let header =
            format!("#pragma once\n#include_next <stdlib.h>\n#ifndef MINE\n{hidden}\n#endif\n");
        bench.sketch(&[("main.cpp", &mine), ("stdlib.h", &header)]);
        kept_out("a header named like the compiler's");
    }
    // 2. Capital letters.
    for directive in [".incbin", ".INCBIN", ".InClUdE"] {
        let sketch = format!("void setup() {{ {} }}\nvoid loop() {{}}\n", asm(directive));
        bench.sketch(&[("main.ino", &sketch)]);
        let found = kept_out(directive);
        assert!(found[0].text.contains("assembler's"), "{found:?}");
    }
    // 3. Code that only link-time optimisation would have brought back.
    let late = format!(
        "int g();\nvoid setup() {{ int v = g(); if (__builtin_constant_p(v)) {} }}\nvoid loop() {{}}\n",
        asm(".incbin")
    );
    bench.sketch(&[("main.ino", &late), ("a.cpp", "int g() { return 1; }\n")]);
    kept_out("link-time optimisation");
    // The same, as compiled code for the linker's compiler, written by hand.
    bench.sketch(&[(
        "main.ino",
        "asm(\".section .gnu.lto_.opts,\\\"e\\\",@progbits\\n.byte 0\\n.text\");\n\
         void setup() {}\nvoid loop() {}\n",
    )]);
    let found = kept_out("handwritten link-time code");
    assert!(found[0].text.contains("link-time"), "{found:?}");
    // 4. An include after more than openform reads of the list of them.
    let many = format!(
        "{}#define P \"{secret}\"\n#include P\n{main}",
        "#include \"many.h\"\n".repeat(60)
    );
    bench.sketch(&[
        ("main.ino", &many),
        ("empty.h", ""),
        ("many.h", &"#include \"empty.h\"\n".repeat(1_000)),
    ]);
    let found = kept_out("a cut list of includes");
    assert!(found[0].text.contains("more often"), "{found:?}");
    // 5. A mistake that is said to be in another file, whose line the compiler quoted.
    let pointed =
        format!("void setup() {{\n#line 1 \"{secret}\"\n  nope();\n}}\nvoid loop() {{}}\n");
    bench.sketch(&[("main.ino", &pointed)]);
    let found = kept_out("a mistake in another file");
    assert!(found[0].text.contains("nope"), "{found:?}");
}

/// What the second security read tried: another name for `.irp`, and a prepared
/// header. And what else it asked for.
fn another_name_and_a_prepared_header(bench: &Bench, secret: &str) {
    let main = "void setup() {}\nvoid loop() {}\n";
    // `.irep` is `.irp` by another name, and spells what follows.
    let spelled = format!(
        "asm(\".section .init9\\n.irep x,c\\n.in\\\\x\\\\()bin \\\"{secret}\\\"\\n.endr\\n.balign 2\\n.text\");\n{main}"
    );
    bench.sketch(&[("main.ino", &spelled)]);
    let found = bench.refused();
    assert!(found.text.contains(".irep"), "{found:?}");

    // A header from outside, made ready beside the file that includes it.
    let header = bench.dir.path().join("arm").join("h.h");
    fs::write(&header, "int hidden(void) { return 1; }\n").unwrap();
    // From the build's folder up to the project's.
    let cpp = format!("#include \"../../../../arm/h.h\"\n#include <Arduino.h>\n{main}");
    bench.sketch(&[("main.cpp", &cpp)]);
    let found = bench.refused();
    assert!(found.text.contains("includes a file"), "{found:?}");

    bench.sketch(&[(
        "main.ino",
        &format!("#include \"//server/share/x.h\"\n{main}"),
    )]);
    let found = bench.refused();
    assert!(found.text.contains("another computer"), "{found:?}");
    assert_eq!(found.line, Some(1));

    bench.sketch(&[("main.ino", &format!("asm(\".space 40000000,1\");\n{main}"))]);
    let found = bench.refused();
    assert!(found.text.contains("far more"), "{found:?}");

    // A letter that is no UTF-8 is not openform's failure.
    bench.sketch(&[("main.ino", &format!("asm(\"# \\xff\");\n{main}"))]);
    assert!(bench.build().unwrap().saved.is_some());

    // The assembler's own mistakes are still told.
    bench.sketch(&[("main.ino", &format!("asm(\"nonsense\");\n{main}"))]);
    let found = bench.refused();
    assert!(found.text.contains("nonsense"), "{found:?}");
}

#[test]
fn what_the_assembler_opened_is_read() {
    let files = |list: &str| listed(list.as_bytes()).unwrap();
    assert_eq!(files("user0.o: user0.s\n"), ["user0.s"]);
    assert_eq!(
        files("user0.o: \\\n user0.s /a\\ b/x C:\\y\n"),
        ["user0.s", "/a b/x", "C:\\y"]
    );
    assert!(listed(b"").is_none());

    let folders = ["/e/bin/../inc/".to_owned(), "firmware/".to_owned()];
    assert!(only_below(
        b". /e/bin/../inc/a.h\n.. firmware/b.h\n./openform+first.h\n",
        &folders
    ));
    for other in [
        &b". /x"[..],
        b". firmware/../x",
        b". /e/bin/../inc/../x",
        b". firmware/a\xff",
        b"! firmware/a.h.gch",
        b"..x firmware/a.h.gch",
    ] {
        assert!(!only_below(other, &folders), "{other:?}");
    }
    assert!(listed(b"a: /x\xff").is_none());
}

/// What the security read of PR 195 tried: a look at the disk after gcc could
/// find another file than gcc had opened.
#[cfg(unix)]
fn another_file_than_was_checked(bench: &Bench, secret: &str) {
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::symlink;

    let main = "void setup() {}\nvoid loop() {}\n";
    let project = bench.dir.path().join("arm");
    let project = project.to_str().unwrap();
    let ours = header_of_the_compiler(&bench.dir.path().join("data"));

    // A name that is no UTF-8, beside the one that it reads as.
    let read_as = Path::new(project).join("a\u{fffd}");
    let opened = Path::new(project).join(std::ffi::OsStr::from_bytes(b"a\xff"));
    symlink(&ours, &read_as).unwrap();
    symlink(secret, &opened).unwrap();
    let sketch = format!("#line 1 \"{project}/a\\377\"\n#include __FILE__\n{main}");
    bench.sketch(&[("main.cpp", &sketch)]);
    let found = bench.refused();
    assert!(found.text.contains("includes a file"), "{found:?}");

    // A link that could lead to the compiler's header at one look and elsewhere
    // at the next is refused by its name.
    let link = Path::new(project).join("r.h");
    symlink(&ours, &link).unwrap();
    let sketch = format!("#define P \"{}\"\n#include P\n{main}", link.display());
    bench.sketch(&[("main.cpp", &sketch)]);
    let found = bench.refused();
    assert!(found.text.contains("includes a file"), "{found:?}");

    // Written so, it is refused before the compiler runs. So is what would take
    // all the memory there is.
    for include in [secret, "/dev/zero"] {
        bench.sketch(&[("main.ino", &format!("#include \"{include}\"\n{main}"))]);
        let found = bench.refused();
        assert!(found.text.contains("from the top"), "{found:?}");
    }
    // And through a macro, the memory is capped.
    bench.sketch(&[(
        "main.ino",
        &format!("#define Z \"/dev/zero\"\n#include Z\n{main}"),
    )]);
    assert!(bench.refused().file.is_none());

    let link = format!("asm(\".section .gnu_debuglink\\n.asciz \\\"x\\\"\\n.text\");\n{main}");
    bench.sketch(&[("main.ino", &link)]);
    let found = bench.refused();
    assert!(found.text.contains("linker"), "{found:?}");
}

#[test]
fn a_large_sketch_is_refused_and_a_stop_ends_a_build() {
    let dir = TempDir::new().unwrap();
    let engine = dir.path().join("engine");
    let launcher = Launcher {
        supervisor: supervisor(),
        notes: dir.path().join("notes"),
    };
    let allow = |_: &Path, _: &Program| -> Result<EnginePermit, Refused> {
        panic!("nothing is run for a sketch that is too large");
    };
    let build = Build {
        board: Board::Uno,
        allow: &allow,
        launcher: &launcher,
        engine,
        work: dir.path().join("work"),
        tell: &|_| {},
        stopped: &|| true,
        begun: Instant::now(),
    };
    let large = [("firmware/a.ino".to_owned(), " ".repeat(LETTERS + 1))];
    let Err(Failed::Sketch(found)) = build.run(&large) else {
        panic!("built");
    };
    assert!(found[0].text.contains("larger than"), "{found:?}");
}

#[test]
fn a_config_file_of_the_project_does_not_reach_the_work_folder() {
    let dir = TempDir::new().unwrap();
    let work = dir.path().join("work");
    let launcher = Launcher {
        supervisor: supervisor(),
        notes: dir.path().join("notes"),
    };
    // Asked once the sketch is written, and before anything is run.
    let allow = |_: &Path, _: &Program| -> Result<EnginePermit, Refused> {
        assert!(work.join("firmware/a.cpp").is_file());
        for name in ["esptool.cfg", "setup.cfg", "tox.ini"] {
            assert!(!work.join("firmware").join(name).exists(), "{name}");
            assert!(!work.join(name).exists(), "{name}");
        }
        Err(Refused::Withdrawn)
    };
    let build = Build {
        board: Board::Esp32S3,
        allow: &allow,
        launcher: &launcher,
        engine: dir.path().join("engine"),
        work: work.clone(),
        tell: &|_| {},
        stopped: &|| false,
        begun: Instant::now(),
    };
    let sources = ["a.cpp", "esptool.cfg", "setup.cfg", "tox.ini"]
        .map(|name| (format!("firmware/{name}"), "[esptool]\n".to_owned()));
    assert!(matches!(build.run(&sources), Err(Failed::Other(_))));
}

/// `Arduino.h` of the installed compiler, wherever it was unpacked to.
#[cfg(unix)]
fn header_of_the_compiler(folder: &Path) -> PathBuf {
    fn find(folder: &Path) -> Option<PathBuf> {
        fs::read_dir(folder).ok()?.flatten().find_map(|entry| {
            let path = entry.path();
            match path.is_dir() {
                true => find(&path),
                false => path.ends_with("Arduino.h").then_some(path),
            }
        })
    }
    find(folder).expect("the compiler holds Arduino.h")
}

/// The same engine for a Nano and a Mega, with the libraries and the pins that
/// each board has of its own.
#[test]
#[ignore = "downloads about 60 MB from downloads.arduino.cc"]
fn the_real_compiler_builds_for_a_nano_and_a_mega() {
    let sketch = "#include <Servo.h>\n#include <Wire.h>\n#include <SPI.h>\n#include <EEPROM.h>\n\
        #include <SoftwareSerial.h>\nServo arm;\nSoftwareSerial other(10, 11);\n\
        void setup() { arm.attach(9); Wire.begin(); SPI.begin(); other.begin(9600); Serial.begin(9600); }\n\
        void loop() { Serial.println(EEPROM.read(0) + analogRead(LAST)); }\n";
    for (model, last, most) in [
        (
            "nano-v3",
            "A7 + sizeof(char[NUM_ANALOG_INPUTS == 8 ? 1 : -1])",
            30_720,
        ),
        ("mega2560", "A15 + Serial3.available()", 253_952),
    ] {
        let bench = Bench::new();
        let engine_id = "arduino-uno".to_owned();
        ask(&bench.core, Command::InstallEngine { engine_id }).unwrap();
        while bench.compiler() == EngineState::Downloading {
            thread::sleep(Duration::from_millis(200));
        }
        bench.hold(model);
        bench.sketch(&[("main.ino", &sketch.replace("LAST", last))]);
        let built = bench.build().unwrap();
        assert_eq!(built.mistakes, [], "{model}");
        assert_eq!(built.flash_most, most);
        assert!(built.flash_bytes > 1_000, "{built:?}");
    }
}

const KEYBOARD: &str = r#"#include <USB.h>
#include <USBHIDKeyboard.h>
#include <Wire.h>
USBHIDKeyboard keyboard;
const int key = 4;
void setup() {
  Serial.begin(115200);
  pinMode(key, INPUT_PULLUP);
  Wire.begin(8, 9);
  keyboard.begin();
  USB.begin();
  say("ready");
}
void loop() {
  if (digitalRead(key) == LOW) {
    keyboard.write('a');
    say(__FILE__);
    delay(200);
  }
}
void say(const char *words) { Serial.println(words); }
"#;

/// The same for an ESP32-S3, through a design that holds that board.
/// The same for an ESP32-C3, with a library of the core.
#[test]
#[ignore = "downloads about 400 MB from dl.espressif.com"]
fn the_real_esp32_c3_compiler_builds_a_sketch() {
    let bench = Bench::new();
    bench.hold("esp32-c3");
    let engine_id = "esp32-c3".to_owned();
    bench.sketch(&[(
        "main.ino",
        "#include <Wire.h>\nvoid setup() {\n  Serial.begin(115200);\n  pinMode(3, OUTPUT);\n  Wire.begin(6, 7);\n  Serial.println(\"ready\");\n}\nvoid loop() {\n  digitalWrite(3, HIGH);\n  delay(100);\n  digitalWrite(3, LOW);\n  delay(100);\n}\n",
    )]);
    ask(&bench.core, Command::InstallEngine { engine_id }).unwrap();
    while bench.state_of("esp32-c3") == EngineState::Downloading {
        thread::sleep(Duration::from_millis(200));
    }
    assert_eq!(bench.state_of("esp32-c3"), EngineState::Installed);
    let built = bench.build().unwrap();
    assert_eq!(built.mistakes, []);
    let read = Command::ReadResult {
        project_id: bench.project.clone(),
        result: built.saved.unwrap().result,
        path: "firmware.bin".parse().unwrap(),
    };
    let Ok(Answer::File(Content::Base64(bin))) = ask(&bench.core, read) else {
        panic!("no firmware");
    };
    let flash = BASE64_STANDARD.decode(bin).unwrap();
    // The chip's number is in the header of the bootloader.
    assert_eq!((flash[0], flash[12]), (0xe9, 5));
    if let Ok(to) = std::env::var("OPENFORM_KEEP_FIRMWARE") {
        fs::write(to, &flash).unwrap();
    }
}

#[test]
#[ignore = "downloads about 370 MB from dl.espressif.com"]
fn the_real_esp32_compiler_builds_a_keyboard() {
    let bench = Bench::new();
    bench.hold("esp32-s3");
    let engine_id = "esp32-s3".to_owned();
    bench.sketch(&[("main.ino", KEYBOARD)]);
    ask(&bench.core, Command::InstallEngine { engine_id }).unwrap();
    while bench.state_of("esp32-s3") == EngineState::Downloading {
        thread::sleep(Duration::from_millis(200));
    }
    assert_eq!(bench.state_of("esp32-s3"), EngineState::Installed);

    let firmware = || {
        let begun = std::time::Instant::now();
        let built = bench.build().unwrap();
        let _ = std::io::stdout()
            .write_all(format!("a build took {:.1?}\n", begun.elapsed()).as_bytes());
        assert_eq!(built.mistakes, []);
        assert_eq!((built.flash_most, built.ram_most), (1_310_720, 327_680));
        assert!(
            built.flash_bytes > 100_000 && built.ram_bytes > 1_000,
            "{built:?}"
        );
        let saved = built.saved.unwrap();
        let read = Command::ReadResult {
            project_id: bench.project.clone(),
            result: saved.result.clone(),
            path: "firmware.bin".parse().unwrap(),
        };
        let Ok(Answer::File(Content::Base64(bin))) = ask(&bench.core, read) else {
            panic!("no firmware");
        };
        (saved.result.version, BASE64_STANDARD.decode(bin).unwrap())
    };
    // esptool would stop at this, if it saw it.
    fs::write(bench.folder().join("esptool.cfg"), "not a config file").unwrap();
    let (version, flash) = firmware();
    assert_eq!(version, 1);
    assert_eq!(
        (flash[0], flash[0x8000], flash[0x10000]),
        (0xe9, 0xaa, 0xe9)
    );
    let holds = |words: &str| flash.windows(words.len()).any(|at| at == words.as_bytes());
    // No folder of this computer is in the firmware.
    let home = bench.dir.path().file_name().unwrap().to_str().unwrap();
    assert!(holds("firmware/main.ino") && !holds(home));
    if let Ok(to) = std::env::var("OPENFORM_KEEP_FIRMWARE") {
        fs::write(to, &flash).unwrap();
    }
    // The same again is the same version.
    let (again, second) = firmware();
    if let Ok(to) = std::env::var("OPENFORM_KEEP_FIRMWARE") {
        fs::write(format!("{to}.2"), &second).unwrap();
    }
    assert_eq!(again, 1);

    // Libraries that ask for further libraries.
    bench.sketch(&[(
        "main.ino",
        "#include <WiFi.h>\n#include <WebServer.h>\n#include <Preferences.h>\nWebServer server(80);\n\
         void setup() { WiFi.softAP(\"x\"); server.begin(); }\nvoid loop() { server.handleClient(); }\n",
    )]);
    assert_eq!(firmware().0, 2);

    bench.sketch(&[("main.ino", "void setup() {}\nvoid loop() {\n  nope();\n}\n")]);
    let wrong = bench.refused();
    assert_eq!(
        (wrong.file.as_deref(), wrong.line),
        (Some("firmware/main.ino"), Some(3)),
        "{wrong:?}"
    );

    // Nothing else of this computer gets into the firmware.
    let outside = bench.dir.path().join("secret.h");
    fs::write(&outside, "const char secret[] = \"hidden\";\n").unwrap();
    let outside = outside.to_str().unwrap().replace('\\', "/");
    let main = "void setup() {}\nvoid loop() {}\n";
    let include = format!("#define P \"{outside}\"\n#include P\n{main}");
    bench.sketch(&[("main.ino", &include)]);
    assert!(bench.refused().text.contains("includes a file"));
    let asm = format!("asm(\".incbin \\\"{outside}\\\"\");\n{main}");
    bench.sketch(&[("main.ino", &asm)]);
    assert!(bench.refused().text.contains("assembler's"));

    // Without the board in the design, what was built for it is out of date.
    let folder = bench.dir.path().join("arm").to_str().unwrap().to_owned();
    let Ok(Answer::Project(opened)) = ask(&bench.core, Command::OpenProject { folder }) else {
        panic!("no project");
    };
    let records = opened.revisions.iter();
    let (target, based_on) = records
        .filter_map(|r| Some((r.target.clone(), r.revision.clone()?)))
        .find(|(target, _)| matches!(target, RecordRef::Instance(_)))
        .unwrap();
    bench.sketch(&[("main.ino", KEYBOARD)]);
    let out_of_date = || {
        let project_id = bench.project.clone();
        let Ok(Answer::OutOfDate(all)) = ask(&bench.core, Command::ListOutOfDate { project_id })
        else {
            panic!("no list");
        };
        all.iter().any(|a| a.artifact_id.as_str() == "firmware")
    };
    firmware();
    assert!(!out_of_date());
    let edits = vec![Edit::Remove { target, based_on }];
    let project_id = bench.project.clone();
    ask(&bench.core, Command::ChangeProject { project_id, edits }).unwrap();
    assert!(out_of_date());
}

#[test]
#[ignore = "downloads about 250 MB from github.com"]
fn the_real_pico_compiler_builds_a_sketch() {
    let bench = Bench::new();
    bench.hold("pico");
    bench.sketch(&[(
        "main.ino",
        "#include <Servo.h>\n#include <Wire.h>\n#include <SPI.h>\n#include <EEPROM.h>\n\
         #include <SoftwareSerial.h>\n#include <vector>\nServo s;\n\
         void setup() { Serial.begin(115200); Serial1.begin(9600); pinMode(LED_BUILTIN, OUTPUT);\n\
         s.attach(2); Wire.begin(); SPI.begin(); EEPROM.begin(256); }\n\
         void loop() { std::vector<float> v{analogRead(A0) * 1.5f}; digitalWriteFast(25, !digitalReadFast(25));\n\
         tone(3, 440); delayMicroseconds(5); Serial.printf(\"%f %d\\n\", v[0], rp2040.f_cpu() / 7);\n\
         analogWrite(4, 100); shiftOut(5, 6, MSBFIRST, 1); s.write(90); delay(500); }\n",
    )]);
    let engine_id = "pico".to_owned();
    ask(&bench.core, Command::InstallEngine { engine_id }).unwrap();
    while bench.state_of("pico") == EngineState::Downloading {
        thread::sleep(Duration::from_millis(200));
    }
    assert_eq!(bench.state_of("pico"), EngineState::Installed);
    let begun = std::time::Instant::now();
    let built = bench.build().unwrap();
    let _ = std::io::stdout()
        .write_all(format!("a build took {:.1?}: {built:?}\n", begun.elapsed()).as_bytes());
    assert_eq!(built.mistakes, []);
    assert_eq!((built.flash_most, built.ram_most), (2_093_056, 262_144));
    assert!(built.flash_bytes > 20_000 && built.ram_bytes > 1_000);

    bench.sketch(&[("main.ino", "void setup() {}\nvoid loop() {\n  nope();\n}\n")]);
    let wrong = bench.refused();
    assert_eq!(
        (wrong.file.as_deref(), wrong.line),
        (Some("firmware/main.ino"), Some(3)),
        "{wrong:?}"
    );
}
