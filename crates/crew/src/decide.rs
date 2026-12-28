//! What the user sees of one piece of work, and what they decide about it.

use openform_contracts::id::AttemptId;
use openform_contracts::kinds::ChangedBy;
use openform_contracts::project::Checker;
use openform_contracts::run::{
    AttemptState, ConditionNow, LeftOutFile, ObeyedChange, OpenWork, Work, WorkDecision,
};
use openform_core::ProjectStore;

use crate::crew::Crew;
use crate::error::CrewError;
use crate::work::{Fits, Outcome, Prepared, Wanted};
use openform_core::leave_out::LeftOut;

impl Crew {
    /// The work of one attempt as it stands now.
    pub fn work(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<Work, CrewError> {
        let row = self.attempt(attempt)?;
        let waits = row.attempt.state == AttemptState::Submitted && row.attempt.helps.is_none();
        let open = if waits {
            Some(self.open_work(project, attempt, now)?)
        } else {
            None
        };
        // Joining it with the project can have changed it.
        let row = self.attempt(attempt)?;
        let changes = if row.work.is_some() {
            self.changes(attempt)?
        } else {
            vec![]
        };
        Ok(Work {
            attempt: row.attempt,
            changes,
            open,
        })
    }

    fn open_work(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<OpenWork, CrewError> {
        let prepared = self.prepare(project, attempt, now)?;
        let row = self.attempt(attempt)?;
        let task = self.wanted(project, &row.attempt.task_id)?;
        let (fits, conflicts) = match prepared {
            Prepared::Fits(fits) => (Some(fits), vec![]),
            Prepared::Conflicts(all) => (None, all),
        };
        let conditions = task.done_when.into_iter().map(|condition| {
            // Until the work fits, nobody knows what holds for it.
            let met = fits.as_ref().is_some_and(|f| !f.unmet.contains(&condition));
            let mut last = row.results.iter().rev();
            let last = last.find(|r| r.text == condition.text);
            ConditionNow {
                met,
                evidence: last.map(|r| r.evidence.clone()).filter(|e| !e.is_empty()),
                condition,
            }
        });
        let conditions = conditions.collect();
        let changed_nothing = self.nothing_done(project, attempt)?;
        let Some(fits) = fits else {
            return Ok(OpenWork {
                seen: None,
                conflicts,
                conditions,
                conditions_before: None,
                obeyed: vec![],
                steers: vec![],
                left_out: vec![],
                proposed: vec![],
                changed_nothing,
            });
        };
        let Fits {
            obeyed,
            steers,
            left_out,
            proposed,
            seen,
            conditions_before,
            ..
        } = fits;
        let obeyed = obeyed.into_iter().map(|one| ObeyedChange {
            path: one.path,
            why: one.why.into(),
            change: one.change,
        });
        let not_taken = |LeftOut { path, why }: LeftOut| LeftOutFile {
            path,
            why: why.in_words().into(),
            can_take: why.can_be_taken(),
        };
        Ok(OpenWork {
            seen: Some(seen),
            conflicts,
            conditions,
            conditions_before,
            obeyed: obeyed.collect(),
            steers,
            left_out: left_out.into_iter().map(not_taken).collect(),
            proposed,
            changed_nothing,
        })
    }

    /// Takes one decision of the user. Gives back what stays in the project although
    /// it was to be taken out, by name.
    pub fn settle(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        decision: WorkDecision,
        now: jiff::Timestamp,
    ) -> Result<Vec<String>, CrewError> {
        let user = &ChangedBy::User;
        match decision {
            WorkDecision::Settle {
                conflict_id,
                answer,
            } => {
                // The one of another attempt is not on the user's screen.
                if !self.conflicts(attempt)?.iter().any(|c| c.id == conflict_id) {
                    return Err(CrewError::Unknown("conflict"));
                }
                self.resolve(project, &conflict_id, answer, user, now)?;
            }
            WorkDecision::NewConditions { seen } => {
                self.agree_to_conditions(project, attempt, &seen, user, now)?;
            }
            WorkDecision::Confirm {
                condition,
                seen,
                note,
            } => {
                if matches!(condition.checked_by, Checker::Command { .. }) {
                    return Err(CrewError::NotNow(
                        "A command checks this, so nobody can say that it passed.".into(),
                    ));
                }
                self.checked(project, attempt, &condition, &seen, true, user, &note, now)?;
            }
            WorkDecision::Agree { path, seen } => {
                self.agree(project, attempt, &path, &seen, user, now)?;
            }
            WorkDecision::LeftOut { path, take } => {
                let wanted = if take { Wanted::Take } else { Wanted::Leave };
                self.decide(attempt, &path, wanted, user)?;
            }
            WorkDecision::Accept { seen } => {
                // The project can have changed since the user looked.
                self.still(project, attempt, &seen, now)?;
                if self.merge(project, attempt, now)? != Outcome::Merged {
                    return Err(CrewError::NotNow(
                        "Something about this work is still open. Decide that first.".into(),
                    ));
                }
            }
            WorkDecision::TakeTasks { seen, tasks } => {
                self.take_tasks(project, attempt, &seen, tasks, now)?;
            }
            // The run does that.
            WorkDecision::CheckAgain => {}
            WorkDecision::SendBack { why, again } => {
                // What a stopped merge left is told as a problem of its own.
                self.send_back(project, attempt, &why, again, now)?;
            }
            WorkDecision::PutBack => return self.put_back(project, attempt, user, now),
        }
        Ok(vec![])
    }

    /// Refuses a yes to something else than what is there now.
    pub(crate) fn still(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        seen: &str,
        now: jiff::Timestamp,
    ) -> Result<Fits, CrewError> {
        match self.prepare(project, attempt, now)? {
            Prepared::Fits(fits) if fits.seen == seen => Ok(fits),
            _ => Err(CrewError::OutOfDate),
        }
    }

    /// Puts work into the project that nothing holds up any more, when no run is there
    /// to do it.
    pub(crate) fn merge_if_open(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let submitted = self.attempt(attempt)?.attempt.state == AttemptState::Submitted;
        if submitted && !self.nothing_done(project, attempt)? {
            self.merge(project, attempt, now)?;
        }
        Ok(())
    }
}
