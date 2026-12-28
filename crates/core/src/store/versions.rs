//! The versions of results, also those that are not the newest. Everything that needs
//! an older one asks here.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use openform_contracts::artifact::{Artifact, ArtifactRef, ArtifactVersion, StoredFile};
use openform_contracts::id::ArtifactId;
use openform_contracts::kinds::ChangedBy;
use openform_contracts::path::ProjectPath;
use openform_contracts::record::Revision;

use super::ProjectStore;
use super::results::revision_of;
use crate::error::{At, ProjectError};
use crate::files;
use crate::folder::{self, locate};
use crate::older::{self, OLDER, Older};
use crate::rules::{self, Added};

/// The most that are read for one question of the screen.
const MOST_AT_ONCE: u32 = 100;

/// What was read of older versions, and need not be read again.
#[derive(Default)]
pub struct PastOf(Mutex<HashMap<ArtifactId, Arc<Past>>>);

/// What is remembered of all older versions of one result. What each was made from
/// is not, because that is most of it.
struct Past {
    /// From old to new.
    all: Vec<One>,
}

#[derive(Clone)]
struct One {
    revision: Revision,
    files: Vec<StoredFile>,
}

impl PastOf {
    fn all(&self) -> MutexGuard<'_, HashMap<ArtifactId, Arc<Past>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn has(files: &[StoredFile], folded: &str, sha256: &str) -> bool {
    let is_it = |f: &StoredFile| f.sha256 == sha256 && f.path.folded() == folded;
    files.iter().any(is_it)
}

