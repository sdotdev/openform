//! Closing the window. The page may hold text that is not saved yet, so the
//! window waits while the page saves it, or keeps the window open.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::time::Duration;

use openform_core::Core;

use crate::{desktop, preview_window, view_window};
use tauri::menu::{Menu, MenuEvent, MenuItem, MenuItemKind};
use tauri::{AppHandle, Manager, RunEvent, State, Window, WindowEvent, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

/// A page that has not answered by now has stopped working, and the window
/// closes anyway. Longer than two saves may take.
const LIMIT: Duration = Duration::from_secs(45);

#[derive(Default)]
pub struct Closing {
    page_listens: AtomicBool,
    /// Raised by every question and every answer, so an old limit counts for nothing.
    turn: AtomicU64,
    /// The user said to quit although an AI is working.
    anyway: AtomicBool,
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::Destroyed = event
        && window.label().starts_with(view_window::LABEL)
    {
        view_window::gone(window.app_handle(), window.label());
    }
    // A preview and a view's window do not outlive openform's own window.
    if let WindowEvent::Destroyed = event
        && window.label() == "main"
    {
        view_window::close(window.app_handle(), None);
        for (label, preview) in window.app_handle().webview_windows() {
            if label.starts_with(preview_window::LABEL)
                && let Err(failed) = preview.destroy()
            {
                eprintln!("openform could not close the preview: {failed}");
            }
        }
    }
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    // Only openform's own window has text to save. Any other just closes: its
    // page could not answer, having no commands.
    if window.label() != "main" {
        return;
    }
    let closing = window.state::<Closing>();
    if desktop::busy(window.app_handle()) && !closing.anyway.load(SeqCst) {
        api.prevent_close();
        let window = window.clone();
        window
            .dialog()
            .message("An AI is still working. Quitting stops it.")
            .parent(&window)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Quit".into(),
                "Keep working".into(),
            ))
            .show({
                let window = window.clone();
                move |quit| {
                    if quit {
                        window.state::<Closing>().anyway.store(true, SeqCst);
                        if let Err(failed) = window.close() {
                            eprintln!("openform could not close its window: {failed}");
                        }
                    }
                }
            });
        return;
    }
    // Before the page listens there is nothing typed to lose.
    if !closing.page_listens.load(SeqCst) {
        return;
    }
    let Some(page) = window.app_handle().get_webview_window(window.label()) else {
        return;
    };
    if page
        .eval("dispatchEvent(new Event('openform:closing'))")
        .is_err()
    {
        return;
    }
    api.prevent_close();
    let asked = closing.turn.fetch_add(1, SeqCst) + 1;
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(LIMIT);
        if window.state::<Closing>().turn.load(SeqCst) == asked
            && let Err(failed) = window.destroy()
        {
            eprintln!("openform could not close its window: {failed}");
        }
    });
}

/// The id of openform's own Quit item.
const QUIT: &str = "quit";

/// The usual Mac menu with openform's Quit in place of the system's, which ends
/// the app without asking any window.
pub fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(first)) = menu.items()?.into_iter().next() {
        let theirs = first.items()?.iter().position(|item| {
            matches!(item, MenuItemKind::Predefined(item)
                if item.text().is_ok_and(|text| text.trim_start_matches('&').starts_with("Quit")))
        });
        if let Some(at) = theirs {
            first.remove_at(at)?;
        }
        first.append(&MenuItem::with_id(
            app,
            QUIT,
            "Quit openform",
            true,
            Some("CmdOrCtrl+Q"),
        )?)?;
    }
    // Cmd+W closes a project here (features/shell/desktop.ts), not the window.
    for item in menu.items()? {
        let MenuItemKind::Submenu(submenu) = item else {
            continue;
        };
        let close = submenu.items()?.iter().position(|item| {
            matches!(item, MenuItemKind::Predefined(item)
                if item.text().is_ok_and(|text| text.trim_start_matches('&').starts_with("Close")))
        });
        if let Some(at) = close {
            submenu.remove_at(at)?;
        }
    }
    Ok(menu)
}

pub fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    if event.id() == QUIT && !close_every_window(app) {
        app.exit(0);
    }
}

/// An exit asked for while a window is open goes through that window's close. At
/// the end the core ends every agent, so that none is cut off without a word.
pub fn on_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::ExitRequested { api, .. } if close_every_window(app) => api.prevent_exit(),
        RunEvent::Exit => app.state::<Arc<Core>>().close(),
        _ => {}
    }
}

/// Asks each window to close, as its close button does. Says if there was one.
fn close_every_window(app: &AppHandle) -> bool {
    let windows = app.webview_windows();
    for window in windows.values() {
        if let Err(failed) = window.close() {
            eprintln!("openform could not ask its window to close: {failed}");
        }
    }
    !windows.is_empty()
}

#[tauri::command]
pub fn page_listens(closing: State<'_, Closing>) {
    closing.page_listens.store(true, SeqCst);
}

#[tauri::command]
pub fn close_answer(
    window: Window,
    closing: State<'_, Closing>,
    close: bool,
) -> Result<(), tauri::Error> {
    closing.turn.fetch_add(1, SeqCst);
    if close {
        window.destroy()?;
    } else {
        // The window stays, so the next close asks again while an AI works.
        closing.anyway.store(false, SeqCst);
    }
    Ok(())
}
