//! Memory of one process, using the figure each system itself reports.
//!
//! Adding up resident memory counts shared pages once per process, so a web
//! view with several processes looks far bigger than it is. Each system has a
//! better number; the resident figure is kept as an upper bound.

#[cfg(target_os = "linux")]
pub const METHOD: &str = "proportional set size (smaps_rollup)";
#[cfg(target_os = "macos")]
pub const METHOD: &str = "physical footprint (what Activity Monitor shows)";
#[cfg(windows)]
pub const METHOD: &str = "private working set (what Task Manager shows)";

#[cfg(target_os = "linux")]
pub fn fair_bytes(pid: u32) -> Option<u64> {
    let text = std::fs::read_to_string(format!("/proc/{pid}/smaps_rollup")).ok()?;
    let line = text.lines().find(|l| l.starts_with("Pss:"))?;
    let kb: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
    Some(kb * 1024)
}

#[cfg(target_os = "macos")]
pub fn fair_bytes(pid: u32) -> Option<u64> {
    let mut info: libc::rusage_info_v4 = unsafe { std::mem::zeroed() };
    let ok = unsafe {
        libc::proc_pid_rusage(
            pid as libc::c_int,
            libc::RUSAGE_INFO_V4,
            &mut info as *mut _ as *mut libc::rusage_info_t,
        )
    };
    (ok == 0).then_some(info.ri_phys_footprint)
}

#[cfg(windows)]
pub fn fair_bytes(pid: u32) -> Option<u64> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX2,
    };
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut info: PROCESS_MEMORY_COUNTERS_EX2 = std::mem::zeroed();
        let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32;
        info.cb = size;
        let ok = K32GetProcessMemoryInfo(
            handle,
            &mut info as *mut _ as *mut PROCESS_MEMORY_COUNTERS,
            size,
        );
        CloseHandle(handle);
        (ok != 0).then_some(info.PrivateWorkingSetSize as u64)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn sees_memory_this_process_takes() {
        let me = std::process::id();
        let before = super::fair_bytes(me).expect("readable");
        let block = std::hint::black_box(vec![1u8; 64 * 1024 * 1024]);
        let after = super::fair_bytes(me).expect("readable");
        assert!(after > before + 48 * 1024 * 1024, "{before} to {after}");
        drop(block);
    }
}
