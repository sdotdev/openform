//! What Tauri has no hook for, asked of the system's own web view. Printing and
//! fullscreen are refused on Linux, fullscreen is left again on Windows, and on
//! Windows every address is checked once more, for frames too. WebView2 sends a
//! navigation's request without waiting for that answer, so a document from
//! elsewhere is also answered here, before it leaves the computer.
//!
//! Attached before the window goes to the project's page, so nothing of that page
//! runs without them.
#![allow(unsafe_code)]

use std::sync::atomic::{AtomicU64, Ordering::SeqCst};

use tauri::WebviewWindow;

/// How often each was refused since openform started. The smoke test reads them.
pub static NEW_WINDOWS: AtomicU64 = AtomicU64::new(0);
pub static DOWNLOADS: AtomicU64 = AtomicU64::new(0);
#[cfg(target_os = "linux")]
pub static PRINTS: AtomicU64 = AtomicU64::new(0);
/// openform's own files, asked for by the preview's window (Windows only).
pub static OWN_FILES: AtomicU64 = AtomicU64::new(0);

pub fn refused(what: &AtomicU64) {
    what.fetch_add(1, SeqCst);
}

#[cfg(target_os = "linux")]
pub fn attach(window: &WebviewWindow, _origin: String) -> Result<(), String> {
    use webkit2gtk::WebViewExt;

    let attached = window.with_webview(|webview| {
        let view = webview.inner();
        // The system's print dialog holds openform's main thread until it is
        // closed, so no page may open it.
        view.connect_print(|_, _| {
            refused(&PRINTS);
            true
        });
        // In fullscreen the title, which says this is not openform, is gone.
        view.connect_enter_fullscreen(|_| true);
    });
    attached.map_err(|why| why.to_string())
}

#[cfg(windows)]
pub fn attach(window: &WebviewWindow, origin: String) -> Result<(), String> {
    let (tell, told) = std::sync::mpsc::channel();
    window
        .with_webview(move |webview| {
            let _ = tell.send(windows_guards::add(
                &webview.controller(),
                webview.environment(),
                origin,
            ));
        })
        .map_err(|why| why.to_string())?;
    // Without these the window must not show the page.
    told.recv_timeout(std::time::Duration::from_secs(30))
        .map_err(|why| why.to_string())?
        .map_err(|why| why.to_string())
}

#[cfg(windows)]
mod windows_guards {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
        ICoreWebView2, ICoreWebView2Controller, ICoreWebView2Environment,
        ICoreWebView2NavigationStartingEventArgs,
    };
    use webview2_com::{
        ContainsFullScreenElementChangedEventHandler, ExecuteScriptCompletedHandler,
        NavigationStartingEventHandler, WebResourceRequestedEventHandler, take_pwstr,
    };
    use windows_core::{BOOL, HSTRING, PCWSTR, PWSTR, Result};

    pub fn add(
        controller: &ICoreWebView2Controller,
        environment: ICoreWebView2Environment,
        origin: String,
    ) -> Result<()> {
        // SAFETY: WebView2 calls on the thread that made the web view, where
        // `with_webview` runs, with handlers that the web view keeps.
        unsafe {
            let view = controller.CoreWebView2()?;
            let mut token = 0;
            answer_elsewhere(&view, environment, origin.clone())?;
            view.add_NavigationStarting(&held(origin.clone(), false), &mut token)?;
            view.add_FrameNavigationStarting(&held(origin, true), &mut token)?;
            let handler = ContainsFullScreenElementChangedEventHandler::create(Box::new(
                |view: Option<ICoreWebView2>, _| {
                    let Some(view) = view else { return Ok(()) };
                    let mut full = BOOL::default();
                    view.ContainsFullScreenElement(&mut full)?;
                    if full.as_bool() {
                        let leave = HSTRING::from("document.exitFullscreen()");
                        let done = ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(())));
                        view.ExecuteScript(&leave, &done)?;
                    }
                    Ok(())
                },
            ));
            view.add_ContainsFullScreenElementChanged(&handler, &mut token)?;
        }
        Ok(())
    }

    /// Answers a request for a document from elsewhere with a refusal of its own.
    fn answer_elsewhere(
        view: &ICoreWebView2,
        environment: ICoreWebView2Environment,
        origin: String,
    ) -> Result<()> {
        let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            // SAFETY: as above.
            unsafe {
                let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
                args.ResourceContext(&mut context)?;
                // Tauri's own filters bring other requests here as well.
                if context != COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT {
                    return Ok(());
                }
                let mut address = PWSTR::null();
                args.Request()?.Uri(&mut address)?;
                if !openform_core::preview_keeps(&origin, &take_pwstr(address), false) {
                    let refusal = environment.CreateWebResourceResponse(
                        None,
                        403,
                        &HSTRING::from("Forbidden"),
                        PCWSTR::null(),
                    )?;
                    args.SetResponse(&refusal)?;
                }
            }
            Ok(())
        }));
        // SAFETY: as in `add`, whose thread this is.
        unsafe {
            let mut token = 0;
            view.AddWebResourceRequestedFilter(
                &HSTRING::from("*"),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
            )?;
            view.add_WebResourceRequested(&handler, &mut token)
        }
    }

    fn held(
        origin: String,
        frame: bool,
    ) -> webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2NavigationStartingEventHandler
    {
        NavigationStartingEventHandler::create(Box::new(
            move |_, args: Option<ICoreWebView2NavigationStartingEventArgs>| {
                let Some(args) = args else { return Ok(()) };
                // SAFETY: the arguments are alive for this call, and `take_pwstr`
                // frees the text that WebView2 made for us.
                unsafe {
                    let mut address = PWSTR::null();
                    // An address that cannot be asked for is refused as well.
                    let stays = args.Uri(&mut address).is_ok()
                        && openform_core::preview_keeps(&origin, &take_pwstr(address), frame);
                    if !stays {
                        args.SetCancel(true)?;
                    }
                }
                Ok(())
            },
        ))
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
pub fn attach(_window: &WebviewWindow, _origin: String) -> Result<(), String> {
    Ok(())
}
