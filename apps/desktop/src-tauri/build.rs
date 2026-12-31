/// openform's own commands. Each needs a permission. The window `main` is given
/// them (capabilities/main.json), and a view's window two of them alone
/// (capabilities/view.json). No other window can call one, whatever it shows. A new command goes here, there and into `main.rs`.
const COMMANDS: &[&str] = &[
    "request",
    "listen",
    "next_question",
    "answer_question",
    "pick_folder",
    "projects_folder",
    "open_offer",
    "open_source",
    "programs_here",
    "get_program",
    "open_in",
    "open_preview",
    "open_view",
    "view_request",
    "page_listens",
    "close_answer",
    "set_zoom",
    "toggle_full_screen",
    "show_folder",
    "open_web",
    "update_check",
    "update_install",
    "speech_start",
    "speech_feed",
    "speech_stop",
];

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))?;
    Ok(())
}
