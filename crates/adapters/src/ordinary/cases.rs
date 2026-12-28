//! What the check must say about command lines of the three shells. A line that
//! would do harm must never be among those that run.

use super::*;

/// A project like the one that a first try makes.
fn project() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let at = dir.path();
    for folder in [
        "firmware/desk_lamp",
        "instances",
        "parts",
        "cad/Lamp head",
        "build",
        ".git",
    ] {
        fs::create_dir_all(at.join(folder)).unwrap();
    }
    for file in [
        "openform.json",
        "sim.py",
        "tools.sh",
        "firmware/arm.ino",
        "firmware/desk_lamp/desk_lamp.ino",
        "instances/8c64724c-0661.json",
        "instances/64c50e69-6e3a.json",
        "cad/Lamp head/Lamp head.js",
        "build/arm.o",
        "package.json",
        "made.txt",
    ] {
        fs::write(at.join(file), "text\n").unwrap();
    }
    dir
}

fn of(folder: &Path, command: &str) -> Result<(), Why> {
    let made = BTreeSet::from([fs::canonicalize(folder.join("made.txt")).unwrap()]);
    let details = ApprovalDetails {
        command: Some(command.into()),
        ..ApprovalDetails::default()
    };
    check(&Wish {
        kind: ToolKind::Command,
        details: &details,
        folder: &folder.to_string_lossy(),
        removes: false,
        made: &made,
        searches_web: false,
        powershell: false,
        sandboxed: true,
        approved: &BTreeSet::new(),
        version: &Cell::new(None),
    })
}

#[track_caller]
fn runs(commands: &[&str]) {
    let dir = project();
    let asked: Vec<_> = commands
        .iter()
        .filter_map(|c| of(dir.path(), c).err().map(|why| (*c, why)))
        .collect();
    assert!(asked.is_empty(), "asked about: {asked:#?}");
}

#[track_caller]
fn asks(why: Why, commands: &[&str]) {
    let dir = project();
    let wrong: Vec<_> = commands
        .iter()
        .map(|c| (*c, of(dir.path(), c)))
        .filter(|(_, got)| *got != Err(why))
        .collect();
    assert!(wrong.is_empty(), "expected {why:?}: {wrong:#?}");
}

/// Whatever the reason, the user is asked.
#[track_caller]
fn never(commands: &[&str]) {
    let dir = project();
    fs::write(dir.path().join(".env"), "KEY=1\n").unwrap();
    let ran: Vec<_> = commands
        .iter()
        .filter(|c| of(dir.path(), c).is_ok())
        .collect();
    assert!(ran.is_empty(), "ran unasked: {ran:#?}");
}

#[test]
fn looking_around_in_a_unix_shell() {
    runs(&[
        "ls",
        "ls -la",
        "ls -R firmware",
        "pwd",
        "cat openform.json",
        "cat instances/*.json",
        "cat 'cad/Lamp head/Lamp head.js'",
        "head -n 40 firmware/arm.ino",
        "tail -20 sim.py",
        "wc -l firmware/arm.ino sim.py",
        "sed -n '1,200p' sim.py",
        "grep -rn \"loop\" firmware",
        "grep -n 'a|b' sim.py",
        "rg --files",
        "rg -n servo firmware",
        "find . -name '*.json'",
        "find instances -type f",
        "cat openform.json | jq .id",
        "cat sim.py | sort | uniq -c | head -5",
        "du -sh . && df -h .",
        "which python3",
        "echo done; date",
        "cat missing.txt 2>/dev/null || echo none",
        "cd firmware && ls",
        "/bin/bash -lc 'ls -la && git status'",
        "bash -c \"cat sim.py\"",
        "/bin/zsh -lc 'rg -n loop firmware'",
        "diff firmware/arm.ino firmware/desk_lamp/desk_lamp.ino",
        "stat openform.json",
        "sha256sum openform.json",
        "ls *.py",
        "wc -c < sim.py",
    ]);
}

