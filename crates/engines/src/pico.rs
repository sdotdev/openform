//! The compiler for the Raspberry Pi Pico: the toolchain and the Arduino core of
//! Earle F. Philhower's arduino-pico, from its releases, trimmed to what one
//! build for the plain Pico needs while they are unpacked. Its build steps that
//! call Python only fill in two small files, which openform does itself.

use crate::{Engine, Format, Keep, Part, Platform};

const SERVER: &str = "https://github.com/earlephilhower";
const TOOLCHAIN: &str = "5.0.0";
const BUILD: &str = "arm-none-eabi-78c24be.260719";
const CORE: &str = "6.5.0";

/// Where things are inside the engine.
pub const PICO_COMPILER: &str = "gcc/bin";
pub const PICO_TOOLCHAIN_LIBRARIES: &str = "gcc/arm-none-eabi/lib/thumb";
pub const PICO_GCC_LIBRARIES: &str = "gcc/lib/gcc/arm-none-eabi/16.1.0/thumb";
pub const PICO_CORE: &str = "core";

const GCC: &str = "lib/gcc/arm-none-eabi/16.1.0/";
const LIBEXEC: &str = "libexec/gcc/arm-none-eabi/16.1.0/";

/// openform's own copy of one of the SDK's headers, which names two others by a
/// path with `..` in it. A build refuses those, and both are found by name too.
const CONFIG: &str = "include/rp2040/pico_base/pico/config_autogen.h";
const CONFIG_TEXT: &str = "#include \"boards/pico_w.h\"\n#include \"cmsis/rename_exceptions.h\"\n";

/// The same for the board's pins, which name the pins common to all boards by
/// such a path. That file is kept beside this one.
const PINS: &str = "variants/rpipico/pins_arduino.h";

/// The programs that a build runs, and the libraries and headers for the Pico's
/// chip. Some archives name one program twice by a link, so each is taken under
/// the name that holds it in all of them and put where it is looked for.
fn toolchain(rest: &str) -> Vec<String> {
    let (name, exe) = match rest.strip_suffix(".exe") {
        Some(name) => (name, ".exe"),
        None => (rest, ""),
    };
    let program = match name {
        "bin/arm-none-eabi-gcc" => Some("bin/arm-none-eabi-gcc"),
        "bin/arm-none-eabi-c++" => Some("bin/arm-none-eabi-g++"),
        "bin/arm-none-eabi-ar" => Some("bin/arm-none-eabi-ar"),
        "bin/arm-none-eabi-objcopy" => Some("bin/arm-none-eabi-objcopy"),
        "bin/arm-none-eabi-size" => Some("bin/arm-none-eabi-size"),
        "bin/arm-none-eabi-as" => Some("arm-none-eabi/bin/as"),
        "bin/arm-none-eabi-ld.bfd" => Some("arm-none-eabi/bin/ld"),
        _ => None,
    };
    if let Some(place) = program {
        return vec![format!("gcc/{place}{exe}")];
    }
    // `libc.a` is a link to `libg.a` in some archives.
    if let Some(file) = rest.strip_prefix("arm-none-eabi/lib/thumb/") {
        return match file {
            "libg.a" => vec![format!("{PICO_TOOLCHAIN_LIBRARIES}/libc.a")],
            "crt0.o" | "libm.a" | "libstdc++.a" => vec![format!("gcc/{rest}")],
            _ => Vec::new(),
        };
    }
    let library = rest
        .strip_prefix(GCC)
        .and_then(|file| file.strip_prefix("thumb/"))
        .is_some_and(|file| !file.contains('/') && (file.ends_with(".o") || file == "libgcc.a"));
    let gcc_header = rest
        .strip_prefix(GCC)
        .is_some_and(|file| file.starts_with("include/") || file.starts_with("include-fixed/"));
    // C++'s own headers come once for every kind of chip. Ours is the plain
    // `thumb` one.
    let header = rest
        .strip_prefix("arm-none-eabi/include/")
        .is_some_and(
            |file| match file.strip_prefix("c++/16.1.0/arm-none-eabi/") {
                Some(kind) => kind
                    .strip_prefix("thumb/")
                    .is_some_and(|file| !file.starts_with("autofp/")),
                None => true,
            },
        );
    // The compiler proper, and on Windows the libraries that its programs need.
    let own = rest.strip_prefix(LIBEXEC).is_some_and(|file| {
        ["cc1", "cc1plus", "collect2"]
            .map(|n| format!("{n}{exe}"))
            .contains(&file.to_owned())
    }) || (rest.starts_with("bin/") && rest.ends_with(".dll"));
    (library || gcc_header || header || own)
        .then(|| format!("gcc/{rest}"))
        .into_iter()
        .collect()
}

