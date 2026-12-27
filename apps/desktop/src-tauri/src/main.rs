//! The desktop shell. It opens a window, passes messages on, and nothing else
//! (decision 0001).

// A release build on Windows would otherwise open a console window as well.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "smoke")]
mod smoke;
mod transport;
#[cfg(feature = "update-test")]
mod update_test;

use std::sync::Arc;

use openform_core::Core;
use tauri::Manager;

fn main() -> Result<(), tauri::Error> {
    let builder = tauri::Builder::default();
    #[cfg(feature = "update-test")]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .setup(|app| {
            #[cfg(not(feature = "smoke"))]
            let data = app.path().app_data_dir()?;
            #[cfg(feature = "smoke")]
            let data = smoke::data_folder()?;
            app.manage(Arc::new(Core::new(data)));
            #[cfg(feature = "smoke")]
            smoke::watch(app.handle().clone());
            #[cfg(feature = "update-test")]
            update_test::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![transport::request])
        .run(tauri::generate_context!())
}
