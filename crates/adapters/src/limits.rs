//! Keeps what an agent says within the size of an event, and keeps secrets out
//! of the parts that are stored word for word.

use std::hash::{DefaultHasher, Hash as _, Hasher as _};
use std::sync::LazyLock;

use openform_contracts::kinds::{ApprovalDetails, FileChange};
use openform_gate::is_hidden;
use regex::{Captures, Regex};
use serde_json::Value as Json;

/// A label is only a label. The exact command is in the approval's details.
const LABEL: usize = 500;
/// The agent's own words, such as its reason or an error.
const WORDS: usize = 4_000;
/// Names that a program gives to its tools and messages.
const NAME: usize = 200;
const RAW_BYTES: usize = 48 * 1024;
const DIFF_BYTES: usize = 96 * 1024;
/// Over this, an approval cannot be shown whole, so nobody could check it. It
/// leaves room for the rest of the event.
const DETAILS_BYTES: usize = 200 * 1024;

fn size(value: &impl serde::Serialize) -> usize {
    serde_json::to_vec(value).map_or(usize::MAX, |v| v.len())
}

/// Cuts text that is too long, and shows that it did.
fn cut(text: &str, most: usize) -> String {
    match text.char_indices().nth(most) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_owned(),
    }
}

pub fn label(text: &str) -> String {
    visible(&cut(text, LABEL))
}

/// Writes out letters that nobody can see, or that turn the text around them, so that
/// no text can hide a part of itself. Lines and what joins two signs into one stay.
fn visible(text: &str) -> String {
    let plain =
        |c| matches!(c, '\n' | '\r' | '\t' | '\u{200d}' | '\u{fe0e}' | '\u{fe0f}') || !is_hidden(c);
    if text.chars().all(plain) {
        return text.to_owned();
    }
    let mut out = String::new();
    for c in text.chars() {
        if plain(c) {
            out.push(c);
        } else {
            out.extend(c.escape_unicode());
        }
    }
    out
}

pub fn words(text: &str) -> String {
    cut(text, WORDS)
}

/// A program's own name for something. One that is far too long gets another,
/// which is the same each time.
pub fn name(text: &str) -> String {
    if text.len() <= NAME {
        return text.to_owned();
    }
    let mut hash = DefaultHasher::new();
    text.hash(&mut hash);
    format!("{}{:x}", cut(text, NAME / 4), hash.finish())
}

/// A text that the user did not type. One that begins with `/` can be a command of the
/// program itself, which changes the user's settings without asking.
pub fn no_command(text: &str) -> String {
    let begins = text.trim_start();
    if !begins.starts_with('/') {
        return text.into();
    }
    let before = &text[..text.len() - begins.len()];
    format!("{before}\u{200b}{begins}")
}

/// A prompt as it is recorded. It is always sent whole.
pub fn prompt(text: &str) -> String {
    if size(&text) > DETAILS_BYTES {
        return cut(text, DETAILS_BYTES / 7);
    }
    text.to_owned()
}

/// Leaves out the longest diffs, and says how long they were. What looks like a
/// secret in the old text is hidden.
pub fn files(mut files: Vec<FileChange>) -> Option<Vec<FileChange>> {
    hide_old(&mut files);
    let mut total: usize = files.iter().map(size).sum();
    while total > DIFF_BYTES {
        // Only names are left when there is none, and they alone are too long.
        let longest = files
            .iter_mut()
            .filter(|f| f.diff.is_some())
            .max_by_key(|f| f.diff.as_ref().map_or(0, String::len))?;
        total -= size(longest);
        longest.left_out_bytes = longest.diff.take().map(|d| d.len() as u64);
        total += size(longest);
    }
    Some(files)
}

