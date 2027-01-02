//! The desktop shell. It opens a window, passes messages on, and nothing else
//! (decision 0001).

// A release build on Windows would otherwise open a console window as well.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod close;
mod desktop;
mod icons;
#[cfg(target_os = "linux")]
mod no_gpu;
mod preview_guards;
mod preview_window;
#[cfg(feature = "smoke")]
mod smoke;
mod speech;
#[cfg(any(feature = "smoke", feature = "e2e"))]
mod test_data;
mod transport;
#[cfg(feature = "update-test")]
mod update_test;
mod updates;
mod view_window;

use std::sync::Arc;

use openform_contracts::event::Source;
use openform_core::Core;
use tauri::http::header::{CONTENT_SECURITY_POLICY, HeaderValue};
use tauri::{LogicalSize, Manager, WebviewWindowBuilder};

/// The name of the web view's store that goes with a test data folder.
#[cfg(feature = "e2e")]
fn store_of(data: &std::path::Path) -> [u8; 16] {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let half = |salt: u8| {
        let mut hasher = DefaultHasher::new();
        (salt, data).hash(&mut hasher);
        hasher.finish().to_le_bytes()
    };
    let mut name = [0; 16];
    name[..8].copy_from_slice(&half(1));
    name[8..].copy_from_slice(&half(2));
    name
}

/// The policy of the sealed frame that runs scripts for parts (decision 0041). It is stricter than the app's,
/// and only this one file gets it. The frame has the same one in itself.
const SCRIPT_FRAME: &str = "sandbox allow-scripts; default-src 'none'; script-src 'sha256-BIfbpsWVJniTiy3FBL+YX9iQd7mt/3Gihje4NppR264=' 'wasm-unsafe-eval'; worker-src blob:";

/// The policy of the frame that shows a page of the simulated board (`src/twin/phone-frame.html`). The page
/// is what a sketch chose to send, so only the frame's own script runs.
const PHONE_FRAME: &str = "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'sha256-tiO3KCFs7KxWcFPDccjgvd1P19JSqugJe9JLr9VNr+c='; style-src 'unsafe-inline'; img-src data:; form-action 'none'";

fn is_phone_frame(path: &str) -> bool {
    path.strip_prefix("/assets/phone-frame-")
        .is_some_and(|rest| rest.ends_with(".html") && !rest.contains('/'))
}

/// Whether this is `packages/script/src/frame.html`, by the name that the build gives it.
fn is_script_frame(path: &str) -> bool {
    path.strip_prefix("/assets/frame-")
        .is_some_and(|rest| rest.ends_with(".html") && !rest.contains('/'))
}

/// Gives each sealed frame its own policy, in each window that shows the app's page.
fn frame_policy(
    request: tauri::http::Request<Vec<u8>>,
    response: &mut tauri::http::Response<std::borrow::Cow<'static, [u8]>>,
) {
    let path = request.uri().path();
    let policy = if is_script_frame(path) {
        SCRIPT_FRAME
    } else if is_phone_frame(path) {
        PHONE_FRAME
    } else {
        return;
    };
    response
        .headers_mut()
        .insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(policy));
}

/// Whether an address is openform's own page, as each system names it.
fn is_own_page(url: &tauri::Url) -> bool {
    let bundled = matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
    );
    // `pnpm tauri dev` serves the page from the build tool.
    let served = tauri::is_dev() && url.host_str() == Some("localhost");
    bundled || served || url.as_str() == "about:blank"
}

/// The window as it opens: the size asked for, or less where the screen has less room.
fn opening_size(wanted: (f64, f64), free: LogicalSize<f64>) -> (f64, f64) {
    // A little room around it, so that it reads as a window.
    let fit = |wanted: f64, free: f64| wanted.min(free * 0.95).floor();
    (fit(wanted.0, free.width), fit(wanted.1, free.height))
}

