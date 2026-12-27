//! Writes every damaged project into a folder, to open by hand or from the
//! whole-app tests: `cargo run -p openform-damaged-projects -- <new folder>`.

use std::io::{self, Write as _};
use std::path::PathBuf;

fn main() -> io::Result<()> {
    let Some(parent) = std::env::args_os().nth(1).map(PathBuf::from) else {
        return Err(io::Error::other("say which folder to write them into"));
    };
    std::fs::create_dir_all(&parent)?;
    for case in openform_damaged_projects::all() {
        let folder = case.make(&parent)?;
        writeln!(io::stdout(), "{}: {}", folder.display(), case.about)?;
    }
    Ok(())
}
