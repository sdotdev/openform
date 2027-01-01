//! The ESP32-S3 and ESP32-C3 compilers, from Espressif's own server: the toolchain, the
//! Arduino core, the chip's prebuilt libraries and esptool, trimmed to what one
//! build needs while they are unpacked. Trial 0.7 showed what can be left out.

use crate::{Engine, Format, Keep, Part, Platform};

const SERVER: &str = "https://dl.espressif.com/github_assets/espressif";
const TOOLCHAIN: &str = "14.4.0_20261030";
const CORE: &str = "3.3.13";
const ESPTOOL: &str = "5.3.1";

/// Where things are inside the engine.
pub const ESP32_COMPILER: &str = "gcc/bin";
pub const ESP32_TOOLCHAIN_LIBRARIES: &str = "gcc/xtensa-esp-elf/lib/esp32s3/no-rtti";
pub const ESP32_GCC_LIBRARIES: &str = "gcc/lib/gcc/xtensa-esp-elf/14.4.0/esp32s3/no-rtti";
pub const ESP32_CORE: &str = "core/cores/esp32";
pub const ESP32_VARIANT: &str = "core/variants/esp32s3";
pub const ESP32_LIBRARIES: &str = "core/libraries";
pub const ESP32_SDK: &str = "sdk";
pub const ESP32_BOOT_APP: &str = "core/boot_app0.bin";
pub const ESP32_ESPTOOL: &str = "esptool/esptool";
/// Where the ESP32-C3's differ. The rest is at the same places.
pub const ESP32C3_TOOLCHAIN_LIBRARIES: &str = "gcc/riscv32-esp-elf/lib/rv32imc/ilp32/no-rtti";
pub const ESP32C3_GCC_LIBRARIES: &str = "gcc/lib/gcc/riscv32-esp-elf/14.4.0/rv32imc/ilp32/no-rtti";
pub const ESP32C3_VARIANT: &str = "core/variants/esp32c3";

/// The flash and memory wiring that the build is made for.
const MEMORY_TYPE: &str = "qio_qspi/";

/// Libraries of the core that a sketch cannot use, with their parts of the SDK.
/// Together they are some 250 MB.
const NOT_LIBRARIES: [&str; 6] = [
    "ESP_SR",
    "Insights",
    "Matter",
    "OpenThread",
    "RainMaker",
    "Zigbee",
];

/// Whether this part of the SDK is left out: the archive `lib<name>.a` and the
/// headers in `include/<name>`. The linker must not be asked for these.
pub fn esp32_left_out(name: &str) -> bool {
    const WHOLE: [&str; 17] = [
        "openthread",
        "dl_lib",
        "fbs_model",
        "c_speech_features",
        "esp_audio_front_end",
        "esp_audio_processor",
        "esp_tts_chinese",
        "voice_set_xiaole",
        "flite_g2p",
        "fst",
        "hufzip",
        "multinet",
        "nsnet",
        "nsnet3",
        "vadnet",
        "wakenet",
        "espressif__esp_insights",
    ];
    const STARTS: [&str; 8] = [
        "espressif__esp_matter",
        "espressif__esp-zigbee-lib",
        "espressif__esp-zboss-lib",
        "zboss_",
        "esp_zb_",
        "espressif__esp-dl",
        "espressif__esp-sr",
        "espressif__esp-tflite-micro",
    ];
    let cloud = (name.starts_with("espressif__rmaker_") && name != "espressif__rmaker_work_queue")
        || name == "espressif__esp_rainmaker";
    cloud || WHOLE.contains(&name) || STARTS.iter().any(|start| name.starts_with(start))
}

