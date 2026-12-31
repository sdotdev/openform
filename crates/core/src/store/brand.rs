//! Reading and saving `brand.json`. It is no record: it holds choices about looks
//! and nothing that a check or a sum reads.

use openform_contracts::brand::{BRAND_FORMAT, Brand, BrandFile};
use openform_contracts::record::Revision;

use super::ProjectStore;
use crate::error::ProjectError;
use crate::files::{self, fingerprint};
use crate::folder::{self, PRIVATE};

const NAME: &str = "brand.json";

/// Why the choices cannot be kept. They end up in drawings, so a colour is a
/// plain colour and never a link or a style.
fn problem(file: &BrandFile) -> Option<&'static str> {
    let long = |text: &str, most: usize| text.chars().count() > most;
    let colour = |text: &str| {
        text.strip_prefix('#')
            .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
    };
    if file.format != BRAND_FORMAT {
        Some("is of a format that this openform does not know")
    } else if file.name.trim().is_empty() || long(&file.name, 60) {
        Some("needs a name of 60 characters at most")
    } else if long(&file.tagline, 80) {
        Some("has a line under the name of over 80 characters")
    } else if [
        &file.maker,
        &file.address,
        &file.contact,
        &file.model,
        &file.rating,
    ]
    .into_iter()
    .any(|text| long(text, 100))
    {
        Some("has a line for the label of over 100 characters")
    } else if long(&file.letters, 3) {
        Some("has more than 3 letters in its mark")
    } else if !colour(&file.ink) || !colour(&file.paper) {
        Some("has a colour that is not written as #rrggbb")
    } else if file.gap_mm > 100 {
        Some("has over 100 mm of space in its box")
    } else if !(100..=2000).contains(&file.card_um) {
        Some("has a card that is not from 0.1 to 2 mm thick")
    } else {
        None
    }
}

impl ProjectStore {
    pub fn read_brand(&mut self) -> Result<Brand, ProjectError> {
        let Some(bytes) = folder::read_file(self.root(), NAME)? else {
            return Ok(Brand {
                file: None,
                revision: None,
            });
        };
        let file: BrandFile = serde_json::from_slice(&bytes)
            .map_err(|why| ProjectError::damaged(NAME, why.to_string()))?;
        if let Some(why) = problem(&file) {
            return Err(ProjectError::damaged(NAME, format!("it {why}")));
        }
        Ok(Brand {
            revision: Some(Revision(fingerprint(&bytes))),
            file: Some(file),
        })
    }

    pub fn save_brand(
        &mut self,
        file: &BrandFile,
        based_on: Option<&Revision>,
    ) -> Result<Brand, ProjectError> {
        self.may_write()?;
        if let Some(why) = problem(file) {
            return Err(ProjectError::Invalid(format!("the branding {why}")));
        }
        // A file that another program changed is not written over.
        let now = folder::read_file(self.root(), NAME)?.map(|b| Revision(fingerprint(&b)));
        if now.as_ref() != based_on {
            return Err(ProjectError::Conflict(Vec::new()));
        }
        let mut bytes = serde_json::to_vec_pretty(file)
            .map_err(|why| ProjectError::Invalid(why.to_string()))?;
        bytes.push(b'\n');
        let draft = format!("{PRIVATE}/{NAME}");
        folder::no_link(self.root(), &draft)?;
        let draft = self.root().join(draft);
        let disk = |why| ProjectError::Disk {
            file: NAME.into(),
            why,
        };
        files::write(&draft, &bytes).map_err(disk)?;
        files::replace(&draft, &self.root().join(NAME)).map_err(disk)?;
        self.read_brand()
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use openform_contracts::brand::MarkShape;

    use super::*;

    fn mine() -> BrandFile {
        BrandFile {
            format: BRAND_FORMAT,
            name: "Desk arm".into(),
            tagline: String::new(),
            shape: MarkShape::Hexagon,
            letters: "DA".into(),
            ink: "#14285a".into(),
            paper: "#f4f1ea".into(),
            gap_mm: 3,
            card_um: 400,
            maker: String::new(),
            address: String::new(),
            contact: String::new(),
            model: String::new(),
            rating: String::new(),
        }
    }

    #[test]
    fn it_is_saved_read_and_never_written_over() {
        let folder = tempfile::tempdir().unwrap();
        let mut store = ProjectStore::create(folder.path(), "Arm", jiff::Timestamp::now())
            .unwrap()
            .0;
        assert_eq!(store.read_brand().unwrap().file, None);
        let saved = store.save_brand(&mine(), None).unwrap();
        assert_eq!(saved.file, Some(mine()));
        // Another program writes it, and a save that did not see that is refused.
        let theirs = BrandFile {
            name: "Theirs".into(),
            ..mine()
        };
        let text = serde_json::to_vec(&theirs).unwrap();
        fs::write(folder.path().join(NAME), text).unwrap();
        assert!(matches!(
            store.save_brand(&mine(), saved.revision.as_ref()),
            Err(ProjectError::Conflict(_))
        ));
        assert_eq!(store.read_brand().unwrap().file, Some(theirs));
    }

    #[test]
    fn nothing_but_a_colour_is_a_colour() {
        let bad = BrandFile {
            ink: "url(#x)".into(),
            ..mine()
        };
        assert!(problem(&bad).is_some());
        assert!(problem(&mine()).is_none());
    }
}
