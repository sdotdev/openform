//! Files and folders that git, an agent program or an editor obeys.
//!
//! What is in them can run code, or widen what an agent may do, as soon as such a
//! program starts there or anywhere below. So neither openform nor an agent may
//! write to them. This is the only list. Record 0011 says how the agents' ones were
//! found, and in which version.

use unicode_normalization::UnicodeNormalization;

/// Each place, with what makes it dangerous. A folder stands for all that is in it,
/// and a star for the start of any name.
///
/// Files that projects need are left out, though they can run code too:
/// `package.json`, build files, and `AGENTS.md` and the like. Record 0010 says why.
const OBEYED: &[(&str, &str)] = &[
    // Git and what works with it.
    (".git", GIT),
    (".gitconfig", GIT),
    (".gitmodules", GIT),
    (".config/git", GIT),
    // A folder with a HEAD and this one borrows its settings from another.
    ("commondir", GIT),
    (".husky", "Husky keeps programs there that git runs."),
    ("lefthook.yml", LEFTHOOK),
    ("lefthook.yaml", LEFTHOOK),
    (".lefthook.yml", LEFTHOOK),
    (".lefthook.yaml", LEFTHOOK),
    (
        ".pre-commit-config.yaml",
        "It names programs that git runs before each commit.",
    ),
    (".github/workflows", GITHUB),
    (".github/actions", GITHUB),
    // Agent programs.
    (".claude", CLAUDE),
    (".claude.json", CLAUDE),
    (".mcp.json", CLAUDE),
    (".codex", "Codex reads its settings and hooks there."),
    (".opencode", OPENCODE),
    ("opencode.json", OPENCODE),
    ("opencode.jsonc", OPENCODE),
    (".config/opencode", OPENCODE),
    (".grok", "Grok reads its settings and hooks there."),
    (".cursor", "Cursor reads its settings and hooks there."),
    (".gemini", ANTIGRAVITY),
    (".agents", ANTIGRAVITY),
    (".agent", ANTIGRAVITY),
    ("_agents", ANTIGRAVITY),
    ("_agent", ANTIGRAVITY),
    // Editors.
    (".vscode", VS_CODE),
    ("*.code-workspace", VS_CODE),
    (".devcontainer", VS_CODE),
    (".devcontainer.json", VS_CODE),
    (".idea", "JetBrains editors read there what to run."),
    (".zed", "Zed reads there what to run."),
    // Package managers.
    (".npmrc", PACKAGES),
    (".yarnrc", PACKAGES),
    (".yarnrc.yml", PACKAGES),
    (".yarn/releases", PACKAGES),
    (".yarn/plugins", PACKAGES),
    (".pnp.cjs", PACKAGES),
    ("bunfig.toml", PACKAGES),
    (".mvn", "Maven reads there what to run."),
    (".pnpmfile.cjs", PACKAGES),
    (".cargo", "Cargo reads there which programs to build with."),
    // Terminals.
    (".envrc", "direnv runs it when a terminal opens the folder."),
    (".ssh", "SSH keeps keys there, and who may sign in."),
    (".bashrc", TERMINAL),
    (".bash_profile", TERMINAL),
    (".bash_login", TERMINAL),
    (".bash_aliases", TERMINAL),
    (".bash_logout", TERMINAL),
    (".profile", TERMINAL),
    (".zshrc", TERMINAL),
    (".zshenv", TERMINAL),
    (".zprofile", TERMINAL),
    (".zlogin", TERMINAL),
    (".zlogout", TERMINAL),
    (".config/fish", TERMINAL),
    (".config/powershell", TERMINAL),
    // The system's own start.
    (".config/autostart", START),
    (".config/systemd", START),
    ("Library/LaunchAgents", START),
];

