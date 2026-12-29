//! On Linux with no graphics device, the web view's shared-buffer drawing costs
//! about 150 MB and gains nothing, so it is turned off there. Drawing in software
//! also leaves freed memory with the C library, about 10 MB with a 3D model, so
//! that is told to give it back. The web view is also told to draw with the
//! processor: its software graphics driver can fail to compile Skia's shaders,
//! which ends the web process (seen in the app tests).

use std::ffi::OsStr;
use std::os::unix::process::CommandExt;
use std::process::Command;

const SWITCH: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
/// glibc gives the end of its heap back above this many bytes, and no longer raises the figure itself.
const TRIM: &str = "MALLOC_TRIM_THRESHOLD_";
const CPU: &str = "WEBKIT_SKIA_ENABLE_CPU_RENDERING";

/// Starts openform again with these set, when there is no graphics device.
/// What the user has set themselves is left alone.
// It is openform itself, before there is a gate or a window to ask in.
#[allow(clippy::disallowed_methods)]
pub fn restart_if_needed() {
    let devices = std::fs::read_dir("/dev/dri")
        .map(|found| found.flatten().map(|entry| entry.file_name()).collect())
        .unwrap_or_else(|_| Vec::new());
    if std::env::var_os(SWITCH).is_some() || has_graphics(&devices) {
        return;
    }
    let Ok(app) = std::env::current_exe() else {
        return;
    };
    let mut again = Command::new(app);
    again.args(std::env::args_os().skip(1)).env(SWITCH, "1");
    if std::env::var_os(CPU).is_none() {
        again.env(CPU, "1");
    }
    if std::env::var_os(TRIM).is_none() {
        again.env(TRIM, "131072");
    }
    // `exec` comes back only when it failed, and then openform starts as it is.
    let failed = again.exec();
    eprintln!("openform could not restart for a computer with no graphics card: {failed}");
}

fn has_graphics(devices: &[impl AsRef<OsStr>]) -> bool {
    devices
        .iter()
        .any(|name| name.as_ref().to_string_lossy().starts_with("renderD"))
}

#[cfg(test)]
mod tests {
    use super::has_graphics;

    #[test]
    fn only_a_render_device_counts_as_graphics() {
        assert!(has_graphics(&["card0", "renderD128"]));
        assert!(!has_graphics(&["card0", "by-path"]));
        assert!(!has_graphics(&[] as &[&str]));
    }
}
