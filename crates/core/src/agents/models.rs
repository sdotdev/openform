//! The models that each program offers for the user's account, as it last listed
//! them, and those that the user switched off. A model that is off is never used:
//! not by "Auto", not by a crew, and not as a program's own default (0047).

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use openform_contracts::command::CommandError;
use openform_contracts::connection::ListedModel;
use openform_contracts::kinds::{ModelsListed, OfferedModel};
use serde::{Deserialize, Serialize};

use super::save;
use crate::hold;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Of {
    listed: Vec<OfferedModel>,
    off: Vec<String>,
    /// How the last check ended. Absent in a file from before this was kept: then a
    /// program that listed its models counts as one that worked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    worked: Option<bool>,
}

type All = BTreeMap<String, Of>;

#[derive(Clone)]
pub struct Models {
    file: PathBuf,
    /// Held while the file is read and written.
    writing: Arc<Mutex<()>>,
}

impl Models {
    pub fn new(file: PathBuf) -> Self {
        Self {
            file,
            writing: Arc::default(),
        }
    }

    /// A file that cannot be read would switch on what the user switched off, so
    /// it is never taken for empty.
    fn read(&self) -> Result<All, CommandError> {
        let read = match fs::read(&self.file) {
            Err(why) if why.kind() == std::io::ErrorKind::NotFound => return Ok(All::new()),
            read => read.map_err(|why| why.to_string()),
        };
        read.and_then(|text| serde_json::from_slice(&text).map_err(|why| why.to_string()))
            .map_err(|why| {
                super::error(
                    openform_contracts::command::ErrorCode::Damaged,
                    &format!("openform could not read which models you switched off: {why}."),
                    &format!("Remove {} and switch them off again.", self.file.display()),
                )
            })
    }

    /// Keeps what a program listed. True when that is news.
    pub fn note(&self, report: &ModelsListed) -> bool {
        let _writing = hold(&self.writing);
        let Ok(mut all) = self.read() else {
            return false;
        };
        let of = all.entry(report.provider.clone()).or_default();
        if of.listed == report.models {
            return false;
        }
        of.listed.clone_from(&report.models);
        // When it cannot be saved, the list is asked for again next time.
        save(&self.file, &all).is_ok()
    }

    /// Keeps whether the last check of a program found it working.
    pub fn keep_worked(&self, provider: &str, worked: bool) {
        let _writing = hold(&self.writing);
        if let Ok(mut all) = self.read() {
            all.entry(provider.into()).or_default().worked = Some(worked);
            // When it cannot be saved, the user presses Connect again.
            let _ = save(&self.file, &all);
        }
    }

    pub fn worked(&self, provider: &str) -> bool {
        let of = self.read().ok().and_then(|mut all| all.remove(provider));
        of.is_some_and(|of| of.worked.unwrap_or(!of.listed.is_empty()))
    }

    pub fn switch(&self, provider: &str, model: &str, on: bool) -> Result<(), CommandError> {
        let _writing = hold(&self.writing);
        let mut all = self.read()?;
        let of = all.entry(provider.into()).or_default();
        of.off.retain(|off| off != model);
        if !on {
            of.off.push(model.into());
        }
        save(&self.file, &all)
    }

    pub fn off(&self, provider: &str) -> Result<Vec<String>, CommandError> {
        let mut all = self.read()?;
        Ok(all.remove(provider).unwrap_or_default().off)
    }

    /// For the screen.
    pub fn of(&self, provider: &str) -> Vec<ListedModel> {
        let of = self.read().ok().and_then(|mut all| all.remove(provider));
        let of = of.unwrap_or_default();
        of.listed
            .into_iter()
            .map(|model| ListedModel {
                on: !of.off.contains(&model.id),
                id: model.id,
                name: model.name,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_switched_off_stays_off_when_the_program_lists_anew() {
        let folder = std::env::temp_dir().join(format!("openform-models-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let models = Models::new(folder.join("models.json"));
        let listed = |ids: &[&str]| ModelsListed {
            provider: "codex".into(),
            models: ids
                .iter()
                .map(|&id| OfferedModel {
                    id: id.into(),
                    name: id.into(),
                })
                .collect(),
        };
        // Never checked, never listed: not connected.
        assert!(!models.worked("codex"));
        assert!(models.note(&listed(&["a", "b"])));
        assert!(models.worked("codex"));
        models.keep_worked("codex", false);
        assert!(!models.worked("codex"));
        models.switch("codex", "a", false).unwrap();
        assert!(!models.note(&listed(&["a", "b"])));
        assert!(models.note(&listed(&["a", "b", "c"])));
        assert_eq!(models.off("codex").unwrap(), ["a"]);
        let on: Vec<_> = models.of("codex").iter().map(|m| m.on).collect();
        assert_eq!(on, [false, true, true]);
        models.switch("codex", "a", true).unwrap();
        assert!(models.off("codex").unwrap().is_empty());
        fs::remove_dir_all(folder).unwrap();
    }
}
