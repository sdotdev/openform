#![allow(unsafe_code)]

use std::io;
use std::mem::{size_of, zeroed};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, TH32CS_SNAPTHREAD, THREADENTRY32, Thread32First, Thread32Next,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_BASIC_PROCESS_ID_LIST, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectBasicProcessIdList, JobObjectExtendedLimitInformation, QueryInformationJobObject,
    SetInformationJobObject, TerminateJobObject,
};
use windows_sys::Win32::System::Threading::{
    CREATE_NO_WINDOW, CREATE_SUSPENDED, OpenThread, ResumeThread, THREAD_SUSPEND_RESUME,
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
struct Job(OwnedHandle);

impl Job {
    fn new() -> io::Result<Self> {
        // SAFETY: plain system calls with valid pointers. The handle is new, and
        // owned by `Job` from here on. It is not passed on to other programs.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err(io::Error::last_os_error());
            }
            let job = Self(OwnedHandle::from_raw_handle(job));
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            check(SetInformationJobObject(
                job.0.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ))?;
            Ok(job)
        }
    }

    fn hold(&self, child: &Child) -> io::Result<()> {
        // SAFETY: both handles are open.
        check(unsafe { AssignProcessToJobObject(self.0.as_raw_handle(), child.as_raw_handle()) })
    }

    fn terminate(&self) {
        // SAFETY: the handle is open.
        unsafe { TerminateJobObject(self.0.as_raw_handle(), 1) };
    }

    /// Ends everything in the job. The system itself says when it is empty.
    fn end(&self) -> Rest {
        let end = Instant::now() + FORCE;
        loop {
            self.terminate();
            match self.members() {
                Ok(left) if left.is_empty() => return Rest::Gone,
                left if Instant::now() > end => return Rest::Left(left.unwrap_or_default()),
                _ => {}
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn members(&self) -> io::Result<Vec<u32>> {
        const MOST: usize = 256;
        #[repr(C)]
        struct List {
            list: JOBOBJECT_BASIC_PROCESS_ID_LIST,
            more: [usize; MOST],
        }
        // SAFETY: the structure is plain numbers, and the system writes at most its
        // size. The ids follow one another from the first one in `list`.
        unsafe {
            let mut all: List = zeroed();
            let read = check(QueryInformationJobObject(
                self.0.as_raw_handle(),
                JobObjectBasicProcessIdList,
                (&raw mut all).cast(),
                size_of::<List>() as u32,
                std::ptr::null_mut(),
            ));
            // With more than fit, it fails and still fills the list.
            if all.list.NumberOfAssignedProcesses == 0 {
                read?;
            }
            let count = (all.list.NumberOfProcessIdsInList as usize).min(MOST);
            let first = (&raw const all.list.ProcessIdList).cast::<usize>();
            Ok((0..count).map(|n| *first.add(n) as u32).collect())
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
