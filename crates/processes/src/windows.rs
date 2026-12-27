#![allow(unsafe_code)]

use std::io;
use std::mem::{offset_of, size_of, zeroed};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{
    ERROR_INVALID_PARAMETER, ERROR_MORE_DATA, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, TH32CS_SNAPTHREAD, THREADENTRY32, Thread32First, Thread32Next,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob, JOB_OBJECT_LIMIT_ACTIVE_PROCESS,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_BASIC_PROCESS_ID_LIST,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectBasicProcessIdList,
    JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject,
    TerminateJobObject,
};
use windows_sys::Win32::System::Threading::{
    CREATE_NO_WINDOW, CREATE_SUSPENDED, OpenProcess, OpenThread, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SYNCHRONIZE, PROCESS_TERMINATE, ResumeThread, THREAD_SUSPEND_RESUME, TerminateProcess,
    WaitForSingleObject,
};

use crate::{Ended, FORCE, Launcher, POLITE, Program, Rest, Running, StartError, State};

pub struct Handle(Arc<Job>);

pub fn start(_: &Launcher, program: &Program) -> Result<Running, StartError> {
    let unwatched = |why| StartError::NotWatched {
        program: program.path.clone(),
        why,
    };
    let job = Arc::new(Job::new().map_err(unwatched)?);
    let mut child = Command::new(&program.path)
        .args(&program.args)
        .current_dir(&program.folder)
        .env_clear()
        .envs(program.environment.iter())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // It must not run before the job holds it.
        .creation_flags(CREATE_SUSPENDED | CREATE_NO_WINDOW)
        .spawn()
        .map_err(|why| StartError::NotStarted {
            program: program.path.clone(),
            why: why.to_string(),
        })?;
    if let Err(why) = job.hold(&child).and_then(|()| resume(child.id())) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(unwatched(why));
    }
    let pid = child.id();
    let (stdin, stdout, stderr) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let state = Arc::new(State::default());
    let (theirs, its) = (state.clone(), job.clone());
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|s| s.code());
        // The program is gone, so what it started goes as well.
        let rest = its.end();
        theirs.set(Ended { code, rest });
    });
    Ok(Running {
        stdin: Mutex::new(stdin),
        stdout,
        stderr,
        pid,
        state,
        system: Handle(job),
    })
}

impl Handle {
    pub fn stop(&self, state: &State) -> Ended {
        state.wait(Some(POLITE)).unwrap_or_else(|| {
            let rest = self.0.end();
            let ended = state.wait(Some(Duration::from_millis(500)));
            ended.unwrap_or(Ended { code: None, rest })
        })
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        self.0.terminate();
    }
}

/// A box that holds a program and everything it ever starts. Windows ends them all
/// when the last handle to it closes, which it also does when openform crashes.
struct Job {
    job: OwnedHandle,
    ending: Mutex<()>,
}

