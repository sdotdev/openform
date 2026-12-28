//! Fetches one pinned file, carrying on from what an earlier try left behind.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::mpsc::{Receiver, RecvTimeoutError, sync_channel};
use std::thread;
use std::time::{Duration, Instant};

use openform_gate::Permit;
use sha2::{Digest, Sha256};
use ureq::tls::{RootCerts, TlsConfig};

use crate::{Error, Part};

/// Bytes fetched and expected, over all of an engine's files.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Progress {
    pub done: u64,
    pub total: u64,
}

/// How long to wait.
#[derive(Clone, Copy)]
pub(crate) struct Limits {
    /// A server that sends nothing for this long is treated as gone.
    pub silence: Duration,
    /// One request carries a file for this long at most. Then it is asked for
    /// again from where it stopped, so no abandoned request lingers longer.
    pub request: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            silence: Duration::from_secs(60),
            request: Duration::from_secs(10 * 60),
        }
    }
}

/// GitHub sends a download on once. This allows a little more.
const REDIRECTS: usize = 3;

/// Leaves the checked file at `to`. A cancelled or broken download keeps what
/// it has in `to` with `.part` added, for the next try.
///
/// `allowed` is asked about every host before it is contacted, redirects included.
pub(crate) fn fetch(
    part: &Part,
    to: &Path,
    cancel: &AtomicBool,
    limits: &Limits,
    allowed: impl Fn(&str, u16) -> bool,
    mut got: impl FnMut(u64),
) -> Result<(), Error> {
    let name = part.url.rsplit('/').next().unwrap_or(&part.url);
    if to.is_file() {
        if matches(part, to)? {
            got(part.bytes);
            return Ok(());
        }
        fs::remove_file(to).map_err(|e| Error::disk(to, e))?;
    }
    let partial = to.with_extension("part");
    loop {
        let mut have = fs::metadata(&partial).map_or(0, |m| m.len());
        if have > part.bytes {
            have = 0;
        }
        if have == part.bytes {
            break;
        }
        let began = Instant::now();
        match receive(part, &partial, have, cancel, limits, &allowed, &mut got) {
            Ok(()) => break,
            // The request ran out of its time while the file was still coming.
            Err(Error::Network(_))
                if began.elapsed() >= limits.request
                    && fs::metadata(&partial).is_ok_and(|m| m.len() > have) => {}
            Err(failed) => return Err(failed),
        }
    }
    if !matches(part, &partial)? {
        fs::remove_file(&partial).map_err(|e| Error::disk(&partial, e))?;
        return Err(Error::Changed(name.to_owned()));
    }
    fs::rename(&partial, to).map_err(|e| Error::disk(to, e))?;
    got(part.bytes);
    Ok(())
}

/// The host and port of an address, or nothing when it is not one.
pub fn host_of(url: &str) -> Option<(String, u16)> {
    let uri: ureq::http::Uri = url.parse().ok()?;
    let port = match uri.scheme_str()? {
        "https" => 443,
        "http" => 80,
        _ => return None,
    };
    let host = uri.host()?.trim_start_matches('[').trim_end_matches(']');
    Some((host.to_owned(), uri.port_u16().unwrap_or(port)))
}

/// What the thread that talks to the server has to say, in this order.
enum Heard {
    Redirect(String),
    /// Whether the server carries on from where we are.
    Start(bool),
    Chunk(Vec<u8>),
    Failed(String),
}

