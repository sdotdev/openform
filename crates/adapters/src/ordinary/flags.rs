//! The flags of each program that openform knows. A flag changes what a program
//! does, so one that is not here is asked about, whatever it might be.

/// What one program's flags may be.
struct Flags {
    /// Single letters, which may be written together, as in `-la`.
    short: &'static str,
    /// Whole flags, without what follows a `=`.
    whole: &'static [&'static str],
}

const fn flags(short: &'static str, whole: &'static [&'static str]) -> Flags {
    Flags { short, whole }
}

/// PowerShell's cmdlets that only read or print share their parameters.
const CMDLET: Flags = flags(
    "",
    &[
        "-path",
        "-literalpath",
        "-recurse",
        "-filter",
        "-include",
        "-exclude",
        "-force",
        "-name",
        "-file",
        "-directory",
        "-depth",
        "-totalcount",
        "-head",
        "-tail",
        "-raw",
        "-encoding",
        "-pattern",
        "-simplematch",
        "-allmatches",
        "-context",
        "-casesensitive",
        "-property",
        "-first",
        "-last",
        "-skip",
        "-unique",
        "-descending",
        "-expandproperty",
        "-autosize",
        "-wrap",
        "-width",
        "-hidden",
        "-algorithm",
        "-referenceobject",
        "-differenceobject",
        "-format",
        "-childpath",
        "-parent",
        "-leaf",
        "-extension",
        "-object",
        "-erroraction",
        "-nonewline",
        "-noelement",
        "-pathtype",
        "-separator",
        "-count",
        "-sum",
        "-average",
        "-maximum",
        "-minimum",
        "-line",
        "-word",
        "-character",
        "-foregroundcolor",
        "-backgroundcolor",
        "-asstring",
    ],
);

/// Those that change files. What each word of these is for is checked besides.
const WRITER: Flags = flags(
    "",
    &[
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
        "-force",
    ],
);

fn of(program: &str) -> Option<Flags> {
    Some(match program {
        "ls" => flags(
            "alhtrSR1AFdGgnopqsi",
            &[
                "--all",
                "--almost-all",
                "--color",
                "--human-readable",
                "--recursive",
                "--directory",
            ],
        ),
        "cat" => flags("nbsAet", &["--number"]),
        "head" | "tail" => flags("ncqv", &["--lines", "--bytes"]),
        "wc" => flags("lwcmL", &["--lines"]),
        "pwd" => flags("LP", &[]),
        "echo" => flags("neE", &[]),
        "which" | "type" => flags("at", &[]),
        "uname" => flags("asrnvmpio", &[]),
        "date" => flags("u", &["--utc", "--iso-8601"]),
        "cut" => flags("dfcsb", &["--delimiter", "--fields"]),
        "cmp" => flags("ls", &["--silent"]),
        "diff" => flags(
            "urNqwbBiyUCc",
            &["--recursive", "--unified", "--brief", "--color", "--stat"],
        ),
        "stat" => flags("cLft", &["--format"]),
        "file" => flags("bLi", &["--brief", "--mime-type"]),
        "du" => flags(
            "shacdk",
            &["--max-depth", "--human-readable", "--summarize"],
        ),
        "df" => flags("hT", &[]),
        "basename" | "dirname" | "realpath" | "readlink" => flags("fms", &[]),
        "sha1sum" | "sha256sum" | "md5sum" | "shasum" => flags("bca", &[]),
        "nl" => flags("ba", &[]),
        "column" => flags("ts", &[]),
        "fold" => flags("ws", &[]),
        "od" => flags("Axtcv", &[]),
        "xxd" => flags("lsgcupr", &[]),
        "strings" => flags("n", &[]),
        "comm" | "paste" | "join" | "tac" | "rev" | "printf" | "whoami" | "true" | "false"
        | "sleep" | "vol" | "ver" => flags("", &[]),
        "jq" => flags(
            "rcSsneM",
            &[
                "--raw-output",
                "--compact-output",
                "--sort-keys",
                "--null-input",
                "--slurp",
                "--exit-status",
                "--arg",
                "--argjson",
            ],
        ),
        "test" => flags(
            "fdesrwxnzL",
            &["-eq", "-ne", "-gt", "-lt", "-ge", "-le", "-nt", "-ot"],
        ),
        "seq" => flags("sw", &[]),
        "less" | "more" => flags("NSFRXn", &[]),
        "grep" | "egrep" | "fgrep" => flags(
            "rRnilLcvwxEFPHhoqsAeBCmfdIz",
            &[
                "--recursive",
                "--include",
                "--exclude",
                "--exclude-dir",
                "--color",
                "--colour",
                "--line-number",
                "--ignore-case",
                "--count",
                "--files-with-matches",
                "--files-without-match",
                "--fixed-strings",
                "--extended-regexp",
                "--perl-regexp",
                "--word-regexp",
                "--only-matching",
                "--context",
                "--after-context",
                "--before-context",
                "--max-count",
                "--directories",
                "--no-filename",
                "--with-filename",
                "--invert-match",
                "--regexp",
                "--quiet",
            ],
        ),
        "rg" | "ag" => flags(
            "niSsFwlcvoegtTABCHuaUmI.NqL",
            &[
                "--hidden",
                "--no-ignore",
                "--unrestricted",
                "--glob",
                "--iglob",
                "--type",
                "--type-not",
                "--line-number",
                "--no-line-number",
                "--ignore-case",
                "--files",
                "--files-with-matches",
                "--fixed-strings",
                "--context",
                "--after-context",
                "--before-context",
                "--max-count",
                "--max-depth",
                "--count",
                "--smart-case",
                "--word-regexp",
                "--only-matching",
                "--json",
                "--sort",
                "--heading",
                "--no-heading",
                "--color",
                "--stats",
                "--vimgrep",
                "--multiline",
                "--pcre2",
                "--column",
                "--trim",
                "--no-messages",
                "--with-filename",
                "--no-filename",
                "--follow",
            ],
        ),
        "fd" => flags(
            "tedHILguapsc",
            &[
                "--type",
                "--extension",
                "--hidden",
                "--no-ignore",
                "--max-depth",
                "--glob",
            ],
        ),
        "find" => flags(
            "",
            &[
                "-name",
                "-iname",
                "-type",
                "-maxdepth",
                "-mindepth",
                "-path",
                "-ipath",
                "-not",
                "-o",
                "-a",
                "-print",
                "-print0",
                "-newer",
                "-size",
                "-mtime",
                "-mmin",
                "-empty",
                "-prune",
                "-regex",
            ],
        ),
        "sort" => flags(
            "rnubfkthVsdg",
            &[
                "--reverse",
                "--numeric-sort",
                "--unique",
                "--key",
                "--field-separator",
            ],
        ),
        "uniq" => flags("cdui", &["--count"]),
        "tree" => flags("aLdIfh", &["--dirsfirst", "--noreport"]),
        "sed" => flags("n", &[]),
        "tr" => flags("dsc", &[]),
        "mkdir" | "md" => flags(
            "pv",
            &["--parents", "--verbose", "-path", "-itemtype", "-force"],
        ),
        "touch" => flags("", &[]),
        "rm" => flags(
            "fvd",
            &[
                "--force",
                "--verbose",
                "-force",
                "-path",
                "-literalpath",
                "-erroraction",
            ],
        ),
        "del" | "erase" | "remove-item" | "ri" | "rmdir" | "rd" => {
            flags("", &["-path", "-literalpath", "-force", "-erroraction"])
        }
        "cp" => flags(
            "rRfvpnaiu",
            &[
                "--recursive",
                "--force",
                "--verbose",
                "--preserve",
                "--no-clobber",
                "-path",
                "-literalpath",
                "-destination",
                "-force",
                "-erroraction",
                "-recurse",
            ],
        ),
        "mv" => flags(
            "fvni",
            &[
                "--force",
                "--verbose",
                "--no-clobber",
                "-path",
                "-literalpath",
                "-destination",
                "-force",
                "-erroraction",
            ],
        ),
        "copy" | "copy-item" | "cpi" => flags(
            "",
            &[
                "-path",
                "-literalpath",
                "-destination",
                "-force",
                "-recurse",
                "-erroraction",
            ],
        ),
        "move" | "move-item" | "mi" | "ren" | "rename" | "rename-item" | "rni" => flags(
            "",
            &[
                "-path",
                "-literalpath",
                "-destination",
                "-newname",
                "-force",
                "-erroraction",
            ],
        ),
        "tee" => flags(
            "a",
            &[
                "--append",
                "-filepath",
                "-literalpath",
                "-append",
                "-encoding",
                "-variable",
            ],
        ),
        "new-item" | "ni" | "set-content" | "add-content" | "out-file" | "sc.exe"
        | "tee-object" => WRITER,
        "pip" | "pip3" => flags("v", &["--version", "--outdated"]),
        "npm" | "pnpm" | "yarn" => flags("sv", &["--silent", "--version"]),
        "make" | "ninja" => flags(
            "jksBnv",
            &[
                "--jobs",
                "--silent",
                "--keep-going",
                "--dry-run",
                "--version",
            ],
        ),
        "cargo" => flags(
            "pqvj",
            &[
                "--release",
                "--all",
                "--all-features",
                "--no-default-features",
                "--workspace",
                "--all-targets",
                "--package",
                "--lib",
                "--bin",
                "--bins",
                "--tests",
                "--test",
                "--example",
                "--locked",
                "--offline",
                "--quiet",
                "--verbose",
                "--features",
                "--check",
                "--no-run",
                "--jobs",
                "--version",
                "--manifest-path",
                "--no-deps",
            ],
        ),
        "git" => flags(
            "npsbuvamAlrieEFwUqzCc",
            &[
                "--short",
                "--porcelain",
                "--branch",
                "--stat",
                "--shortstat",
                "--numstat",
                "--summary",
                "--name-only",
                "--name-status",
                "--oneline",
                "--graph",
                "--all",
                "--decorate",
                "--cached",
                "--staged",
                "--no-color",
                "--color",
                "--list",
                "--show-current",
                "--abbrev-ref",
                "--show-toplevel",
                "--no-pager",
                "--follow",
                "--since",
                "--until",
                "--author",
                "--grep",
                "--others",
                "--exclude-standard",
                "--word-diff",
                "--max-count",
                "--pretty",
                "--format",
                "--date",
                "--message",
                "--reverse",
                "--no-stat",
                "--line-number",
                "--ignore-case",
                "--version",
            ],
        ),
        "avr-size" | "arm-none-eabi-size" => flags("CABtd", &["--mcu", "--format"]),
        "avr-objdump" => flags(
            "dShtxjC",
            &["--disassemble", "--source", "--section-headers"],
        ),
        "avr-objcopy" | "arm-none-eabi-objcopy" => flags(
            "ORj",
            &["--only-section", "--remove-section", "--output-target"],
        ),
        "pio" | "platformio" => flags(
            "edvst",
            &[
                "--environment",
                "--without-uploading",
                "--verbose",
                "--silent",
                "--target",
                "--project-dir",
                "--version",
            ],
        ),
        // Its other commands are read from their own list.
        "arduino-cli" => flags(
            "bvei",
            &[
                "--fqbn",
                "--build-path",
                "--output-dir",
                "--warnings",
                "--verbose",
                "--libraries",
                "--library",
                "--export-binaries",
                "--clean",
                "--format",
                "--version",
                "--all",
            ],
        ),
        "cmd-dir" => flags(
            "",
            &[
                "/a", "/b", "/s", "/o", "/p", "/q", "/t", "/w", "/-c", "/x", "/n", "/l",
            ],
        ),
        "cmd-findstr" => flags(
            "",
            &[
                "/i", "/n", "/s", "/c", "/r", "/v", "/l", "/b", "/e", "/x", "/m", "/p", "/g", "/f",
                "/d", "/a", "/o",
            ],
        ),
        "cmd-files" => flags(
            "",
            &[
                "/a", "/b", "/y", "/-y", "/v", "/q", "/f", "/s", "/n", "/l", "/w", "/r", "/t",
                "/o", "/p", "/d",
            ],
        ),
        _ => return None,
    })
}

/// Programs whose flags are read by their own rules in `commands.rs`, or that are
/// handed to a script, which the question is about as a whole.
const ELSEWHERE: &[&str] = &[
    "python",
    "python3",
    "py",
    "node",
    "bash",
    "sh",
    "pytest",
    "chmod",
    "cmake",
    "go",
    "tsc",
    "openscad",
    "gcc",
    "g++",
    "clang",
    "clang++",
    "avr-gcc",
    "avr-g++",
    "arm-none-eabi-gcc",
    "arm-none-eabi-g++",
];

/// Whether every flag of the line is one that is known for this program.
pub(super) fn all_known(program: &str, args: &[&str], cmd: bool, powershell: bool) -> bool {
    if ELSEWHERE.contains(&program) {
        return true;
    }
    if let [only] = args
        && ["--version", "--help", "-V", "-version"].contains(only)
    {
        return true;
    }
    let cmdlet = powershell && program.contains('-') && of(program).is_none()
        || powershell
            && [
                "gc", "gci", "gi", "gl", "sls", "select", "measure", "ft", "fl", "dir", "ls",
                "cat", "type", "echo", "pwd", "sort", "tree", "where", "fc",
            ]
            .contains(&program);
    for arg in args {
        // What follows `--` belongs to what is run.
        if *arg == "--" {
            break;
        }
        if cmd && arg.starts_with('/') {
            let switch = arg.split(':').next().unwrap_or_default().to_lowercase();
            // A path can begin with `/` too, and is checked as one.
            if switch.matches('/').count() > 1 {
                if switch.split('/').skip(1).all(|s| s.len() <= 2) {
                    continue;
                }
                return false;
            }
            if switch.len() > 3 {
                continue;
            }
            let list = match program {
                "dir" => "cmd-dir",
                "findstr" => "cmd-findstr",
                _ => "cmd-files",
            };
            if !of(list).is_some_and(|f| f.whole.contains(&&*switch)) {
                return false;
            }
            continue;
        }
        if !arg.starts_with('-') || *arg == "-" {
            continue;
        }
        let name = arg.split('=').next().unwrap_or_default();
        if cmdlet {
            if !CMDLET.whole.contains(&&*name.to_lowercase()) {
                return false;
            }
            continue;
        }
        let Some(known) = of(program) else {
            return false;
        };
        let lower = name.to_lowercase();
        if known.whole.contains(&name) || powershell && known.whole.contains(&&*lower) {
            continue;
        }
        if name.starts_with("--") {
            return false;
        }
        // Letters written together, up to where a value begins, as in `-n5`.
        let letters = name[1..]
            .chars()
            .take_while(|c| c.is_ascii_alphabetic() || *c == '.');
        if !letters.into_iter().all(|c| known.short.contains(c)) {
            return false;
        }
    }
    true
}
