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

/// The two models that turn speech into text on this computer (crates/speech): a
/// small one that keeps up while the words are spoken, and a large one that reads
/// each stretch again. The files are the same for every system.
pub fn speech() -> Engine {
    const RELEASES: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models";
    const LIVE: &str = "sherpa-onnx-streaming-zipformer-en-20M-2023-02-17";
    const CAREFUL: &str = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8";
    let part = |name: &str, archive: &str, bytes, sha256: &str, keep: Vec<(&str, &str)>| Part {
        name: name.into(),
        version: "1".into(),
        url: format!("{RELEASES}/{archive}.tar.bz2"),
        bytes,
        sha256: sha256.into(),
        format: Format::TarBz2,
        keep: Keep::Only(
            keep.into_iter()
                .map(|(from, to)| (from.to_owned(), to.to_owned()))
                .collect(),
        ),
    };
    Engine {
        id: "speech".into(),
        name: "Speech to text".into(),
        version: "1".into(),
        licence: "CC-BY-4.0 and Apache-2.0".into(),
        source: "https://github.com/k2-fsa/sherpa-onnx".into(),
        redirects: vec!["release-assets.githubusercontent.com".into()],
        installed_bytes: 704_978_503,
        parts: vec![
            part(
                "Live words",
                LIVE,
                127_887_156,
                "9c559283e8498d3fe95913c79ca1cb454bb26281ac2b102b41306c7d752765d9",
                vec![
                    ("encoder-epoch-99-avg-1.int8.onnx", "live/encoder.int8.onnx"),
                    ("decoder-epoch-99-avg-1.int8.onnx", "live/decoder.int8.onnx"),
                    ("joiner-epoch-99-avg-1.int8.onnx", "live/joiner.int8.onnx"),
                    ("tokens.txt", "live/tokens.txt"),
                ],
            ),
            part(
                "NVIDIA Parakeet",
                CAREFUL,
                482_423_982,
                "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775",
                vec![
                    ("encoder.int8.onnx", "careful/encoder.int8.onnx"),
                    ("encoder.int8.weights", "careful/encoder.int8.weights"),
                    ("decoder.int8.onnx", "careful/decoder.int8.onnx"),
                    ("joiner.int8.onnx", "careful/joiner.int8.onnx"),
                    ("tokens.txt", "careful/tokens.txt"),
                ],
            ),
        ],
        licence_files: vec!["LICENSES/models.txt".into(), "LICENSES/Apache-2.0.txt".into()],
        added: vec![
            (
                "LICENSES/models.txt".into(),
                "Parakeet TDT 0.6B v2 by NVIDIA, under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/),\n\
                 converted to ONNX by the sherpa-onnx project.\n\
                 Streaming Zipformer 20M, from the icefall project, under Apache-2.0.\n"
                    .into(),
                false,
            ),
            (
                "LICENSES/Apache-2.0.txt".into(),
                include_str!("../licences/Apache-2.0.txt").into(),
                false,
            ),
        ],
        most_bytes: 900_000_000,
    }
}

const CLAUDE_ADAPTER: &str = "0.120.1";

