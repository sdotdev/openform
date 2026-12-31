//! The files that the user attached to a request. The request names each on a line of its
//! own, so every program can open them with its own tools. What a program also takes as
//! part of the message is read here.

use std::path::Path;

use base64::prelude::*;

/// How a request names an attached file. The window writes it, in `apps/desktop`.
const NAMED: &str = "Attached file: attachments/";
/// The largest picture and recording that go into the message itself. A model takes no
/// larger ones, and the program's tool for reading files makes a large one smaller.
const MOST_PICTURE: u64 = 5 << 20;
const MOST_SOUND: u64 = 15 << 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    Picture,
    Sound,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attached {
    pub name: String,
    /// The whole path.
    pub path: String,
    pub mime: &'static str,
    pub kind: Kind,
    /// The file in base64, when it is small enough to go into the message.
    pub data: Option<String>,
}

fn mime(name: &str) -> (&'static str, Kind) {
    let end = name.rsplit_once('.').map_or("", |(_, end)| end);
    match end.to_ascii_lowercase().as_str() {
        "png" => ("image/png", Kind::Picture),
        "jpg" | "jpeg" => ("image/jpeg", Kind::Picture),
        "gif" => ("image/gif", Kind::Picture),
        "webp" => ("image/webp", Kind::Picture),
        "wav" => ("audio/wav", Kind::Sound),
        "mp3" => ("audio/mpeg", Kind::Sound),
        "ogg" => ("audio/ogg", Kind::Sound),
        "flac" => ("audio/flac", Kind::Sound),
        "m4a" => ("audio/mp4", Kind::Sound),
        "pdf" => ("application/pdf", Kind::Other),
        "mp4" => ("video/mp4", Kind::Other),
        "mov" => ("video/quicktime", Kind::Other),
        "webm" => ("video/webm", Kind::Other),
        _ => ("application/octet-stream", Kind::Other),
    }
}

/// The attached files that the words name and that are there, in the project's folder.
pub fn named(words: &str, folder: &str) -> Vec<Attached> {
    words
        .lines()
        .filter_map(|line| line.trim_end().strip_prefix(NAMED))
        .filter(|name| !name.contains(['/', '\\']) && !name.starts_with('.'))
        .filter_map(|name| {
            let path = Path::new(folder).join("attachments").join(name);
            // A link could lead to any file of the user's.
            let about = path
                .symlink_metadata()
                .ok()
                .filter(std::fs::Metadata::is_file)?;
            let (mime, kind) = mime(name);
            let most = match kind {
                Kind::Picture => MOST_PICTURE,
                Kind::Sound => MOST_SOUND,
                Kind::Other => 0,
            };
            let data = (about.len() <= most)
                .then(|| std::fs::read(&path).ok())
                .flatten()
                .map(|bytes| BASE64_STANDARD.encode(bytes));
            Some(Attached {
                name: name.into(),
                path: path.to_string_lossy().into_owned(),
                mime,
                kind,
                data,
            })
        })
        .collect()
}

/// A whole path as a `file:` address.
pub fn address(path: &str) -> String {
    let path = path.replace('\\', "/");
    let mut address = String::from("file://");
    if !path.starts_with('/') {
        address.push('/');
    }
    for byte in path.bytes() {
        match byte.is_ascii_alphanumeric() || b"/:._-~".contains(&byte) {
            true => address.push(byte as char),
            false => address.push_str(&format!("%{byte:02X}")),
        }
    }
    address
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_that_are_in_attachments_are_read() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::create_dir(folder.path().join("attachments")).unwrap();
        std::fs::write(folder.path().join("attachments/a.png"), b"hi").unwrap();
        std::fs::write(folder.path().join("attachments/b.pdf"), b"hi").unwrap();
        std::fs::write(folder.path().join("secret.png"), b"no").unwrap();
        let words = "See these\nAttached file: attachments/a.png\r\n\
            Attached file: attachments/b.pdf\nAttached file: attachments/../secret.png\n\
            Attached file: attachments/gone.png";
        let found = named(words, folder.path().to_str().unwrap());
        assert_eq!(found.len(), 2);
        assert_eq!(
            (found[0].mime, found[0].data.as_deref()),
            ("image/png", Some("aGk="))
        );
        assert_eq!(
            (found[1].kind.clone(), &found[1].data),
            (Kind::Other, &None)
        );
        assert_eq!(
            address("C:\\My things\\a.pdf"),
            "file:///C:/My%20things/a.pdf"
        );
    }
}
