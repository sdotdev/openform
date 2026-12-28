//! Judges what changes in the files while an agent is at work in the project.
//!
//! Nobody can tell then whether the agent wrote it or the user, so the rules for
//! agents hold, and nothing says who it was. What they refuse is kept aside.

use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};

use openform_contracts::command::{Changed, SetAside};
use openform_contracts::id::{ProjectId, SessionId, SetAsideId};
use openform_contracts::kinds::{ChangedBy, ChangesSetAside, NotTaken, SetAsideItem};
use openform_contracts::project::{Notice, Project};
use openform_contracts::record::{Conflict, Edit, ProjectRecord, RecordRef, Revision};
use serde_json::Value as Json;

use super::{ProjectStore, Records, put, records, take, understand};
use crate::aside::Aside;
use crate::error::{At as _, ProjectError};
use crate::folder::{self, Files};
use crate::rules;
use crate::watch::Watch;

/// Where openform keeps what it knows of projects outside of them.
#[derive(Debug, Clone)]
pub struct Apart {
    watched: PathBuf,
    aside: PathBuf,
    /// What the user ticked and noted in each project's build guide.
    guide: PathBuf,
}

impl Apart {
    pub(super) fn guide(&self) -> &Path {
        &self.guide
    }

    pub fn new(app_data: &Path) -> Self {
        Self {
            watched: app_data.join("watched"),
            aside: app_data.join("aside"),
            guide: app_data.join("guide"),
        }
    }

    /// Whether a copy of this project was left, by a crash or by another window.
    pub(super) fn has(&self, root: &Path, project: &ProjectId) -> bool {
        Watch::has(&self.watched, root, project)
    }
}

/// A record that was not taken as it was written.
struct Refused {
    written: Option<ProjectRecord>,
    target: RecordRef,
    why: NotTaken,
}

/// What a watch does for an open project.
#[derive(Default)]
pub(super) struct Guard {
    pub(super) apart: Option<Apart>,
    watch: Option<Watch>,
    /// What the history has not been told yet.
    told: Vec<ChangesSetAside>,
    /// Another window has the project, and agents of this one may still be at work.
    held: Option<File>,
    /// Another window may have had the project since the watch was last used.
    is_old: bool,
}

impl Guard {
    pub fn is_on(&self) -> bool {
        self.watch.is_some()
    }

    pub fn is_old(&self) -> bool {
        self.is_on() && self.is_old
    }

    /// The lock was away for a while.
    pub fn may_be_old(&mut self) {
        self.is_old = true;
    }

    /// Forgets it, because another window has the project now. That one finds the
    /// copy on the disk.
    pub fn leave(&mut self) {
        self.held = self.watch.take().and_then(Watch::hold);
    }

    /// `now` is what is known to be there. The copy is written again from that when
    /// it is gone or cannot be added to.
    pub fn next(&mut self, now: &Files, new: &Files) -> Result<(), ProjectError> {
        let Some(watch) = &mut self.watch else {
            return Ok(());
        };
        let noted = watch.next(new);
        noted
            .or_else(|_| watch.write_anew(now).and_then(|()| watch.next(new)))
            .at(WATCHED)
    }

    pub fn placed(&mut self, now: &Files) {
        if let Some(watch) = &mut self.watch {
            // Without this note, the files tell whether the save counted.
            let _ = watch.placed(now);
        }
    }

    /// `buying.json` as openform knows it, when it is watched.
    pub fn list(&self) -> Option<Option<&[u8]>> {
        self.watch.as_ref().map(Watch::list)
    }

    /// `next` and `placed` for `buying.json`.
    pub fn next_list(&mut self, now: &Files, list: Option<&[u8]>) -> Result<(), ProjectError> {
        let Some(watch) = &mut self.watch else {
            return Ok(());
        };
        let noted = watch.next_list(list);
        noted
            .or_else(|_| watch.write_anew(now).and_then(|()| watch.next_list(list)))
            .at(WATCHED)
    }

    pub fn placed_list(&mut self, now: &Files) {
        if let Some(watch) = &mut self.watch {
            let _ = watch.placed_list(now);
        }
    }
}

