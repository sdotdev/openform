//! Which model does a task, what happens when one takes no more work, and what the
//! user sees of it. The rules themselves are in `models.rs`.

use std::sync::PoisonError;

use openform_contracts::event::Context;
use openform_contracts::id::{AgentId, AttemptId, RunId, TaskId};
use openform_contracts::kinds::{
    Asker, Body, ChangedBy, FileChange, MessagePublic, Problem, ProblemKind, ProblemReported,
};
use openform_contracts::run::{AttemptState, Budget, Money};
use openform_core::ProjectStore;
use serde::Serialize;

use crate::book::{AttemptRow, Page, RunState};
use crate::budget::{Price, Sums, Used};
use crate::crew::{Crew, Cut, EndNow, running};
use crate::error::CrewError;
use crate::models::{
    Account, Approved, Model, Rate, Refusal, Refused, Since, Usage, Wait, limit_in_log, price,
};
use crate::tree::Tree;

/// How much of what agents said is handed on.
const SAID: usize = 40;
const LONGEST: usize = 1000;
const FILES: usize = 200;

/// What an agent does while a prompt is under way, as far as its program shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Doing {
    /// It wrote something, or thinks.
    Working,
    /// A command or another tool runs, which can take long without a word.
    Tool,
    /// It asked the user something.
    Asking,
}

pub(crate) struct Talk {
    doing: Doing,
    heard: jiff::Timestamp,
    /// The user knows that it is silent.
    told: bool,
}

/// An agent that has a prompt and says nothing. Nobody knows why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Silent {
    pub attempt: AttemptId,
    pub since: jiff::Timestamp,
}

/// What becomes of a task whose model takes no more work.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Next {
    /// Begin the task again with this one, which the user approved for it.
    HandOver(Model),
    /// It is saved, and starts when it can. The rest of the crew goes on.
    Wait(Wait),
    /// The user has to say what happens with it.
    Ask,
}

/// One account, as it stands now.
#[derive(Debug, Clone, PartialEq)]
pub struct Standing {
    pub account: Account,
    /// Absent when the provider reports nothing. Show that as unknown.
    pub usage: Option<Usage>,
    pub wait: Option<Wait>,
}

/// What a run has used, for the screen.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Spending {
    /// With what prompts under way have set aside.
    pub used: Used,
    pub budget: Budget,
    pub over: Option<Money>,
    /// What the user should know about these numbers.
    pub notes: Vec<String>,
}

impl Crew {
    // The user's choice ------------------------------------------------------

    /// Sets which models may do which work in this project. Gives the agents whose
    /// model is no longer among them. End their programs, and then call
    /// [`Crew::move_on`] for each.
    pub fn approve(
        &self,
        project: &ProjectStore,
        approved: &Approved,
        by: &ChangedBy,
    ) -> Result<Vec<EndNow>, CrewError> {
        if *by != ChangedBy::User {
            return Err(CrewError::NotForAgents("choose the models"));
        }
        self.book.change(|page| {
            page.save_approved(&self.project, approved)?;
            let mut end = Vec::new();
            for run in page.runs(&self.project)? {
                for row in running(page, &run.id)? {
                    // A task that is gone has no rule of its own any more.
                    let work = self.task(project, &row.attempt.task_id).ok();
                    let models = approved.models(work.and_then(|t| t.discipline));
                    if row.model.as_ref().is_some_and(|m| !models.contains(m)) {
                        end.push(EndNow {
                            attempt: row.attempt.id,
                            why: "You no longer allow its model for this work.".into(),
                        });
                    }
                }
            }
            Ok(end)
        })
    }

    pub fn approved(&self) -> Result<Approved, CrewError> {
        self.book.read(|page| page.approved(&self.project))
    }

    /// Sets what a model costs, from the provider's price list or from the user.
    /// `None` when nobody knows any more. What prompts under way have set aside goes
    /// up with a higher price, and never down.
    pub fn set_rate(
        &self,
        model: &Model,
        rate: Option<&Rate>,
        by: &ChangedBy,
    ) -> Result<(), CrewError> {
        if matches!(by, ChangedBy::Agent { .. } | ChangedBy::Outside) {
            return Err(CrewError::NotForAgents("set what a prompt costs"));
        }
        self.book.change(|page| {
            page.save_rate(model, rate)?;
            for (id, mut one) in page.uses_under_way()? {
                if one.model == *model
                    && let Price::AtMost { money } = price(model, rate, one.most)
                    && let Some(reservation) = &mut one.reservation
                    && reservation.held.currency == money.currency
                    && reservation.held.millionths < money.millionths
                {
                    reservation.held = money;
                    page.change_use(&id, &one)?;
                }
            }
            Ok(())
        })
    }

