//! See [`openform_processes::supervisor`]. Windows does not need it.

#[cfg(unix)]
fn main() -> std::process::ExitCode {
    openform_processes::supervisor::main()
}

#[cfg(windows)]
fn main() {}
