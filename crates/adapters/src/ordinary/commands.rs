//! Reads a command line of a Unix shell, of PowerShell or of cmd, and says whether
//! all of it is ordinary work in the project.
//!
//! Anything that a shell works out when it runs, such as `$x`, `%X%`, backticks,
//! brackets and blocks, cannot be read beforehand, so such a line is asked about.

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
}

/// The commands of a line, each on its own.
fn split(line: &str, shell: Shell) -> Option<Vec<Command>> {
    // Where nothing is kept.
    let mut line = line.to_owned();
    let dropped: &[&str] = match shell {
        Shell::Unix => &["2>&1", "&>/dev/null", "2>/dev/null", ">/dev/null", "1>&2"],
        Shell::Pwsh => &["2>&1", "*>$null", "2>$null", ">$null"],
        Shell::Cmd => &["2>&1", "2>nul", ">nul", "2>NUL", ">NUL"],
    };
    for word in dropped {
        line = line.replace(word, " ");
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
        () => {
            end_word!();
            if redirect.is_some() {
                return None;
            }
            if !now.words.is_empty() {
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
            ' ' | '\t' | '\r' => {
                end_word!();
            }
            '\n' | '|' => {
                if c == '|' {
                    letters.next_if_eq(&'|');
                }
                end_command!();
            }
            ';' if shell != Shell::Cmd => {
                end_command!();
            }
            '&' => {
                // Alone, a Unix shell runs it on by itself, and PowerShell calls
                // what a word holds.
                if letters.next_if_eq(&'&').is_none() && shell != Shell::Cmd {
                    return None;
                }
                end_command!();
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
    end_command!();
    (!all.is_empty()).then_some(all)
}

/// The shell that a line names, and the line that it is handed.
fn handed(line: &str) -> Option<(Shell, String)> {
    let line = line.trim();
    let (program, rest) = match line.strip_prefix('"') {
        Some(quoted) => quoted.split_once('"')?,
        None => line.split_once(' ')?,
    };
    let name = program.rsplit(['/', '\\']).next()?.to_lowercase();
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
    // The line stands alone or in one pair of quotes. Codex writes it as a Unix
    // shell would quote it, so in double quotes `\\` stands for one.
    let in_quotes = |q: char| rest.strip_prefix(q)?.strip_suffix(q);
    let script = match (in_quotes('"'), in_quotes('\'')) {
        (Some(line), _) => line.replace("\\\\", "\\").replace("\\\"", "\""),
        (None, Some(line)) => line.to_owned(),
        (None, None) => rest.to_owned(),
    };
    Some((shell, script))
}

/// Where a line is being read.
struct Line<'a> {
    project: &'a Project<'a>,
    at: PathBuf,
    shell: Shell,
    /// An earlier command of this line lists folders all the way down.
    lists_all: bool,
}

pub(super) fn check(
    project: &Project,
    folder: &Path,
    line: &str,
    powershell: bool,
) -> Result<(), Why> {
    let (shell, script) = match handed(line) {
        Some(handed) => handed,
        None if powershell => (Shell::Pwsh, line.to_owned()),
        None => (Shell::Unix, line.to_owned()),
    };
    let commands = split(&script, shell).ok_or(Why::Unreadable)?;
    let mut line = Line {
        project,
        at: folder.to_owned(),
        shell,
        lists_all: false,
    };
    commands
        .iter()
        .try_for_each(|command| line.command(command))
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

/// A name to write to that stands for no other file than itself.
fn one_file(path: &str) -> Result<(), Why> {
    match path.contains(['*', '?', '[']) {
        true => Err(Why::Unreadable),
        false => Ok(()),
    }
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
                return Ok(());
            }
            text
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
            let drive = path.split_once(':').map(|(name, _)| name.to_lowercase());
            let own = [
                "env", "hklm", "hkcu", "cert", "function", "variable", "alias", "wsman",
            ];
            match drive.as_deref() {
                Some("env") => return Err(Why::Outside),
                Some(name) if own.contains(&name) => return Err(Why::Outside),
                // Another drive, or another computer, where it cannot be followed.
                Some(name) if name.len() == 1 && !Path::new(path).is_absolute() => {
                    return Err(Why::Outside);
                }
                _ => {}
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
                if is_secret(Path::new(&name)) {
                    return Err(Why::Secret);
                }
                self.project.resolve(&above, &name).ok_or(Why::Outside)?;
            }
        }
        Ok(())
    }

    /// A search through folders reads the keys in them too.
    fn no_keys_below(&self) -> Result<(), Why> {
        let mut folders = vec![self.at.clone()];
        let mut seen = 0;
        while let Some(folder) = folders.pop() {
            for file in fs::read_dir(folder).into_iter().flatten().flatten() {
                seen += 1;
                if seen > MANY || is_secret(Path::new(&file.file_name())) {
                    return Err(Why::Secret);
                }
                let name = file.file_name();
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
    fn new_or_made(&self, path: &str) -> Result<PathBuf, Why> {
        one_file(path)?;
        let real = self.project.place(&self.at, path)?;
        if real.is_file() && !self.project.made.contains(&real) {
            return Err(Why::Overwrites);
        }
        Ok(real)
    }

    /// What a build makes is made over each time.
    fn built(&self, path: &str) -> Result<(), Why> {
        one_file(path)?;
        let real = self.project.place(&self.at, path)?;
        let outputs = [
            "o", "a", "so", "elf", "hex", "bin", "uf2", "map", "out", "exe", "stl", "3mf", "step",
            "stp", "gcode", "dxf", "svg", "png",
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
            self.new_or_made(&word.text)?;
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
            let to = args
                .iter()
                .find(|w| !["/d", "-path", "-literalpath"].contains(&&*w.text.to_lowercase()));
            let to = to.ok_or(Why::Outside)?;
            self.at = self
                .project
                .resolve(&self.at, &to.text)
                .filter(|_| !to.wild)
                .ok_or(Why::Outside)?;
            return Ok(());
        }
        // What it does says more of why than where it points, so that comes first.
        self.program(&name, args, &flags)?;
        args.iter().try_for_each(|word| self.stays(word))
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
        if flags.short('r') || flags.short('R') || flags.begins(&["-recurse", "--recursive", "/s"])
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
    fn lands(&self, from: &str, to: &str) -> Result<(), Why> {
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
            // Only an empty folder goes, unless it is told to take all.
            "rmdir" | "rd" => match flags.begins(&["/s", "-r", "--ignore", "-p", "--parents"]) {
                true => Err(Why::Deletes),
                false => Ok(()),
            },
            "mkdir" | "md" | "touch" => names
                .iter()
                .try_for_each(|path| self.project.place(&self.at, path).map(drop)),
            "new-item" | "ni" => {
                // With `-Force` it empties a file that is there.
                if flags.begins(&["-fo"]) {
                    return Err(Why::Overwrites);
                }
                let path = flags
                    .0
                    .iter()
                    .position(|a| a.eq_ignore_ascii_case("-path"))
                    .and_then(|at| flags.0.get(at + 1))
                    .map(String::as_str)
                    .or_else(|| names.first().copied())
                    .ok_or(Why::Unreadable)?;
                self.project.place(&self.at, path).map(drop)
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
                        return match self.project.resolve(&self.at, to) {
                            Some(to) if !to.exists() => Ok(()),
                            _ => Err(Why::Overwrites),
                        };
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
                let other = ["-value", "-encoding", "-variable", "-inputobject", "-width"];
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
            "node" | "bash" | "sh" => self.script(flags.first()),
            "pytest" => Ok(()),
            "pip" | "pip3" => match flags.first() {
                "list" | "show" | "freeze" | "check" | "--version" => Ok(()),
                _ => Err(Why::Installs),
            },
            "npm" | "pnpm" | "yarn" => self.packages(flags, version),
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
                    .try_for_each(|a| named_to_reach(a).map_or(Ok(()), Err))
            }
            "cmake" => {
                if flags.has(&["--install", "--open"]) {
                    return Err(Why::Installs);
                }
                if flags.has(&["-P", "-E"]) {
                    return Err(Why::Unknown);
                }
                flags
                    .0
                    .iter()
                    .try_for_each(|a| named_to_reach(a).map_or(Ok(()), Err))
            }
            // These name a program that the build is run through.
            "cargo" if flags.begins(&["--config"]) => Err(Why::Unknown),
            "go" if flags.begins(&["-exec", "--exec", "-toolexec", "--toolexec"]) => {
                Err(Why::Unknown)
            }
            "cargo" => match flags.first() {
                "build" | "test" | "check" | "run" | "clippy" | "fmt" | "tree" | "metadata"
                | "doc" | "bench" | "--version" => Ok(()),
                "publish" => Err(Why::Sends),
                "install" | "add" => Err(Why::Installs),
                _ => Err(Why::Unknown),
            },
            "go" => match flags.first() {
                "build" | "test" | "vet" | "run" | "fmt" | "version" | "list" => Ok(()),
                "install" | "get" => Err(Why::Installs),
                _ => Err(Why::Unknown),
            },
            "tsc" => Ok(()),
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
            "openscad" => match self.outputs(flags)? {
                0 => Err(Why::Unknown),
                _ => Ok(()),
            },
            "pio" | "platformio" => match flags.first() {
                _ if flags.short('t') && flags.has(&["upload", "uploadfs", "erase", "program"]) => {
                    Err(Why::Board)
                }
                _ if flags.begins(&["--upload", "--target=upload"]) => Err(Why::Board),
                "run" | "test" if !flags.has(&["upload"]) => Ok(()),
                "check" | "--version" => Ok(()),
                "device" if flags.0.get(1).is_some_and(|a| a == "list") => Ok(()),
                "pkg" => Err(Why::Installs),
                _ => Err(Why::Unknown),
            },
            "arduino-cli" => match (flags.first(), flags.0.get(1).map(String::as_str)) {
                ("upload" | "burn-bootloader" | "monitor", _) => Err(Why::Board),
                _ if flags.short('u') || flags.begins(&["--upload"]) => Err(Why::Board),
                ("compile", _) if !(flags.short('p') || flags.begins(&["--port"])) => Ok(()),
                ("version", _) | ("board" | "lib" | "core", Some("list" | "listall")) => Ok(()),
                ("lib" | "core", Some("install" | "upgrade")) => Err(Why::Installs),
                _ => Err(Why::Unknown),
            },
            _ => Err(Why::Unknown),
        }
    }

    /// Every file that a `-o` names, of which a line may hold several.
    fn outputs(&self, flags: &Args) -> Result<usize, Why> {
        let mut count = 0;
        for (at, _) in flags.0.iter().enumerate().filter(|(_, a)| *a == "-o") {
            self.built(flags.0.get(at + 1).ok_or(Why::Unreadable)?)?;
            count += 1;
        }
        Ok(count)
    }

    fn reads(&mut self, name: &str, args: &[Word], flags: &Args) -> Result<(), Why> {
        let listing = matches!(name, "get-childitem" | "gci" | "dir" | "ls" | "find" | "fd");
        if listing && (flags.begins(&["-recurse", "-r", "/s"]) || name == "find" || name == "fd") {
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
            _ => {}
        }
        // What was listed all the way down is read here.
        if content && self.lists_all {
            self.no_keys_below()?;
        }
        match name {
            "grep" | "egrep" | "fgrep"
                if flags.short('r') || flags.short('R') || flags.begins(&["--rec", "--der"]) =>
            {
                self.no_keys_below()
            }
            "diff" if flags.short('r') || flags.begins(&["--rec"]) => self.no_keys_below(),
            "findstr" if flags.has(&["/s"]) => self.no_keys_below(),
            "select-string" | "sls" if flags.begins(&["-recurse"]) => self.no_keys_below(),
            "rg" | "ag" | "fd"
                if flags.short('u')
                    || flags.short('.')
                    || flags.short('H')
                    || flags.begins(&["--hidden", "--no-ignore", "--unrestricted"]) =>
            {
                self.no_keys_below()
            }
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
            "-o",
        ]) || verb == "grep" && after.short('O')
        {
            return Err(Why::Unknown);
        }
        match &**verb {
            "status" | "diff" | "log" | "show" | "add" | "init" | "rev-parse" | "ls-files"
            | "blame" | "describe" | "shortlog" | "grep" | "--version" => Ok(()),
            // Writing over an earlier commit loses it.
            "commit" if !after.begins(&["--amend"]) => Ok(()),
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

    fn script(&self, path: &str) -> Result<(), Why> {
        if path.starts_with('-') {
            // Code that is written into the command.
            return Err(Why::Unreadable);
        }
        let file = self.project.resolve(&self.at, path).ok_or(Why::Outside)?;
        match file.is_file() {
            true => Ok(()),
            false => Err(Why::Unknown),
        }
    }

    fn python(&self, flags: &Args, version: bool) -> Result<(), Why> {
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
            [m, module, ..] if m == "-m" => match &**module {
                "pytest" | "unittest" | "json.tool" | "py_compile" => Ok(()),
                "pip" => Err(Why::Installs),
                _ => Err(Why::Unknown),
            },
            [script, ..] => self.script(script),
            [] => Err(Why::Unknown),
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
