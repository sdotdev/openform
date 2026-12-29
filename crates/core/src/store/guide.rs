//! The build guide as the screen gets it, and what the user keeps of each step.
//! That is kept outside the project, where no agent works, so that no agent can
//! tick a step.

use std::path::{Path, PathBuf};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use openform_contracts::guide::{Guide, GuideStep};
use serde::{Deserialize, Serialize};

use super::ProjectStore;
use crate::error::ProjectError;
use crate::files::{self, fingerprint};
use crate::guide;

const MOST_NOTE: usize = 2000;
/// In base64, so about 300 KB of picture.
const MOST_PHOTO: usize = 400_000;

#[derive(Debug, Default, Serialize, Deserialize)]
struct Mark {
    /// The step as it was when it was ticked. Absent while it is not ticked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    done: Option<String>,
    #[serde(default)]
    note: String,
    /// The fingerprint of the photo, which is in a file of its own beside this one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    photo: Option<String>,
}

/// The picture without its application segments for EXIF, XMP and Photoshop,
/// which may say where and with what it was taken. Safari's canvas adds one to
/// its own JPEGs, so they are dropped here rather than refused.
fn cleaned(photo: &str) -> Result<String, &'static str> {
    const DAMAGED: &str = "the photo is damaged";
    if photo.len() > MOST_PHOTO {
        return Err("the photo is too large");
    }
    let bytes = STANDARD.decode(photo).map_err(|_| DAMAGED)?;
    if !bytes.starts_with(&[0xff, 0xd8]) {
        return Err("the photo is not a JPEG file");
    }
    let mut kept = bytes[..2].to_vec();
    let mut at = 2;
    while let Some(&[0xff, marker, high, low]) = bytes.get(at..at + 4) {
        // The picture itself begins.
        if marker == 0xda {
            kept.extend_from_slice(&bytes[at..]);
            return Ok(STANDARD.encode(kept));
        }
        let length = usize::from(u16::from_be_bytes([high, low]));
        let segment = bytes.get(at..at + 2 + length).filter(|_| length >= 2);
        let segment = segment.ok_or(DAMAGED)?;
        if marker != 0xe1 && marker != 0xed {
            kept.extend_from_slice(segment);
        }
        at += segment.len();
    }
    Err(DAMAGED)
}

fn put(file: &Path, bytes: &[u8]) -> Result<(), ProjectError> {
    let disk = |why| ProjectError::Disk {
        file: "the build guide's notes".into(),
        why,
    };
    if let Some(folder) = file.parent() {
        files::make_folder(folder).map_err(disk)?;
    }
    let mut draft = file.to_owned().into_os_string();
    draft.push(".new");
    let draft = PathBuf::from(draft);
    files::write(&draft, bytes).map_err(disk)?;
    files::replace(&draft, file).map_err(disk)
}

impl ProjectStore {
    fn mark_file(&self, step: &str) -> Option<PathBuf> {
        let apart = self.guard.apart.as_ref()?;
        let id = self.project.manifest.id.to_string();
        Some(apart.guide().join(id).join(format!("{step}.json")))
    }

