//! Files and folders that git, an agent program or an editor obeys.
//!
//! What is in them can run code, or widen what an agent may do, as soon as such a
//! program starts there or anywhere below. So neither openform nor an agent may
//! write to them. This is the only list. Record 0011 says how the agents' ones were
//! found, and in which version.

use unicode_normalization::UnicodeNormalization;

/// Each place, with what makes it dangerous. A folder stands for all that is in it.
const OBEYED: [(&str, &str); 13] = [
    (".git", "Git reads its settings and hooks there."),
    (".claude", "Claude Code reads its settings and hooks there."),
    (
        ".mcp.json",
        "Claude Code starts the programs that are named there.",
    ),
    (".codex", "Codex reads its settings there."),
    (
        ".opencode",
        "OpenCode reads its settings and plugins there.",
    ),
    ("opencode.json", "OpenCode reads its settings there."),
    ("opencode.jsonc", "OpenCode reads its settings there."),
    (".grok", "Grok reads its settings and hooks there."),
    (
        ".cursor",
        "Cursor reads its hooks there, and which programs to start.",
    ),
    (".envrc", "direnv runs it when a terminal opens the folder."),
    (
        ".vscode/tasks.json",
        "VS Code can run the commands in it when it opens the folder.",
    ),
    (".husky", "Husky keeps programs there that git runs."),
    (
        ".github/workflows",
        "GitHub runs what is there, with the project's own rights.",
    ),
];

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
            .any(|here| here.iter().zip(&place).all(|(a, b)| is_name(a, b)))
            .then_some(*why)
    })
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
        for (place, reason) in OBEYED {
            let upper = place.to_uppercase();
            for path in [
                place.to_owned(),
                upper.clone(),
                format!("{upper}. ."),
                format!("{place}::$DATA"),
                format!("firmware/deep/{place}"),
                format!("/home/me/{place}/file"),
                format!("C:\\me\\{}\\file", place.replace('/', "\\")),
                place.replacen('o', "o\u{200C}", 1),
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
            ".vscode/extensions.json",
            "tasks.json",
            "claude/notes.md",
            "git~",
            "digit~1",
        ] {
            assert_eq!(why(path), None, "{path}");
        }
    }
}
