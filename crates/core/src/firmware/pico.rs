//! What a build for a Raspberry Pi Pico does differently. The flags and the
//! order of the steps are those of arduino-pico's `platform.txt`, for the plain
//! "Raspberry Pi Pico" as that core sets it, without USB storage, a file system
//! or a radio.

use std::fs;
use std::path::{Path, PathBuf};

use openform_engines::{PICO_CORE, PICO_GCC_LIBRARIES, PICO_TOOLCHAIN_LIBRARIES};

use super::{sketch, text};

/// The largest program, beside the 4 KB that EEPROM keeps, and the memory for a
/// program's data.
pub(super) const FLASH: u32 = 2_093_056;
pub(super) const RAM: u32 = 262_144;
/// What the assembler must be told about the chip.
pub(super) const MACHINE: &str = "-mcpu=cortex-m0plus";

const CHIP: [&str; 3] = ["-march=armv6-m", MACHINE, "-mthumb"];

/// Where EEPROM's page is, at the end of the flash. There is no file system, so
/// it starts and ends there too.
const EEPROM: &str = "270528512";

const DEFINES: [&str; 17] = [
    "-DARDUINO=10819",
    "-DARDUINO_ARCH_RP2040",
    "-DARDUINO_RASPBERRY_PI_PICO",
    "-DBOARD_NAME=\"RASPBERRY_PI_PICO\"",
    "-DARDUINO_VARIANT=\"rpipico\"",
    "-DF_CPU=200000000L",
    "-DPICO_FLASH_SIZE_BYTES=2097152",
    "-DFS_START=270528512",
    "-DFS_END=270528512",
    "-DLWIP_IPV6=0",
    "-DLWIP_IPV4=1",
    "-DLWIP_IGMP=1",
    "-DLWIP_CHECKSUM_CTRL_PER_NETIF=1",
    "-DUSBD_VID=0x2e8a",
    "-DUSBD_PID=0x000a",
    "-DUSBD_MAX_POWER_MA=250",
    "-DUSB_PRODUCT=\"Pico\"",
];

fn inside(engine: &Path, name: &str) -> String {
    text(&engine.join(PICO_CORE).join(name))
}

fn defines(engine: &Path) -> Vec<String> {
    let mut args: Vec<String> = DEFINES
        .iter()
        .chain(&CHIP)
        .map(|a| (*a).to_owned())
        .collect();
    args.push("-DUSB_MANUFACTURER=\"Raspberry Pi\"".into());
    for list in ["lib/platform_def.txt", "lib/rp2040/platform_def.txt"] {
        args.push(format!("@{}", inside(engine, list)));
    }
    args
}

/// The arguments for every file, before its own: `asm`, `c` or `cpp`.
pub(super) fn flags(engine: &Path, work: &Path, language: &str) -> Vec<String> {
    let own: &[&str] = match language {
        "cpp" => &["-std=gnu++23", "-fno-rtti", "-Wno-volatile"],
        "c" => &["-std=gnu23"],
        _ => &["-g"],
    };
    let mut args = defines(engine);
    args.extend(
        [
            "-w",
            "-Os",
            "-Werror=return-type",
            "-Wno-psabi",
            "-ffunction-sections",
            "-fdata-sections",
            "-fno-exceptions",
            "-fno-diagnostics-show-caret",
            // A file is named by the folder it was found in, not by where links lead.
            "-fno-canonical-system-headers",
        ]
        .iter()
        .chain(own)
        .map(|a| (*a).to_owned()),
    );
    // The firmware holds no path of this computer, and is the same wherever
    // it is built.
    for (from, to) in [(work, "."), (engine, "/pico")] {
        args.push(format!("-ffile-prefix-map={}={to}", text(from)));
    }
    args
}

/// Where the core's and the SDK's headers are.
pub(super) fn includes(engine: &Path) -> Vec<String> {
    vec![
        "-iprefix".into(),
        // Each folder in the two lists starts with a slash. Two in a row stay in
        // the search list that gcc prints, and not in the names of the files
        // that Windows's gcc then says it included.
        text(&engine.join(PICO_CORE)),
        format!("@{}", inside(engine, "lib/rp2040/platform_inc.txt")),
        format!("@{}", inside(engine, "lib/core_inc.txt")),
        format!("-I{}", inside(engine, "include")),
        format!("-I{}", inside(engine, "cores/rp2040")),
        format!("-I{}", inside(engine, "variants/rpipico")),
    ]
}

