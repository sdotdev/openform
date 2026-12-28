//! Test builds only: reads the first screen as the user would see it, waits for a
//! live event about a change to a real project (`src/smoke.ts`), and then looks
//! that no other window may call openform's commands.
#![allow(clippy::print_stdout)]

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::preview_window;

/// A cold machine without a message bus can take half a minute to open a window.
const LIMIT: Duration = Duration::from_secs(90);

/// openform's commands, asked for from the page this is run in. `pick_folder` is
/// left out: were it ever allowed, it would open a dialog and wait for a person.
///
/// Asked again after some seconds without an answer: on Linux, what a page asks in its
/// very first moment is now and then lost.
const ASK: &str = r#"
if (!window.asked || (window.asked === "waiting" && Date.now() - window.askedAt > 3000)) {
  window.asked = "waiting";
  window.askedAt = Date.now();
  const commands = ["request", "listen", "projects_folder", "open_offer", "open_preview", "page_listens", "close_answer"];
  const ask = (command) => window.__TAURI_INTERNALS__.invoke(command, {}).then(
    () => command + " answered",
    (why) => command + (String(why).includes("not allowed") ? " refused" : " failed: " + why),
  );
  Promise.all(commands.map(ask)).then((all) => { window.asked = all.join(", "); });
}
window.asked
"#;

/// Ends the app with 0 once the page shows the core's answer and a live event, and
/// other windows are refused, or with 1 when that has not happened after a while.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        let start = Instant::now();
        while start.elapsed() < LIMIT {
            let expected = concat!("Version ", env!("CARGO_PKG_VERSION"), " is ready.");
            let live = "Live event 1: brief changed.";
            let shown = app
                .get_webview_window("main")
                .and_then(|window| read(&window, "document.body.innerText"));
            if let Some(text) = shown.filter(|t| t.contains(expected) && t.contains(live)) {
                println!("The page shows: {text}");
                match others_are_refused(&app, start) {
                    Ok(()) => app.exit(0),
                    Err(why) => fail(&why),
                }
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        fail("The page never showed the core's answer and a live event.");
    });
}

fn fail(why: &str) {
    println!("{why}");
    // Not `app.exit`: that closes the open window first (`close.rs`), and the
    // app then ends with 0, as if all were well.
    std::process::exit(1);
}

fn read(window: &WebviewWindow, script: &str) -> Option<String> {
    let (tell, told) = mpsc::channel();
    window
        .eval_with_callback(script, move |text| {
            let _ = tell.send(text);
        })
        .ok()?;
    told.recv_timeout(Duration::from_secs(5)).ok()
}

/// A second window, once with openform's own page and once with a page from a
/// server on this computer, as a project's preview will be.
fn others_are_refused(app: &AppHandle, start: Instant) -> Result<(), String> {
    let remote = serve().map_err(|why| format!("No test server: {why}."))?;
    let remote = remote.parse().map_err(|why| format!("{remote}: {why}."))?;
    let windows = [
        ("own-page", WebviewUrl::App("index.html".into())),
        ("remote-page", WebviewUrl::External(remote)),
    ];
    for (label, url) in windows {
        let window = WebviewWindowBuilder::new(app, label, url)
            .build()
            .map_err(|why| format!("No window {label}: {why}."))?;
        let answers = loop {
            if start.elapsed() >= LIMIT {
                return Err(format!("The window {label} never answered."));
            }
            // It arrives as JSON, so a text is in quotes.
            match read(&window, ASK) {
                Some(text) if text.contains("close_answer ") => break text,
                _ => std::thread::sleep(Duration::from_millis(100)),
            }
        };
        println!("The window {label} was told: {answers}");
        let mut each = answers.trim_matches('"').split(", ");
        if !each.all(|answer| answer.ends_with(" refused")) {
            return Err(format!("The window {label} was not refused every command."));
        }
    }
    // The start timer (packaging/measure.py) runs this build to its end. What the
    // preview's window is refused takes seconds that no user waits for, and
    // `pnpm smoke` tries it on every system.
    if std::env::var_os("OPENFORM_SMOKE_TIMED").is_some() {
        return Ok(());
    }
    preview_gets_nothing(app, start)
}

/// What a page in the preview's own window tries, besides the commands.
const REACH: &str = r#"
if (!window.tried) {
  window.tried = "waiting";
  const get = (url) => fetch(url).then(
    (reply) => url + (reply.ok ? " answered" : " refused"),
    () => url + " refused",
  );
  Promise.all([
    get("tauri://localhost/index.html"),
    get("http://tauri.localhost/index.html"),
    get("ipc://localhost/request"),
    get("http://ipc.localhost/request"),
    get("asset://localhost/etc/hostname"),
    get("http://asset.localhost/etc/hostname"),
  ]).then((all) => {
    all.push(window.opener ? "opener answered" : "opener refused");
    all.push(window.open("https://example.com/") ? "new window answered" : "new window refused");
    window.tried = all.join(", ");
  });
}
window.tried
"#;

/// The window that the preview really uses, with a page from a server on this computer.
fn preview_gets_nothing(app: &AppHandle, start: Instant) -> Result<(), String> {
    let remote = serve().map_err(|why| format!("No test server: {why}."))?;
    let url = remote.parse().map_err(|why| format!("{remote}: {why}."))?;
    let window =
        preview_window::build(app, url).map_err(|why| format!("No preview window: {why}."))?;
    for (script, last) in [(ASK, "close_answer "), (REACH, "new window ")] {
        let answers = loop {
            if start.elapsed() >= LIMIT {
                return Err("The preview window never answered.".into());
            }
            match read(&window, script) {
                Some(text) if text.contains(last) => break text,
                _ => std::thread::sleep(Duration::from_millis(100)),
            }
        };
        println!("The preview window was told: {answers}");
        let mut each = answers.trim_matches('"').split(", ");
        if !each.all(|answer| answer.ends_with(" refused")) {
            return Err("The preview window was not refused all of it.".into());
        }
    }
    // It may not leave its own address.
    let other = serve().map_err(|why| format!("No test server: {why}."))?;
    let leave = format!("location.href = '{other}'");
    window.eval(leave).map_err(|why| why.to_string())?;
    std::thread::sleep(Duration::from_secs(1));
    let at = read(&window, "location.href").unwrap_or_default();
    println!("The preview window stayed at {at}");
    if at.trim_matches('"') != remote {
        return Err("The preview window left its own address.".into());
    }
    Ok(())
}

/// One small page, on a port of its own, for as long as the app runs.
#[expect(
    clippy::disallowed_methods,
    reason = "a test build's own page, on this computer only, with nobody to ask"
)]
fn serve() -> std::io::Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let address = format!("http://{}/", listener.local_addr()?);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            // Each on its own: a web view may open a connection ahead of time and
            // say nothing on it, which must not keep the next one waiting.
            std::thread::spawn(move || {
                let asked = stream.read(&mut [0; 4096]);
                println!("The page from elsewhere was asked for: {asked:?}.");
                let page = "<!doctype html><title>A page from elsewhere</title>";
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}",
                    page.len()
                );
            });
        }
    });
    Ok(address)
}