pub const GIT: &str = "Git reads its settings and hooks there.";
const GITHUB: &str = "GitHub runs what is there, with the project's own rights.";
const CLAUDE: &str = "Claude Code reads there what to run and what is allowed.";
const OPENCODE: &str = "OpenCode reads its settings and plugins there.";
const ANTIGRAVITY: &str = "Antigravity and other agents read there what to run.";
const VS_CODE: &str = "VS Code and editors like it read there what to run.";
const PACKAGES: &str = "A package manager reads there what to run and where to fetch from.";
const LEFTHOOK: &str = "Lefthook reads there what git runs.";
const START: &str = "The system starts what is named there by itself.";
const TERMINAL: &str = "A terminal runs it when it opens.";

/// Why nobody may write to this path, in words, or `None` if one may.
///
/// It is found at any depth and in any spelling that a system takes for the same
/// name. The path must say where the file really is: links and `..` are the
/// caller's to resolve first. A folder above the project counts too, so give the
/// whole path when there is one.
pub fn why(path: &str) -> Option<&'static str> {
    let parts: Vec<String> = path
        .split(['/', '\\'])
        .map(plain)
        .filter(|part| !part.is_empty())
        .collect();
    OBEYED.iter().find_map(|(place, why)| {
        let place: Vec<&str> = place.split('/').collect();
        parts
            .windows(place.len())
            .any(|here| {
                here.iter()
                    .zip(&place)
                    .all(|(a, b)| is_name(a, &b.to_lowercase()))
            })
            .then_some(*why)
    })
}

/// What makes a folder a git repository, whatever its name is.
pub const REPOSITORY: [&str; 3] = ["HEAD", "objects", "refs"];

/// Whether writing this file would put it in a git repository, or make one, without
/// a `.git` in its path. Git obeys the settings of any folder that holds all of
/// [`REPOSITORY`].
///
/// `there` says whether the project has something at a path. At a `HEAD` only a file
/// counts, because robots have heads. The project's own folder counts, and so do all
/// the folders on the way to the file.
pub fn in_a_repository(path: &str, there: impl Fn(&str) -> bool) -> bool {
    let mut folder = String::new();
    let mut parts = path.split('/').peekable();
    std::iter::from_fn(|| parts.next().map(|next| (next, parts.peek().is_none()))).any(
        |(next, last)| {
            let next_is =
                |name: &str| plain(next) == name.to_lowercase() && (last || name != "HEAD");
            let whole = REPOSITORY
                .iter()
                .all(|name| next_is(name) || there(&format!("{folder}{name}")));
            folder.push_str(next);
            folder.push('/');
            whole
        },
    )
}

/// The name that a system would really use.
fn plain(name: &str) -> String {
    let seen: String = name.chars().filter(|c| !unseen(*c)).collect();
    // On Windows, what follows a colon is a stream of the same file, and dots and
    // spaces at the end are dropped.
    let file = seen.split(':').next().unwrap_or_default();
    folded(file.trim_end_matches(['.', ' ']))
}

/// Whether a folded name is this one, also as the short name that Windows gives it.
pub(crate) fn is_name(name: &str, long: &str) -> bool {
    if let Some(end) = long.strip_prefix('*') {
        // Its short name keeps three letters of the end.
        let short = end.get(..4).unwrap_or(end);
        return name.ends_with(end) || (name.contains('~') && name.ends_with(short));
    }
    name == long || is_short_for(name, long)
}

/// Windows also answers to short names: CLAUDE~1 for ".claude", and CL4F1C~1 when
/// there are many alike.
fn is_short_for(name: &str, long: &str) -> bool {
    let Some((stem, number)) = name.split_once('~') else {
        return false;
    };
    let (number, end) = number.split_once('.').unwrap_or((number, ""));
    let long = long.trim_start_matches('.');
    let (long, long_end) = long.rsplit_once('.').unwrap_or((long, ""));
    let hashed = || {
        stem.len() == 6
            && stem.get(..2) == long.get(..2)
            && stem.bytes().skip(2).all(|b| b.is_ascii_hexdigit())
    };
    !number.is_empty()
        && number.bytes().all(|b| b.is_ascii_digit())
        && end == long_end.get(..3).unwrap_or(long_end)
        && (stem == long.get(..6).unwrap_or(long) || hashed())
}

