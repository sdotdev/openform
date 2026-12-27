//! The desktop shell. It opens a window, passes messages on, and nothing else
//! (decision 0001).

// A release build on Windows would otherwise open a console window as well.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod close;
#[cfg(target_os = "linux")]
mod no_gpu;
#[cfg(feature = "smoke")]
mod smoke;
mod transport;

use std::sync::Arc;

use openform_core::Core;
use tauri::Manager;

fn main() -> Result<(), tauri::Error> {
    // Before the window: the web view reads the switch when it starts.
    #[cfg(target_os = "linux")]
    no_gpu::restart_if_needed();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(close::Closing::default())
        .on_window_event(close::on_window_event)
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
            transport::pick_folder,
            close::page_listens,
            close::close_answer
        ])
        .run(tauri::generate_context!())
}
