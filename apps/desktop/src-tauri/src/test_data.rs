//! Test builds only: where the app keeps its data while a test drives it.

use std::path::PathBuf;

/// Never the real one, so that a test cannot touch the user's list of projects.
pub fn data_folder() -> Result<PathBuf, std::env::VarError> {
    std::env::var("OPENFORM_TEST_DATA").map(PathBuf::from)
}
