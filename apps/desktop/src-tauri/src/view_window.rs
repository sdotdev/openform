//! A view of an open project in a window of its own, to look at beside the chat.
//!
//! It runs openform's own page, but may only ask what reads the project it was
//! opened for (`may_look`). Every change and every approval stays in the main
//! window.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use openform_contracts::command::{
    Answer, Command, CommandError, CommandResult, ErrorCode, Reply, Request,
};
use openform_contracts::event::StreamId;
use openform_contracts::id::ProjectId;
use openform_core::Core;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// What the label of each view window begins with.
pub const LABEL: &str = "view:";

/// The views that can have a window, as the page names them, with their titles.
const VIEWS: &[(&str, &str)] = &[
    ("brief", "Brief"),
    ("view3d", "Model"),
    ("materials", "Materials"),
    ("wiring", "Circuit"),
    ("files", "Code and files"),
    ("parts", "Parts"),
    ("buy", "Buy"),
    ("guide", "Guide"),
    ("brand", "Brand"),
    ("tests", "Tests"),
    ("agents", "Team"),
];

/// The project that each view window shows, by the window's label. Only this side
/// writes it, so a window cannot choose what it may read.
#[derive(Default)]
pub struct Looking {
    windows: Mutex<HashMap<String, ProjectId>>,
    count: Mutex<u64>,
}

impl Looking {
    fn windows(&self) -> MutexGuard<'_, HashMap<String, ProjectId>> {
        self.windows.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn of(&self, label: &str) -> Option<ProjectId> {
        self.windows().get(label).cloned()
    }

    pub fn forget(&self, label: &str) {
        self.windows().remove(label);
    }
}

/// Whether a view window of `project` may ask this. Every command is named, so
/// that a new one does not get through until somebody has decided about it.
///
/// `open_project` is not here: a view window is answered in another way for it.
pub fn may_look(command: &Command, project: &ProjectId) -> bool {
    match command {
        Command::About | Command::Convert { .. } | Command::ReadEngines => true,
        Command::ReadRecords { project_id, .. }
        | Command::ReadResult { project_id, .. }
        | Command::ListFiles { project_id, .. }
        | Command::ReadFile { project_id, .. }
        | Command::ReadVersions { project_id, .. }
        | Command::ReadGit { project_id }
        | Command::ReadBuying { project_id }
        | Command::ReadBrand { project_id }
        | Command::ReadShapes { project_id }
        | Command::LookUpSources { project_id, .. }
        | Command::CompareResults { project_id, .. }
        | Command::ReadLinks { project_id, .. }
        | Command::ListOutOfDate { project_id }
        | Command::WeighProject { project_id }
        | Command::ReadRun { project_id }
        | Command::ReadGuide { project_id }
        | Command::ReadStepPhoto { project_id, .. } => project_id == project,
        Command::ReadEvents { stream, .. } => {
            matches!(stream, StreamId::Project { project_id } if project_id == project)
        }
        Command::CreateProject { .. }
        | Command::CreateExample { .. }
        | Command::OpenProject { .. }
        | Command::DeleteProject { .. }
        | Command::ChangeProject { .. }
        | Command::MakeIndependent { .. }
        | Command::CloseProject { .. }
        | Command::KeepInGit { .. }
        | Command::SaveState { .. }
        | Command::ListSetAside { .. }
        | Command::TakeSetAside { .. }
        | Command::DropSetAside { .. }
        | Command::SaveBuying { .. }
        | Command::SaveBrand { .. }
        | Command::SaveResult { .. }
        | Command::RestoreResult { .. }
        | Command::BuildFirmware { .. }
        | Command::StopBuild
        | Command::ReadBuild
        // A real board: only from the main window, where the user presses for it.
        | Command::ListBoardPorts
        | Command::WriteBoard { .. }
        | Command::ListenBoard { .. }
        | Command::ReadBoard { .. }
        | Command::LeaveBoard
        | Command::SayBoard { .. }
        | Command::InstallEngine { .. }
        | Command::CancelEngine { .. }
        | Command::RemoveEngine { .. }
        | Command::RemoveLeftovers { .. }
        | Command::RemoveEverything
        | Command::ReadConnections
        | Command::ReadAsking
        | Command::SetAsking { .. }
        | Command::CheckConnection { .. }
        | Command::SignIn { .. }
        | Command::SignOut { .. }
        | Command::ChooseConnection { .. }
        | Command::SwitchModel { .. }
        | Command::KeepKey { .. }
        | Command::ForgetKey { .. }
        | Command::ReadAgentList { .. }
        | Command::DescribeAgent { .. }
        | Command::AddAgent { .. }
        | Command::RemoveAgent { .. }
        | Command::StartSession { .. }
        | Command::ResumeSession { .. }
        | Command::StartRun { .. }
        | Command::PauseRun { .. }
        | Command::ResumeRun { .. }
        | Command::StopRun { .. }
        // It marks the work as seen, which is the user's part before a yes.
        | Command::ReadWork { .. }
        | Command::DecideWork { .. }
        | Command::DecideTask { .. }
        | Command::FindOffers { .. }
        // It spends the user's plan.
        | Command::Explain { .. }
        | Command::TakeOffers { .. }
        | Command::Prompt { .. }
        | Command::AddToTurn { .. }
        | Command::Attach { .. }
        | Command::StartPreview { .. }
        | Command::StopPreview { .. }
        | Command::PickInPreview { .. }
        | Command::SharePreview { .. }
        | Command::PreviewSerial { .. }
        | Command::WriteFile { .. }
        | Command::MarkStep { .. }
        | Command::ReadPreview { .. }
        | Command::Answer { .. }
        // The user's own skills: a view window shows none and chooses none.
        | Command::ReadSkills { .. }
        | Command::LookAtSkill { .. }
        | Command::ReadSkill { .. }
        | Command::KeepSkill { .. }
        | Command::ChooseSkill { .. }
        | Command::RemoveSkill { .. }
        | Command::Stop { .. } => false,
    }
}