fn main() -> Result<std::process::ExitCode, tauri::Error> {
    // An agent program runs openform this way for its tools. No window opens.
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|flag| flag == openform_tools::FLAG) {
        return Ok(openform_tools::run(args));
    }
    // Before the window: the web view reads the switch when it starts.
    #[cfg(target_os = "linux")]
    no_gpu::restart_if_needed();
    let mut shell = desktop::plugins(tauri::Builder::default())
        .plugin(tauri_plugin_dialog::init())
        .manage(close::Closing::default())
        .manage(updates::Waiting::default())
        .manage(preview_window::Opened::default())
        .manage(view_window::Looking::default())
        .manage(speech::Speech::default())
        .on_window_event(close::on_window_event)
        .setup(|app| {
            #[cfg(not(any(feature = "smoke", feature = "e2e")))]
            let data = app.path().app_data_dir()?;
            #[cfg(any(feature = "smoke", feature = "e2e"))]
            let data = test_data::data_folder()?;
            #[cfg(not(any(feature = "smoke", feature = "e2e")))]
            let (core, source) = (Core::new(data.clone()), Source::Live);
            #[cfg(any(feature = "smoke", feature = "e2e"))]
            let (core, source) = (Core::for_tests(data.clone()), Source::Test);
            let core = Arc::new(core);
            openform_crew::join(&core, data, source);
            desktop::follow(app.handle(), &core);
            app.manage(core);
            // The windows of the configuration are opened here and not by Tauri, which gives every file one policy.
            for window in &app.config().app.windows {
                let mut built = WebviewWindowBuilder::from_config(app, window)?;
                // Smaller on a small screen, so that all of it is on screen.
                if let Ok(Some(screen)) = app.primary_monitor() {
                    let free = screen.work_area().size.to_logical(screen.scale_factor());
                    let (width, height) = opening_size((window.width, window.height), free);
                    built = built.inner_size(width, height);
                }
                // The page draws the title bar (features/shell/Header.tsx). A Mac keeps its
                // three buttons, over the start of that bar.
                #[cfg(target_os = "macos")]
                let built = built
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true)
                    .traffic_light_position(tauri::LogicalPosition::new(14.0, 20.0));
                #[cfg(not(target_os = "macos"))]
                let built = built.decorations(false);
                // Full screen until the user leaves it: what they left it as is
                // restored after this (desktop.rs).
                #[cfg(not(any(feature = "smoke", feature = "e2e")))]
                let built = built.fullscreen(true);
                let window = built.on_web_resource_request(frame_policy).build()?;
                #[cfg(target_os = "linux")]
                speech::allow_microphone(&window);
                #[cfg(not(target_os = "linux"))]
                drop(window);
            }
            #[cfg(feature = "smoke")]
            smoke::watch(app.handle().clone());
            #[cfg(feature = "update-test")]
            update_test::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            transport::request,
            transport::listen,
            transport::next_question,
            transport::answer_question,
            transport::pick_folder,
            transport::projects_folder,
            transport::open_offer,
            transport::open_source,
            transport::programs_here,
            transport::get_program,
            transport::open_in,
            preview_window::open_preview,
            view_window::open_view,
            view_window::view_request,
            close::page_listens,
            close::close_answer,
            desktop::set_zoom,
            desktop::toggle_full_screen,
            desktop::show_folder,
            desktop::open_web,
            updates::update_check,
            updates::update_install,
            speech::speech_start,
            speech::speech_feed,
            speech::speech_stop
        ]);
    #[cfg(any(feature = "update-test", feature = "updates"))]
    {
        shell = shell.plugin(tauri_plugin_updater::Builder::new().build());
    }
    // Lets a test drive the window over WebDriver. It listens on this computer
    // only, and only when TAURI_WEBDRIVER_PORT is set.
    #[cfg(feature = "e2e")]
    {
        shell = shell.plugin(tauri_plugin_wdio_webdriver::init());
    }
    // Elsewhere there is no menu, and quitting is closing the window.
    if cfg!(target_os = "macos") {
        shell = shell.menu(close::menu).on_menu_event(close::on_menu_event);
    }
    #[cfg_attr(not(feature = "e2e"), allow(unused_mut))]
    let mut context = tauri::generate_context!();
    // WKWebView ignores a test's own folders, and keeps what a page stores (unsaved
    // text, the open tab) per app. So a test build on macOS takes a store for each
    // test data folder: empty at first, and there again after a restart.
    #[cfg(feature = "e2e")]
    for window in &mut context.config_mut().app.windows {
        window.profile_identifier = Some(store_of(&test_data::data_folder().unwrap_or_default()));
    }
    shell.build(context)?.run(close::on_run_event);
    Ok(std::process::ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_openforms_own_page_is_one_that_a_view_window_may_go_to() {
        let url = |text: &str| tauri::Url::parse(text).unwrap();
        for own in ["tauri://localhost/index.html", "http://tauri.localhost/"] {
            assert!(is_own_page(&url(own)), "{own}");
        }
        for other in [
            "https://example.com/",
            "http://tauri.localhost.example.com/",
            "file:///etc/passwd",
            "data:text/html,x",
        ] {
            assert!(!is_own_page(&url(other)), "{other}");
        }
    }

    #[test]
    fn the_window_opens_as_asked_or_as_the_screen_allows() {
        let asked = (1440.0, 900.0);
        assert_eq!(opening_size(asked, LogicalSize::new(2560.0, 1400.0)), asked);
        assert_eq!(
            opening_size(asked, LogicalSize::new(1366.0, 728.0)),
            (1297.0, 691.0)
        );
    }

    #[test]
    fn the_sealed_frame_has_its_own_policy_and_nothing_else_does() {
        let frame = include_str!("../../../../packages/script/src/frame.html");
        let own = SCRIPT_FRAME
            .strip_prefix("sandbox allow-scripts; ")
            .unwrap();
        assert!(frame.contains(&format!("content=\"{own}\"")));
        assert!(is_script_frame("/assets/frame-Ab_1-x.html"));
        for other in [
            "/index.html",
            "/",
            "/assets/frame-a.js",
            "/assets/frame-a/b.html",
            "/x/assets/frame-a.html",
        ] {
            assert!(!is_script_frame(other), "{other}");
        }
        let phone = include_str!("../../src/twin/phone-frame.html");
        let own = PHONE_FRAME
            .strip_prefix("sandbox allow-scripts allow-forms; ")
            .unwrap();
        assert!(phone.contains(&format!("content=\"{own}\"")));
        assert!(is_phone_frame("/assets/phone-frame-Ab_1-x.html"));
        assert!(
            !is_phone_frame("/assets/frame-a.html")
                && !is_script_frame("/assets/phone-frame-a.html")
        );
    }
}
