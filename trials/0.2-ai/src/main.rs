//! See README.md for how to run this.

use openform_ai_trial::recording::{Cleaner, Entry, Header, Source, parse, replay, update_events};
use openform_ai_trial::session::{Program, Session};
use openform_ai_trial::{Provider, scenario, scripted_model};
use std::path::{Path, PathBuf};

const HELP: &str = "\
openform-ai-trial run <codex|opencode> [scenario ...] [options]
openform-ai-trial replay <recording.jsonl ...>
openform-ai-trial update-events <recording.jsonl ...>   After changing the shared shape on purpose

Options for run:
  --scripted       Use our stand-in model on this computer. No account, no internet, no real replies.
  --own            Use the codex or opencode you installed and signed in to. Without it, the trial
                   uses its pinned copy in node_modules with an empty home folder.
  --model <name>   Ask for this model.
  --record <dir>   Save cleaned recordings. Read them before you share them.
  --verbose        Print every event.
Scenarios: reply approve refuse stop stop_waiting stop_command resume kill_command
           close_command (default: all of these)
           no_account usage_limit silent_limit safe_command stop_alone default_permissions (OpenCode only)";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("run") => run(&args[1..]),
        Some("replay") => args[1..].iter().try_for_each(|file| {
            let text = std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?;
            let events = replay(&parse(&text)?).map_err(|e| format!("{file}: {e}"))?;
            println!("replayed  {file}  ({} events match)", events.len());
            Ok(())
        }),
        Some("update-events") => args[1..].iter().try_for_each(|file| {
            let text = std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?;
            let entries = update_events(&parse(&text)?).map_err(|e| format!("{file}: {e}"))?;
            std::fs::write(file, to_text(&entries)).map_err(|e| format!("{file}: {e}"))
        }),
        _ => Err(HELP.into()),
    };
    if let Err(e) = result {
        eprintln!("{e}");
        std::process::exit(1);
    }
}

fn run(args: &[String]) -> Result<(), String> {
    let provider = match args.first().map(String::as_str) {
        Some("codex") => Provider::Codex,
        Some("opencode") => Provider::OpenCode,
        _ => return Err(HELP.into()),
    };
    let (mut names, mut scripted, mut own, mut verbose) = (vec![], false, false, false);
    let (mut model, mut record): (Option<String>, Option<PathBuf>) = (None, None);
    let mut rest = args[1..].iter();
    while let Some(a) = rest.next() {
        match a.as_str() {
            "--scripted" => scripted = true,
            "--own" => own = true,
            "--verbose" => verbose = true,
            "--model" => model = Some(rest.next().ok_or("--model needs a name")?.clone()),
            "--record" => record = Some(rest.next().ok_or("--record needs a folder")?.into()),
            a if a.starts_with("--") => return Err(format!("unknown option {a}\n\n{HELP}")),
            a => names.push(a.to_string()),
        }
    }
    if names.is_empty() {
        names = scenario::ALL.iter().map(|s| s.to_string()).collect();
    }
    let address = if scripted { Some(scripted_model::start().map_err(|e| e.to_string())?) } else { None };
    if scripted && provider == Provider::OpenCode {
        model = Some(format!("scripted/{}", scripted_model::NAME));
    }
    let mut failed = 0;
    for name in &names {
        let place = Place::new(name)?;
        let ask = name != "default_permissions";
        let program = program(provider, &place, address.as_deref(), own, ask)?;
        let mut session = Session::open(program, place.cleaner())?;
        session.verbose = verbose;
        let result = scenario::run(name, &mut session, &place.work, model.as_deref());
        let how = if scripted { "scripted model" } else { "live" };
        match &result {
            Ok(()) => println!("passed    {} {name} ({how})", provider.name()),
            Err(e) => {
                failed += 1;
                println!("FAILED    {} {name} ({how}): {e}", provider.name());
                if verbose {
                    eprintln!("{}", session.stderr());
                }
            }
        }
        session.close();
        if let (Some(dir), Ok(())) = (&record, &result) {
            save(dir, provider, name, scripted, &session.log)?;
        }
    }
    if failed > 0 { Err(format!("{failed} of {} failed", names.len())) } else { Ok(()) }
}

fn to_text<'a>(entries: impl IntoIterator<Item = &'a Entry>) -> String {
    entries.into_iter().map(|e| serde_json::to_string(e).unwrap() + "\n").collect()
}

fn save(dir: &Path, provider: Provider, name: &str, scripted: bool, log: &[Entry]) -> Result<(), String> {
    let program = log
        .iter()
        .find_map(|e| match e {
            Entry::Event { event: openform_ai_trial::event::Event::Connected { program, version, .. } } => {
                Some(format!("{program} {version}"))
            }
            _ => None,
        })
        .unwrap_or_default();
    let header = Entry::Header(Header {
        provider,
        scenario: name.into(),
        program,
        source: if scripted { Source::ScriptedModel } else { Source::Live },
        system: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
    });
    let text = to_text(std::iter::once(&header).chain(log));
    // A recording that does not replay is no use, so find out now.
    replay(&parse(&text)?)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let how = if scripted { "scripted" } else { "live" };
    let file = dir.join(format!("{}-{how}-{name}.jsonl", provider.name()));
    std::fs::write(file, text).map_err(|e| e.to_string())
}

/// A fresh folder pair per scenario, removed afterwards.
struct Place {
    root: PathBuf,
    home: PathBuf,
    work: PathBuf,
}

