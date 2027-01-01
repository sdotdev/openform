//! What a build for an ESP32-S3 or ESP32-C3 does differently. The flags and the
//! order of the steps are those of the core's `platform.txt` and of the `flags`
//! files that come with the chip's libraries, for the "ESP32S3 Dev Module" and
//! "ESP32C3 Dev Module" as Arduino sets them, but for the S3 with "USB Mode:
//! USB-OTG", so that a sketch can be a keyboard.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use openform_engines::{
    ESP32_CORE, ESP32_GCC_LIBRARIES, ESP32_LIBRARIES, ESP32_SDK, ESP32_TOOLCHAIN_LIBRARIES,
    ESP32_VARIANT, ESP32C3_GCC_LIBRARIES, ESP32C3_TOOLCHAIN_LIBRARIES, ESP32C3_VARIANT,
    esp32_left_out,
};

use super::{files, sketch, text};

/// The largest program, and the memory for a program's data.
pub(super) const FLASH: u32 = 1_310_720;
pub(super) const RAM: u32 = 327_680;

/// Which of the two chips a build is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Chip {
    S3,
    C3,
}

impl Chip {
    /// What the assembler and the linker must be told about the chip.
    pub(super) fn machine(self) -> &'static str {
        match self {
            Self::S3 => "-mlongcalls",
            Self::C3 => "-march=rv32imc_zicsr_zifencei",
        }
    }

    /// Its name to esptool.
    fn name(self) -> &'static str {
        match self {
            Self::S3 => "esp32s3",
            Self::C3 => "esp32c3",
        }
    }

    fn variant(self) -> &'static str {
        match self {
            Self::S3 => ESP32_VARIANT,
            Self::C3 => ESP32C3_VARIANT,
        }
    }

    fn defines(self) -> &'static [&'static str] {
        match self {
            Self::S3 => &[
                "-DF_CPU=240000000L",
                "-DARDUINO_ESP32S3_DEV",
                "-DARDUINO_BOARD=\"ESP32S3_DEV\"",
                "-DARDUINO_VARIANT=\"esp32s3\"",
                "-DARDUINO_RUNNING_CORE=1",
                "-DARDUINO_EVENT_RUNNING_CORE=1",
                "-DARDUINO_USB_MODE=0",
                "-DARDUINO_USB_CDC_ON_BOOT=0",
                "-DARDUINO_USB_MSC_ON_BOOT=0",
                "-DARDUINO_USB_DFU_ON_BOOT=0",
            ],
            // Its USB is a serial port in the chip, and it has one processor.
            Self::C3 => &[
                "-DF_CPU=160000000L",
                "-DARDUINO_ESP32C3_DEV",
                "-DARDUINO_BOARD=\"ESP32C3_DEV\"",
                "-DARDUINO_VARIANT=\"esp32c3\"",
                "-DARDUINO_USB_MODE=1",
                "-DARDUINO_USB_CDC_ON_BOOT=0",
            ],
        }
    }
}

const DEFINES: [&str; 5] = [
    "-DARDUINO=10607",
    "-DARDUINO_ARCH_ESP32",
    "-DARDUINO_PARTITION_default",
    "-DESP32=ESP32",
    "-DCORE_DEBUG_LEVEL=0",
];

/// Calls that the SDK has its own code put around, from `platform.txt`.
const WRAPS: [&str; 7] = [
    "esp_panic_handler",
    "esp_bt_mem_release",
    "esp_bt_controller_mem_release",
    "_ZN4chip11DeviceLayer8Internal10ESP32Utils13InitWiFiStackEv",
    "_Z21esp_matter_mem_callocjj",
    "_Z22esp_matter_mem_reallocPvj",
    "_Z19esp_matter_mem_freePv",
];

fn sdk(engine: &Path, inside: &str) -> String {
    text(&engine.join(ESP32_SDK).join(inside))
}

/// The arguments for every file, before its own: `asm`, `c` or `cpp`.
pub(super) fn flags(chip: Chip, engine: &Path, work: &Path, language: &str) -> Vec<String> {
    let kind = match language {
        "cpp" => "cpp_flags",
        "c" => "c_flags",
        _ => "S_flags",
    };
    let mut args = vec![format!("@{}", sdk(engine, &format!("flags/{kind}")))];
    args.extend(
        [
            "-w",
            "-Os",
            "-Werror=return-type",
            "-fno-diagnostics-show-caret",
            // A file is named by the folder it was found in, not by where links lead.
            "-fno-canonical-system-headers",
        ]
        .map(String::from),
    );
    // The firmware holds no path of this computer, and is the same wherever
    // it is built.
    for (from, to) in [(work, "."), (engine, "/esp32")] {
        args.push(format!("-ffile-prefix-map={}={to}", text(from)));
    }
    args.extend(
        DEFINES
            .iter()
            .chain(chip.defines())
            .map(|d| (*d).to_owned()),
    );
    args.push(format!("@{}", sdk(engine, "flags/defines")));
    args
}

