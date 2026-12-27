//! Takes a request from the screen and always gives a reply.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use base64::prelude::*;
use openform_contracts::artifact::Content;
use openform_contracts::command::{
    About, Answer, Changed, Command, CommandError, CommandResult, ErrorCode, Read, Reply, Request,
    SavedResult,
};
use openform_contracts::event::{EVENT_SCHEMA_VERSION, StreamId};
use openform_contracts::id::{CommandId, ProjectId};
use openform_contracts::kinds::ChangedBy;
use openform_contracts::project::{Access, Notice, PROJECT_SCHEMA_VERSION};
use openform_contracts::stream::Batch;

use crate::error::ProjectError;
use crate::history::{History, Mode, Stream};
use crate::hold;
use crate::recorder::{Histories, Recorder};
use crate::registry::Registry;
use crate::store::ProjectStore;
use crate::units;

/// How many replies are kept for a retry. A retry follows within seconds.
const REMEMBERED: usize = 64;

pub struct Core {
    registry: Registry,
    histories: Histories,
    open: Mutex<HashMap<ProjectId, OpenProject>>,
    replies: Mutex<Replies>,
}

struct OpenProject {
    store: ProjectStore,
    recorder: Recorder,
}

#[derive(Default)]
struct Replies {
    by_id: HashMap<CommandId, Arc<OnceLock<Reply>>>,
    order: VecDeque<CommandId>,
}

impl Core {
    /// `app_data` is openform's own folder on this computer.
    pub fn new(app_data: PathBuf) -> Self {
        Self {
            registry: Registry::new(&app_data),
            histories: Histories::new(History::new(&app_data)),
            open: Mutex::default(),
            replies: Mutex::default(),
        }
    }

    /// Hears of every new event and every piece of text on its way, in batches,
    /// for the app and for each open project. A new listener takes the place of
    /// the old one.
    ///
    /// Listen before reading events. Then nothing can be missed in between.
    pub fn listen(&self, listener: impl Fn(Batch) + Send + Sync + 'static) {
        self.histories.listen(Arc::new(listener));
    }

    /// The history of an open project, for work that must not happen unless it is
    /// recorded. Ask before starting an agent and before answering an approval, and
    /// do neither when this fails. The user can still edit the project then.
    pub fn history_for_work(&self, id: &ProjectId) -> Result<Arc<Stream>, CommandError> {
        let mut all = hold(&self.open);
        let OpenProject { store, recorder } = all.get_mut(id).ok_or_else(not_open)?;
        if let Access::ReadOnly { why } = store.access() {
            return Err(ProjectError::ReadOnly(why.clone()).into());
        }
        Ok(recorder.for_work(&self.histories)?)
    }

    /// Runs a command once. A second request with the same `command_id` waits
    /// for the first and gets its reply. May take a while, so never call it on
    /// the thread that draws the window.
    pub fn handle(&self, request: Request) -> Reply {
        let Request {
            command_id,
            command,
        } = request;
        let reply = {
            let mut replies = hold(&self.replies);
            if let Some(reply) = replies.by_id.get(&command_id) {
                reply.clone()
            } else {
                if replies.order.len() == REMEMBERED
                    && let Some(oldest) = replies.order.pop_front()
                {
                    replies.by_id.remove(&oldest);
                }
                replies.order.push_back(command_id.clone());
                replies.by_id.entry(command_id.clone()).or_default().clone()
            }
        };
        reply
            .get_or_init(|| Reply {
                command_id,
                result: match self.run(command) {
                    Ok(answer) => CommandResult::Done { answer },
                    Err(error) => CommandResult::Failed { error },
                },
            })
            .clone()
    }

