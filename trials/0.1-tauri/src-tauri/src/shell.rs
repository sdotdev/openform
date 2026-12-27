use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use openform_trial_core::{run_stream, Clock, JointEvent, StreamReport, StreamSpec};
use openform_trial_meter as meter;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State};

struct Shell {
    clock: Clock,
    cancel: Mutex<Arc<AtomicBool>>,
    bench_dir: Option<PathBuf>,
}

/// Asks macOS not to slow the app down while a stream runs. Without it the
/// system stretches short sleeps once the user has been still for a while.
struct Awake {
    #[cfg(target_os = "macos")]
    token:
        objc2::rc::Retained<objc2::runtime::ProtocolObject<dyn objc2::runtime::NSObjectProtocol>>,
}

impl Awake {
    #[cfg(target_os = "macos")]
    fn hold() -> Self {
        use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
        let options = NSActivityOptions::UserInitiatedAllowingIdleSystemSleep
            | NSActivityOptions::LatencyCritical;
        let reason = NSString::from_str("Streaming simulation events");
        Self {
            token: NSProcessInfo::processInfo().beginActivityWithOptions_reason(options, &reason),
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn hold() -> Self {
        Self {}
    }
}

#[cfg(target_os = "macos")]
impl Drop for Awake {
    fn drop(&mut self) {
        // SAFETY: the token came from beginActivityWithOptions and is ended once.
        unsafe { objc2_foundation::NSProcessInfo::processInfo().endActivity(&self.token) }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Transport {
    /// Tauri's event system, one message per event.
    Event,
    /// A Tauri channel, one message per event or one per batch.
    Channel,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BenchConfig {
    scenario: String,
    quick: bool,
    shell_version: String,
    webview_version: Option<String>,
}

#[tauri::command]
fn now_ns(state: State<'_, Shell>) -> u64 {
    state.clock.now_ns()
}

/// Runs one stream and resolves with what was sent once the sender is finished.
/// Starting a stream stops the one before it.
#[tauri::command]
async fn start_stream(
    app: AppHandle,
    state: State<'_, Shell>,
    transport: Transport,
    spec: StreamSpec,
    channel: Channel<Vec<JointEvent>>,
) -> Result<StreamReport, String> {
    let cancel = Arc::new(AtomicBool::new(false));
    std::mem::replace(&mut *state.cancel.lock().unwrap(), cancel.clone())
        .store(true, Ordering::Relaxed);
    let clock = state.clock;
    tauri::async_runtime::spawn_blocking(move || {
        let _awake = Awake::hold();
        run_stream(
            spec,
            clock,
            &cancel,
            &mut |events: Vec<JointEvent>| match transport {
                Transport::Event => app.emit("joints", events),
                Transport::Channel => channel.send(events),
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn stop_stream(state: State<'_, Shell>) {
    state.cancel.lock().unwrap().store(true, Ordering::Relaxed);
}

#[tauri::command]
fn bench_config(state: State<'_, Shell>) -> Option<BenchConfig> {
    state.bench_dir.as_ref()?;
    Some(BenchConfig {
        scenario: std::env::var(meter::ENV_SCENARIO).ok()?,
        quick: std::env::var_os(meter::ENV_QUICK).is_some(),
        shell_version: format!("Tauri {}", tauri::VERSION),
        webview_version: tauri::webview_version().ok(),
    })
}

#[tauri::command]
fn bench_mark(state: State<'_, Shell>, name: String) -> Result<(), String> {
    match &state.bench_dir {
        Some(dir) => meter::append_mark(dir, &name).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

fn save(state: &Shell, result: &serde_json::Value) -> Result<(), String> {
    match &state.bench_dir {
        Some(dir) => {
            std::fs::write(dir.join("result.json"), result.to_string()).map_err(|e| e.to_string())
        }
        None => Ok(()),
    }
}

#[tauri::command]
fn bench_save(state: State<'_, Shell>, result: serde_json::Value) -> Result<(), String> {
    save(&state, &result)
}

/// Saves the page's results, tells the meter it is finished, and quits.
#[tauri::command]
fn bench_finish(
    app: AppHandle,
    state: State<'_, Shell>,
    result: serde_json::Value,
) -> Result<(), String> {
    save(&state, &result)?;
    if let Some(dir) = &state.bench_dir {
        meter::append_mark(dir, "done").map_err(|e| e.to_string())?;
        app.exit(0);
    }
    Ok(())
}

/// Notes a moment during start, when being measured.
pub fn note(name: &str) {
    if let Some(dir) = std::env::var_os(meter::ENV_DIR) {
        let _ = meter::append_mark(&PathBuf::from(dir), name);
    }
}

pub fn run() {
    let bench_dir = std::env::var_os(meter::ENV_DIR).map(PathBuf::from);
    let benching = bench_dir.is_some();
    let builder = tauri::Builder::default();
    #[cfg(feature = "e2e")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init());

    builder
        .manage(Shell {
            clock: Clock::start(),
            cancel: Mutex::default(),
            bench_dir,
        })
        .invoke_handler(tauri::generate_handler![
            now_ns,
            start_stream,
            stop_stream,
            bench_config,
            bench_mark,
            bench_save,
            bench_finish
        ])
        .setup(move |app| {
            note("window-created");
            if benching {
                // Web views stop drawing when their window is covered.
                if let Some(w) = app.get_webview_window("main") {
                    w.set_always_on_top(true)?;
                    w.set_focus()?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the trial app could not start");
}
