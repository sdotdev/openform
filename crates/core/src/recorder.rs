//! Keeps the history of each open project beside it, and passes on what is new.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use openform_contracts::event::{Context, Draft, Event, Source, StreamId};
use openform_contracts::id::{ProjectId, SessionId};
use openform_contracts::kinds::{Body, ChangedBy, ChangesSetAside, ProjectChanged};
use openform_contracts::project::Notice;
use openform_contracts::record::{RecordChange, RecordRef, Revision};
use openform_contracts::stream::Batch;

use crate::history::{History, HistoryError, Mode, Stream};
use crate::hold;
use crate::keep::Heedful;

/// More changes than this make several events, so that none grows too long.
const CHANGES_IN_ONE: usize = 500;
/// A feed only fails when the history cannot be read. Nothing new helps then.
const AFTER_A_FAILURE: Duration = Duration::from_secs(5);

/// The list of records is kept as a snapshot under this name.
const VIEW: &str = "records";
const VIEW_VERSION: u32 = 1;

type Listener = Arc<dyn Fn(Batch) + Send + Sync>;
/// One for each window that listens, by its name.
type Listeners = Arc<Mutex<BTreeMap<String, Listener>>>;

/// The histories, and whoever wants to hear of new events.
pub struct Histories {
    all: History,
    /// Opened when it is first needed.
    app: Mutex<Option<Arc<Stream>>>,
    listeners: Listeners,
    /// Whoever keeps a project in Git, to hear when an agent has done a piece of work.
    keepers: Arc<Mutex<HashMap<ProjectId, Heedful>>>,
}

impl Histories {
    pub fn new(all: History) -> Self {
        Self {
            all,
            app: Mutex::default(),
            listeners: Arc::default(),
            keepers: Arc::default(),
        }
    }

    pub fn listen(&self, name: &str, listener: Listener) {
        hold(&self.listeners).insert(name.into(), listener);
    }

    pub fn unlisten(&self, name: &str) {
        hold(&self.listeners).remove(name);
    }

    pub fn keep(&self, project: ProjectId, keeper: Heedful) {
        hold(&self.keepers).insert(project, keeper);
    }

    pub fn app(&self) -> Result<Arc<Stream>, HistoryError> {
        let mut app = hold(&self.app);
        if let Some(stream) = &*app {
            return Ok(stream.clone());
        }
        let stream = self.pass_on(self.all.app()?.stream)?;
        Ok(app.insert(stream).clone())
    }

    /// Gives the listener everything that is added from now on. What was there
    /// already, the screen reads itself.
    fn pass_on(&self, stream: Stream) -> Result<Arc<Stream>, HistoryError> {
        let mut feed = stream.follow(stream.head());
        let (listeners, keepers) = (self.listeners.clone(), self.keepers.clone());
        thread::Builder::new().name("feed".into()).spawn(move || {
            loop {
                match feed.next(Duration::from_secs(60 * 60)) {
                    Ok(Some(batch)) => {
                        let is_end = |e: &Event| matches!(e.known(), Some(Body::TurnEnded(_)));
                        if let StreamId::Project { project_id } = &batch.stream
                            && batch.events.iter().any(is_end)
                            && let Some(keeper) = hold(&keepers).get(project_id)
                        {
                            keeper.soon();
                        }
                        // Not held while they are told, so that one cannot stop another from listening.
                        let all: Vec<_> = hold(&listeners).values().cloned().collect();
                        for listener in all {
                            listener(batch.clone());
                        }
                    }
                    Ok(None) => {}
                    Err(HistoryError::Closed) => return,
                    Err(_) => thread::sleep(AFTER_A_FAILURE),
                }
            }
        })?;
        Ok(Arc::new(stream))
    }
}

/// What is known of changes from outside while an agent was at work.
#[derive(Default)]
pub struct Meanwhile {
    /// The sessions that were open. Empty when none was.
    pub during: Vec<SessionId>,
    pub set_aside: Vec<ChangesSetAside>,
}

/// Writes down what changes in one open project.
///
/// The project's folder is what counts, so a history that cannot be used never
/// stops a change. It is tried again each time, and the user is told once. What
/// the history missed is found by comparing it with the folder, so that also
/// survives a restart.
pub struct Recorder {
    id: ProjectId,
    mode: Mode,
    stream: Option<Arc<Stream>>,
    known: Known,
    /// What could not be saved yet. `known` counts it already.
    waiting: Vec<Draft>,
    untold: Vec<Notice>,
    failure: Option<HistoryError>,
    /// See [`Self::crew_tells`].
    to_come: Vec<RecordChange>,
}