/// The old text is the user's own, and may be a file with a key in it that the agent
/// never read. What the agent writes stays, because the user has to check it.
fn hide_old<'a>(files: impl IntoIterator<Item = &'a mut FileChange>) {
    for diff in files.into_iter().filter_map(|file| file.diff.as_mut()) {
        let is_old = |line: &&str| line.starts_with(['-', ' ']);
        let old: Vec<_> = diff.lines().filter(is_old).map(|line| &line[1..]).collect();
        let old = old.join("\n");
        // A piece that goes over several lines leaves as many.
        let clean = clean_as(&old, &mut vec![], |piece, new| {
            let lines = |text: &str| text.matches('\n').count();
            let gone = lines(piece).saturating_sub(lines(new));
            new.push_str(&format!("\n{REMOVED}").repeat(gone));
        });
        if clean == old {
            continue;
        }
        let mut clean = clean.split('\n');
        let mut new = String::with_capacity(diff.len());
        for line in diff.split_inclusive('\n') {
            if is_old(&line) {
                new.push_str(&line[..1]);
                new.push_str(clean.next().unwrap_or(REMOVED));
                new.push('\n');
            } else {
                new.push_str(line);
            }
        }
        *diff = new;
    }
}

/// Whether the whole of a request is too long to keep beside what it asks for.
pub fn is_long(raw: &Json) -> bool {
    size(raw) > RAW_BYTES
}

/// The details of an approval, ready to keep. Nothing when a part would have to
/// be left out: nobody could check it, so then the answer is no.
pub fn details(mut details: ApprovalDetails) -> Option<ApprovalDetails> {
    if is_long(&details.raw) {
        return None;
    }
    details.reason = details.reason.map(|r| words(&r));
    // What is taken out must be shown in another place. A name such as
    // "tokenScript" could else hide what the user allows.
    let removed = clean_all(&mut details.raw);
    let shown = shown(&details);
    let hidden = |piece: &String| piece.lines().any(|line| !shown.contains(line));
    if removed.iter().any(hidden) {
        return None;
    }
    let texts = [
        &mut details.command,
        &mut details.folder,
        &mut details.reason,
    ];
    let lists = [&mut details.hosts, &mut details.extra_access];
    let files = details.files.iter_mut().flatten();
    let files = files.flat_map(|file| [Some(&mut file.path), file.diff.as_mut()]);
    let all = texts
        .into_iter()
        .map(Option::as_mut)
        .chain(lists.into_iter().flatten().flatten().map(Some))
        .chain(files);
    for text in all.flatten() {
        *text = visible(text);
    }
    hide_old(details.files.iter_mut().flatten());
    (size(&details) <= DETAILS_BYTES).then_some(details)
}

/// Everything that the user sees word for word.
fn shown(details: &ApprovalDetails) -> String {
    let files = details.files.iter().flatten();
    let files = files.flat_map(|file| [Some(&file.path), file.diff.as_ref()]);
    let lists = [&details.hosts, &details.extra_access];
    [&details.command, &details.folder, &details.reason]
        .into_iter()
        .map(Option::as_ref)
        .chain(files)
        .chain(lists.into_iter().flatten().flatten().map(Some))
        .flatten()
        .map(|text| format!("{text}\n"))
        .collect()
}

/// Whether something would be taken out of it.
pub fn has_secrets(raw: &Json) -> bool {
    !clean_all(&mut raw.clone()).is_empty()
}

/// What came with a message that we do not know, to look into later.
pub fn unknown(mut details: Json) -> Json {
    if size(&details) > RAW_BYTES {
        return Json::Null;
    }
    clean_all(&mut details);
    details
}

pub(crate) const REMOVED: &str = "[removed]";
/// What stands under a name with one of these in it is taken for a secret.
const SECRET: &str = "token|secret|passw|pwd|api[-_]?key|private[-_]?key|access[-_]?key|authorization|credential|cookie|email";