    fn mark(&self, step: &str) -> Mark {
        let bytes = self
            .mark_file(step)
            .and_then(|file| std::fs::read(file).ok());
        bytes
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn read_guide(&mut self) -> Result<Guide, ProjectError> {
        self.catch_up(false)?;
        let found = guide::read(self.root(), self.project())?;
        let steps = found
            .steps
            .into_iter()
            .map(|(id, step, bytes)| {
                let mark = self.mark(&id);
                let cautions = guide::cautions(self.project(), &step);
                GuideStep {
                    changed: mark
                        .done
                        .as_ref()
                        .is_some_and(|was| *was != fingerprint(&bytes)),
                    done: mark.done.is_some(),
                    revision: fingerprint(&bytes),
                    note: mark.note,
                    photo: mark.photo,
                    id,
                    step,
                    cautions,
                }
            })
            .collect();
        Ok(Guide {
            steps,
            gaps: found.gaps,
        })
    }

    pub fn read_step_photo(&mut self, step: &str) -> Result<Option<String>, ProjectError> {
        // The id becomes part of a path.
        if !guide::valid_id(step) {
            return Err(ProjectError::Invalid("there is no such step".into()));
        }
        let file = self.mark_file(step).map(|f| f.with_extension("photo"));
        Ok(file.and_then(|file| std::fs::read_to_string(file).ok()))
    }

    pub fn mark_step(
        &mut self,
        step: &str,
        revision: &str,
        done: Option<bool>,
        note: Option<&str>,
        photo: Option<&str>,
    ) -> Result<Guide, ProjectError> {
        let refuse = |why: &str| Err(ProjectError::Invalid(why.into()));
        if !guide::valid_id(step) {
            return refuse("there is no such step");
        }
        if note.is_some_and(|n| n.chars().count() > MOST_NOTE) {
            return refuse("the note is over 2000 characters");
        }
        let photo = match photo {
            Some("") => Some(None),
            Some(new) => match cleaned(new) {
                Ok(clean) => Some(Some(clean)),
                Err(why) => return refuse(why),
            },
            None => None,
        };
        let found = guide::read(self.root(), self.project())?;
        if !found.steps.iter().any(|(id, ..)| id == step) {
            return refuse("there is no such step");
        }
        // A fingerprint is short. Anything longer is none.
        if revision.len() > 128 {
            return refuse("there is no such step");
        }
        let Some(file) = self.mark_file(step) else {
            return refuse("openform has no folder of its own for this project");
        };
        let before = self.mark(step);
        let mark = Mark {
            // Of the words the user saw, even when the file has changed since.
            done: match done {
                Some(true) => Some(revision.to_owned()),
                Some(false) => None,
                None => before.done,
            },
            note: note.map_or(before.note, str::to_owned),
            photo: match &photo {
                Some(new) => new.as_ref().map(|p| fingerprint(p.as_bytes())),
                None => before.photo,
            },
        };
        match &photo {
            Some(Some(new)) => put(&file.with_extension("photo"), new.as_bytes())?,
            // It may never have been there.
            Some(None) => drop(std::fs::remove_file(file.with_extension("photo"))),
            None => {}
        }
        let bytes =
            serde_json::to_vec(&mark).map_err(|why| ProjectError::Invalid(why.to_string()))?;
        put(&file, &bytes)?;
        self.read_guide()
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::store::Apart;

    #[test]
    fn a_tick_is_kept_outside_the_project_and_says_when_the_step_changed() {
        let folder = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let mut store = ProjectStore::create(folder.path(), "Arm", jiff::Timestamp::now())
            .unwrap()
            .0;
        store.keep_apart(&Apart::new(data.path()));
        let step = folder.path().join("steps/a.json");
        fs::create_dir_all(folder.path().join("steps")).unwrap();
        fs::write(&step, r#"{ "title": "A", "instruction": "Do it." }"#).unwrap();

        let seen = store.read_guide().unwrap().steps[0].revision.clone();
        let mut mark = |done, note| store.mark_step("a", &seen, done, note, None);
        let marked = mark(Some(true), None).unwrap();
        assert!(marked.steps[0].done && !marked.steps[0].changed);
        // A note saved on its own leaves the tick, and a tick leaves the note.
        assert!(mark(None, Some("Tight.")).unwrap().steps[0].done);
        assert_eq!(mark(Some(true), None).unwrap().steps[0].note, "Tight.");
        // The file changes while the old words are still on screen.
        fs::write(&step, r#"{ "title": "A", "instruction": "Do it twice." }"#).unwrap();
        assert!(mark(Some(true), None).unwrap().steps[0].changed);
        assert!(!mark(Some(false), None).unwrap().steps[0].done);
        assert!(
            store
                .mark_step("nothing", &seen, Some(true), None, None)
                .is_err()
        );
    }

    #[test]
    fn a_photo_loses_what_says_where_it_was_taken() {
        let jpeg = |parts: &[&[u8]]| STANDARD.encode(parts.concat());
        let start: &[u8] = &[0xff, 0xd8];
        let jfif: &[u8] = &[0xff, 0xe0, 0, 3, 7];
        let exif: &[u8] = &[0xff, 0xe1, 0, 4, 1, 2];
        let picture: &[u8] = &[0xff, 0xda, 0, 2, 9, 0xff, 0xd9];
        assert_eq!(
            cleaned(&jpeg(&[start, jfif, exif, picture])),
            Ok(jpeg(&[start, jfif, picture]))
        );
        assert!(cleaned(&jpeg(&[start, exif])).is_err());
        assert!(cleaned(&jpeg(&[start, &[0xff, 0xe1, 0, 90], picture])).is_err());
        assert!(cleaned("aGVsbG8=").is_err());
    }

    #[test]
    fn the_guide_says_that_there_is_a_photo_and_gives_it_only_when_asked() {
        let folder = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let mut store = ProjectStore::create(folder.path(), "Arm", jiff::Timestamp::now())
            .unwrap()
            .0;
        store.keep_apart(&Apart::new(data.path()));
        fs::create_dir_all(folder.path().join("steps")).unwrap();
        let step = r#"{ "title": "A", "instruction": "Do it." }"#;
        fs::write(folder.path().join("steps/a.json"), step).unwrap();
        let photo = STANDARD.encode([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9]);

        let marked = store.mark_step("a", "", None, None, Some(&photo)).unwrap();
        assert!(marked.steps[0].photo.is_some());
        assert!(!serde_json::to_string(&marked).unwrap().contains(&photo));
        assert_eq!(store.read_step_photo("a").unwrap(), Some(photo));
        let marked = store.mark_step("a", "", None, None, Some("")).unwrap();
        assert_eq!(marked.steps[0].photo, None);
        assert_eq!(store.read_step_photo("a").unwrap(), None);
        assert!(store.read_step_photo("../a").is_err());
    }
}