/// One request, on its own thread, so that cancelling and a silent server are
/// noticed while it connects and while it reads. The thread ends when nobody
/// listens any more, or at the latest when the request's time is over.
#[allow(clippy::disallowed_methods, reason = "as for `agent`")]
fn request(url: String, have: u64, plain: bool, limits: Limits) -> Receiver<Heard> {
    let (send, heard) = sync_channel(4);
    thread::spawn(move || {
        let agent = agent(plain, &limits);
        let mut request = agent.get(&url);
        if have > 0 {
            request = request.header("Range", &format!("bytes={have}-"));
        }
        let response = match request.call() {
            Ok(response) => response,
            Err(e) => return drop(send.send(Heard::Failed(e.to_string()))),
        };
        let status = response.status();
        let header = |name| response.headers().get(name).and_then(|v| v.to_str().ok());
        if status.is_redirection() {
            let next = header("Location").unwrap_or_default().to_owned();
            return drop(send.send(Heard::Redirect(next)));
        }
        let wanted = format!("bytes {have}-");
        let carries_on =
            status == 206 && header("Content-Range").is_some_and(|v| v.starts_with(&wanted));
        // Otherwise the whole file again: nothing was kept, or the server ignored
        // the request to carry on.
        if !carries_on && status != 200 {
            let failed = format!("the server answered {status}");
            return drop(send.send(Heard::Failed(failed)));
        }
        if send.send(Heard::Start(carries_on)).is_err() {
            return;
        }
        let mut body = response.into_body().into_reader();
        let mut buffer = vec![0; 64 * 1024];
        loop {
            let (said, last) = match body.read(&mut buffer) {
                Ok(n) => (Heard::Chunk(buffer[..n].to_vec()), n == 0),
                Err(e) => (Heard::Failed(e.to_string()), true),
            };
            if send.send(said).is_err() || last {
                break;
            }
        }
    });
    heard
}

/// The next thing heard, unless the person cancels or the server says nothing.
fn next(heard: &Receiver<Heard>, cancel: &AtomicBool, silence: Duration) -> Result<Heard, Error> {
    let since = Instant::now();
    loop {
        if cancel.load(SeqCst) {
            return Err(Error::Cancelled);
        }
        match heard.recv_timeout(Duration::from_millis(100)) {
            Ok(Heard::Failed(why)) => return Err(Error::Network(why)),
            Ok(said) => return Ok(said),
            Err(RecvTimeoutError::Timeout) if since.elapsed() < silence => {}
            Err(_) => return Err(Error::Network("the server stopped answering".into())),
        }
    }
}

/// Asks for a file from `have` on, and follows where it was moved to. True when the
/// server carries on from there.
fn reach(
    from: &str,
    have: u64,
    cancel: &AtomicBool,
    limits: &Limits,
    allowed: &impl Fn(&str, u16) -> bool,
) -> Result<(Receiver<Heard>, bool), Error> {
    // Only an address on this computer, as the tests use, may be plain.
    let plain = from.starts_with("http://127.0.0.1:");
    let mut url = from.to_owned();
    let mut redirects = 0;
    loop {
        if cancel.load(SeqCst) {
            return Err(Error::Cancelled);
        }
        let (host, port) = host_of(&url)
            .filter(|_| plain || url.starts_with("https://"))
            .ok_or_else(|| Error::Network("the server sent us to an unsafe address".into()))?;
        if !allowed(&host, port) {
            return Err(Error::NotApproved(format!("A download from {host}")));
        }
        let heard = request(url.clone(), have, plain, *limits);
        match next(&heard, cancel, limits.silence)? {
            Heard::Start(carries_on) => return Ok((heard, carries_on)),
            Heard::Redirect(to) if redirects < REDIRECTS => {
                redirects += 1;
                url = to;
            }
            _ => return Err(Error::Network("the server kept sending us on".into())),
        }
    }
}