    fn run(&self, command: Command) -> Result<Answer, CommandError> {
        match command {
            Command::About => Ok(Answer::About(About {
                version: env!("CARGO_PKG_VERSION").into(),
                project_schema: PROJECT_SCHEMA_VERSION,
                event_schema: EVENT_SCHEMA_VERSION,
            })),
            Command::CreateProject { folder, name } => self.opened(full_path(&folder)?, |f| {
                ProjectStore::create(f, &name, jiff::Timestamp::now())
            }),
            Command::OpenProject { folder } => self.open(full_path(&folder)?),
            Command::ChangeProject { project_id, edits } => {
                // Agents do not come this way, so this is the user.
                self.with(&project_id, |store| {
                    store.change(&edits, &ChangedBy::User).map(Answer::Changed)
                })
            }
            Command::ReadRecords {
                project_id,
                targets,
            } => self.with(&project_id, |store| {
                store.read(&targets).map(Answer::Records)
            }),
            Command::MakeIndependent { project_id } => self.make_independent(&project_id),
            Command::CloseProject { project_id } => {
                let mut all = hold(&self.open);
                let closed = all.remove(&project_id).ok_or_else(not_open)?;
                closed.recorder.close();
                Ok(Answer::Done)
            }
            Command::LookUpSources {
                project_id,
                sources,
            } => self.with(&project_id, |store| {
                store.look_up_sources(&sources).map(Answer::Sources)
            }),
            Command::SaveResult { project_id, result } => self.with(&project_id, |store| {
                store
                    .save_result(*result, &ChangedBy::User, jiff::Timestamp::now())
                    .map(Answer::Saved)
            }),
            Command::RestoreResult { project_id, result } => self.with(&project_id, |store| {
                store
                    .restore_result(&result, &ChangedBy::User, jiff::Timestamp::now())
                    .map(Answer::Saved)
            }),
            Command::ReadResult {
                project_id,
                result,
                path,
            } => self.with(&project_id, |store| {
                let bytes = store.read_result(&result, &path)?;
                Ok(Answer::File(content(bytes)))
            }),
            Command::CompareResults {
                project_id,
                artifact_id,
                one,
                two,
            } => self.with(&project_id, |store| {
                store
                    .compare_results(&artifact_id, one, two)
                    .map(Answer::Comparison)
            }),
            Command::ReadLinks { project_id, result } => self.with(&project_id, |store| {
                store.links_of_result(&result).map(Answer::Links)
            }),
            Command::ListOutOfDate { project_id } => self.with(&project_id, |store| {
                store.out_of_date().map(Answer::OutOfDate)
            }),
            Command::WeighProject { project_id } => self.with(&project_id, |store| {
                store.weigh().map(|report| Answer::Weight(Box::new(report)))
            }),
            Command::Convert { number, unit, to } => units::to_stored(number, &unit, to)
                .map(Answer::Number)
                .map_err(|why| ProjectError::Invalid(why.to_string()).into()),
            Command::ReadBuying { project_id } => self.with(&project_id, |store| {
                store
                    .read_buying(today())
                    .map(|buying| Answer::Buying(Box::new(buying)))
            }),
            Command::SaveBuying {
                project_id,
                list,
                based_on,
            } => self.with(&project_id, |store| {
                store
                    .save_buying(&list, based_on.as_ref(), today())
                    .map(|buying| Answer::Buying(Box::new(buying)))
            }),
            Command::ReadShapes { project_id } => {
                self.with(&project_id, |store| store.read_shapes().map(Answer::Shapes))
            }
            Command::ReadEvents { stream, after } => self.read_events(&stream, after),
            Command::Connect { .. }
            | Command::StartSession { .. }
            | Command::ResumeSession { .. }
            | Command::Prompt { .. }
            | Command::Answer { .. }
            | Command::Stop { .. } => Err(CommandError {
                code: ErrorCode::NotSupported,
                message: "This version of openform cannot do that yet.".into(),
                next_step: "Update openform when a newer version is out.".into(),
                conflicts: vec![],
            }),
        }
    }

    fn open(&self, folder: &Path) -> Result<Answer, CommandError> {
        let mut all = hold(&self.open);
        let real = std::fs::canonicalize(folder).ok();
        let here = all.iter().find_map(|(id, OpenProject { store, .. })| {
            let same = store.root() == folder
                || (real.is_some() && std::fs::canonicalize(store.root()).ok() == real);
            same.then(|| id.clone())
        });
        // Opening it again here reads it afresh. Our own lock would be in the way.
        let mut old = here.and_then(|id| all.remove(&id));
        if let Some(old) = &mut old {
            old.store.let_go();
        }
        let opened = ProjectStore::open(folder)
            .map_err(CommandError::from)
            .and_then(|(store, notices)| self.keep(&mut all, store, notices, &mut old));
        // A mistake in one file must not close what the user has open.
        if let Some(mut old) = old {
            old.store.hold_again();
            all.insert(old.store.project().manifest.id.clone(), old);
        }
        opened
    }