const WATCHED: &str = "openform's copy of the project from before the agent began";

impl ProjectStore {
    pub(crate) fn keep_apart(&mut self, apart: &Apart) {
        self.guard.apart = Some(apart.clone());
    }

    /// The same for a project that was only just made, perhaps where another one was.
    pub(crate) fn start_apart(&mut self, apart: &Apart) {
        self.keep_apart(apart);
        let id = &self.project.manifest.id;
        if let Err(why) = Watch::forget(&apart.watched, &self.root, id) {
            self.untold.push(Notice::LeftOut {
                file: WATCHED.into(),
                why: format!("it is of the project that was in this folder before, and could not be removed: {why}"),
            });
        }
    }

    /// Judges what changed since openform last saw the project, if an agent was at work
    /// then. That is so after a crash, and when it is opened again while one works.
    pub(super) fn look_back(&mut self, apart: &Apart) -> Result<(), ProjectError> {
        self.keep_apart(apart);
        let id = &self.project.manifest.id;
        let (watch, before) = match Watch::left(&apart.watched, &self.root, id) {
            Ok(None) => return Ok(()),
            Ok(Some(left)) => left,
            Err(why) if why.kind() == io::ErrorKind::InvalidData => {
                // Nobody can judge without it. The user must not be shut out for good.
                // What does not fit together is theirs to repair first, because no copy
                // can be made of that.
                folder::fits(&self.project)?;
                Watch::set_aside(&apart.watched, &self.root, id).at(WATCHED)?;
                self.untold.push(Notice::LeftOut {
                    file: WATCHED.into(),
                    why: "it is damaged. openform could not check what changed in this project while the agent worked, so look at your goals and figures yourself".into(),
                });
                // Something of that agent may still run. Whoever starts one asks again.
                let id = &self.project.manifest.id;
                let list = self.list_there();
                self.guard.watch =
                    Watch::start(&apart.watched, &self.root, id, &self.files, list).ok();
                return Ok(());
            }
            Err(why) => return Err(why).at(WATCHED),
        };
        self.go_by(watch, before.when(&self.files))?;
        self.catch_up(true)?;
        Ok(())
    }

    fn go_by(&mut self, mut watch: Watch, files: Files) -> Result<(), ProjectError> {
        let project = understand(&files)?;
        self.records = records(&project)?;
        (self.files, self.project) = (files, project);
        if let Ok(found) = self.buying_file() {
            // It is settled here all the same. A full disk must not keep the user out.
            let _ = watch.settle_list(found.as_deref());
        }
        if let Some(old) = self.guard.watch.take() {
            watch.go_on_for(old);
        }
        self.guard.watch = Some(watch);
        Ok(())
    }

    /// Goes by the copy on the disk again, because another window may have saved what
    /// the user did there. Without a copy, what is known here is all there is.
    pub(super) fn go_by_the_copy(&mut self) -> Result<(), ProjectError> {
        if let Some(apart) = &self.guard.apart
            && let Ok(Some((watch, before))) =
                Watch::left(&apart.watched, &self.root, &self.project.manifest.id)
        {
            let (now, _) = folder::read_all(&self.root)?;
            self.go_by(watch, before.when(&now))?;
        }
        self.guard.is_old = false;
        Ok(())
    }

    /// The list as it is, when openform starts to watch it. One that cannot be read
    /// holds nothing that counts.
    fn list_there(&self) -> Option<Vec<u8>> {
        self.buying_file().ok().flatten()
    }

    /// From here on, what changes in the files is judged. Must be done before an agent
    /// starts, and not start it when this fails.
    pub fn watch(&mut self) -> Result<(), ProjectError> {
        self.may_write()?;
        self.catch_up(true)?;
        self.may_write()?;
        let Some(apart) = &self.guard.apart else {
            return Err(ProjectError::Invalid(
                "openform has no folder of its own for this project".into(),
            ));
        };
        if self.guard.watch.is_none() {
            let id = &self.project.manifest.id;
            let list = self.list_there();
            let watch =
                Watch::start(&apart.watched, &self.root, id, &self.files, list).at(WATCHED)?;
            self.guard.watch = Some(watch);
        }
        Ok(())
    }

