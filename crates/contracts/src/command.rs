//! What the screen can ask for, and what it gets back.
//!
//! Every command has a time limit. When no reply comes in time, the screen says
//! so, and may send the same `command_id` again: the core runs it once and
//! gives the first answer again.
//!
//! For `prompt` and `answer` this also holds after openform restarts, because a
//! prompt sent twice costs money and does the work twice. Package 1.2 saves
//! their ids before they run. The others are safe to run again after a restart:
//! `change_project` is refused, since its records have moved on.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::agent_list::{AgentFrom, AgentList, DescribedAgent};
use crate::artifact::{
    ArtifactRef, ArtifactVersion, Comparison, Content, Links, NewResult, OutOfDate, PartShape,
    SourceAt, SourceRef,
};
use crate::board::{BoardPort, BoardSaid, BoardWritten};
use crate::brand::{Brand, BrandFile};
use crate::browse::{FolderList, ProjectFile};
use crate::buying::{Buying, BuyingList, OffersTaken};
use crate::connection::{ConnectionChoice, ConnectionSetup, TypedKey};
use crate::engine::Engines;
use crate::event::StreamId;
use crate::firmware::{BuildStep, FirmwareBuild};
use crate::git::GitNow;
use crate::guide::Guide;
use crate::id::{
    AgentId, ApprovalId, ArtifactId, AttemptId, CommandId, ProjectId, RunId, SessionId, SetAsideId,
    TaskId, TurnId,
};
use crate::kinds::{Decision, NotTaken};
use crate::material::MassReport;
use crate::path::ProjectPath;
use crate::preview::{AppSerial, PreviewNow};
use crate::project::{Notice, OpenedProject};
use crate::record::{
    Conflict, CurrentRecord, Edit, ProjectRecord, RecordChange, RecordRef, Revision,
};
use crate::run::{NewRun, RunNow, TaskChoice, Work, WorkDecision};
use crate::skill::{SkillReview, Skills};
use crate::stream::Batch;
use crate::value::Unit;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Request {
    pub command_id: CommandId,
    #[serde(flatten)]
    pub command: Command,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "command", content = "args", rename_all = "snake_case")]
#[ts(optional_fields)]
pub enum Command {
    /// The version, and whether the core is up.
    About,

