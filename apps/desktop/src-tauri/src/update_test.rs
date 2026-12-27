//! Test builds only (`packaging/update_test.py`): installs whatever update the
//! test's own server offers, writes down what happened, and closes. No installer
//! that is kept has this file in it.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;

use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

/// Does nothing unless the test asked for it by naming a log file.
pub fn start(app: AppHandle) {
    let Some(log) = std::env::var_os("OPENFORM_UPDATE_LOG").map(PathBuf::from) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        if let Err(error) = update(&app, &log).await {
            note(&app, &log, &format!("failed: {error}"));
        }
        app.exit(0);
    });
}

async fn update(app: &AppHandle, log: &PathBuf) -> tauri_plugin_updater::Result<()> {
    let Some(update) = app.updater()?.check().await? else {
        note(app, log, "is current");
        return Ok(());
    };
    // On Windows the installer ends this process, so say what starts first.
    note(app, log, &format!("installing {}", update.version));
    update.download_and_install(|_, _| {}, || {}).await?;
    note(app, log, "installed");
    Ok(())
}

/// One line: the running version, then what happened.
fn note(app: &AppHandle, log: &PathBuf, what: &str) {
    let line = format!("{} {what}\n", app.package_info().version);
    let written = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log)
        .and_then(|mut file| file.write_all(line.as_bytes()));
    // A missing line fails the test, which is all an error here needs to do.
    drop(written);
}