/// The core, the libraries that come with it, and the Pico SDK's headers.
fn core(rest: &str) -> Vec<String> {
    let licence = match rest {
        "LICENSE" => Some("arduino-pico-LICENSE.txt"),
        "pico-sdk/LICENSE.TXT" => Some("pico-sdk-LICENSE.txt"),
        "pico-sdk/lib/tinyusb/LICENSE" => Some("tinyusb-LICENSE.txt"),
        "pico-sdk/lib/lwip/COPYING" => Some("lwip-LICENSE.txt"),
        _ => None,
    };
    if let Some(name) = licence {
        return vec![format!("LICENSES/{name}")];
    }
    // The core's `api` headers only name these by a path with `..` in it, which
    // a build refuses, so the files are put in their place.
    if let Some(file) = rest.strip_prefix("ArduinoCore-API/api/") {
        return vec![format!("{PICO_CORE}/cores/rp2040/api/{file}")];
    }
    // Networking is for the Pico W, which this is not.
    let own = rest.starts_with("cores/rp2040/")
        && !rest.starts_with("cores/rp2040/api/")
        && !rest.starts_with("cores/rp2040/lwip/");
    let library = ["Wire", "SPI", "EEPROM", "Servo"].iter().any(|name| {
        rest.strip_prefix("libraries/")
            .and_then(|inside| inside.strip_prefix(name))
            .is_some_and(|file| file.starts_with("/src/"))
    });
    let linked = [
        "lib/core_inc.txt",
        "lib/core_wrap.txt",
        "lib/platform_def.txt",
        "lib/platform_undefined.txt",
        "lib/rp2040/platform_def.txt",
        "lib/rp2040/platform_inc.txt",
        "lib/rp2040/platform_wrap.txt",
        "lib/rp2040/memmap_default.ld",
        "lib/rp2040/ota.o",
        "lib/rp2040/libpico.a",
    ]
    .contains(&rest);
    // The SDK's headers, and those of its files that the core compiles.
    let sdk = rest.strip_prefix("pico-sdk/").is_some_and(|file| {
        let header = file.ends_with(".h") || file.ends_with(".inc");
        let source = file.ends_with(".c") && file.starts_with("src/rp2_common/pico_");
        let ours = [
            "src/boards/",
            "src/common/",
            "src/rp2040/",
            "src/rp2_common/",
        ]
        .iter()
        .chain(&[
            "lib/tinyusb/src/",
            "lib/lwip/src/",
            "lib/cyw43-driver/",
            "lib/btstack/src/",
            "lib/btstack/platform/",
            "lib/btstack/3rd-party/",
            "lib/mbedtls/include/",
        ])
        .any(|folder| file.starts_with(folder));
        ours && (header || source)
    });
    let kept = own
        || library
        || linked
        || sdk
        || (rest.starts_with("variants/rpipico/") && rest != PINS)
        || rest.starts_with("include/") && !rest.starts_with("include/rp2350") && rest != CONFIG
        || rest.starts_with("boot2/rp2040/");
    if rest == "variants/generic/common.h" {
        return vec![format!("{PICO_CORE}/variants/rpipico/common.h")];
    }
    kept.then(|| format!("{PICO_CORE}/{rest}"))
        .into_iter()
        .collect()
}

