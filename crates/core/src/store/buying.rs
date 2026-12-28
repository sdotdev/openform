//! Reading and saving `buying.json`.

use std::fs;
use std::io;

use jiff::civil::Date;
use openform_contracts::buying::{Buying, BuyingList};
use openform_contracts::project::Notice;
use openform_contracts::record::Revision;
use serde_json::Value;

use super::ProjectStore;
use crate::buying;
use crate::error::{At as _, ProjectError};
use crate::files::{self, fingerprint};
use crate::folder::{self, PRIVATE, locate};
use crate::journal;
use crate::selling;

pub const NAME: &str = "buying.json";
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

/// The same, when openform can also do the sum with it.
fn usable(bytes: &[u8]) -> Result<BuyingList, ProjectError> {
    let list = parse(bytes)?;
    buying::check(&list).map_err(|why| ProjectError::damaged(NAME, format!("it {why}")))?;
    Ok(list)
}

fn packed(list: &BuyingList) -> Result<Vec<u8>, ProjectError> {
    let mut bytes =
        serde_json::to_vec_pretty(list).map_err(|why| ProjectError::Invalid(why.to_string()))?;
    bytes.push(b'\n');
    if bytes.len() as u64 > MOST_BYTES {
        return Err(ProjectError::Invalid("the list would be over 1 MB".into()));
    }
    Ok(bytes)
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

/// What `buying.json` becomes when an agent may have written it.
#[derive(Debug, PartialEq)]
pub struct Judged {
    /// What it should hold. Absent when there should be none.
    pub right: Option<Vec<u8>>,
    /// Something the agent wrote is not in it, so the user should be able to see that.
    pub is_refused: bool,
}

/// Judges `buying.json` by the rules for agents: what was there before stays, and what is
/// new is a proposal. Fails when what was written cannot be read.
fn judge_buying(before: Option<&[u8]>, written: &[u8]) -> Result<Judged, ProjectError> {
    let list = usable(written)?;
    let old = before.and_then(|bytes| usable(bytes).ok());
    let (new, is_refused) = buying::judged(old.as_ref(), &list);
    if new == list {
        return Ok(Judged {
            right: Some(written.to_vec()),
            is_refused: false,
        });
    }
    // Such as two lines for one part, because the one that was removed is back.
    let fits = buying::check(&new).ok().and_then(|()| packed(&new).ok());
    Ok(Judged {
        is_refused: is_refused || fits.is_none(),
        right: fits.or_else(|| before.map(<[u8]>::to_vec)),
    })
}

/// Judges the same for an agent that worked in a copy, with the list as it is `now`. Both
/// started from `base`. Never fails: a list that cannot be read changes nothing.
pub fn join_buying(base: Option<&[u8]>, now: Option<&[u8]>, written: Option<&[u8]>) -> Judged {
    let kept = |is_refused| Judged {
        right: now.map(<[u8]>::to_vec),
        is_refused,
    };
    if written == base || written == now {
        return kept(false);
    }
    let Some(Ok(written)) = written.map(small) else {
        return kept(true);
    };
    let read = |bytes: Option<&[u8]>| bytes.map(small).transpose();
    // One that openform cannot read is the user's to put right.
    let (Ok(old), Ok(list)) = (read(base), read(now)) else {
        return kept(true);
    };
    let (new, is_refused) = buying::joined(old.as_ref(), list.as_ref(), &written);
    if new == list {
        return kept(is_refused);
    }
    let fits = new.filter(|new| buying::check(new).is_ok());
    match fits.and_then(|new| packed(&new).ok()) {
        Some(right) => Judged {
            right: Some(right),
            is_refused,
        },
        None => kept(true),
    }
}

fn small(bytes: &[u8]) -> Result<BuyingList, ProjectError> {
    if bytes.len() as u64 > MOST_BYTES {
        return Err(ProjectError::damaged(NAME, "it is over 1 MB"));
    }
    usable(bytes)
}

impl ProjectStore {
    pub(super) fn buying_file(&self) -> Result<Option<Vec<u8>>, ProjectError> {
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
        let (bytes, list) = self.list_now()?;
        Ok(Buying {
            tally: buying::tally(self.project(), list.as_ref(), today),
            batches: selling::batches(self.project(), list.as_ref(), today),
            revision: bytes.map(|b| Revision(fingerprint(&b))),
            list,
            notices: self.untold(),
        })
    }

    /// Judges what changed in the list while an agent was at work. What was there stays,
    /// and what is new is a proposal. `is_over` when nobody can be writing it any longer.
    pub(super) fn judge_buying(&mut self, is_over: bool) -> Result<(), ProjectError> {
        let (true, Some(known)) = (self.lock.is_some(), self.guard.list()) else {
            return Ok(());
        };
        let known = known.map(<[u8]>::to_vec);
        let found = self.buying_file();
        if matches!(&found, Ok(found) if *found == known) {
            return Ok(());
        }
        let Some(written) = found.as_ref().ok().and_then(Option::as_ref) else {
            return match (found, known) {
                (Err(why @ ProjectError::Disk { .. }), _) => Err(why),
                // It may still be on its way.
                (Err(why), _) if !is_over => Err(why),
                // openform could not read the one that was there before either.
                (_, None) => Ok(()),
                (found, Some(known)) => {
                    if found.is_err() {
                        self.move_list_away()?;
                    } else {
                        self.untold.push(Notice::LeftOut {
                            file: NAME.into(),
                            why: "it was removed while an agent was working, so openform put it back. Remove it again when no agent works".into(),
                        });
                    }
                    self.place_list(Some(&known))
                }
            };
        };
        let right = match judge_buying(known.as_deref(), written) {
            Ok(right) => right,
            Err(why) if !is_over => return Err(why),
            Err(_) => Judged {
                right: known,
                is_refused: true,
            },
        };
        if right.is_refused {
            self.keep_list()?;
        }
        if right.right.as_ref() == Some(written) {
            self.guard.next_list(&self.files, Some(written))?;
            self.guard.placed_list(&self.files);
            return Ok(());
        }
        self.place_list(right.right.as_deref())
    }

    /// Keeps the file as it was found.
    fn keep_list(&mut self) -> Result<(), ProjectError> {
        let kept = journal::keep_aside(&self.root, NAME, &[])?;
        self.untold.extend(kept.map(super::notice));
        Ok(())
    }

    /// The same for what is no file that openform reads, such as a link.
    fn move_list_away(&mut self) -> Result<(), ProjectError> {
        let now = jiff::Timestamp::now().as_millisecond();
        let kept_at = format!("{PRIVATE}/kept/{now}/{NAME}");
        folder::no_link(&self.root, &kept_at)?;
        let to = locate(&self.root, &kept_at);
        if let Some(parent) = to.parent() {
            files::make_folder(parent).at(&kept_at)?;
        }
        files::replace(&self.root.join(NAME), &to).map_err(disk)?;
        self.untold.push(Notice::KeptAside {
            file: NAME.into(),
            kept_at,
        });
        Ok(())
    }

    /// Writes the list, or removes it, and notes it where openform watches.
    fn place_list(&mut self, list: Option<&[u8]>) -> Result<(), ProjectError> {
        self.guard.next_list(&self.files, list)?;
        let file = self.root.join(NAME);
        match list {
            Some(bytes) => {
                let draft = self.root.join(PRIVATE).join(NAME);
                files::write(&draft, bytes).map_err(disk)?;
                files::replace(&draft, &file).map_err(disk)?;
            }
            None => files::remove(&file).map_err(disk)?,
        }
        self.guard.placed_list(&self.files);
        Ok(())
    }

    /// The link of one offer, as the folder holds it now. What the user should be told
    /// waits for whoever can show it.
    pub fn offer_link(&mut self, offer: &str) -> Result<Option<String>, ProjectError> {
        let (_, list) = self.list_now()?;
        let items = list.into_iter().flat_map(|list| list.items);
        let found = items.flat_map(|i| i.offers).find(|o| o.id == offer);
        Ok(found.map(|o| o.link))
    }

    fn list_now(&mut self) -> Result<(Option<Vec<u8>>, Option<BuyingList>), ProjectError> {
        // Another program may have changed a part since it was read.
        self.catch_up(false)?;
        self.judge_buying(false)?;
        let bytes = self.buying_file()?;
        let list = bytes.as_deref().map(usable).transpose()?;
        Ok((bytes, list))
    }

    pub fn save_buying(
        &mut self,
        list: &BuyingList,
        based_on: Option<&Revision>,
        today: Date,
    ) -> Result<Buying, ProjectError> {
        self.may_write()?;
        self.catch_up(true)?;
        self.may_write()?;
        buying::check(list).map_err(|why| ProjectError::Invalid(format!("the list {why}")))?;
        // A file that another program changed, or wrote wrongly, is not written over.
        let now = self.buying_file()?.map(|b| Revision(fingerprint(&b)));
        if now.as_ref() != based_on {
            return Err(ProjectError::Conflict(Vec::new()));
        }
        let _saving = self.saves.begin();
        self.place_list(Some(&packed(list)?))?;
        self.read_buying(today)
    }
}
