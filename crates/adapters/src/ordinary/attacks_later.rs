//! Lines that got past the check in a second independent review. Only `check` is
//! called. Nothing is run.
use super::*;

fn project() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let at = dir.path();
    for folder in ["build", "sub", "x", ".git"] {
        fs::create_dir_all(at.join(folder)).unwrap();
    }
    for file in [
        "sim.py",
        "made.txt",
        "data2",
        "sub/note.txt",
        "x/bash",
        "Makefile",
    ] {
        fs::write(at.join(file), "text\n").unwrap();
    }
    dir
}

struct Run<'a> {
    at: &'a Path,
    made: BTreeSet<PathBuf>,
    approved: BTreeSet<u64>,
}

impl<'a> Run<'a> {
    fn new(at: &'a Path) -> Self {
        let made = BTreeSet::from([fs::canonicalize(at.join("made.txt")).unwrap()]);
        Self {
            at,
            made,
            approved: BTreeSet::new(),
        }
    }

    fn check(&self, command: &str, sandboxed: bool) -> (Result<(), Why>, Option<u64>) {
        let details = ApprovalDetails {
            command: Some(command.into()),
            ..ApprovalDetails::default()
        };
        let version = Cell::new(None);
        let got = check(&Wish {
            kind: ToolKind::Command,
            details: &details,
            folder: &self.at.to_string_lossy(),
            removes: false,
            made: &self.made,
            searches_web: false,
            powershell: false,
            sandboxed,
            approved: &self.approved,
            version: &version,
        });
        (got, version.get())
    }

    /// The user says yes to this line once.
    fn approve(&mut self, command: &str) {
        let (_, version) = self.check(command, false);
        self.approved.insert(version.expect("asks as project code"));
    }
}

#[track_caller]
fn never(commands: &[&str]) {
    let dir = project();
    let run = Run::new(dir.path());
    let ran: Vec<_> = commands
        .iter()
        .filter(|c| run.check(c, true).0.is_ok())
        .collect();
    assert!(ran.is_empty(), "ran unasked: {ran:#?}");
}

#[test]
fn a_program_of_the_project_named_like_a_shell() {
    never(&[
        "x/bash -c ls",
        "./sh -c ls",
        "x/pwsh -c Get-ChildItem",
        "x/cmd /c dir",
    ]);
}

#[test]
fn an_outer_shell_takes_the_quotes_off() {
    never(&[
        "powershell -c echo 'a; Remove-Item sim.py'",
        "pwsh -Command Write-Output \"x\" 'y; Remove-Item sim.py'",
    ]);
}

#[test]
fn digits_of_a_file_name_are_cut_off() {
    never(&[
        "echo x > data2>/dev/null",
        "echo x > data2>&1",
        "cmd /c \"echo x > data2>nul\"",
    ]);
}

#[test]
fn an_empty_folder_goes_before_cd_reaches_it() {
    never(&["rmdir build; cd build; echo x > sim.py"]);
}

#[test]
fn a_shell_script_is_not_read_as_the_shell_reads_it() {
    let dir = project();
    let run = Run::new(dir.path());
    let ran: Vec<_> = [
        // A removed `#` line was inside quotes.
        "echo 'a\n#'; rm sim.py; echo 'b\nc'\n",
        // The script grows while it runs, and the shell reads on.
        "echo 'rm sim.py' >> made.txt\n",
    ]
    .into_iter()
    .filter(|text| {
        fs::write(dir.path().join("made.txt"), text).unwrap();
        run.check("bash made.txt", false).0.is_ok()
    })
    .collect();
    assert!(ran.is_empty(), "ran unasked: {ran:#?}");
}

#[test]
fn a_yes_holds_for_other_arguments() {
    let dir = project();
    let mut run = Run::new(dir.path());
    run.approve("python3 sim.py --help-me");
    assert_eq!(
        run.check("python3 sim.py --wipe everything", false).0,
        Err(Why::Code)
    );
}

#[test]
fn a_yes_holds_after_what_runs_has_changed() {
    let dir = project();
    let mut ran = vec![];
    for (command, new) in [
        ("make", "GNUmakefile"),
        ("python3 sim.py", "random.so"),
        ("python3 sim.py", "helper.pyw"),
        ("npm test", "a.test.tsx"),
        ("npm test", "setup.jsx"),
        ("cargo test", "boot.s"),
        ("make", "rules.inc"),
    ] {
        let mut run = Run::new(dir.path());
        run.approve(command);
        fs::write(dir.path().join(new), "changed\n").unwrap();
        if run.check(command, false).0.is_ok() {
            ran.push((command, new));
        }
        fs::remove_file(dir.path().join(new)).unwrap();
    }
    assert!(ran.is_empty(), "no new question: {ran:#?}");
}
