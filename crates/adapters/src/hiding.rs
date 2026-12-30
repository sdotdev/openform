//! Keeps the user's key out of what is recorded. The program that has the key can be
//! made to print it, by a command that the user allowed or by its own words. Whatever
//! it says goes through here on its way to the history and the screen.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, PoisonError};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::SessionId;
use openform_contracts::kinds::Body;
use openform_contracts::stream::PreviewOf;
use openform_gate::{Secret, hide};
use serde_json::Value as Json;

use crate::Record;
use crate::turn::error;

/// This many letters of a key in a row are hidden also when the rest is not there,
/// because long titles are cut. Fewer say nothing: every key of a maker can begin with
/// the same dozen.
const PART: usize = 16;
const HIDDEN: &str = "[hidden]";

/// Takes every key, and every longer part of one, out of a text.
pub fn clean(text: &str, secrets: &[Secret]) -> String {
    let mut text = hide(text, secrets);
    for secret in secrets {
        let key = secret.reveal().as_bytes();
        // Only plain letters, so that no other letter is cut in half.
        if key.len() <= PART || !key.is_ascii() || text.len() < PART {
            continue;
        }
        let parts: HashSet<&[u8]> = key.windows(PART).collect();
        let mut out = String::new();
        let mut kept = 0;
        let mut at = 0;
        while let Some(here) = text.as_bytes().get(at..at + PART) {
            if !parts.contains(here) {
                at += 1;
                continue;
            }
            let mut end = at + PART;
            while end < text.len() && parts.contains(&text.as_bytes()[end + 1 - PART..=end]) {
                end += 1;
            }
            out.push_str(&text[kept..at]);
            out.push_str(HIDDEN);
            (kept, at) = (end, end);
        }
        if kept > 0 {
            out.push_str(&text[kept..]);
            text = out;
        }
    }
    text
}

fn clean_all(value: &mut Json, secrets: &[Secret]) {
    match value {
        Json::String(text) => *text = clean(text, secrets),
        Json::Array(all) => all.iter_mut().for_each(|value| clean_all(value, secrets)),
        Json::Object(all) => {
            *all = std::mem::take(all)
                .into_iter()
                .map(|(name, mut value)| {
                    clean_all(&mut value, secrets);
                    (clean(&name, secrets), value)
                })
                .collect();
        }
        _ => {}
    }
}

/// A piece of text that may be the beginning of a key. It waits for the next one.
struct Held {
    source: Source,
    context: Context,
    of: PreviewOf,
    block: String,
    text: String,
}

/// Whether nothing more comes to this text after the event.
fn ends(event: &Body, held: &Held) -> bool {
    match event {
        Body::TurnEnded(_) | Body::ConnectionClosed(_) => true,
        Body::ToolEnded(tool) => held.of == PreviewOf::ToolOutput && held.block == tool.call,
        // What an agent says after it is another text. See [`crate::Turn`].
        Body::ToolStarted(_) => held.of != PreviewOf::ToolOutput,
        _ => false,
    }
}

/// Records what the other one does, without these secrets.
pub struct Hiding {
    to: Arc<dyn Record>,
    secrets: Vec<Secret>,
    /// One for each text that goes on, because a program can say two in turns.
    held: Mutex<Vec<Held>>,
}

impl Hiding {
    pub fn before(to: Arc<dyn Record>, secrets: Vec<Secret>) -> Arc<dyn Record> {
        if secrets.is_empty() {
            return to;
        }
        Arc::new(Self {
            to,
            secrets,
            held: Mutex::default(),
        })
    }

    fn pass_on(&self, held: &Held, text: &str) -> Result<(), CommandError> {
        if text.is_empty() {
            return Ok(());
        }
        let text = clean(text, &self.secrets);
        let Held {
            source,
            context,
            of,
            block,
            ..
        } = held;
        self.to.text(*source, context, *of, block, &text)
    }

    /// How much of the end of a text can be the beginning of a key.
    fn begun(&self, text: &str) -> usize {
        let begins = |key: &str| {
            let most = key.len().saturating_sub(1).min(text.len());
            let is = |&length: &usize| text.as_bytes().ends_with(&key.as_bytes()[..length]);
            (1..=most).rev().find(is).unwrap_or(0)
        };
        let all = self.secrets.iter().map(|secret| begins(secret.reveal()));
        all.max().unwrap_or(0)
    }
}