    /// Names a session that is open while the files are watched.
    pub fn watch_during(&mut self, session: &SessionId) -> Result<(), ProjectError> {
        match &mut self.guard.watch {
            Some(watch) => watch.join(session).at(WATCHED),
            None => Ok(()),
        }
    }

    pub fn is_watched(&self) -> bool {
        self.guard.is_on()
    }

    /// The sessions that were open when files may have changed.
    pub fn during(&self) -> Vec<SessionId> {
        let watch = self.guard.watch.as_ref();
        watch.map_or(vec![], |w| w.during().to_vec())
    }

    /// Writes the copy again from what is known here, so that whoever opens the folder
    /// next can go by it.
    pub fn watch_anew(&mut self) -> Result<(), ProjectError> {
        let is_ours = self.has_the_lock() && !self.guard.is_old;
        match &mut self.guard.watch {
            // Another window may know more.
            Some(_) if !is_ours => Ok(()),
            Some(watch) => watch.write_anew(&self.files).at(WATCHED),
            None => Ok(()),
        }
    }

    /// To call when another window has the project, once the agents of this one ended.
    pub fn no_agents_left(&mut self) {
        self.guard.held = None;
    }

    /// Looks once more, now that no agent works here any longer, and stops watching.
    /// It goes on when another window may have some at work.
    pub fn last_look(&mut self) -> Result<(), ProjectError> {
        self.catch_up(true)?;
        let is_alone = self.guard.watch.as_mut().is_none_or(Watch::is_alone);
        self.judge_buying(is_alone)?;
        if !is_alone {
            return Ok(());
        }
        if let Some(watch) = &mut self.guard.watch {
            watch.end().at(WATCHED)?;
        }
        self.guard.watch = None;
        Ok(())
    }

    /// Reads the files, and takes in what changed.
    pub fn look(&mut self) -> Result<(), ProjectError> {
        self.catch_up(false).map(drop)
    }

    /// What was set aside belongs to the project under its new id too.
    pub(super) fn aside_follows(&self, to: &ProjectId) -> Result<(), ProjectError> {
        self.aside()?.map_or(Ok(()), |aside| aside.follow(to))
    }

    pub(super) fn aside_settles(&self) -> Result<(), ProjectError> {
        match (&self.guard.apart, self.aside()?) {
            (Some(apart), Some(aside)) => aside.settle(&apart.aside, &self.project.manifest.id),
            _ => Ok(()),
        }
    }

    /// Judges by what `old` knows, which is the same project as it was open until now.
    /// For when an agent works and took the copy away while this was opened. Fails only
    /// when the files cannot be watched.
    pub fn judge_from(&mut self, old: &Self) -> Result<(), ProjectError> {
        let Some(apart) = &self.guard.apart else {
            return self.watch();
        };
        let id = &old.project.manifest.id;
        let list = match old.guard.list() {
            Some(list) => list.map(<[u8]>::to_vec),
            None => self.list_there(),
        };
        let watch = Watch::start(&apart.watched, &self.root, id, &old.files, list).at(WATCHED);
        match watch {
            Ok(watch) => self.guard.watch = Some(watch),
            Err(why) => {
                self.untold.push(Notice::LeftOut {
                    file: WATCHED.into(),
                    why: "it could not be written, so openform ended the agent. What changed just before that could not be checked, so look at your goals and figures yourself".into(),
                });
                return Err(why);
            }
        }
        self.files.clone_from(&old.files);
        self.project.clone_from(&old.project);
        self.records.clone_from(&old.records);
        // If this fails, the next use of the project tries again, and says why.
        let _ = self.catch_up(true);
        Ok(())
    }

    /// What was set aside since this was last asked, for the history.
    pub fn set_aside_now(&mut self) -> Vec<ChangesSetAside> {
        std::mem::take(&mut self.guard.told)
    }

    /// What the project becomes of what is in the files. What is refused is kept first.
    pub(super) fn judge(
        &mut self,
        written: &Project,
        records: &Records,
        changed: &[RecordRef],
    ) -> Result<Project, ProjectError> {
        self.filing.clear();
        let (new, refused) = self.judged(written, records, changed)?;
        if !refused.is_empty() {
            self.set_aside(refused)?;
        }
        Ok(new)
    }

