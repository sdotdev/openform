//! Reading and saving `brand.json`. It is no record: it holds choices about looks
//! and nothing that a check or a sum reads.

use openform_contracts::brand::{BRAND_FORMAT, Brand, BrandFile, BrandLook};
use openform_contracts::record::Revision;

use super::ProjectStore;
use crate::error::ProjectError;
use crate::files::{self, fingerprint};
use crate::folder::{self, PRIVATE};

const NAME: &str = "brand.json";
const DIRECTIONS: &str = "brand";

/// Why the choices cannot be kept. They end up in drawings, so a colour is a
/// plain colour and never a link or a style.
/// Path data of M, L, C, Q and Z only, each with whole sets of figures, which
/// spaces or commas keep apart.
fn path(d: &str) -> bool {
    let whole = |command: &str| {
        let mut letters = command.chars();
        let each = match letters.next() {
            Some('M' | 'L') => 2,
            Some('C') => 6,
            Some('Q') => 4,
            Some('Z') => 0,
            _ => return false,
        };
        let mut count = 0;
        for figure in letters.as_str().split([' ', ',']).filter(|f| !f.is_empty()) {
            // A leading "+" parses here but not in the renderer.
            if figure.starts_with('+')
                || !figure.ends_with(|c: char| c.is_ascii_digit())
                || figure.parse::<f32>().is_err()
            {
                return false;
            }
            count += 1;
        }
        if each == 0 {
            count == 0
        } else {
            count > 0 && count % each == 0
        }
    };
    let starts: Vec<usize> = d
        .match_indices(char::is_alphabetic)
        .map(|(at, _)| at)
        .collect();
    d.len() <= 3000
        && d.starts_with('M')
        && starts
            .iter()
            .zip(starts.iter().skip(1).chain([&d.len()]))
            .all(|(&from, &to)| whole(&d[from..to]))
}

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
    } else if long(&file.idea, 300)
        || long(&file.audience, 200)
        || long(&file.voice, 200)
        || long(&file.story, 600)
    {
        Some("has words about the brand that are too long")
    } else if file.mark.len() > 24 || !file.mark.iter().all(|piece| path(&piece.d)) {
        Some(
            "has a mark that is not at most 24 paths of M, L, C, Q and Z, each of 3000 characters at most",
        )
    } else if !colour(&file.ink)
        || !colour(&file.paper)
        || !(file.accent.is_empty() || colour(&file.accent))
    {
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
    /// The looks to choose from. One that cannot be read is named and left out.
    fn directions(&self) -> Result<(Vec<BrandLook>, Vec<String>), ProjectError> {
        let (mut found, mut faults) = (Vec::new(), Vec::new());
        let mut names = folder::names(self.root(), DIRECTIONS)?;
        names.retain(|name| name.ends_with(".json"));
        names.sort();
        for name in names.into_iter().take(12) {
            let path = format!("{DIRECTIONS}/{name}");
            let read = folder::read_file(self.root(), &path).map(|bytes| {
                let file: BrandFile = serde_json::from_slice(&bytes.unwrap_or_default())
                    .map_err(|why| why.to_string())?;
                problem(&file).map_or(Ok(file), |why| Err(format!("it {why}")))
            });
            match read {
                Ok(Ok(file)) => found.push(BrandLook {
                    name: name.trim_end_matches(".json").into(),
                    file,
                }),
                Ok(Err(why)) => faults.push(format!("{path}: {why}")),
                Err(why) => faults.push(format!("{path}: {why}")),
            }
        }
        Ok((found, faults))
    }

    pub fn read_brand(&mut self) -> Result<Brand, ProjectError> {
        let (directions, faults) = self.directions()?;
        let Some(bytes) = folder::read_file(self.root(), NAME)? else {
            return Ok(Brand {
                file: None,
                revision: None,
                directions,
                faults,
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
            directions,
            faults,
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

    use openform_contracts::brand::{MarkPath, MarkShape, MarkTone};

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
            mark: Vec::new(),
            accent: String::new(),
            type_style: None,
            idea: String::new(),
            audience: String::new(),
            voice: String::new(),
            story: String::new(),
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

    #[test]
    fn looks_to_choose_from_are_read_and_a_bad_one_is_named() {
        let folder = tempfile::tempdir().unwrap();
        let mut store = ProjectStore::create(folder.path(), "Arm", jiff::Timestamp::now())
            .unwrap()
            .0;
        fs::create_dir(folder.path().join(DIRECTIONS)).unwrap();
        let mut good = mine();
        good.mark = vec![MarkPath {
            d: "M10 10 L90 10 L50 90 Z".into(),
            tone: MarkTone::Ink,
        }];
        let mut bad = good.clone();
        bad.mark[0].d = "M0 0\"/><script>".into();
        let mut plus = good.clone();
        plus.mark[0].d = "M+10 10 L90 10 Z".into();
        for (name, file) in [("a.json", &good), ("b.json", &bad), ("c.json", &plus)] {
            let text = serde_json::to_vec(file).unwrap();
            fs::write(folder.path().join(DIRECTIONS).join(name), text).unwrap();
        }
        let found = store.read_brand().unwrap();
        assert_eq!(found.directions.len(), 1);
        assert_eq!(found.directions[0].file, good);
        assert_eq!(found.faults.len(), 2);
    }
}