fn refused() -> CommandError {
    CommandError {
        code: ErrorCode::NotAllowed,
        message: "This window only shows the project.".into(),
        next_step: "Do it in openform's main window.".into(),
        conflicts: vec![],
    }
}

/// The answer to what a view window of `project` asks.
fn answer(core: &Core, project: &ProjectId, request: Request) -> Reply {
    let command_id = request.command_id.clone();
    let failed = |error| CommandResult::Failed { error };
    let result = match &request.command {
        // Whatever folder it names, it gets its own project, and nothing is opened.
        Command::OpenProject { .. } => match core.look(project) {
            Ok(opened) => CommandResult::Done {
                answer: Answer::Project(Box::new(opened)),
            },
            Err(error) => failed(error),
        },
        command if may_look(command, project) => return core.handle(request),
        _ => failed(refused()),
    };
    Reply { command_id, result }
}

/// What `request` is to the main window.
#[tauri::command]
pub async fn view_request(
    window: WebviewWindow,
    core: State<'_, Arc<Core>>,
    looking: State<'_, Looking>,
    request: Request,
) -> Result<Reply, String> {
    let project = looking
        .of(window.label())
        .ok_or_else(|| "This window shows no project.".to_string())?;
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || answer(&core, &project, request))
        .await
        .map_err(|error| error.to_string())
}

/// Opens a view of a project in a window of its own, or brings the one that is
/// there to the front.
#[tauri::command]
pub async fn open_view(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    project_id: ProjectId,
    view: String,
) -> Result<(), String> {
    let (view, title) = VIEWS
        .iter()
        .find(|(id, _)| *id == view)
        .ok_or_else(|| "There is no such view.".to_string())?;
    let name = core
        .look(&project_id)
        .map_err(|error| format!("{} {}", error.message, error.next_step))?
        .project
        .manifest
        .name;
    let looking = app.state::<Looking>();
    let start = format!("{LABEL}{view}:");
    let there = looking
        .windows()
        .iter()
        .find(|(label, project)| label.starts_with(&start) && **project == project_id)
        .map(|(label, _)| label.clone());
    if let Some(window) = there.and_then(|label| app.get_webview_window(&label)) {
        let front = window.unminimize().and_then(|()| window.set_focus());
        return front.map_err(|why| format!("The window did not come to the front: {why}."));
    }
    // A label of its own: the name of a window that was closed may still be taken.
    let label = {
        let mut count = looking.count.lock().unwrap_or_else(PoisonError::into_inner);
        *count += 1;
        format!("{start}{count}")
    };
    looking.windows().insert(label.clone(), project_id);
    build(&app, &label, &format!("{title} · {name}")).map_err(|why| {
        looking.forget(&label);
        format!("The window did not open: {why}.")
    })
}

