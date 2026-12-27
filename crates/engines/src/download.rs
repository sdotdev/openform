//! Fetches one pinned file, carrying on from what an earlier try left behind.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::mpsc::{RecvTimeoutError, sync_channel};
use std::thread;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};
use ureq::tls::{RootCerts, TlsConfig};

use crate::{Error, Part};

/// Bytes fetched and expected, over all of an engine's files.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Progress {
    pub done: u64,
    pub total: u64,
}

/// A server that sends nothing for this long is treated as gone.
const SILENCE: Duration = Duration::from_secs(60);

/// Leaves the checked file at `to`. A cancelled or broken download keeps what
/// it has in `to` with `.part` added, for the next try.
pub(crate) fn fetch(
    part: &Part,
    to: &Path,
    cancel: &AtomicBool,
    silence: Option<Duration>,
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
    let mut have = fs::metadata(&partial).map_or(0, |m| m.len());
    if have > part.bytes {
        have = 0;
    }
    if have < part.bytes {
        receive(
            part,
            &partial,
            have,
            cancel,
            silence.unwrap_or(SILENCE),
            &mut got,
        )?;
    }
    if !matches(part, &partial)? {
        fs::remove_file(&partial).map_err(|e| Error::disk(&partial, e))?;
        return Err(Error::Changed(name.to_owned()));
    }
    fs::rename(&partial, to).map_err(|e| Error::disk(to, e))?;
    got(part.bytes);
    Ok(())
}

fn receive(
    part: &Part,
    partial: &Path,
    mut have: u64,
    cancel: &AtomicBool,
    silence: Duration,
    got: &mut impl FnMut(u64),
) -> Result<(), Error> {
    if cancel.load(SeqCst) {
        return Err(Error::Cancelled);
    }
    let agent = agent(&part.url, silence);
    let mut request = agent.get(&part.url);
    if have > 0 {
        request = request.header("Range", &format!("bytes={have}-"));
    }
    let response = request.call().map_err(|e| Error::Network(e.to_string()))?;
    let wanted = format!("bytes {have}-");
    let carries_on = response.status() == 206
        && response
            .headers()
            .get("Content-Range")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.starts_with(&wanted));
    if !carries_on {
        // The whole file again: either nothing was kept, or the server ignored
        // the request to carry on.
        if response.status() != 200 {
            return Err(Error::Network(format!(
                "the server answered {}",
                response.status()
            )));
        }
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

    // Reading happens beside this loop, so that cancelling and a silent server
    // are both noticed while a read is still waiting.
    let (send, receive) = sync_channel::<std::io::Result<Vec<u8>>>(4);
    let mut body = response.into_body().into_reader();
    thread::spawn(move || {
        let mut buffer = vec![0; 64 * 1024];
        loop {
            let chunk = body.read(&mut buffer).map(|n| buffer[..n].to_vec());
            let last = chunk.as_ref().map_or(true, Vec::is_empty);
            if send.send(chunk).is_err() || last {
                break;
            }
        }
    });
    let mut heard = Instant::now();
    loop {
        if cancel.load(SeqCst) {
            return Err(Error::Cancelled);
        }
        let chunk = match receive.recv_timeout(Duration::from_millis(100)) {
            Ok(chunk) => chunk.map_err(|e| Error::Network(e.to_string()))?,
            Err(RecvTimeoutError::Timeout) if heard.elapsed() < silence => continue,
            Err(_) => return Err(Error::Network("the server stopped answering".into())),
        };
        if chunk.is_empty() {
            break;
        }
        heard = Instant::now();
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

/// Plain http is refused, also where a redirect leads to it: the checksum would
/// catch a changed file, but nobody on the way should see or stop the download.
/// Only an address on this computer, as the tests use, may be plain.
fn agent(url: &str, silence: Duration) -> ureq::Agent {
    let tls = TlsConfig::builder()
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    ureq::Agent::config_builder()
        .tls_config(tls)
        .https_only(!url.starts_with("http://127.0.0.1:"))
        .timeout_connect(Some(SILENCE))
        .timeout_recv_response(Some(silence))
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
    use crate::{Platform, node, ripgrep};

    #[test]
    fn every_listed_download_stays_on_https_after_a_redirect() {
        for engine in [node(Platform::LinuxX64), ripgrep(Platform::LinuxX64)] {
            for part in engine.parts {
                assert!(agent(&part.url, SILENCE).config().https_only());
            }
        }
        for url in ["http://example.com/a", "http://127.0.0.1.example.com/a"] {
            assert!(agent(url, SILENCE).config().https_only(), "{url}");
        }
    }
}
