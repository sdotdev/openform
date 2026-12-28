use std::fs;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use openform_contracts::artifact::Content;
use openform_contracts::command::{
    Answer, Command, CommandError, CommandResult, ErrorCode, Request,
};
use openform_contracts::engine::EngineState;
use openform_contracts::event::Source;
use openform_contracts::firmware::{FirmwareBuild, Mistake};
use openform_contracts::id::{CommandId, ProjectId};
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
        let dir = TempDir::new().unwrap();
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

    fn compiler(&self) -> EngineState {
        let Ok(Answer::Engines(engines)) = ask(&self.core, Command::ReadEngines) else {
            panic!("no engines");
        };
        let found = engines.list.into_iter().find(|e| e.id == "arduino-uno");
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
}

#[test]
fn what_the_compiler_says_is_read() {
    let found = parse("firmware/a.ino:3:5: error: 'x' was not declared").unwrap();
    assert_eq!(
        (found.file.as_deref(), found.line, found.column),
        (Some("firmware/a.ino"), Some(3), Some(5))
    );
    let found = parse("/tmp/x/firmware/a.ino:7: undefined reference to `go()'").unwrap();
    assert_eq!((found.line, found.column), (Some(7), None));
    assert!(parse("firmware/a.ino:3:5: note: declared here").is_none());
    assert!(parse("/usr/include/stdio.h:3:5: error: no").is_none());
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
    let built = bench.build().unwrap();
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
    assert!(bench.refused().text.contains("too big"));

    // Nothing else of this computer gets into the firmware.
    let secret = bench.dir.path().join("secret.h");
    fs::write(&secret, "const char secret[] = \"hidden\";\n").unwrap();
    let secret = secret.to_str().unwrap().replace('\\', "/");
    for include in [secret.as_str(), "../../../secret.h"] {
        let sketch = format!("#include \"{include}\"\nvoid setup() {{}}\nvoid loop() {{}}\n");
        bench.sketch(&[("main.ino", &sketch)]);
        let refused = bench.refused();
        assert!(refused.text.contains("includes a file"), "{refused:?}");
    }
    // Nor when so many includes come first that the list of them is cut off.
    let many = format!(
        "{}#include \"{secret}\"\nvoid setup() {{}}\nvoid loop() {{}}\n",
        "#include \"empty.h\"\n".repeat(60_000)
    );
    bench.sketch(&[("main.ino", &many), ("empty.h", "")]);
    let refused = bench.refused();
    assert!(refused.text.contains("more often"), "{refused:?}");
    let copy =
        format!("void setup() {{ asm(\".inc\" \"bin \\\"{secret}\\\"\"); }}\nvoid loop() {{}}\n");
    bench.sketch(&[("main.ino", &copy)]);
    let refused = bench.refused();
    assert!(refused.text.contains(".incbin"), "{refused:?}");

    assert!(
        !Path::new(&bench.dir.path().join("data/builds"))
            .read_dir()
            .unwrap()
            .any(|_| true)
    );
}
