"""Arduino Uno compiler trial: trim the toolchain and prove the firmware is unchanged.

    python trials/0.7-engines/uno/run.py

Order matters:
  1. build every sketch with the FULL toolchain,
  2. build every sketch with arduino-cli (checks that our own recipe matches Arduino's),
  3. copy the files the app would ship into engine/, delete the full toolchain,
  4. build every sketch with only engine/ and a cleared environment,
  5. compare the .hex files byte for byte.
"""
import os
import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "common"))
import engine  # noqa: E402

TOOLS = "https://downloads.arduino.cc/tools/avr-gcc-7.3.0-atmel3.6.1-arduino7-"
# SHA-256 values from https://downloads.arduino.cc/packages/package_index.json
TOOLCHAINS = {
    ("linux", "x64"): ("x86_64-pc-linux-gnu.tar.bz2",
                       "bd8c37f6952a2130ac9ee32c53f6a660feb79bee8353c8e289eb60fdcefed91e"),
    ("windows", "x64"): ("i686-w64-mingw32.zip",
                         "a54f64755fff4cb792a1495e5defdd789902a2a3503982e81b898299cf39800e"),
    ("macos", "x64"): ("x86_64-apple-darwin14.tar.bz2",
                       "f6ed2346953fcf88df223469088633eb86de997fa27ece117fd1ef170d69c1f8"),
}
# Arduino publishes no Apple silicon build, so arm64 Macs run the x64 one under Rosetta 2.
TOOLCHAINS[("macos", "arm64")] = TOOLCHAINS[("macos", "x64")]

CORE = ("https://downloads.arduino.cc/cores/staging/avr-1.8.8.tar.bz2",
        "a234c2a43dcd01ce54be665806f183b8e6ec4e966d2e3e0c3358b63023d6390c")
SERVO = ("https://downloads.arduino.cc/libraries/github.com/arduino-libraries/Servo-1.3.0.zip",
         "d25b0d77f10a810d24876c570410f32cc3129f9cc3d0370c861a278b969b4b38")

CLI_VERSION = "1.5.1"
CLI = f"https://downloads.arduino.cc/arduino-cli/arduino-cli_{CLI_VERSION}_"
# SHA-256 values from https://downloads.arduino.cc/arduino-cli/1.5.1-checksums.txt
CLIS = {
    ("linux", "x64"): ("Linux_64bit.tar.gz",
                       "28a8e119c498a25607821c36cb2dc49e8463941b261a0d99091baa7bc692dd2b"),
    ("windows", "x64"): ("Windows_64bit.zip",
                         "fabe42e0eb04d00e776a66178299ff95a46c623dbc260f997e58fd514853dd40"),
    ("macos", "x64"): ("macOS_64bit.tar.gz",
                       "c982e940027996bea9901050e95fae99c59c1dcfee54beedecaf28141e7bf2e7"),
    ("macos", "arm64"): ("macOS_ARM64.tar.gz",
                         "cb952e8c1621c95ef5f1d17831c945e3d0ec5973f89c557a7ec8feb9c4f7d4c9"),
}

MCU = "atmega328p"
EXE = ".exe" if engine.host()[0] == "windows" else ""
DEFINES = ["-DF_CPU=16000000L", "-DARDUINO=10607", "-DARDUINO_AVR_UNO", "-DARDUINO_ARCH_AVR"]
COMMON = ["-c", "-g", "-Os", "-w", "-ffunction-sections", "-fdata-sections", "-flto"]
FLAGS = {
    ".c": ["-std=gnu11", "-fno-fat-lto-objects"],
    ".cpp": ["-std=gnu++11", "-fpermissive", "-fno-exceptions", "-fno-threadsafe-statics",
             "-Wno-error=narrowing"],
    ".S": ["-x", "assembler-with-cpp"],
}

# Programs the build actually calls, plus the helpers gcc starts itself.
KEEP_BIN = ["avr-gcc", "avr-g++", "avr-gcc-ar", "avr-ar", "avr-objcopy", "avr-size"]
KEEP_TARGET_BIN = ["as", "ld", "ar", "nm", "ranlib"]
KEEP_LIBEXEC = ["cc1", "cc1plus", "collect2", "lto-wrapper", "lto1"]


def toolchain_keep(root):
    """Relative paths, inside the avr/ folder, of everything the Uno build needs."""
    gcc = "lib/gcc/avr/7.3.0"
    libexec = "libexec/gcc/avr/7.3.0"
    keep = [f"bin/{n}{EXE}" for n in KEEP_BIN]
    keep += [f"avr/bin/{n}{EXE}" for n in KEEP_TARGET_BIN]
    keep += [f"{libexec}/{n}{EXE}" for n in KEEP_LIBEXEC]
    for folder in ("bin", "avr/bin", libexec):
        for file in (root / folder).iterdir():
            if file.name.endswith(".dll") or file.name.startswith("liblto_plugin"):
                keep.append(f"{folder}/{file.name}")
    keep += [f"{gcc}/include", f"{gcc}/include-fixed", f"{gcc}/avr5/libgcc.a",
             f"{gcc}/device-specs/specs-{MCU}", f"{gcc}/device-specs/specs-avr5",
             "avr/lib/ldscripts",
             f"avr/lib/avr5/crt{MCU}.o", f"avr/lib/avr5/lib{MCU}.a"]
    keep += [f"avr/lib/avr5/{n}.a" for n in
             ("libc", "libm", "libprintf_flt", "libprintf_min", "libscanf_flt", "libscanf_min")]
    # All C library headers, but only this chip's register header (the others are ~28 MB).
    device_header = re.compile(r"io(?!m328p\.h$)(m|tn|x|a|90|at|usb|can|pwm|md|rf)\w*\.h$")
    for file in sorted((root / "avr/include").rglob("*")):
        if file.is_file() and not (file.parent.name == "avr" and device_header.match(file.name)):
            keep.append(file.relative_to(root).as_posix())
    return keep


