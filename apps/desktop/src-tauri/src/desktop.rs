//! What a desktop app is expected to do: one copy at a time, its window where it
//! was left, updates, the size of what it shows, and a word when it is wanted.

use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use openform_contracts::kinds::Body;
use openform_core::Core;
use tauri::{AppHandle, Builder, Manager, WebviewWindow, Wry};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::{Update, UpdaterExt};

/// Tests run many copies side by side, each from nothing.
const TEST_BUILD: bool = cfg!(any(
    feature = "smoke",
    feature = "e2e",
    feature = "update-test"
));

pub fn plugins(mut shell: Builder<Wry>) -> Builder<Wry> {
    if !TEST_BUILD {
        // First, so that a second copy ends before it touches anything.
        shell = shell
            .plugin(tauri_plugin_single_instance::init(|app, _, _| {
                if let Some(window) = app.get_webview_window("main") {
                    // Each may fail where the system does not allow it; the window is there either way.
                    drop(window.unminimize());
                    drop(window.show());
                    drop(window.set_focus());
                }
            }))
            .plugin(
                tauri_plugin_window_state::Builder::new()
                    .with_filter(|label| label == "main")
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::SIZE
                            | tauri_plugin_window_state::StateFlags::POSITION
                            | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                    )
                    .build(),
            );
    }
    shell
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
}

/// Only a released copy has the key that an update must be signed with.
fn can_update(app: &AppHandle) -> bool {
    let updater = app.config().plugins.0.get("updater");
    let key = updater.and_then(|u| u.get("pubkey")?.as_str());
    let released = key.is_some_and(|key| !key.is_empty());
    // A .deb is updated by installing the newer package: releases hold no update for it.
    let package = cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_none();
    released && !package
}

async fn newer(app: &AppHandle) -> Result<Option<Update>, String> {
    let on_exit = app.clone();
    let updater = app
        .updater_builder()
        // Windows ends the app to install, so agents are ended first.
        .on_before_exit(move || on_exit.state::<Arc<Core>>().close())
        .build();
    updater
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())
}

/// What the page is told: no key in this copy, the newest, or the version there is.
#[derive(serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Updates {
    Unsupported,
    Newest,
    Available(String),
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Updates, String> {
    if !can_update(&app) {
        return Ok(Updates::Unsupported);
    }
    Ok(match newer(&app).await? {
        Some(update) => Updates::Available(update.version),
        None => Updates::Newest,
    })
}

/// Downloads the newest version, installs it and starts it. Not while an AI works,
/// unless the user has said to go on.
#[tauri::command]
pub async fn install_update(app: AppHandle, anyway: bool) -> Result<(), String> {
    if !anyway && busy(&app) {
        return Err("busy".into());
    }
    let Some(update) = newer(&app).await? else {
        return Ok(());
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart()
}

#[tauri::command]
pub fn set_zoom(window: WebviewWindow, factor: f64) -> Result<(), String> {
    window
        .set_zoom(factor.clamp(0.5, 2.0))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn toggle_full_screen(window: WebviewWindow) -> Result<(), String> {
    let full = window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(!full).map_err(|e| e.to_string())
}

/// Shows a project's folder in the system's file manager. It selects the folder
/// and opens nothing, so that no path can start a program.
#[tauri::command]
pub fn show_folder(path: std::path::PathBuf) -> Result<(), String> {
    if !path.is_dir() {
        return Err("That folder is not there.".into());
    }
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
}

/// The pages of openform's own on the web. The page names one, and never an address.
#[derive(serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WebPage {
    Problem,
    WhatsNew,
}

#[tauri::command]
pub fn open_web(app: AppHandle, page: WebPage) -> Result<(), String> {
    const HOME: &str = "https://github.com/sdotdev/openform";
    let version = &app.package_info().version;
    let address = match page {
        WebPage::Problem => format!(
            "{HOME}/issues/new?body=What%20happened%3F%0A%0A%0Aopenform%20{version}%20on%20{}",
            std::env::consts::OS
        ),
        WebPage::WhatsNew => format!("{HOME}/releases/tag/v{version}"),
    };
    tauri_plugin_opener::open_url(address, None::<&str>).map_err(|e| e.to_string())
}

/// What the agents are doing, in every open project.
#[derive(Default)]
pub struct Work {
    turns: HashSet<String>,
    awake: Option<keepawake::KeepAwake>,
}

pub type Working = Arc<Mutex<Work>>;

fn hold(working: &Working) -> std::sync::MutexGuard<'_, Work> {
    working.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Whether an agent is in the middle of a turn.
pub fn busy(app: &AppHandle) -> bool {
    !hold(&app.state::<Working>()).turns.is_empty()
}

/// Follows the agents: keeps the computer awake while one works, and says when one
/// is done or asks for something while openform is not in front.
pub fn follow(app: &AppHandle, core: &Core) {
    let working = Working::default();
    app.manage(working.clone());
    let app = app.clone();
    core.listen_as("desktop", move |batch| {
        for event in &batch.events {
            let turn = event.context.turn_id.as_ref().map(|id| id.as_str().to_owned());
            match (event.known(), turn) {
                (Some(Body::TurnStarted(_)), Some(turn)) => {
                    let mut work = hold(&working);
                    work.turns.insert(turn);
                    if work.awake.is_none() {
                        // A system without a way to stay awake goes on as it did.
                        work.awake = keepawake::Builder::default()
                            .idle(true)
                            .app_name("openform")
                            .reason("An AI is working")
                            .create()
                            .ok();
                    }
                }
                (Some(Body::TurnEnded(_)), Some(turn)) => {
                    let mut work = hold(&working);
                    work.turns.remove(&turn);
                    if work.turns.is_empty() {
                        work.awake = None;
                        drop(work);
                        tell(&app, "The AI is done", "Come and see what it made.");
                    }
                }
                (Some(Body::ApprovalRequested(asked)), _) => {
                    tell(&app, "openform is waiting for you", &asked.title);
                }
                _ => {}
            }
        }
    });
}

/// A notification, only while openform is not the window in front.
fn tell(app: &AppHandle, title: &str, body: &str) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_focused().unwrap_or(true) {
        return;
    }
    // Neither is worth stopping work for. The taskbar entry or Dock icon asks for a
    // look too, where notifications are off.
    drop(window.request_user_attention(Some(tauri::UserAttentionType::Informational)));
    drop(app.notification().builder().title(title).body(body).show());
}