impl Place {
    fn new(name: &str) -> Result<Self, String> {
        let base = std::env::temp_dir().canonicalize().map_err(|e| e.to_string())?;
        // Windows adds \\?\ here, which many programs cannot read.
        let base = PathBuf::from(base.to_string_lossy().trim_start_matches(r"\\?\").to_string());
        let root = base.join(format!("openform-trial-{}-{name}", std::process::id()));
        let (home, work) = (root.join("home"), root.join("work"));
        for d in [&home, &work] {
            std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        Ok(Place { root, home, work })
    }

    fn cleaner(&self) -> Cleaner {
        let mut replace = vec![
            (self.work.display().to_string(), "/trial/work".to_string()),
            (self.home.display().to_string(), "/trial/home".to_string()),
            (self.root.display().to_string(), "/trial".to_string()),
        ];
        for key in ["HOME", "USERPROFILE"] {
            if let Ok(v) = std::env::var(key) {
                replace.push((v, "/home/user".into()));
            }
        }
        Cleaner { replace }
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn program(
    provider: Provider,
    place: &Place,
    scripted: Option<&str>,
    own: bool,
    ask: bool,
) -> Result<Program, String> {
    let here = Path::new(env!("CARGO_MANIFEST_DIR")).join("node_modules");
    let (path, mut args): (PathBuf, Vec<String>) = match (own, provider) {
        (true, p) => (find(p.name())?, vec![]),
        (false, Provider::Codex) => {
            (find("node")?, vec![here.join("@openai/codex/bin/codex.js").display().to_string()])
        }
        (false, Provider::OpenCode) => (here.join("opencode-ai/bin/opencode.exe"), vec![]),
    };
    // Only what a program needs to run. No keys or tokens from this shell are passed on.
    let mut env: Vec<(String, String)> = [
        "PATH",
        "LANG",
        "TERM",
        "TMPDIR",
        "TEMP",
        "TMP",
        "SystemRoot",
        "SYSTEMDRIVE",
        "WINDIR",
        "ComSpec",
        "PATHEXT",
        "ProgramFiles",
        "ProgramData",
        "NUMBER_OF_PROCESSORS",
        "PROCESSOR_ARCHITECTURE",
        "HTTPS_PROXY",
        "NODE_EXTRA_CA_CERTS",
        "SSL_CERT_FILE",
    ]
    .iter()
    .filter_map(|k| std::env::var(k).ok().map(|v| (k.to_string(), v)))
    // A proxy address can carry a name and password. Then the program goes without it.
    .filter(|(k, v)| k != "HTTPS_PROXY" || !v.contains('@'))
    .collect();
    let mut set = |k: &str, v: String| env.push((k.into(), v));
    if own {
        for k in [
            "HOME",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "XDG_CONFIG_HOME",
            "XDG_DATA_HOME",
            "CODEX_HOME",
        ] {
            if let Ok(v) = std::env::var(k) {
                set(k, v);
            }
        }
    } else {
        let home = place.home.display().to_string();
        set("HOME", home.clone());
        set("USERPROFILE", home.clone());
        set("APPDATA", place.home.join("AppData").display().to_string());
        set("LOCALAPPDATA", place.home.join("AppData").display().to_string());
    }
    match provider {
        Provider::Codex => {
            args.push("app-server".into());
            if let Some(address) = scripted {
                for c in [
                    "model_provider=\"scripted\"".to_string(),
                    format!("model=\"{}\"", scripted_model::NAME),
                    "model_providers.scripted.name=\"openform scripted model\"".into(),
                    format!("model_providers.scripted.base_url=\"{address}\""),
                    "model_providers.scripted.wire_api=\"responses\"".into(),
                ] {
                    args.extend(["-c".into(), c]);
                }
            }
        }
        Provider::OpenCode => {
            args.push("acp".into());
            // OpenCode runs commands without asking unless it is told to ask.
            let mut config = serde_json::json!({ "autoupdate": false, "share": "disabled" });
            if ask {
                config["permission"] = serde_json::json!({ "bash": "ask", "edit": "ask", "webfetch": "ask" });
            }
            if let Some(address) = scripted {
                config["enabled_providers"] = serde_json::json!(["scripted"]);
                config["provider"] = serde_json::json!({ "scripted": {
                    "npm": "@ai-sdk/openai-compatible", "name": "openform scripted model",
                    "options": { "baseURL": address, "apiKey": "none" },
                    "models": { scripted_model::NAME: { "name": "Scripted, not an AI", "tool_call": true } },
                }});
                config["small_model"] = format!("scripted/{}", scripted_model::NAME).into();
            }
            set("OPENCODE_CONFIG_CONTENT", config.to_string());
        }
    }
    Ok(Program { provider, path, args, cwd: place.work.clone(), env })
}

/// Looks a program up on PATH, including the .cmd files npm makes on Windows.
fn find(name: &str) -> Result<PathBuf, String> {
    let endings: &[&str] = if cfg!(windows) { &[".exe", ".cmd"] } else { &[""] };
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .flat_map(|d| endings.iter().map(move |e| d.join(format!("{name}{e}"))))
        .find(|p| p.is_file())
        .ok_or(format!("{name} is not installed"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opencode_is_always_told_to_ask() {
        let place = Place::new("unit-ask").unwrap();
        for scripted in [None, Some("http://127.0.0.1:1/v1")] {
            let p = program(Provider::OpenCode, &place, scripted, false, true).unwrap();
            let config = &p.env.iter().find(|(k, _)| k == "OPENCODE_CONFIG_CONTENT").unwrap().1;
            let config: serde_json::Value = serde_json::from_str(config).unwrap();
            for tool in ["bash", "edit", "webfetch"] {
                assert_eq!(config["permission"][tool], "ask", "{tool}");
            }
            assert!(!p.env.iter().any(|(k, _)| k.starts_with("CARGO")), "our environment leaked");
        }
    }
}