/// A program of the toolchain that the build runs, with what gcc starts itself.
/// Linux's archive names one program twice by a link, so each is taken under the
/// name that holds it and put where it is looked for.
fn program(rest: &str) -> Vec<String> {
    let (rest, exe) = match rest.strip_suffix(".exe") {
        Some(rest) => (rest, ".exe"),
        None => (rest, ""),
    };
    let places: &[&str] = match rest {
        "bin/xtensa-esp32s3-elf-gcc" => &["bin/xtensa-esp32s3-elf-gcc"],
        "bin/xtensa-esp32s3-elf-g++" => &["bin/xtensa-esp32s3-elf-g++"],
        "bin/xtensa-esp32s3-elf-ar" => &["bin/xtensa-esp32s3-elf-ar"],
        "bin/xtensa-esp32s3-elf-size" => &["bin/xtensa-esp32s3-elf-size"],
        "bin/xtensa-esp-elf-gcc-14.4.0" => &["bin/xtensa-esp-elf-gcc"],
        "bin/xtensa-esp-elf-c++" => &["bin/xtensa-esp-elf-g++"],
        "bin/xtensa-esp-elf-size" => &["bin/xtensa-esp-elf-size"],
        "xtensa-esp-elf/bin/ar" => &["bin/xtensa-esp-elf-ar", "xtensa-esp-elf/bin/ar"],
        "xtensa-esp-elf/bin/as" => &["xtensa-esp-elf/bin/as"],
        "xtensa-esp-elf/bin/ld" => &["xtensa-esp-elf/bin/ld"],
        "libexec/gcc/xtensa-esp-elf/14.4.0/cc1" => &["libexec/gcc/xtensa-esp-elf/14.4.0/cc1"],
        "libexec/gcc/xtensa-esp-elf/14.4.0/cc1plus" => {
            &["libexec/gcc/xtensa-esp-elf/14.4.0/cc1plus"]
        }
        "libexec/gcc/xtensa-esp-elf/14.4.0/collect2" => {
            &["libexec/gcc/xtensa-esp-elf/14.4.0/collect2"]
        }
        _ => &[],
    };
    places.iter().map(|p| format!("gcc/{p}{exe}")).collect()
}

/// The same for the ESP32-C3. Windows has a copy where the others have a link,
/// so here too each is taken under one name only.
fn program_c3(rest: &str) -> Vec<String> {
    let (rest, exe) = match rest.strip_suffix(".exe") {
        Some(rest) => (rest, ".exe"),
        None => (rest, ""),
    };
    let places: &[&str] = match rest {
        "bin/riscv32-esp-elf-gcc-14.4.0" => &["bin/riscv32-esp-elf-gcc"],
        "bin/riscv32-esp-elf-c++" => &["bin/riscv32-esp-elf-g++"],
        "bin/riscv32-esp-elf-size" => &["bin/riscv32-esp-elf-size"],
        "riscv32-esp-elf/bin/ar" => &["bin/riscv32-esp-elf-ar", "riscv32-esp-elf/bin/ar"],
        // `bin/as` only picks an assembler by the chip, and this is its pick for the C3.
        "riscv32-esp-elf/bin/as-xespv2p2" => &["riscv32-esp-elf/bin/as"],
        "riscv32-esp-elf/bin/ld" => &["riscv32-esp-elf/bin/ld"],
        "libexec/gcc/riscv32-esp-elf/14.4.0/cc1" => &["libexec/gcc/riscv32-esp-elf/14.4.0/cc1"],
        "libexec/gcc/riscv32-esp-elf/14.4.0/cc1plus" => {
            &["libexec/gcc/riscv32-esp-elf/14.4.0/cc1plus"]
        }
        "libexec/gcc/riscv32-esp-elf/14.4.0/collect2" => {
            &["libexec/gcc/riscv32-esp-elf/14.4.0/collect2"]
        }
        _ => &[],
    };
    places.iter().map(|p| format!("gcc/{p}{exe}")).collect()
}

/// What the two toolchains differ in: the name of the compiler and the folder of the chip's libraries.
const XTENSA: (&str, &str) = ("xtensa-esp-elf", "esp32s3");
const RISCV: (&str, &str) = ("riscv32-esp-elf", "rv32imc/ilp32");

fn toolchain(rest: &str) -> Vec<String> {
    let places = program(rest);
    if !places.is_empty() {
        return places;
    }
    shared_toolchain(rest, XTENSA)
}

fn toolchain_c3(rest: &str) -> Vec<String> {
    let places = program_c3(rest);
    if !places.is_empty() {
        return places;
    }
    shared_toolchain(rest, RISCV)
}