    /// The model that should do a task now: the first of the user's choice that takes
    /// work.
    pub fn pick(
        &self,
        project: &ProjectStore,
        task: &TaskId,
        now: jiff::Timestamp,
    ) -> Result<Model, CrewError> {
        self.book
            .read(|page| self.first_model(page, project, task, now))?
            .map_err(|wait| CrewError::ModelWaits(wait.why))
    }

    /// The same, or what the task waits for. Of several, that is the soonest.
    pub(crate) fn first_model(
        &self,
        page: &Page,
        project: &ProjectStore,
        task: &TaskId,
        now: jiff::Timestamp,
    ) -> Result<Result<Model, Wait>, CrewError> {
        let approved = page.approved(&self.project)?;
        let mut soonest: Option<Wait> = None;
        for model in approved.models(self.task(project, task)?.discipline) {
            let Some(wait) = page.account(&model.account())?.wait(now) else {
                return Ok(Ok(model.clone()));
            };
            let sooner = soonest
                .as_ref()
                .is_none_or(|s| match (wait.until, s.until) {
                    (Some(this), Some(that)) => this < that,
                    (this, that) => this.is_some() && that.is_none(),
                });
            if sooner {
                soonest = Some(wait);
            }
        }
        Ok(Err(soonest.unwrap_or(Wait {
            why: "No model is approved for this kind of work.".into(),
            until: None,
            promised: false,
        })))
    }

    pub(crate) fn is_first(
        &self,
        page: &Page,
        project: &ProjectStore,
        task: &TaskId,
        model: &Model,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        self.may_ask(page, project, task, model, now)?;
        match self.first_model(page, project, task, now)? {
            Ok(first) if first == *model => Ok(()),
            _ => Err(CrewError::NotNow(format!(
                "Another model comes before {model} for this work, and it is free."
            ))),
        }
    }

    /// Whether the user allows this model for this work, and it takes work.
    pub(crate) fn may_ask(
        &self,
        page: &Page,
        project: &ProjectStore,
        task: &TaskId,
        model: &Model,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let work = self.task(project, task)?.discipline;
        if !page.approved(&self.project)?.models(work).contains(model) {
            return Err(CrewError::NotApproved(model.to_string()));
        }
        match page.account(&model.account())?.wait(now) {
            Some(wait) => Err(CrewError::ModelWaits(wait.why)),
            None => Ok(()),
        }
    }

    /// Checks what a provider says does the work. A program can switch to another
    /// model by itself. When this fails, end the program and call [`Crew::cut`].
    pub fn answered_by(
        &self,
        project: &ProjectStore,
        attempt: &AttemptId,
        provider: &str,
        name: Option<&str>,
    ) -> Result<(), CrewError> {
        self.book.change(|page| {
            let mut row = self.holder(page, attempt)?;
            let expected = row.model.clone().ok_or(CrewError::Unknown("model"))?;
            let says = Model {
                provider: provider.into(),
                name: name.map(str::to_owned),
                paid: expected.paid,
            };
            // Without a name on either side there is nothing to compare.
            let same = expected.name.is_none() || says.name.is_none() || says.name == expected.name;
            if says.provider == expected.provider && same {
                return Ok(());
            }
            let work = self.task(project, &row.attempt.task_id)?.discipline;
            if !page.approved(&self.project)?.models(work).contains(&says) {
                return Err(CrewError::NotApproved(says.to_string()));
            }
            row.model = Some(says);
            page.save_attempt(&self.project, &row)
        })
    }

    // Limits and keys --------------------------------------------------------

    /// Notes how much of a plan is used, as the provider reports it.
    pub fn usage_reported(&self, account: &Account, usage: Usage) -> Result<(), CrewError> {
        self.book.change(|page| {
            let mut row = page.account(account)?;
            row.usage = Some(usage);
            page.save_account(&row)
        })
    }

