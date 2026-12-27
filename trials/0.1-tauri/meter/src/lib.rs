//! One-command benchmark.
//!
//! The app is launched once per scenario and told what to do through
//! environment variables. It appends timestamped marks to a file, and this
//! crate reads them to know when to measure. Any shell that writes the same
//! marks can be measured the same way, which is how Electron is compared.

mod memory;
mod tree;

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tree::{Sample, Watcher};

pub const ENV_DIR: &str = "OPENFORM_BENCH_DIR";
pub const ENV_SCENARIO: &str = "OPENFORM_BENCH_SCENARIO";
pub const ENV_QUICK: &str = "OPENFORM_BENCH_QUICK";

const SAMPLE_EVERY: Duration = Duration::from_millis(500);
const MIB: f64 = 1024.0 * 1024.0;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mark {
    pub name: String,
    pub epoch_ms: f64,
}

pub fn epoch_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
        * 1000.0
}

/// Called by the app being measured.
pub fn append_mark(dir: &Path, name: &str) -> std::io::Result<()> {
    use std::io::Write;
    let line = json!({ "name": name, "epochMs": epoch_ms() }).to_string() + "\n";
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("marks.jsonl"))?
        .write_all(line.as_bytes())
}

/// Reads complete lines only, because the app may be half way through one.
fn read_marks(dir: &Path) -> Vec<Mark> {
    let text = std::fs::read_to_string(dir.join("marks.jsonl")).unwrap_or_default();
    let whole = text.rfind('\n').map_or("", |i| &text[..i]);
    whole
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect()
}

pub struct Options {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub label: String,
    pub out: PathBuf,
    pub quick: bool,
    /// False for Electron, which brings its own web view.
    pub system_web_view: bool,
    pub scenarios: Vec<String>,
}

struct Launch {
    marks: Vec<Mark>,
    spawned_ms: f64,
    samples: Vec<Sample>,
    window: Option<(Instant, Instant)>,
    result: Option<Value>,
    error: Option<String>,
}

struct KillOnDrop(Child);
impl Drop for KillOnDrop {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn launch(opts: &Options, scenario: &str, limit: Duration) -> std::io::Result<Launch> {
    let dir = std::env::temp_dir().join(format!(
        "openform-bench-{}-{}",
        std::process::id(),
        epoch_ms() as u64
    ));
    std::fs::create_dir_all(&dir)?;
    let mut watcher = Watcher::new(opts.system_web_view)?;

    let mut cmd = Command::new(&opts.program);
    cmd.args(&opts.args)
        .env(ENV_DIR, &dir)
        .env(ENV_SCENARIO, scenario)
        .stdout(Stdio::null())
        .stderr(Stdio::from(std::fs::File::create(dir.join("stderr.txt"))?));
    if opts.quick {
        cmd.env(ENV_QUICK, "1");
    }
    let spawned_ms = epoch_ms();
    let started = Instant::now();
    let mut child = KillOnDrop(cmd.spawn()?);
    watcher.follow(child.0.id());