fn shared_toolchain(rest: &str, (arch, chip): (&str, &str)) -> Vec<String> {
    // Windows's programs need the libraries beside them.
    let library = (rest.starts_with("bin/") && rest.ends_with(".dll"))
        || rest == "lib/xtensa_esp32s3.so"
        || rest.starts_with(&format!("libexec/gcc/{arch}/14.4.0/liblto_plugin."));
    if library {
        return vec![format!("gcc/{rest}")];
    }
    if let Some(licence) = rest.strip_prefix("share/licenses/") {
        let text = licence
            .rsplit('/')
            .next()
            .is_some_and(|name| name.starts_with("COPYING"));
        let own = licence.split('/').count() <= 3;
        return (text && own)
            .then(|| format!("LICENSES/toolchain/{licence}"))
            .into_iter()
            .collect();
    }
    // The chip's libraries. `libc.a` is a link to `libg.a` in some archives.
    let libraries = format!("{arch}/lib/{chip}");
    if let Some((folder, file)) = rest.rsplit_once('/')
        && (folder == libraries || folder == format!("{libraries}/no-rtti"))
    {
        return match file {
            "libc.a" => Vec::new(),
            "libg.a" => vec![format!("gcc/{folder}/libc.a")],
            "libg_nano.a" | "libc_nano.a" => Vec::new(),
            _ => vec![format!("gcc/{rest}")],
        };
    }
    let other_chip = ["/esp32/", "/esp32s2/"].iter().any(|c| rest.contains(c));
    let own = format!("lib/gcc/{arch}/14.4.0/");
    let headers =
        rest.starts_with(&format!("{arch}/include/")) || rest.starts_with(&format!("{own}include"));
    // Start files and the linker's own lists, not the default chip's libraries.
    let shared = rest.starts_with(&format!("{arch}/lib/ldscripts/"))
        || rest.strip_prefix(&own).is_some_and(|file| {
            // The compiler's own support code, without the one for coverage.
            file.starts_with("crt")
                || (file.starts_with(&format!("{chip}/")) && !file.ends_with("libgcov.a"))
        });
    ((headers || shared) && !other_chip)
        .then(|| format!("gcc/{rest}"))
        .into_iter()
        .collect()
}

/// The chip's prebuilt libraries, with their headers and the flags to use them.
fn sdk(rest: &str) -> Vec<String> {
    let kept = if let Some(file) = rest.strip_prefix("lib/") {
        file.strip_prefix("lib")
            .and_then(|name| name.strip_suffix(".a"))
            .is_some_and(|name| !esp32_left_out(name))
    } else if let Some(header) = rest.strip_prefix("include/") {
        !esp32_left_out(header.split('/').next().unwrap_or(header))
    } else {
        rest.starts_with("ld/")
            || rest.starts_with("flags/")
            || rest.starts_with(MEMORY_TYPE)
            || rest == "bin/bootloader_qio_80m.elf"
            || rest == "versions.txt"
    };
    kept.then(|| format!("sdk/{rest}")).into_iter().collect()
}

/// The Arduino core for this chip, and the libraries that come with it.
fn core(rest: &str) -> Vec<String> {
    core_for(rest, "variants/esp32s3/")
}

fn core_c3(rest: &str) -> Vec<String> {
    core_for(rest, "variants/esp32c3/")
}

fn core_for(rest: &str, variant: &str) -> Vec<String> {
    if rest == "tools/partitions/boot_app0.bin" {
        return vec![ESP32_BOOT_APP.into()];
    }
    let library = rest.strip_prefix("libraries/").is_some_and(|inside| {
        inside.split_once('/').is_some_and(|(name, file)| {
            !NOT_LIBRARIES.contains(&name)
                && (file.starts_with("src/") || file == "library.properties")
        })
    });
    let kept = library || rest.starts_with("cores/esp32/") || rest.starts_with(variant);
    kept.then(|| format!("core/{rest}")).into_iter().collect()
}

fn esptool(rest: &str) -> Vec<String> {
    match rest {
        "esptool" | "esptool.exe" => vec![format!("esptool/{rest}")],
        "LICENSE" => vec!["LICENSES/esptool-LICENSE.txt".into()],
        _ => Vec::new(),
    }
}

