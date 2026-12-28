//! The example that comes with openform: a desk arm with real shapes, whose lid is a bit
//! too low. It is inside the program itself, so it is there on every computer, without
//! a download or an account.
//!
//! `example/desk-arm` is an ordinary project folder without the readable copies of its
//! results, which openform makes when it opens a copy.

use std::path::{Path, PathBuf};

use openform_contracts::project::Project;

use crate::ProjectError;
use crate::error::At as _;
use crate::folder::{self, Files, PRIVATE};

/// Its folder and its project have this name, and a second copy has a number as well.
pub const NAME: &str = "Desk arm";
/// Far more than anyone wants beside each other.
const MOST: u32 = 1000;

macro_rules! files {
    ($($name:literal,)*) => {
        &[$(($name, include_bytes!(concat!("example/desk-arm/", $name)))),*]
    };
}

pub const FILES: &[(&str, &[u8])] = files![
    "artifacts/arm-code.json",
    "artifacts/arm-shape.json",
    "artifacts/base-code.json",
    "artifacts/base-shape.json",
    "artifacts/board-code.json",
    "artifacts/board-shape.json",
    "artifacts/files/019a69742a8e59168ec3815882c8f58f0cc6c6ae71d7a11b65144f068c6e4d85",
    "artifacts/files/0528f66a1a142a32db8afaceb58080558bcd61251c8d3dfdaabc5e0f5f8d525c",
    "artifacts/files/067803fe5aca0fcd156cd88c8239ec19e61e2d58fbf7255744c504620e3c1e2e",
    "artifacts/files/2cea81f81c7bdd5643006a1cb2b829c612c890628461c97c4d1847115e642a17",
    "artifacts/files/2f0fd78a91263ee7352df687964d366f9e7323d54cb0412cb1c1d73afeb5bcf1",
    "artifacts/files/4030c6fca447278ca6788b33786109ebb32188c5f89f92799170114cfdf66f76",
    "artifacts/files/4b848c37296f42ab033c07422ed1defe8ddec9a254190bd21461e628a30e1e62",
    "artifacts/files/530f7fbc4e5e2194e1a2631a536750dbc60bd5f8b9f74f6b7aeae3efd0f98e96",
    "artifacts/files/5ab367e6dce59f4d5cc83198e9673de58a37680f341596b7046756176282016a",
    "artifacts/files/5e10717b570f2904f27bbadceb0adef3fadc62c13f5413034cc63431bdd30eea",
    "artifacts/files/754be7463f93043578ec0756da705d4395b0f5037abf74bb823f0b20c813a276",
    "artifacts/files/7ba0de8294e32f2cae423842935bb3fc04573c0c7886b7510f68d67c45feae21",
    "artifacts/files/88b29cc2dde47d9580d05901798b23bb193ef0fdc02829363ace17e46f165b98",
    "artifacts/files/8cb526737bd0d22dba97daa6d284ea6a7e9a0a23927de32d81089b64476b1ae8",
    "artifacts/files/9357a62ff64503509f544052bc9587069fc92bde74e744ddc4d3d5ee2e0bd208",
    "artifacts/files/9403433aa778358670fbb27dbc47aaf2064c373956ea6c825dc6a64724985ab7",
    "artifacts/files/94a4691c8e078969076d81ed799e0f06083ae3fcd9e1c58e101d46d014a211c7",
    "artifacts/files/955b8360e07c6b5708bbedcae518fb5b48f9844f33a4717bdd513547c7d683f0",
    "artifacts/files/985138b8b9571d912c7e1963272880163b22c1cf6085bd0856d0761bd44366f5",
    "artifacts/files/9eb974ff0a4717e175074a5c14d5efb6a4a48a7d0a29dcbf5144739453b312a1",
    "artifacts/files/a58b42c7f40205c88622939adc20713339bdde7f064ef378ba3426963dd850a8",
    "artifacts/files/adce8e51428f86664ea7403947e4c4994e3a8b6cd7bbec63d2ed703b5b0e8fda",
    "artifacts/files/bd1a7d760e09102d37945aa781b23253a3792bbf9b26e8b6d7d59e1a1bc5c81f",
    "artifacts/files/c85899a2967446847836cbea6cbc3443f8b0c79a00f68ba2369a40e15bb01b29",
    "artifacts/files/ddc122c4dd098366eadbc323bbe4033daeb444581c22a1827d1c3d3934f6f129",
    "artifacts/files/e5dd089c69057a30bf26abc1af597a6076c273a351a6498b90f1b1f2f4b59238",
    "artifacts/files/f9446bb5cedf3bfa47324b8c53de2ad41e7fbb78ae3e79f1393fbce4dc3bb3b4",
    "artifacts/files/f998a3353fdce0be51a233b1931e59ff472e17aeea6149feaf1230faf250c002",
    "artifacts/firmware.json",
    "artifacts/lid-code.json",
    "artifacts/lid-shape.json",
    "artifacts/servo-code.json",
    "artifacts/servo-shape.json",
    "artifacts/sketch.json",
    "brief.md",
    "dossier.json",
    "friction/al-on-pla.json",
    "instances/arm.json",
    "instances/base.json",
    "instances/board.json",
    "instances/button.json",
    "instances/lid.json",
    "instances/light.json",
    "instances/resistor.json",
    "instances/shoulder.json",
    "joints/board-on-base.json",
    "joints/lid-on-base.json",
    "joints/servo-in-base.json",
    "joints/shoulder-turn.json",
    "materials/al-6061.json",
    "materials/pla.json",
    "openform.json",
    "parts/arm.json",
    "parts/base.json",
    "parts/board.json",
    "parts/button.json",
    "parts/lid.json",
    "parts/light.json",
    "parts/resistor.json",
    "parts/servo.json",
    "requirements/clear-lid.json",
    "simulations/press.json",
    "wires/button-ground.json",
    "wires/button-signal.json",
    "wires/light-ground.json",
    "wires/light-power.json",
    "wires/light-resistor.json",
    "wires/servo-ground.json",
    "wires/servo-power.json",
    "wires/servo-signal.json",
];