/// Which records the project has, as far as the history says.
#[derive(Default)]
struct Known {
    /// Absent revisions are records that were removed.
    records: BTreeMap<RecordRef, Option<Revision>>,
    /// False when the history does not go back to a full list. A record that is
    /// not in `records` is then not known to be new.
    all: bool,
    /// Whether the history holds a full list to start from.
    saved: bool,
    /// The last event that it counts.
    at: u64,
}

impl Recorder {
    /// `to_come` is as in [`Self::crew_tells`].
    pub fn new(
        histories: &Histories,
        id: ProjectId,
        mode: Mode,
        now: Vec<RecordChange>,
        meanwhile: Meanwhile,
        to_come: Vec<RecordChange>,
    ) -> Self {
        let mut recorder = Self {
            id,
            mode,
            stream: None,
            known: Known::default(),
            waiting: vec![],
            untold: vec![],
            failure: None,
            to_come,
        };
        recorder.changed(histories, now, vec![], meanwhile);
        recorder
    }

    /// Whether it can go on when the project is opened again.
    pub fn suits(&self, id: &ProjectId, mode: Mode) -> bool {
        // A damaged one is repaired when it is opened afresh.
        let damaged = matches!(self.failure, Some(HistoryError::Damaged(_)));
        self.id == *id && self.mode == mode && !damaged
    }

    /// The history, which is opened now if that failed before.
    pub fn stream(&mut self, histories: &Histories) -> Result<Arc<Stream>, HistoryError> {
        if let Some(stream) = &self.stream {
            return Ok(stream.clone());
        }
        let opened = histories.all.project(&self.id, self.mode)?;
        if let Some(damage) = opened.damage {
            self.untold.push(Notice::HistoryRepaired {
                kept_at: damage.kept.display().to_string(),
                saved: damage.saved,
                lost: damage.lost,
            });
        }
        if opened.interrupted > 0 {
            self.untold.push(Notice::WorkInterrupted);
        }
        if self.mode == Mode::Write {
            self.known = Known::load(&opened.stream)?;
            for draft in &self.waiting {
                if let Body::ProjectChanged(changed) = &draft.body {
                    self.known.take(&changed.changes);
                }
            }
        }
        Ok(self
            .stream
            .insert(histories.pass_on(opened.stream)?)
            .clone())
    }

    /// The history, for work that must not happen unless it is recorded: starting
    /// an agent, or answering an approval. Refused while anything cannot be saved.
    pub fn for_work(&mut self, histories: &Histories) -> Result<Arc<Stream>, HistoryError> {
        if self.mode == Mode::Read {
            return Err(HistoryError::ReadOnly);
        }
        let stream = self.stream(histories)?;
        self.save(&stream)?;
        match stream.trouble() {
            Some(why) => Err(why),
            None => Ok(stream),
        }
    }

    /// Takes in what a crew has written into the history by itself, so that it is not
    /// written down once more as somebody else's.
    pub fn heed_the_crew(&mut self, histories: &Histories) {
        // When the history cannot be read, `changed` says so.
        let Ok(stream) = self.stream(histories) else {
            return;
        };
        if self.known.catch_up(&stream).is_ok() {
            for draft in &self.waiting {
                if let Body::ProjectChanged(changed) = &draft.body {
                    self.known.take(&changed.changes);
                }
            }
        }
    }

    /// What a crew has changed, and will write into the history itself. Each is left out
    /// of the comparison for as long as the project holds exactly that.
    pub fn crew_tells(&mut self, changes: Vec<RecordChange>) {
        self.to_come = changes;
    }

    /// The user has to know this too.
    pub fn tell(&mut self, notices: Vec<Notice>) {
        self.untold.extend(notices);
    }

    /// Records what is different in the project's folder, which now holds `now`.
    /// All that the user did not do here was done by someone else.
    pub fn changed(
        &mut self,
        histories: &Histories,
        now: Vec<RecordChange>,
        by_user: Vec<RecordChange>,
        meanwhile: Meanwhile,
    ) {
        let stream = self.stream(histories);
        if self.mode == Mode::Read {
            // The window that may write records it.
            return self.heed(stream.map(drop));
        }
        if stream.is_ok() {
            self.known.take(&by_user);
            let outside = self.known.replace(now, &self.to_come);
            self.note(ChangedBy::Outside, &outside, &meanwhile.during);
        }
        for aside in meanwhile.set_aside {
            self.wait(Body::ChangesSetAside(aside));
        }
        self.note(ChangedBy::User, &by_user, &[]);
        let saved = stream.and_then(|stream| self.save(&stream));
        self.heed(saved);
    }

