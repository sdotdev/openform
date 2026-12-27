//! The only file on this side that carries messages through the desktop shell.
//! Its other half is `apps/desktop/src/transport.ts`.

use std::sync::Arc;

use openform_contracts::command::{Reply, Request};
use openform_core::Core;
use tauri::State;

/// Passes a request to the core, away from the thread that draws the window.
#[tauri::command]
pub async fn request(core: State<'_, Arc<Core>>, request: Request) -> Result<Reply, String> {
    let core = Arc::clone(&core);
    tauri::async_runtime::spawn_blocking(move || core.handle(request))
        .await
        .map_err(|error| error.to_string())
}