    fn judged(
        &mut self,
        written: &Project,
        records: &Records,
        changed: &[RecordRef],
    ) -> Result<(Project, Vec<Refused>), ProjectError> {
        let mut new = written.clone();
        let mut refused = Vec::new();
        for target in changed {
            let before = self.records.get(target).map(|now| now.record.clone());
            let written = records.get(target).map(|now| &now.record);
            let (taken, why) = self.taken(target, before.as_ref(), written)?;
            match taken {
                Some(record) => put(&mut new, record),
                None => take(&mut new, target)?,
            }
            refused.extend(why.map(|why| Refused {
                written: written.cloned(),
                target: target.clone(),
                why,
            }));
        }
        rules::date_masses(&mut new, &self.project);
        new.sort();
        if new.check().is_err() {
            // Such as a wire to a part that was refused. All of it fitted together
            // when it was written, and so did what was there before.
            let all = changed.iter().map(|target| Refused {
                written: records.get(target).map(|now| now.record.clone()),
                target: target.clone(),
                why: NotTaken::DoesNotFit,
            });
            self.filing.clear();
            return Ok((self.project.clone(), all.collect()));
        }
        Ok((new, refused))
    }

    /// The record as the project takes it, and why it is not the one that was written.
    fn taken(
        &mut self,
        target: &RecordRef,
        before: Option<&ProjectRecord>,
        written: Option<&ProjectRecord>,
    ) -> Result<(Option<ProjectRecord>, Option<NotTaken>), ProjectError> {
        let by = &ChangedBy::Outside;
        let edit = match written {
            Some(record) => Edit::Write {
                record: Box::new(record.clone()),
                based_on: None,
            },
            None => Edit::Remove {
                target: target.clone(),
                based_on: Revision(String::new()),
            },
        };
        if rules::keep_goals(&edit, before).is_err() {
            return Ok((before.cloned(), Some(NotTaken::Goals)));
        }
        let Some(written) = written else {
            return Ok(match rules::keep_results(target, by) {
                Ok(()) => (None, None),
                Err(_) => (before.cloned(), Some(NotTaken::Result)),
            });
        };
        let signed = if let ProjectRecord::Artifact(result) = written {
            let old = match before {
                Some(ProjectRecord::Artifact(old)) => Some(old),
                _ => None,
            };
            match self.add_versions(result, old, by, jiff::Timestamp::now()) {
                // Who made it is only corrected. There is nothing in it to take back.
                Ok(added) => {
                    self.file_older(&added)?;
                    return Ok((Some(ProjectRecord::Artifact(added.result)), None));
                }
                Err(_) => return Ok((before.cloned(), Some(NotTaken::Result))),
            }
        } else {
            let mut signed = rules::sign(written, before, by)?;
            let is_measured = |id: &_, g: &_| self.is_measured(id, g);
            rules::keep_measured(&mut signed, written, is_measured);
            signed
        };
        // A figure that owned up to an agent loses nothing.
        let claims_more = said(&signed)? != said(written)?;
        Ok((Some(signed), claims_more.then_some(NotTaken::Figures)))
    }

    fn aside(&self) -> Result<Option<Aside>, ProjectError> {
        let id = &self.project.manifest.id;
        let apart = self.guard.apart.as_ref();
        let aside = apart.map(|apart| Aside::of(&apart.aside, &self.root, id));
        aside.transpose()
    }

    fn set_aside(&mut self, refused: Vec<Refused>) -> Result<(), ProjectError> {
        let Some(aside) = self.aside()? else {
            return Ok(());
        };
        let (now, during) = (jiff::Timestamp::now(), self.during());
        let all = refused.into_iter().map(|refused| SetAside {
            id: SetAsideId::new(),
            noticed_at: now,
            target: refused.target,
            written: refused.written.map(Box::new),
            why: refused.why,
            during: during.clone(),
        });
        let mut kept = Vec::new();
        let done = aside.keep(all.collect(), &mut kept);
        let not_kept = *done.as_ref().unwrap_or(&0);
        // Also when it fails after some. The next time, those are nothing new.
        if kept.is_empty() && not_kept == 0 {
            return done.map(drop);
        }
        self.untold.push(Notice::SetAside {
            count: kept.len() as u32,
            not_kept,
        });
        let items = kept.into_iter().map(|kept| SetAsideItem {
            id: kept.id,
            target: kept.target,
            why: kept.why,
        });
        self.guard.told.push(ChangesSetAside {
            items: items.collect(),
            not_kept,
            during,
        });
        done.map(drop)
    }