/// The compiler for Raspberry Pi Pico sketches.
pub fn pico(platform: Platform) -> Engine {
    use Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let (host, bytes, sha256, format) = match platform {
        WindowsX64 => (
            "x86_64-w64-mingw32",
            130_142_209,
            "ecdc402f54d92cb44cd5d3b0dee89d51922e799d7fa5ead90fc74cabd95ed9ad",
            Format::Zip,
        ),
        MacosArm64 => (
            "aarch64-apple-darwin20.4",
            104_012_680,
            "f061035dbc2573003947518363121a997409ea5241dcf63a55c05b5e50da3f3d",
            Format::TarGz,
        ),
        MacosX64 => (
            "x86_64-apple-darwin20.4",
            117_259_567,
            "92e87504d8e336fda29b9680e92f1dde1b86138883bfd8fb33925167b82c0dc3",
            Format::TarGz,
        ),
        LinuxX64 => (
            "x86_64-linux-gnu",
            118_008_659,
            "c61d50abd186f5e222fb6003ac1c3d657f4716a408d2efe4316020709714ff68",
            Format::TarGz,
        ),
    };
    let suffix = match format {
        Format::Zip => "zip",
        _ => "tar.gz",
    };
    let part = |name: &str, version: &str, url: String, bytes, sha256: &str, format, keep| Part {
        name: name.into(),
        version: version.into(),
        url,
        bytes,
        sha256: sha256.into(),
        format,
        keep: Keep::Places(keep),
    };
    let texts = [
        ("GPL-3.0.txt", include_str!("../texts/GPL-3.0.txt")),
        (
            "GCC-RUNTIME-EXCEPTION-3.1.txt",
            include_str!("../texts/GCC-RUNTIME-EXCEPTION-3.1.txt"),
        ),
        ("LGPL-2.1.txt", include_str!("../texts/LGPL-2.1.txt")),
        (
            "COPYING.NEWLIB.txt",
            include_str!("../texts/COPYING.NEWLIB.txt"),
        ),
        ("SOURCES.txt", include_str!("../texts/PICO-SOURCES.txt")),
    ];
    let mut licence_files: Vec<_> = texts
        .iter()
        .map(|(name, _)| format!("LICENSES/{name}"))
        .collect();
    licence_files.push("LICENSES/pico-sdk-LICENSE.txt".into());
    Engine {
        id: "pico".into(),
        name: "Raspberry Pi Pico compiler".into(),
        // Short, as it is part of every path inside, and Windows allows 260
        // letters. Raise the last number when another pin changes.
        version: format!("{CORE}-1"),
        licence: "GPL compiler, LGPL-2.1 core, BSD and MIT libraries".into(),
        source: "https://github.com/earlephilhower/arduino-pico".into(),
        redirects: vec!["release-assets.githubusercontent.com".into()],
        installed_bytes: match platform {
            WindowsX64 => 215_000_000,
            MacosArm64 | MacosX64 => 185_000_000,
            LinuxX64 => 185_000_000,
        },
        parts: vec![
            part(
                "Arm GCC",
                TOOLCHAIN,
                format!(
                    "{SERVER}/pico-quick-toolchain/releases/download/{TOOLCHAIN}/{host}.{BUILD}.{suffix}"
                ),
                bytes,
                sha256,
                format,
                toolchain,
            ),
            part(
                "Arduino core for the Pico",
                CORE,
                format!("{SERVER}/arduino-pico/releases/download/{CORE}/rp2040-{CORE}.zip"),
                133_847_409,
                "87c6437523300457c18ccfa915142386497e7a05f8357dc9fcba328a4c413d21",
                Format::Zip,
                core,
            ),
        ],
        licence_files,
        added: texts
            .map(|(name, text)| (format!("LICENSES/{name}"), text.to_owned(), false))
            .into_iter()
            .chain(
                [
                    (CONFIG, CONFIG_TEXT),
                    (PINS, include_str!("../texts/pico_pins_arduino.h")),
                ]
                .map(|(name, text)| (format!("{PICO_CORE}/{name}"), text.to_owned(), false)),
            )
            .collect(),
        most_bytes: 600_000_000,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_one_build_needs_is_kept() {
        assert_eq!(
            toolchain("bin/arm-none-eabi-c++.exe"),
            ["gcc/bin/arm-none-eabi-g++.exe"]
        );
        assert_eq!(
            toolchain("arm-none-eabi/lib/thumb/libg.a"),
            ["gcc/arm-none-eabi/lib/thumb/libc.a"]
        );
        assert!(toolchain("arm-none-eabi/lib/thumb/autofp/v7/fpu/libm.a").is_empty());
        assert!(toolchain("arm-none-eabi/include/c++/16.1.0/arm-none-eabi/arm/x.h").is_empty());
        assert!(!toolchain("arm-none-eabi/include/c++/16.1.0/vector").is_empty());
        assert_eq!(
            core("ArduinoCore-API/api/String.h"),
            ["core/cores/rp2040/api/String.h"]
        );
        assert!(core("cores/rp2040/api/String.h").is_empty());
        assert!(core("libraries/WiFi/src/WiFi.h").is_empty());
        assert!(core("pico-sdk/src/rp2350/hardware_regs/include/x.h").is_empty());
    }
}
