//! Reads a project as it is in its folder, and writes nothing: no lock, no journal
//! and no history. For openform's tools, which an agent calls while the app may or
//! may not have the project open.
//!
//! Only openform's own record files and `buying.json` are read, and a link
//! anywhere on the way to one is refused.

use std::path::Path;

use openform_contracts::buying::{BuyingList, Tally};
use openform_contracts::project::{Notice, Project};

use crate::error::{At as _, ProjectError};
use crate::{buying, folder};

pub struct Seen {
    pub project: Project,
    /// Files that openform passes over, and why.
    pub left_out: Vec<(String, String)>,
}

pub fn project(root: &Path) -> Result<Seen, ProjectError> {
    let root = std::path::absolute(root).at(root)?;
    let (files, mut notices) = folder::read_all(&root)?;
    let project = folder::decode_loosely(&files, &mut notices)?;
    let left_out = notices
        .into_iter()
        .filter_map(|notice| match notice {
            Notice::LeftOut { file, why } => Some((file, why)),
            _ => None,
        })
        .collect();
    Ok(Seen { project, left_out })
}

/// The shopping list, when there is one, and what it comes to today.
pub fn costs(root: &Path, project: &Project) -> Result<(Option<BuyingList>, Tally), ProjectError> {
    let list = match folder::read_file(root, "buying.json")? {
        None => None,
        Some(bytes) => {
            let list: BuyingList =
                folder::parse(&bytes).map_err(|why| ProjectError::damaged("buying.json", why))?;
            buying::check(&list).map_err(|why| ProjectError::damaged("buying.json", why))?;
            Some(list)
        }
    };
    let today = jiff::tz::TimeZone::UTC
        .to_datetime(jiff::Timestamp::now())
        .date();
    let tally = buying::tally(project, list.as_ref(), today);
    Ok((list, tally))
}
