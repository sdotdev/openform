/// openform's own commands. Each needs a permission, which only the window
/// `main` is given (capabilities/main.json), so that no other window can call one,
/// whatever it shows. A new command goes here, there and into `main.rs`.
const COMMANDS: &[&str] = &[
    "request",
    "listen",
    "next_question",
    "answer_question",
    "pick_folder",
    "projects_folder",
    "open_offer",
    "programs_here",
    "open_in",
    "open_preview",
    "page_listens",
    "close_answer",
];

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))?;
    Ok(())
}
