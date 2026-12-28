//! How much of a plan is used, read from what Codex and Claude Code send on their
//! own. Nothing is asked for, and nothing is guessed: what is not there stays
//! unknown.

use openform_contracts::kinds::{PlanWindow, UsageReported};
use serde_json::Value as Json;

use crate::limits;

const WEEK: u64 = 7 * 24 * 60;
const MONTH: u64 = 30 * 24 * 60;

fn percent(of_hundred: f64) -> Option<u8> {
    // Down, never to the nearest: 100 means used up, and 99.6 is not. The cast is
    // in range after the clamp.
    (of_hundred.is_finite() && of_hundred >= 0.0).then(|| of_hundred.min(100.0).floor() as u8)
}

fn window(name: &str, used: Option<f64>, resets: &Json) -> PlanWindow {
    PlanWindow {
        name: name.into(),
        used_percent: used.and_then(percent),
        resets: resets
            .as_i64()
            .filter(|&at| at > 0)
            .and_then(|at| jiff::Timestamp::from_second(at).ok()),
    }
}

fn report(provider: &str, plan: Option<&str>, windows: Vec<PlanWindow>) -> Option<UsageReported> {
    (!windows.is_empty()).then(|| UsageReported {
        provider: provider.into(),
        plan: plan.map(limits::name),
        windows,
    })
}

/// The `rateLimits` of Codex's `account/rateLimits/updated`.
pub(crate) fn codex(provider: &str, limits: &Json) -> Option<UsageReported> {
    // Other limits are of single models, not of the plan.
    if limits["limitId"].as_str().is_some_and(|id| id != "codex") {
        return None;
    }
    let windows = ["primary", "secondary"].iter().filter_map(|at| {
        let one = &limits[*at];
        let used = one["usedPercent"].as_f64()?;
        let name = match one["windowDurationMins"].as_u64()? {
            minutes if minutes >= MONTH => "month",
            minutes if minutes >= WEEK => "week",
            _ => "5 hours",
        };
        Some(window(name, Some(used), &one["resetsAt"]))
    });
    let windows = windows.collect();
    report(provider, limits["planType"].as_str(), windows)
}

/// The `_meta["_claude/rateLimit"]` of Claude's adapter. It counts from 0 to 1.
pub(crate) fn claude(provider: &str, info: &Json) -> Option<UsageReported> {
    let named = [("five_hour", "5 hours"), ("seven_day", "week")];
    let windows = named.iter().filter_map(|&(theirs, ours)| {
        // Every window that was measured, else the one that the report is about.
        let measured = &info["unifiedWindows"][theirs];
        let one = if measured.is_object() {
            measured
        } else if info["rateLimitType"] == theirs {
            info
        } else {
            return None;
        };
        let rejected = one["status"] == "rejected";
        let used = one["utilization"].as_f64().map(|used| used * 100.0);
        Some(window(
            ours,
            used.or(rejected.then_some(100.0)),
            &one["resetsAt"],
        ))
    });
    report(provider, None, windows.collect())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn read(report: Option<UsageReported>) -> Vec<(String, Option<u8>)> {
        let windows = report.map(|r| r.windows).unwrap_or_default();
        windows
            .into_iter()
            .map(|w| (w.name, w.used_percent))
            .collect()
    }

    #[test]
    fn codex_names_its_windows_by_their_length() {
        let sent = json!({
            "limitId": "codex",
            "planType": "plus",
            "primary": { "usedPercent": 42, "windowDurationMins": 300, "resetsAt": 1_797_588_000 },
            "secondary": { "usedPercent": 7, "windowDurationMins": 10080 },
        });
        let found = codex("codex", &sent);
        assert_eq!(found.as_ref().and_then(|r| r.plan.as_deref()), Some("plus"));
        assert_eq!(
            read(found),
            [("5 hours".into(), Some(42)), ("week".into(), Some(7))]
        );
    }

    #[test]
    fn a_limit_of_one_model_is_not_the_plans() {
        let sent = json!({ "limitId": "codex_other", "primary": { "usedPercent": 90, "windowDurationMins": 300 } });
        assert_eq!(codex("codex", &sent), None);
    }

    #[test]
    fn claude_counts_from_zero_to_one() {
        let sent = json!({
            "rateLimitType": "five_hour",
            "status": "allowed",
            "unifiedWindows": { "seven_day": { "utilization": 0.17, "resetsAt": 1_797_588_000 } },
            "utilization": 0.5,
        });
        assert_eq!(
            read(claude("claude", &sent)),
            [("5 hours".into(), Some(50)), ("week".into(), Some(17))]
        );
    }

    #[test]
    fn a_plan_that_is_nearly_used_up_is_not_said_to_be_used_up() {
        let sent = json!({ "rateLimitType": "five_hour", "utilization": 0.996 });
        assert_eq!(
            read(claude("claude", &sent)),
            [("5 hours".into(), Some(99))]
        );
    }

    #[test]
    fn what_is_not_said_stays_unknown() {
        let sent = json!({ "rateLimitType": "five_hour", "status": "allowed" });
        assert_eq!(read(claude("claude", &sent)), [("5 hours".into(), None)]);
        assert_eq!(claude("claude", &json!({})), None);
        assert_eq!(codex("codex", &json!({})), None);
    }
}