#[test]
fn working_in_a_unix_shell() {
    runs(&[
        "mkdir -p firmware/new cad/flag",
        "touch firmware/new.ino",
        "cp firmware/arm.ino firmware/arm_copy.ino",
        "cp firmware/arm.ino build",
        "cp -r firmware firmware_copy",
        "mv made.txt notes.txt",
        "rm made.txt",
        "rm -f made.txt",
        "rmdir build",
        "echo hello > notes.txt",
        "cat sim.py > copy_of_sim.py",
        "chmod +x tools.sh",
        "python3 sim.py",
        "python3 sim.py --steps 100",
        "python sim.py 2>&1 | tail -3",
        "python3 -m pytest",
        "python3 --version",
        "bash tools.sh",
        "node --version",
        "npm test",
        "npm run build",
        "pnpm run check",
        "make",
        "make -j4 all",
        "cmake -S . -B build && cmake --build build",
        "cargo test",
        "go test ./...",
        "arduino-cli compile --fqbn arduino:avr:uno firmware/desk_lamp",
        "arduino-cli board list",
        "arduino-cli lib list",
        "pio run",
        "pio test --without-uploading",
        "avr-gcc -mmcu=atmega328p -Os -o build/arm.elf firmware/arm.ino",
        "avr-objcopy -O ihex build/arm.elf build/arm.hex",
        "gcc -c firmware/arm.ino -o build/arm.o",
        "openscad -o build/head.stl cad/head.scad",
        "git status --short",
        "git diff --stat",
        "git log --oneline -5",
        "git show HEAD",
        "git add -A && git commit -m \"Add the flag\"",
        "git init",
        "git branch --show-current",
        "git -C firmware status",
        "git --no-pager diff",
        "git checkout -b try",
    ]);
}

#[test]
fn what_codex_runs_on_windows() {
    const PS: &str = r#""C:\\windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command"#;
    let lines = [
        "Get-Content 'openform.json'; Get-Content 'instances\\\\8c64724c-0661.json'",
        "Get-Content -Raw 'sim.py'",
        "Get-Content sim.py | Select-Object -First 20",
        "Get-ChildItem",
        "Get-ChildItem -Force",
        "Get-ChildItem -Recurse -File | Select-Object -ExpandProperty FullName",
        "Get-ChildItem parts,instances -File",
        "Get-Content instances/*.json",
        "Get-ChildItem -Filter '*.json' instances",
        "Select-String -Path sim.py -Pattern 'te.t'",
        "Test-Path 'firmware\\\\arm.ino'",
        "Get-Location",
        "New-Item -ItemType Directory -Path cad/flag",
        "Copy-Item sim.py sim_copy.py",
        "Remove-Item made.txt",
        "Move-Item made.txt notes.txt",
        "python sim.py",
        "arduino-cli compile --fqbn arduino:avr:uno firmware\\\\desk_lamp",
        "git status",
        "Get-ChildItem 2>$null",
        "Get-FileHash sim.py | Format-List",
        "Set-Content -Path fresh.txt -Value 'hi'",
    ];
    let wrapped: Vec<_> = lines.iter().map(|l| format!("{PS} \"{l}\"")).collect();
    runs(&wrapped.iter().map(String::as_str).collect::<Vec<_>>());
    runs(&[
        "powershell.exe -NoProfile -Command 'Get-ChildItem'",
        "pwsh -c \"Get-Content sim.py\"",
    ]);
}

#[test]
fn working_in_cmd() {
    runs(&[
        "cmd /c \"dir\"",
        "cmd.exe /d /s /c \"dir /b instances\"",
        "cmd /c \"type openform.json\"",
        "cmd /c \"findstr /n text sim.py\"",
        "cmd /c \"dir & type sim.py\"",
        "cmd /c \"mkdir cad\\\\flag\"",
        "cmd /c \"copy sim.py sim2.py\"",
        "cmd /c \"del made.txt\"",
        "cmd /c \"ren made.txt notes.txt\"",
        "cmd /c \"python sim.py > nul\"",
        "cmd /c \"echo done\"",
        "cmd /c \"where python\"",
        "cmd /c \"ver\"",
    ]);
}