/// What lets openform speak with the user's own Claude Code: the ACP project's
/// adapter and the four packages that it needs, as their makers publish them. It
/// runs in the Node of [`node`]. Anthropic's package for each system, which holds
/// another Claude Code of about 300 MB, is left out: the adapter is given the user's.
///
/// `node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js` is what Node
/// starts.
pub fn claude_adapter() -> Engine {
    // Type descriptions, copies for browsers and older systems, and the source texts
    // that the rest was made from.
    let parts = [
        (
            "Claude Agent ACP",
            "@agentclientprotocol/claude-agent-acp",
            CLAUDE_ADAPTER,
            1_027_691,
            "5d583e2cb1828d1a3dc4d7790634fa5a32848d3935efb8fcd61c0624eda591fd",
            &[][..],
        ),
        (
            "Agent Client Protocol SDK",
            "@agentclientprotocol/sdk",
            "2.16.0",
            794_694,
            "650bbdc04ff4c335d41af64cd7110d41b975986ee171b0f2273634533ebef856",
            &["schema/"],
        ),
        (
            "Claude Agent SDK",
            "@anthropic-ai/claude-agent-sdk",
            "0.3.355",
            1_716_941,
            "0419b3880b0f8d21e85c49b691326581dd4aa95a19034843dc7fb2cde44f9fdd",
            &["bridge.", "browser-sdk.", "sdk.d.ts", "sdk-tools.d.ts"],
        ),
        (
            "Zod",
            "zod",
            "4.6.7",
            1_141_941,
            "84efd155bed93270286e793fc951be270b536cbd5b0eeb111f0fa3967201d698",
            &["src/"],
        ),
        (
            "jsdiff",
            "diff",
            "9.0.0",
            152_500,
            "b898bf23c95594607576e25ddd4013f1d51ed0e862aaf0732815830c87b3b58f",
            &["dist/", "libcjs/"],
        ),
    ];
    let place = |package: &str| format!("node_modules/{package}");
    let licence = |package: &str| {
        let ending = match package {
            "@anthropic-ai/claude-agent-sdk" => ".md",
            _ => "",
        };
        format!("{}/LICENSE{ending}", place(package))
    };
    Engine {
        id: "claude-adapter".into(),
        name: "Connection to Claude Code".into(),
        version: CLAUDE_ADAPTER.into(),
        licence: "Apache-2.0, MIT and BSD-3-Clause. The Claude Agent SDK in it is Anthropic's own, under the terms at code.claude.com/docs/en/legal-and-compliance".into(),
        source: "https://github.com/agentclientprotocol/claude-agent-acp".into(),
        redirects: Vec::new(),
        installed_bytes: 13_700_000,
        licence_files: parts.iter().map(|part| licence(part.1)).collect(),
        parts: parts
            .into_iter()
            .map(|(name, package, version, bytes, sha256, skip)| {
                let file = package.rsplit('/').next().unwrap_or(package);
                Part {
                    name: name.into(),
                    version: version.into(),
                    url: format!("https://registry.npmjs.org/{package}/-/{file}-{version}.tgz"),
                    bytes,
                    sha256: sha256.into(),
                    format: Format::TarGz,
                    keep: Keep::AllBut {
                        into: place(package),
                        skip: skip.iter().map(|&name| name.to_owned()).collect(),
                    },
                }
            })
            .collect(),
        added: Vec::new(),
        most_bytes: 60_000_000,
    }
}

const CODEX: &str = "0.180.0";
const OPENCODE: &str = "1.19.6";

/// The folder of OpenAI's package for each system.
fn codex_folder(platform: Platform) -> &'static str {
    match platform {
        Platform::WindowsX64 => "x86_64-pc-windows-msvc",
        Platform::MacosArm64 => "aarch64-apple-darwin",
        Platform::MacosX64 => "x86_64-apple-darwin",
        Platform::LinuxX64 => "x86_64-unknown-linux-musl",
    }
}

/// Where the program is in the installed [`codex`].
pub fn codex_program(platform: Platform) -> String {
    let ending = if platform == Platform::WindowsX64 {
        ".exe"
    } else {
        ""
    };
    format!("codex/vendor/{}/bin/codex{ending}", codex_folder(platform))
}