/// Where the core's and the SDK's headers are.
pub(super) fn includes(chip: Chip, engine: &Path) -> Vec<String> {
    vec![
        format!("-I{}", text(&engine.join(ESP32_CORE))),
        format!("-I{}", text(&engine.join(chip.variant()))),
        "-iprefix".into(),
        format!("{}/", sdk(engine, "include")),
        format!("@{}", sdk(engine, "flags/includes")),
        format!("-I{}", sdk(engine, "qio_qspi/include")),
    ]
}

/// The `src` folders of the core's libraries that the sketch asks for, and of
/// those that they ask for in turn.
pub(super) fn libraries<'a>(
    engine: &Path,
    sketch_texts: impl Iterator<Item = &'a str>,
) -> Vec<PathBuf> {
    let core = engine.join(ESP32_CORE);
    let mut headers = BTreeMap::new();
    for library in fs::read_dir(engine.join(ESP32_LIBRARIES))
        .into_iter()
        .flatten()
        .flatten()
    {
        let src = library.path().join("src");
        for file in fs::read_dir(&src).into_iter().flatten().flatten() {
            let name = file.file_name().to_string_lossy().into_owned();
            if name.ends_with(".h") && !core.join(&name).is_file() {
                headers.insert(name, src.clone());
            }
        }
    }
    let mut asked: Vec<String> = sketch_texts
        .flat_map(sketch::included)
        .map(str::to_owned)
        .collect();
    let mut found = Vec::new();
    while let Some(header) = asked.pop() {
        let Some(src) = headers.get(&header) else {
            continue;
        };
        if found.contains(src) {
            continue;
        }
        found.push(src.clone());
        for file in every_file(src) {
            let bytes = fs::read(file).unwrap_or_default();
            let code = String::from_utf8_lossy(&bytes);
            asked.extend(sketch::included(&code).map(str::to_owned));
        }
    }
    found.sort();
    found
}

fn every_file(folder: &Path) -> Vec<PathBuf> {
    let mut found = files(folder);
    found.extend(
        fs::read_dir(folder)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|e| e == "h")),
    );
    found
}

/// The linker's arguments. `objects` are openform's own, in the work folder.
pub(super) fn link(chip: Chip, engine: &Path, work: &Path, objects: Vec<String>) -> Vec<String> {
    let mut args: Vec<String> = ["-Wl,--Map=firmware.map", "-fno-diagnostics-show-caret"]
        .map(String::from)
        .into();
    for folder in ["lib", "ld", "qio_qspi"] {
        args.push(format!("-L{}", sdk(engine, folder)));
    }
    // The compiler's own libraries, for code without run-time type
    // information, as `ld_flags` asks. On Windows gcc did not find them itself,
    // so the folders are named, with no `..` in them.
    let folders = match chip {
        Chip::S3 => [ESP32_TOOLCHAIN_LIBRARIES, ESP32_GCC_LIBRARIES],
        Chip::C3 => [ESP32C3_TOOLCHAIN_LIBRARIES, ESP32C3_GCC_LIBRARIES],
    };
    for folder in folders {
        args.push(format!("-L{}", text(&engine.join(folder))));
    }
    args.extend(WRAPS.map(|name| format!("-Wl,--wrap={name}")));
    for list in ["ld_flags", "ld_scripts"] {
        args.push(format!("@{}", sdk(engine, &format!("flags/{list}"))));
    }
    args.push(format!("-ffile-prefix-map={}=.", text(work)));
    args.push("-Wl,--start-group".into());
    args.extend(objects);
    args.push("core.a".into());
    let listed = fs::read_to_string(engine.join(ESP32_SDK).join("flags/ld_libs"));
    args.extend(
        listed
            .unwrap_or_default()
            .split_whitespace()
            .filter(|flag| !flag.strip_prefix("-l").is_some_and(esp32_left_out))
            .map(str::to_owned),
    );
    args.extend(["-Wl,--end-group", "-Wl,-EL", "-o", "firmware.elf"].map(String::from));
    args
}

