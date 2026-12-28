//! The pinned list. Every download is named with its exact size and SHA-256, so
//! a file that has changed at its source is refused.
//! Sizes and reasons for each file left out: docs/findings/0.7.md.

/// The computers openform is built for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Platform {
    WindowsX64,
    MacosArm64,
    MacosX64,
    LinuxX64,
}

impl Platform {
    /// The computer this build runs on, if openform supports it.
    pub fn current() -> Option<Self> {
        match (std::env::consts::OS, std::env::consts::ARCH) {
            ("windows", "x86_64") => Some(Self::WindowsX64),
            ("macos", "aarch64") => Some(Self::MacosArm64),
            ("macos", "x86_64") => Some(Self::MacosX64),
            ("linux", "x86_64") => Some(Self::LinuxX64),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    TarXz,
    TarGz,
    TarBz2,
    Zip,
}

/// Which files of an archive the engine needs. Names are what follows the
/// archive's own top folder.
#[derive(Clone, Debug)]
pub enum Keep {
    /// Only these, each put where the second name says.
    Only(Vec<(String, String)>),
    /// Everything but names starting with one of these, under the folder `into`.
    AllBut { into: String, skip: Vec<String> },
    /// Where the function says a name goes: nowhere, or to one or more places.
    /// The extra places are hard links, which is how archives of compilers name
    /// one program twice.
    Places(fn(&str) -> Vec<String>),
}

#[derive(Clone, Debug)]
pub struct Part {
    /// The program this file holds, as the person is asked about it.
    pub name: String,
    pub version: String,
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
    pub format: Format,
    pub keep: Keep,
}

#[derive(Clone, Debug)]
pub struct Engine {
    /// Folder name and identifier.
    pub id: String,
    /// What the person is shown.
    pub name: String,
    pub version: String,
    pub licence: String,
    pub source: String,
    pub parts: Vec<Part>,
    /// Hosts a download may be sent on to, beyond those in the parts' addresses.
    /// Each is shown to the person with the question.
    pub redirects: Vec<String>,
    /// What it takes on disk, as measured.
    pub installed_bytes: u64,
    /// Files that must be there and hold text.
    pub licence_files: Vec<String>,
    /// Small files openform adds: name, contents, and whether it is a program.
    pub added: Vec<(String, String, bool)>,
    /// Unpacking stops past this, so a huge archive cannot fill the disk.
    pub most_bytes: u64,
}

const NODE: &str = "26.15.1";
const PNPM: &str = "11.29.1";
const PNPM_BYTES: u64 = 5904604;

/// Node and pnpm, for software projects: the makers' own downloads.
pub fn node(platform: Platform) -> Engine {
    use Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let windows = platform == WindowsX64;
    let (file, bytes, sha256, format) = match platform {
        WindowsX64 => (
            "win-x64.zip",
            41_382_715,
            "d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e",
            Format::Zip,
        ),
        MacosArm64 => (
            "darwin-arm64.tar.xz",
            30_760_312,
            "6c0bb15defe2f5ce840456c1fbb47a9e53a5783ae6a6da0014b73bb81f0d2d20",
            Format::TarXz,
        ),
        MacosX64 => (
            "darwin-x64.tar.xz",
            32_852_404,
            "ebe87985d5839d0a8e44eadaab59b7beb8c06e5f76edd492c3f00c4859311fc9",
            Format::TarXz,
        ),
        LinuxX64 => (
            "linux-x64.tar.xz",
            34_979_808,
            "382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae",
            Format::TarXz,
        ),
    };
    let program = if windows {
        ("node.exe", "bin/node.exe")
    } else {
        ("bin/node", "bin/node")
    };
    // Build tools for native add-ons (no compiler is shipped), documents, and
    // helpers built for other systems.
    let mut skip = vec![
        "CHANGELOG.md",
        "README.md",
        "dist/node_modules/node-gyp/",
        "dist/node-gyp-bin/",
        "dist/vendor/fastlist-0.3.0-x86.exe",
    ];
    if !windows {
        skip.push("dist/vendor/fastlist-0.3.0-x64.exe");
    }
    for (on, helper) in [
        (
            WindowsX64,
            "dist/node_modules/@reflink/reflink-win32-x64-msvc/",
        ),
        (
            MacosArm64,
            "dist/node_modules/@reflink/reflink-darwin-arm64/",
        ),
        (MacosX64, "dist/node_modules/@reflink/reflink-darwin-x64/"),
    ] {
        if on != platform {
            skip.push(helper);
        }
    }
    let shim = if windows {
        (
            "bin/pnpm.cmd",
            "@\"%~dp0node.exe\" \"%~dp0..\\pnpm\\bin\\pnpm.mjs\" %*\r\n",
        )
    } else {
        (
            "bin/pnpm",
            "#!/bin/sh\nd=\"${0%/*}\"\nexec \"$d/node\" \"$d/../pnpm/bin/pnpm.mjs\" \"$@\"\n",
        )
    };
    Engine {
        id: "node".into(),
        name: "Web app tools (Node and pnpm)".into(),
        version: format!("{NODE}+pnpm{PNPM}"),
        licence: "MIT, with Node's notices for what it includes".into(),
        source: "https://nodejs.org and https://pnpm.io".into(),
        redirects: Vec::new(),
        installed_bytes: match platform {
            WindowsX64 => 121_134_525,
            MacosArm64 => 168_062_448,
            MacosX64 => 170_933_710,
            LinuxX64 => 173_645_123,
        },
        parts: vec![
            Part {
                name: "Node.js".into(),
                version: NODE.into(),
                url: format!("https://nodejs.org/dist/v{NODE}/node-v{NODE}-{file}"),
                bytes,
                sha256: sha256.into(),
                format,
                keep: Keep::Only(vec![
                    (program.0.into(), program.1.into()),
                    ("LICENSE".into(), "LICENSES/node-LICENSE.txt".into()),
                ]),
            },
            Part {
                name: "pnpm".into(),
                version: PNPM.into(),
                url: format!("https://registry.npmjs.org/pnpm/-/pnpm-{PNPM}.tgz"),
                bytes: PNPM_BYTES,
                sha256: "80db3c56a93e915268e9e0f44cf98df41be811a0014bc01bbb9c1a732fc211cf".into(),
                format: Format::TarGz,
                keep: Keep::AllBut {
                    into: "pnpm".into(),
                    skip: skip.into_iter().map(str::to_owned).collect(),
                },
            },
        ],
        licence_files: vec!["LICENSES/node-LICENSE.txt".into(), "pnpm/LICENSE".into()],
        added: vec![(shim.0.into(), shim.1.into(), true)],
        most_bytes: 400_000_000,
    }
}

const RIPGREP: &str = "15.1.0";

/// ripgrep, which OpenCode searches with. Left to itself it would download one
/// unchecked. The folder to put first on its `PATH` is `bin` inside the
/// installed engine, which holds this one program.
pub fn ripgrep(platform: Platform) -> Engine {
    use Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let (target, bytes, sha256, format, program) = match platform {
        WindowsX64 => (
            "x86_64-pc-windows-msvc.zip",
            1_810_687,
            "124510b94b6baa3380d051fdf4650eaa80a302c876d611e9dba0b2e18d87493a",
            Format::Zip,
            "rg.exe",
        ),
        MacosArm64 => (
            "aarch64-apple-darwin.tar.gz",
            1_777_930,
            "378e973289176ca0c6054054ee7f631a065874a352bf43f0fa60ef079b6ba715",
            Format::TarGz,
            "rg",
        ),
        MacosX64 => (
            "x86_64-apple-darwin.tar.gz",
            1_894_127,
            "64811cb24e77cac3057d6c40b63ac9becf9082eedd54ca411b475b755d334882",
            Format::TarGz,
            "rg",
        ),
        LinuxX64 => (
            "x86_64-unknown-linux-musl.tar.gz",
            2_263_077,
            "1c9297be4a084eea7ecaedf93eb03d058d6faae29bbc57ecdaf5063921491599",
            Format::TarGz,
            "rg",
        ),
    };
    let texts = ["LICENSE-MIT", "UNLICENSE", "COPYING"];
    let mut keep = vec![(program.to_owned(), format!("bin/{program}"))];
    keep.extend(texts.map(|name| (name.to_owned(), format!("LICENSES/{name}"))));
    Engine {
        id: "ripgrep".into(),
        name: "File search (ripgrep)".into(),
        version: RIPGREP.into(),
        licence: "MIT or Unlicense".into(),
        source: "https://github.com/BurntSushi/ripgrep".into(),
        redirects: vec!["release-assets.githubusercontent.com".into()],
        installed_bytes: match platform {
            WindowsX64 => 4_269_127,
            MacosArm64 => 4_051_399,
            MacosX64 => 4_445_483,
            LinuxX64 => 5_448_095,
        },
        parts: vec![Part {
            name: "ripgrep".into(),
            version: RIPGREP.into(),
            url: format!(
                "https://github.com/BurntSushi/ripgrep/releases/download/{RIPGREP}/ripgrep-{RIPGREP}-{target}"
            ),
            bytes,
            sha256: sha256.into(),
            format,
            keep: Keep::Only(keep),
        }],
        licence_files: texts.map(|name| format!("LICENSES/{name}")).to_vec(),
        added: Vec::new(),
        most_bytes: 20_000_000,
    }
}