    /// Every account that this project may use, as it stands now.
    pub fn standing(&self, now: jiff::Timestamp) -> Result<Vec<Standing>, CrewError> {
        self.book.read(|page| {
            let mut found: Vec<Standing> = Vec::new();
            for model in page
                .approved(&self.project)?
                .0
                .iter()
                .flat_map(|r| &r.models)
            {
                let account = model.account();
                if found.iter().any(|s| s.account == account) {
                    continue;
                }
                let row = page.account(&account)?;
                found.push(Standing {
                    account,
                    usage: row.usage.as_ref().map(|u| u.seen_at(now)),
                    wait: row.wait(now),
                });
            }
            Ok(found)
        })
    }

    /// Takes work to an account again before its time, after the user signed in,
    /// changed the key or bought more.
    pub fn try_again(&self, account: &Account, by: &ChangedBy) -> Result<(), CrewError> {
        if matches!(by, ChangedBy::Agent { .. } | ChangedBy::Outside) {
            return Err(CrewError::NotForAgents("use an account again"));
        }
        self.book.change(|page| {
            let mut row = page.account(account)?;
            row.refused = None;
            page.save_account(&row)
        })
    }

    /// Notes that a provider takes no more work from an agent, and saves what the
    /// agent did. End its program first.
    ///
    /// The task goes on by itself, with a model that the user approved for it or
    /// when this one takes work again. The user chose that in advance.
    pub fn refused(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        refusal: Refusal,
        now: jiff::Timestamp,
    ) -> Result<Next, CrewError> {
        let why = self.book.change(|page| {
            let row = page.attempt(attempt)?;
            let model = row.model.as_ref().ok_or(CrewError::Unknown("model"))?;
            let mut account = page.account(&model.account())?;
            let kind = refusal.why.kind();
            let provider = &model.provider;
            let (why, then) = match refusal.why {
                Refused::Limit { .. } => (
                    format!("{provider} has reached its usage limit."),
                    "The work is saved.",
                ),
                Refused::Key => (
                    format!("{provider} did not accept the key or the sign-in."),
                    "The work is saved. Sign in again or change the key.",
                ),
            };
            let said = refusal.said.trim();
            let message = if said.is_empty() {
                format!("{why} {then}")
            } else {
                format!("{why} {then} It said: {said}")
            };
            account.refused = Some(Since {
                refusal,
                since: now,
            });
            page.save_account(&account)?;
            let body = Body::ProblemReported(ProblemReported {
                problem: Problem { kind, message },
                retrying: false,
            });
            self.say(page, self.about(&row.attempt), body, now)?;
            Ok(why)
        })?;
        self.leave(project, attempt, &why, now)
    }

