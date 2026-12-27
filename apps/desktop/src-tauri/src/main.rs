//! The desktop shell. It opens a window, passes messages on, and nothing else
//! (decision 0001).

// A release build on Windows would otherwise open a console window as well.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "smoke")]
mod smoke;
#[cfg(any(feature = "smoke", feature = "e2e"))]
mod test_data;
mod transport;

use std::sync::Arc;

use openform_core::Core;
use tauri::Manager;

fn main() -> Result<(), tauri::Error> {
    let builder = tauri::Builder::default();
    // Lets a test drive the window over WebDriver. It listens on this computer
    // only, and only when TAURI_WEBDRIVER_PORT is set.
    #[cfg(feature = "e2e")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    builder
        .setup(|app| {
            #[cfg(not(any(feature = "smoke", feature = "e2e")))]
            let data = app.path().app_data_dir()?;
            #[cfg(any(feature = "smoke", feature = "e2e"))]
            let data = test_data::data_folder()?;
            app.manage(Arc::new(Core::new(data)));
            #[cfg(feature = "smoke")]
            smoke::watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![transport::request])
        .run(tauri::generate_context!())
}
