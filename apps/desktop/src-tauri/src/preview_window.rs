//! The window that shows a project's own pages. It is given nothing: no command of
//! openform's or Tauri's, no other address, no new window, no download, no
//! permission, and web data that ends with it.

use std::borrow::Cow;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use openform_contracts::id::ProjectId;
use openform_core::Core;
use tauri::http::StatusCode;
use tauri::webview::{NewWindowResponse, PermissionResponse};
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::preview_guards::{self, DOWNLOADS, NEW_WINDOWS, OWN_FILES, refused};

/// What the label of each preview window begins with. No capability names one.
pub const LABEL: &str = "preview-";

/// The newest preview window. Held while one is opened, so that two presses
/// cannot make two.
#[derive(Default)]
pub struct Opened(Mutex<Newest>);

#[derive(Default)]
struct Newest {
    count: u64,
    /// What it shows, and its label.
    window: Option<(String, String)>,
}

/// Opens the preview of one project, at the address that the core has for it. The
/// page never names an address. It closes when that preview ends.
#[tauri::command]
pub async fn open_preview(
    app: AppHandle,
    core: State<'_, Arc<Core>>,
    project_id: ProjectId,
) -> Result<(), String> {
    let url = core
        .preview_url(&project_id)
        .ok_or("The preview is not running.")?;
    let shows = format!("{project_id:?} {url}");
    let Some(label) = show(&app, &shows, &url)? else {
        return Ok(());
    };
    let core = Arc::clone(&core);
    let mut picks = core.preview_picks(&project_id);
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_millis(300));
            // Each watches its own window only, so none is ever left unwatched.
            let Some(window) = app.get_webview_window(&label) else {
                return;
            };
            if core.preview_url(&project_id).as_ref() != Some(&url) {
                if let Err(failed) = window.destroy() {
                    eprintln!("openform could not close the preview: {failed}");
                }
                return;
            }
            // Once something was clicked, openform comes back to where it is asked for.
            let before = std::mem::replace(&mut picks, core.preview_picks(&project_id));
            if picks > before
                && let Some(main) = app.get_webview_window("main")
                && let Err(failed) = main.unminimize().and_then(|()| main.set_focus())
            {
                eprintln!("openform could not come to the front: {failed}");
            }
        }
    });
    Ok(())
}

/// Brings the window that already shows this to the front, or opens a new one in
/// place of the old. The label of a new one is returned.
pub fn show(app: &AppHandle, shows: &str, url: &str) -> Result<Option<String>, String> {
    let opened = app.state::<Opened>();
    let mut newest = opened.0.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((what, label)) = &newest.window
        && let Some(window) = app.get_webview_window(label)
    {
        if what == shows {
            window
                .unminimize()
                .and_then(|()| window.set_focus())
                .map_err(|why| format!("The window did not come to the front: {why}."))?;
            return Ok(None);
        }
        window.destroy().map_err(|why| why.to_string())?;
    }
    let address = url.parse().map_err(|why| format!("{url}: {why}."))?;
    // A label of its own: the old window's name is taken until it is gone.
    newest.count += 1;
    let label = format!("{LABEL}{}", newest.count);
    build(app, &label, address).map_err(|why| format!("The window did not open: {why}."))?;
    newest.window = Some((shows.into(), label.clone()));
    Ok(Some(label))
}

/// The window itself. It starts empty, and goes to the page once it is guarded.
/// Not to be called from the main thread.
fn build(app: &AppHandle, label: &str, url: Url) -> Result<WebviewWindow, String> {
    let origin = url.origin();
    let written = origin.ascii_serialization();
    let empty = Url::parse("about:blank").map_err(|why| why.to_string())?;
    let empty = WebviewUrl::External(empty);
    let window = WebviewWindowBuilder::new(app, label, empty)
        .title("Preview: the project's own page, not openform")
        .inner_size(1000.0, 700.0)
        // Its own web data, kept nowhere.
        .incognito(true)
        .on_navigation(move |to| {
            println!("DIAG asks to go to {to}");
            to.origin() == origin || to.as_str() == "about:blank"
        })
        // On Windows openform's own files have an http address, and Tauri lets the
        // asking window read them, so this window is given none of them.
        .on_web_resource_request(|_, response| {
            refused(&OWN_FILES);
            *response.status_mut() = StatusCode::FORBIDDEN;
            response.headers_mut().clear();
            *response.body_mut() = Cow::default();
        })
        .on_page_load(|window, load| {
            println!("DIAG load {} {:?} {}", window.label(), load.event(), load.url());
        })
        .on_new_window(|_, _| {
            refused(&NEW_WINDOWS);
            NewWindowResponse::Deny
        })
        .on_download(|_, _| {
            refused(&DOWNLOADS);
            false
        })
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .build()
        .map_err(|why| why.to_string())?;
    let shown = preview_guards::attach(&window, written)
        .and_then(|()| window.navigate(url).map_err(|why| why.to_string()));
    if let Err(failed) = shown {
        if let Err(left) = window.destroy() {
            eprintln!("openform could not close the preview: {left}");
        }
        return Err(failed);
    }
    Ok(window)
}
