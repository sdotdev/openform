//! One-press updates, only in builds made with the `test-updates` feature
//! (.github/workflows/test-updates.yml). Any other build answers that it has none.
//! The page saves what is typed between `update_check` and `update_install`.

use serde_json::Value;
use tauri::AppHandle;

#[cfg(not(feature = "test-updates"))]
mod build {
    use super::*;

    #[derive(Default)]
    pub struct Waiting {}

    pub async fn check(_: &AppHandle) -> Result<Value, String> {
        Ok(Value::Null)
    }

    pub fn install(_: &AppHandle) -> Result<(), String> {
        Err("This build has no updates.".into())
    }
}

#[cfg(feature = "test-updates")]
mod build {
    use std::sync::{Arc, Mutex, PoisonError};

    use openform_core::Core;
    use serde_json::json;
    use tauri::Manager;
    use tauri_plugin_updater::{Update, UpdaterExt};

    use super::*;

    /// The update that was downloaded and is not installed yet.
    #[derive(Default)]
    pub struct Waiting(Mutex<Option<(Update, Vec<u8>)>>);

    pub async fn check(app: &AppHandle) -> Result<Value, String> {
        let core = app.state::<Arc<Core>>().inner().clone();
        // On Windows the installer ends the app without its usual exit.
        let updater = app
            .updater_builder()
            .on_before_exit(move || core.close())
            .build()
            .map_err(|failed| failed.to_string())?;
        let current = app.package_info().version.to_string();
        let found = updater.check().await.map_err(|failed| failed.to_string())?;
        let Some(update) = found else {
            return Ok(json!({ "current": current, "next": null }));
        };
        let bytes = update
            .download(|_, _| {}, || {})
            .await
            .map_err(|failed| failed.to_string())?;
        let next = update.version.clone();
        *app.state::<Waiting>()
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some((update, bytes));
        Ok(json!({ "current": current, "next": next }))
    }

    pub fn install(app: &AppHandle) -> Result<(), String> {
        let waiting = app.state::<Waiting>();
        let waiting = waiting.0.lock().unwrap_or_else(PoisonError::into_inner);
        let (update, bytes) = waiting.as_ref().ok_or("No update is waiting.")?;
        update.install(bytes).map_err(|failed| failed.to_string())?;
        // Reached everywhere but on Windows, where the installer starts the new one.
        app.state::<Arc<Core>>().close();
        app.restart();
    }
}

pub use build::Waiting;

/// Looks for a newer build and downloads it.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Value, String> {
    build::check(&app).await
}

#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    build::install(&app)
}
