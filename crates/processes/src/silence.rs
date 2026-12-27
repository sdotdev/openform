//! Notices that a program has gone quiet.

use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

/// Calls back once each time nothing was heard for `limit`. It ends nothing by
/// itself: the user decides, because an agent may only be thinking.
pub struct Silence {
    shared: Arc<(Mutex<Heard>, Condvar)>,
}

struct Heard {
    last: Instant,
    /// Whether anyone expects to hear something, such as during a turn.
    expected: bool,
    told: bool,
    over: bool,
}

impl Silence {
    /// `tell` gets how long it has been quiet. It runs on a thread of its own.
    pub fn after(limit: Duration, mut tell: impl FnMut(Duration) + Send + 'static) -> Self {
        let heard = Heard {
            last: Instant::now(),
            expected: false,
            told: false,
            over: false,
        };
        let shared = Arc::new((Mutex::new(heard), Condvar::new()));
        let theirs = shared.clone();
        std::thread::spawn(move || {
            let (heard, changed) = &*theirs;
            let mut now = heard.lock().unwrap_or_else(PoisonError::into_inner);
            while !now.over {
                if !now.expected || now.told {
                    now = changed.wait(now).unwrap_or_else(PoisonError::into_inner);
                    continue;
                }
                let quiet = now.last.elapsed();
                if quiet >= limit {
                    now.told = true;
                    drop(now);
                    tell(quiet);
                    now = heard.lock().unwrap_or_else(PoisonError::into_inner);
                } else {
                    let rest = limit - quiet;
                    now = changed
                        .wait_timeout(now, rest)
                        .unwrap_or_else(PoisonError::into_inner)
                        .0;
                }
            }
        });
        Self { shared }
    }

    fn change(&self, change: impl FnOnce(&mut Heard)) {
        let (heard, changed) = &*self.shared;
        change(&mut heard.lock().unwrap_or_else(PoisonError::into_inner));
        changed.notify_all();
    }

    /// Something came. The time starts again.
    pub fn heard(&self) {
        self.change(|h| {
            h.last = Instant::now();
            h.told = false;
        });
    }

    /// Whether to expect anything. Not while an approval waits for the user.
    pub fn expect(&self, expected: bool) {
        self.change(|h| {
            h.last = Instant::now();
            h.told = false;
            h.expected = expected;
        });
    }
}

impl Drop for Silence {
    fn drop(&mut self) {
        self.change(|h| h.over = true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{RecvTimeoutError, channel};

    #[test]
    fn quiet_is_told_once_and_only_when_something_is_expected() {
        let (tell, told) = channel();
        let limit = Duration::from_millis(100);
        let silence = Silence::after(limit, move |quiet| tell.send(quiet).unwrap());
        let nothing = || {
            let next = told.recv_timeout(limit * 4);
            assert_eq!(next, Err(RecvTimeoutError::Timeout));
        };
        let long = Duration::from_secs(20);
        nothing();
        silence.expect(true);
        assert!(told.recv_timeout(long).unwrap() >= limit);
        nothing();
        silence.heard();
        assert!(told.recv_timeout(long).unwrap() >= limit);
        silence.expect(false);
        nothing();
        drop(silence);
        assert_eq!(told.recv_timeout(long), Err(RecvTimeoutError::Disconnected));
    }
}