impl Job {
    fn new() -> io::Result<Self> {
        // SAFETY: plain system calls with valid pointers. The handle is new, and
        // owned by `Job` from here on. It is not passed on to other programs.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err(io::Error::last_os_error());
            }
            let job = Self {
                job: OwnedHandle::from_raw_handle(job),
                ending: Mutex::default(),
            };
            job.limit(false)?;
            Ok(job)
        }
    }

    /// Ends with openform, and lets nothing be added once it is `full`.
    fn limit(&self, full: bool) -> io::Result<()> {
        // SAFETY: the structure is plain numbers, and the system reads its size.
        unsafe {
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if full {
                limits.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
                limits.BasicLimitInformation.ActiveProcessLimit = 1;
            }
            check(SetInformationJobObject(
                self.job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ))
        }
    }

    fn hold(&self, child: &Child) -> io::Result<()> {
        // SAFETY: both handles are open.
        check(unsafe { AssignProcessToJobObject(self.job.as_raw_handle(), child.as_raw_handle()) })
    }

    fn terminate(&self) {
        // SAFETY: the handle is open.
        unsafe { TerminateJobObject(self.job.as_raw_handle(), 1) };
    }

    /// Ends everything in the job, and waits until all of it has ended.
    ///
    /// `TerminateJobObject` would be shorter, but it only asks. The job calls itself
    /// empty at once, while its processes still finish what they had begun, such as
    /// creating a file. So each process is ended and waited for by its own handle.
    /// One that is ended that way stays in the list until it is over.
    fn end(&self) -> Rest {
        let end = Instant::now() + FORCE;
        if crate::OLD.load(std::sync::atomic::Ordering::Relaxed) {
            loop {
                self.terminate();
                match self.members() {
                    Ok(left) if left.is_empty() => return Rest::Gone,
                    left if Instant::now() > end => return Rest::Left(left.unwrap_or_default()),
                    _ => std::thread::sleep(Duration::from_millis(10)),
                }
            }
        }
        // Two at once would each see what the other had begun.
        let _alone = self.ending.lock().unwrap_or_else(PoisonError::into_inner);
        // What is already there may go on, and nothing can be added. Without this it
        // still ends, only later.
        let _ = self.limit(true);
        let mut sure = true;
        loop {
            // A child that was being created comes in before its parent is over. The
            // round before waited for the parent, so this list has the child.
            let left = match self.members() {
                Ok(left) if left.is_empty() => {
                    return if sure { Rest::Gone } else { Rest::NotFound };
                }
                left => left.unwrap_or_default(),
            };
            let handles: Vec<OwnedHandle> = left
                .iter()
                .filter_map(|pid| match self.member(*pid) {
                    Ok(found) => found,
                    Err(_) => {
                        sure = false;
                        None
                    }
                })
                .collect();
            for process in &handles {
                // SAFETY: the handle is open. It fails when the process is ending.
                unsafe { TerminateProcess(process.as_raw_handle(), 1) };
            }
            if !sure {
                // The job may end what openform may not open, but nobody can see when.
                self.terminate();
            }
            let over = |process: &OwnedHandle| {
                let left = end.saturating_duration_since(Instant::now());
                // SAFETY: the handle is open.
                let state = unsafe {
                    WaitForSingleObject(process.as_raw_handle(), left.as_millis() as u32)
                };
                state == WAIT_OBJECT_0
            };
            // One that is not over has used up all the time there was.
            let all_over = handles.iter().all(over);
            if Instant::now() > end {
                return match self.members() {
                    Ok(left) if left.is_empty() && all_over && sure => Rest::Gone,
                    left => Rest::Left(left.unwrap_or_default()),
                };
            }
            if handles.is_empty() {
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }

    /// Opens a process of this job. None when it is over, and its id may belong to
    /// another by now.
    fn member(&self, pid: u32) -> io::Result<Option<OwnedHandle>> {
        let rights = PROCESS_TERMINATE | PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION;
        // SAFETY: plain system calls. The handle is new, and closed by its owner.
        unsafe {
            let process = OpenProcess(rights, 0, pid);
            if process.is_null() {
                let error = io::Error::last_os_error();
                let over = error.raw_os_error() == Some(ERROR_INVALID_PARAMETER.cast_signed());
                return if over { Ok(None) } else { Err(error) };
            }
            let process = OwnedHandle::from_raw_handle(process);
            let mut ours = 0;
            check(IsProcessInJob(
                process.as_raw_handle(),
                self.job.as_raw_handle(),
                &raw mut ours,
            ))?;
            Ok((ours != 0).then_some(process))
        }
    }

    /// Everything in the job.
    fn members(&self) -> io::Result<Vec<u32>> {
        // Two counts come first, and then the ids.
        const FIRST: usize =
            offset_of!(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList) / size_of::<usize>();
        let mut room = 256;
        loop {
            let mut all = vec![0_usize; FIRST + room];
            // SAFETY: the list has room for the size given, and is aligned for it.
            let read = check(unsafe {
                QueryInformationJobObject(
                    self.job.as_raw_handle(),
                    JobObjectBasicProcessIdList,
                    all.as_mut_ptr().cast(),
                    (all.len() * size_of::<usize>()) as u32,
                    std::ptr::null_mut(),
                )
            });
            match read {
                Err(e) if e.raw_os_error() == Some(ERROR_MORE_DATA.cast_signed()) => room *= 2,
                Err(e) => return Err(e),
                Ok(()) => {
                    // SAFETY: the system has filled in the counts at the start.
                    let count = unsafe {
                        (*all.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>())
                            .NumberOfProcessIdsInList
                    };
                    let ids = all[FIRST..].iter().take(count as usize);
                    return Ok(ids.map(|pid| *pid as u32).collect());
                }
            }
        }
    }
}

/// Lets a program run that was started suspended. It has only one thread so far.
fn resume(pid: u32) -> io::Result<()> {
    // SAFETY: plain system calls with valid pointers. Each handle is new, and closed
    // by its owner.
    unsafe {
        let all = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if all == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let all = OwnedHandle::from_raw_handle(all);
        let mut entry: THREADENTRY32 = zeroed();
        entry.dwSize = size_of::<THREADENTRY32>() as u32;
        let mut more = Thread32First(all.as_raw_handle(), &raw mut entry);
        let mut found = false;
        while more != 0 {
            if entry.th32OwnerProcessID == pid {
                let thread = OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID);
                if thread.is_null() {
                    return Err(io::Error::last_os_error());
                }
                let thread = OwnedHandle::from_raw_handle(thread);
                if ResumeThread(thread.as_raw_handle()) == u32::MAX {
                    return Err(io::Error::last_os_error());
                }
                found = true;
            }
            more = Thread32Next(all.as_raw_handle(), &raw mut entry);
        }
        if found {
            Ok(())
        } else {
            Err(io::Error::other("its first thread was not found"))
        }
    }
}