    fn read_events(&self, stream: &StreamId, after: u64) -> Result<Answer, CommandError> {
        let history = match stream {
            StreamId::App => self.histories.app()?,
            StreamId::Project { project_id } => hold(&self.open)
                .get_mut(project_id)
                .ok_or_else(not_open)?
                .recorder
                .stream(&self.histories)?,
        };
        // Other commands need not wait while it reads.
        Ok(Answer::Events(history.read(after)?))
    }

    fn opened(
        &self,
        folder: &Path,
        open: impl FnOnce(&Path) -> Result<(ProjectStore, Vec<Notice>), ProjectError>,
    ) -> Result<Answer, CommandError> {
        let mut all = hold(&self.open);
        let (store, notices) = open(folder)?;
        self.keep(&mut all, store, notices, &mut None)
    }

    /// Takes `old`, the same folder as it was open before, unless this fails.
    fn keep(
        &self,
        all: &mut HashMap<ProjectId, OpenProject>,
        store: ProjectStore,
        mut notices: Vec<Notice>,
        old: &mut Option<OpenProject>,
    ) -> Result<Answer, CommandError> {
        let id = store.project().manifest.id.clone();
        if all.contains_key(&id) {
            return Err(ProjectError::Invalid(
                "a copy of this project is open here. Close that one first, then open this one"
                    .into(),
            )
            .into());
        }
        match self.registry.seen(&id, store.root()) {
            Ok(notice) => notices.extend(notice),
            Err(error) => notices.push(Notice::CopyCheckFailed {
                why: error.to_string(),
            }),
        }
        let mode = match store.access() {
            Access::ReadWrite => Mode::Write,
            Access::ReadOnly { .. } => Mode::Read,
        };
        let old = old.take().map(|mut old| {
            notices.extend(old.store.untold());
            old.recorder
        });
        let now = store.revisions();
        let recorder = match old {
            // Whatever works in this project goes on with the same history.
            Some(mut recorder) if recorder.suits(&id, mode) => {
                recorder.changed(&self.histories, now, vec![]);
                recorder
            }
            old => {
                if let Some(old) = old {
                    old.close();
                }
                Recorder::new(&self.histories, id.clone(), mode, now)
            }
        };
        Ok(insert(all, id, store, recorder, notices))
    }

    fn with(
        &self,
        id: &ProjectId,
        act: impl FnOnce(&mut ProjectStore) -> Result<Answer, ProjectError>,
    ) -> Result<Answer, CommandError> {
        let mut all = hold(&self.open);
        let OpenProject { store, recorder } = all.get_mut(id).ok_or_else(not_open)?;
        let mut result = act(store);
        // Also when it was refused, because it may have noticed someone else's work.
        let by_user = match &result {
            Ok(Answer::Changed(changed) | Answer::Saved(SavedResult { changed, .. })) => {
                changed.changes.clone()
            }
            _ => vec![],
        };
        // Another window may have taken over, and then it does the recording.
        if *store.access() == Access::ReadWrite {
            recorder.changed(&self.histories, store.revisions(), by_user);
        }
        if let Ok(
            Answer::Changed(Changed { notices, .. })
            | Answer::Saved(SavedResult {
                changed: Changed { notices, .. },
                ..
            })
            | Answer::Records(Read { notices, .. }),
        ) = &mut result
        {
            notices.extend(recorder.untold());
        }
        Ok(result?)
    }

    fn make_independent(&self, old: &ProjectId) -> Result<Answer, CommandError> {
        let mut all = hold(&self.open);
        let store = &mut all.get_mut(old).ok_or_else(not_open)?.store;
        let new = store.make_independent()?;
        let notices = match self.registry.renamed(old, &new, store.root()) {
            Ok(()) => vec![],
            Err(error) => vec![Notice::CopyCheckFailed {
                why: error.to_string(),
            }],
        };
        let OpenProject { store, recorder } = all.remove(old).ok_or_else(not_open)?;
        recorder.close();
        let recorder = Recorder::new(&self.histories, new.clone(), Mode::Write, store.revisions());
        Ok(insert(&mut all, new, store, recorder, notices))
    }
}