    CreateProject {
        folder: String,
        name: String,
    },
    /// Copies the example that comes with openform into a new folder in `parent`, as a
    /// project of the user's own. Each time it is another copy, and the ones that are
    /// there stay as they are.
    CreateExample {
        parent: String,
        /// Which one: `desk-arm` (when left out), `desk-arm-fixed`, `waving-cat`, `desk-lamp`, `rocket`,
        /// `car`, `flower`, `robot-arm`, `desk-robot`, `drawing-robot`, `calculator` or `every-part`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        example: Option<String>,
    },
    OpenProject {
        folder: String,
    },
    /// Deletes a project's folder and everything in it, for good. Only the user asks for
    /// it, after being told so. One that is open is refused, and so is a folder that
    /// holds no project. One that is gone already counts as deleted.
    DeleteProject {
        folder: String,
        /// The name the user was asked about. Another project there is refused.
        name: String,
        /// The id it had when it was last open here, where that was kept.
        id: Option<ProjectId>,
    },
    /// All of the edits happen, or none. An edit to a record that has moved on
    /// is refused with `conflict`, and the reply holds what is there now.
    ChangeProject {
        project_id: ProjectId,
        edits: Vec<Edit>,
    },
    /// Reads the records that a `project.changed` event named.
    ReadRecords {
        project_id: ProjectId,
        targets: Vec<RecordRef>,
    },
    /// Gives a copied project its own id, so that it starts its own history.
    MakeIndependent {
        project_id: ProjectId,
    },
    CloseProject {
        project_id: ProjectId,
    },
    /// Reads one file of one version of a result, such as the hex text of a
    /// firmware. It is checked against its SHA-256 first.
    ReadResult {
        project_id: ProjectId,
        result: ArtifactRef,
        path: ProjectPath,
    },
    /// What one folder of the project holds, or the project's own folder. For the
    /// screen: the user's own look at their files.
    ListFiles {
        project_id: ProjectId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        folder: Option<ProjectPath>,
    },
    /// Reads one file of the project's folder, to show it.
    ReadFile {
        project_id: ProjectId,
        path: ProjectPath,
    },
    /// Writes one text file of the project's folder, as the user saves what they
    /// edited. Refused with `conflict` when the file is no longer what `based_on` says.
    /// Leave that out only when there is none. Not for what openform keeps itself.
    WriteFile {
        project_id: ProjectId,
        path: ProjectPath,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        based_on: Option<Revision>,
    },
    /// Puts a file that the user attached to a request into the project's
    /// `attachments` folder, and says where it is now. `data` is the file in base64.
    Attach {
        project_id: ProjectId,
        name: String,
        data: String,
    },
    /// Reads what is noted of the versions of a result, newest first. `before` leaves
    /// out that version and all that came later. At most 100 come at once.
    ReadVersions {
        project_id: ProjectId,
        artifact_id: ArtifactId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        before: Option<u32>,
        most: u32,
    },
    /// Whether the project is kept in Git as well, and how far that is.
    ReadGit {
        project_id: ProjectId,
    },
    /// The user's yes to a Git repository in the project's folder, and to commits that
    /// openform adds by itself. Not `on` ends that, and what is there stays. Refused in a
    /// repository that openform did not make.
    KeepInGit {
        project_id: ProjectId,
        on: bool,
        /// Who the commits say made them. Everybody who gets the repository can read it.
        /// Without it, it stays as it was, which is "openform" at first.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
    },
    /// Adds one commit now, with the user's own words, also in a repository that openform
    /// did not make. Send it only when the user pressed for it.
    SaveState {
        project_id: ProjectId,
        message: String,
        /// The branch that the user was shown. When another one is chosen by now,
        /// nothing is added.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        branch: Option<String>,
    },
    /// What was written while an agent was at work, and not taken over.
    ListSetAside {
        project_id: ProjectId,
    },
    /// Takes one of them after all, as the user's own change. `based_on` is what the
    /// record was when the user decided, and absent when there was none.
    TakeSetAside {
        project_id: ProjectId,
        set_aside_id: SetAsideId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        based_on: Option<Revision>,
    },
    /// Throws one of them away for good.
    DropSetAside {
        project_id: ProjectId,
        set_aside_id: SetAsideId,
    },
    /// `buying.json` and what it comes to.
    ReadBuying {
        project_id: ProjectId,
    },
    /// Replaces `buying.json`. Refused with `conflict` when it is no longer what
    /// `based_on` says. Leave that out only when there was none.
    SaveBuying {
        project_id: ProjectId,
        list: Box<BuyingList>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        based_on: Option<Revision>,
    },
    /// `brand.json`.
    ReadBrand {
        project_id: ProjectId,
    },
    /// Writes `brand.json`. Refused with `conflict` when it is no longer what
    /// `based_on` says. Leave that out only when there was none.
    SaveBrand {
        project_id: ProjectId,
        file: Box<BrandFile>,
        based_on: Option<Revision>,
    },
    /// The build guide: the steps, their gaps and what the user ticked.
    ReadGuide {
        project_id: ProjectId,
    },
    /// The user's photo of one step, a JPEG file in base64, or nothing.
    ReadStepPhoto {
        project_id: ProjectId,
        step_id: String,
    },
    /// Keeps what the user says of one step. Only the user's own press sends it.
    /// What is left out stays as it is, so one change never undoes another.
    MarkStep {
        project_id: ProjectId,
        step_id: String,
        /// The `revision` of the step as it was on screen.
        revision: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        done: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        note: Option<String>,
        /// A JPEG file in base64. Empty removes the one there is.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        photo: Option<String>,
    },
    /// The shape of every part that has one.
    ReadShapes {
        project_id: ProjectId,
    },

