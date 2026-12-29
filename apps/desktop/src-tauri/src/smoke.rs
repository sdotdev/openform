//! Test builds only: reads the first screen as the user would see it, waits for a
//! live event about a change to a real project (`src/smoke.ts`), and then looks
//! that no other window may call openform's commands.
#![allow(clippy::print_stdout)]

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::preview_guards::{DOWNLOADS, NEW_WINDOWS};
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
  const commands = ["request", "listen", "projects_folder", "open_offer", "open_source", "programs_here", "open_in", "open_preview", "page_listens",
    "plugin:window|close", "plugin:event|listen", "plugin:webview|create_webview_window", "plugin:dialog|open",
    "plugin:opener|open_url", "close_answer",
    "next_question", "answer_question"];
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
    let (remote, asked) = serve().map_err(|why| format!("No test server: {why}."))?;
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
    // A window that does show the page says so. `stays_at_home` counts on it.
    until(start, "A page that was shown never said so", || {
        asked.shown.load(SeqCst) > 0
    })?;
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
    all.push(window.open("https://example.com/") ? "new window answered" : "new window refused");
    window.tried = all.join(", ");
  });
}
window.tried
"#;

const DOWNLOAD: &str = r#"
const link = document.createElement("a");
link.href = URL.createObjectURL(new Blob(["x"], { type: "application/octet-stream" }));
link.download = "from-the-preview.txt";
document.body.append(link);
link.click();
"#;

const KEEP: &str =
    r#"localStorage.setItem("kept", "yes"); document.cookie = "kept=yes; max-age=600"; "set""#;
const KEPT: &str =
    r#"String(localStorage.getItem("kept")) + " " + (document.cookie || "no-cookie")"#;

/// The window that the preview really uses, with a page from a server on this computer.
fn preview_gets_nothing(app: &AppHandle, start: Instant) -> Result<(), String> {
    let (remote, _) = serve().map_err(|why| format!("No test server: {why}."))?;
    let (label, window) = one_at_a_time(app, start, &remote)?;
    // Without this WebKitGTK refuses `window.open` itself, and openform's refusal
    // would go untried.
    #[cfg(target_os = "linux")]
    window
        .with_webview(|webview| {
            use webkit2gtk::{SettingsExt, WebViewExt};
            if let Some(settings) = webview.inner().settings() {
                settings.set_javascript_can_open_windows_automatically(true);
            }
        })
        .map_err(|why| why.to_string())?;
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
    until(start, "openform never refused a new window", || {
        NEW_WINDOWS.load(SeqCst) > 0
    })?;
    // A page on Windows cannot tell the 403 from any other failure.
    #[cfg(windows)]
    if crate::preview_guards::OWN_FILES.load(SeqCst) == 0 {
        return Err("openform's own files were never refused to the preview.".into());
    }
    window.eval(DOWNLOAD).map_err(|why| why.to_string())?;
    until(start, "openform never refused a download", || {
        DOWNLOADS.load(SeqCst) > 0
    })?;
    // A print dialog would hold the main thread, and nothing below would answer.
    #[cfg(target_os = "linux")]
    {
        window
            .eval("window.print()")
            .map_err(|why| why.to_string())?;
        until(start, "openform never refused to print", || {
            crate::preview_guards::PRINTS.load(SeqCst) > 0 && read(&window, "1").is_some()
        })?;
    }
    stays_at_home(&window, &remote)?;
    // Its web data ends with it.
    read(&window, KEEP).ok_or("The preview window kept nothing to try with.")?;
    window.destroy().map_err(|why| why.to_string())?;
    until(start, "The preview window stayed", || {
        app.get_webview_window(&label).is_none()
    })?;
    let (_, window) = opened(app, "again", &remote)?;
    at_home(start, &window, &remote)?;
    let kept = read(&window, KEPT).unwrap_or_default();
    println!("A new preview window found: {kept}");
    if kept.trim_matches('"') != "null no-cookie" {
        return Err("The preview window kept web data.".into());
    }
    window.destroy().map_err(|why| why.to_string())
}

