//! What is running on this computer, and who started it.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Instant;

use rustix::process::{Pid, Signal};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Process {
    pub pid: i32,
    pub parent: i32,
    /// When it started, in a unit of the system's own. None when the system does
    /// not say.
    pub start: Option<u64>,
    /// All of it has ended, and only its entry is left.
    pub over: bool,
    /// Something froze it.
    pub stopped: bool,
}

impl Process {
    /// Names one process for as long as the computer runs. An id alone does not,
    /// because it is given out again. Whatever has no name is never ended.
    pub fn name(&self) -> Option<(i32, u64)> {
        Some((self.pid, self.start?))
    }

    /// The same process as it is now, if it is still there.
    pub fn now(&self) -> Option<Process> {
        let name = self.name()?;
        one(self.pid).filter(|now| now.name() == Some(name))
    }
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
    let still = || process.now().is_some();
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

/// Ends everything that `find` finds. It holds them still first: a program that
/// starts others as fast as they are ended could otherwise go on for ever.
///
/// Returns all that it found, also what it could not end.
pub fn end_round(mut find: impl FnMut() -> Vec<Process>, until: Instant) -> Vec<Process> {
    let mut held: BTreeMap<(i32, Option<u64>), Process> = BTreeMap::new();
    loop {
        let mut new = find();
        new.retain(|p| !held.contains_key(&(p.pid, p.start)));
        for process in &new {
            signal(process, Signal::STOP);
            held.insert((process.pid, process.start), *process);
        }
        if new.is_empty() || Instant::now() > until {
            break;
        }
    }
    for process in held.values() {
        signal(process, Signal::KILL);
    }
    held.into_values().collect()
}

/// Those in `all` that `is_root` picks, and everything they started.
pub fn below(all: &[Process], is_root: impl Fn(&Process) -> bool) -> Vec<Process> {
    let mut children: HashMap<i32, Vec<&Process>> = HashMap::new();
    for process in all {
        children.entry(process.parent).or_default().push(process);
    }
    let mut found: Vec<Process> = all.iter().filter(|p| is_root(p)).copied().collect();
    let mut seen: HashSet<i32> = found.iter().map(|p| p.pid).collect();
    let mut n = 0;
    while let Some(parent) = found.get(n).copied() {
        n += 1;
        for child in children.get(&parent.pid).into_iter().flatten() {
            if seen.insert(child.pid) {
                found.push(**child);
            }
        }
    }
    found
}

/// Whether a process was started with this setting. It cannot be seen in one that
/// wiped its environment, nor on macOS in the system's own programs.
pub fn has(pid: i32, setting: &str) -> bool {
    system::environment(pid)
        .is_some_and(|all| all.split(|b| *b == 0).any(|v| v == setting.as_bytes()))
}

/// A name for the time since the computer was last started, when the system has
/// one. Process ids and start times mean nothing after a restart.
pub fn boot() -> Option<String> {
    system::boot().filter(|name| !name.is_empty())
}

/// The children of this very program, which must have only one thread.
#[cfg(target_os = "linux")]
pub fn children() -> Vec<Pid> {
    let me = std::process::id();
    let path = format!("/proc/{me}/task/{me}/children");
    let Ok(text) = std::fs::read_to_string(path) else {
        // Not every kernel has this list.
        let mut all = all();
        all.retain(|p| p.parent == me.cast_signed());
        return all.iter().filter_map(|p| Pid::from_raw(p.pid)).collect();
    };
    let pids = text.split_whitespace().filter_map(|p| p.parse().ok());
    pids.filter_map(Pid::from_raw).collect()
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
        read(pid, &String::from_utf8_lossy(&text))
    }

    pub fn read(pid: i32, text: &str) -> Option<Process> {
        // The name comes second, in brackets, and may hold brackets and spaces.
        let mut rest = text.rsplit_once(')')?.1.split_whitespace();
        let state = rest.next()?;
        let parent = rest.next()?.parse().ok()?;
        // The 20th and 22nd fields, and the third was the first here.
        let threads: u32 = rest.nth(15)?.parse().ok()?;
        let start = rest.nth(1)?.parse().ok();
        Some(Process {
            pid,
            parent,
            start,
            // "Z" says only that its first thread has ended.
            over: matches!(state, "Z" | "X") && threads < 2,
            stopped: state == "T",
        })
    }

    pub fn environment(pid: i32) -> Option<Vec<u8>> {
        fs::read(format!("/proc/{pid}/environ")).ok()
    }