    let mut out = Launch {
        marks: vec![],
        spawned_ms,
        samples: vec![],
        window: None,
        result: None,
        error: None,
    };
    let mut begin = None;
    let mut next_sample = Instant::now();
    loop {
        out.marks = read_marks(&dir);
        let has = |name: &str| out.marks.iter().any(|m| m.name == name);
        if has("measure-begin") && out.window.is_none() {
            let now = Instant::now();
            let ended = has("measure-end");
            if begin.is_none() || ended || now >= next_sample {
                out.samples.push(watcher.sample());
                next_sample = now + SAMPLE_EVERY;
            }
            let from = *begin.get_or_insert(now);
            if ended {
                out.window = Some((from, now));
            }
        }
        if has("done") {
            break;
        }
        if let Some(status) = child.0.try_wait()? {
            out.marks = read_marks(&dir);
            if !out.marks.iter().any(|m| m.name == "done") {
                out.error = Some(format!("app exited early: {status}"));
            }
            break;
        }
        if started.elapsed() > limit {
            out.error = Some(format!("no finish after {} s", limit.as_secs()));
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    // Give the app a moment to leave by itself so its web view closes cleanly.
    for _ in 0..60 {
        if child.0.try_wait()?.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    drop(child);
    if out.error.is_some() {
        let text = std::fs::read_to_string(dir.join("stderr.txt")).unwrap_or_default();
        let tail: Vec<&str> = text.lines().rev().take(8).collect();
        eprintln!("[{scenario}] {:?}\n{}", out.error, tail.join("\n"));
    }
    out.result = std::fs::read_to_string(dir.join("result.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok());
    if let Some(e) = out.result.as_ref().and_then(|r| r["error"].as_str()) {
        eprintln!("[{scenario}] page reported: {e}");
        out.error.get_or_insert_with(|| e.to_string());
    }
    let _ = std::fs::remove_dir_all(&dir);
    // The next launch must not inherit web view processes from this one.
    std::thread::sleep(Duration::from_millis(1500));
    Ok(out)
}

pub fn median(values: &[f64]) -> Option<f64> {
    let mut v = values.to_vec();
    v.sort_by(f64::total_cmp);
    let n = v.len();
    match n {
        0 => None,
        _ if n % 2 == 1 => Some(v[n / 2]),
        _ => Some((v[n / 2 - 1] + v[n / 2]) / 2.0),
    }
}

fn usage(l: &Launch) -> Value {
    let fair: Vec<f64> = l
        .samples
        .iter()
        .map(|s| s.fair_bytes as f64 / MIB)
        .collect();
    let resident: Vec<f64> = l
        .samples
        .iter()
        .map(|s| s.resident_bytes as f64 / MIB)
        .collect();
    let cpu = match (l.window, l.samples.first(), l.samples.last()) {
        (Some((a, b)), Some(first), Some(last)) if b > a => {
            let (used, ended) = tree::cpu_between(first, last);
            // Never report a figure that silently misses a process.
            (ended == 0).then(|| used as f64 / ((b - a).as_secs_f64() * 1000.0) * 100.0)
        }
        _ => None,
    };
    json!({
        "memoryMedianMiB": median(&fair),
        "memoryPeakMiB": fair.iter().copied().reduce(f64::max),
        "residentSumMedianMiB": median(&resident),
        "cpuPercentOfOneCore": cpu,
        "samples": l.samples.len(),
        "unreadableProcesses": l.samples.last().map(|s| s.unreadable),
        "processes": l.samples.last().map(|s| &s.by_name),
    })
}

fn machine() -> Value {
    let Ok(mut sys) = sysinfo::System::new() else {
        return json!({});
    };
    sys.refresh_memory();
    sys.refresh_cpu_all();
    json!({
        "os": sysinfo::System::long_os_version().ok(),
        "arch": std::env::consts::ARCH,
        "cpu": sys.cpus().first().map(|c| c.brand().trim().to_string()),
        "threads": sys.cpus().len(),
        "memoryGiB": (sys.total_memory() as f64 / MIB / 1024.0 * 10.0).round() / 10.0,
        "githubRunner": std::env::var_os("GITHUB_ACTIONS").is_some(),
    })
}

/// Returns true when every scenario finished.
pub fn run(opts: &Options) -> std::io::Result<bool> {
    let mut ok = true;
    let mut report = json!({
        "label": opts.label,
        "quick": opts.quick,
        "epochMs": epoch_ms(),
        "machine": machine(),
        "memoryMethod": memory::METHOD,
    });

    for scenario in &opts.scenarios {
        eprintln!("[{}] {scenario}", opts.label);
        if scenario == "start" {
            let mut times = vec![];
            let mut steps: std::collections::BTreeMap<String, Vec<f64>> = Default::default();
            for _ in 0..if opts.quick { 3 } else { 6 } {
                let l = launch(opts, scenario, Duration::from_secs(90))?;
                ok &= l.error.is_none();
                for m in &l.marks {
                    steps
                        .entry(m.name.clone())
                        .or_default()
                        .push(m.epoch_ms - l.spawned_ms);
                }
                match l.marks.iter().find(|m| m.name == "first-frame") {
                    Some(m) => times.push(m.epoch_ms - l.spawned_ms),
                    None => ok = false,
                }
            }
            report["start"] = json!({
                "firstLaunchMs": times.first(),
                "laterMedianMs": median(times.get(1..).unwrap_or_default()),
                "allMs": times,
                "stepsMs": steps,
            });
            continue;
        }
        // Working off a queue that built up can take minutes on a slow machine.
        let limit = Duration::from_secs(match scenario.as_str() {
            "probe" => 1500,
            "hold" => 420,
            s if s.starts_with("events") => 420,
            _ => 240,
        });
        let l = launch(opts, scenario, limit)?;
        ok &= l.error.is_none();
        report[scenario] = json!({ "error": l.error, "usage": usage(&l), "page": l.result });
    }

    if let Some(dir) = opts.out.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&opts.out, serde_json::to_string_pretty(&report)? + "\n")?;
    println!("{}", summary(&report));
    println!("Full results: {}", opts.out.display());
    Ok(ok)
}

fn show(v: &Value, unit: &str) -> String {
    v.as_f64()
        .map_or("untested".into(), |n| format!("{n:.1}{unit}"))
}

pub fn summary(r: &Value) -> String {
    let m = &r["machine"];
    let mut rows = vec![
        (
            "First launch to first 3D frame".to_string(),
            show(&r["start"]["firstLaunchMs"], " ms"),
        ),
        (
            "Later launches, median".into(),
            show(&r["start"]["laterMedianMs"], " ms"),
        ),
        (
            "Idle memory with no 3D view, median".into(),
            show(&r["blank"]["usage"]["memoryMedianMiB"], " MiB"),
        ),
        (
            "Idle memory, median".into(),
            show(&r["idle"]["usage"]["memoryMedianMiB"], " MiB"),
        ),
        (
            "Idle processor, share of one core".into(),
            show(&r["idle"]["usage"]["cpuPercentOfOneCore"], "%"),
        ),
        (
            "Active memory, median".into(),
            show(&r["active"]["usage"]["memoryMedianMiB"], " MiB"),
        ),
        (
            "Active memory, peak".into(),
            show(&r["active"]["usage"]["memoryPeakMiB"], " MiB"),
        ),
        (
            "Active processor, share of one core".into(),
            show(&r["active"]["usage"]["cpuPercentOfOneCore"], "%"),
        ),
    ];
    let page = &r["active"]["page"];
    let f = &page["frames"];
    rows.push(("Frame time, median".into(), show(&f["medianMs"], " ms")));
    rows.push((
        "Frame time, 95th percentile".into(),
        show(&f["p95Ms"], " ms"),
    ));
    rows.push(("Frames a second".into(), show(&f["fps"], "")));
    rows.push((
        "Cost of one finished frame, mean".into(),
        show(&page["finishedFrame"]["meanMs"], " ms"),
    ));
    rows.push(("Triangles".into(), show(&page["scene"]["triangles"], "")));
    rows.push((
        "Graphics".into(),
        page["renderer"].as_str().unwrap_or("untested").into(),
    ));
    if let Some(list) = r["sustained"]["page"]["tenSecondBuckets"].as_array() {
        let fps: Vec<String> = list.iter().map(|b| show(&b["fps"], "")).collect();
        rows.push(("Frames a second, every ten seconds".into(), fps.join(", ")));
    }
    for scenario in ["events-batched", "events-channel", "events-emit"] {
        let t = &r[scenario]["page"]["events"];
        if t.is_object() {
            let b = &t["steady"];
            rows.push((
                format!(
                    "Events by {}, highest steady rate, scene still",
                    t["transport"].as_str().unwrap_or("?")
                ),
                match b["ratePerS"].as_f64() {
                    Some(rate) => format!(
                        "{rate:.0}/s, delay {} median, {} at 95%, {} lost, {} out of order",
                        show(&b["delayMedianMs"], " ms"),
                        show(&b["delayP95Ms"], " ms"),
                        b["lost"],
                        b["reordered"]
                    ),
                    None => "none passed".into(),
                },
            ));
            for w in t["whileDrawing"].as_array().into_iter().flatten() {
                rows.push((
                    format!("Same at {}/s while the scene draws", w["ratePerS"]),
                    format!(
                        "delay {} median, {} at 95%, {} lost, {} out of order, {} frames a second",
                        show(&w["delayMedianMs"], " ms"),
                        show(&w["delayP95Ms"], " ms"),
                        w["lost"],
                        w["reordered"],
                        show(&w["frames"]["fps"], "")
                    ),
                ));
            }
        }
    }
    let mut s = format!(
        "### {} on {}\n\n{}, {} threads, {} GiB{}\n\n| Measure | Result |\n| --- | --- |\n",
        r["label"].as_str().unwrap_or("app"),
        m["os"].as_str().unwrap_or("unknown system"),
        m["cpu"].as_str().unwrap_or("unknown processor"),
        m["threads"],
        m["memoryGiB"],
        if m["githubRunner"] == true {
            ". GitHub machine without a real graphics card"
        } else {
            ""
        },
    );
    for (k, v) in rows {
        s += &format!("| {k} | {v} |\n");
    }
    s
}

/// Parses the arguments after `--bench`.
pub fn options(args: impl Iterator<Item = String>, this_app: PathBuf) -> Result<Options, String> {
    let system = std::env::consts::OS;
    let mut o = Options {
        program: this_app,
        args: vec![],
        label: "tauri".into(),
        out: format!("openform-bench-{system}-{}.json", std::env::consts::ARCH).into(),
        quick: false,
        system_web_view: true,
        scenarios: [
            "start",
            "blank",
            "idle",
            "active",
            "sustained",
            "events-batched",
            "events-channel",
            "events-emit",
        ]
        .map(String::from)
        .to_vec(),
    };
    let mut args = args;
    while let Some(a) = args.next() {
        let mut value = || args.next().ok_or(format!("{a} needs a value"));
        match a.as_str() {
            "--quick" => o.quick = true,
            "--out" => o.out = value()?.into(),
            "--label" => o.label = value()?,
            "--only" => o.scenarios = value()?.split(',').map(String::from).collect(),
            "--program" => {
                o.program = value()?.into();
                o.system_web_view = false;
                o.args = args.collect();
                break;
            }
            other => return Err(format!("unknown option {other}")),
        }
    }
    Ok(o)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn median_of_odd_even_and_none() {
        assert_eq!(median(&[3.0, 1.0, 2.0]), Some(2.0));
        assert_eq!(median(&[4.0, 1.0, 2.0, 3.0]), Some(2.5));
        assert_eq!(median(&[]), None);
    }

    #[test]
    fn unmeasured_values_say_untested() {
        let s = summary(&json!({ "label": "x", "machine": {} }));
        assert!(s.contains("| Idle memory, median | untested |"));
    }

    #[test]
    fn reads_only_whole_marks() {
        let dir = std::env::temp_dir().join(format!("openform-marks-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        append_mark(&dir, "first-frame").unwrap();
        use std::io::Write;
        std::fs::OpenOptions::new()
            .append(true)
            .open(dir.join("marks.jsonl"))
            .unwrap()
            .write_all(b"{\"name\":\"do")
            .unwrap();
        let marks = read_marks(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(marks.len(), 1);
        assert_eq!(marks[0].name, "first-frame");
    }

    #[test]
    fn another_program_can_be_measured() {
        let args = [
            "--quick",
            "--label",
            "electron",
            "--program",
            "e",
            "a",
            "--b",
        ]
        .map(String::from);
        let o = options(args.into_iter(), "me".into()).unwrap();
        assert!(o.quick);
        assert_eq!((o.program.to_str().unwrap(), o.args.len()), ("e", 2));
        assert!(options(["--nope".to_string()].into_iter(), "me".into()).is_err());
    }
}