    /// What was not taken over, for the user to look at.
    pub fn list_set_aside(&self) -> Result<Vec<SetAside>, ProjectError> {
        self.aside()?.map_or(Ok(vec![]), |aside| aside.all())
    }

    /// Takes one after all. Only the user may.
    pub fn take_set_aside(
        &mut self,
        id: &SetAsideId,
        based_on: Option<Revision>,
        by: &ChangedBy,
    ) -> Result<Changed, ProjectError> {
        let (aside, kept) = self.one_set_aside(id, by)?;
        if let Some(ProjectRecord::Artifact(result)) = kept.written.as_deref() {
            let known = self.project.artifacts.iter().find(|a| a.id == result.id);
            let is_known = known.is_some_and(|k| k.latest == result.latest);
            let between = self.between(result, known)?;
            let new = [&result.latest].into_iter().filter(|_| !is_known);
            let new = new.chain(&between);
            let mut tools = new.filter_map(|v| v.tool.as_ref());
            if tools.any(rules::looks_like_ours) {
                return Err(ProjectError::Invalid(
                    "it says that openform made it, and openform did not. Make it again in openform".into(),
                ));
            }
        }
        self.catch_up(true)?;
        if let (None, None, Some(now)) = (&kept.written, &based_on, self.records.get(&kept.target))
        {
            // It was gone when the user looked, and is there again.
            return Err(ProjectError::Conflict(vec![Conflict {
                target: kept.target,
                now: Some(Box::new(now.clone())),
            }]));
        }
        let edit = match (kept.written, based_on) {
            (Some(record), based_on) => Some(Edit::Write { record, based_on }),
            (None, Some(based_on)) => Some(Edit::Remove {
                target: kept.target,
                based_on,
            }),
            // It is gone already.
            (None, None) => None,
        };
        let changed = self.change(edit.as_slice(), by)?;
        // The change counts. When this stays, taking it again does no harm.
        let _ = aside.drop(id);
        Ok(changed)
    }

    /// Throws one away. Only the user may.
    pub fn drop_set_aside(&self, id: &SetAsideId, by: &ChangedBy) -> Result<(), ProjectError> {
        let (aside, _) = self.one_set_aside(id, by)?;
        aside.drop(id)
    }

    fn one_set_aside(
        &self,
        id: &SetAsideId,
        by: &ChangedBy,
    ) -> Result<(Aside, SetAside), ProjectError> {
        if *by != ChangedBy::User {
            return Err(ProjectError::NotForAgents(
                "decide about changes that were set aside",
            ));
        }
        self.may_write()?;
        let gone = || ProjectError::Missing("There is no such change".into());
        let aside = self.aside()?.ok_or_else(gone)?;
        let one = aside.one(id)?;
        Ok((aside, one))
    }
}

/// The record without what makes no difference to the user: an agent's figure that is
/// marked as from outside, and the note that it had no source.
fn said(record: &ProjectRecord) -> Result<Json, ProjectError> {
    fn plain(value: &mut Json) {
        match value {
            Json::Object(fields) => {
                if let Some(Json::Object(evidence)) = fields.get_mut("evidence")
                    && evidence.get("supplied_by") == Some(&"outside".into())
                {
                    evidence.insert("supplied_by".into(), "agent".into());
                }
                fields.values_mut().for_each(plain);
            }
            Json::Array(items) => items.iter_mut().for_each(plain),
            _ => {}
        }
    }
    let mut value =
        serde_json::to_value(record).map_err(|e| ProjectError::Invalid(e.to_string()))?;
    plain(&mut value);
    Ok(value)
}