def native_overlay(official, prefix):
    """Official AVR libraries and headers with compiler programs built by build_gcc.py."""
    for folder in ("bin", "avr/bin", "libexec/gcc/avr/7.3.0"):
        for file in (prefix / folder).iterdir():
            if file.is_file():
                target = official / folder / file.name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.unlink(missing_ok=True)
                shutil.copy2(file, target)


def copy_keep(source, dest, keep):
    for item in keep:
        src, dst = source / item, dest / item
        if not src.exists():
            raise SystemExit(f"expected file is missing from the toolchain: {item}")
        dst.parent.mkdir(parents=True, exist_ok=True)
        if src.is_dir():
            shutil.copytree(src, dst, symlinks=True, dirs_exist_ok=True)
        else:
            shutil.copy2(src, dst, follow_symlinks=False)


def libraries_for(sketch_text, roots):
    """Map each #include to a library source folder, as Arduino does."""
    found = []
    for header in re.findall(r'#include\s*<([^>/]+)\.h>', sketch_text):
        folder = roots.get(header)
        if folder and folder not in found:
            found.append(folder)
    return found


def build(toolchain, hardware, libraries, sketch, out):
    """Compile one sketch with the same steps as the AVR core's platform.txt."""
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    tool = lambda name: toolchain / "bin" / f"avr-{name}{EXE}"
    core = hardware / "cores/arduino"
    variant = hardware / "variants/standard"
    text = sketch.read_text()
    libs = libraries_for(text, libraries)
    includes = [f"-I{core}", f"-I{variant}"] + [f"-I{lib}" for lib in libs]

    def compile_one(source, obj):
        suffix = source.suffix
        program = tool("g++") if suffix == ".cpp" else tool("gcc")
        obj.parent.mkdir(parents=True, exist_ok=True)
        engine.run_clean([program, *COMMON, *FLAGS[suffix], f"-mmcu={MCU}", *DEFINES,
                          *includes, source, "-o", obj])
        return obj

    def compile_tree(folder, prefix):
        return [compile_one(f, out / prefix / (f.relative_to(folder).as_posix() + ".o"))
                for f in sorted(folder.rglob("*"), key=lambda p: p.relative_to(folder).as_posix())
                if f.suffix in FLAGS]

    main = out / f"{sketch.stem}.ino.cpp"
    main.write_text(text)
    objects = [compile_one(main, out / "sketch" / (main.name + ".o"))]
    for index, lib in enumerate(libs):
        objects += compile_tree(lib, f"lib{index}")
    archive = out / "core.a"
    for obj in compile_tree(core, "core"):
        engine.run_clean([tool("gcc-ar"), "rcs", archive, obj])
    elf = out / "firmware.elf"
    engine.run_clean([tool("gcc"), "-w", "-Os", "-g", "-flto", "-fuse-linker-plugin",
                      "-Wl,--gc-sections", f"-mmcu={MCU}", "-o", elf, *objects, archive,
                      f"-L{out}", "-lm"])
    hex_file = out / "firmware.hex"
    engine.run_clean([tool("objcopy"), "-O", "ihex", "-R", ".eeprom", elf, hex_file])
    size = engine.run_clean([tool("size"), "-A", elf]).stdout
    sections = dict((m[0], int(m[1])) for m in re.findall(r"^(\.\w+)\s+(\d+)", size, re.M))
    return {
        "hex": hex_file.read_bytes(),
        "flash_bytes": sections.get(".text", 0) + sections.get(".data", 0),
        "ram_bytes": sections.get(".data", 0) + sections.get(".bss", 0),
        "libraries": [lib.parent.name if lib.name == "src" else lib.name for lib in libs],
    }


def cli_build(cli, work, toolchain, hardware, servo, sketch):
    """Reference build by arduino-cli, using the same compiler and core."""
    data = work / "cli"
    platform_dir = data / "user/hardware/openform/avr"
    if not platform_dir.exists():
        shutil.copytree(hardware, platform_dir)
    out = work / "build-cli" / sketch.stem
    shutil.rmtree(out, ignore_errors=True)
    env = {
        "ARDUINO_DIRECTORIES_DATA": str(data / "data"),
        "ARDUINO_DIRECTORIES_USER": str(data / "user"),
        "ARDUINO_DIRECTORIES_DOWNLOADS": str(data / "downloads"),
    }
    engine.run_clean([cli, "compile", "--fqbn", "openform:avr:uno",
                      "--build-property", f"runtime.tools.avr-gcc.path={toolchain}",
                      "--library", servo, "--build-path", out, sketch.parent], extra_env=env)
    return (out / f"{sketch.name}.hex").read_bytes()


