//! The desktop shell. It opens a window, passes messages on, and nothing else
//! (decision 0001).

// A release build on Windows would otherwise open a console window as well.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "smoke")]
mod smoke;
mod transport;

use std::sync::Arc;

use openform_core::Core;
use tauri::Manager;

fn main() -> Result<(), tauri::Error> {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(not(feature = "smoke"))]
            let data = app.path().app_data_dir()?;
            #[cfg(feature = "smoke")]
            let data = smoke::data_folder()?;
            app.manage(Arc::new(Core::new(data)));
            #[cfg(feature = "smoke")]
            smoke::watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            transport::request,
            transport::pick_folder
        ])
        .run(tauri::generate_context!())
}