/// The `src` folders of the libraries that the sketch asks for. SoftwareSerial
/// is part of the core itself.
pub(super) fn libraries<'a>(
    engine: &Path,
    sketch_texts: impl Iterator<Item = &'a str>,
) -> Vec<PathBuf> {
    sketch::libraries(sketch_texts)
        .into_iter()
        .filter(|name| *name != "SoftwareSerial")
        .map(|name| {
            engine
                .join(PICO_CORE)
                .join("libraries")
                .join(name)
                .join("src")
        })
        .collect()
}

/// The two files that the linker needs beside the objects: its map of the
/// memory, written to `memmap.ld`, and the arguments that compile the chip's
/// second boot stage to `boot2.o`.
pub(super) fn boot(engine: &Path, work: &Path) -> std::io::Result<Vec<String>> {
    let map = fs::read_to_string(engine.join(PICO_CORE).join("lib/rp2040/memmap_default.ld"))?;
    let map = [
        ("__FLASH_LENGTH__", FLASH.to_string()),
        ("__EEPROM_START__", EEPROM.into()),
        ("__FS_START__", EEPROM.into()),
        ("__FS_END__", EEPROM.into()),
        ("__RAM_LENGTH__", RAM.to_string()),
        ("__PSRAM_LENGTH__", "0".into()),
    ]
    .iter()
    .fold(map, |map, (name, value)| map.replace(name, value));
    fs::write(work.join("memmap.ld"), map)?;
    let mut args = defines(engine);
    args.extend(["-c", "-x", "assembler-with-cpp", "-o", "boot2.o"].map(String::from));
    for headers in ["rp2040/hardware_regs", "common/pico_binary_info"] {
        args.push(format!(
            "-I{}",
            inside(engine, &format!("pico-sdk/src/{headers}/include"))
        ));
    }
    args.push(inside(
        engine,
        "boot2/rp2040/boot2_w25q080_2_padded_checksum.S",
    ));
    Ok(args)
}

/// The linker's arguments. `objects` are openform's own, in the work folder.
pub(super) fn link(engine: &Path, work: &Path, objects: Vec<String>) -> Vec<String> {
    let mut args = defines(engine);
    args.extend(
        [
            "-Os",
            "-fno-exceptions",
            "-fno-diagnostics-show-caret",
            "-u",
            "_printf_float",
            "-u",
            "_scanf_float",
            "-Wl,--check-sections",
            "-Wl,--gc-sections",
            "-Wl,--unresolved-symbols=report-all",
            "-Wl,--no-warn-rwx-segments",
            "-Wl,--script=memmap.ld",
        ]
        .map(String::from),
    );
    for list in [
        "lib/rp2040/platform_wrap.txt",
        "lib/core_wrap.txt",
        "lib/platform_undefined.txt",
    ] {
        args.push(format!("@{}", inside(engine, list)));
    }
    // As for the ESP32-S3, the compiler's own folders are named.
    for folder in [PICO_TOOLCHAIN_LIBRARIES, PICO_GCC_LIBRARIES] {
        args.push(format!("-L{}", text(&engine.join(folder))));
    }
    args.push(format!("-ffile-prefix-map={}=.", text(work)));
    args.push("-Wl,--start-group".into());
    args.extend(objects);
    args.extend(["core.a", "boot2.o"].map(String::from));
    for library in ["lib/rp2040/ota.o", "lib/rp2040/libpico.a"] {
        args.push(inside(engine, library));
    }
    args.extend(
        [
            "-lm",
            "-lc",
            "-lstdc++",
            "-lc",
            "-Wl,--end-group",
            "-o",
            "firmware.elf",
        ]
        .map(String::from),
    );
    args
}

/// Program space and memory, from `arm-none-eabi-size -A`.
pub(super) fn sizes(said: &str) -> (u32, u32) {
    const PROGRAM: [&str; 8] = [
        ".boot2",
        ".ota",
        ".partition",
        ".text",
        ".rodata",
        ".ARM.extab",
        ".ARM.exidx",
        ".data",
    ];
    const DATA: [&str; 4] = [".ram_vector_table", ".data", ".uninitialized_data", ".bss"];
    let sum = |names: &[&str]| {
        said.lines()
            .filter_map(|line| {
                let mut words = line.split_whitespace();
                let name = words.next()?;
                names
                    .contains(&name)
                    .then(|| words.next()?.parse::<u32>().ok())?
            })
            .fold(0, u32::saturating_add)
    };
    (sum(&PROGRAM), sum(&DATA))
}

#[cfg(test)]
mod tests {
    #[test]
    fn program_and_memory_are_counted_from_their_sections() {
        let said = ".boot2 256 268435456\n.text 1000 268447744\n.data 8 536871104\n.bss 4 536875712\n.heap 9 1\n";
        assert_eq!(super::sizes(said), (1264, 12));
    }
}