/// Reads a short text, such as a list, that the user asked for. The gate's permit
/// says from which host. The text is not checked, so it says nothing for certain.
pub fn read(url: &str, most_bytes: usize, permit: &Permit) -> Result<Vec<u8>, String> {
    let limits = Limits {
        // With every redirect still less than the 40 seconds that the window waits.
        silence: Duration::from_secs(6),
        request: Duration::from_secs(12),
    };
    let never = AtomicBool::new(false);
    let allowed = |host: &str, port| permit.host(host, port).is_ok();
    let read = || {
        let (heard, _) = reach(url, 0, &never, &limits, &allowed)?;
        let mut all = vec![];
        while let Heard::Chunk(chunk) = next(&heard, &never, limits.silence)? {
            if chunk.is_empty() {
                return Ok(all);
            }
            all.extend(chunk);
            if all.len() > most_bytes {
                return Err(Error::Network("it is much larger than it should be".into()));
            }
        }
        Err(Error::Network("the server answered twice".into()))
    };
    read().map_err(|why| match why {
        Error::Network(why) => why,
        why => why.to_string(),
    })
}

fn receive(
    part: &Part,
    partial: &Path,
    mut have: u64,
    cancel: &AtomicBool,
    limits: &Limits,
    allowed: &impl Fn(&str, u16) -> bool,
    got: &mut impl FnMut(u64),
) -> Result<(), Error> {
    let (heard, carries_on) = reach(&part.url, have, cancel, limits, allowed)?;
    if !carries_on {
        have = 0;
    }
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .append(carries_on)
        .truncate(!carries_on)
        .open(partial)
        .map_err(|e| Error::disk(partial, e))?;
    got(have);
    loop {
        let Heard::Chunk(chunk) = next(&heard, cancel, limits.silence)? else {
            return Err(Error::Network("the server answered twice".into()));
        };
        if chunk.is_empty() {
            break;
        }
        have += chunk.len() as u64;
        if have > part.bytes {
            drop(file);
            fs::remove_file(partial).map_err(|e| Error::disk(partial, e))?;
            return Err(Error::Changed(part.url.clone()));
        }
        file.write_all(&chunk)
            .map_err(|e| Error::disk(partial, e))?;
        got(have);
    }
    if have < part.bytes {
        return Err(Error::Network("the file arrived incomplete".into()));
    }
    file.sync_all().map_err(|e| Error::disk(partial, e))
}

/// Redirects come back to us, so that the gate is asked about each host. Plain
/// http is refused: the checksum would catch a changed file, but nobody on the
/// way should see or stop the download.
#[allow(
    clippy::disallowed_methods,
    reason = "the one place that fetches, after the gate's yes for the host"
)]
fn agent(plain: bool, limits: &Limits) -> ureq::Agent {
    let tls = TlsConfig::builder()
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    ureq::Agent::config_builder()
        .tls_config(tls)
        .https_only(!plain)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .timeout_connect(Some(limits.silence))
        .timeout_recv_response(Some(limits.silence))
        .timeout_recv_body(Some(limits.request))
        .build()
        .into()
}

/// Whether the file has the pinned size and checksum.
fn matches(part: &Part, path: &Path) -> Result<bool, Error> {
    let mut file = File::open(path).map_err(|e| Error::disk(path, e))?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0; 64 * 1024];
    let mut length = 0;
    loop {
        let n = file.read(&mut buffer).map_err(|e| Error::disk(path, e))?;
        if n == 0 {
            break;
        }
        length += n as u64;
        digest.update(&buffer[..n]);
    }
    let found: String = digest
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok(length == part.bytes && found == part.sha256)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Platform, hosts, node, ripgrep};

    #[test]
    fn every_listed_download_is_https_and_its_hosts_are_named() {
        for engine in [node(Platform::LinuxX64), ripgrep(Platform::LinuxX64)] {
            assert!(engine.parts.iter().all(|p| p.url.starts_with("https://")));
            assert!(hosts(&engine).iter().all(|(_, port)| *port == 443));
        }
        assert!(agent(false, &Limits::default()).config().https_only());
        let github = ripgrep(Platform::LinuxX64);
        let names: Vec<_> = hosts(&github).into_iter().map(|(name, _)| name).collect();
        assert_eq!(
            names,
            ["github.com", "release-assets.githubusercontent.com"]
        );
    }
}
