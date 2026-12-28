//! The tool server on its own, for tests. In the app it is `openform --tools <folder>`.

use std::process::ExitCode;

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1);
    match args.next() {
        Some(flag) if flag == openform_tools::FLAG => openform_tools::run(args),
        _ => ExitCode::from(2),
    }
}