def main():
    host = engine.host()
    work = engine.work_dir("uno")
    for stale in ("full", "engine", "cli-bin", "cli", "build-full", "build-trim", "hex"):
        shutil.rmtree(work / stale, ignore_errors=True)

    suffix, sha = TOOLCHAINS[host]
    toolchain_archive = engine.fetch(TOOLS + suffix, sha)
    core_archive = engine.fetch(*CORE)
    servo_archive = engine.fetch(*SERVO)
    cli_suffix, cli_sha = CLIS[host]
    cli_archive = engine.fetch(CLI + cli_suffix, cli_sha)

    full = engine.extract(toolchain_archive, work / "full") / "avr"
    engine.extract(core_archive, work / "full/core")
    engine.extract(servo_archive, work / "full/servo")
    core_src = next((work / "full/core").iterdir())
    servo_src = next((work / "full/servo").iterdir())

    # The files the app would ship besides the compiler.
    shipped = work / "engine"
    hardware = shipped / "hardware"
    for item in ("cores/arduino", "variants/standard", "libraries/Wire", "libraries/SPI",
                 "libraries/EEPROM", "libraries/SoftwareSerial", "boards.txt", "platform.txt"):
        copy_keep(core_src, hardware, [item])
    servo = shipped / "libraries/Servo"
    shutil.copytree(servo_src / "src", servo / "src")
    shutil.copy2(servo_src / "library.properties", servo / "library.properties")

    libraries = {name: hardware / "libraries" / name / "src"
                 for name in ("Wire", "SPI", "EEPROM", "SoftwareSerial")}
    libraries["Servo"] = servo / "src"

    sketches = sorted((HERE / "sketches").glob("*/*.ino"))
    reference = {s.stem: build(full, hardware, libraries, s, work / "build-full" / s.stem)
                 for s in sketches}

    engine.extract(cli_archive, work / "cli-bin")
    cli = work / "cli-bin" / f"arduino-cli{EXE}"
    cli_hex = {s.stem: cli_build(cli, work, full, hardware, servo, s) for s in sketches}

    full_bytes = engine.tree_bytes(full)
    native = os.environ.get("NATIVE_TOOLCHAIN")
    if native:  # reference builds are done; swap in the natively built programs
        native_overlay(full, Path(native))
    trimmed_toolchain = shipped / "avr"
    copy_keep(full, trimmed_toolchain, toolchain_keep(full))
    shutil.rmtree(work / "full")
    shutil.rmtree(work / "cli")

    results, ok = {}, True
    for sketch in sketches:
        name = sketch.stem
        trimmed = build(trimmed_toolchain, hardware, libraries, sketch, work / "build-trim" / name)
        same = trimmed["hex"] == reference[name]["hex"]
        ok = ok and same
        out_hex = work / "build-trim" / name / "firmware.hex"
        for kind, data in (("reference", reference[name]["hex"]), ("trimmed", trimmed["hex"])):
            (work / "hex" / kind).mkdir(parents=True, exist_ok=True)
            (work / "hex" / kind / f"{name}.hex").write_bytes(data)
        results[name] = {
            "compiled_with_trimmed": True,
            "identical_to_full_toolchain": same,
            "identical_to_arduino_cli": trimmed["hex"] == cli_hex[name],
            "hex_sha256": engine.sha256(out_hex),
            "flash_bytes": trimmed["flash_bytes"],
            "ram_bytes": trimmed["ram_bytes"],
            "libraries": trimmed["libraries"],
        }

    engine.write_report("uno-native" if native else "uno", {
        "versions": {"avr-gcc": "7.3.0-atmel3.6.1-arduino7", "arduino-avr-core": "1.8.8",
                     "Servo": "1.3.0", "arduino-cli (reference only)": CLI_VERSION},
        "downloads": {p.name: {"bytes": p.stat().st_size, "sha256": engine.sha256(p)}
                      for p in (toolchain_archive, core_archive, servo_archive)},
        "full_toolchain_bytes": full_bytes,
        "trimmed_toolchain_bytes": engine.tree_bytes(trimmed_toolchain),
        "shipped_bytes": engine.tree_bytes(shipped),
        "shipped_compressed_bytes": engine.compressed_bytes(shipped),
        "arduino_cli_bytes_not_shipped": cli.stat().st_size,
        "rosetta": host == ("macos", "arm64") and not native,
        "compiler_programs": "built from GNU sources" if native else "Arduino official",
        "smoke": {"passed": ok, "sketches": results},
    })
    # Natively built compilers may order instructions differently; behave.mjs judges those.
    if not ok and not native:
        raise SystemExit("firmware from the trimmed toolchain differs from the full one")


if __name__ == "__main__":
    main()