    fn note(&mut self, by: ChangedBy, changes: &[RecordChange], during: &[SessionId]) {
        for changes in changes.chunks(CHANGES_IN_ONE) {
            self.wait(Body::ProjectChanged(ProjectChanged {
                by: by.clone(),
                changes: changes.to_vec(),
                during: during.to_vec(),
            }));
        }
    }

    fn wait(&mut self, body: Body) {
        let context = Context {
            project_id: Some(self.id.clone()),
            ..Context::default()
        };
        let now = jiff::Timestamp::now();
        self.waiting
            .push(Draft::new(Source::Live, now, context, body));
    }

    fn save(&mut self, stream: &Stream) -> Result<(), HistoryError> {
        if !self.waiting.is_empty() {
            let saved = stream.add_as_core(self.waiting.clone());
            if matches!(saved, Ok(_) | Err(HistoryError::Invalid(_))) {
                // One that can never be saved must not hold up the rest for good.
                self.waiting.clear();
            }
            saved?;
        }
        if !self.known.saved {
            // From here on, anything that the history misses can be noticed.
            self.known.save(stream)?;
        }
        Ok(())
    }

    /// Saves what can be saved, so that the next opening is quick.
    pub fn close(mut self) {
        if let Some(stream) = self.stream.clone()
            && self.mode == Mode::Write
            && self.save(&stream).is_ok()
        {
            // Without it, more of the history is read next time.
            let _ = self.known.save(&stream);
        }
    }

    /// What the user has not been told yet. Each thing is given once.
    pub fn untold(&mut self) -> Vec<Notice> {
        std::mem::take(&mut self.untold)
    }

    fn heed(&mut self, result: Result<(), HistoryError>) {
        let failure = result.err();
        if let Some(why) = &failure
            && self.failure.is_none()
        {
            self.untold.push(Notice::HistoryFailed {
                why: format!("{why} {}", why.next_step()),
            });
        }
        self.failure = failure;
    }
}

impl Known {
    fn load(stream: &Stream) -> Result<Self, HistoryError> {
        let mut known = Self::default();
        if let Some((at, records)) = stream.snapshot(VIEW, VIEW_VERSION)?
            && let Ok(records) = serde_json::from_value::<Vec<RecordChange>>(records)
        {
            known.take(&records);
            (known.all, known.saved) = (true, true);
            known.at = at;
        }
        known.catch_up(stream)?;
        Ok(known)
    }

    /// Takes in what the history has beyond this.
    fn catch_up(&mut self, stream: &Stream) -> Result<(), HistoryError> {
        loop {
            let batch = stream.read(self.at)?;
            let Some(last) = batch.events.last() else {
                return Ok(());
            };
            self.at = last.sequence;
            for event in &batch.events {
                if let Some(Body::ProjectChanged(changed)) = event.known() {
                    self.take(&changed.changes);
                }
            }
        }
    }

    /// Call it only when the history holds everything that this counts.
    fn save(&mut self, stream: &Stream) -> Result<(), HistoryError> {
        let records: Vec<RecordChange> = self
            .records
            .iter()
            .map(|(target, revision)| RecordChange {
                target: target.clone(),
                revision: revision.clone(),
            })
            .collect();
        let records =
            serde_json::to_value(records).map_err(|e| HistoryError::Invalid(e.to_string()))?;
        stream.save_snapshot(VIEW, VIEW_VERSION, stream.head(), &records)?;
        self.saved = true;
        Ok(())
    }

    fn take(&mut self, changes: &[RecordChange]) {
        for change in changes {
            self.records
                .insert(change.target.clone(), change.revision.clone());
        }
    }

    /// Takes the whole list as it is now, and says what was different. What is `to_come`
    /// stays as it was known, so that it is found later if nobody tells it.
    fn replace(&mut self, now: Vec<RecordChange>, to_come: &[RecordChange]) -> Vec<RecordChange> {
        let mut now: BTreeMap<_, _> = now.into_iter().map(|c| (c.target, c.revision)).collect();
        for change in to_come {
            if now.get(&change.target).cloned().flatten() != change.revision {
                continue;
            }
            match self.records.get(&change.target) {
                Some(known) => now.insert(change.target.clone(), known.clone()),
                None => now.remove(&change.target),
            };
        }
        for target in self.records.keys() {
            now.entry(target.clone()).or_insert(None);
        }
        let changes = now
            .iter()
            .filter(|(target, revision)| match self.records.get(target) {
                Some(known) => known != *revision,
                None => self.all,
            })
            .map(|(target, revision)| RecordChange {
                target: target.clone(),
                revision: revision.clone(),
            })
            .collect();
        now.retain(|_, revision| revision.is_some());
        (self.records, self.all) = (now, true);
        changes
    }
}

#[cfg(test)]
mod tests;
