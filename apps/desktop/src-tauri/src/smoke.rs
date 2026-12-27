//! Test builds only: reads the first screen as the user would see it, and waits
//! for a live event about a change to a real project (`src/smoke.ts`).
#![allow(clippy::print_stdout)]

use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

/// A cold machine without a message bus can take half a minute to open a window.
const LIMIT: Duration = Duration::from_secs(90);

/// Ends the app with 0 once the page shows the core's answer and a live event, or
/// with 1 when it has not after a while.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        let start = Instant::now();
        while start.elapsed() < LIMIT {
            if let Some(window) = app.get_webview_window("main") {
                let app = app.clone();
                let _ = window.eval_with_callback("document.body.innerText", move |text| {
                    let expected = concat!("Version ", env!("CARGO_PKG_VERSION"), " is ready.");
                    let live = "Live event 1: brief changed.";
                    if text.contains(expected) && text.contains(live) {
                        println!("The page shows: {text}");
                        app.exit(0);
                    }
                });
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        println!("The page never showed the core's answer and a live event.");
        // Not `app.exit`: that closes the open window first (`close.rs`), and the
        // app then ends with 0, as if all were well.
        std::process::exit(1);
    });
}