static SECRET_NAME: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(&format!("(?i){SECRET}")).ok());
/// What to look for in text, and what takes its place.
static SECRETS: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
    let named = format!(
        r#"(?i)((?:[\w-]*(?:{SECRET})[\w-]*["'\\]*\s*[=:]|--[\w-]*(?:{SECRET})[\w-]*\s)[\s"'\\]*(?:(?:bearer|basic)\s+)?)[^\s"'\\&,;]+"#
    );
    [
        (
            r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY.*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)",
            REMOVED,
        ),
        (r#"://[^/\s@"']+@"#, "://[removed]@"),
        (&named, "${1}[removed]"),
        (r"(?i)\b(bearer\s+)[\w.~+/-]{16,}=*", "${1}[removed]"),
        // How well-known keys begin.
        (
            r"\b(?:sk[-_]|xai-|gh[pousr]_|github_pat_|glpat-|xox[a-z]-|xapp-|A[KS]IA|AIza|npm_|hf_|eyJ)[\w.-]{12,}",
            REMOVED,
        ),
        (r"[\w.+-]+@(?:[\w-]+\.)+[A-Za-z]{2,}\b", REMOVED),
    ]
    .into_iter()
    .filter_map(|(find, instead)| Some((Regex::new(find).ok()?, instead)))
    .collect()
});

/// Takes out what looks like a key, a password or an email address. It cannot
/// know them all.
pub fn clean(text: &str) -> String {
    clean_text(text, &mut vec![])
}

/// Adds each piece that it takes out to `removed`.
fn clean_text(text: &str, removed: &mut Vec<String>) -> String {
    clean_as(text, removed, |_, _| {})
}

/// The same. `finish` is given each piece and what takes its place, to add to that.
fn clean_as(text: &str, removed: &mut Vec<String>, finish: impl Fn(&str, &mut String)) -> String {
    let mut text = text.to_owned();
    for (find, instead) in SECRETS.iter() {
        let cleaned = find.replace_all(&text, |found: &Captures| {
            let mut new = String::new();
            found.expand(instead, &mut new);
            // The first group is the name in front, which stays.
            let piece = &found[0][found.get(1).map_or(0, |name| name.len())..];
            if !piece.contains(REMOVED) {
                removed.push(piece.to_owned());
            }
            finish(&found[0], &mut new);
            new
        });
        text = cleaned.into_owned();
    }
    text
}

/// Everything in it, down to the last text and number.
fn pieces(value: &Json, all: &mut Vec<String>) {
    match value {
        Json::Object(fields) => {
            for (name, value) in fields {
                all.push(name.clone());
                pieces(value, all);
            }
        }
        Json::Array(values) => values.iter().for_each(|value| pieces(value, all)),
        Json::String(text) => all.push(text.clone()),
        Json::Null => {}
        other => all.push(other.to_string()),
    }
}

/// Gives the pieces that it took out.
fn clean_all(value: &mut Json) -> Vec<String> {
    let mut removed = vec![];
    clean_into(value, &mut removed);
    removed
}

