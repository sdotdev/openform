//! Reads a project as it is in its folder, and writes nothing: no lock, no journal
//! and no history. For openform's tools, which an agent calls while the app may or
//! may not have the project open.
//!
//! Only openform's own record files and `buying.json` are read, and a link
//! anywhere on the way to one is refused.

use std::path::Path;

use openform_contracts::buying::{BuyingList, Tally};
use openform_contracts::project::{Notice, PROJECT_SCHEMA_VERSION, Project};

use crate::error::{At as _, ProjectError};
use crate::{buying, folder, upgrade};

/// Far more than a project by hand holds. An agent can make files without end.
const MOST_BYTES: u64 = 64_000_000;

pub struct Seen {
    pub project: Project,
    /// Files that openform passes over, and why.
    pub left_out: Vec<(String, String)>,
    /// The project's format, when a newer openform made it. This one cannot
    /// change such a project.
    pub newer: Option<u32>,
    /// What an upgrade in memory made and the folder does not have, such as the
    /// older versions of results. Empty when the folder is up to date.
    pub unfiled: folder::Files,
}

pub fn project(root: &Path) -> Result<Seen, ProjectError> {
    let root = std::path::absolute(root).at(root)?;
    let (mut files, mut notices) = folder::read_within(&root, MOST_BYTES)?;
    // As the app opens it: an older format is brought up to date, here only in
    // memory, one that nobody knows fails, and a newer one is only shown.
    let found = folder::version(&files)?;
    if found < PROJECT_SCHEMA_VERSION {
        upgrade::run(&mut files, found)?;
    }
    let project = folder::decode_loosely(&files, &mut notices)?;
    let left_out = notices
        .into_iter()
        .filter_map(|notice| match notice {
            Notice::LeftOut { file, why } => Some((file, why)),
            _ => None,
        })
        .collect();
    let newer = (found > PROJECT_SCHEMA_VERSION).then_some(found);
    let unfiled = if found < PROJECT_SCHEMA_VERSION {
        files
    } else {
        Default::default()
    };
    Ok(Seen {
        project,
        left_out,
        newer,
        unfiled,
    })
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

/// Where the steps of the build guide and the product do not fit.
pub fn guide_gaps(root: &Path, project: &Project) -> Result<Vec<String>, ProjectError> {
    Ok(crate::guide::read(root, project)?.gaps)
}
