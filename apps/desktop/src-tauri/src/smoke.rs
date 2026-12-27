//! Test builds only: reads the first screen as the user would see it.
#![allow(clippy::print_stdout)]

use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

/// A cold machine without a message bus can take half a minute to open a window.
const LIMIT: Duration = Duration::from_secs(90);

/// Ends the app with 0 once the page shows the core's answer, or with 1 when it
/// has not after a while.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        let start = Instant::now();
        while start.elapsed() < LIMIT {
            if let Some(window) = app.get_webview_window("main") {
                let app = app.clone();
                let _ = window.eval_with_callback("document.body.innerText", move |text| {
                    let expected = concat!("Version ", env!("CARGO_PKG_VERSION"), " is ready.");
                    if text.contains(expected) {
                        println!("The page shows: {text}");
                        app.exit(0);
                    }
                });
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        println!("The page never showed the core's answer.");
        app.exit(1);
    });
}
