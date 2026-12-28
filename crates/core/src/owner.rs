//! Whether what somebody left in a folder can be taken for the user's own.

use std::fs::File;
use std::io;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    /// Whoever runs openform.
    User,
    Another,
    /// The disk does not write that down, as many USB sticks do not.
    #[cfg_attr(unix, allow(dead_code))]
    Unknown,
}

/// Who an open file or folder belongs to.
#[cfg(unix)]
pub fn of(open: &File) -> io::Result<Owner> {
    use std::os::unix::fs::MetadataExt as _;
    let is_mine = open.metadata()?.uid() == rustix::process::geteuid().as_raw();
    Ok(if is_mine { Owner::User } else { Owner::Another })
}

#[cfg(windows)]
#[allow(unsafe_code)]
pub fn of(open: &File) -> io::Result<Owner> {
    use std::os::windows::io::AsRawHandle as _;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, LocalFree};
    use windows_sys::Win32::Security::Authorization::{GetSecurityInfo, SE_FILE_OBJECT};
    use windows_sys::Win32::Security::{
        CheckTokenMembership, EqualSid, GetTokenInformation, IsWellKnownSid,
        OWNER_SECURITY_INFORMATION, PSID, TOKEN_QUERY, TOKEN_USER, TokenUser,
        WinBuiltinAdministratorsSid,
    };
    use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationByHandleW;
    use windows_sys::Win32::System::SystemServices::FILE_PERSISTENT_ACLS;
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    let handle = open.as_raw_handle();
    let mut flags = 0;
    // SAFETY: the handle is open for as long as `open` lives, and of all the rest only
    // the flags are asked for.
    let is_known = unsafe {
        let (none, no) = (null_mut(), null_mut());
        GetVolumeInformationByHandleW(handle, none, 0, no, null_mut(), &mut flags, null_mut(), 0)
    };
    if is_known == 0 {
        return Err(io::Error::last_os_error());
    }
    if flags & FILE_PERSISTENT_ACLS == 0 {
        return Ok(Owner::Unknown);
    }

    // As the system has it: a header that points at a name in the same piece of memory.
    let mut user = [0u64; 32];
    // SAFETY: the system writes no more than the length that it is given, and the token
    // is closed once, after its last use.
    let has_user = unsafe {
        let mut token: HANDLE = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return Err(io::Error::last_os_error());
        }
        let (to, most) = (user.as_mut_ptr().cast(), size_of_val(&user) as u32);
        let has = GetTokenInformation(token, TokenUser, to, most, &mut 0);
        let why = io::Error::last_os_error();
        CloseHandle(token);
        if has == 0 { Err(why) } else { Ok(()) }
    };
    has_user?;

    let mut owner: PSID = null_mut();
    let mut all = null_mut();
    // SAFETY: `owner` points into `all`, which is freed once, after the last look at it.
    // `user` was filled above and is aligned for its header.
    unsafe {
        let (what, no) = (OWNER_SECURITY_INFORMATION, null_mut());
        let (group, list) = (null_mut(), null_mut());
        let kind = SE_FILE_OBJECT;
        let why = GetSecurityInfo(handle, kind, what, &mut owner, group, list, no, &mut all);
        if why != 0 {
            return Err(io::Error::from_raw_os_error(why as i32));
        }
        let mine = (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        let is_mine = !owner.is_null() && {
            // What an administrator makes belongs to all of them.
            let mut is_member = 0;
            EqualSid(owner, mine) != 0
                || (IsWellKnownSid(owner, WinBuiltinAdministratorsSid) != 0
                    && CheckTokenMembership(null_mut(), owner, &mut is_member) != 0
                    && is_member != 0)
        };
        LocalFree(all);
        Ok(if is_mine { Owner::User } else { Owner::Another })
    }
}
