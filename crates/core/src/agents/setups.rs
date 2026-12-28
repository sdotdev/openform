//! Checks and sign-ins that the user began on a setup screen. Each has its own
//! thread, because it can wait for the user. What a check found is kept only until
//! openform closes: it is never more than what was true then.

use std::collections::HashMap;
use std::io;
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use openform_adapters::{Provider, setup};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::connection::{ConnectionCheck, ConnectionState, ConnectionWork};
use openform_contracts::event::Context;
use openform_gate::{Asking, Gate, NotAllowed, Refused, Wanted};
use openform_processes::{Launcher, Program};

use super::error;
use crate::hold;

/// How long a sign-in in the browser may take.
const SIGN_IN: Duration = Duration::from_secs(600);

#[derive(Clone)]
pub struct Checked {
    pub state: ConnectionState,
    pub says: Option<String>,
    /// Absent after a sign-in that did not work.
    pub check: Option<ConnectionCheck>,
}

impl From<setup::Found> for Checked {
    fn from(found: setup::Found) -> Self {
        Self {
            state: match found.state {
                setup::State::NotInstalled => ConnectionState::NotInstalled,
                setup::State::SignedOut => ConnectionState::SignedOut,
                setup::State::Ready => ConnectionState::Ready,
                setup::State::Limited => ConnectionState::Limited,
                setup::State::Broken => ConnectionState::Broken,
            },
            says: found.says,
            check: Some(ConnectionCheck {
                at: jiff::Timestamp::now(),
                version: found.version,
                tested: found.tested,
                account: found.account,
                reply: found.reply,
            }),
        }
    }
}

type HowToStop = Box<dyn Fn() + Send>;

pub struct Work {
    provider: Provider,
    doing: ConnectionWork,
    /// Those of openform's engines that it works with.
    engines: Vec<&'static str>,
    stop: Mutex<Stop>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

enum Stop {
    NotYet(Option<HowToStop>),
    Over,
}

impl Work {
    /// What ends it from now on. It is done at once when the end came first.
    pub fn stops_with(&self, how: impl Fn() + Send + 'static) {
        let mut stop = hold(&self.stop);
        match &mut *stop {
            Stop::Over => {
                drop(stop);
                how();
            }
            Stop::NotYet(old) => *old = Some(Box::new(how)),
        }
    }

    fn is_over(&self) -> bool {
        matches!(*hold(&self.stop), Stop::Over)
    }

    /// Returns when nothing of it goes on.
    fn end(&self) {
        let old = std::mem::replace(&mut *hold(&self.stop), Stop::Over);
        if let Stop::NotYet(Some(how)) = old {
            how();
        }
        if let Some(thread) = hold(&self.thread).take() {
            let _ = thread.join();
        }
    }
}

#[derive(Default)]
struct State {
    works: HashMap<&'static str, Arc<Work>>,
    checked: HashMap<&'static str, Checked>,
    closed: bool,
}

#[derive(Default)]
pub struct Setups(Mutex<State>);

impl Setups {
    /// `then` is called when `work` has ended and its result can be read, unless it
    /// was forgotten meanwhile.
    pub fn begin(
        self: &Arc<Self>,
        provider: Provider,
        doing: ConnectionWork,
        engines: Vec<&'static str>,
        work: impl FnOnce(&Work) -> Checked + Send + 'static,
        then: impl FnOnce() + Send + 'static,
    ) -> Result<(), CommandError> {
        let name = provider.name();
        let mut state = hold(&self.0);
        if state.closed || state.works.contains_key(name) {
            return Err(error(
                ErrorCode::Invalid,
                &format!("openform is still busy with {}.", provider.title()),
                "Answer the question that is open, or wait until it is done. Then try again.",
            ));
        }
        let new = Arc::new(Work {
            provider,
            doing,
            engines,
            stop: Mutex::new(Stop::NotYet(None)),
            thread: Mutex::default(),
        });
        let (all, mine) = (self.clone(), new.clone());
        let run = move || {
            let checked = work(&mine);
            let mut state = hold(&all.0);
            if state.works.get(name).is_some_and(|w| Arc::ptr_eq(w, &mine)) {
                state.works.remove(name);
                state.checked.insert(name, checked);
                drop(state);
                then();
            }
        };
        let thread = thread::Builder::new().name("setup".into()).spawn(run);
        let thread = thread.map_err(|why| {
            error(
                ErrorCode::Internal,
                &format!("openform could not begin this: {why}."),
                "Close other programs, then try again.",
            )
        })?;
        *hold(&new.thread) = Some(thread);
        // What was found before is no longer the last word.
        state.checked.remove(name);
        state.works.insert(name, new);
        Ok(())
    }