    /// What these sources are now. Ask before the work begins, and give the answer
    /// back with the result.
    LookUpSources {
        project_id: ProjectId,
        sources: Vec<SourceRef>,
    },
    /// Saves something that was made as the next version of a result. Nothing is
    /// saved when it is the same as the current one.
    SaveResult {
        project_id: ProjectId,
        result: Box<NewResult>,
    },
    /// Adds a copy of an older version as the newest one.
    RestoreResult {
        project_id: ProjectId,
        result: ArtifactRef,
    },
    CompareResults {
        project_id: ProjectId,
        artifact_id: ArtifactId,
        one: u32,
        two: u32,
    },
    /// What a version was made from, and what was made from it.
    ReadLinks {
        project_id: ProjectId,
        result: ArtifactRef,
    },
    /// Every result that is out of date, and why.
    ListOutOfDate {
        project_id: ProjectId,
    },
    /// The weight, balance and inertia of the product as it is now.
    WeighProject {
        project_id: ProjectId,
    },
    /// Turns a number that the user typed into a stored unit.
    Convert {
        number: f64,
        /// As it was typed, such as "in" or "lb/ft³".
        unit: String,
        to: Unit,
    },

    /// Reads saved events after a `sequence`, at the start or after a gap.
    ReadEvents {
        stream: StreamId,
        #[ts(type = "number")]
        after: u64,
    },

    /// Builds the sketch in the project's `firmware` folder for its board, an
    /// Arduino Uno, Nano or Mega 2560, an ESP32-S3 or a Raspberry Pi Pico, and saves the firmware as a result. It
    /// takes some seconds, or a minute for an ESP32-S3. Without the
    /// compiler it is refused, and the engines then say that it is wanted.
    BuildFirmware {
        project_id: ProjectId,
    },

    /// Stops the builds of firmware that run or wait. Each then says that it was
    /// stopped.
    StopBuild,

    /// The serial ports of the computer's USB devices. It opens none of them.
    ListBoardPorts,
    /// Puts one version of the project's firmware on the Arduino or Raspberry Pi
    /// Pico at this port. An Arduino's is read back. This changes the user's board, so send it only at their
    /// own press on a button that names the port.
    WriteBoard {
        project_id: ProjectId,
        port: String,
        version: u32,
    },
    /// Listens to what the board at this port says. Opening the port starts its
    /// program again, so send it only at the user's own press. A port that was
    /// listened to is let go.
    ListenBoard {
        project_id: ProjectId,
        port: String,
        baud: u32,
    },
    /// What the board has said after `after`, which is 0 at first.
    ReadBoard {
        #[ts(type = "number")]
        after: u64,
    },
    /// Lets the port go.
    LeaveBoard,
    /// Sends text to the board that this project listens to.
    SayBoard {
        project_id: ProjectId,
        text: String,
    },

    /// How far the build that runs is. Ask again while one does.
    ReadBuild,

    /// The engines, and how far each download is. Ask again while one runs.
    ReadEngines,
    /// Downloads an engine, or carries on with a download that was stopped. This
    /// is the user's yes to it, so send it only from a screen that shows its
    /// programs, sizes, licence and hosts.
    InstallEngine {
        engine_id: String,
    },
    /// Stops a download and keeps what has arrived. For an engine that is only
    /// wanted, it is the user's "not now".
    CancelEngine {
        engine_id: String,
    },
    RemoveEngine {
        engine_id: String,
    },
    /// Older versions, and what a removal that was cut off left behind.
    RemoveLeftovers {
        engine_id: String,
    },
    /// Every engine and unfinished download. Projects stay.
    RemoveEverything,