/// The compiler for ESP32-C3 sketches: the same core and esptool, with the
/// compiler for its RISC-V processor and its own libraries.
pub fn esp32c3(platform: Platform) -> Engine {
    use Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let gcc = match platform {
        WindowsX64 => (
            "x86_64-w64-mingw32.zip",
            225_006_670,
            "58abef7272bc54e1572cb46d903c796b0bb8745972165f0284163cf8bb58ce9d",
            Format::Zip,
        ),
        MacosArm64 => (
            "aarch64-apple-darwin.tar.gz",
            179_484_653,
            "27d341d5383630b124557fd5c4fc457fd046b953edea54d631bbd87027e2909f",
            Format::TarGz,
        ),
        MacosX64 => (
            "x86_64-apple-darwin.tar.gz",
            187_344_998,
            "f4a7e896e4c8bf3351abca8ded1f4fcf35ce71133b3aa7f1fd272f1eb83b1df9",
            Format::TarGz,
        ),
        LinuxX64 => (
            "x86_64-linux-gnu.tar.gz",
            183_602_561,
            "704a4b1e3c3c5c027105ed4846694d417ab32ea67e0d5a82350bb461662f1569",
            Format::TarGz,
        ),
    };
    let mut engine = esp32(platform);
    engine.id = "esp32-c3".into();
    engine.name = "ESP32-C3 compiler".into();
    engine.version = format!("{CORE}-1");
    // Only Linux's was measured. The others add the same to the S3's.
    engine.installed_bytes = match platform {
        WindowsX64 => 354_500_000,
        MacosArm64 => 313_100_000,
        MacosX64 => 315_600_000,
        LinuxX64 => 332_300_000,
    };
    let [compiler, arduino, libraries, _] = &mut engine.parts[..] else {
        unreachable!("the S3's engine has four parts");
    };
    compiler.url = format!(
        "{SERVER}/crosstool-NG/releases/download/esp-{TOOLCHAIN}/riscv32-esp-elf-{TOOLCHAIN}-{}",
        gcc.0
    );
    (compiler.bytes, compiler.sha256, compiler.format) = (gcc.1, gcc.2.into(), gcc.3);
    compiler.keep = Keep::Places(toolchain_c3);
    arduino.keep = Keep::Places(core_c3);
    libraries.name = "ESP32-C3 libraries".into();
    libraries.url =
        format!("{SERVER}/arduino-esp32/releases/download/{CORE}/esp32c3-libs-{CORE}.zip");
    libraries.bytes = 60_624_748;
    libraries.sha256 = "77171dcbf0b1999f5d429a040f72a6c9f34e819d890c3236e2035fdfd2fd0973".into();
    engine
}

