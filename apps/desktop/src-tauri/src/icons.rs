//! The icon of a program on this computer, read from the program itself, as the
//! system shows it. So openform carries no logo of another company.

use std::path::Path;

/// As a `data:` address of a PNG, or nothing where the system gives none.
#[cfg(any(windows, target_os = "macos"))]
pub fn of(program: &Path) -> Option<String> {
    use base64::Engine as _;

    // A Mac program's icon is that of the .app folder around it.
    let app = program
        .ancestors()
        .find(|p| p.extension().is_some_and(|e| e == "app"));
    let icon = file_icon_provider::get_file_icon(app.unwrap_or(program), 64).ok()?;
    let mut file = Vec::new();
    let mut encoder = png::Encoder::new(&mut file, icon.width, icon.height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(&icon.pixels).ok()?;
    writer.finish().ok()?;
    let text = base64::prelude::BASE64_STANDARD.encode(file);
    Some(format!("data:image/png;base64,{text}"))
}

/// On Linux the page draws a plain icon of its own.
#[cfg(not(any(windows, target_os = "macos")))]
pub fn of(_program: &Path) -> Option<String> {
    None
}
