//! Reads a command line of a Unix shell, of PowerShell or of cmd, and says whether
//! all of it is ordinary work in the project.
//!
//! Anything that a shell works out when it runs, such as `$x`, `%X%`, backticks,
//! brackets and blocks, cannot be read beforehand, so such a line is asked about.

use super::flags;
use std::fs;
use std::path::{Path, PathBuf};

use super::{Project, Why, has_other_names, is_secret};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Shell {
    Unix,
    Pwsh,
    Cmd,
}

/// One word of a command.
#[derive(Debug, Clone)]
struct Word {
    text: String,
    /// The shell puts file names in the place of its `*` and `?`.
    wild: bool,
}

/// One program with what it is handed.
#[derive(Debug, Default)]
struct Command {
    words: Vec<Word>,
    /// Files that what it prints is written to.
    into: Vec<Word>,
    /// Files that it reads in the place of what is typed.
    from: Vec<Word>,
    /// What stands between this command and the next.
    then: Then,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum Then {
    #[default]
    End,
    /// The next runs only if this went well.
    And,
    /// The next runs only if this failed.
    Or,
    /// What this prints goes into the next, which runs beside it.
    Pipe,
    /// The next runs whatever came of this.
    Always,
}

/// Takes out a redirection that keeps nothing, where it stands as a whole word and
/// is not the start of a file's name.
fn drop_whole(line: &str, word: &str) -> String {
    let mut out = String::new();
    let mut rest = line;
    while let Some(at) = rest.find(word) {
        let after = &rest[at + word.len()..];
        out.push_str(&rest[..at]);
        // A digit before it would belong to it, or to a file's name before it.
        let apart = |c: Option<char>| c.is_none_or(|c| " \t\r\n;|&".contains(c));
        let whole = apart(out.chars().next_back()) && apart(after.chars().next());
        out.push_str(if whole { " " } else { word });
        rest = after;
    }
    out + rest
}

/// What PowerShell takes for a quote, a dash or a space, though it is none of
/// those that are read here.
fn looks_like_another(c: char) -> bool {
    ('\u{2012}'..='\u{2015}').contains(&c)
        || ('\u{2018}'..='\u{201f}').contains(&c)
        || !c.is_ascii() && c.is_whitespace()
}

/// The commands of a line, each on its own.
fn split(line: &str, shell: Shell) -> Option<Vec<Command>> {
    // Where nothing is kept.
    let mut line = line.replace("\r\n", "\n");
    // Alone it ends a command in some shells and not in others.
    if line.contains('\r') || shell == Shell::Pwsh && line.chars().any(looks_like_another) {
        return None;
    }
    let dropped: &[&str] = match shell {
        Shell::Unix => &["2>&1", "&>/dev/null", "2>/dev/null", ">/dev/null", "1>&2"],
        Shell::Pwsh => &["2>&1", "*>$null", "2>$null", ">$null"],
        Shell::Cmd => &["2>&1", "2>nul", ">nul", "2>NUL", ">NUL"],
    };
    for word in dropped {
        line = drop_whole(&line, word);
    }
    let mut all = vec![];
    let mut now = Command::default();
    let mut word: Option<Word> = None;
    // Where the word being read goes, when it follows `>` or `<`.
    let mut redirect: Option<char> = None;
    let mut letters = line.chars().peekable();
    macro_rules! end_word {
        () => {
            if let Some(word) = word.take() {
                match redirect.take() {
                    Some('>') => now.into.push(word),
                    Some(_) => now.from.push(word),
                    None => now.words.push(word),
                }
            }
        };
    }
    macro_rules! end_command {
        ($then:expr) => {
            end_word!();
            if redirect.is_some() {
                return None;
            }
            if !now.words.is_empty() {
                now.then = $then;
                all.push(std::mem::take(&mut now));
            }
        };
    }
    fn open(word: &mut Option<Word>) -> &mut Word {
        word.get_or_insert_with(|| Word {
            text: String::new(),
            wild: false,
        })
    }
    while let Some(c) = letters.next() {
        match c {
            ' ' | '\t' => {
                end_word!();
            }
            '\n' => {
                end_command!(Then::Always);
            }
            '|' => {
                let then = match letters.next_if_eq(&'|') {
                    Some(_) => Then::Or,
                    None => Then::Pipe,
                };
                end_command!(then);
            }
            ';' if shell != Shell::Cmd => {
                end_command!(Then::Always);
            }
            '&' => {
                // Alone, a Unix shell runs it on by itself, and PowerShell calls
                // what a word holds.
                let twice = letters.next_if_eq(&'&').is_some();
                if !twice && shell != Shell::Cmd {
                    return None;
                }
                let then = if twice { Then::And } else { Then::Always };
                end_command!(then);
            }
            // A list in PowerShell. Each of it is a word of its own.
            ',' if shell == Shell::Pwsh => {
                end_word!();
            }
            ',' | ';' if shell == Shell::Cmd => return None,
            '"' => {
                let word = open(&mut word);
                loop {
                    match letters.next()? {
                        '"' => break,
                        '$' | '`' if shell != Shell::Cmd => return None,
                        '%' | '!' if shell == Shell::Cmd => return None,
                        '\\' if shell == Shell::Unix => return None,
                        other => word.text.push(other),
                    }
                }
            }
            '\'' if shell != Shell::Cmd => {
                let word = open(&mut word);
                loop {
                    match letters.next()? {
                        // Twice is one, in PowerShell.
                        '\'' if shell == Shell::Pwsh && letters.next_if_eq(&'\'').is_some() => {
                            word.text.push('\'');
                        }
                        '\'' => break,
                        other => word.text.push(other),
                    }
                }
            }
            '>' => {
                // A number right before it says which of what is printed.
                if word
                    .as_ref()
                    .is_some_and(|w| w.text.chars().all(|c| c.is_ascii_digit()))
                {
                    word = None;
                }
                end_word!();
                letters.next_if_eq(&'>');
                if redirect.replace('>').is_some() {
                    return None;
                }
            }
            '<' => {
                end_word!();
                if letters.peek() == Some(&'<') || redirect.replace('<').is_some() {
                    return None;
                }
            }
            '$' | '`' | '(' | ')' | '{' | '}' => return None,
            '[' | ']' if shell != Shell::Cmd => return None,
            '\\' if shell == Shell::Unix => return None,
            '@' if shell == Shell::Pwsh => return None,
            '%' if shell != Shell::Unix => return None,
            '^' | '!' if shell == Shell::Cmd => return None,
            '~' if word.is_none() => return None,
            '#' if word.is_none() => return None,
            '*' | '?' => {
                let word = open(&mut word);
                word.wild = true;
                word.text.push(c);
            }
            other => open(&mut word).text.push(other),
        }
    }
    end_command!(Then::End);
    (!all.is_empty()).then_some(all)
}

/// The shell that a line names, and the line that it is handed. `Some(None)` is a
/// shell whose line cannot be told for sure.
fn handed(line: &str) -> Option<Option<(Shell, String)>> {
    let line = line.trim();
    let (program, rest) = match line.strip_prefix('"') {
        Some(quoted) => quoted.split_once('"')?,
        None => line.split_once(' ')?,
    };
    // Only the system's own shell. A program of the project can have the same name.
    let program = program.to_lowercase().replace('\\', "/");
    let (folder, name) = program.rsplit_once('/').unwrap_or(("", &program));
    let folder = folder.replace("//", "/");
    let systems = folder.is_empty()
        || ["/bin", "/usr/bin"].contains(&&*folder)
        || folder.starts_with("c:/windows/system32")
        || folder.starts_with("c:/program files/powershell/");
    if !systems || folder.split('/').any(|part| part == "..") {
        return None;
    }
    let shell = match name.trim_end_matches(".exe") {
        "bash" | "sh" | "zsh" => Shell::Unix,
        "powershell" | "pwsh" => Shell::Pwsh,
        "cmd" => Shell::Cmd,
        _ => return None,
    };
    let mut rest = rest.trim_start();
    loop {
        let (word, after) = rest.split_once(' ')?;
        rest = after.trim_start();
        match (shell, &*word.to_lowercase()) {
            (Shell::Unix, "-c" | "-lc") => break,
            (Shell::Pwsh, "-command" | "-c") => break,
            (Shell::Pwsh, "-noprofile" | "-nologo" | "-noninteractive") => {}
            (Shell::Cmd, "/c") => break,
            (Shell::Cmd, "/d" | "/s" | "/q") => {}
            _ => return None,
        }
    }
    Some(the_script(shell, rest).map(|script| (shell, script)))
}

/// The line stands alone in one pair of quotes, with nothing after it. Codex writes
/// it as a Unix shell would quote it, so in double quotes `\\` stands for one.
fn the_script(shell: Shell, rest: &str) -> Option<String> {
    let Some(quote) = rest.chars().next().filter(|c| ['"', '\''].contains(c)) else {
        // A Unix shell takes only the first word for its line. The others join all.
        // Quotes further in would be taken off by a shell around this one.
        let whole = !rest.contains(['"', '\''])
            && (shell != Shell::Unix || !rest.contains(char::is_whitespace));
        return whole.then(|| rest.to_owned());
    };
    let inner = rest.strip_prefix(quote)?.strip_suffix(quote)?;
    if quote == '\'' {
        return (!inner.contains('\'')).then(|| inner.to_owned());
    }
    // Every quote inside must be written as one, or the pair ends there.
    let mut slashes = 0;
    for c in inner.chars() {
        if c == '"' && slashes % 2 == 0 {
            return None;
        }
        slashes = if c == '\\' { slashes + 1 } else { 0 };
    }
    // The shell that reads the quotes may put something in the place of these.
    let without = match shell {
        Shell::Pwsh => inner.replace("$null", ""),
        _ => inner.to_owned(),
    };
    if slashes % 2 == 1 || without.contains(['$', '`']) {
        return None;
    }
    Some(inner.replace("\\\\", "\\").replace("\\\"", "\""))
}

/// Where a line is being read.
struct Line<'a> {
    project: &'a Project<'a>,
    at: PathBuf,
    shell: Shell,
    /// An earlier command of this line lists folders all the way down.
    lists_all: bool,
    /// What the line runs that is code of the project.
    runs: Vec<String>,
    /// The line writes a file.
    wrote: bool,
    /// The line takes a folder away or gives one another name.
    moved: bool,
    /// A shell script of the project is being read, and reads no further one.
    inside: bool,
}