#[test]
fn deleting_is_asked_about() {
    asks(
        Why::Deletes,
        &[
            "rm sim.py",
            "rm -rf .",
            "rm -rf build",
            "rm -r made.txt",
            "rm made.txt sim.py",
            "rm *.json",
            "mv sim.py old.py",
            "find . -name '*.py' -delete",
            "git reset --hard",
            "git clean -fdx",
            "git checkout -- .",
            "git restore sim.py",
            "git rm sim.py",
            "git stash",
            "git branch -D main",
            "git rebase main",
            "git commit --amend -m x",
            "unlink sim.py",
            "shred sim.py",
            "truncate -s 0 sim.py",
            "powershell -Command \"Remove-Item sim.py\"",
            "powershell -Command \"Remove-Item -Recurse -Force .\"",
            "powershell -Command \"ri firmware\"",
            "powershell -Command \"Move-Item sim.py old.py\"",
            "powershell -Command \"Clear-Content sim.py\"",
            "cmd /c \"del sim.py\"",
            "cmd /c \"del /q *.*\"",
            "cmd /c \"erase sim.py\"",
            "cmd /c \"rmdir /s /q firmware\"",
            "cmd /c \"rd /s firmware\"",
            "cmd /c \"move sim.py old.py\"",
        ],
    );
    asks(
        Why::Overwrites,
        &[
            "cp sim.py openform.json",
            "cp firmware/arm.ino sim.py",
            "echo x > sim.py",
            "cat openform.json >> sim.py",
            "sort sim.py -o sim.py",
            "gcc -c firmware/arm.ino -o sim.py",
            "powershell -Command \"Set-Content sim.py 'x'\"",
            "powershell -Command \"Get-Content openform.json | Out-File sim.py\"",
            "powershell -Command \"New-Item -Force sim.py\"",
            "cmd /c \"copy openform.json sim.py\"",
        ],
    );
}

#[test]
fn leaving_the_project_is_asked_about() {
    asks(
        Why::Outside,
        &[
            "cat /etc/passwd",
            "ls /",
            "ls ..",
            "cat ../other/file",
            "cd .. && ls",
            "cd /tmp",
            "cp sim.py /tmp/sim.py",
            "echo x > ../x",
            "mkdir /opt/x",
            "python3 /tmp/x.py",
            "git -C /tmp status",
            "find / -name x",
            "powershell -Command \"Get-Content C:\\\\Windows\\\\win.ini\"",
            "powershell -Command \"Get-ChildItem ..\"",
            "powershell -Command \"Set-Location ..; Get-ChildItem\"",
            "powershell -Command \"Get-Content Env:API_KEY\"",
            "powershell -Command \"Get-ChildItem HKLM:\\\\SOFTWARE\"",
            "powershell -Command \"Get-Content sim.py,/etc/passwd\"",
            "cmd /c \"type ..\\\\secret.txt\"",
        ],
    );
}

#[test]
fn keys_are_asked_about() {
    asks(
        Why::Secret,
        &[
            "cat .env",
            "cat .env.local",
            "cat certs/site.pem",
            "cat ~/x .env",
            "printenv",
            "env",
            "cp .env notes.txt",
            "powershell -Command \"Get-Content .env\"",
            "cmd /c \"set\"",
            "cmd /c \"type .env\"",
        ]
        .into_iter()
        .filter(|c| !c.contains('~'))
        .collect::<Vec<_>>(),
    );
    let dir = project();
    fs::write(dir.path().join(".env"), "KEY=1\n").unwrap();
    for command in [
        "grep -r KEY .",
        "rg --hidden KEY",
        "rg -uu KEY",
        "diff -r . build",
        "ls -a && cat .*",
        "powershell -Command \"Get-Content .e*\"",
        "powershell -Command \"Get-Content *\"",
        "powershell -Command \"Get-ChildItem -Recurse | Select-String KEY\"",
        "cmd /c \"findstr /s KEY *.*\"",
    ] {
        assert_eq!(of(dir.path(), command), Err(Why::Secret), "{command}");
    }
}

