//! Keeps what an agent says within the size of an event, and keeps secrets out
//! of the parts that are stored word for word.

use openform_contracts::kinds::{ApprovalDetails, FileChange};
use serde_json::Value as Json;

/// A label is only a label. The exact command is in the approval's details.
const LABEL: usize = 500;
/// The agent's own words, such as its reason or an error.
const WORDS: usize = 4_000;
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

/// The details of an approval, ready to keep. Nothing when they are too long to
/// show whole: then the answer is no.
pub fn details(mut details: ApprovalDetails) -> Option<ApprovalDetails> {
    details.reason = details.reason.map(|r| words(&r));
    details.files = match details.files {
        Some(list) => Some(files(list)?),
        None => None,
    };
    let raw = size(&details.raw);
    if raw > RAW_BYTES {
        details.raw = Json::Null;
        details.raw_left_out_bytes = Some(raw as u64);
    } else {
        clean(&mut details.raw);
    }
    (size(&details) <= DETAILS_BYTES).then_some(details)
}

/// What came with a message that we do not know, to look into later.
pub fn unknown(mut details: Json) -> Json {
    if size(&details) > RAW_BYTES {
        return Json::Null;
    }
    clean(&mut details);
    details
}

const REMOVED: &str = "[removed]";
/// Text under a name with one of these in it is taken for a secret.
const NAMES: &[&str] = &[
    "token",
    "secret",
    "password",
    "passwd",
    "apikey",
    "api_key",
    "api-key",
    "authorization",
    "credential",
    "cookie",
    "privatekey",
    "private_key",
    "email",
];
/// How well-known keys begin.
const STARTS: &[&str] = &[
    "sk-",
    "sk_",
    "ghp_",
    "gho_",
    "ghs_",
    "github_pat_",
    "glpat-",
    "xoxb-",
    "xoxp-",
    "AKIA",
    "AIza",
    "npm_",
    "hf_",
    "eyJ",
];
const KEY_LENGTH: usize = 16;

/// Takes out what looks like a key or a password. It cannot know them all.
fn clean(value: &mut Json) {
    match value {
        Json::Object(fields) => {
            for (name, value) in fields {
                let name = name.to_ascii_lowercase();
                if value.is_string() && NAMES.iter().any(|n| name.contains(n)) {
                    *value = REMOVED.into();
                } else {
                    clean(value);
                }
            }
        }
        Json::Array(all) => all.iter_mut().for_each(clean),
        Json::String(text) => *text = clean_text(text),
        _ => {}
    }
}

fn clean_text(text: &str) -> String {
    let in_key = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.');
    let mut out = String::with_capacity(text.len());
    let mut after_bearer = false;
    let mut rest = text;
    while !rest.is_empty() {
        let word = rest.find(|c| !in_key(c)).unwrap_or(rest.len());
        let (now, later) = rest.split_at(word);
        let known = STARTS.iter().any(|s| now.starts_with(s));
        out.push_str(if now.len() >= KEY_LENGTH && (known || after_bearer) {
            REMOVED
        } else {
            now
        });
        let between = later.find(in_key).unwrap_or(later.len());
        after_bearer = now.eq_ignore_ascii_case("bearer");
        out.push_str(&later[..between]);
        rest = &later[between..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn secrets_are_taken_out_and_the_rest_stays() {
        let mut value = json!({
            "command": "curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwx' https://example.com",
            "env": { "OPENAI_API_KEY": "short", "PATH": "/bin" },
            "list": ["x=sk-abcdefghijklmnop,y", "sk-short", "é ghp_0123456789abcdefghij"],
            "inputTokens": 5,
        });
        clean(&mut value);
        assert_eq!(
            value,
            json!({
                "command": "curl -H 'Authorization: Bearer [removed]' https://example.com",
                "env": { "OPENAI_API_KEY": REMOVED, "PATH": "/bin" },
                "list": ["x=[removed],y", "sk-short", "é [removed]"],
                "inputTokens": 5,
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

        let of = |command: usize, raw: usize| ApprovalDetails {
            command: Some("x".repeat(command)),
            raw: json!("y".repeat(raw)),
            ..ApprovalDetails::default()
        };
        let kept = details(of(10_000, RAW_BYTES)).unwrap();
        assert_eq!(kept.command.unwrap().len(), 10_000);
        assert_eq!(kept.raw, Json::Null);
        assert!(kept.raw_left_out_bytes.unwrap() > RAW_BYTES as u64);
        assert_eq!(details(of(DETAILS_BYTES, 0)), None);
        assert_eq!(label(&"é".repeat(LABEL + 1)), "é".repeat(LABEL) + "…");
    }
}
