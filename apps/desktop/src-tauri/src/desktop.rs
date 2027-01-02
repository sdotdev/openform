//! What a desktop app is expected to do: one copy at a time, its window where it
//! was left, the size of what it shows, and a word when it is wanted.

use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use openform_contracts::kinds::Body;
use openform_core::Core;
use tauri::{AppHandle, Builder, Manager, WebviewWindow, Wry};
use tauri_plugin_notification::NotificationExt;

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
                    // A new file: the old one was written without full screen in it, and
                    // would put everyone back in a window.
                    .with_filename("window.json")
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::SIZE
                            | tauri_plugin_window_state::StateFlags::POSITION
                            | tauri_plugin_window_state::StateFlags::MAXIMIZED
                            | tauri_plugin_window_state::StateFlags::FULLSCREEN,
                    )
                    .build(),
            );
    }
    shell.plugin(tauri_plugin_notification::init())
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
        WebPage::WhatsNew => format!("{HOME}/commits/main"),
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
    working
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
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
            let turn = event
                .context
                .turn_id
                .as_ref()
                .map(|id| id.as_str().to_owned());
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