/// Whether every part of a line is known, and stays in the project. What it runs of
/// the project's own code is put in `runs`, which is for the caller to judge.
pub(super) fn check(
    project: &Project,
    folder: &Path,
    line: &str,
    powershell: bool,
    runs: &mut Vec<String>,
) -> Result<(), Why> {
    let (shell, script) = match handed(line) {
        Some(handed) => handed.ok_or(Why::Unreadable)?,
        None if powershell => (Shell::Pwsh, line.to_owned()),
        None => (Shell::Unix, line.to_owned()),
    };
    let mut line = Line {
        project,
        at: folder.to_owned(),
        shell,
        lists_all: false,
        runs: vec![],
        wrote: false,
        moved: false,
        inside: false,
    };
    line.whole(&script)?;
    // What is written first is not what was looked at when it runs.
    if line.wrote && !line.runs.is_empty() {
        return Err(Why::Code);
    }
    runs.append(&mut line.runs);
    Ok(())
}

/// Flags of a program, as it reads them.
struct Args<'a>(&'a [String]);

impl Args<'_> {
    fn first(&self) -> &str {
        self.0.first().map_or("", String::as_str)
    }
    fn has(&self, all: &[&str]) -> bool {
        self.0
            .iter()
            .any(|a| all.iter().any(|b| a.eq_ignore_ascii_case(b)))
    }
    fn has_exactly(&self, all: &[&str]) -> bool {
        self.0.iter().any(|a| all.contains(&&**a))
    }
    fn begins(&self, all: &[&str]) -> bool {
        self.0
            .iter()
            .any(|a| all.iter().any(|b| a.to_lowercase().starts_with(b)))
    }
    /// A short flag can stand in a bundle, such as `-ro`.
    fn short(&self, letter: char) -> bool {
        self.0
            .iter()
            .any(|a| a.starts_with('-') && !a.starts_with("--") && a.contains(letter))
    }
}

/// How many files a search through folders is looked at for keys.
const MANY: usize = 4000;

/// What only reads or prints.
const READS: &[&str] = &[
    // Unix.
    "ls",
    "cat",
    "head",
    "tail",
    "wc",
    "pwd",
    "echo",
    "printf",
    "which",
    "type",
    "whoami",
    "date",
    "uname",
    "cut",
    "cmp",
    "diff",
    "stat",
    "file",
    "du",
    "df",
    "basename",
    "dirname",
    "realpath",
    "readlink",
    "sha1sum",
    "sha256sum",
    "md5sum",
    "shasum",
    "nl",
    "tac",
    "rev",
    "column",
    "paste",
    "comm",
    "join",
    "fold",
    "od",
    "xxd",
    "strings",
    "jq",
    "true",
    "false",
    "test",
    "sleep",
    "seq",
    "less",
    "more",
    "grep",
    "egrep",
    "fgrep",
    "rg",
    "ag",
    "fd",
    "find",
    "sort",
    "uniq",
    "tree",
    "sed",
    "tr", // cmd.
    "dir",
    "findstr",
    "where",
    "ver",
    "vol",
    "fc",
    "comp", // PowerShell.
    "get-content",
    "gc",
    "get-childitem",
    "gci",
    "get-item",
    "gi",
    "get-location",
    "gl",
    "test-path",
    "resolve-path",
    "select-string",
    "sls",
    "select-object",
    "select",
    "sort-object",
    "measure-object",
    "measure",
    "format-table",
    "ft",
    "format-list",
    "fl",
    "format-wide",
    "out-string",
    "out-null",
    "out-host",
    "write-output",
    "write-host",
    "get-filehash",
    "compare-object",
    "get-date",
    "join-path",
    "split-path",
    "convertfrom-json",
    "convertto-json",
    "convertfrom-csv",
    "group-object",
    "get-command",
    "get-member",
];