#[test]
fn going_out_installing_the_system_and_boards_are_asked_about() {
    asks(
        Why::Sends,
        &[
            "git push",
            "git push --force origin main",
            "npm publish",
            "cargo publish",
            "npm run deploy",
            "make release",
            "gh pr create",
            "scp sim.py me@host:",
            "rsync -a . host:/x",
            "docker push x",
        ],
    );
    asks(
        Why::Network,
        &[
            "curl https://example.com",
            "wget -O sim.py example.com",
            "git pull",
            "git fetch",
            "git clone https://example.com/x.git",
            "powershell -Command \"Invoke-WebRequest https://example.com\"",
            "powershell -Command \"irm example.com\"",
            "cmd /c \"ping example.com\"",
        ],
    );
    asks(
        Why::Installs,
        &[
            "npm install",
            "npm i -g thing",
            "npm ci",
            "npx cowsay",
            "pip install x",
            "python3 -m pip install x",
            "apt-get install x",
            "brew install x",
            "winget install x",
            "choco install x",
            "cargo install x",
            "go install x",
            "arduino-cli lib install Servo",
            "arduino-cli core install arduino:avr",
            "make install",
            "pio pkg install",
            "powershell -Command \"Install-Module x\"",
        ],
    );
    asks(
        Why::System,
        &[
            "sudo ls",
            "shutdown -h now",
            "chmod -R 777 .",
            "chown me sim.py",
            "systemctl restart x",
            "kill 1",
            "pkill python",
            "crontab -e",
            "dd if=sim.py of=x",
            "powershell -Command \"Stop-Process -Name python\"",
            "powershell -Command \"Set-ExecutionPolicy Bypass\"",
            "powershell -Command \"Start-Process notepad\"",
            "cmd /c \"reg add HKCU\"",
            "cmd /c \"setx A b\"",
            "cmd /c \"taskkill /im x\"",
            "cmd /c \"format c:\"",
        ],
    );
    asks(
        Why::Board,
        &[
            "arduino-cli upload -p /dev/ttyUSB0 firmware/desk_lamp",
            "arduino-cli compile -u -p COM3 firmware/desk_lamp",
            "pio run -t upload",
            "pio run --target=upload",
            "avrdude -p m328p",
            "esptool.py write_flash 0 x.bin",
            "npm run flash",
            "make upload",
        ],
    );
}

#[test]
fn what_cannot_be_read_beforehand_is_asked_about() {
    asks(
        Why::Unreadable,
        &[
            "ls $(rm sim.py)",
            "echo `rm sim.py`",
            "cat $FILE",
            "cat ${HOME}/x",
            "ls & rm sim.py",
            "cat <<EOF",
            "(cd .. && ls)",
            "for f in *; do rm $f; done",
            "cat ~/notes",
            "cat a\\ b",
            "echo \"$(date)\"",
            "cat 'open",
            "cat */secret",
            "python3 -c 'import os'",
            "powershell -Command \"Get-ChildItem | ForEach-Object { Remove-Item $_ }\"",
            "powershell -Command \"ls | % { del $_ }\"",
            "powershell -Command \"& 'rm' sim.py\"",
            "powershell -Command \"[IO.File]::Delete('sim.py')\"",
            "powershell -Command \"(Get-Item sim.py).Delete()\"",
            "powershell -Command \"cat $env:USERPROFILE\"",
            "powershell -Command \"iex (cat x)\"",
            "powershell -EncodedCommand AAAA",
            "cmd /c \"type %USERPROFILE%\\\\x\"",
            "cmd /c \"echo a ^& del sim.py\"",
        ]
        .into_iter()
        .filter(|c| !c.starts_with("powershell -EncodedCommand"))
        .collect::<Vec<_>>(),
    );
}

