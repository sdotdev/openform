//! What each program last reported of its plan, since openform started. It is not
//! kept on disk: a number from before may no longer be true.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use openform_contracts::kinds::UsageReported;

use crate::hold;

const FULL_WITHOUT_END: jiff::SignedDuration = jiff::SignedDuration::from_hours(1);

#[derive(Clone, Default)]
pub struct Usages(Arc<Mutex<HashMap<String, UsageReported>>>);

impl Usages {
    /// A report names only the windows that it has news of. True when something changed.
    pub fn note(&self, report: &UsageReported) -> bool {
        let mut all = hold(&self.0);
        let mut now = all
            .get(&report.provider)
            .cloned()
            .unwrap_or_else(|| UsageReported {
                provider: report.provider.clone(),
                plan: None,
                windows: Vec::new(),
            });
        now.plan = report.plan.clone().or(now.plan);
        for window in &report.windows {
            let mut window = window.clone();
            // Full, with no named end, would hold the plan back until openform starts
            // again. It counts as long as such a limit does (0016).
            if window.used_percent == Some(100) && window.resets.is_none() {
                window.resets = Some(jiff::Timestamp::now() + FULL_WITHOUT_END);
            }
            match now.windows.iter_mut().find(|w| w.name == window.name) {
                Some(old) => *old = window,
                None => now.windows.push(window),
            }
        }
        if all.get(&report.provider) == Some(&now) {
            return false;
        }
        all.insert(report.provider.clone(), now);
        true
    }

    pub fn of(&self, provider: &str) -> Option<UsageReported> {
        hold(&self.0).get(provider).cloned()
    }

    /// Another account may be in use from now on.
    pub fn forget(&self, provider: &str) {
        hold(&self.0).remove(provider);
    }
}

#[cfg(test)]
mod tests {
    use openform_contracts::kinds::PlanWindow;

    use super::*;

    #[test]
    fn a_full_window_with_no_named_end_gets_one() {
        let usages = Usages::default();
        usages.note(&UsageReported {
            provider: "claude".into(),
            plan: None,
            windows: vec![PlanWindow {
                name: "week".into(),
                used_percent: Some(100),
                resets: None,
            }],
        });
        let ends = usages.of("claude").and_then(|u| u.windows[0].resets);
        assert!(ends.is_some_and(|at| at > jiff::Timestamp::now()));
    }
}