    /// Every agent program that openform knows, for the setup screens. It starts
    /// none of them.
    ReadConnections,
    /// Whether openform asks before every change of an agent's, or only for
    /// important things, which is how it is at first.
    ReadAsking,
    /// The user's own choice. Never send it for an agent.
    SetAsking {
        every_change: bool,
    },
    /// Finds out whether one works, by opening a session and closing it. With
    /// `ask_ai` it also sends one short prompt, which the user pays for. It replies
    /// when it has begun, and `connection.changed` tells of the end.
    CheckConnection {
        provider: String,
        ask_ai: bool,
    },
    /// Starts the program's own sign-in, which opens the browser, and checks it
    /// afterwards. It replies when it has begun, in the same way.
    SignIn {
        provider: String,
    },
    /// Ends its sessions and removes the sign-in that openform keeps for it.
    SignOut {
        provider: String,
    },
    /// The user's own choice. Never send it for an agent. Sessions that it no longer
    /// allows are ended.
    ChooseConnection {
        provider: String,
        choice: ConnectionChoice,
    },
    /// Whether openform may use this model of the program. It holds for every chat
    /// and crew from the next request that starts a session.
    SwitchModel {
        provider: String,
        model: String,
        on: bool,
    },
    /// Keeps the user's key in the system's keychain, in the place of an earlier one.
    /// It is not tried: that is `check_connection`. Sessions that use the earlier one
    /// are ended. Fails where the system has no keychain, and then nothing is kept.
    KeepKey {
        provider: String,
        key: TypedKey,
    },
    /// Removes it, and ends the sessions that use it.
    ForgetKey {
        provider: String,
    },
    /// The public list of agents that openform does not know. With `refresh` it is
    /// fetched first. Send that only when the user opens the list or asks for it.
    ReadAgentList {
        refresh: bool,
    },
    /// All that the user has to read before they add one. It downloads and starts
    /// nothing. Never send this or the next two for an agent.
    DescribeAgent {
        agent: AgentFrom,
    },
    /// The user's yes to exactly what `describe_agent` gave. It is refused when
    /// anything in that is no longer so. The agent is then one more connection.
    AddAgent {
        agent: AgentFrom,
        fingerprint: String,
        /// The names of the keys that it may have, and never a key.
        keys: Vec<String>,
    },
    /// Ends its sessions and forgets the yes. What the agent keeps itself stays.
    RemoveAgent {
        provider: String,
    },
    /// The skills that the user brought, and folders that look like more of them. Without
    /// a project, none is on. The commands that change the list answer with it too.
    ReadSkills {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        project_id: Option<ProjectId>,
    },
    /// Reads a folder as a skill, for the user to look at. Nothing is kept.
    LookAtSkill {
        folder: String,
    },
    /// One that is kept, as an agent gets it.
    ReadSkill {
        name: String,
    },
    /// The user's yes to what they looked at, so never send it for an agent. The folder is
    /// read again, and refused when it is no longer `sha256`. It takes the place of an
    /// earlier one with this name, in every project where that one was on. With
    /// `project_id` it is turned on there.
    KeepSkill {
        folder: String,
        sha256: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        project_id: Option<ProjectId>,
    },
    /// Whether the agents of this project get it. One that is open cannot read it any more
    /// once it is off. One that is new is in the list of those that start after it.
    ChooseSkill {
        project_id: ProjectId,
        name: String,
        on: bool,
    },
    /// Removes openform's copy, for every project. The user's own folder stays.
    /// `project_id` is only for the answer.
    RemoveSkill {
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        project_id: Option<ProjectId>,
    },
    StartSession {
        project_id: ProjectId,
        provider: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        run_id: Option<RunId>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent_id: Option<AgentId>,
        /// A session of this project that the new one goes on from, such as one with
        /// another program. What was said in it goes with the first request.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        continues: Option<SessionId>,
    },
    ResumeSession {
        project_id: ProjectId,
        session_id: SessionId,
    },
    /// The crew begins to work on the project's tasks, within what the user agreed to
    /// here. Replies as soon as the run has begun. One project has one run at a time.
    StartRun {
        project_id: ProjectId,
        run: Box<NewRun>,
    },
    /// Agents finish the turn that they are in, and nothing new starts.
    PauseRun {
        project_id: ProjectId,
        run_id: RunId,
    },
    ResumeRun {
        project_id: ProjectId,
        run_id: RunId,
    },
    /// Ends every agent of the run and keeps their work. Replies at once with
    /// `stopping`; `run.ended` follows when every program is gone. One agent alone is
    /// stopped with `stop`, for its session.
    StopRun {
        project_id: ProjectId,
        run_id: RunId,
    },
    /// The run that goes on in this project, if there is one. No event says that a run
    /// is paused or what it has used, so ask when the screen opens.
    ReadRun {
        project_id: ProjectId,
    },
    /// The work of one attempt, and what the user has to decide before it is a part of
    /// the project. Ask again after `task.changed` and after each decision.
    ReadWork {
        project_id: ProjectId,
        attempt_id: AttemptId,
    },
    /// Also without a run that goes on. Finished work then goes into the project as soon
    /// as nothing is open any more. Checks only run in a run.
    DecideWork {
        project_id: ProjectId,
        attempt_id: AttemptId,
        decision: WorkDecision,
    },
    /// A task that goes on or starts again waits for a run to take it.
    DecideTask {
        project_id: ProjectId,
        task_id: TaskId,
        choice: TaskChoice,
    },
    /// Asks the session's agent to search for prices that are missing or old. The
    /// words are openform's, and the agent's web search goes through its own gate.
    FindOffers {
        project_id: ProjectId,
        session_id: SessionId,
    },
    /// Takes what the agent answered to `find_offers` into the list, as proposals.
    /// openform reads the answer from its own history.
    TakeOffers {
        project_id: ProjectId,
        session_id: SessionId,
        turn_id: TurnId,
    },
    /// Explains a piece of code in plain words, to show beside it. A small model of
    /// the session's agent answers once, apart from the chat, and nothing is kept.
    Explain {
        project_id: ProjectId,
        session_id: SessionId,
        code: String,
    },
    Prompt {
        project_id: ProjectId,
        session_id: SessionId,
        text: String,
    },
    /// Hands the agent more words while it works on a request. It reads them after
    /// the step that it is on. Fails with `not_supported` when they did not reach it.
    AddToTurn {
        project_id: ProjectId,
        session_id: SessionId,
        text: String,
    },
    /// Serves the project's pages with its own development server. openform asks
    /// the user first, as an approval in the project's stream, so it replies at once.
    StartPreview {
        project_id: ProjectId,
    },
    StopPreview {
        project_id: ProjectId,
    },
    /// How the preview is. Ask again while it is on screen.
    ReadPreview {
        project_id: ProjectId,
    },
    /// Turns picking on or off in a preview that is on. While it is on, one click
    /// in the preview's window names a file and a line for the user's request.
    PickInPreview {
        project_id: ProjectId,
        on: bool,
    },
    /// Serves a preview of plain pages to the local network too, or stops that.
    SharePreview {
        project_id: ProjectId,
        on: bool,
    },
    /// Carries the talk between the preview's page and whatever openform joins it
    /// to: `tell` goes to the page, and the answer is what the page sent since
    /// the last call.
    PreviewSerial {
        project_id: ProjectId,
        tell: String,
    },
    /// To an approval from an agent or from openform itself.
    Answer {
        approval_id: ApprovalId,
        decision: Decision,
    },
    Stop {
        project_id: ProjectId,
        session_id: SessionId,
    },
}

