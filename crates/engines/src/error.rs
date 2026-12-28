use std::io;
use std::path::PathBuf;

/// Each message says what happened and what to do.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("openform has no {name} engine for this computer ({platform})")]
    NotAvailable { name: String, platform: String },
    #[error("{0} was not approved, so nothing was downloaded")]
    NotApproved(String),
    #[error("the download was cancelled. Start it again to carry on where it stopped")]
    Cancelled,
    #[error(
        "the download stopped: {0}. Check the connection and try again; it carries on where it stopped"
    )]
    Network(String),
    #[error("{0} does not match the file openform expects, so it was deleted. Try again later")]
    Changed(String),
    #[error("the disk is full. Free some space and try again")]
    DiskFull,
    #[error("the archive is not safe to unpack ({0}), so nothing was installed")]
    Unsafe(String),
    #[error("the engine came without its licence text ({0}), so it was not installed")]
    NoLicence(String),
    #[error("another install or removal of {0} is still running. Wait for it to finish")]
    Busy(String),
    #[error("{0} is a link, so openform left it alone. Remove that link and try again")]
    Link(PathBuf),
    #[error("could not use {path}: {source}")]
    Disk { path: PathBuf, source: io::Error },
}

impl Error {
    /// A file system error on `path`, telling a full disk apart.
    pub(crate) fn disk(path: impl Into<PathBuf>, source: io::Error) -> Self {
        match source.kind() {
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => Self::DiskFull,
            _ => Self::Disk {
                path: path.into(),
                source,
            },
        }
    }
}