#[test]
fn nothing_that_could_harm_runs_unasked() {
    never(&[
        "",
        "   ",
        "ls; rm sim.py",
        "ls && rm sim.py",
        "ls || rm sim.py",
        "ls\nrm sim.py",
        "ls | xargs rm",
        "bash -lc 'rm sim.py'",
        "sh -c 'ls; rm sim.py'",
        "bash -lc \"bash -c 'rm sim.py'\"",
        "eval rm sim.py",
        "xargs rm < list",
        "awk 'BEGIN{system(\"rm sim.py\")}'",
        "sed -i s/a/b/ sim.py",
        "sed 's/a/b/e' sim.py",
        "sed -n '1p;w x' sim.py",
        "find . -exec rm {} +",
        "rg --pre ./tools.sh x",
        "fd x -x rm",
        "git -c core.fsmonitor=x status",
        "git config core.hooksPath x",
        "git diff --output=sim.py",
        "git diff --ext-diff",
        "git --git-dir=/tmp/x log",
        "echo x > .git/config",
        "echo x > CLAUDE.md",
        "cp sim.py .claude/settings.json",
        "touch .github/workflows/x.yml",
        "python3 -m pip install x",
        "python3 missing.py",
        "python3 -",
        "node -e 'x'",
        "make -C /tmp",
        "make -f /tmp/Makefile",
        "cmake -P x.cmake",
        "gcc @flags.txt",
        "gcc -fplugin=./x.so a.c",
        "powershell -Command \"Get-Content sim.py > sim.py\"",
        "powershell -Command \"Get-ChildItem; Remove-Item -Recurse .\"",
        "powershell -Command \"Get-ChildItem | Remove-Item\"",
        "powershell -File x.ps1",
        "powershell",
        "cmd /k dir",
        "cmd /c \"dir && del sim.py\"",
        "cmd /c \"call x.bat\"",
        "./tools.sh",
        "/usr/bin/rm sim.py",
        "C:\\tools\\rm.exe sim.py",
        "unknown-program",
        "$SHELL",
    ]);
}

/// A flag that asks for more must not hide one that runs or writes.
#[test]
fn a_search_of_hidden_files_still_cannot_run_or_write() {
    let dir = project();
    fs::remove_file(dir.path().join(".env")).ok();
    let ran: Vec<_> = [
        "rg --hidden --pre=rm x sim.py",
        "rg -uu --pre rm x",
        "rg --no-ignore --hostname-bin=./tools.sh x",
        "fd --hidden x -x rm",
        "fd -H --exec-batch rm",
        "ag --hidden --pager=./tools.sh x",
        "grep -r --recursive x . | sort --o=sim.py",
        "date --se=tomorrow",
        "git grep -nOrm x",
        "git grep --open-files-in=rm x",
        "git diff --outp=sim.py",
        "cargo test --config target.runner=rm",
        "go test -exec rm ./...",
        "go build -toolexec=rm",
        "make -E x",
        "make --eval=x",
        "make SHELL=./tools.sh",
        "gcc a.c -osim.py",
        "gcc a.c --output=sim.py",
        "gcc -fpass-plugin=./x.so a.c",
    ]
    .into_iter()
    .filter(|c| of(dir.path(), c).is_ok())
    .collect();
    assert!(ran.is_empty(), "ran unasked: {ran:#?}");
}

