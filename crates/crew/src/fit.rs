//! Makes an event short enough for the history, which refuses a longer one. That
//! must be known before it is written down, because one that can never be sent
//! would hold up everything behind it.

use openform_contracts::kinds::Body;
use openform_contracts::stream::EVENT_LIMIT_BYTES;
use serde_json::Value;

use crate::error::CrewError;

/// Leaves room for who, when and where.
const ROOM: usize = EVENT_LIMIT_BYTES - 8 * 1024;
/// Names and ids are shorter, and stay whole.
const SHORT: usize = 1024;

/// Cuts the longest texts first, and then lists. Says whether something is missing
/// from a list. A text that was cut shows it by itself.
pub fn fit(body: Body) -> Result<(Body, bool), CrewError> {
    let damaged = |e: serde_json::Error| CrewError::Damaged(format!("an event ({e})"));
    let long = |value: &Value| value.to_string().len() > ROOM;
    let mut value = serde_json::to_value(&body).map_err(damaged)?;
    if !long(&value) {
        return Ok((body, false));
    }
    let mut shorter = false;
    while long(&value) {
        if let Some(text) = longest(&mut value, &|v| v.as_str().map_or(0, str::len))
            && let Value::String(text) = text
            && text.len() > SHORT
        {
            let half = text.floor_char_boundary(text.len() / 2);
            text.truncate(half);
            text.push('\u{2026}');
        } else if let Some(Value::Array(list)) =
            longest(&mut value, &|v| v.as_array().map_or(0, Vec::len))
        {
            list.truncate(list.len() / 2);
            shorter = true;
        } else {
            return Err(CrewError::Damaged("an event that is too long".into()));
        }
    }
    Ok((serde_json::from_value(value).map_err(damaged)?, shorter))
}

/// The value anywhere in here that measures the most, and more than nothing.
fn longest<'a>(value: &'a mut Value, measure: &dyn Fn(&Value) -> usize) -> Option<&'a mut Value> {
    fn most(value: &Value, measure: &dyn Fn(&Value) -> usize) -> usize {
        let inside = match value {
            Value::Array(all) => all.iter().map(|v| most(v, measure)).max(),
            Value::Object(all) => all.values().map(|v| most(v, measure)).max(),
            _ => None,
        };
        measure(value).max(inside.unwrap_or(0))
    }
    let wanted = most(value, measure);
    if wanted == 0 {
        return None;
    }
    let mut at = value;
    loop {
        if measure(at) == wanted {
            return Some(at);
        }
        at = match at {
            Value::Array(all) => all.iter_mut().find(|v| most(v, measure) == wanted)?,
            Value::Object(all) => all.values_mut().find(|v| most(v, measure) == wanted)?,
            _ => return None,
        };
    }
}

#[cfg(test)]
mod tests {
    use openform_contracts::kinds::{FileChange, MergeFinished, MessagePublic};

    use super::*;

    #[test]
    fn long_texts_and_lists_are_cut_until_they_fit() {
        let said = |text: String| Body::MessagePublic(MessagePublic { text, to: None });
        let short = said("Hello".into());
        assert_eq!(fit(short.clone()).unwrap(), (short, false));

        let (cut, shorter) = fit(said("\u{e9}".repeat(400_000))).unwrap();
        let Body::MessagePublic(message) = cut else {
            panic!()
        };
        assert!(message.text.ends_with("\u{e9}\u{2026}") && !shorter);
        assert!(message.text.len() > ROOM / 4);

        let file = |n: usize| FileChange {
            path: format!("many/{n}.txt"),
            diff: Some("+a line\n".repeat(20)),
            left_out_bytes: None,
        };
        let merged = Body::MergeFinished(MergeFinished {
            files: (0..20_000).map(file).collect(),
            changes: vec![],
        });
        let (cut, shorter) = fit(merged).unwrap();
        assert!(cut.kind() == "merge.finished" && shorter);
        assert!(serde_json::to_string(&cut).unwrap().len() <= ROOM);
        let Body::MergeFinished(merged) = cut else {
            panic!()
        };
        assert!(merged.files.len() > 500);
        assert_eq!(merged.files[0], file(0));
    }
}
