//! Test builds only: where the app keeps its data while a test drives it.

use std::path::PathBuf;

use tauri::AppHandle;

/// Never the real one, so that a test cannot touch the user's list of projects.
pub fn data_folder() -> Result<PathBuf, std::env::VarError> {
    std::env::var("OPENFORM_TEST_DATA").map(PathBuf::from)
}

/// Beside it, so that a test makes nothing in the home folder of whoever runs it.
pub fn home_folder(_: &AppHandle) -> Result<PathBuf, std::env::VarError> {
    data_folder().map(|data| data.with_file_name("home"))
}