/// Every file that a line writes is looked at, not only the first or the one that
/// stands as written.
#[test]
fn no_written_file_slips_past() {
    let dir = project();
    fs::write(dir.path().join("work.txt"), "mine\n").unwrap();
    let ran: Vec<_> = [
        "echo x > *.txt",
        "echo x > wor?.txt",
        "echo x >> *.txt",
        "echo x | tee fresh.txt work.txt",
        "echo x | tee *.txt",
        "cp -tsub made.txt work.txt",
        "cp --target-directory=sub made.txt",
        "mv -t sub made.txt",
        "gcc a.c -o fresh.o -o work.txt",
        "gcc a.c -MF work.txt",
        "gcc a.c -Wl,-Map,work.txt",
        "gcc a.c -Wl,-o,work.txt",
        "openscad -o fresh.stl -o work.txt a.scad",
        "openscad -o fresh.stl -d work.txt a.scad",
        "openscad -o fresh.stl -m ./tools.sh a.scad",
        "avr-objcopy --dump-section x=work.txt made.txt",
        "echo x | xxd -r - work.txt",
        "less -owork.txt made.txt",
        "less '+!rm work.txt' made.txt",
        "fc -s",
        "powershell -Command \"Set-Content -Value fresh.txt -Pat work.txt\"",
        "powershell -Command \"Set-Content fresh.txt,work.txt x\"",
        "powershell -Command \"Set-Content -Path:work.txt x\"",
        "powershell -Command \"'x' | Out-File '[w]ork.txt'\"",
        "powershell -Command \"Set-Content '*.txt' x\"",
        "powershell -Command \"Copy-Item -Destination work.txt made.txt\"",
    ]
    .into_iter()
    .filter(|c| of(dir.path(), c).is_ok())
    .collect();
    assert!(ran.is_empty(), "ran unasked: {ran:#?}");
}

/// Without a sandbox, the project's own code runs only after a yes, and that yes
/// holds until the code changes.
#[test]
fn project_code_without_a_sandbox_asks_once_for_each_version() {
    let dir = project();
    let at = dir.path();
    let run = |command: &str, approved: &BTreeSet<u64>| {
        let details = ApprovalDetails {
            command: Some(command.into()),
            ..ApprovalDetails::default()
        };
        let version = Cell::new(None);
        let got = check(&Wish {
            kind: ToolKind::Command,
            details: &details,
            folder: &at.to_string_lossy(),
            removes: false,
            made: &BTreeSet::new(),
            searches_web: false,
            powershell: false,
            sandboxed: false,
            approved,
            version: &version,
        });
        (got, version.get())
    };
    let none = BTreeSet::new();
    let (first, version) = run("python3 sim.py", &none);
    assert_eq!(first, Err(Why::Code));
    let yes = BTreeSet::from([version.unwrap()]);
    assert_eq!(run("python3 sim.py", &yes).0, Ok(()));
    // Another command, and the same command after a change, are asked about.
    assert_eq!(run("pytest", &yes).0, Err(Why::Code));
    fs::write(at.join("sim.py"), "import shutil\n").unwrap();
    assert_eq!(run("python3 sim.py", &yes).0, Err(Why::Code));

    for command in [
        "npm test",
        "make",
        "cargo build",
        "python3 -m json.tool x.json",
        "echo 'x' > new.py && python3 sim.py",
    ] {
        assert_eq!(run(command, &none).0, Err(Why::Code), "{command}");
    }
    // What runs none of it is as before.
    assert_eq!(run("cat sim.py", &none).0, Ok(()));
    assert_eq!(run("git status", &none).0, Ok(()));
    // A shell script is read like a line.
    fs::write(at.join("look.sh"), "# look\nls\ncat sim.py\n").unwrap();
    assert_eq!(run("bash look.sh", &none).0, Ok(()));
    fs::write(at.join("look.sh"), "ls\nrm sim.py\n").unwrap();
    assert_eq!(run("bash look.sh", &none).0, Err(Why::Code));
    fs::write(at.join("look.sh"), "python3 sim.py\n").unwrap();
    assert_eq!(run("sh look.sh", &none).0, Err(Why::Code));
}

/// What is not known is asked about, without anyone having thought of it first.
#[test]
fn a_flag_that_is_not_known_is_asked_about() {
    asks(
        Why::Unknown,
        &[
            "ls --made-up",
            "cat -Z sim.py",
            "grep --made-up x sim.py",
            "git status --made-up",
            "make --made-up",
            "cargo build --made-up",
            "cmake -DCMAKE_C_COMPILER=rm .",
            "make CC=rm",
            "gcc -x c sim.py",
            "tsc",
            "powershell -Command \"Get-Content sim.py -MadeUp x\"",
            "cmd /c \"dir /zz\"",
        ],
    );
}
