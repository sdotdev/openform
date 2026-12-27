//! The only file on this side that carries messages through the desktop shell.
//! Its other half is `apps/desktop/src/transport.ts`.

use std::sync::Arc;

use openform_contracts::command::{Reply, Request};
use openform_contracts::stream::Batch;
use openform_core::Core;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// Passes a request to the core, away from the thread that draws the window.
#[tauri::command]
pub async fn request(core: State<'_, Arc<Core>>, request: Request) -> Result<Reply, String> {
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || core.handle(request))
        .await
        .map_err(|error| error.to_string())
}

/// Sends every batch of events to the page from now on. A page that was loaded
/// again asks again, and takes the place of the old one.
#[tauri::command]
pub fn listen(core: State<'_, Arc<Core>>, batches: Channel<Batch>) {
    // It fails only when the page is gone, and then nobody misses anything.
    core.listen(move |batch| drop(batches.send(batch)));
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
/// own in their documents, or in their home folder on a system that names no
/// documents folder. It is only named here, and made with the first project.
#[tauri::command]
pub fn projects_folder(app: AppHandle) -> Result<String, String> {
    let paths = app.path();
    let base = paths
        .document_dir()
        .or_else(|_| paths.home_dir())
        .map_err(|error| error.to_string())?;
    Ok(base.join("openform").display().to_string())
}
