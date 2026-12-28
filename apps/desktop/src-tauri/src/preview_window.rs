//! The window that shows a project's own pages. It is given nothing: no command of
//! openform's or Tauri's, no other address, no new window, no download, no
//! permission, and web data that ends with it.

use std::borrow::Cow;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::time::Duration;

use openform_contracts::id::ProjectId;
use openform_core::Core;
use tauri::http::StatusCode;
use tauri::webview::{NewWindowResponse, PermissionResponse};
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "preview";

/// Counts the windows opened, so that only the newest one is watched.
#[derive(Default)]
pub struct Opened(AtomicU64);

/// Opens the preview of one project, at the address that the core has for it. The
/// page never names an address. It closes when that preview ends.
#[tauri::command]
pub async fn open_preview(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    opened: State<'_, Opened>,
    project_id: ProjectId,
) -> Result<(), String> {
    let url = core
        .preview_url(&project_id)
        .ok_or("The preview is not running.")?;
    let turn = opened.0.fetch_add(1, SeqCst) + 1;
    if let Some(old) = app.get_webview_window(LABEL) {
        old.destroy().map_err(|why| why.to_string())?;
    }
    let address = url.parse().map_err(|why| format!("{url}: {why}."))?;
    build(&app, address).map_err(|why| format!("The window did not open: {why}."))?;
    let core = Arc::clone(&core);
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_millis(300));
            if app.state::<Opened>().0.load(SeqCst) != turn {
                return;
            }
            let Some(window) = app.get_webview_window(LABEL) else {
                return;
            };
            if core.preview_url(&project_id).as_ref() != Some(&url) {
                if let Err(failed) = window.destroy() {
                    eprintln!("openform could not close the preview: {failed}");
                }
                return;
            }
        }
    });
    Ok(())
}

pub fn build(app: &AppHandle, url: Url) -> tauri::Result<WebviewWindow> {
    let origin = url.origin();
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("Preview: the project's own page, not openform")
        .inner_size(1000.0, 700.0)
        // Its own web data, kept nowhere.
        .incognito(true)
        .on_navigation(move |to| to.origin() == origin)
        // On Windows openform's own files have an http address, and Tauri lets the
        // asking window read them, so this window is given none of them.
        .on_web_resource_request(|_, response| {
            *response.status_mut() = StatusCode::FORBIDDEN;
            response.headers_mut().clear();
            *response.body_mut() = Cow::default();
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .build()
}