/// OpenAI's Codex, for a computer without one: the package that OpenAI publishes for
/// `npm`, whose program needs no Node. The programs stay in the folders that OpenAI
/// put them in, because Codex finds its sandbox and its ripgrep from there. Its parts
/// for speaking with a microphone, which openform has no use for, are left out.
/// Decision 0043.
pub fn codex(platform: Platform) -> Engine {
    use Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let (file, bytes, sha256, installed_bytes) = match platform {
        WindowsX64 => (
            "win32-x64",
            173_135_347,
            "a268036769577a16341c3adfa83671ad659d18e955f8293ef803ef8ada7774ed",
            495_530_131,
        ),
        MacosArm64 => (
            "darwin-arm64",
            147_801_584,
            "d1aceda1320d5ef95be559d97745e5d3c9034989377f0840efa3bd6b3c5c0e94",
            366_488_947,
        ),
        MacosX64 => (
            "darwin-x64",
            159_255_419,
            "d02fed5ece3dce52df303440474dc1a747327a5c7e490541ed13a5652902daa7",
            390_533_342,
        ),
        LinuxX64 => (
            "linux-x64",
            163_489_578,
            "237ce4730665925c4d49d870daf3a26605a24fdc60987abc939c47085ab44571",
            382_090_242,
        ),
    };
    let voice = format!("vendor/{}/codex-resources/voice/", codex_folder(platform));
    Engine {
        id: "codex".into(),
        name: "Codex".into(),
        version: CODEX.into(),
        licence: "Apache-2.0".into(),
        source: "https://github.com/openai/codex".into(),
        redirects: Vec::new(),
        installed_bytes,
        parts: vec![Part {
            name: "Codex".into(),
            version: CODEX.into(),
            url: format!("https://registry.npmjs.org/@openai/codex/-/codex-{CODEX}-{file}.tgz"),
            bytes,
            sha256: sha256.into(),
            format: Format::TarGz,
            keep: Keep::AllBut {
                into: "codex".into(),
                skip: vec![voice],
            },
        }],
        licence_files: vec!["LICENSES/Apache-2.0.txt".into()],
        // The package names this licence, and holds no text of it.
        added: vec![(
            "LICENSES/Apache-2.0.txt".into(),
            include_str!("../licences/Apache-2.0.txt").into(),
            false,
        )],
        most_bytes: 700_000_000,
    }
}

/// Where the program is in the installed [`opencode`].
pub fn opencode_program(platform: Platform) -> String {
    let ending = if platform == Platform::WindowsX64 {
        ".exe"
    } else {
        ""
    };
    format!("bin/opencode{ending}")
}

/// OpenCode, for a computer without one, as its makers publish it for `npm`. The
/// program needs no Node. It works with [`ripgrep`] beside it. Decision 0043.
pub fn opencode(platform: Platform) -> Engine {
    use Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let (file, bytes, sha256, installed_bytes) = match platform {
        WindowsX64 => (
            "opencode-windows-x64",
            79_835_475,
            "193569560a6e3fbb2977737ac3a7b7a05b7f262dec9bef29974967ffdacb1d7a",
            213_026_184,
        ),
        MacosArm64 => (
            "opencode-darwin-arm64",
            64_025_014,
            "7abf8124df8dcb4c8dc08811fdc686acc4bbed6417869e5fe7982420836b3cd8",
            182_133_568,
        ),
        MacosX64 => (
            "opencode-darwin-x64",
            68_832_741,
            "e278a37fee89eacbc830b11e9626df476aa66cf1b1e6ee2427da8d639164df3e",
            195_440_480,
        ),
        LinuxX64 => (
            "opencode-linux-x64",
            79_341_276,
            "378f7ba827c63e61390e35b9b26336c56b202bfe71a531cd10b488da771321ff",
            215_845_040,
        ),
    };
    let program = opencode_program(platform);
    Engine {
        id: "opencode".into(),
        name: "OpenCode".into(),
        version: OPENCODE.into(),
        licence: "MIT".into(),
        source: "https://github.com/anomalyco/opencode".into(),
        redirects: Vec::new(),
        installed_bytes,
        parts: vec![
            Part {
                name: "OpenCode".into(),
                version: OPENCODE.into(),
                url: format!("https://registry.npmjs.org/{file}/-/{file}-{OPENCODE}.tgz"),
                bytes,
                sha256: sha256.into(),
                format: Format::TarGz,
                keep: Keep::Only(vec![(program.clone(), program)]),
            },
            // The package for each system holds the program alone.
            Part {
                name: "OpenCode's licence".into(),
                version: OPENCODE.into(),
                url: format!("https://registry.npmjs.org/opencode-ai/-/opencode-ai-{OPENCODE}.tgz"),
                bytes: 3_045,
                sha256: "ef5c2a900b41cdcddcd0009a535c8a9f34e536f91240d0156be4e2d0b0287d13".into(),
                format: Format::TarGz,
                keep: Keep::Only(vec![(
                    "LICENSE".into(),
                    "LICENSES/opencode-LICENSE.txt".into(),
                )]),
            },
        ],
        licence_files: vec!["LICENSES/opencode-LICENSE.txt".into()],
        added: Vec::new(),
        most_bytes: 300_000_000,
    }
}
