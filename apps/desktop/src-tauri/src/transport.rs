//! The only file on this side that carries messages through the desktop shell.
//! Its other half is `apps/desktop/src/transport.ts`.

use std::sync::Arc;
use std::time::Duration;

use openform_contracts::command::{Command, CommandResult, Reply, Request};
use openform_contracts::event::StreamId;
use openform_contracts::id::ProjectId;
use openform_contracts::stream::Batch;
use openform_core::{Core, Next};
use tauri::ipc::Channel;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::view_window::{self, Looking};

/// Passes a request to the core, away from the thread that draws the window.
#[tauri::command]
pub async fn request(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    request: Request,
) -> Result<Reply, String> {
    let core = Arc::clone(&core);
    // A project that is closed, or goes on under another id, leaves no window of it.
    let ends = match &request.command {
        Command::CloseProject { project_id } | Command::MakeIndependent { project_id } => {
            Some(project_id.clone())
        }
        _ => None,
    };
    let reply = tauri::async_runtime::spawn_blocking(move || core.handle(request))
        .await
        .map_err(|error| error.to_string())?;
    if let Some(project) = ends
        && matches!(reply.result, CommandResult::Done { .. })
    {
        view_window::close(&app, Some(&project));
    }
    Ok(reply)
}

/// The next question that an agent's tools have for the window, waited for a while.
#[tauri::command]
pub async fn next_question(core: State<'_, Arc<Core>>) -> Result<Option<Next>, String> {
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || core.next_question(Duration::from_secs(20)))
        .await
        .map_err(|error| error.to_string())
}

/// The window's answer to it.
#[tauri::command]
pub async fn answer_question(
    core: State<'_, Arc<Core>>,
    id: String,
    reply: serde_json::Value,
) -> Result<(), String> {
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || core.answer_question(&id, reply))
        .await
        .map_err(|error| error.to_string())
}

/// Sends every batch of events to the window's page from now on. A page that was
/// loaded again asks again, and takes the place of the old one. A view window
/// hears only of its own project.
#[tauri::command]
pub fn listen(
    window: WebviewWindow,
    core: State<'_, Arc<Core>>,
    looking: State<'_, Looking>,
    batches: Channel<Batch>,
) {
    // Sending fails only when the page is gone, and then nobody misses anything.
    if window.label() == "main" {
        core.listen(move |batch| drop(batches.send(batch)));
        return;
    }
    let Some(shows) = looking.of(window.label()) else {
        return;
    };
    core.listen_as(window.label(), move |batch| {
        if matches!(&batch.stream, StreamId::Project { project_id } if *project_id == shows) {
            drop(batches.send(batch));
        }
    });
}

/// The system's folder chooser. The page gets only the folder the user picked,
/// so it needs no permission of its own to show dialogs.
#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    let picked =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
            .await
            .map_err(|error| error.to_string())?;
    picked
        .map(|folder| folder.into_path().map(|path| path.display().to_string()))
        .transpose()
        .map_err(|error| error.to_string())
}

/// Where new projects go when the user does not choose: a folder of openform's
/// own in their home folder. Not in their documents, because many systems copy
/// that folder to a cloud while programs work in it. It is only named here, and
/// made with the first project.
#[tauri::command]
pub fn projects_folder(app: AppHandle) -> Result<String, String> {
    #[cfg(not(any(feature = "smoke", feature = "e2e")))]
    let base = tauri::Manager::path(&app).home_dir();
    #[cfg(any(feature = "smoke", feature = "e2e"))]
    let base = crate::test_data::home_folder(&app);
    let base = base.map_err(|error| error.to_string())?;
    Ok(base.join("openform").display().to_string())
}

/// Opens the link of an offer in the user's own browser. The page says which
/// offer and which link it shows, and the core reads the address from the list
/// and opens it only if it is still that one.
#[tauri::command]
pub async fn open_offer(
    core: State<'_, Arc<Core>>,
    project_id: ProjectId,
    offer: String,
    shown: String,
) -> Result<(), String> {
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || {
        let link = core
            .offer_link(&project_id, &offer, &shown)
            .map_err(|error| format!("{} {}", error.message, error.next_step))?;
        tauri_plugin_opener::open_url(link, None::<&str>)
            .map_err(|error| format!("The browser did not open: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Opens one source of a requirement in the user's own browser.
#[tauri::command]
pub async fn open_source(
    core: State<'_, Arc<Core>>,
    project_id: ProjectId,
    requirement: String,
    shown: String,
) -> Result<(), String> {
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || {
        let link = core
            .source_link(&project_id, &requirement, &shown)
            .map_err(|error| format!("{} {}", error.message, error.next_step))?;
        tauri_plugin_opener::open_url(link, None::<&str>)
            .map_err(|error| format!("The browser did not open: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Opens the download page of one of those programs in the user's own browser.
/// The page names the program, and the address is from openform's own list.
#[tauri::command]
pub async fn get_program(program: String) -> Result<(), String> {
    let link =
        openform_core::open_in::page_of(&program).ok_or("openform does not know that program.")?;
    tauri_plugin_opener::open_url(link, None::<&str>)
        .map_err(|error| format!("The browser did not open: {error}"))
}

/// Which programs for making things are on this computer, of those openform
/// can open a file in, each with its own icon where the system gives one.
#[tauri::command]
pub async fn programs_here() -> Result<Vec<(&'static str, Option<String>)>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let found = openform_core::open_in::found().into_iter();
        found.map(|(id, at)| (id, crate::icons::of(&at))).collect()
    })
    .await
    .map_err(|error| error.to_string())
}

/// Opens a result of the project in one of those programs. The page names the
/// program and the result, never a path. The core asks the user first.
#[tauri::command]
pub async fn open_in(
    core: State<'_, Arc<Core>>,
    project_id: ProjectId,
    program: String,
    artifact: String,
) -> Result<String, String> {
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || {
        core.open_in(&project_id, &program, &artifact)
            .map_err(|error| format!("{} {}", error.message, error.next_step))
    })
    .await
    .map_err(|error| error.to_string())?
}
