//! Which of Codex's models a chat request gets, when the user named none (0047).
//! The models are the ones that Codex lists for this account. Only their family
//! names are relied on: "luna" for easier work, "sol" for everyday work, and the
//! one that Codex calls its default for hard work.

use openform_contracts::kinds::WorkSize;
use serde_json::Value as Json;

/// One model that Codex lists, with the efforts that it takes.
#[derive(Debug, Clone)]
pub(crate) struct Listed {
    pub name: String,
    /// What Codex calls it on a screen.
    pub title: String,
    default: bool,
    efforts: Vec<String>,
}

impl Listed {
    pub fn is_default(&self) -> bool {
        self.default
    }
}

/// The answer to `model/list`, newest first, as Codex gives it.
pub(crate) fn listed(result: &Json) -> Vec<Listed> {
    let all = result["data"].as_array().into_iter().flatten();
    all.filter(|one| one["hidden"] != true)
        .filter_map(|one| {
            let efforts = one["supportedReasoningEfforts"].as_array();
            Some(Listed {
                name: one["model"].as_str()?.into(),
                title: one["displayName"]
                    .as_str()
                    .or(one["model"].as_str())?
                    .into(),
                default: one["isDefault"] == true,
                efforts: efforts
                    .into_iter()
                    .flatten()
                    .filter_map(|e| e["reasoningEffort"].as_str().map(str::to_owned))
                    .collect(),
            })
        })
        .collect()
}

/// Words of a request that asks for something to be worked out or made.
const HARD: &[&str] = &[
    "design", "build", "make", "create", "plan", "fix", "debug", "review", "simulat", "wiring",
    "firmware", "circuit", "model",
];

/// Guessed from the words alone, so that no prompt is spent on asking. A wrong
/// guess costs speed or depth, never more than the user allowed.
pub(crate) fn size(request: &str) -> WorkSize {
    if request.contains(crate::setup::JUDGE) || request.contains(crate::setup::EXPLAIN) {
        return WorkSize::Quick;
    }
    let text = request.to_lowercase();
    let asks_for_work = text
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| HARD.iter().any(|hard| word.starts_with(hard)));
    let question = text.trim_end().ends_with('?');
    let short = text.chars().count() < 160;
    if short && !asks_for_work && (question || text.starts_with("rename ")) {
        WorkSize::Quick
    } else if asks_for_work || text.chars().count() > 600 {
        WorkSize::Hard
    } else {
        WorkSize::Normal
    }
}

/// The model and the effort for work of that size. None when nothing is listed
/// that fits, and then Codex goes on with what it has.
pub(crate) fn pick(models: &[Listed], size: WorkSize) -> Option<(String, Option<String>)> {
    let family = |name: &str| {
        models
            .iter()
            .find(|m| m.name.rsplit('-').next() == Some(name))
    };
    // Where its default may not be used, the everyday one stands in.
    let usual = models
        .iter()
        .find(|m| m.default)
        .or_else(|| family("sol"))
        .or_else(|| models.first());
    let (model, effort) = match size {
        WorkSize::Quick => (family("luna").or(usual), "low"),
        WorkSize::Normal => (family("sol").or(usual), "medium"),
        WorkSize::Hard => (usual, "medium"),
    };
    let model = model?;
    let effort = model
        .efforts
        .iter()
        .any(|e| e == effort)
        .then(|| effort.into());
    Some((model.name.clone(), effort))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn models() -> Vec<Listed> {
        let one = |model: &str, default: bool| json!({ "model": model, "isDefault": default, "supportedReasoningEfforts": [{ "reasoningEffort": "low" }, { "reasoningEffort": "medium" }] });
        listed(&json!({ "data": [
            one("gpt-6.3-astra", true),
            one("gpt-6.2-sol", false),
            one("gpt-6.1-sol", false),
            one("gpt-6-luna", false),
        ] }))
    }

    #[test]
    fn each_size_of_work_has_its_model() {
        let name = |size| pick(&models(), size).map(|(model, _)| model);
        assert_eq!(name(WorkSize::Quick).as_deref(), Some("gpt-6-luna"));
        assert_eq!(name(WorkSize::Normal).as_deref(), Some("gpt-6.2-sol"));
        assert_eq!(name(WorkSize::Hard).as_deref(), Some("gpt-6.3-astra"));
        assert_eq!(pick(&[], WorkSize::Hard), None);
    }

    #[test]
    fn the_words_say_how_big_it_is() {
        assert_eq!(size("What is a servo?"), WorkSize::Quick);
        assert_eq!(size("Make me a desk lamp that waves"), WorkSize::Hard);
        assert_eq!(size("Can you fix the wiring?"), WorkSize::Hard);
        assert_eq!(size("The base is too small."), WorkSize::Normal);
    }
}
