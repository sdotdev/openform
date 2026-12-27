//! Keeps what an agent says within the size of an event, and keeps secrets out
//! of the parts that are stored word for word.

use std::hash::{DefaultHasher, Hash as _, Hasher as _};
use std::sync::LazyLock;

use openform_contracts::kinds::{ApprovalDetails, FileChange};
use regex::Regex;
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
    cut(text, LABEL)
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

/// A prompt as it is recorded. It is always sent whole.
pub fn prompt(text: &str) -> String {
    if size(&text) > DETAILS_BYTES {
        return cut(text, DETAILS_BYTES / 7);
    }
    text.to_owned()
}

/// Leaves out the longest diffs, and says how long they were.
pub fn files(mut files: Vec<FileChange>) -> Option<Vec<FileChange>> {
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
    clean_all(&mut details.raw);
    (size(&details) <= DETAILS_BYTES).then_some(details)
}

/// What came with a message that we do not know, to look into later.
pub fn unknown(mut details: Json) -> Json {
    if size(&details) > RAW_BYTES {
        return Json::Null;
    }
    clean_all(&mut details);
    details
}

const REMOVED: &str = "[removed]";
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
            r"\b(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[a-z]-|xapp-|A[KS]IA|AIza|npm_|hf_|eyJ)[\w.-]{12,}",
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
    let mut text = text.to_owned();
    for (find, instead) in SECRETS.iter() {
        text = find.replace_all(&text, *instead).into_owned();
    }
    text
}

fn clean_all(value: &mut Json) {
    match value {
        Json::Object(fields) => {
            for (name, value) in fields {
                let secret = SECRET_NAME.as_ref().is_none_or(|s| s.is_match(name));
                // "inputTokens": 5 is a count.
                let count = value.is_number() && name.to_lowercase().ends_with("tokens");
                if secret && !count && !value.is_null() {
                    *value = REMOVED.into();
                } else {
                    clean_all(value);
                }
            }
        }
        Json::Array(all) => all.iter_mut().for_each(clean_all),
        Json::String(text) => *text = clean(text),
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
                "plain": "git push [removed] --force; npm i @scope/name@1.2.3 && echo basic",
            })
        );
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
