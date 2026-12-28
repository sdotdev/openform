//! The tool server on its own, for tests. In the app it is `openform --tools <folder>`.

use std::process::ExitCode;

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1);
    match (args.next(), args.next()) {
        (Some(flag), Some(folder)) if flag == openform_tools::FLAG => {
            openform_tools::run(&folder, args.next().as_deref())
        }
        _ => ExitCode::from(2),
    }
}
