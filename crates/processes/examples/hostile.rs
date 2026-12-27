//! Two programs that are hard to end, for the tests. Neither can be written as a
//! test itself, because the test runner owns the first thread.
#![allow(unsafe_code, clippy::unwrap_used)]

#[cfg(target_os = "linux")]
fn main() {
    use std::io::Write;
    use std::time::{Duration, Instant};

    let mut args = std::env::args().skip(1);
    let part = args.next().unwrap();
    let place = std::path::PathBuf::from(args.next().unwrap());
    let id = std::process::id();
    let mut file = std::fs::File::create(place.join(format!("tick-{part}-{id}"))).unwrap();
    let begun = Instant::now();
    let long = Duration::from_secs(120);
    match part.as_str() {
        // Only its second thread goes on. The system then calls it a zombie.
        "headless" => {
            std::thread::spawn(move || {
                while begun.elapsed() < long {
                    file.write_all(b"x").unwrap();
                    std::thread::sleep(Duration::from_millis(20));
                }
                std::process::exit(0);
            });
            // SAFETY: it ends this thread alone, which holds nothing.
            unsafe { libc::syscall(libc::SYS_exit, 0) };
        }
        // Each process starts the next one and ends, as fast as it can.
        "chain" => {
            for n in 0_u64.. {
                if n.is_multiple_of(64) {
                    file.write_all(b"x").unwrap();
                }
                // SAFETY: there is one thread, and it goes on as it was.
                match unsafe { libc::fork() } {
                    0 if begun.elapsed() < long => {}
                    // SAFETY: as above.
                    _ => unsafe { libc::_exit(0) },
                }
            }
        }
        _ => {}
    }
}

#[cfg(not(target_os = "linux"))]
fn main() {}
