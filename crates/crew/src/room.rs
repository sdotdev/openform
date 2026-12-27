//! How much memory agents need. The programs are other people's, and their memory is
//! by far the most that a run takes. The figures are in `docs/findings/agent-memory.md`.

const MB: u64 = 1024 * 1024;

/// What openform's own engines and views need besides the agents.
pub const KEPT: u64 = 1024 * MB;
/// How many seconds a program takes to grow to its full size, at the most.
pub const GROWS: i64 = 60;

/// What one agent of this provider takes at work. One that nobody has measured counts
/// as the largest that was.
pub fn takes(provider: &str) -> u64 {
    match provider {
        "codex" => 200 * MB,
        _ => 600 * MB,
    }
}

/// Such as "1,600 MB".
pub fn in_mb(bytes: u64) -> String {
    let mb = bytes / MB;
    if mb < 1000 {
        return format!("{mb} MB");
    }
    let (thousands, rest) = (mb / 1000, mb % 1000);
    format!("{thousands},{rest:03} MB")
}

/// How much memory programs can still take without any other having to give some back.
/// Nothing when this computer does not say.
pub fn memory_free() -> Option<u64> {
    let mut system = sysinfo::System::new().ok()?;
    system.refresh_memory_specifics(sysinfo::MemoryRefreshKind::nothing().with_ram());
    Some(system.available_memory()).filter(|free| *free > 0)
}
