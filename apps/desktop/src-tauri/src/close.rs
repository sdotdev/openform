//! Closing the window. The page may hold text that is not saved yet, so the
//! window waits while the page saves it, or keeps the window open.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::time::Duration;

use tauri::{Manager, State, Window, WindowEvent};

/// A page that has not answered by now has stopped working, and the window
/// closes anyway. Longer than two saves may take.
const LIMIT: Duration = Duration::from_secs(45);

#[derive(Default)]
pub struct Closing {
    page_listens: AtomicBool,
    /// Raised by every question and every answer, so an old limit counts for nothing.
    turn: AtomicU64,
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let closing = window.state::<Closing>();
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
    }
    Ok(())
}