/// How long the screen waits for each reply, in milliseconds. Long work, such as
/// a turn, replies as soon as it has begun and reports the rest as events.
pub const TIME_LIMITS_MS: &[(&str, u32)] = &[
    ("about", 5_000),
    ("create_project", 15_000),
    ("create_example", 15_000),
    // An upgrade copies the project first.
    ("open_project", 60_000),
    ("delete_project", 60_000),
    ("change_project", 15_000),
    ("read_records", 15_000),
    ("make_independent", 15_000),
    ("close_project", 15_000),
    ("look_up_sources", 15_000),
    // Large files take a while to reach the disk.
    ("save_result", 60_000),
    ("restore_result", 60_000),
    ("compare_results", 15_000),
    ("read_links", 15_000),
    ("list_out_of_date", 15_000),
    ("weigh_project", 15_000),
    ("convert", 5_000),
    // Large files take a while.
    ("read_result", 60_000),
    ("list_files", 15_000),
    ("read_file", 15_000),
    ("write_file", 15_000),
    ("read_versions", 15_000),
    ("read_shapes", 60_000),
    ("read_git", 15_000),
    // A first commit holds everything.
    ("keep_in_git", 60_000),
    ("save_state", 60_000),
    ("list_set_aside", 15_000),
    ("take_set_aside", 15_000),
    ("drop_set_aside", 15_000),
    ("read_buying", 15_000),
    ("read_brand", 15_000),
    ("read_guide", 15_000),
    ("mark_step", 15_000),
    ("read_step_photo", 15_000),
    ("save_brand", 15_000),
    ("save_buying", 15_000),
    ("find_offers", 15_000),
    ("take_offers", 15_000),
    // A small model answers while the screen waits.
    ("explain", 60_000),
    ("read_events", 15_000),
    ("read_connections", 15_000),
    ("read_asking", 15_000),
    ("set_asking", 15_000),
    ("check_connection", 15_000),
    // These may have to end programs first, which takes up to 10 seconds each.
    ("sign_in", 30_000),
    ("sign_out", 30_000),
    ("choose_connection", 30_000),
    ("switch_model", 30_000),
    // The system can ask the user to unlock their keychain first.
    ("keep_key", 120_000),
    ("forget_key", 120_000),
    // It may be fetched over a slow connection.
    ("read_agent_list", 40_000),
    // The checksum of a large program takes a while.
    ("describe_agent", 30_000),
    ("add_agent", 60_000),
    ("remove_agent", 30_000),
    ("read_skills", 15_000),
    ("look_at_skill", 15_000),
    ("read_skill", 15_000),
    ("keep_skill", 15_000),
    ("choose_skill", 15_000),
    ("remove_skill", 15_000),
    // Programs can be slow to start the first time.
    ("read_engines", 15_000),
    ("install_engine", 15_000),
    ("cancel_engine", 15_000),
    ("stop_build", 5_000),
    ("list_board_ports", 15_000),
    // Some seconds over the cable, and more for a board that answers late.
    ("write_board", 90_000),
    ("listen_board", 15_000),
    ("read_board", 5_000),
    ("leave_board", 5_000),
    ("say_board", 5_000),
    ("read_build", 5_000),
    // Many files.
    ("remove_engine", 60_000),
    ("remove_leftovers", 60_000),
    // Some seconds of compiling, more on a slow computer.
    ("build_firmware", 180_000),
    ("remove_everything", 180_000),
    ("start_session", 60_000),
    ("resume_session", 60_000),
    ("start_run", 15_000),
    ("pause_run", 15_000),
    ("resume_run", 15_000),
    ("stop_run", 15_000),
    ("read_run", 15_000),
    ("start_preview", 15_000),
    // openform ends a program that has not stopped after 10 seconds.
    ("stop_preview", 20_000),
    ("read_preview", 15_000),
    ("pick_in_preview", 15_000),
    ("share_preview", 15_000),
    ("preview_serial", 5_000),
    // These join the work with the project, or put files in place.
    ("read_work", 60_000),
    ("decide_work", 60_000),
    ("decide_task", 15_000),
    ("prompt", 15_000),
    ("attach", 60_000),
    ("add_to_turn", 15_000),
    ("answer", 15_000),
    // openform ends a program that has not stopped after 10 seconds.
    ("stop", 20_000),
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Reply {
    pub command_id: CommandId,
    #[serde(flatten)]
    pub result: CommandResult,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum CommandResult {
    Done { answer: Answer },
    Failed { error: CommandError },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "answer", content = "value", rename_all = "snake_case")]
pub enum Answer {
    /// It worked, and there is nothing more to say.
    Done,
    About(About),
    Project(Box<OpenedProject>),
    Changed(Changed),
    Records(Read),
    /// In the order they were asked for.
    Sources(Vec<SourceAt>),
    Saved(SavedResult),
    Comparison(Comparison),
    Links(Links),
    Versions(Vec<ArtifactVersion>),
    /// To every command about Git.
    Git(Box<GitNow>),
    OutOfDate(Vec<OutOfDate>),
    Weight(Box<MassReport>),
    Number(f64),
    File(Content),
    Folder(FolderList),
    ProjectFile(ProjectFile),
    /// A part that has no shape yet is not among them.
    Shapes(Vec<PartShape>),
    Events(Batch),
    Connections(Vec<ConnectionSetup>),
    /// `every_change`, as `SetAsking` takes it.
    Asking(bool),
    AgentList(AgentList),
    Agent(Box<DescribedAgent>),
    Buying(Box<Buying>),
    Brand(Brand),
    Guide(Box<Guide>),
    StepPhoto(Option<String>),
    Offers(Box<OffersTaken>),
    Explained(String),
    Engines(Engines),
    Built(Box<FirmwareBuild>),
    BoardPorts(Vec<BoardPort>),
    Written(BoardWritten),
    Said(BoardSaid),
    /// To `read_build`. Null when nothing is being built.
    Building(Option<BuildStep>),
    /// To `remove_everything`. The text is for the user, about what openform could not
    /// look for. Null when it looked everywhere.
    Removed(Option<String>),
    /// The oldest first.
    SetAside(Vec<SetAside>),
    Session(SessionId),
    Turn(TurnId),
    Attached(ProjectPath),
    /// To every command about a run. Empty only when none goes on.
    Run(Option<Box<RunNow>>),
    /// To every command about a preview.
    Preview(PreviewNow),
    AppSerial(AppSerial),
    Work(Box<Work>),
    Skills(Skills),
    Skill(Box<SkillReview>),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct About {
    pub version: String,
    pub project_schema: u32,
    pub event_schema: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Changed {
    /// The records this change touched, at their new revisions.
    pub changes: Vec<RecordChange>,
    /// Records that another program had changed in the folder, noticed and taken
    /// in at the same time.
    pub outside: Vec<RecordChange>,
    /// Things the user should be told, as when a project opens.
    pub notices: Vec<Notice>,
}

/// One change that openform did not take over as it was written.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct SetAside {
    pub id: SetAsideId,
    #[ts(type = "string")]
    pub noticed_at: jiff::Timestamp,
    pub target: RecordRef,
    /// The record as it was written. Absent when it was removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub written: Option<Box<ProjectRecord>>,
    pub why: NotTaken,
    /// The sessions that were open at the time.
    pub during: Vec<SessionId>,
}

/// The version that was saved, or the one that was the same already.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct SavedResult {
    pub result: ArtifactRef,
    pub changed: Changed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Read {
    /// Those asked for that still exist.
    pub records: Vec<CurrentRecord>,
    /// Things the user should be told, as when a project opens.
    pub notices: Vec<Notice>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct CommandError {
    pub code: ErrorCode,
    /// What happened, in plain words.
    pub message: String,
    /// What the user can do about it.
    pub next_step: String,
    /// Only with `conflict`: the records that moved on.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Conflict>>", optional)]
    pub conflicts: Vec<Conflict>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// Made by the screen, when the time limit passes.
    NoReply,
    NotSupported,
    NotFound,
    AlreadyExists,
    NotAProject,
    Damaged,
    ReadOnly,
    /// A record changed after the screen last read it.
    Conflict,
    DiskFull,
    NotAllowed,
    Invalid,
    Internal,
}