    pub fn boot() -> Option<String> {
        let name = fs::read_to_string("/proc/sys/kernel/random/boot_id").ok()?;
        Some(name.trim().into())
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
        // SAFETY: both structures are plain numbers, so zeros are a value. The
        // system writes at most their size.
        unsafe {
            let mut info: libc::proc_bsdinfo = zeroed();
            let size = size_of::<libc::proc_bsdinfo>() as i32;
            let at = (&raw mut info).cast();
            if libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, at, size) == size {
                return Some(Process {
                    pid,
                    parent: info.pbi_ppid as i32,
                    start: Some(info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec),
                    over: info.pbi_status == libc::SZOMB,
                    stopped: info.pbi_status == libc::SSTOP,
                });
            }
            // About another user's process, such as one started through `sudo`, it
            // says less, and the start comes from elsewhere.
            let mut info: libc::proc_bsdshortinfo = zeroed();
            let size = size_of::<libc::proc_bsdshortinfo>() as i32;
            let at = (&raw mut info).cast();
            let got = libc::proc_pidinfo(pid, libc::PROC_PIDT_SHORTBSDINFO, 0, at, size);
            (got == size).then_some(Process {
                pid,
                parent: info.pbsi_ppid as i32,
                start: started(pid),
                over: info.pbsi_status == libc::SZOMB,
                stopped: info.pbsi_status == libc::SSTOP,
            })
        }
    }

    /// When any user's process started, as `ps` shows it.
    fn started(pid: i32) -> Option<u64> {
        // `kinfo_proc` in `sys/sysctl.h`. It begins with the start time, as 8 bytes
        // of seconds and 4 of microseconds, and has the process id at byte 40.
        const SIZE: usize = 648;
        let what = [libc::CTL_KERN, libc::KERN_PROC, libc::KERN_PROC_PID, pid];
        let info = ask(what, SIZE).filter(|info| info.len() == SIZE)?;
        let four = |at| Some(i32::from_ne_bytes(info.get(at..at + 4)?.try_into().ok()?));
        if four(40)? != pid {
            return None;
        }
        let seconds = i64::from_ne_bytes(info.get(..8)?.try_into().ok()?);
        let start = u64::try_from(seconds).ok()? * 1_000_000 + u64::try_from(four(8)?).ok()?;
        (start > 0).then_some(start)
    }

    /// Its arguments, and then its environment.
    pub fn environment(pid: i32) -> Option<Vec<u8>> {
        // As much as the system lets a program start with.
        ask([libc::CTL_KERN, libc::KERN_PROCARGS2, pid], 1024 * 1024)
    }

    /// Asks the system for at most `longest` bytes.
    fn ask<const N: usize>(mut what: [i32; N], longest: usize) -> Option<Vec<u8>> {
        let mut all = vec![0_u8; longest];
        let mut size = all.len();
        // SAFETY: the system writes at most `size` bytes, and then sets it to how
        // many there were.
        let failed = unsafe {
            libc::sysctl(
                what.as_mut_ptr(),
                what.len() as libc::c_uint,
                all.as_mut_ptr().cast(),
                &raw mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        all.truncate(size);
        (failed == 0).then_some(all)
    }

    pub fn boot() -> Option<String> {
        let mut name = [0_u8; 64];
        let mut size = name.len();
        // SAFETY: the system writes at most `size` bytes, and then sets it to how
        // many there were.
        let failed = unsafe {
            libc::sysctlbyname(
                c"kern.bootsessionuuid".as_ptr(),
                name.as_mut_ptr().cast(),
                &raw mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        let name = std::ffi::CStr::from_bytes_until_nul(&name).ok()?;
        (failed == 0).then(|| name.to_str().map(str::to_owned).ok())?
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
    fn what_a_program_was_started_with_is_found() {
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "tree::tests::waits", "--nocapture"])
            .env("OPENFORM_TEST_WAITS", "a b")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        // It has started once it says something.
        let mut first = [0];
        std::io::Read::read_exact(child.stdout.as_mut().unwrap(), &mut first).unwrap();
        let pid = child.id().cast_signed();
        assert!(has(pid, "OPENFORM_TEST_WAITS=a b"));
        assert!(!has(pid, "OPENFORM_TEST_WAITS=a"));
        drop(child.stdin.take());
        child.wait().unwrap();
        assert!(!has(pid, "OPENFORM_TEST_WAITS=a b"));
    }

    /// Not a test by itself.
    #[test]
    fn waits() {
        if std::env::var_os("OPENFORM_TEST_WAITS").is_some() {
            println!("ready");
            let _ = std::io::stdin().read_line(&mut String::new());
        }
    }

    /// Its first thread has ended, and another goes on.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_process_without_its_first_thread_still_runs() {
        let stat = |state: &str, threads: u32| {
            format!("7 (a) b) {state} 1 7 7 0 -1 0 0 0 0 0 0 0 0 0 20 0 {threads} 0 99 0")
        };
        for (state, threads, over) in [("Z", 1, true), ("Z", 2, false), ("S", 1, false)] {
            let process = system::read(7, &stat(state, threads)).unwrap();
            assert_eq!(
                (process.over, process.parent, process.start),
                (over, 1, Some(99))
            );
        }
    }

    /// The first process of all belongs to another user, unless the tests are root.
    #[test]
    fn every_process_has_a_name_that_lasts() {
        let first = one(1).unwrap();
        assert!(first.start.is_some_and(|s| s > 0) || cfg!(target_os = "linux"));
        assert!(first.now().is_some());
        let boot = boot().unwrap();
        assert!(boot.len() > 30, "{boot}");
        assert_eq!(super::boot(), Some(boot));
    }

    #[test]
    fn an_id_that_was_given_out_again_is_left_alone() {
        use std::os::unix::process::ExitStatusExt;
        let mut child = std::process::Command::new("sleep")
            .arg("30")
            .spawn()
            .unwrap();
        let mut old = one(child.id() as i32).unwrap();
        let start = old.start;
        for wrong in [None, start.map(|s| s - 1)] {
            old.start = wrong;
            assert_eq!(old.name().is_none(), wrong.is_none());
            signal(&old, Signal::KILL);
        }
        old.start = start;
        signal(&old, Signal::TERM);
        // The first of the two that arrived is what ended it.
        let begun = std::time::Instant::now();
        while one(old.pid).is_some_and(|p| !p.over) {
            assert!(begun.elapsed().as_secs() < 20, "its end was not seen");
            std::thread::yield_now();
        }
        let ended = child.wait().unwrap().signal();
        assert_eq!(ended, Some(Signal::TERM.as_raw()));
    }
}
