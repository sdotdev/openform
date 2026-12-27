//! Reading and saving `buying.json`.

use std::fs;
use std::io;

use jiff::civil::Date;
use openform_contracts::buying::{Buying, BuyingList};
use openform_contracts::record::Revision;

use super::ProjectStore;
use crate::buying;
use crate::error::ProjectError;
use crate::files::{self, fingerprint};

const NAME: &str = "buying.json";
const MOST_BYTES: u64 = 1 << 20;

fn disk(why: io::Error) -> ProjectError {
    ProjectError::Disk {
        file: NAME.into(),
        why,
    }
}

impl ProjectStore {
    fn buying_file(&self) -> Result<Option<Vec<u8>>, ProjectError> {
        let path = self.root().join(NAME);
        let found = match fs::symlink_metadata(&path) {
            Ok(found) => found,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(disk(e)),
        };
        if found.is_symlink() {
            return Err(ProjectError::Link(NAME.into()));
        }
        if !found.is_file() || found.len() > MOST_BYTES {
            return Err(ProjectError::damaged(
                NAME,
                "it is not a file of under 1 MB",
            ));
        }
        fs::read(path).map(Some).map_err(disk)
    }

    /// The list as the folder holds it now, and its sum with the parts as they are.
    pub fn read_buying(&mut self, today: Date) -> Result<Buying, ProjectError> {
        let bytes = self.buying_file()?;
        let list: Option<BuyingList> = bytes
            .as_deref()
            .map(serde_json::from_slice)
            .transpose()
            .map_err(|why| ProjectError::damaged(NAME, why))?;
        if let Some(list) = &list {
            buying::check(list).map_err(|why| ProjectError::damaged(NAME, format!("it {why}")))?;
        }
        Ok(Buying {
            tally: buying::tally(self.project(), list.as_ref(), today),
            revision: bytes.map(|b| Revision(fingerprint(&b))),
            list,
        })
    }

    pub fn save_buying(
        &mut self,
        list: &BuyingList,
        based_on: Option<&Revision>,
        today: Date,
    ) -> Result<Buying, ProjectError> {
        self.may_write()?;
        buying::check(list).map_err(|why| ProjectError::Invalid(format!("the list {why}")))?;
        // A file that another program changed, or wrote wrongly, is not written over.
        let now = self.buying_file()?.map(|b| Revision(fingerprint(&b)));
        if now.as_ref() != based_on {
            return Err(ProjectError::Conflict(Vec::new()));
        }
        let mut bytes = serde_json::to_vec_pretty(list)
            .map_err(|why| ProjectError::Invalid(why.to_string()))?;
        bytes.push(b'\n');
        if bytes.len() as u64 > MOST_BYTES {
            return Err(ProjectError::Invalid("the list would be over 1 MB".into()));
        }
        let draft = self.root().join(".openform").join(NAME);
        files::write(&draft, &bytes).map_err(disk)?;
        files::replace(&draft, &self.root().join(NAME)).map_err(disk)?;
        self.read_buying(today)
    }
}
