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
    "artifacts/files/0528f66a1a142a32db8afaceb58080558bcd61251c8d3dfdaabc5e0f5f8d525c",
    "artifacts/files/0d5ae44388db93235d904b55a9e736e17d97147cdf8c5a7b4a972dc164609b34",
    "artifacts/files/1e913a056c27b7829eee2e7bd15c168e9744cad023b93e657edb0a71fe77ce36",
    "artifacts/files/2b683e726a11dd0c3cc2cf3bc41e8fe873a0b87cf861f7b06a6c962f4daf5683",
    "artifacts/files/2cea81f81c7bdd5643006a1cb2b829c612c890628461c97c4d1847115e642a17",
    "artifacts/files/2f0fd78a91263ee7352df687964d366f9e7323d54cb0412cb1c1d73afeb5bcf1",
    "artifacts/files/38b22109ec1a28a4ca5b667f84d69b61160345793ed2c92763bb0f7562e52efe",
    "artifacts/files/50d3c6aabcbff5d4ad2f6b3f01214808652ecff3525a8b66bdf809141c147d95",
    "artifacts/files/5e10717b570f2904f27bbadceb0adef3fadc62c13f5413034cc63431bdd30eea",
    "artifacts/files/82268b50d2a624cdad0e796d9375166af70578728b3dd0f133adee20abaab1c2",
    "artifacts/files/88f9f57b4b6370b108b114018710a3350bc307d1013fdf8013983f22ce5d10ad",
    "artifacts/files/95e2f4edd9d109c3df0f56453011d12a4fc539b5d0d25cc011de7962f8c6f610",
    "artifacts/files/9eb974ff0a4717e175074a5c14d5efb6a4a48a7d0a29dcbf5144739453b312a1",
    "artifacts/files/adce8e51428f86664ea7403947e4c4994e3a8b6cd7bbec63d2ed703b5b0e8fda",
    "artifacts/files/af4d4207da8750d0c0fe64e6cddda9c6712b84a3cfb7d0fb6e33ab9eea438342",
    "artifacts/files/bfa61caf7e762c99d72b3d3e6ae6d8ff2ad5ddb9c5a59685f897870694cb230f",
    "artifacts/files/c85899a2967446847836cbea6cbc3443f8b0c79a00f68ba2369a40e15bb01b29",
    "artifacts/files/f998a3353fdce0be51a233b1931e59ff472e17aeea6149feaf1230faf250c002",
    "artifacts/firmware.json",
    "artifacts/lid-code.json",
    "artifacts/lid-shape.json",
    "artifacts/sketch.json",
    "brief.md",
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
