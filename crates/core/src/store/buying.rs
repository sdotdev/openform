//! Reading and saving `buying.json`.

use std::fs;
use std::io;

use jiff::civil::Date;
use openform_contracts::buying::{Buying, BuyingList};
use openform_contracts::record::Revision;
use serde_json::Value;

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

/// Reads the list, and refuses one that holds anything that saving it again
/// would lose. Types that deny unknown fields do not do so in every variant.
fn parse(bytes: &[u8]) -> Result<BuyingList, ProjectError> {
    let damaged = |why: serde_json::Error| ProjectError::damaged(NAME, why);
    let found: Value = serde_json::from_slice(bytes).map_err(damaged)?;
    let list: BuyingList = serde_json::from_slice(bytes).map_err(damaged)?;
    let kept = serde_json::to_value(&list).map_err(damaged)?;
    match lost(&found, &kept) {
        Some(field) => Err(ProjectError::damaged(
            NAME,
            format!("it holds \"{field}\", which this openform does not know"),
        )),
        None => Ok(list),
    }
}

/// The first field of `found` that `kept` does not have. An empty one loses nothing.
fn lost(found: &Value, kept: &Value) -> Option<String> {
    match (found, kept) {
        (Value::Object(found), Value::Object(kept)) => {
            found.iter().find_map(|(name, value)| match kept.get(name) {
                Some(kept) => lost(value, kept),
                None => (!value.is_null()).then(|| name.clone()),
            })
        }
        (Value::Array(found), Value::Array(kept)) => {
            found.iter().zip(kept).find_map(|(f, k)| lost(f, k))
        }
        _ => None,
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
        // Another program may have changed a part since it was read.
        self.catch_up(false)?;
        let bytes = self.buying_file()?;
        let list = bytes.as_deref().map(parse).transpose()?;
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
