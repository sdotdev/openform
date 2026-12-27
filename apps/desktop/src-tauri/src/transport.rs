//! The only file on this side that carries messages through the desktop shell.
//! Its other half is `apps/desktop/src/transport.ts`.

use std::sync::Arc;

use openform_contracts::command::{Reply, Request};
use openform_core::Core;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

/// Passes a request to the core, away from the thread that draws the window.
#[tauri::command]
pub async fn request(core: State<'_, Arc<Core>>, request: Request) -> Result<Reply, String> {
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || core.handle(request))
        .await
        .map_err(|error| error.to_string())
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