/// The compiler for ESP32-S3 sketches.
pub fn esp32(platform: Platform) -> Engine {
    use Format::{TarGz, Zip};
    use Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let (gcc, tool) = match platform {
        WindowsX64 => (
            (
                "x86_64-w64-mingw32.zip",
                197_533_142,
                "48648c23193fd6c6789ca6ee3eac0ab525c5c27d91b09074e56a001a2c53f31e",
                Zip,
            ),
            (
                "windows-amd64.zip",
                63_962_426,
                "2b4a73c45db27426685896f64ce3e557f63a64f43cc100cb65c0cc3486af96d3",
                Zip,
            ),
        ),
        MacosArm64 => (
            (
                "aarch64-apple-darwin.tar.gz",
                134_154_382,
                "f38d35d05f19b5a46b34cd9e94ad2ac35a800a99ff2afd9d15f1f4c97198dc82",
                TarGz,
            ),
            (
                "macos-arm64.tar.gz",
                61_218_014,
                "f63f7203d88cfe4c17aea34d6cf82769458ce204e49a05816c6384c2d299e6ca",
                TarGz,
            ),
        ),
        MacosX64 => (
            (
                "x86_64-apple-darwin.tar.gz",
                140_904_854,
                "52f65a86f60a6fe078afa5bdca576fe74458c28850f494905b9ee5150624440b",
                TarGz,
            ),
            (
                "macos-amd64.tar.gz",
                64_293_599,
                "f8ec4fcaf7d79845a0e8ad60b24be9f584d8fe03f341b5ad4ec0df0ec855e670",
                TarGz,
            ),
        ),
        LinuxX64 => (
            (
                "x86_64-linux-gnu.tar.gz",
                143_652_414,
                "d7b9ee77762856423645c17a72d83d6cb143ae3c33ccc921138e9cd4cb69dd8c",
                TarGz,
            ),
            (
                "linux-amd64.tar.gz",
                83_577_947,
                "e9cc641f8e4a0b644b52836d7a6b59f3c6d3261213c5ccc41f8f3c3035d06aa4",
                TarGz,
            ),
        ),
    };
    let part = |name: &str, version: &str, path: String, bytes, sha256: &str, format, keep| Part {
        name: name.into(),
        version: version.into(),
        url: format!("{SERVER}/{path}"),
        bytes,
        sha256: sha256.into(),
        format,
        keep: Keep::Places(keep),
    };
    let core_files = format!("arduino-esp32/releases/download/{CORE}");
    let texts = [
        ("GPL-3.0.txt", include_str!("../texts/GPL-3.0.txt")),
        (
            "GCC-RUNTIME-EXCEPTION-3.1.txt",
            include_str!("../texts/GCC-RUNTIME-EXCEPTION-3.1.txt"),
        ),
        ("LGPL-2.1.txt", include_str!("../texts/LGPL-2.1.txt")),
        ("Apache-2.0.txt", include_str!("../licences/Apache-2.0.txt")),
        ("SOURCES.txt", include_str!("../texts/ESP32-SOURCES.txt")),
    ];
    let mut licence_files: Vec<_> = texts
        .iter()
        .map(|(name, _)| format!("LICENSES/{name}"))
        .collect();
    licence_files.push("LICENSES/esptool-LICENSE.txt".into());
    Engine {
        id: "esp32-s3".into(),
        name: "ESP32-S3 compiler".into(),
        // Short, as it is part of every path inside, and Windows allows 260
        // letters. Raise the last number when another pin changes.
        version: format!("{CORE}-1"),
        licence: "GPL compiler and esptool, LGPL-2.1 core, Apache-2.0 and closed libraries".into(),
        source: "https://www.espressif.com".into(),
        redirects: Vec::new(),
        installed_bytes: match platform {
            WindowsX64 => 283_800_000,
            MacosArm64 => 242_400_000,
            MacosX64 => 244_900_000,
            LinuxX64 => 261_600_000,
        },
        parts: vec![
            part(
                "Espressif GCC",
                TOOLCHAIN,
                format!(
                    "crosstool-NG/releases/download/esp-{TOOLCHAIN}/xtensa-esp-elf-{TOOLCHAIN}-{}",
                    gcc.0
                ),
                gcc.1,
                gcc.2,
                gcc.3,
                toolchain,
            ),
            part(
                "Arduino core for ESP32",
                CORE,
                format!("{core_files}/esp32-core-{CORE}.zip"),
                51_727_306,
                "291aad293e0b3e94a02de0df17f0fbd8c37e79d6c1312c8b33873155f279ba5c",
                Zip,
                core,
            ),
            part(
                "ESP32-S3 libraries",
                CORE,
                format!("{core_files}/esp32s3-libs-{CORE}.zip"),
                87_917_655,
                "d9f1073a391806f6e08f2cde761d9725d6feb50b75b5bddbd4141ff2b9a6d39b",
                Zip,
                sdk,
            ),
            part(
                "esptool",
                ESPTOOL,
                format!(
                    "esptool/releases/download/v{ESPTOOL}/esptool-v{ESPTOOL}-{}",
                    tool.0
                ),
                tool.1,
                tool.2,
                tool.3,
                esptool,
            ),
        ],
        licence_files,
        added: texts
            .map(|(name, text)| (format!("LICENSES/{name}"), text.to_owned(), false))
            .into(),
        most_bytes: 1_000_000_000,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_one_build_needs_is_kept() {
        assert!(!sdk("lib/libfreertos.a").is_empty());
        assert!(!sdk("include/esp_rom/include/esp_rom_sys.h").is_empty());
        for left in [
            "lib/libespressif__esp_matter.a",
            "lib/libespressif__rmaker_console.a",
            "include/openthread/include/openthread.h",
            "opi_opi/include/sdkconfig.h",
        ] {
            assert!(sdk(left).is_empty(), "{left}");
        }
        assert!(!sdk("lib/libespressif__rmaker_work_queue.a").is_empty());
        assert!(core("libraries/Zigbee/src/Zigbee.h").is_empty());
        assert!(toolchain("xtensa-esp-elf/lib/esp32s2/libm.a").is_empty());
        assert!(toolchain("picolibc/xtensa-esp-elf/lib/esp32s3/libm.a").is_empty());
        assert_eq!(
            toolchain("xtensa-esp-elf/lib/esp32s3/no-rtti/libg.a"),
            ["gcc/xtensa-esp-elf/lib/esp32s3/no-rtti/libc.a"]
        );
        let gcc = "lib/gcc/xtensa-esp-elf/14.4.0/esp32s3/no-rtti/libgcc.a";
        assert!(!toolchain(gcc).is_empty());
        assert_eq!(
            toolchain_c3("riscv32-esp-elf/lib/rv32imc/ilp32/no-rtti/libg.a"),
            ["gcc/riscv32-esp-elf/lib/rv32imc/ilp32/no-rtti/libc.a"]
        );
        assert!(toolchain_c3("riscv32-esp-elf/lib/rv32imac/ilp32/libm.a").is_empty());
        assert!(!core_c3("variants/esp32c3/pins_arduino.h").is_empty());
        assert_eq!(
            toolchain("bin/xtensa-esp-elf-c++.exe"),
            ["gcc/bin/xtensa-esp-elf-g++.exe"]
        );
    }
}