/// Why a program that is known to reach further is asked about.
fn reaches(program: &str) -> Option<Why> {
    let why = match program {
        "curl" | "wget" | "invoke-webrequest" | "iwr" | "invoke-restmethod" | "irm"
        | "test-connection" | "ping" | "nslookup" | "dig" | "telnet" | "nc" | "ncat"
        | "start-bitstransfer" | "bitsadmin" | "certutil" => Why::Network,
        "ssh" | "scp" | "sftp" | "rsync" | "ftp" | "mail" | "sendmail" | "send-mailmessage"
        | "gh" | "glab" | "vercel" | "netlify" | "heroku" | "aws" | "az" | "gcloud" | "kubectl"
        | "docker" | "podman" | "twine" => Why::Sends,
        "apt" | "apt-get" | "brew" | "winget" | "choco" | "scoop" | "dnf" | "yum" | "pacman"
        | "snap" | "flatpak" | "msiexec" | "dpkg" | "rpm" | "npx" | "pipx" | "gem"
        | "install-module" | "install-package" | "add-appxpackage" => Why::Installs,
        "sudo"
        | "su"
        | "doas"
        | "runas"
        | "shutdown"
        | "reboot"
        | "halt"
        | "reg"
        | "regedit"
        | "sc"
        | "net"
        | "netsh"
        | "systemctl"
        | "service"
        | "launchctl"
        | "schtasks"
        | "crontab"
        | "at"
        | "setx"
        | "chown"
        | "chgrp"
        | "icacls"
        | "takeown"
        | "attrib"
        | "taskkill"
        | "kill"
        | "pkill"
        | "killall"
        | "stop-process"
        | "stop-service"
        | "start-service"
        | "set-service"
        | "set-executionpolicy"
        | "set-itemproperty"
        | "new-itemproperty"
        | "remove-itemproperty"
        | "format"
        | "diskpart"
        | "mkfs"
        | "dd"
        | "mount"
        | "umount"
        | "bcdedit"
        | "wmic"
        | "useradd"
        | "usermod"
        | "passwd"
        | "defaults"
        | "start"
        | "start-process"
        | "open"
        | "xdg-open"
        | "invoke-item"
        | "ii"
        | "osascript" => Why::System,
        "env" | "printenv" | "set" | "export" | "get-variable" | "cmdkey" | "security" => {
            Why::Secret
        }
        "avrdude" | "esptool" | "esptool.py" | "openocd" | "dfu-util" | "st-flash" | "picotool"
        | "mpremote" | "ampy" => Why::Board,
        "shred" | "truncate" | "unlink" | "clear-content" | "clear-item" | "clear-recyclebin"
        | "srm" => Why::Deletes,
        _ => return None,
    };
    Some(why)
}

/// A step of a script or target whose name says that it goes further.
fn named_to_reach(name: &str) -> Option<Why> {
    let name = name.to_lowercase();
    let has = |all: &[&str]| all.iter().any(|w| name.contains(w));
    if has(&["publish", "deploy", "release", "push"]) {
        Some(Why::Sends)
    } else if has(&["upload", "flash"]) {
        Some(Why::Board)
    } else if has(&["install"]) {
        Some(Why::Installs)
    } else {
        None
    }
}

/// cmd's `/s`, also written together with others, as in `/q/s`.
fn takes_all(args: &[Word]) -> bool {
    args.iter().any(|w| {
        let w = w.text.to_lowercase();
        w.starts_with('/') && w.split('/').any(|part| part == "s")
    })
}

/// Whether a filter of jq reads the environment, where keys are.
fn names_the_environment(filter: &str) -> bool {
    let name = |c: char| c.is_ascii_alphanumeric() || c == '_';
    filter.contains("$ENV")
        || filter.match_indices("env").any(|(at, _)| {
            let before = filter[..at].chars().next_back();
            let after = filter[at + 3..].chars().next();
            !before.is_some_and(|c| name(c) || c == '.') && !after.is_some_and(name)
        })
}

/// Flags and values of CMake that name no program to run.
fn cmake_reads(arg: &str) -> bool {
    if let Some(value) = arg.strip_prefix("-D") {
        return ["CMAKE_BUILD_TYPE=", "CMAKE_EXPORT_COMPILE_COMMANDS="]
            .iter()
            .any(|known| value.starts_with(known));
    }
    !arg.starts_with('-')
        || [
            "-S",
            "-B",
            "-G",
            "-j",
            "--build",
            "--target",
            "--config",
            "--parallel",
            "--fresh",
            "--version",
            "--install",
            "--open",
        ]
        .contains(&arg)
}

/// Flags of a C compiler that neither run another program nor name a file to write.
fn compiler_reads(arg: &str) -> bool {
    let whole = [
        "-c",
        "-o",
        "-g",
        "-E",
        "-S",
        "-shared",
        "-static",
        "-pedantic",
        "-lm",
        "-MMD",
        "-MP",
        "-ffunction-sections",
        "-fdata-sections",
        "-fno-exceptions",
        "-fno-rtti",
        "-flto",
        "-fPIC",
        "-Wl,--gc-sections",
        "--version",
    ];
    let starts = [
        "-O",
        "-std=",
        "-D",
        "-I",
        "-L",
        "-l",
        "-mmcu=",
        "-mcpu=",
        "-mthumb",
        "-mfloat-abi=",
        "-mfpu=",
        "-o",
    ];
    whole.contains(&arg)
        || starts.iter().any(|s| arg.starts_with(s))
        || arg.starts_with("-W") && !arg.contains(',')
}

/// Matches `*` and `?` against one name.
fn like(pattern: &[char], name: &[char]) -> bool {
    match pattern {
        [] => name.is_empty(),
        ['*', rest @ ..] => (0..=name.len()).any(|at| like(rest, &name[at..])),
        [p, rest @ ..] => name
            .split_first()
            .is_some_and(|(n, after)| (*p == '?' || p == n) && like(rest, after)),
    }
}