impl ProjectStore {
    /// From new to old, without the newest.
    fn older(&self, artifact: &Artifact) -> Older<'_> {
        Older::of(&self.root, &self.unfiled, artifact)
    }

    /// Reads only what was not read before. Fails when one is missing or was changed.
    fn past(&self, artifact: &Artifact) -> Result<Arc<Past>, ProjectError> {
        let known = self.past.all().get(&artifact.id).cloned();
        let known = known.unwrap_or_else(|| Arc::new(Past { all: vec![] }));
        let mut follows = artifact.latest.follows.clone();
        // After `git checkout` it can be another line of versions.
        let fits = |n: usize, revision: &Option<Revision>| {
            n > 0 && known.all.get(n - 1).map(|one| &one.revision) == revision.as_ref()
        };
        let mut count = artifact.latest.version.saturating_sub(1) as usize;
        if count == known.all.len() && (count == 0 || fits(count, &follows)) {
            return Ok(known);
        }
        let mut new = Vec::new();
        let mut older = self.older(artifact);
        while count > 0 && !fits(count, &follows) {
            let Some(version) = older.next().transpose()? else {
                break;
            };
            new.push(One {
                revision: follows.take().unwrap_or_else(|| Revision(String::new())),
                files: version.files,
            });
            follows = version.follows;
            count -= 1;
        }
        let mut all = known.all[..count.min(known.all.len())].to_vec();
        all.extend(new.into_iter().rev());
        let past = Arc::new(Past { all });
        self.past.all().insert(artifact.id.clone(), past.clone());
        Ok(past)
    }

    /// One version of a result.
    pub(super) fn version(&self, at: &ArtifactRef) -> Result<ArtifactVersion, ProjectError> {
        let artifact = super::results::find(&self.project, &at.artifact_id)?;
        if artifact.latest.version == at.version {
            return Ok(artifact.latest.clone());
        }
        if at.version == 0 || at.version > artifact.latest.version {
            return Err(ProjectError::Missing(format!(
                "\"{}\" has no version {}",
                artifact.name, at.version
            )));
        }
        let past = self.past(artifact)?;
        let one = past.all.get(at.version as usize - 1);
        let revision = one.map_or_else(|| Revision(String::new()), |one| one.revision.clone());
        Older::one(&self.root, &self.unfiled, artifact, at.version, revision)
    }

    /// Some versions of a result, from new to old. `before` leaves out that one and all
    /// that came later.
    pub fn read_versions(
        &mut self,
        id: &ArtifactId,
        before: Option<u32>,
        most: u32,
    ) -> Result<Vec<ArtifactVersion>, ProjectError> {
        self.catch_up(false)?;
        let artifact = super::results::find(&self.project, id)?;
        // From the newest on, and no further than was asked.
        let all = std::iter::once(Ok(artifact.latest.clone())).chain(self.older(artifact));
        let is_later = |v: &Result<ArtifactVersion, _>| match (v, before) {
            (Ok(v), Some(before)) => v.version >= before,
            _ => false,
        };
        let most = most.min(MOST_AT_ONCE) as usize;
        all.skip_while(is_later).take(most).collect()
    }

    /// The versions of a result, from old to new, back to one that cannot be read.
    pub(super) fn readable_versions(&self, artifact: &Artifact) -> Vec<ArtifactVersion> {
        let mut all: Vec<_> = self.older(artifact).map_while(Result::ok).collect();
        all.reverse();
        all.push(artifact.latest.clone());
        all
    }

    /// Whether openform itself put this at this path, so that no user wrote it. Of
    /// every result, because two can change places. A version that cannot be read says
    /// nothing, and then the file counts as the user's.
    pub(super) fn put_there(&self, path: &ProjectPath, sha256: &str) -> bool {
        let folded = path.folded();
        let all = || self.project.artifacts.iter();
        if all().any(|a| has(&a.latest.files, &folded, sha256)) {
            return true;
        }
        // Nearly always it is what the same result had there last.
        let is_there = |a: &&Artifact| a.latest.files.iter().any(|f| f.path.folded() == folded);
        let last = |a: &Artifact| self.older(a).next().and_then(Result::ok);
        all()
            .filter(is_there)
            .any(|a| last(a).is_some_and(|version| has(&version.files, &folded, sha256)))
            || all().any(|a| self.had(a, &folded, sha256))
    }

    /// Whether an older version of a result has this file at this path.
    pub(super) fn had(&self, artifact: &Artifact, folded: &str, sha256: &str) -> bool {
        if let Ok(past) = self.past(artifact) {
            return past.all.iter().any(|one| has(&one.files, folded, sha256));
        }
        // Up to the one that cannot be read.
        let mut readable = self.older(artifact).map_while(Result::ok);
        readable.any(|version| has(&version.files, folded, sha256))
    }

    /// The files of the versions that may have been put in place and not been cleared
    /// away yet: those from `since` on, and back to the one that was `placed` last.
    /// When that is not known, those of all.
    pub(super) fn not_cleared(
        &self,
        artifact: &Artifact,
        placed: Option<&Revision>,
        since: u32,
    ) -> Vec<StoredFile> {
        let mut files = Vec::new();
        for version in self.older(artifact).map_while(Result::ok) {
            let is_last = version.version < since && Some(&revision_of(&version)) == placed;
            files.extend(version.files);
            if is_last {
                break;
            }
        }
        files
    }

    /// The versions between the newest of `before` and the newest of `new`, from old to
    /// new. They are in the folder already, as when an agent put several there. Fails
    /// when these do not lead back to the one that openform knew.
    pub(super) fn between(
        &self,
        new: &Artifact,
        before: Option<&Artifact>,
    ) -> Result<Vec<ArtifactVersion>, ProjectError> {
        let known = before.map_or(0, |b| b.latest.version);
        // Of the next one it is known what it follows, whatever it says.
        if new.latest.version <= known + 1 {
            return Ok(vec![]);
        }
        let mut all = Vec::new();
        let mut follows = new.latest.follows.clone();
        for version in self.older(new) {
            let version = version?;
            if version.version == known {
                break;
            }
            follows.clone_from(&version.follows);
            all.push(version);
            if follows.is_none() || all.last().is_some_and(|v| v.version == known + 1) {
                break;
            }
        }
        let expected = before.map(|b| rules::revision_of_version(&b.latest));
        if follows != expected.transpose()? {
            return Err(ProjectError::Invalid(format!(
                "its older versions do not lead back to the version of \"{}\" that openform knows",
                new.name
            )));
        }
        all.reverse();
        Ok(all)
    }

    /// See [`rules::add_versions`].
    pub(super) fn add_versions(
        &self,
        new: &Artifact,
        before: Option<&Artifact>,
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<Added, ProjectError> {
        let between = self.between(new, before)?;
        let past = || match before {
            Some(before) => self.older(before).collect(),
            None => Ok(vec![]),
        };
        rules::add_versions(new, between, before, past, by, now)
    }

    /// Has the next save put the versions that became older ones in their files.
    pub(super) fn file_older(&mut self, added: &Added) -> Result<(), ProjectError> {
        for version in &added.older {
            let path = older::path(&added.result.id, version.version);
            self.filing.insert(path, folder::json(version)?);
        }
        Ok(())
    }

    /// Removes the older versions that no result leads to, which were left behind by one
    /// that was removed. Says how many bytes that freed.
    pub(super) fn clean_up_versions(&self) -> Result<u64, ProjectError> {
        let all = self.project.artifacts.iter();
        let latest: BTreeMap<&str, u32> = all.map(|a| (a.id.as_str(), a.latest.version)).collect();
        let mut freed = 0;
        for id in folder::names(&self.root, OLDER)? {
            if locate(&self.root, OLDER).join(&id).is_dir() {
                let first = latest.get(&*id).copied().unwrap_or(1);
                freed += self.remove_versions(&id, first)?;
            }
        }
        Ok(freed)
    }

    /// Removes the files of one result's versions, from `first` on.
    pub(super) fn remove_versions(&self, id: &str, first: u32) -> Result<u64, ProjectError> {
        let at = format!("{OLDER}/{id}");
        let mut freed = 0;
        for name in folder::names(&self.root, &at)? {
            let path = format!("{at}/{name}");
            // Whatever else is there is not openform's.
            if older::at(&path).is_none_or(|(_, version)| version < first) {
                continue;
            }
            let place = locate(&self.root, &path);
            let bytes = place.metadata().map_or(0, |m| m.len());
            files::remove(&place).at(&path)?;
            freed += bytes;
        }
        let _ = files::remove_empty(&locate(&self.root, &at), &locate(&self.root, OLDER));
        Ok(freed)
    }

    /// The SHA-256 of everything that a version of a result holds.
    pub(super) fn named(&self) -> Result<BTreeSet<String>, ProjectError> {
        let mut named = BTreeSet::new();
        for artifact in &self.project.artifacts {
            let past = self.past(artifact)?;
            let older = past.all.iter().flat_map(|one| &one.files);
            named.extend(
                older
                    .chain(&artifact.latest.files)
                    .map(|f| f.sha256.clone()),
            );
        }
        Ok(named)
    }
}
