//! What each program last reported of its plan, since openform started. It is not
//! kept on disk: a number from before may no longer be true.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use openform_contracts::kinds::UsageReported;

use crate::hold;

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
            match now.windows.iter_mut().find(|w| w.name == window.name) {
                Some(old) => *old = window.clone(),
                None => now.windows.push(window.clone()),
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
