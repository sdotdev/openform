//! When commands were claimed, as a few stretches of time.
//!
//! After a repair, a command that is not in the history may have been lost from
//! it. Its id says when it was made, so one made while others were being claimed
//! is not run again. The computer's clock cannot settle that: it can be wrong
//! during the repair, or have been wrong before it. Only times from ids are ever
//! compared here, and a clock that was once a year ahead leaves a stretch of its
//! own and does not stop everything until then.

use openform_contracts::id::CommandId;

/// Claims closer than this count as one stretch.
const GAP_MS: u64 = 10 * 60 * 1000;
pub const MOST: usize = 8;

/// In milliseconds, both ends included, in order and apart.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Ranges(Vec<(u64, u64)>);

/// When an id was made. It starts with that, unless it came from somewhere that
/// makes other ids. All of those count as one moment, long ago.
pub fn made_at(id: &str) -> u64 {
    let digits = id.replace('-', "");
    let is_dated = digits.len() == 32 && digits.as_bytes()[12] == b'7';
    let time = digits.get(..12).filter(|_| is_dated);
    time.and_then(|t| u64::from_str_radix(t, 16).ok())
        .unwrap_or(0)
}

impl Ranges {
    pub fn cover(&self, id: &CommandId) -> bool {
        let made = made_at(id.as_str());
        self.0.iter().any(|(from, to)| (from..=to).contains(&&made))
    }

    /// Gives true when that changed anything.
    pub fn add(&mut self, from: u64, to: u64) -> bool {
        let before = self.0.clone();
        self.0.push((from, to.max(from)));
        self.0.sort_unstable();
        let mut at = 1;
        while at < self.0.len() {
            if self.gap(at) <= GAP_MS {
                self.join(at);
            } else {
                at += 1;
            }
        }
        // Those that are closest together become one, so that a clock that was
        // far ahead stays apart.
        while self.0.len() > MOST {
            let closest = (1..self.0.len()).min_by_key(|at| self.gap(*at));
            self.join(closest.unwrap_or(1));
        }
        self.0 != before
    }

    fn gap(&self, at: usize) -> u64 {
        self.0[at].0.saturating_sub(self.0[at - 1].1)
    }

    fn join(&mut self, at: usize) {
        let (_, to) = self.0.remove(at);
        let before = &mut self.0[at - 1];
        before.1 = before.1.max(to);
    }

    pub fn all(&self) -> &[(u64, u64)] {
        &self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u64 = 86_400_000;
    const NOW: u64 = 1_800_000_000_000;

    fn id_from(ms: u64) -> CommandId {
        let time = format!("{ms:012x}");
        format!("{}-{}-7000-8000-000000000000", &time[..8], &time[8..])
            .parse()
            .unwrap()
    }

    #[test]
    fn a_clock_that_was_far_ahead_does_not_stop_what_comes_after() {
        let mut ranges = Ranges::default();
        // Many days of work, a few days with the clock a year ahead, and more work.
        for day in 0..30 {
            let ahead = if (10..14).contains(&day) {
                365 * DAY
            } else {
                0
            };
            for minutes in [0, 5, 200] {
                ranges.add(NOW + day * DAY + ahead + minutes * 60_000, 0);
            }
        }
        assert!(ranges.all().len() <= MOST);
        for day in (0..30).filter(|day| !(10..14).contains(day)) {
            assert!(ranges.cover(&id_from(NOW + day * DAY)), "day {day}");
        }
        for new in [31, 40, 300] {
            assert!(!ranges.cover(&id_from(NOW + new * DAY)), "day {new}");
        }
        assert!(ranges.cover(&id_from(NOW + 375 * DAY)));
        assert!(!ranges.add(NOW + DAY, 0), "nothing new");
    }

    #[test]
    fn ids_without_a_time_are_one_moment() {
        let undated = "7b0ff7a5-2f3c-4c11-9d6e-5b1f0f1f7a10";
        assert_eq!((made_at(undated), made_at("é"), made_at("")), (0, 0, 0));
        assert_eq!(made_at(id_from(NOW).as_str()), NOW);
        let mut ranges = Ranges::default();
        ranges.add(NOW, 0);
        assert!(!ranges.cover(&undated.parse().unwrap()));
        ranges.add(0, 0);
        assert!(ranges.cover(&undated.parse().unwrap()));
    }
}
