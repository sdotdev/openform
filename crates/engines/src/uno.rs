//! The compiler for the Arduino Uno, Nano and Mega 2560, from Arduino's own
//! server: the toolchain, the AVR core and the Servo library, trimmed to what the
//! ATmega328P and ATmega2560 need while they are unpacked. Which files the Uno
//! needs was proven by trial 0.7; the Mega's are the same ones for its chip.

use crate::{Engine, Format, Keep, Part, Platform};

const SERVER: &str = "https://downloads.arduino.cc";
const TOOLCHAIN: &str = "7.3.0-atmel3.6.1-arduino7";
const CORE: &str = "1.8.8";
const SERVO: &str = "1.3.0";

/// Where the compiler, the core and the libraries are inside the engine.
pub const UNO_COMPILER: &str = "avr/bin";
pub const UNO_CORE: &str = "hardware/cores/arduino";
pub const UNO_VARIANT: &str = "hardware/variants/standard";
/// openform's own, searched before [`UNO_VARIANT`]: a Nano is an Uno with two
/// more analog pins. Arduino's variant for it includes the Uno's by a path with
/// `..` in it, which a build refuses.
pub const UNO_NANO_VARIANT: &str = "hardware/variants/nano";
const NANO_PINS: &str =
    "#include_next \"pins_arduino.h\"\n#undef NUM_ANALOG_INPUTS\n#define NUM_ANALOG_INPUTS 8\n";
pub const UNO_MEGA_VARIANT: &str = "hardware/variants/mega";
pub const UNO_LIBRARIES: &str = "libraries";

const LIBEXEC: &str = "libexec/gcc/avr/7.3.0/";
const GCC: &str = "lib/gcc/avr/7.3.0/";

fn toolchain(name: &str) -> String {
    format!("avr/{name}")
}

/// What every system keeps: headers, the libraries for this chip, and linker
/// scripts. Of the register headers only our two chips', the others are 28 MB.
fn shared(rest: &str) -> Vec<String> {
    if rest == "avr/include/stdlib.h" {
        // Its head is avr-libc's licence, which the archive holds nowhere else.
        return vec![toolchain(rest), "LICENSES/avr-libc-LICENSE.txt".into()];
    }
    let kept = if let Some(header) = rest.strip_prefix("avr/include/") {
        !header.strip_prefix("avr/").is_some_and(another_chip)
    } else if let Some(file) = rest.strip_prefix("avr/lib/avr5/") {
        [
            "crtatmega328p.o",
            "libatmega328p.a",
            "libc.a",
            "libm.a",
            "libprintf_flt.a",
            "libprintf_min.a",
            "libscanf_flt.a",
            "libscanf_min.a",
        ]
        .contains(&file)
    } else if let Some(file) = rest.strip_prefix("avr/lib/avr6/") {
        [
            "crtatmega2560.o",
            "libatmega2560.a",
            "libc.a",
            "libm.a",
            "libprintf_flt.a",
            "libprintf_min.a",
            "libscanf_flt.a",
            "libscanf_min.a",
        ]
        .contains(&file)
    } else if let Some(file) = rest.strip_prefix(GCC) {
        file.starts_with("include/")
            || file.starts_with("include-fixed/")
            || [
                "avr5/libgcc.a",
                "device-specs/specs-atmega328p",
                "device-specs/specs-avr5",
                "avr6/libgcc.a",
                "device-specs/specs-atmega2560",
                "device-specs/specs-avr6",
            ]
            .contains(&file)
    } else {
        rest.starts_with("avr/lib/ldscripts/")
    };
    kept.then(|| toolchain(rest)).into_iter().collect()
}

/// `iom2560.h`, `iotn85.h` and the like: the registers of a chip that is not ours.
fn another_chip(header: &str) -> bool {
    let kinds = [
        "m", "tn", "x", "a", "90", "at", "usb", "can", "pwm", "md", "rf",
    ];
    !["iom328p.h", "iom2560.h", "iomxx0_1.h"].contains(&header)
        && header
            .strip_prefix("io")
            .is_some_and(|chip| kinds.iter().any(|kind| chip.starts_with(kind)))
}

/// Linux and macOS archives name one program twice by a link, so each is taken
/// under its first name and put where the build looks for it.
fn unix_tools(rest: &str) -> Vec<String> {
    let places: &[&str] = match rest {
        "bin/avr-gcc" => &["bin/avr-gcc"],
        "bin/avr-c++" => &["bin/avr-g++"],
        "bin/avr-gcc-ar" => &["bin/avr-gcc-ar"],
        "bin/avr-ar" => &["bin/avr-ar", "avr/bin/ar"],
        "bin/avr-objcopy" => &["bin/avr-objcopy"],
        "bin/avr-size" => &["bin/avr-size"],
        "bin/avr-as" => &["avr/bin/as"],
        "bin/avr-ld" => &["avr/bin/ld"],
        "bin/avr-nm" => &["avr/bin/nm"],
        "bin/avr-ranlib" => &["avr/bin/ranlib"],
        _ => &[],
    };
    if !places.is_empty() {
        return places.iter().map(|p| toolchain(p)).collect();
    }
    match rest.strip_prefix(LIBEXEC) {
        Some("cc1" | "cc1plus" | "collect2" | "lto-wrapper" | "lto1") => vec![toolchain(rest)],
        // Linux's name and macOS's.
        Some("liblto_plugin.so.0.0.0" | "liblto_plugin.0.so") => {
            vec![toolchain(&format!("{LIBEXEC}liblto_plugin.so"))]
        }
        _ => shared(rest),
    }
}