/// Where the contents of results are.
const CONTENTS: &str = "artifacts/files/";

/// A new project like the example, with an id of its own.
pub fn project(name: &str, now: jiff::Timestamp) -> Result<Project, ProjectError> {
    let records = FILES.iter().filter(|(path, _)| !path.starts_with(CONTENTS));
    let records: Files = records
        .map(|(path, bytes)| ((*path).into(), bytes.to_vec()))
        .collect();
    let mut project = folder::decode_each(&records)?;
    let fresh = folder::new_project(name, now).manifest;
    project.manifest.id = fresh.id;
    project.manifest.name = fresh.name;
    project.manifest.created_at = fresh.created_at;
    Ok(project)
}

/// What its results hold, by path.
pub fn contents() -> impl Iterator<Item = (&'static str, &'static [u8])> {
    let all = FILES.iter().copied();
    all.filter(|(path, _)| path.starts_with(CONTENTS))
}

/// Whether a folder holds nothing but what a copy left that was cut short, or nothing
/// at all. A copy may be put there without the user losing a byte. What cannot be read
/// was not left by one.
fn was_cut_short(place: &Path) -> bool {
    let only = |folder: &str, known: &[&str]| {
        folder::names(place, folder).is_ok_and(|names| {
            let mut names = names.iter();
            names.all(|name| known.contains(&&**name))
        })
    };
    // Each is written from its beginning, so half of it can be there.
    let is_ours = |name: String| {
        let path = format!("{CONTENTS}{name}");
        let whole = match &*name {
            ".gitattributes" => Some(folder::NO_NEW_LINES),
            _ => contents().find(|(known, _)| *known == path).map(|c| c.1),
        };
        let found = folder::read_file(place, &path).ok().flatten();
        whole.is_some_and(|whole| found.is_some_and(|found| whole.starts_with(&found)))
    };
    only("", &[PRIVATE, "artifacts"])
        && only("artifacts", &["files"])
        && folder::names(place, CONTENTS.trim_end_matches('/'))
            .is_ok_and(|names| names.into_iter().all(is_ours))
}

/// The first free place for a copy in `parent`, and its name. A folder that only holds
/// what a copy left that was cut short is free as well.
pub fn free_place(parent: &Path, after: u32) -> Result<(u32, PathBuf, String), ProjectError> {
    for n in after + 1..=MOST {
        let name = match n {
            1 => NAME.to_owned(),
            n => format!("{NAME} {n}"),
        };
        let place = parent.join(&name);
        let is_free = match place.symlink_metadata() {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
            Err(e) => return Err(e).at(&place),
            Ok(found) => found.is_dir() && was_cut_short(&place),
        };
        if is_free {
            return Ok((n, place, name));
        }
    }
    Err(ProjectError::Invalid(format!(
        "there are {MOST} copies of the example in {} already. Open one of them, or remove some",
        parent.display()
    )))
}