fn clean_into(value: &mut Json, removed: &mut Vec<String>) {
    match value {
        Json::Object(fields) => {
            for (name, value) in fields {
                let secret = SECRET_NAME.as_ref().is_none_or(|s| s.is_match(name));
                // "inputTokens": 5 is a count.
                let count = value.is_number() && name.to_lowercase().ends_with("tokens");
                // Yes or no is not a secret.
                let told = count || value.is_null() || value.is_boolean();
                if secret && !told {
                    pieces(value, removed);
                    *value = REMOVED.into();
                } else {
                    clean_into(value, removed);
                }
            }
        }
        Json::Array(all) => all.iter_mut().for_each(|value| clean_into(value, removed)),
        Json::String(text) => *text = clean_text(text, removed),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn secrets_are_taken_out_and_the_rest_stays() {
        let pem = "-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY----- after";
        let mut value = json!({
            "command": "curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwx' https://example.com",
            "env": { "OPENAI_API_KEY": "short", "PATH": "/bin" },
            "list": ["x=sk-abcdefghijklmnop,y", "sk-short", "é ghp_0123456789abcdefghij"],
            "inputTokens": 5,
            "tokens": ["abcd"],
            "password": { "value": "hunter2" },
            "apiKey": 12_345_678,
            "token": null,
            "text": "password=hunter2 mail me@example.com https://u:pw@host/ --token abc -v",
            "inner": "{\"password\": \"hunter2\", \"a\": 1}",
            "pem": pem,
            "keys": "xapp-1-aaaaaaaaaaaaaaaa ASIAABCDEFGHIJKLMNOP",
            "error": "Incorrect API key provided: xai-abcdefghijklmnop.",
            "plain": "git push git@github.com --force; npm i @scope/name@1.2.3 && echo basic",
        });
        clean_all(&mut value);
        assert_eq!(
            value,
            json!({
                "command": "curl -H 'Authorization: Bearer [removed]' https://example.com",
                "env": { "OPENAI_API_KEY": REMOVED, "PATH": "/bin" },
                "list": ["x=[removed],y", "sk-short", "é [removed]"],
                "inputTokens": 5,
                "tokens": REMOVED,
                "password": REMOVED,
                "apiKey": REMOVED,
                "token": null,
                "text": "password=[removed] mail [removed] https://[removed]@host/ --token [removed] -v",
                "inner": "{\"password\": \"[removed]\", \"a\": 1}",
                "pem": "[removed] after",
                "keys": "[removed] [removed]",
                "error": "Incorrect API key provided: [removed]",
                "plain": "git push [removed] --force; npm i @scope/name@1.2.3 && echo basic",
            })
        );
    }

    /// The history keeps what a change replaces, and the agent may never have read it.
    #[test]
    fn a_secret_in_the_old_text_of_a_change_is_not_shown() {
        let with = |diff: &str| FileChange {
            diff: Some(diff.into()),
            ..change(0)
        };
        let old = "@@ -1,9 +1,5 @@\n a = 1\n-password=hunter2\n token: abcdefghijkl\n\
            +password=other\n+-password=third\n\
            ------BEGIN PRIVATE KEY-----\n-MIIabc\n-MIIdef\n------END PRIVATE KEY-----\n-b\n";
        let new = "@@ -1,9 +1,5 @@\n a = 1\n-password=[removed]\n token: [removed]\n\
            +password=other\n+-password=third\n\
            -[removed]\n-[removed]\n-[removed]\n-[removed]\n-b\n";
        assert_eq!(files(vec![with(old)]).unwrap()[0], with(new));
        // The same in a question, where it was also in what the agent sent.
        let asked = ApprovalDetails {
            files: Some(vec![with("-password=hunter2\n+x\n")]),
            raw: json!({ "old": "password=hunter2", "new": "x" }),
            ..ApprovalDetails::default()
        };
        let shown = format!("{:?}", details(asked).unwrap());
        assert!(
            shown.contains("[removed]") && !shown.contains("hunter2"),
            "{shown}"
        );
        // What has none stays to the letter, also without an end of line.
        let plain = "@@ -1 +1 @@\n-one\n+two\n\\ No newline at end of file";
        assert_eq!(files(vec![with(plain)]).unwrap()[0], with(plain));
    }

    fn change(diff: usize) -> FileChange {
        FileChange {
            path: "a.txt".into(),
            diff: Some("x".repeat(diff)),
            left_out_bytes: None,
        }
    }

    #[test]
    fn what_is_too_long_is_left_out_or_refused_and_never_cut_in_silence() {
        let kept = files(vec![change(10), change(DIFF_BYTES)]).unwrap();
        assert_eq!(kept[0], change(10));
        assert_eq!(kept[1].left_out_bytes, Some(DIFF_BYTES as u64));
        let names = vec![change(0); DIFF_BYTES / 10];
        assert_eq!(files(names), None);

        let of = |command: usize, raw: usize, diff: usize| ApprovalDetails {
            command: Some("x".repeat(command)),
            files: Some(vec![change(diff)]),
            raw: json!("y".repeat(raw)),
            ..ApprovalDetails::default()
        };
        let whole = of(10_000, 10_000, DIFF_BYTES);
        assert_eq!(details(whole.clone()), Some(whole));
        assert_eq!(details(of(DETAILS_BYTES, 0, 0)), None);
        assert_eq!(details(of(0, RAW_BYTES, 0)), None);
        assert_eq!(details(of(0, 0, DETAILS_BYTES)), None);
        assert_eq!(label(&"é".repeat(LABEL + 1)), "é".repeat(LABEL) + "…");
        let long = "n".repeat(NAME + 1);
        assert!(name(&long).len() < NAME);
        assert_eq!(name(&long), name(&long));
        assert_ne!(name(&long), name(&(long.clone() + "n")));
    }
}