/// Letters that show nothing. macOS drops some of them, so ".g\u{200C}it" would
/// be ".git" there, and the others can make one name look like another.
pub(crate) fn unseen(c: char) -> bool {
    matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{FEFF}')
}

/// Two names that are one file on Windows or macOS come out the same.
///
/// macOS also takes a few other letters for plain ones, such as the old long s, and
/// an accent for the same one written as a letter of its own.
pub(crate) fn folded(text: &str) -> String {
    let mut out = String::new();
    for c in text.nfd().flat_map(char::to_lowercase).nfd() {
        match c {
            '\u{17F}' => out.push('s'),
            '\u{FB00}' => out.push_str("ff"),
            '\u{FB01}' => out.push_str("fi"),
            '\u{FB02}' => out.push_str("fl"),
            '\u{FB03}' => out.push_str("ffi"),
            '\u{FB04}' => out.push_str("ffl"),
            '\u{FB05}' | '\u{FB06}' => out.push_str("st"),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_place_is_found_in_every_spelling() {
        for &(place, reason) in OBEYED {
            let place = &place.replace('*', "a robot");
            let upper = place.to_uppercase();
            for path in [
                place.clone(),
                upper.clone(),
                format!("{upper}. ."),
                format!("{place}::$DATA"),
                format!("firmware/deep/{place}"),
                format!("/home/me/{place}/file"),
                format!("C:\\me\\{}\\file", place.replace('/', "\\")),
                place.replacen('.', ".\u{200C}", 1),
                format!("{}\u{200D}", place.replace('/', "\u{2060}/")),
            ] {
                assert_eq!(why(&path), Some(reason), "{path}");
            }
        }
    }

    #[test]
    fn short_names_and_look_alikes_are_found() {
        for path in [
            "GIT~1",
            "CLAUDE~1/settings.json",
            "CL4F1C~2",
            "MCP~1.JSO",
            "OPENCO~1.JSO",
            "VSCODE~1/TASKS~1.JSO",
            "ROBOT~1.COD",
            "DEVCON~1.JSO",
            "GITHUB~1/WORKFL~1/ci.yml",
            ".hu\u{17F}ky/pre-commit",
        ] {
            assert!(why(path).is_some(), "{path}");
        }
    }

    #[test]
    fn what_only_looks_a_bit_like_them_is_free() {
        for path in [
            "",
            "firmware/main.ino",
            ".gitignore",
            ".github/ISSUE_TEMPLATE/bug.md",
            "workflows/ci.yml",
            ".github/old/workflows/ci.yml",
            "tasks.json",
            "package.json",
            "platformio.ini",
            "AGENTS.md",
            "agents/arm.md",
            ".config/arm.json",
            "code-workspace",
            ".yarn/cache/x.zip",
            "Library/arm.json",
            "robot~1.code",
            "claude/notes.md",
            "git~",
            "digit~1",
        ] {
            assert_eq!(why(path), None, "{path}");
        }
    }

    #[test]
    fn a_repository_without_its_usual_name_is_found() {
        let has = |all: &'static [&str]| move |path: &str| all.contains(&path);
        let two = has(&["a/HEAD", "a/objects"]);
        for (path, there, found) in [
            ("a/refs", &two as &dyn Fn(&str) -> bool, true),
            ("a/refs/heads/main", &two, true),
            ("a/Refs./x", &two, true),
            ("a/config", &two, false),
            ("a/b/refs", &two, false),
            ("refs", &two, false),
            ("a/config", &has(&["a/HEAD", "a/objects", "a/refs"]), true),
            ("a/hooks/x", &has(&["a/HEAD", "a/objects", "a/refs"]), true),
            ("config", &has(&["HEAD", "objects", "refs"]), true),
            ("HEAD", &has(&["objects", "refs"]), true),
            ("head/arm.stl", &has(&["objects", "refs"]), false),
            ("b/config", &has(&["a/HEAD", "a/objects", "a/refs"]), false),
        ] {
            assert_eq!(in_a_repository(path, there), found, "{path}");
        }
    }
}