/// esptool's arguments to make the image `to` of the program `from`. The app
/// also gets the SHA-256 of its program at the place where the SDK reads it, as
/// `platform.txt` says.
pub(super) fn image(chip: Chip, from: String, to: &str, app: bool) -> Vec<String> {
    let mut args: Vec<String> = [
        "--chip",
        chip.name(),
        "elf2image",
        "--flash-mode",
        "dio",
        "--flash-freq",
        "80m",
        "--flash-size",
        "4MB",
        "-o",
        to,
    ]
    .map(String::from)
    .into();
    if app {
        args.extend(["--elf-sha256-offset", "0xb0"].map(String::from));
    }
    args.push(from);
    args
}

pub(super) fn bootloader(engine: &Path) -> String {
    sdk(engine, "bin/bootloader_qio_80m.elf")
}

/// Program space and memory, from `size -A`, as `platform.txt` counts them.
pub(super) fn sizes(said: &str) -> (u32, u32) {
    const PROGRAM: [&str; 9] = [
        ".iram0.text",
        ".iram0.vectors",
        ".dram0.data",
        ".dram1.data",
        ".flash.text",
        ".flash.rodata",
        ".flash.appdesc",
        ".flash.init_array",
        ".eh_frame",
    ];
    const DATA: [&str; 5] = [
        ".dram0.data",
        ".dram0.bss",
        ".dram1.data",
        ".dram1.bss",
        ".noinit",
    ];
    let sum = |names: &[&str]| {
        said.lines()
            .filter_map(|line| {
                let mut words = line.split_whitespace();
                let name = words.next()?;
                names.contains(&name).then(|| words.next()?.parse().ok())?
            })
            .fold(0_u32, u32::saturating_add)
    };
    (sum(&PROGRAM), sum(&DATA))
}

/// Arduino's `default.csv`, which the "ESP32S3 Dev Module" uses: each part's
/// type, subtype, place, size and name, and then the MD5 of those entries.
fn partitions() -> Vec<u8> {
    const PARTS: [(u8, u8, u32, u32, &str); 6] = [
        (1, 0x02, 0x9000, 0x5000, "nvs"),
        (1, 0x00, 0xe000, 0x2000, "otadata"),
        (0, 0x10, 0x10000, 0x14_0000, "app0"),
        (0, 0x11, 0x15_0000, 0x14_0000, "app1"),
        (1, 0x82, 0x29_0000, 0x16_0000, "spiffs"),
        (1, 0x03, 0x3f_0000, 0x1_0000, "coredump"),
    ];
    const MD5: u128 = 0x972d_ae2f_f872_a014_2d60_bad1_24c0_666b;
    let mut table = Vec::new();
    for (kind, subtype, at, size, name) in PARTS {
        table.extend([0xaa, 0x50, kind, subtype]);
        table.extend(at.to_le_bytes());
        table.extend(size.to_le_bytes());
        let mut named = [0; 16];
        named[..name.len()].copy_from_slice(name.as_bytes());
        table.extend(named);
        table.extend([0; 4]);
    }
    table.extend([0xeb, 0xeb]);
    table.extend([0xff; 14]);
    table.extend(MD5.to_be_bytes());
    table.resize(0xc00, 0xff);
    table
}

/// The whole flash in one file, without the empty end: the bootloader, the
/// partition table, the part that says which program to start, and the program.
pub(super) fn merge(bootloader: &[u8], boot_app: &[u8], app: &[u8]) -> Option<Vec<u8>> {
    let table = partitions();
    let mut flash = Vec::new();
    for (at, part) in [
        (0, bootloader),
        (0x8000, &table[..]),
        (0xe000, boot_app),
        (0x1_0000, app),
    ] {
        if flash.len() > at {
            return None;
        }
        flash.resize(at, 0xff);
        flash.extend_from_slice(part);
    }
    Some(flash)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_flash_is_laid_out_as_the_chip_reads_it() {
        let flash = merge(&[0xe9; 100], &[1; 0x2000], &[0xe9; 8]).unwrap();
        assert_eq!(flash.len(), 0x1_0008);
        assert_eq!(flash[0x8000..0x8004], [0xaa, 0x50, 1, 2]);
        assert_eq!(flash[0x80c0..0x80c2], [0xeb, 0xeb]);
        assert_eq!(
            (flash[100], flash[0xe000], flash[0x1_0000]),
            (0xff, 1, 0xe9)
        );
        assert!(merge(&[0; 0x8001], &[], &[]).is_none());
    }

    #[test]
    fn memory_is_counted_by_its_sections() {
        let said = ".dram0.data 100 0\n.dram0.bss 20 0\n.flash.text 1000 0\n.debug_info 9 0\n";
        assert_eq!(sizes(said), (1100, 120));
    }
}