    /// Ends what goes on with it, and no longer says what was found.
    pub fn forget(&self, provider: Provider) {
        let mut state = hold(&self.0);
        state.checked.remove(provider.name());
        let work = state.works.remove(provider.name());
        drop(state);
        if let Some(work) = work {
            work.end();
        }
    }

    pub fn close(&self) {
        let mut state = hold(&self.0);
        state.closed = true;
        let works: Vec<_> = state.works.drain().map(|(_, work)| work).collect();
        drop(state);
        thread::scope(|scope| {
            for work in &works {
                scope.spawn(|| work.end());
            }
        });
    }

    /// Whose check or sign-in needs this engine now.
    pub fn need(&self, engine: &str) -> Option<Provider> {
        let state = hold(&self.0);
        let mut works = state.works.values();
        works
            .find(|work| work.engines.contains(&engine))
            .map(|work| work.provider)
    }

    pub fn now(&self, provider: Provider) -> (Option<ConnectionWork>, Option<Checked>) {
        let state = hold(&self.0);
        let name = provider.name();
        (
            state.works.get(name).map(|work| work.doing),
            state.checked.get(name).cloned(),
        )
    }
}

/// Starts the program's own sign-in and waits for it. Gives what went wrong, in
/// words for the user.
pub fn sign_in(
    provider: Provider,
    program: &Program,
    gate: &Arc<Gate>,
    launcher: &Launcher,
    work: &Work,
) -> Result<(), String> {
    let name = provider.title();
    let asking = Asking::default();
    let (asked, asks) = (asking.clone(), gate.clone());
    work.stops_with(move || asks.withdraw(&asked));
    let wanted = Wanted::run(&format!("Sign in to {name}"), program)
        .because("You chose to sign in. Your browser opens for it.")
        .while_wanted(&asking)
        .with_these_contents();
    let not = |why: &dyn std::fmt::Display| format!("The sign-in was not started: {why}.");
    let mut permit = gate
        .ask(&Context::default(), wanted)
        .map_err(|why| match why {
            Refused::ByTheUser => "The sign-in was not started, because you said no.".into(),
            why => not(&why),
        })?;
    let mut running = permit.start(launcher, program).map_err(|why| match why {
        NotAllowed::NotCovered(_) => {
            not(&"the program changed after you allowed it. Sign in again to be asked anew")
        }
        why => not(&why),
    })?;
    running.close_input();
    // What it says can hold a link that signs in, so nothing of it is kept.
    if let Some(mut out) = running.stdout.take() {
        thread::spawn(move || io::copy(&mut out, &mut io::sink()));
    }
    if let Some(mut out) = running.stderr.take() {
        thread::spawn(move || io::copy(&mut out, &mut io::sink()));
    }
    let running = Arc::new(running);
    let stops = Arc::downgrade(&running);
    work.stops_with(move || {
        if let Some(running) = stops.upgrade() {
            running.stop();
        }
    });
    let until = Instant::now() + SIGN_IN;
    let ended = loop {
        if let Some(ended) = running.ended() {
            break ended;
        }
        if work.is_over() || Instant::now() >= until {
            break running.stop();
        }
        thread::sleep(Duration::from_millis(50));
    };
    if ended.code == Some(0) {
        return Ok(());
    }
    Err(format!(
        "{name} did not finish the sign-in. {}",
        provider.facts().sign_in
    ))
}
