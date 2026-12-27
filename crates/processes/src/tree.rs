//! What is running on this computer, and who started it.

use rustix::process::{Pid, Signal};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Process {
    pub pid: i32,
    pub parent: i32,
    /// When it started, in a unit of the system's own. With the process id it
    /// names one process for as long as the computer runs.
    pub start: u64,
    /// It has ended, and only its entry is left.
    pub over: bool,
}

pub fn all() -> Vec<Process> {
    system::ids().into_iter().filter_map(one).collect()
}

pub fn one(pid: i32) -> Option<Process> {
    system::one(pid)
}

/// Sends a signal to this very process, and never to another that got its id.
pub fn signal(process: &Process, signal: Signal) {
    let Some(pid) = Pid::from_raw(process.pid) else {
        return;
    };
    let still = || one(process.pid).is_some_and(|now| now.start == process.start);
    // Once it is open, a handle stays with one process.
    #[cfg(target_os = "linux")]
    if let Ok(handle) = rustix::process::pidfd_open(pid, rustix::process::PidfdFlags::empty()) {
        if still() {
            let _ = rustix::process::pidfd_send_signal(&handle, signal);
        }
        return;
    }
    if still() {
        let _ = rustix::process::kill_process(pid, signal);
    }
}

/// Those in `all` that `is_root` picks, and everything they started.
pub fn below(all: &[Process], is_root: impl Fn(&Process) -> bool) -> Vec<Process> {
    let mut found: Vec<Process> = all.iter().filter(|p| is_root(p)).copied().collect();
    let mut n = 0;
    while let Some(parent) = found.get(n).copied() {
        n += 1;
        for child in all.iter().filter(|p| p.parent == parent.pid) {
            if !found.iter().any(|p| p.pid == child.pid) {
                found.push(*child);
            }
        }
    }
    found
}

/// A name for the time since the computer was last started. Process ids and start
/// times mean nothing after a restart.
pub fn boot() -> String {
    system::boot()
}

#[cfg(target_os = "linux")]
mod system {
    use super::Process;
    use std::fs;

    pub fn ids() -> Vec<i32> {
        let Ok(entries) = fs::read_dir("/proc") else {
            return vec![];
        };
        entries
            .filter_map(|e| e.ok()?.file_name().to_str()?.parse().ok())
            .collect()
    }

    pub fn one(pid: i32) -> Option<Process> {
        let text = fs::read(format!("/proc/{pid}/stat")).ok()?;
        let text = String::from_utf8_lossy(&text);
        // The name comes second, in brackets, and may hold brackets and spaces.
        let mut rest = text.rsplit_once(')')?.1.split_whitespace();
        let state = rest.next()?;
        let parent = rest.next()?.parse().ok()?;
        // The 22nd field, and the third was the first here.
        let start = rest.nth(17)?.parse().ok()?;
        Some(Process {
            pid,
            parent,
            start,
            over: matches!(state, "Z" | "X"),
        })
    }

    pub fn boot() -> String {
        fs::read_to_string("/proc/sys/kernel/random/boot_id")
            .unwrap_or_default()
            .trim()
            .into()
    }
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
mod system {
    use super::Process;
    use std::mem::{size_of, zeroed};

    pub fn ids() -> Vec<i32> {
        let mut ids = vec![0_i32; 1024];
        loop {
            let size = ids.len() * size_of::<i32>();
            // SAFETY: the system writes at most `size` bytes to the list.
            let count = unsafe { libc::proc_listallpids(ids.as_mut_ptr().cast(), size as i32) };
            let count = usize::try_from(count).unwrap_or(0);
            if count < ids.len() {
                ids.truncate(count);
                return ids;
            }
            ids.resize(ids.len() * 2, 0);
        }
    }

    pub fn one(pid: i32) -> Option<Process> {
        // SAFETY: the structure is plain numbers, so zeros are a value. The system
        // writes at most its size.
        let (info, size) = unsafe {
            let mut info: libc::proc_bsdinfo = zeroed();
            let size = size_of::<libc::proc_bsdinfo>() as i32;
            let at = (&raw mut info).cast();
            let got = libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, at, size);
            (info, got == size)
        };
        size.then(|| Process {
            pid,
            parent: info.pbi_ppid as i32,
            start: info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec,
            over: info.pbi_status == libc::SZOMB,
        })
    }

    /// Start times are times of day here, so they stay true after a restart.
    pub fn boot() -> String {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_very_process_is_found_with_its_parent() {
        let me = std::process::id() as i32;
        let parent = std::os::unix::process::parent_id() as i32;
        let all = all();
        let found = all.iter().find(|p| p.pid == me).unwrap();
        assert_eq!((found.parent, found.over), (parent, false));
        assert_eq!(one(me).as_ref(), Some(found));
        assert!(below(&all, |p| p.pid == parent).contains(found));
    }

    #[test]
    fn an_id_that_was_given_out_again_is_left_alone() {
        use std::os::unix::process::ExitStatusExt;
        let mut child = std::process::Command::new("sleep")
            .arg("30")
            .spawn()
            .unwrap();
        let mut old = one(child.id() as i32).unwrap();
        old.start -= 1;
        signal(&old, Signal::KILL);
        old.start += 1;
        signal(&old, Signal::TERM);
        // The first of the two that arrived is what ended it.
        let begun = std::time::Instant::now();
        while !one(old.pid).unwrap().over {
            assert!(begun.elapsed().as_secs() < 20, "its end was not seen");
            std::thread::yield_now();
        }
        let ended = child.wait().unwrap().signal();
        assert_eq!(ended, Some(Signal::TERM.as_raw()));
    }
}