fn build(app: &AppHandle, label: &str, title: &str) -> tauri::Result<()> {
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(900.0, 700.0)
        .min_inner_size(360.0, 320.0)
        // It stays on openform's own page, whatever is shown in it.
        .on_navigation(crate::is_own_page)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_web_resource_request(crate::frame_policy);
    #[cfg(feature = "e2e")]
    let builder = match app.config().app.windows.first() {
        // The same store as the main window's, so that a test build finds it on macOS.
        Some(main) => match main.profile_identifier {
            Some(store) => builder.profile_identifier(store),
            None => builder,
        },
        None => builder,
    };
    builder.build()?;
    Ok(())
}

/// Closes the view windows of a project, or all of them.
pub fn close(app: &AppHandle, project: Option<&ProjectId>) {
    let looking = app.state::<Looking>();
    let labels: Vec<String> = looking
        .windows()
        .iter()
        .filter(|(_, shows)| project.is_none_or(|project| project == *shows))
        .map(|(label, _)| label.clone())
        .collect();
    for label in labels {
        if let Some(window) = app.get_webview_window(&label)
            && let Err(failed) = window.destroy()
        {
            eprintln!("openform could not close a view's window: {failed}");
        }
    }
}

/// A view window is gone: nothing is kept for it.
pub fn gone(app: &AppHandle, label: &str) {
    app.state::<Looking>().forget(label);
    app.state::<Arc<Core>>().unlisten(label);
}

#[cfg(test)]
mod tests {
    use openform_contracts::id::CommandId;

    use super::*;

    fn command(text: serde_json::Value) -> Command {
        serde_json::from_value::<Request>(text.clone())
            .unwrap_or_else(|why| panic!("{why}: {text}"))
            .command
    }

    fn of(name: &str, args: serde_json::Value) -> Command {
        command(
            serde_json::json!({ "command_id": CommandId::new(), "command": name, "args": args }),
        )
    }

    #[test]
    fn a_view_window_reads_its_own_project_and_changes_nothing() {
        let (mine, other) = (ProjectId::new(), ProjectId::new());
        let id = |id: &ProjectId| serde_json::json!({ "project_id": id });
        assert!(may_look(&of("read_shapes", id(&mine)), &mine));
        assert!(!may_look(&of("read_shapes", id(&other)), &mine));
        for name in [
            "close_project",
            "build_firmware",
            "start_preview",
            "stop_preview",
        ] {
            let args = id(&mine);
            assert!(!may_look(&of(name, args), &mine), "{name}");
        }
        let write = serde_json::json!({ "project_id": mine, "path": "a.txt", "text": "x" });
        assert!(!may_look(&of("write_file", write), &mine));
        let mark = serde_json::json!({ "project_id": mine, "step_id": "a", "revision": "r" });
        assert!(!may_look(&of("mark_step", mark), &mine));
        assert!(may_look(&of("read_guide", id(&mine)), &mine));
        for name in ["list_board_ports", "leave_board"] {
            let text = serde_json::json!({ "command_id": CommandId::new(), "command": name });
            assert!(!may_look(&command(text), &mine), "{name}");
        }
        assert!(!may_look(&of("read_skills", serde_json::json!({})), &mine));
        let listen = serde_json::json!({ "project_id": mine, "port": "COM3", "baud": 9600 });
        assert!(!may_look(&of("listen_board", listen), &mine));
        let pick = serde_json::json!({ "project_id": mine, "on": true });
        assert!(!may_look(&of("pick_in_preview", pick), &mine));
        let change = serde_json::json!({ "project_id": mine, "edits": [] });
        assert!(!may_look(&of("change_project", change), &mine));
        let events = |stream| serde_json::json!({ "stream": stream, "after": 0 });
        let own = serde_json::json!({ "stream": "project", "project_id": mine });
        assert!(may_look(&of("read_events", events(own)), &mine));
        let theirs = serde_json::json!({ "stream": "project", "project_id": other });
        assert!(!may_look(&of("read_events", events(theirs)), &mine));
        assert!(!may_look(
            &of(
                "read_events",
                events(serde_json::json!({ "stream": "app" }))
            ),
            &mine
        ));
    }
}
