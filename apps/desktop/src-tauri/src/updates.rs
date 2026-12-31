//! One-press updates, only in builds made with the `updates` feature (release.yml
//! and test-updates.yml). Any other build answers that it has none. The page saves
//! what is typed between `update_check` and `update_install`.
//!
//! A release is offered in stages: `latest.json` may carry
//! `"rollout": [{"at": "2027-01-02T09:00:00Z", "percent": 10}, …]`, and each
//! installation judges for itself whether it is in yet. Without it, all are.

use serde_json::Value;
use tauri::AppHandle;

#[cfg(any(test, feature = "updates"))]
#[cfg_attr(not(feature = "updates"), allow(dead_code))]
mod rollout;

#[cfg(not(feature = "updates"))]
mod build {
    use super::*;

    #[derive(Default)]
    pub struct Waiting {}

    pub async fn check(_: &AppHandle, _asked: bool) -> Result<Value, String> {
        Ok(Value::Null)
    }

    pub fn install(_: &AppHandle) -> Result<(), String> {
        Err("This build has no updates.".into())
    }
}

#[cfg(feature = "updates")]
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

    pub async fn check(app: &AppHandle, asked: bool) -> Result<Value, String> {
        let current = app.package_info().version.to_string();
        // A .deb is updated by installing the newer package.
        if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_none() {
            return Ok(Value::Null);
        }
        let core = app.state::<Arc<Core>>().inner().clone();
        // On Windows the installer ends the app without its usual exit.
        let updater = app
            .updater_builder()
            .on_before_exit(move || core.close())
            .build()
            .map_err(|failed| failed.to_string())?;
        let found = updater.check().await.map_err(|failed| failed.to_string())?;
        let Some(update) = found else {
            return Ok(json!({ "current": current, "next": null }));
        };
        // Whoever asks gets it; only the unasked notice waits for its turn.
        if !asked {
            let data = app
                .path()
                .app_data_dir()
                .map_err(|failed| failed.to_string())?;
            if !rollout::reached(&data, &update.version, &update.raw_json) {
                return Ok(json!({ "current": current, "next": null }));
            }
        }
        let next = update.version.clone();
        let notes = update.body.clone();
        let waiting = app.state::<Waiting>();
        if waiting
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .is_some_and(|(had, _)| had.version == next)
        {
            return Ok(json!({ "current": current, "next": next, "notes": notes }));
        }
        let bytes = update
            .download(|_, _| {}, || {})
            .await
            .map_err(|failed| failed.to_string())?;
        *app.state::<Waiting>()
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some((update, bytes));
        Ok(json!({ "current": current, "next": next, "notes": notes }))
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

/// Looks for a newer build and downloads it. `asked` is true when the person
/// pressed for it, which skips the rollout's stages.
#[tauri::command]
pub async fn update_check(app: AppHandle, asked: bool) -> Result<Value, String> {
    build::check(&app, asked).await
}

#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    build::install(&app)
}
