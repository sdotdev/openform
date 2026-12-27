//! A Windows job object: a box that holds a program and everything it ever starts.
//!
//! Closing the box ends them all, even those whose parent has already gone. Windows also
//! closes it for us if openform itself crashes.

use std::os::windows::io::AsRawHandle;
use std::process::Child;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation, SetInformationJobObject,
};

pub struct Job(HANDLE);

impl Job {
    /// Puts a program that was just started into a new box. Anything it managed to start
    /// before this call is missed; 1.3 should start it suspended to close that gap.
    pub fn around(child: &Child) -> Result<Self, String> {
        // SAFETY: plain system calls with valid pointers. `Job` owns the handle from here on.
        unsafe {
            let job = Job(CreateJobObjectW(std::ptr::null(), std::ptr::null()));
            if job.0.is_null() {
                return Err(last("create a job"));
            }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let size = std::mem::size_of_val(&limits) as u32;
            let at = (&raw const limits).cast();
            if SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, at, size) == 0 {
                return Err(last("set up a job"));
            }
            if AssignProcessToJobObject(job.0, child.as_raw_handle()) == 0 {
                return Err(last("put the program in a job"));
            }
            Ok(job)
        }
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: we own this handle and close it once.
            unsafe { CloseHandle(self.0) };
        }
    }
}

fn last(what: &str) -> String {
    format!("could not {what}: {}", std::io::Error::last_os_error())
}