fn windows_tools(rest: &str) -> Vec<String> {
    let program = |folder: &str, names: &[&str]| {
        rest.strip_prefix(folder).is_some_and(|file| {
            !file.contains('/')
                && (file.ends_with(".dll")
                    || file
                        .strip_suffix(".exe")
                        .is_some_and(|name| names.contains(&name)))
        })
    };
    let kept = program(
        "bin/",
        &[
            "avr-gcc",
            "avr-g++",
            "avr-gcc-ar",
            "avr-ar",
            "avr-objcopy",
            "avr-size",
        ],
    ) || program("avr/bin/", &["as", "ld", "ar", "nm", "ranlib"])
        || program(
            LIBEXEC,
            &["cc1", "cc1plus", "collect2", "lto-wrapper", "lto1"],
        );
    if kept {
        vec![toolchain(rest)]
    } else {
        shared(rest)
    }
}

/// The core and the libraries that come with it.
fn core(rest: &str) -> Vec<String> {
    let ours = ["cores/arduino/", "variants/standard/", "variants/mega/"];
    if ours.iter().any(|folder| rest.starts_with(folder)) {
        return vec![format!("hardware/{rest}")];
    }
    let library = rest.strip_prefix("libraries/").is_some_and(|inside| {
        ["Wire", "SPI", "EEPROM", "SoftwareSerial"]
            .iter()
            .any(|name| {
                inside
                    .strip_prefix(name)
                    .is_some_and(|file| file.starts_with("/src/"))
            })
    });
    library.then(|| rest.to_owned()).into_iter().collect()
}

/// Servo's sources for this chip, without those for other boards.
fn servo(rest: &str) -> Vec<String> {
    let ours = rest
        .strip_prefix("src/")
        .is_some_and(|file| !file.contains('/') || file.starts_with("avr/"));
    ours.then(|| format!("libraries/Servo/{rest}"))
        .into_iter()
        .collect()
}

/// The compiler for Arduino Uno, Nano and Mega 2560 sketches.
pub fn uno(platform: Platform) -> Engine {
    use Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let (file, bytes, sha256, format, tools): (_, _, _, _, fn(&str) -> Vec<String>) = match platform
    {
        WindowsX64 => (
            "i686-w64-mingw32.zip",
            52_519_412,
            "a54f64755fff4cb792a1495e5defdd789902a2a3503982e81b898299cf39800e",
            Format::Zip,
            windows_tools,
        ),
        // Arduino publishes no build for Apple silicon. There it runs under
        // Apple's Rosetta.
        MacosArm64 | MacosX64 => (
            "x86_64-apple-darwin14.tar.bz2",
            36_684_546,
            "f6ed2346953fcf88df223469088633eb86de997fa27ece117fd1ef170d69c1f8",
            Format::TarBz2,
            unix_tools,
        ),
        LinuxX64 => (
            "x86_64-pc-linux-gnu.tar.bz2",
            37_630_618,
            "bd8c37f6952a2130ac9ee32c53f6a660feb79bee8353c8e289eb60fdcefed91e",
            Format::TarBz2,
            unix_tools,
        ),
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
        ("SOURCES.txt", include_str!("../texts/AVR-SOURCES.txt")),
    ];
    let mut licence_files: Vec<_> = texts
        .iter()
        .map(|(name, _)| format!("LICENSES/{name}"))
        .collect();
    licence_files.push("LICENSES/avr-libc-LICENSE.txt".into());
    Engine {
        id: "arduino-uno".into(),
        name: "Arduino compiler (Uno, Nano, Mega)".into(),
        version: format!("{TOOLCHAIN}+core{CORE}+servo{SERVO}+mega"),
        licence: "GPL-3.0 compiler, LGPL-2.1 core and libraries, BSD avr-libc".into(),
        source: "https://www.arduino.cc".into(),
        redirects: Vec::new(),
        installed_bytes: match platform {
            WindowsX64 => 57_800_000,
            MacosArm64 | MacosX64 => 63_500_000,
            LinuxX64 => 62_600_000,
        },
        parts: vec![
            part(
                "AVR GCC",
                TOOLCHAIN,
                format!("{SERVER}/tools/avr-gcc-{TOOLCHAIN}-{file}"),
                bytes,
                sha256,
                format,
                tools,
            ),
            part(
                "Arduino AVR core",
                CORE,
                format!("{SERVER}/cores/staging/avr-{CORE}.tar.bz2"),
                7_162_150,
                "a234c2a43dcd01ce54be665806f183b8e6ec4e966d2e3e0c3358b63023d6390c",
                Format::TarBz2,
                core,
            ),
            part(
                "Servo library",
                SERVO,
                format!("{SERVER}/libraries/github.com/arduino-libraries/Servo-{SERVO}.zip"),
                133_580,
                "d25b0d77f10a810d24876c570410f32cc3129f9cc3d0370c861a278b969b4b38",
                Format::Zip,
                servo,
            ),
        ],
        licence_files,
        added: texts
            .map(|(name, text)| (format!("LICENSES/{name}"), text.to_owned(), false))
            .into_iter()
            .chain([(
                format!("{UNO_NANO_VARIANT}/pins_arduino.h"),
                NANO_PINS.to_owned(),
                false,
            )])
            .collect(),
        most_bytes: 300_000_000,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_chip_is_kept() {
        assert!(!shared("avr/include/avr/iom328p.h").is_empty());
        assert!(!shared("avr/include/avr/io.h").is_empty());
        assert!(!shared("avr/include/avr/iom2560.h").is_empty());
        for other in ["iom1280.h", "iotn85.h", "iox128a1.h", "io90s2313.h"] {
            assert!(shared(&format!("avr/include/avr/{other}")).is_empty());
        }
    }
}