impl Line<'_> {
    fn whole(&mut self, script: &str) -> Result<(), Why> {
        let commands = split(script, self.shell).ok_or(Why::Unreadable)?;
        let mut before = Then::End;
        // A `cd` that runs only if something else went well may be passed over.
        let mut may_be_passed = false;
        for command in &commands {
            let first = command.words.first().map(|w| w.text.to_lowercase());
            if first.is_some_and(|f| ["cd", "chdir", "set-location", "sl", "pushd"].contains(&&*f))
            {
                // In a pipe it moves only a shell of its own, and after `||` it
                // may not run at all.
                if before == Then::Pipe || before == Then::Or || command.then == Then::Pipe {
                    return Err(Why::Unreadable);
                }
                may_be_passed |= before == Then::And;
            }
            if may_be_passed && !matches!(command.then, Then::And | Then::End) {
                return Err(Why::Unreadable);
            }
            self.command(command)?;
            before = command.then;
        }
        Ok(())
    }

    /// Whether PowerShell or cmd would take this for a place that is no file path,
    /// such as `Env:` or `FileSystem::C:\`.
    fn another_place(&self, path: &str) -> bool {
        if self.shell == Shell::Unix {
            return false;
        }
        // Two single colons, as in `arduino:avr:uno`, name no drive.
        path.contains("::")
            || path.matches(':').count() == 1
                && path.split_once(':').is_some_and(|(name, after)| {
                    name.len() >= 2
                        && name.chars().all(|c| c.is_ascii_alphanumeric())
                        && !after.starts_with(' ')
                })
    }

    /// A name to write to that stands for no other file than the one it says.
    fn one_file(&self, path: &str) -> Result<(), Why> {
        if path.contains("__pycache__") {
            return Err(Why::Steers);
        }
        if path.contains(['*', '?', '[']) {
            return Err(Why::Unreadable);
        }
        if self.another_place(path) {
            return Err(Why::Outside);
        }
        // Windows drops a dot or a space at the end of a name.
        let trimmed = path
            .split(['/', '\\'])
            .any(|part| part != "." && part != ".." && part.ends_with(['.', ' ']));
        match trimmed {
            true => Err(Why::Unreadable),
            false => Ok(()),
        }
    }

    /// Whether a word, if it is a path, leads nowhere outside the project and to no
    /// key.
    fn stays(&self, word: &Word) -> Result<(), Why> {
        let text = &*word.text;
        let path = if self.shell == Shell::Cmd && text.starts_with('/') {
            // A switch of cmd, such as `/b` or `/a:d`.
            let switch = text[1..].split(':').next().unwrap_or_default();
            if switch.len() <= 2
                && switch
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-')
            {
                // What is written onto a switch, such as `/d:folder`.
                match text[1..].split_once(':') {
                    Some((_, value)) => value,
                    None => return Ok(()),
                }
            } else {
                text
            }
        } else if let Some(flag) = text.strip_prefix('-') {
            match flag.split_once('=') {
                Some((_, value)) => value,
                // A path that is written onto a short flag cannot be told apart.
                None if flag.contains(['/', '\\']) => return Err(Why::Unreadable),
                None => return Ok(()),
            }
        } else {
            text
        };
        if path == "/dev/null" || path.is_empty() {
            return Ok(());
        }
        // Windows takes both strokes. So that a line reads the same everywhere.
        let path = &*match self.shell {
            Shell::Unix => path.to_owned(),
            _ => path.replace('\\', "/"),
        };
        if self.shell != Shell::Unix {
            // PowerShell has drives of its own, such as `Env:`, where keys are.
            if self.another_place(path) {
                return Err(Why::Outside);
            }
            // Another drive, or another computer, where it cannot be followed.
            let drive = path.split_once(':').map(|(name, _)| name);
            if drive.is_some_and(|name| name.len() == 1) && !Path::new(path).is_absolute() {
                return Err(Why::Outside);
            }
            if path.starts_with("//") {
                return Err(Why::Outside);
            }
        }
        // A Windows shell puts names in the place of `*` also inside quotes.
        if word.wild || self.shell != Shell::Unix && path.contains(['*', '?']) {
            return self.wild(path);
        }
        if is_secret(Path::new(path)) {
            return Err(Why::Secret);
        }
        let real = self.project.resolve(&self.at, path).ok_or(Why::Outside)?;
        if is_secret(real.strip_prefix(&self.project.root).unwrap_or(&real)) {
            return Err(Why::Secret);
        }
        Ok(())
    }

    /// Looks at every file that a pattern stands for.
    fn wild(&self, pattern: &str) -> Result<(), Why> {
        let pattern = if self.shell == Shell::Unix {
            pattern.to_owned()
        } else {
            pattern.replace('\\', "/")
        };
        let (above, last) = pattern.rsplit_once('/').unwrap_or((".", &pattern));
        let above_is_here = above == ".";
        // Only the last part may stand for many.
        if above.contains(['*', '?']) {
            return Err(Why::Unreadable);
        }
        let above = self.project.resolve(&self.at, above).ok_or(Why::Outside)?;
        let Ok(there) = fs::read_dir(&above) else {
            return Ok(());
        };
        let fold = |s: &str| -> Vec<char> {
            if self.shell == Shell::Unix {
                s.chars().collect()
            } else {
                s.to_lowercase().chars().collect()
            }
        };
        let last_is = fold(last);
        for file in there.flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            // A Unix shell passes over hidden files unless the dot is written.
            if self.shell == Shell::Unix && name.starts_with('.') && !last.starts_with('.') {
                continue;
            }
            if like(&last_is, &fold(&name)) {
                // The program would take this name for a flag.
                if above_is_here && name.starts_with('-') {
                    return Err(Why::Unreadable);
                }
                if is_secret(Path::new(&name)) {
                    return Err(Why::Secret);
                }
                self.project.resolve(&above, &name).ok_or(Why::Outside)?;
            }
        }
        Ok(())
    }

    /// A search through folders reads the keys in them too.
    fn no_keys_below(&self, hidden: bool) -> Result<(), Why> {
        let mut folders = vec![self.at.clone()];
        let mut seen = 0;
        while let Some(folder) = folders.pop() {
            for file in fs::read_dir(folder).into_iter().flatten().flatten() {
                let name = file.file_name();
                let passed = name.to_string_lossy().starts_with('.')
                    || name == "node_modules"
                    || name == "target";
                if !hidden && passed {
                    continue;
                }
                seen += 1;
                if seen > MANY || is_secret(Path::new(&file.file_name())) {
                    return Err(Why::Secret);
                }
                // A link that a search may follow out of the project.
                if file.file_type().is_ok_and(|t| t.is_symlink()) {
                    let to = fs::canonicalize(file.path()).map_err(|_| Why::Outside)?;
                    if !to.starts_with(&self.project.root) {
                        return Err(Why::Outside);
                    }
                }
                if file.file_type().is_ok_and(|t| t.is_dir()) && name != ".git" {
                    folders.push(file.path());
                }
            }
        }
        Ok(())
    }

    /// A file that the command would write: a new one, or one the agent made.
    fn new_or_made(&mut self, path: &str) -> Result<PathBuf, Why> {
        self.one_file(path)?;
        self.wrote = true;
        let real = self.project.place(&self.at, path)?;
        if real.is_file() && !self.project.made.contains(&real) {
            return Err(Why::Overwrites);
        }
        Ok(real)
    }

    /// What a build makes is made over each time.
    fn built(&mut self, path: &str) -> Result<(), Why> {
        self.one_file(path)?;
        self.wrote = true;
        let real = self.project.place(&self.at, path)?;
        let outputs = [
            "o", "a", "so", "elf", "hex", "bin", "uf2", "map", "out", "exe",
        ];
        let is_output = real
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| outputs.contains(&&*e.to_lowercase()));
        let shared = fs::metadata(&real).is_ok_and(|m| m.is_file() && has_other_names(&m));
        match real.is_file() && (!is_output && !self.project.made.contains(&real) || shared) {
            true => Err(Why::Overwrites),
            false => Ok(()),
        }
    }

    fn command(&mut self, command: &Command) -> Result<(), Why> {
        let Some((program, args)) = command.words.split_first() else {
            return Err(Why::Unreadable);
        };
        let mut name = program.text.clone();
        if self.shell != Shell::Unix {
            name = name.to_lowercase();
            if let Some(short) = name.strip_suffix(".exe") {
                name = short.to_owned();
            }
        }
        if program.wild {
            return Err(Why::Unreadable);
        }
        // The shell may open another file than the one that is written here.
        for word in &command.into {
            if word.wild {
                return Err(Why::Unreadable);
            }
            let nowhere = word.text == "/dev/null"
                || self.shell == Shell::Cmd && word.text.eq_ignore_ascii_case("nul");
            if !nowhere {
                self.new_or_made(&word.text)?;
            }
        }
        for word in &command.from {
            self.stays(word)?;
        }
        if let Some(why) = reaches(&name) {
            return Err(why);
        }
        // `-Name:value` hands PowerShell a path that is not seen as one.
        if self.shell == Shell::Pwsh
            && args
                .iter()
                .any(|w| w.text.starts_with('-') && w.text.contains(':'))
        {
            return Err(Why::Unreadable);
        }
        let texts: Vec<String> = args.iter().map(|w| w.text.clone()).collect();
        let flags = Args(&texts);
        if ["cd", "chdir", "set-location", "sl", "pushd"].contains(&&*name) {
            // The folder that is there now may be gone when the shell gets here.
            if self.moved {
                return Err(Why::Unreadable);
            }
            let own: &[&str] = match self.shell {
                Shell::Unix => &[],
                Shell::Pwsh => &["-path", "-literalpath"],
                Shell::Cmd => &["/d"],
            };
            let to: Vec<_> = args
                .iter()
                .filter(|w| !own.contains(&&*w.text.to_lowercase()))
                .collect();
            let [to] = *to else {
                return Err(Why::Unreadable);
            };
            if to.wild || to.text.starts_with('-') || self.another_place(&to.text) {
                return Err(Why::Outside);
            }
            let to = self
                .project
                .resolve(&self.at, &to.text)
                .ok_or(Why::Outside)?;
            // A folder that is not there would leave the line where it was.
            if !to.is_dir() {
                return Err(Why::Unreadable);
            }
            self.at = to;
            return Ok(());
        }
        // Parameters of PowerShell change what a word is for, so only these are read.
        let writes = [
            "new-item",
            "ni",
            "set-content",
            "add-content",
            "out-file",
            "tee",
            "tee-object",
            "copy-item",
            "cpi",
            "cp",
            "copy",
            "move-item",
            "mi",
            "mv",
            "move",
            "rename-item",
            "rni",
            "ren",
            "rename",
        ];
        let read = [
            "-path",
            "-literalpath",
            "-filepath",
            "-itemtype",
            "-value",
            "-encoding",
            "-destination",
            "-erroraction",
            "-nonewline",
            "-append",
        ];
        if self.shell == Shell::Pwsh
            && writes.contains(&&*name)
            && args
                .iter()
                .any(|w| w.text.starts_with('-') && !read.contains(&&*w.text.to_lowercase()))
        {
            return Err(Why::Overwrites);
        }
        let takes = [
            "rm",
            "del",
            "erase",
            "remove-item",
            "ri",
            "rmdir",
            "rd",
            "mv",
            "move",
            "move-item",
            "mi",
            "ren",
            "rename",
            "rename-item",
            "rni",
        ];
        self.moved |= takes.contains(&&*name);
        // cmd runs a program of the folder it is in before any other.
        if self.shell == Shell::Cmd
            && ["bat", "cmd", "exe", "com"]
                .iter()
                .any(|e| self.at.join(format!("{name}.{e}")).exists())
        {
            return Err(Why::Unknown);
        }
        // What it does says more of why than where it points, so that comes first.
        self.program(&name, args, &flags)?;
        // Only what is known to be harmless goes, so a flag that is not is asked about.
        let words: Vec<&str> = texts.iter().map(String::as_str).collect();
        let (cmd, powershell) = (self.shell == Shell::Cmd, self.shell == Shell::Pwsh);
        if !flags::all_known(&name, &words, cmd, powershell) {
            return Err(Why::Unknown);
        }
        args.iter().try_for_each(|word| self.stays(word))
    }

    fn copy_folder(&mut self, from: &str, to: &str) -> Result<(), Why> {
        self.one_file(to)?;
        let dest = self.project.place(&self.at, to)?;
        if dest.exists() {
            return Err(Why::Overwrites);
        }
        let source = self.project.resolve(&self.at, from).ok_or(Why::Outside)?;
        // Each file must be one that may stand where it lands.
        let mut folders = vec![source.clone()];
        let mut seen = 0;
        while let Some(folder) = folders.pop() {
            for file in fs::read_dir(folder).map_err(|_| Why::Unreadable)?.flatten() {
                seen += 1;
                let path = file.path();
                let inside = path.strip_prefix(&source).map_err(|_| Why::Outside)?;
                if seen > MANY {
                    return Err(Why::Unreadable);
                }
                self.project
                    .place(&self.at, &dest.join(inside).to_string_lossy())?;
                if file.file_type().is_ok_and(|t| t.is_dir()) {
                    folders.push(path);
                }
            }
        }
        self.wrote = true;
        Ok(())
    }

    fn remove_empty(&self, args: &[Word], flags: &Args) -> Result<(), Why> {
        // A file among them is deleted by PowerShell. A folder with something in it
        // is left by all of them, when none is told to take all.
        let folder = |name: &&str| {
            self.project
                .resolve(&self.at, name)
                .is_some_and(|p| !p.is_file())
        };
        let all = flags.begins(&["-r", "--ignore", "-p", "--parents"]) || takes_all(args);
        let names = self.names(args);
        match !all && args.iter().all(|w| !w.wild) && names.iter().all(folder) {
            true => Ok(()),
            false => Err(Why::Deletes),
        }
    }

    /// The words that name files, and not what to do with them.
    fn names<'w>(&self, args: &'w [Word]) -> Vec<&'w str> {
        args.iter()
            .map(|w| &*w.text)
            .filter(|t| !t.starts_with('-') && !(self.shell == Shell::Cmd && t.starts_with('/')))
            .collect()
    }

    fn remove(&self, args: &[Word], flags: &Args) -> Result<(), Why> {
        // A whole folder holds more than the agent made.
        if flags.short('r')
            || flags.short('R')
            || flags.begins(&["-recurse", "--recursive"])
            || takes_all(args)
        {
            return Err(Why::Deletes);
        }
        let names = self.names(args);
        let own = |path: &&str| {
            self.project
                .resolve(&self.at, path)
                .is_some_and(|p| self.project.made.contains(&p))
        };
        match !names.is_empty() && args.iter().all(|w| !w.wild) && names.iter().all(own) {
            true => Ok(()),
            false => Err(Why::Deletes),
        }
    }

    /// Whether a flag names where the files go, so that it is not the last word.
    fn turned_around(&self, args: &[Word], flags: &Args) -> bool {
        if self.shell == Shell::Unix {
            return flags.short('t') || flags.begins(&["--t"]);
        }
        let to = args
            .iter()
            .position(|w| w.text.to_lowercase().starts_with("-des"));
        to.is_some_and(|at| at + 2 != args.len())
    }

    /// Where the last word is a folder, the files land in it under their names.
    fn lands(&mut self, from: &str, to: &str) -> Result<(), Why> {
        let target = self.project.place(&self.at, to)?;
        if target.is_dir() {
            let name = Path::new(from).file_name().ok_or(Why::Overwrites)?;
            let inside = target.join(name);
            return self.new_or_made(&inside.to_string_lossy()).map(drop);
        }
        self.new_or_made(to).map(drop)
    }

    fn program(&mut self, name: &str, args: &[Word], flags: &Args) -> Result<(), Why> {
        let names = self.names(args);
        let version = matches!(flags.0, [only] if ["--version", "--help", "-V", "-version"].contains(&&**only));
        if READS.contains(&name) {
            return self.reads(name, args, flags);
        }
        match name {
            "rm" | "del" | "erase" | "remove-item" | "ri" => self.remove(args, flags),
            // Only a folder goes. PowerShell reads these as its own delete.
            "rmdir" | "rd" => self.remove_empty(args, flags),
            "mkdir" | "md" | "touch" => names
                .iter()
                .try_for_each(|path| self.project.place(&self.at, path).map(drop)),
            "new-item" | "ni" => {
                // Every word that is not a flag may be a file that is made, but for
                // those that a flag says are something else.
                let mut made = 0;
                let mut before = String::new();
                for arg in args {
                    let flag = arg.text.starts_with('-');
                    match &*before {
                        "-itemtype" => {
                            let kind = arg.text.to_lowercase();
                            if kind != "file" && kind != "directory" {
                                return Err(Why::Unknown);
                            }
                        }
                        "-value" | "-erroraction" => {}
                        _ if flag => {
                            let known = ["-path", "-itemtype", "-value", "-erroraction"];
                            if !known.contains(&&*arg.text.to_lowercase()) {
                                return Err(Why::Overwrites);
                            }
                        }
                        _ => {
                            self.one_file(&arg.text)?;
                            self.project.place(&self.at, &arg.text)?;
                            self.wrote = true;
                            made += 1;
                        }
                    }
                    before = arg.text.to_lowercase();
                }
                match made {
                    0 => Err(Why::Unreadable),
                    _ => Ok(()),
                }
            }
            "cp" | "copy" | "copy-item" | "cpi" | "mv" | "move" | "move-item" | "mi"
                if self.turned_around(args, flags) =>
            {
                Err(Why::Overwrites)
            }
            "cp" | "copy" | "copy-item" | "cpi" => match &*names {
                [from, to] if args.iter().all(|w| !w.wild) => {
                    let folder = self
                        .project
                        .resolve(&self.at, from)
                        .is_some_and(|p| p.is_dir());
                    if folder {
                        return self.copy_folder(from, to);
                    }
                    self.lands(from, to)
                }
                _ => Err(Why::Overwrites),
            },
            "mv" | "move" | "move-item" | "mi" | "ren" | "rename" | "rename-item" | "rni" => {
                match &*names {
                    [from, to] if args.iter().all(|w| !w.wild) => {
                        let own = self
                            .project
                            .resolve(&self.at, from)
                            .is_some_and(|p| self.project.made.contains(&p));
                        if !own {
                            return Err(Why::Deletes);
                        }
                        self.lands(from, to)
                    }
                    _ => Err(Why::Deletes),
                }
            }
            "set-content" | "add-content" | "out-file" | "sc.exe" | "tee" | "tee-object" => {
                // Every word that is not a flag may be a file that is written, but
                // for those that a flag says are something else.
                let other = [
                    "-value",
                    "-encoding",
                    "-variable",
                    "-inputobject",
                    "-width",
                    "-erroraction",
                ];
                let mut files = 0;
                let mut before = "";
                for arg in args {
                    let flag = arg.text.starts_with('-');
                    if !flag && !other.iter().any(|o| before.eq_ignore_ascii_case(o)) {
                        if arg.wild {
                            return Err(Why::Unreadable);
                        }
                        self.new_or_made(&arg.text)?;
                        files += 1;
                    }
                    before = &arg.text;
                }
                match files {
                    0 => Err(Why::Unreadable),
                    _ => Ok(()),
                }
            }
            "chmod" => match flags.first() {
                "+x" | "u+x" | "755" => Ok(()),
                _ => Err(Why::System),
            },
            "git" => self.git(flags),
            "python" | "python3" | "py" => self.python(flags, version),
            "node" | "bash" | "sh" if version => Ok(()),
            // A script of the project, which is run as it is.
            "node" => self.script(flags.first()),
            "bash" | "sh" => self.shell_script(flags.first(), flags.0.len()),
            "pytest" => self.pytest(flags.0),
            "pip" | "pip3" => match flags.first() {
                "list" | "show" | "freeze" | "check" | "--version" => Ok(()),
                _ => Err(Why::Installs),
            },
            "npm" | "pnpm" | "yarn" => {
                self.packages(flags, version)?;
                if !version && !["ls", "list"].contains(&flags.first()) {
                    self.runs.push(format!("{name} {}", flags.0.join(" ")));
                }
                Ok(())
            }
            // `make` and CMake put these in the place of what they run.
            "make" | "ninja" | "cmake"
                if flags.0.iter().any(|a| a.contains("$(") || a.contains("${")) =>
            {
                Err(Why::Unreadable)
            }
            // A value handed to a build can name the program that it runs.
            "make" | "ninja"
                if flags
                    .0
                    .iter()
                    .any(|a| a.contains('=') && !a.starts_with('-')) =>
            {
                Err(Why::Unknown)
            }
            "make" | "ninja" => {
                // Another folder or file of steps, or steps written into the line.
                if flags.short('C')
                    || flags.short('f')
                    || flags.short('E')
                    || flags.begins(&["--ev", "--fi", "--mak", "--dir", "shell=", ".shellflags="])
                {
                    return Err(Why::Unknown);
                }
                flags
                    .0
                    .iter()
                    .try_for_each(|a| named_to_reach(a).map_or(Ok(()), Err))?;
                self.runs.push(format!("{name} {}", flags.0.join(" ")));
                Ok(())
            }
            "cmake" if flags.0.iter().any(|a| !cmake_reads(a)) => Err(Why::Unknown),
            "cmake" => {
                if flags.has(&["--install", "--open"]) {
                    return Err(Why::Installs);
                }
                if flags
                    .0
                    .iter()
                    .any(|a| a.starts_with("-P") || a.starts_with("-E"))
                {
                    return Err(Why::Unknown);
                }
                flags
                    .0
                    .iter()
                    .try_for_each(|a| named_to_reach(a).map_or(Ok(()), Err))?;
                self.runs.push(format!("{name} {}", flags.0.join(" ")));
                Ok(())
            }
            // These name a program that the build is run through.
            "cargo" if flags.begins(&["--config"]) => Err(Why::Unknown),
            "go" if flags.begins(&["-exec", "--exec", "-toolexec", "--toolexec"]) => {
                Err(Why::Unknown)
            }
            "cargo" => match flags.first() {
                "build" | "test" | "check" | "run" | "clippy" | "doc" | "bench" => {
                    self.runs.push(format!("cargo {}", flags.0.join(" ")));
                    Ok(())
                }
                "fmt" | "tree" | "metadata" | "--version" => Ok(()),
                "publish" => Err(Why::Sends),
                "install" | "add" => Err(Why::Installs),
                _ => Err(Why::Unknown),
            },
            "go" => self.go(flags),
            // Its settings say where it writes, which may be anywhere.
            // Without this it writes files beside the sources.
            "tsc" if !flags.has(&["--noEmit", "--version"]) => Err(Why::Unknown),
            "tsc" => {
                let set = fs::read_to_string(self.at.join("tsconfig.json"));
                match set.is_ok_and(|t| t.contains("..")) {
                    true => Err(Why::Outside),
                    false => Ok(()),
                }
            }
            "gcc" | "g++" | "clang" | "clang++" | "avr-gcc" | "avr-g++" | "arm-none-eabi-gcc"
            | "arm-none-eabi-g++" => {
                // `@file` hands it flags that are not read here, and these load code.
                if flags.begins(&[
                    "@",
                    "-fplugin",
                    "-fpass-plugin",
                    "-wrapper",
                    "-specs",
                    "--specs",
                    "-xclang",
                    "-b",
                    "--output",
                ]) {
                    return Err(Why::Unknown);
                }
                if flags
                    .0
                    .iter()
                    .any(|a| a.starts_with('-') && !compiler_reads(a))
                {
                    return Err(Why::Unknown);
                }
                // A file that is written onto the flag is not seen below, and these
                // write one of their own.
                if flags.0.iter().any(|a| a.len() > 2 && a.starts_with("-o"))
                    || flags.has_exactly(&["-MF", "-aux-info", "-Xlinker"])
                    || flags
                        .0
                        .iter()
                        .any(|a| a.starts_with("-Wl,") && (a.contains("Map") || a.contains(",-o")))
                {
                    return Err(Why::Unreadable);
                }
                self.outputs(flags).map(drop)
            }
            "avr-size" | "avr-objdump" | "arm-none-eabi-size" => Ok(()),
            "avr-objcopy" | "arm-none-eabi-objcopy" => match names.last() {
                _ if flags.begins(&["--dump"]) => Err(Why::Unknown),
                Some(to) => self.built(to),
                None => Err(Why::Unreadable),
            },
            // `-m` names a program that it runs, and `-d` writes a file.
            "openscad" if flags.short('m') || flags.short('d') || flags.begins(&["--o"]) => {
                Err(Why::Unknown)
            }
            // What it draws may be a model of the user's, so it goes to a new file.
            "openscad"
                if flags
                    .0
                    .iter()
                    .any(|a| a.starts_with('-') && a != "-o" && a != "-D") =>
            {
                Err(Why::Unknown)
            }
            "openscad" => {
                let mut count = 0;
                for (at, _) in flags.0.iter().enumerate().filter(|(_, a)| *a == "-o") {
                    self.new_or_made(flags.0.get(at + 1).ok_or(Why::Unreadable)?)?;
                    count += 1;
                }
                match count {
                    0 => Err(Why::Unknown),
                    _ => Ok(()),
                }
            }
            "pio" | "platformio" => {
                let uploads = flags.0.iter().any(|a| {
                    let a = a.to_lowercase();
                    a != "--without-uploading"
                        && ["upload", "erase", "program"].iter().any(|w| a.contains(w))
                });
                match flags.first() {
                    _ if uploads => Err(Why::Board),
                    // Unless it is told not to, a test puts it on the board.
                    "test" if !flags.has(&["--without-uploading"]) => Err(Why::Board),
                    "run" | "test" | "check" => {
                        self.runs.push(format!("pio {}", flags.0.join(" ")));
                        Ok(())
                    }
                    "--version" => Ok(()),
                    "device" if flags.0.get(1).is_some_and(|a| a == "list") => Ok(()),
                    "pkg" => Err(Why::Installs),
                    _ => Err(Why::Unknown),
                }
            }
            "arduino-cli" => match (flags.first(), flags.0.get(1).map(String::as_str)) {
                ("upload" | "burn-bootloader" | "monitor", _) => Err(Why::Board),
                _ if flags.short('u') || flags.begins(&["--upload"]) => Err(Why::Board),
                ("compile", _) if !(flags.short('p') || flags.begins(&["--port"])) => {
                    // Others change what the build runs.
                    let known = [
                        "--fqbn",
                        "-b",
                        "--build-path",
                        "--output-dir",
                        "--warnings",
                        "--verbose",
                        "-v",
                        "--libraries",
                        "--library",
                        "-e",
                        "--export-binaries",
                        "--clean",
                    ];
                    let all = flags
                        .0
                        .iter()
                        .filter(|a| a.starts_with('-'))
                        .all(|a| known.contains(&a.split('=').next().unwrap_or_default()));
                    all.then_some(()).ok_or(Why::Unknown)
                }
                ("version", _) | ("board" | "lib" | "core", Some("list" | "listall")) => Ok(()),
                ("lib" | "core", Some("install" | "upgrade")) => Err(Why::Installs),
                _ => Err(Why::Unknown),
            },
            _ => Err(Why::Unknown),
        }
    }

    /// Every file that a `-o` names, of which a line may hold several.
    fn outputs(&mut self, flags: &Args) -> Result<usize, Why> {
        let mut count = 0;
        for (at, _) in flags.0.iter().enumerate().filter(|(_, a)| *a == "-o") {
            self.built(flags.0.get(at + 1).ok_or(Why::Unreadable)?)?;
            count += 1;
        }
        Ok(count)
    }

    fn reads(&mut self, name: &str, args: &[Word], flags: &Args) -> Result<(), Why> {
        let listing = matches!(name, "get-childitem" | "gci" | "dir" | "ls" | "find" | "fd");
        if listing
            && (flags.begins(&["-recurse", "-r", "/s", "-force", "-fo"])
                || name == "find"
                || name == "fd")
        {
            self.lists_all = true;
        }
        let content = matches!(
            name,
            "get-content" | "gc" | "cat" | "type" | "select-string" | "sls" | "findstr"
        );
        // What runs a program or writes a file is looked for first, whatever
        // else the line asks for.
        match name {
            "rg" if flags.begins(&["--pre", "--hostname-bin"]) => return Err(Why::Unknown),
            "ag" if flags.begins(&["--pager"]) => return Err(Why::Unknown),
            "fd" if flags.short('x') || flags.short('X') || flags.begins(&["--exec"]) => {
                return Err(Why::Unknown);
            }
            "find" if flags.begins(&["-delete"]) => return Err(Why::Deletes),
            "find" if flags.begins(&["-exec", "-ok", "-fprint", "-fls"]) => {
                return Err(Why::Unknown);
            }
            // The GNU programs take a long flag cut short, such as `--o=x`.
            "sort" if flags.short('o') || flags.begins(&["--o", "--co", "/o"]) => {
                return Err(Why::Overwrites);
            }
            // The second name is written to. A `-` stands for what is typed.
            "uniq" | "xxd"
                if args
                    .iter()
                    .filter(|w| w.text == "-" || !w.text.starts_with('-'))
                    .count()
                    > 1 =>
            {
                return Err(Why::Overwrites);
            }
            // A log file is written, and `+` hands it a command.
            "less" | "more"
                if flags.short('o')
                    || flags.short('O')
                    || flags.begins(&["--log"])
                    || flags.0.iter().any(|a| a.starts_with('+')) =>
            {
                return Err(Why::Unknown);
            }
            // In a Unix shell `fc` runs an earlier line again.
            "fc" if self.shell == Shell::Unix => return Err(Why::Unknown),
            "tree" if flags.short('o') => return Err(Why::Overwrites),
            "date" if flags.short('s') || flags.begins(&["--s"]) => return Err(Why::System),
            // A list of files that is in a file, and is not looked at.
            _ if flags.begins(&["--files0"]) => return Err(Why::Unknown),
            "jq" if args.iter().any(|w| names_the_environment(&w.text)) => {
                return Err(Why::Secret);
            }
            _ => {}
        }
        // What was listed all the way down is read here.
        if content && self.lists_all {
            self.no_keys_below(true)?;
        }
        match name {
            "grep" | "egrep" | "fgrep"
                if flags.short('r')
                    || flags.short('R')
                    || flags.begins(&["--rec", "--der", "--dir", "-drec"])
                    || flags.has(&["recurse"]) =>
            {
                self.no_keys_below(true)
            }
            "diff" if flags.short('r') || flags.begins(&["--rec"]) => self.no_keys_below(true),
            "findstr" if flags.has(&["/s"]) => self.no_keys_below(true),
            "select-string" | "sls" if flags.begins(&["-recurse"]) => self.no_keys_below(true),
            "rg" | "ag" | "fd"
                if flags.short('u')
                    || flags.short('.')
                    || flags.short('H')
                    || flags.begins(&["--hidden", "--no-ignore", "--unrestricted"]) =>
            {
                self.no_keys_below(true)
            }
            // These search every folder by themselves, and pass over hidden files.
            "rg" | "ag" => self.no_keys_below(false),
            // Only printing numbered lines. It can also write and run.
            "sed" => match flags.0 {
                [quiet, script, ..]
                    if quiet == "-n"
                        && script.ends_with('p')
                        && script[..script.len() - 1]
                            .chars()
                            .all(|c| c.is_ascii_digit() || c == ',' || c == '$')
                        && flags.0[2..].iter().all(|a| !a.starts_with('-')) =>
                {
                    Ok(())
                }
                _ => Err(Why::Unknown),
            },
            _ => Ok(()),
        }
    }

    fn git(&mut self, flags: &Args) -> Result<(), Why> {
        let mut rest = flags.0;
        // Another folder of the project may be named. It was looked at above.
        if let [c, to, after @ ..] = rest
            && c == "-C"
        {
            self.project.resolve(&self.at, to).ok_or(Why::Outside)?;
            rest = after;
        }
        if let [first, after @ ..] = rest
            && first == "--no-pager"
        {
            rest = after;
        }
        let [verb, rest @ ..] = rest else {
            return Err(Why::Unknown);
        };
        let after = Args(rest);
        if after.begins(&[
            "--output",
            "--ext-diff",
            "--git-dir",
            "--work-tree",
            "--exec",
            "--ou",
            "--ex",
            "--op",
            "--tem",
            "--sep",
            "-o",
        ]) || verb == "grep" && after.short('O')
        {
            return Err(Why::Unknown);
        }
        // A file as an earlier commit holds it, such as `HEAD:.env`.
        let secret = |a: &String| {
            a.split_once(':')
                .is_some_and(|(_, p)| is_secret(Path::new(p)))
        };
        if rest.iter().any(secret) {
            return Err(Why::Secret);
        }
        if verb == "grep" {
            self.no_keys_below(false)?;
        }
        match &**verb {
            "status" | "diff" | "log" | "show" | "add" | "init" | "rev-parse" | "ls-files"
            | "blame" | "describe" | "shortlog" | "grep" | "--version" => Ok(()),
            // Writing over an earlier commit loses it.
            "commit" if !after.begins(&["--am"]) => Ok(()),
            "branch"
                if rest.iter().all(|a| {
                    ["-a", "-r", "-v", "-vv", "--list", "--show-current", "--all"].contains(&&**a)
                }) =>
            {
                Ok(())
            }
            "tag" if rest.is_empty() || after.has(&["-l", "--list"]) => Ok(()),
            "remote" if rest.iter().all(|a| a == "-v") => Ok(()),
            "stash" if after.first() == "list" => Ok(()),
            "switch" if matches!(rest, [c, _] if c == "-c") => Ok(()),
            "checkout" if matches!(rest, [b, _] if b == "-b") => Ok(()),
            "push" => Err(Why::Sends),
            "pull" | "fetch" | "clone" | "ls-remote" | "submodule" => Err(Why::Network),
            "reset" | "clean" | "restore" | "rm" | "checkout" | "stash" | "rebase" | "branch"
            | "tag" | "commit" | "switch" | "revert" | "merge" | "mv" | "gc" | "prune"
            | "reflog" | "filter-branch" => Err(Why::Deletes),
            "config" | "remote" => Err(Why::Steers),
            _ => Err(Why::Unknown),
        }
    }

    /// A file of the project that a program is to run.
    fn script(&mut self, path: &str) -> Result<(), Why> {
        if path.starts_with('-') {
            // Code that is written into the command.
            return Err(Why::Unreadable);
        }
        let file = self.project.resolve(&self.at, path).ok_or(Why::Outside)?;
        if !file.is_file() {
            return Err(Why::Unknown);
        }
        self.runs.push(file.to_string_lossy().into_owned());
        Ok(())
    }

    /// A shell script can be read like the line itself. One that reads well, and
    /// runs nothing else of the project, is no unknown code.
    fn shell_script(&mut self, path: &str, args: usize) -> Result<(), Why> {
        self.script(path)?;
        let file = self.project.resolve(&self.at, path).ok_or(Why::Outside)?;
        let read = fs::read_to_string(&file)
            .ok()
            .filter(|t| t.len() < 64 * 1024);
        let Some(text) = read.filter(|_| args == 1 && !self.inside) else {
            return Ok(());
        };
        let mut script = Line {
            project: self.project,
            at: self.at.clone(),
            shell: Shell::Unix,
            lists_all: false,
            runs: vec![],
            wrote: false,
            moved: false,
            inside: true,
        };
        // Without quotes a line ends where it seems to, and a `#` starts a comment.
        // A script that writes could also change what is left of itself.
        if text.contains(['"', '\'', '\\']) {
            return Ok(());
        }
        let plain = text
            .lines()
            .filter(|l| !l.trim_start().starts_with('#') && !l.trim().is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        let reads = plain.is_empty() || script.whole(&plain).is_ok();
        if reads && script.runs.is_empty() && !script.wrote {
            self.runs.pop();
        }
        Ok(())
    }

    fn pytest(&mut self, args: &[String]) -> Result<(), Why> {
        // Others write files, take folders away or send the results out.
        let known = [
            "-q",
            "-qq",
            "-v",
            "-vv",
            "-x",
            "-s",
            "-k",
            "-m",
            "-n",
            "-rA",
            "-ra",
            "-rf",
            "--co",
            "--collect-only",
            "--tb",
            "--maxfail",
            "--no-header",
            "--durations",
            "--lf",
            "--ff",
        ];
        let all = args
            .iter()
            .filter(|a| a.starts_with('-'))
            .all(|a| known.contains(&a.split('=').next().unwrap_or_default()));
        if !all {
            return Err(Why::Unknown);
        }
        self.runs.push(format!("pytest {}", args.join(" ")));
        Ok(())
    }

    fn python(&mut self, flags: &Args, version: bool) -> Result<(), Why> {
        if version {
            return Ok(());
        }
        let mut rest = flags.0;
        // Choosing Python 3, and asking it to write no caches.
        while let [first, after @ ..] = rest
            && ["-3", "-B", "-u"].contains(&&**first)
        {
            rest = after;
        }
        match rest {
            [m, module, after @ ..] if m == "-m" => {
                match &**module {
                    "pytest" => return self.pytest(after),
                    "json.tool" => {
                        let mut files = after.iter().filter(|a| !a.starts_with('-'));
                        if let Some(to) = files.nth(1) {
                            self.new_or_made(to)?;
                        }
                    }
                    "unittest" | "py_compile" => {}
                    "pip" => return Err(Why::Installs),
                    _ => return Err(Why::Unknown),
                }
                // A file of the project with the module's name is run in its place.
                self.runs.push(format!("python -m {}", rest[1..].join(" ")));
                Ok(())
            }
            [script, ..] => self.script(script),
            [] => Err(Why::Unknown),
        }
    }

    fn go(&mut self, flags: &Args) -> Result<(), Why> {
        // A name with `@` is fetched from the internet and built.
        if flags.0.iter().any(|a| a.contains('@')) {
            return Err(Why::Installs);
        }
        let known = [
            "-v", "-run", "-count", "-o", "-race", "-cover", "-short", "-bench", "-timeout",
        ];
        let all = flags
            .0
            .iter()
            .filter(|a| a.starts_with('-'))
            .all(|a| known.contains(&&**a));
        match flags.first() {
            "install" | "get" => Err(Why::Installs),
            _ if !all => Err(Why::Unknown),
            "test" | "run" => {
                self.outputs(flags)?;
                self.runs.push(format!("go {}", flags.0.join(" ")));
                Ok(())
            }
            "build" => self.outputs(flags).map(drop),
            "vet" | "fmt" | "version" | "list" => Ok(()),
            _ => Err(Why::Unknown),
        }
    }

    fn packages(&self, flags: &Args, version: bool) -> Result<(), Why> {
        if version {
            return Ok(());
        }
        match (flags.first(), flags.0.get(1)) {
            ("test" | "ls" | "list", _) => Ok(()),
            ("run", Some(script)) => named_to_reach(script).map_or(Ok(()), Err),
            ("run", None) => Ok(()),
            ("publish", _) => Err(Why::Sends),
            ("install" | "i" | "ci" | "add" | "update" | "dlx" | "exec" | "create", _) => {
                Err(Why::Installs)
            }
            _ => Err(Why::Unknown),
        }
    }
}