/// As text when it is text, because that is shorter and can be read.
/// The day by the clock of the world, which is near enough to say a price is old.
fn today() -> jiff::civil::Date {
    jiff::tz::TimeZone::UTC
        .to_datetime(jiff::Timestamp::now())
        .date()
}

fn content(bytes: Vec<u8>) -> Content {
    String::from_utf8(bytes)
        .map(Content::Text)
        .unwrap_or_else(|e| Content::Base64(BASE64_STANDARD.encode(e.as_bytes())))
}

fn insert(
    all: &mut HashMap<ProjectId, OpenProject>,
    id: ProjectId,
    store: ProjectStore,
    mut recorder: Recorder,
    mut notices: Vec<Notice>,
) -> Answer {
    notices.extend(recorder.untold());
    let view = store.view(notices);
    all.insert(id, OpenProject { store, recorder });
    Answer::Project(Box::new(view))
}

/// Only a full path means the same thing in every window.
fn full_path(folder: &str) -> Result<&Path, ProjectError> {
    let folder = Path::new(folder);
    if folder.is_absolute() {
        Ok(folder)
    } else {
        Err(ProjectError::Invalid(
            "the folder must be given as a full path".into(),
        ))
    }
}

fn not_open() -> CommandError {
    CommandError {
        code: ErrorCode::NotFound,
        message: "That project is not open.".into(),
        next_step: "Open it, then try again.".into(),
        conflicts: vec![],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::folder::tests::{copy, fixture};
    use openform_contracts::command::Reply;
    use openform_contracts::project::OpenedProject;
    use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
    use std::fs;
    use tempfile::TempDir;

    fn ask(core: &Core, command: Command) -> Result<Answer, CommandError> {
        let command_id = CommandId::new();
        let reply = core.handle(Request {
            command_id: command_id.clone(),
            command,
        });
        assert_eq!(reply.command_id, command_id);
        match reply.result {
            CommandResult::Done { answer } => Ok(answer),
            CommandResult::Failed { error } => Err(error),
        }
    }

    fn opened(core: &Core, command: Command) -> OpenedProject {
        match ask(core, command) {
            Ok(Answer::Project(opened)) => *opened,
            other => panic!("{other:?}"),
        }
    }

    fn create(folder: &Path) -> Command {
        Command::CreateProject {
            folder: folder.to_str().unwrap().into(),
            name: "Arm".into(),
        }
    }

    fn open(folder: &Path) -> Command {
        Command::OpenProject {
            folder: folder.to_str().unwrap().into(),
        }
    }

    #[test]
    fn a_retry_runs_once_and_gets_the_same_reply() {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let request = Request {
            command_id: CommandId::new(),
            command: create(&dir.path().join("arm")),
        };
        // At the same time, as after a reply that was slow rather than lost.
        let replies: Vec<Reply> = std::thread::scope(|s| {
            let all: Vec<_> = (0..8)
                .map(|_| s.spawn(|| core.handle(request.clone())))
                .collect();
            all.into_iter().map(|t| t.join().unwrap()).collect()
        });
        assert!(
            matches!(replies[0].result, CommandResult::Done { .. }),
            "{replies:?}"
        );
        assert!(replies.iter().all(|r| *r == replies[0]));
        // The same command with a new id really runs again, and is refused.
        let error = ask(&core, request.command).unwrap_err();
        assert_eq!(error.code, ErrorCode::AlreadyExists);
        // The project that is open stays open.
        let CommandResult::Done {
            answer: Answer::Project(first),
        } = &replies[0].result
        else {
            panic!("{replies:?}")
        };
        let read = Command::ReadRecords {
            project_id: first.project.manifest.id.clone(),
            targets: vec![RecordRef::Brief],
        };
        ask(&core, read).unwrap();
    }

    /// What the twin does: it saves a report, and reads the hex of a firmware.
    #[test]
    fn results_and_figures_can_be_asked_for() {
        use openform_contracts::artifact::{ArtifactKind, ArtifactRef, NewFile, NewResult};
        use openform_contracts::value::Unit;
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let project = opened(&core, create(&dir.path().join("arm"))).project;
        let project_id = project.manifest.id;
        let file = |name: &str, content| NewFile {
            path: name.parse().unwrap(),
            content,
        };
        let (text, bytes) = (
            Content::Text(":00000001FF\n".into()),
            Content::Base64("/w==".into()),
        );
        let result = NewResult {
            id: "hex".parse().unwrap(),
            name: "Firmware".into(),
            kind: ArtifactKind::Firmware,
            about: None,
            tool: None,
            sources: vec![],
            files: vec![
                file("out/a.hex", text.clone()),
                file("out/b", bytes.clone()),
            ],
        };
        let save = Command::SaveResult {
            project_id: project_id.clone(),
            result: Box::new(result),
        };
        let Answer::Saved(saved) = ask(&core, save).unwrap() else {
            panic!("it was not saved");
        };
        let at = ArtifactRef {
            artifact_id: "hex".parse().unwrap(),
            version: 1,
        };
        assert_eq!(saved.result, at);
        for (path, content) in [("out/a.hex", text), ("out/b", bytes)] {
            let read = Command::ReadResult {
                project_id: project_id.clone(),
                result: at.clone(),
                path: path.parse().unwrap(),
            };
            assert_eq!(ask(&core, read).unwrap(), Answer::File(content));
        }
        let list = Command::ListOutOfDate {
            project_id: project_id.clone(),
        };
        assert_eq!(ask(&core, list).unwrap(), Answer::OutOfDate(vec![]));
        let weigh = Command::WeighProject { project_id };
        assert!(matches!(ask(&core, weigh).unwrap(), Answer::Weight(_)));
        let convert = |unit: &str| {
            ask(
                &core,
                Command::Convert {
                    number: 2.0,
                    unit: unit.into(),
                    to: Unit::Millimetre,
                },
            )
        };
        assert_eq!(convert("in").unwrap(), Answer::Number(50.8));
        assert_eq!(convert("kg").unwrap_err().code, ErrorCode::Invalid);
    }

    #[test]
    fn only_so_many_replies_are_kept() {
        let core = Core::new(TempDir::new().unwrap().path().into());
        for _ in 0..REMEMBERED * 2 {
            ask(&core, Command::About).unwrap();
        }
        assert_eq!(hold(&core.replies).by_id.len(), REMEMBERED);
    }

    #[test]
    fn a_project_from_start_to_finish() {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let arm = opened(&core, create(&dir.path().join("arm")));
        let project_id = arm.project.manifest.id.clone();
        assert_eq!(
            (arm.access, arm.notices),
            (openform_contracts::project::Access::ReadWrite, vec![])
        );

        let edits = vec![Edit::Write {
            based_on: arm
                .revisions
                .iter()
                .find(|r| r.target == RecordRef::Brief)
                .unwrap()
                .revision
                .clone(),
            record: Box::new(ProjectRecord::Brief("Lift it".into())),
        }];
        let change = |edits| Command::ChangeProject {
            project_id: project_id.clone(),
            edits,
        };
        assert!(matches!(
            ask(&core, change(edits.clone())),
            Ok(Answer::Changed(_))
        ));
        let error = ask(&core, change(edits)).unwrap_err();
        assert_eq!(
            (error.code, error.conflicts.len()),
            (ErrorCode::Conflict, 1)
        );

        // Opening it again in the same window reads it afresh, and stays writable.
        let again = opened(&core, open(&dir.path().join("arm")));
        assert_eq!(again.project.brief, "Lift it");
        assert_eq!(again.access, openform_contracts::project::Access::ReadWrite);

        // A slip in a text editor does not close it, and it keeps its lock.
        let lid = dir.path().join("arm/parts/lid.json");
        fs::create_dir_all(lid.parent().unwrap()).unwrap();
        fs::write(&lid, "{ oops").unwrap();
        let error = ask(&core, open(&dir.path().join("arm"))).unwrap_err();
        assert!(error.message.contains("lid.json"), "{}", error.message);
        let (other, _) = ProjectStore::open(&dir.path().join("arm")).unwrap_or_else(|_| {
            fs::remove_file(&lid).unwrap();
            ProjectStore::open(&dir.path().join("arm")).unwrap()
        });
        assert!(matches!(
            other.view(vec![]).access,
            openform_contracts::project::Access::ReadOnly { .. }
        ));
        let read = Command::ReadRecords {
            project_id: project_id.clone(),
            targets: vec![RecordRef::Brief],
        };
        assert!(matches!(ask(&core, read), Ok(Answer::Records(r)) if r.records.len() == 1));

        let close = || Command::CloseProject {
            project_id: project_id.clone(),
        };
        assert_eq!(ask(&core, close()), Ok(Answer::Done));
        assert_eq!(ask(&core, close()).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(
            ask(
                &core,
                Command::Connect {
                    provider: "x".into()
                }
            )
            .unwrap_err()
            .code,
            ErrorCode::NotSupported
        );
        assert_eq!(
            ask(&core, open(Path::new("arm"))).unwrap_err().code,
            ErrorCode::Invalid
        );
    }

    #[test]
    fn a_copy_is_noticed_until_it_gets_its_own_id_and_a_move_only_once() {
        let dir = TempDir::new().unwrap();
        let (one, two, three) = (
            dir.path().join("one"),
            dir.path().join("two"),
            dir.path().join("three"),
        );
        let core = Core::new(dir.path().join("data"));
        let id = opened(&core, create(&one)).project.manifest.id;
        copy(&one, &two);
        // Both at once would mix their histories.
        assert_eq!(ask(&core, open(&two)).unwrap_err().code, ErrorCode::Invalid);
        ask(
            &core,
            Command::CloseProject {
                project_id: id.clone(),
            },
        )
        .unwrap();

        let other = one.display().to_string();
        for _ in 0..2 {
            assert_eq!(
                opened(&core, open(&two)).notices,
                [Notice::Copied {
                    other: other.clone()
                }]
            );
        }
        let new = opened(
            &core,
            Command::MakeIndependent {
                project_id: id.clone(),
            },
        )
        .project
        .manifest
        .id;
        assert_ne!(new, id);
        for folder in [&one, &two] {
            assert_eq!(opened(&core, open(folder)).notices, [], "{folder:?}");
        }
        ask(&core, Command::CloseProject { project_id: new }).unwrap();

        fs::rename(&two, &three).unwrap();
        // The list outlives the window.
        let core = Core::new(dir.path().join("data"));
        let from = two.display().to_string();
        assert_eq!(
            opened(&core, open(&three)).notices,
            [Notice::Moved { from }]
        );
        assert_eq!(opened(&core, open(&three)).notices, []);
    }

    #[test]
    fn a_file_comes_as_text_only_when_it_is_text() {
        assert_eq!(
            content(b":00000001FF\n".to_vec()),
            Content::Text(":00000001FF\n".into())
        );
        assert_eq!(content(vec![0xff]), Content::Base64("/w==".into()));
    }

    /// What the Run panel asks for.
    #[test]
    fn firmware_and_shapes_can_be_asked_for() {
        let dir = TempDir::new().unwrap();
        let arm = dir.path().join("arm");
        copy(&fixture("v2"), &arm);
        let core = Core::new(dir.path().join("data"));
        let project = opened(&core, open(&arm)).project;
        let project_id = project.manifest.id;
        for board in &project.simulations[0].boards {
            let result = board.firmware.clone();
            let mut all = project.artifacts.iter();
            let firmware = all.find(|a| a.id == result.artifact_id).unwrap();
            let read = Command::ReadResult {
                project_id: project_id.clone(),
                path: firmware.versions[result.version as usize - 1].files[0]
                    .path
                    .clone(),
                result,
            };
            let Ok(Answer::File(Content::Text(hex))) = ask(&core, read) else {
                panic!("no text");
            };
            assert!(hex.starts_with(':') && hex.trim_end().ends_with(":00000001FF"));
        }
        let shapes = Command::ReadShapes { project_id };
        assert_eq!(ask(&core, shapes), Ok(Answer::Shapes(vec![])));
    }

    #[test]
    fn a_broken_list_of_projects_stops_nothing() {
        let dir = TempDir::new().unwrap();
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        fs::write(data.join("projects.json"), "{ half").unwrap();
        let arm = dir.path().join("arm");
        assert_eq!(opened(&Core::new(data), create(&arm)).notices, []);
        // Where openform's own folder should be, there is a file.
        fs::write(dir.path().join("file"), "").unwrap();
        let notices = opened(&Core::new(dir.path().join("file")), open(&arm)).notices;
        assert!(
            matches!(
                &notices[..],
                [Notice::CopyCheckFailed { .. }, Notice::HistoryFailed { .. }]
            ),
            "{notices:?}"
        );
    }
}