    /// The same for an agent whose model cannot be asked any more for a reason that
    /// is known already: another agent met the limit, or the user changed the choice.
    pub fn move_on(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<Next, CrewError> {
        let in_the_way = self.book.read(|page| {
            let row = page.attempt(attempt)?;
            let model = row.model.as_ref().ok_or(CrewError::Unknown("model"))?;
            Ok(self.may_ask(page, project, &row.attempt.task_id, model, now))
        })?;
        match in_the_way {
            Ok(()) => Err(CrewError::NotNow(
                "Nothing is in the way of this agent's model.".into(),
            )),
            Err(e @ (CrewError::NotApproved(_) | CrewError::ModelWaits(_))) => {
                self.leave(project, attempt, &e.to_string(), now)
            }
            Err(e) => Err(e),
        }
    }

    fn leave(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        why: &str,
        now: jiff::Timestamp,
    ) -> Result<Next, CrewError> {
        let (row, stopping) = self.book.read(|page| {
            let row = page.attempt(attempt)?;
            let run = page.run(&row.attempt.run_id)?;
            let going = matches!(run.state, RunState::Going | RunState::Paused);
            Ok((row, !going))
        })?;
        let task = row.attempt.task_id.clone();
        if row.attempt.state != AttemptState::Running {
            // It ended a moment ago for another reason, and that one counts.
            self.deliver(project)?;
            return Ok(Next::Ask);
        }
        let cut = if stopping {
            Cut::Stopped
        } else {
            Cut::Interrupted
        };
        self.end_attempt(project, row, cut, why, now, !stopping)?;
        if stopping {
            return Ok(Next::Ask);
        }
        let next = self
            .book
            .read(|page| self.first_model(page, project, &task, now))?;
        Ok(next.map_or_else(Next::Wait, Next::HandOver))
    }

    // Silence ----------------------------------------------------------------

    fn talk<T>(
        &self,
        act: impl FnOnce(&mut std::collections::BTreeMap<AttemptId, Talk>) -> T,
    ) -> T {
        act(&mut self.talk.lock().unwrap_or_else(PoisonError::into_inner))
    }

    pub(crate) fn listen(&self, attempt: &AttemptId, now: jiff::Timestamp) {
        let talk = Talk {
            doing: Doing::Working,
            heard: now,
            told: false,
        };
        self.talk(|all| all.insert(attempt.clone(), talk));
    }

    pub(crate) fn stop_listening(&self, attempt: &AttemptId) {
        self.talk(|all| all.remove(attempt));
    }

    /// Notes that an agent's program did something. It costs next to nothing, so
    /// call it for every message.
    pub fn heard(&self, attempt: &AttemptId, doing: Doing, now: jiff::Timestamp) {
        self.talk(|all| {
            if let Some(talk) = all.get_mut(attempt) {
                *talk = Talk {
                    doing,
                    heard: now.max(talk.heard),
                    told: false,
                };
            }
        });
    }

    /// The agents that were asked something and say nothing. The first time for
    /// each, it is put into the history as well. Call it every few seconds.
    pub fn silent(
        &self,
        project: &mut ProjectStore,
        now: jiff::Timestamp,
    ) -> Result<Vec<Silent>, CrewError> {
        let quiet: Vec<(AttemptId, jiff::Timestamp, bool)> = self.talk(|all| {
            all.iter()
                .filter(|(_, t)| t.doing == Doing::Working)
                .map(|(id, t)| (id.clone(), t.heard, t.told))
                .collect()
        });
        let mut found = Vec::new();
        let mut tell = Vec::new();
        for (attempt, since, told) in quiet {
            let row = self.attempt(&attempt)?;
            let limit = self.run(&row.attempt.run_id)?.limits.silent;
            if crate::models::after(since, limit) > now {
                continue;
            }
            if !told {
                tell.push((row, limit));
            }
            found.push(Silent { attempt, since });
        }
        if tell.is_empty() {
            return Ok(found);
        }
        self.book.change(|page| {
            for (row, limit) in &tell {
                let model = row.model.as_ref().map(ToString::to_string);
                let problem = Problem {
                    kind: ProblemKind::Other,
                    message: format!(
                        "{} has said nothing for {} seconds. It may be slow, or at a limit that it does not report. Wait, or stop it.",
                        model.as_deref().unwrap_or("This agent"),
                        limit.as_secs()
                    ),
                };
                let body = Body::ProblemReported(ProblemReported {
                    problem,
                    retrying: false,
                });
                self.say(page, self.about(&row.attempt), body, now)?;
            }
            Ok(())
        })?;
        self.talk(|all| {
            for (row, _) in &tell {
                if let Some(talk) = all.get_mut(&row.attempt.id) {
                    talk.told = true;
                }
            }
        });
        self.deliver(project)?;
        Ok(found)
    }

    /// Whether a silent agent is at a usage limit, by what its program wrote to its
    /// log since the prompt began. Some programs say it nowhere else. Then end the
    /// program and call [`Crew::refused`].
    pub fn limit_behind(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        log: &str,
        now: jiff::Timestamp,
    ) -> Result<Option<Refusal>, CrewError> {
        let silent = self.silent(project, now)?;
        Ok(silent
            .iter()
            .any(|s| s.attempt == *attempt)
            .then(|| limit_in_log(log, now))
            .flatten())
    }

    // Handing over -----------------------------------------------------------

    /// Keeps what an agent told the crew, for whoever takes its task over.
    pub(crate) fn note_said(
        &self,
        page: &Page,
        run: &RunId,
        agent: &AgentId,
        text: &str,
    ) -> Result<(), CrewError> {
        let row = running(page, run)?
            .into_iter()
            .find(|r| r.attempt.agent_id == *agent);
        let Some(mut row) = row else { return Ok(()) };
        // What a helper says is about its agent's task.
        if let Some(parent) = &row.attempt.helps {
            row = page.attempt(parent)?;
        }
        row.said.push(short(text));
        let extra = row.said.len().saturating_sub(SAID);
        row.said.drain(..extra);
        page.save_attempt(&self.project, &row)
    }

    /// Writes down what the agent of a new attempt has to know of the one before.
    /// The conversation itself is not part of it.
    pub(crate) fn hand_over(
        &self,
        project: &ProjectStore,
        row: &mut AttemptRow,
        from: &AttemptRow,
    ) -> Result<(), CrewError> {
        row.said.clone_from(&from.said);
        row.results.clone_from(&from.results);
        let base = self.tree(from.base.as_ref())?;
        let work = self.tree(from.work.as_ref())?;
        let files = self.diffs(&base, &work)?;
        let mut listed: Vec<String> = files
            .iter()
            .take(FILES)
            .map(|f| changed(f, &base, &work))
            .collect();
        if files.len() > FILES {
            listed.push(format!("and {} more", files.len() - FILES));
        }
        let task = self.task(project, &row.attempt.task_id)?;
        let mut text = format!(
            "You take over a task that another agent began. You do not get its conversation, only this.\n\n# {}\n",
            task.title
        );
        if !task.detail.trim().is_empty() {
            text += &format!("\n{}\n", task.detail.trim());
        }
        let mut part = |title: &str, lines: Vec<String>, none: &str| {
            text += &format!("\n## {title}\n\n");
            if lines.is_empty() && !none.is_empty() {
                text += &format!("{none}\n");
            }
            for line in lines {
                text += &format!("- {}\n", line.replace('\n', "\n  "));
            }
        };
        let conditions = task.done_when.iter().map(|c| c.text.clone()).collect();
        part("Done when", conditions, "The task names no conditions.");
        let wanted = project.project().requirements.iter();
        let wanted = wanted.filter(|r| task.requirements.contains(&r.id));
        part(
            "Requirements",
            wanted.map(|r| r.text.clone()).collect(),
            "The task names none.",
        );
        let why = from.ended_because.iter().map(|w| short(w)).collect();
        part("Why it changed hands", why, "Nobody said.");
        part(
            "Said to the crew so far, the oldest first",
            row.said.clone(),
            "Nothing.",
        );
        part(
            "Files changed so far, which are in your folder",
            listed,
            "None.",
        );
        let results = row.results.iter().map(|r| {
            let how = if r.passed { "Passed" } else { "Failed" };
            format!("{how}: {} ({})", r.text, short(&r.evidence))
        });
        part(
            "Checks, as they last came out",
            results.collect(),
            "None were run.",
        );
        row.handover = Some(text);
        Ok(())
    }

    /// Shows the user what was sent, word for word.
    pub(crate) fn show_handover(
        &self,
        page: &Page,
        row: &AttemptRow,
        from: &AttemptRow,
        text: &str,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let context = Context {
            agent_id: Some(from.attempt.agent_id.clone()),
            task_id: Some(row.attempt.task_id.clone()),
            ..self.about_run(&row.attempt.run_id)
        };
        let body = Body::MessagePublic(MessagePublic {
            text: text.into(),
            to: Some(Asker::Agent {
                agent_id: row.attempt.agent_id.clone(),
            }),
        });
        self.say(page, context, body, now)
    }

    // Money ------------------------------------------------------------------

    /// What a run has used and may use, with what the user should know about it.
    pub fn spending(&self, run: &RunId) -> Result<Spending, CrewError> {
        self.book.read(|page| {
            let run = page.run(run)?;
            let Sums { all: used, reported } = page.used_by_run(&run.id)?;
            let mut notes = Vec::new();
            let paid = page.paid_by_key(&run.id)?;
            if !paid.is_empty() {
                notes.push(if run.without_cap {
                    format!(
                        "This run has no limit on money, as you agreed. Set a limit with {} too.",
                        paid.join(" and ")
                    )
                } else {
                    format!(
                        "Work in progress can pass the limit, because openform decides only when a prompt starts. Set a limit with {} too.",
                        paid.join(" and ")
                    )
                });
            }
            if used.cost_unknown > 0 {
                notes.push(format!(
                    "The cost of {} {} is unknown. {}",
                    used.cost_unknown,
                    if used.cost_unknown == 1 { "prompt" } else { "prompts" },
                    if run.without_cap {
                        "It is not in this sum unless a most was set aside."
                    } else {
                        "The most it can be is counted."
                    }
                ));
            }
            Ok(Spending {
                over: reported.over(&run.budget),
                used,
                budget: run.budget,
                notes,
            })
        })
    }
}

fn short(text: &str) -> String {
    let mut cut: String = text.trim().chars().take(LONGEST).collect();
    if cut.len() < text.trim().len() {
        cut.push('\u{2026}');
    }
    cut
}

fn changed(file: &FileChange, base: &Tree, work: &Tree) -> String {
    let has = |tree: &Tree| tree.keys().any(|p| p.as_str() == file.path);
    let how = match (has(base), has(work)) {
        (false, _) => "new",
        (_, false) => "removed",
        _ => "changed",
    };
    format!("{} ({how})", file.path)
}
