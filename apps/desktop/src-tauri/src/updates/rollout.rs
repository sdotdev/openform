//! Whether a staged release has reached this installation yet.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;

use jiff::Timestamp;
use serde_json::Value;

pub fn reached(data: &Path, version: &str, manifest: &Value) -> bool {
    bucket(&id(data), version) < percent(manifest, Timestamp::now())
}

/// The share of installations the release is offered to at `now`: that of the
/// latest stage that has begun. Stages that cannot be read offer it to nobody.
fn percent(manifest: &Value, now: Timestamp) -> u64 {
    let Some(stages) = manifest.get("rollout") else {
        return 100;
    };
    stages
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|stage| {
            let at: Timestamp = stage.get("at")?.as_str()?.parse().ok()?;
            (at <= now).then_some((at, stage.get("percent")?.as_u64()?))
        })
        .max_by_key(|(at, _)| *at)
        .map_or(0, |(_, percent)| percent)
}

/// 0 to 99. Drawn anew for each version, so the same people are not always first.
fn bucket(id: &str, version: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    (id, version).hash(&mut hasher);
    hasher.finish() % 100
}

/// A random number kept with the app's data. It is never sent anywhere.
fn id(data: &Path) -> String {
    let file = data.join("rollout-id");
    if let Ok(kept) = std::fs::read_to_string(&file) {
        return kept;
    }
    let drawn = getrandom::u64().unwrap_or_default().to_string();
    // If it cannot be kept, the next look draws again, which only moves the turn.
    let _ = std::fs::write(file, &drawn);
    drawn
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_release_reaches_more_as_its_stages_begin() {
        let at = |time: &str| time.parse::<Timestamp>().unwrap();
        let manifest = json!({ "rollout": [
            { "at": "2027-01-03T09:00:00Z", "percent": 100 },
            { "at": "2027-01-01T09:00:00Z", "percent": 10 },
        ]});
        assert_eq!(percent(&manifest, at("2027-01-01T08:00:00Z")), 0);
        assert_eq!(percent(&manifest, at("2027-01-02T00:00:00Z")), 10);
        assert_eq!(percent(&manifest, at("2027-01-03T09:00:00Z")), 100);
        assert_eq!(percent(&json!({}), Timestamp::now()), 100);
        assert_eq!(percent(&json!({ "rollout": "soon" }), Timestamp::now()), 0);
        let in_tenth = (0..1000)
            .filter(|i| bucket(&i.to_string(), "1.0.0") < 10)
            .count();
        assert!((60..140).contains(&in_tenth), "{in_tenth}");
    }
}