impl Record for Hiding {
    fn said(&self, sessions: &[SessionId]) -> Option<String> {
        self.to
            .said(sessions)
            .map(|said| clean(&said, &self.secrets))
    }

    fn add(&self, events: Vec<Draft>) -> Result<(), CommandError> {
        let mut held = self.held.lock().unwrap_or_else(PoisonError::into_inner);
        for event in &events {
            for held in held.extract_if(.., |held| ends(&event.body, held)) {
                self.pass_on(&held, &held.text)?;
            }
        }
        let cleaned = |mut event: Draft| {
            let mut body = serde_json::to_value(&event.body).ok()?;
            clean_all(&mut body, &self.secrets);
            event.body = serde_json::from_value(body).ok()?;
            Some(event)
        };
        let events: Option<Vec<_>> = events.into_iter().map(cleaned).collect();
        // Rather nothing than the key.
        let events = events.ok_or_else(|| {
            error(
                ErrorCode::Internal,
                "openform could not take your key out of what the agent did.",
                "Open the session again to go on.",
            )
        })?;
        self.to.add(events)
    }

    fn text(
        &self,
        source: Source,
        context: &Context,
        of: PreviewOf,
        block: &str,
        text: &str,
    ) -> Result<(), CommandError> {
        let mut held = self.held.lock().unwrap_or_else(PoisonError::into_inner);
        let mut now = Held {
            source,
            context: context.clone(),
            of,
            block: block.to_owned(),
            text: String::new(),
        };
        if of != PreviewOf::ToolOutput {
            // What an agent says goes from one text to the next.
            let over = |held: &mut Held| held.of != PreviewOf::ToolOutput && held.block != block;
            for held in held.extract_if(.., over) {
                self.pass_on(&held, &held.text)?;
            }
        }
        let same = |held: &Held| (held.of, &held.block) == (now.of, &now.block);
        if let Some(at) = held.iter().position(same) {
            now.text = held.remove(at).text;
        }
        now.text.push_str(text);
        let waits = now.text.split_off(now.text.len() - self.begun(&now.text));
        self.pass_on(&now, &now.text)?;
        if !waits.is_empty() {
            now.text = waits;
            held.push(now);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use openform_contracts::kinds::{
        Problem, ProblemKind, ProblemReported, ToolEnded, ToolKind, ToolOutcome, ToolStarted,
        TurnEnded, TurnOutcome,
    };

    const KEY: &str = "made-up-0123456789-abcdefghijklmnopqrstuvwxyz";

    #[derive(Default)]
    struct Told {
        texts: Mutex<Vec<(String, String)>>,
        events: Mutex<Vec<String>>,
    }

    impl Record for Told {
        fn add(&self, events: Vec<Draft>) -> Result<(), CommandError> {
            let all = events.iter().map(|e| format!("{:?}", e.body));
            self.events.lock().unwrap().extend(all);
            Ok(())
        }
        fn text(
            &self,
            _: Source,
            _: &Context,
            _: PreviewOf,
            block: &str,
            text: &str,
        ) -> Result<(), CommandError> {
            let mut texts = self.texts.lock().unwrap();
            match texts.last_mut() {
                Some((of, all)) if of == block => all.push_str(text),
                _ => texts.push((block.into(), text.into())),
            }
            Ok(())
        }
    }

    fn hiding() -> (Arc<Told>, Arc<dyn Record>) {
        let told = Arc::new(Told::default());
        let secrets = vec![Secret::new(KEY.into())];
        (told.clone(), Hiding::before(told, secrets))
    }

    fn say(to: &Arc<dyn Record>, block: &str, text: &str) {
        say_as(to, PreviewOf::ToolOutput, block, text);
    }

    fn say_as(to: &Arc<dyn Record>, of: PreviewOf, block: &str, text: &str) {
        to.text(Source::Test, &Context::default(), of, block, text)
            .unwrap();
    }

    fn add(to: &Arc<dyn Record>, body: Body) {
        let now = jiff::Timestamp::UNIX_EPOCH;
        let event = Draft::new(Source::Test, now, Context::default(), body);
        to.add(vec![event]).unwrap();
    }

    fn problem(to: &Arc<dyn Record>, message: &str) {
        let (kind, message) = (ProblemKind::Other, message.into());
        let problem = Problem { kind, message };
        let retrying = false;
        add(
            to,
            Body::ProblemReported(ProblemReported { problem, retrying }),
        );
    }

    fn turn_ends(to: &Arc<dyn Record>) {
        let ended = TurnEnded {
            outcome: TurnOutcome::Completed,
            problem: None,
            interrupted: false,
        };
        add(to, Body::TurnEnded(ended));
    }

    #[test]
    fn a_key_is_hidden_wherever_the_pieces_of_a_text_are_cut() {
        let text = format!("key={KEY}\nand {KEY}{KEY}, made-up it is: made");
        let clean = "key=[hidden]\nand [hidden][hidden], made-up it is: made";
        for size in 1..=text.len() {
            let (told, to) = hiding();
            for piece in text.as_bytes().chunks(size) {
                say(&to, "a", std::str::from_utf8(piece).unwrap());
            }
            // What waited comes before whatever is next.
            turn_ends(&to);
            let texts = told.texts.lock().unwrap();
            assert_eq!(*texts, [("a".into(), clean.into())], "{size}");
        }
    }

    #[test]
    fn a_part_of_a_key_is_hidden_too() {
        let secrets = [Secret::new(KEY.into())];
        for (text, expected) in [
            (KEY[..30].to_owned(), "[hidden]".to_owned()),
            (format!("é{}…é", &KEY[..30]), "é[hidden]…é".into()),
            (format!("…{} x", &KEY[20..]), "…[hidden] x".into()),
            (format!("x{}", &KEY[..15]), format!("x{}", &KEY[..15])),
            ("nothing of it".into(), "nothing of it".into()),
            (String::new(), String::new()),
        ] {
            assert_eq!(clean(&text, &secrets), expected);
        }
    }

    #[test]
    fn events_do_not_hold_the_key() {
        let (told, to) = hiding();
        say(&to, "a", "made-up");
        say(&to, "b", "b");
        problem(&to, &format!("It said {KEY}."));
        turn_ends(&to);
        let events = told.events.lock().unwrap();
        assert!(events[0].contains("It said [hidden]."), "{events:?}");
        let texts = told.texts.lock().unwrap();
        assert_eq!(
            *texts,
            [("b".into(), "b".into()), ("a".into(), "made-up".into())]
        );
    }

    #[test]
    fn two_texts_in_turns_do_not_give_the_key_away() {
        let (told, to) = hiding();
        for piece in KEY.as_bytes().chunks(12) {
            for block in ["a", "b"] {
                say(&to, block, std::str::from_utf8(piece).unwrap());
            }
        }
        turn_ends(&to);
        let texts = told.texts.lock().unwrap();
        let hidden = |block: &str| (block.to_owned(), HIDDEN.to_owned());
        assert_eq!(*texts, [hidden("a"), hidden("b")]);
    }

    #[test]
    fn an_event_in_the_middle_of_a_text_does_not_give_the_key_away() {
        let (told, to) = hiding();
        for piece in KEY.as_bytes().chunks(12) {
            say(&to, "a", std::str::from_utf8(piece).unwrap());
            problem(&to, "next");
            to.add(vec![]).unwrap();
        }
        turn_ends(&to);
        assert_eq!(*told.texts.lock().unwrap(), [("a".into(), HIDDEN.into())]);
    }

    /// Otherwise the last letters of a text would be missing on the screen.
    #[test]
    fn a_text_is_whole_when_it_is_over() {
        let (told, to) = hiding();
        let whole = |text: &str| {
            let texts = told.texts.lock().unwrap();
            assert_eq!(texts.last().unwrap().1, text, "{texts:?}");
        };
        say_as(&to, PreviewOf::Thinking, "1", "Them");
        say_as(&to, PreviewOf::Reply, "2", "I look at item");
        assert!(
            told.texts
                .lock()
                .unwrap()
                .contains(&("1".into(), "Them".into()))
        );
        let started = ToolStarted {
            call: "a".into(),
            tool: ToolKind::Command,
            label: "x".into(),
            part_id: None,
            agent: None,
        };
        add(&to, Body::ToolStarted(started));
        whole("I look at item");
        say(&to, "a", "one item");
        whole("one ite");
        let ended = |call: &str| {
            Body::ToolEnded(ToolEnded {
                call: call.into(),
                outcome: ToolOutcome::Completed,
                summary: None,
                files: None,
                interrupted: false,
                show: None,
            })
        };
        add(&to, ended("b"));
        whole("one ite");
        add(&to, ended("a"));
        whole("one item");
    }
}
