#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::process::ExitCode;

#[cfg(target_os = "macos")]
mod mac;
mod shell;

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some("--bench") {
        shell::note("process-running");
        shell::run();
        return ExitCode::SUCCESS;
    }
    let done = std::env::current_exe()
        .map_err(|e| e.to_string())
        .and_then(|me| openform_trial_meter::options(args, me))
        .and_then(|o| openform_trial_meter::run(&o).map_err(|e| e.to_string()));
    match done {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(e) => {
            eprintln!("benchmark failed: {e}");
            ExitCode::from(2)
        }
    }
}