fn until(start: Instant, or: &str, mut done: impl FnMut() -> bool) -> Result<(), String> {
    while !done() {
        if start.elapsed() >= LIMIT {
            return Err(format!("{or}."));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

fn opened(app: &AppHandle, shows: &str, url: &str) -> Result<(String, WebviewWindow), String> {
    let label = preview_window::show(app, shows, url)?.ok_or("No new preview window.")?;
    let window = app
        .get_webview_window(&label)
        .ok_or("The preview window is not there.")?;
    Ok((label, window))
}

fn at_home(start: Instant, window: &WebviewWindow, home: &str) -> Result<(), String> {
    let mut tries = 0;
    let shown = until(start, "The preview window never showed its page", || {
        let at = read(window, "location.href");
        tries += 1;
        if tries % 5 == 1 {
            println!(
                "DIAG {} try {tries} read {at:?}, url {:?}, visible {:?}",
                window.label(),
                window.url(),
                window.is_visible()
            );
        }
        // Does going there again help?
        if tries == 4 {
            println!("DIAG goes again: {:?}", home.parse().map(|to| window.navigate(to)));
        }
        at.is_some_and(|at| at.trim_matches('"') == home)
    });
    println!("DIAG {} after {tries} tries: {shown:?}", window.label());
    shown
}

/// Opening what is open keeps the window, and opening something else leaves one.
fn one_at_a_time(
    app: &AppHandle,
    start: Instant,
    url: &str,
) -> Result<(String, WebviewWindow), String> {
    let previews = || {
        app.webview_windows()
            .keys()
            .filter(|label| label.starts_with(preview_window::LABEL))
            .count()
    };
    let mut newest = opened(app, "first", url)?;
    for shows in ["second", "third", "fourth"] {
        newest = opened(app, shows, url)?;
        if preview_window::show(app, shows, url)?.is_some() {
            return Err("Opening the open preview made another window.".into());
        }
        until(start, "Two preview windows stayed", || previews() == 1)?;
    }
    at_home(start, &newest.1, url)?;
    Ok(newest)
}

/// It may not leave its own address, by itself or in a frame.
fn stays_at_home(window: &WebviewWindow, home: &str) -> Result<(), String> {
    let (other, asked) = serve().map_err(|why| format!("No test server: {why}."))?;
    // Rust's `url` cannot read a name like this, and Tauri allows what it cannot read.
    let unread = other.replace("127.0.0.1", "xn--a.localhost");
    for script in [
        format!("location.href = '{other}'"),
        format!("location.href = '{unread}'"),
        format!(
            "for (const src of ['{other}', '{unread}']) document.body.append(Object.assign(document.createElement('iframe'), {{ src }}))"
        ),
    ] {
        window.eval(script).map_err(|why| why.to_string())?;
        std::thread::sleep(Duration::from_secs(1));
    }
    let at = read(window, "location.href").unwrap_or_default();
    let (times, shown) = (asked.times.load(SeqCst), asked.shown.load(SeqCst));
    println!(
        "The preview window stayed at {at}. The other server was asked {times} times, and its page was shown {shown} times"
    );
    if at.trim_matches('"') != home || shown > 0 {
        return Err("The preview window left its own address.".into());
    }
    // WebView2 sends a refused navigation's request without waiting, so on Windows
    // this holds only because the request is answered inside openform.
    if times > 0 {
        return Err("The preview window asked another address for a page.".into());
    }
    Ok(())
}

/// How often the page from elsewhere was asked for, and how often it was shown:
/// its script ran.
#[derive(Default)]
struct Asked {
    times: AtomicU64,
    shown: AtomicU64,
}

/// One small page, on a port of its own, for as long as the app runs.
#[expect(
    clippy::disallowed_methods,
    reason = "a test build's own page, on this computer only, with nobody to ask"
)]
fn serve() -> std::io::Result<(String, Arc<Asked>)> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let address = format!("http://{}/", listener.local_addr()?);
    let asked_times = Arc::new(Asked::default());
    let count = Arc::clone(&asked_times);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let count = Arc::clone(&count);
            // Each on its own: a web view may open a connection ahead of time and
            // say nothing on it, which must not keep the next one waiting.
            std::thread::spawn(move || {
                let mut request = [0; 4096];
                let asked = stream.read(&mut request);
                if request.starts_with(b"GET /shown ") {
                    count.shown.fetch_add(1, SeqCst);
                } else if matches!(asked, Ok(length) if length > 0) {
                    count.times.fetch_add(1, SeqCst);
                }
                // Its first line and its name say which try asked.
                let text = String::from_utf8_lossy(&request);
                let which: Vec<_> = text.lines().take(2).collect();
                println!("The page from elsewhere was asked for: {which:?}, {asked:?}.");
                let page = "<!doctype html><title>A page from elsewhere</title><script>new Image().src = '/shown'</script>";
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}",
                    page.len()
                );
            });
        }
    });
    Ok((address, asked_times))
}