fn check(worked: i32) -> io::Result<()> {
    if worked == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The job may not call itself empty while one of them is still ending.
    #[test]
    fn all_of_them_are_over_when_it_says_gone() {
        let root = std::env::var_os("SYSTEMROOT").unwrap();
        let ping = std::path::Path::new(&root).join("System32/ping.exe");
        for _ in 0..5 {
            let job = Job::new().unwrap();
            // More than the first list has room for.
            let mut all: Vec<Child> = (0..300)
                .map(|_| {
                    let child = Command::new(&ping)
                        .args(["-n", "60", "127.0.0.1"])
                        .stdout(Stdio::null())
                        .creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED)
                        .spawn()
                        .unwrap();
                    job.hold(&child).unwrap();
                    child
                })
                .collect();
            assert_eq!(job.members().unwrap().len(), all.len());
            let rest = job.end();
            let going = all
                .iter_mut()
                .filter_map(|c| c.try_wait().unwrap().is_none().then(|| c.id()))
                .count();
            assert_eq!((rest, going), (Rest::Gone, 0));
        }
    }

    #[test]
    fn proof_that_the_old_way_was_too_early() {
        let root = std::env::var_os("SYSTEMROOT").unwrap();
        let ping = std::path::Path::new(&root).join("System32/ping.exe");
        let mut early = 0;
        for _ in 0..30 {
            let job = Job::new().unwrap();
            let mut all: Vec<Child> = (0..40)
                .map(|_| {
                    let child = Command::new(&ping)
                        .args(["-n", "60", "127.0.0.1"])
                        .stdout(Stdio::null())
                        .creation_flags(CREATE_NO_WINDOW)
                        .spawn()
                        .unwrap();
                    job.hold(&child).unwrap();
                    child
                })
                .collect();
            while !job.members().unwrap().is_empty() {
                job.terminate();
            }
            early += usize::from(all.iter_mut().any(|c| c.try_wait().unwrap().is_none()));
        }
        panic!(
            "PROOF: with only TerminateJobObject, the job was empty while a process was not over in {early} of 30"
        );
    }
}
