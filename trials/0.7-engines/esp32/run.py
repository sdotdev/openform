#!/usr/bin/env python3
"""ESP32-S3 build engine trial: fetch, trim, compile offline, check, report.

    python run.py                 # everything
    python run.py --no-compare    # skip the untrimmed build (faster, no comparison)

Runs on Windows x64, Linux x64 and macOS. Uses only the Python standard library.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
from pathlib import Path

# Deep header paths break Windows' 260-character limit under a long checkout
# path, so work in a short folder there. Must be set before importing engine.
if os.name == "nt" and not os.environ.get("ENGINE_WORK"):
    os.environ["ENGINE_WORK"] = os.environ.get("SystemDrive", "C:") + "\\ofw"

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "common"))
import engine as E  # noqa: E402

sys.stdout.reconfigure(line_buffering=True, errors="replace")
sys.stderr.reconfigure(line_buffering=True, errors="replace")

CORE = "3.3.13"
GCC = "2610"  # crosstool-NG esp-14.4.0_20261030
ESPTOOL = "5.3.1"
CLI = "1.6.1"
CTAGS = "5.8-arduino12"
EXE = ".exe" if os.name == "nt" else ""

# Sources: package_esp32_index.json (core, libs, toolchain, esptool), Arduino's
# package_index.json (ctags) and downloads.arduino.cc checksum files (arduino-cli).
GH = "https://github.com/espressif/"
# Espressif's own mirror of its GitHub release files. Same bytes, same checksum.
MIRROR = "https://dl.espressif.com/github_assets/espressif/"
AR = "https://downloads.arduino.cc/"


def esp(path, sha):
    return ([MIRROR + path, GH + path], sha)


def gcc(suffix, sha):
    return esp("crosstool-NG/releases/download/esp-14.4.0_20261030/"
               f"xtensa-esp-elf-14.4.0_20261030-{suffix}", sha)


def esptool(suffix, sha):
    return esp(f"esptool/releases/download/v{ESPTOOL}/esptool-v{ESPTOOL}-{suffix}", sha)


COMMON = {
    "core": esp(f"arduino-esp32/releases/download/{CORE}/esp32-core-{CORE}.zip",
                "291aad293e0b3e94a02de0df17f0fbd8c37e79d6c1312c8b33873155f279ba5c"),
    "libs": esp(f"arduino-esp32/releases/download/{CORE}/esp32s3-libs-{CORE}.zip",
                "d9f1073a391806f6e08f2cde761d9725d6feb50b75b5bddbd4141ff2b9a6d39b"),
}
HOSTS = {
    ("windows", "x64"): {
        "gcc": gcc("x86_64-w64-mingw32.zip", "48648c23193fd6c6789ca6ee3eac0ab525c5c27d91b09074e56a001a2c53f31e"),
        "esptool": esptool("windows-amd64.zip", "2b4a73c45db27426685896f64ce3e557f63a64f43cc100cb65c0cc3486af96d3"),
        "cli": ([AR + f"arduino-cli/arduino-cli_{CLI}_Windows_64bit.zip"],
                "af2575009a30a0e7963985322857c8ec2439f8ed026c06f293219ee314f99d87"),
        "ctags": ([AR + "tools/ctags/ctags-5.8-arduino12-windows_amd64.tar.gz"],
                  "c0ea4b3d5ed57ef91762ee0b80dc2e77add2e6161db9a219c35386660e4c2934"),
    },
    ("linux", "x64"): {
        "gcc": gcc("x86_64-linux-gnu.tar.gz", "d7b9ee77762856423645c17a72d83d6cb143ae3c33ccc921138e9cd4cb69dd8c"),
        "esptool": esptool("linux-amd64.tar.gz", "e9cc641f8e4a0b644b52836d7a6b59f3c6d3261213c5ccc41f8f3c3035d06aa4"),
        "cli": ([AR + f"arduino-cli/arduino-cli_{CLI}_Linux_64bit.tar.gz"],
                "dfc19ec8da960ac5ab8b527a8964ce1ba9252b29bf025971c496efc3294f24c4"),
        "ctags": ([AR + "tools/ctags/ctags-5.8-arduino12-linux_amd64.tar.gz"],
                  "550f018ba5ee70664913f1b24b059d0bf87e189bf9ddaf4f937235a3a2208a6e"),
    },
    ("macos", "x64"): {
        "gcc": gcc("x86_64-apple-darwin.tar.gz", "52f65a86f60a6fe078afa5bdca576fe74458c28850f494905b9ee5150624440b"),
        "esptool": esptool("macos-amd64.tar.gz", "f8ec4fcaf7d79845a0e8ad60b24be9f584d8fe03f341b5ad4ec0df0ec855e670"),
        "cli": ([AR + f"arduino-cli/arduino-cli_{CLI}_macOS_64bit.tar.gz"],
                "b8573ef13a7bac853028d70dcb286df98ca925f5f747c03f3f3adebf012c8271"),
        "ctags": ([AR + "tools/ctags/ctags-5.8-arduino12-darwin_amd64.tar.gz"],
                  "154b95523cf165d9f1e77df9b58d7b156a4f7ab22c9aecb999cdc00e570d4fb8"),
    },
    ("macos", "arm64"): {
        "gcc": gcc("aarch64-apple-darwin.tar.gz", "f38d35d05f19b5a46b34cd9e94ad2ac35a800a99ff2afd9d15f1f4c97198dc82"),
        "esptool": esptool("macos-arm64.tar.gz", "f63f7203d88cfe4c17aea34d6cf82769458ce204e49a05816c6384c2d299e6ca"),
        "cli": ([AR + f"arduino-cli/arduino-cli_{CLI}_macOS_ARM64.tar.gz"],
                "cd697d98d9ae4453e20d3858cb10526180a6cf1d56bf410894ffaee74a8e1c72"),
        "ctags": ([AR + "tools/ctags/ctags-5.8-arduino12-darwin_arm64.tar.gz"],
                  "bd6c405d7aff6e9af936563869558b701dfc140385551ad88ac21d8640248145"),
    },
}

# Parts of the ESP32-S3 SDK left out. Each entry: (Arduino libraries, SDK
# component name patterns matched against lib<name>.a and include/<name>).
EXCLUDED = {
    "Matter smart home": (["Matter"], r"espressif__esp_matter"),
    "Zigbee (the S3 has no 802.15.4 radio)": (
        ["Zigbee"], r"espressif__esp-z(igbee|boss)-lib|zboss_.*|esp_zb_.*"),
    "OpenThread (same reason)": (["OpenThread"], r"openthread"),
    "on-device AI and speech": (
        ["ESP_SR"],
        r"espressif__esp-(dl|sr|tflite-micro)|dl_lib|fbs_model|c_speech_features|"
        r"esp_audio_(front_end|processor)|esp_tts_chinese|voice_set_xiaole|"
        r"flite_g2p|fst|hufzip|multinet|nsnet3?|vadnet|wakenet"),
    "RainMaker and Insights cloud services": (
        ["RainMaker", "Insights"],
        r"espressif__(esp_rainmaker|rmaker_(?!work_queue).*|esp_insights)"),
}

# (name, FQBN board options, sketch). USBMode=default is USB-OTG, needed for HID.
SKETCHES = [
    ("blink", ""),
    ("usb_keyboard", "USBMode=default"),
    ("network", "PartitionScheme=huge_app"),
    ("camera", "PSRAM=opi"),
    ("libraries", "USBMode=default,PartitionScheme=huge_app"),
]


# Boards that keep their partition table somewhere other than tools/partitions.
BOARDS = [
    ("heltec_capsule_sensor_V3", ""),
    ("sensebox_eye", ""),
    ("um_feathers3", "PartitionScheme=tinyuf2"),
]


def log(message):
    print(f"\n=== [{time.strftime('%H:%M:%S')}] {message}", flush=True)


def mb(n):
    return f"{n / 1e6:.1f} MB"


def fetch_any(urls, sha):
    """Try each URL (all must serve the same pinned bytes)."""
    for url in urls:
        try:
            log(f"download {url}")
            path = E.fetch(url, sha)
            print(f"  {mb(path.stat().st_size)}, SHA-256 ok")
            return url, path
        except OSError as error:
            print(f"  failed: {error}", file=sys.stderr)
    raise SystemExit(f"could not download any of {urls}")


def retry(action, attempts=5):
    """Windows virus scanners briefly hold new files open."""
    for attempt in range(1, attempts + 1):
        try:
            return action()
        except OSError:
            if attempt == attempts:
                raise
            time.sleep(attempt * 2)


def only_child(path):
    """Most archives wrap everything in one folder."""
    items = list(path.iterdir())
    return items[0] if len(items) == 1 and items[0].is_dir() else path


def unpack(archive, dest):
    log(f"unpack {archive.name}")
    temp = dest.parent / (dest.name + ".tmp")
    shutil.rmtree(temp, ignore_errors=True)
    E.extract(archive, temp)
    source = only_child(temp)
    dest.parent.mkdir(parents=True, exist_ok=True)
    retry(lambda: source.rename(dest))
    shutil.rmtree(temp, ignore_errors=True)


class Layout:
    """arduino-cli's standard data directory, so it needs no custom paths."""

    def __init__(self, root):
        self.root = root
        self.data = root / "data"
        packages = self.data / "packages"
        self.core = packages / "esp32" / "hardware" / "esp32" / CORE
        tools = packages / "esp32" / "tools"
        self.gcc = tools / "esp-x32" / GCC
        self.libs = tools / "esp32s3-libs" / CORE
        self.esptool = tools / "esptool_py" / ESPTOOL
        self.ctags = packages / "builtin" / "tools" / "ctags"
        self.cli = root / "cli"
        self.licences = root / "licenses"


def build_full(pins, layout):
    shutil.rmtree(layout.root, ignore_errors=True)
    downloads, archives = {}, {}
    for key, pin in pins.items():
        urls, sha = pin
        url, path = fetch_any(urls, sha)
        archives[key] = path
        downloads[key] = {"url": url, "sha256": sha, "bytes": path.stat().st_size}
    unpack(archives["core"], layout.core)
    unpack(archives["libs"], layout.libs)
    unpack(archives["gcc"], layout.gcc)
    unpack(archives["esptool"], layout.esptool)
    unpack(archives["cli"], layout.cli)
    unpack(archives["ctags"], layout.ctags / CTAGS)
    write_stub_indexes(layout)
    collect_licences(layout)
    return downloads


def write_stub_indexes(layout):
    """Empty package and library indexes.

    Without them arduino-cli downloads both on first compile (about 65 MB on
    disk) and needs a network to do it. The engine's tools are already in place.
    """
    (layout.data / "package_index.json").write_text('{"packages": []}\n')
    (layout.data / "library_index.json").write_text('{"libraries": []}\n')


def check_offline_and_unchanged(layout, before):
    """The builds must not have downloaded anything into the engine."""
    after = E.tree_bytes(layout.root)
    indexes = (layout.data / "package_index.json", layout.data / "library_index.json")
    downloaded = list(E._files(E.work_dir("esp32") / "cli-downloads"))
    if downloaded or any(i.stat().st_size > 100 for i in indexes) or after - before > 1_000_000:
        raise SystemExit(f"the engine changed while compiling: {mb(before)} -> {mb(after)}")


def collect_licences(layout):
    """Keep licence texts before the documentation folders are removed."""
    out = layout.licences
    out.mkdir(parents=True, exist_ok=True)
    share = layout.gcc / "share" / "licenses"
    for file in share.rglob("*"):
        rel = file.relative_to(share)
        # Each component's own top-level licence files (not testsuites or go).
        if file.is_file() and file.name.startswith(("COPYING", "LICENSE")) and len(rel.parts) <= 3:
            target = out / "toolchain" / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(file, target)
    for source, name in ((layout.esptool / "LICENSE", "esptool-LICENSE.txt"),
                         (layout.cli / "LICENSE.txt", "arduino-cli-LICENSE.txt")):
        if source.exists():
            shutil.copyfile(source, out / name)
    (out / "SOURCES.txt").write_text(
        "Programs and libraries in this engine, their licences and source code.\n\n"
        f"GCC 14.4 and binutils (GPL-3.0, runtime library exception), newlib (BSD-style):\n"
        "  https://github.com/espressif/crosstool-NG/releases/tag/esp-14.4.0_20261030\n"
        "  https://github.com/espressif/gcc  https://github.com/espressif/binutils-gdb\n"
        "  https://github.com/espressif/newlib-esp32\n"
        f"Arduino core for ESP32 {CORE} (LGPL-2.1, parts Apache-2.0):\n"
        f"  https://github.com/espressif/arduino-esp32/tree/{CORE}\n"
        "ESP-IDF libraries built for ESP32-S3 (Apache-2.0 and others; see versions.txt):\n"
        "  https://github.com/espressif/esp-idf  https://github.com/espressif/esp32-arduino-lib-builder\n"
        f"esptool {ESPTOOL} (GPL-2.0-or-later): https://github.com/espressif/esptool/tree/v{ESPTOOL}\n"
        f"arduino-cli {CLI} (GPL-3.0): https://github.com/arduino/arduino-cli/tree/v{CLI}\n"
        "ctags 5.8 (GPL-2.0): https://github.com/arduino/ctags\n",
        encoding="utf-8")


def install_posix_shims(layout):
    """Linux and macOS only.

    The core's build hooks call `bash`, `cp` and `cmp` through PATH and make the
    partition table with `python3`. Python is not part of the OS everywhere, so
    the tables are generated now and a shell script picks the right one.
    """
    if os.name == "nt":
        return
    partitions = layout.core / "tools" / "partitions"
    made = 0
    # Shared tables, plus the ones some boards keep in their variant folder.
    for csv in sorted([*partitions.glob("*.csv"), *(layout.core / "variants").glob("*/*.csv")]):
        result = subprocess.run(
            [sys.executable, "-I", str(layout.core / "tools" / "gen_esp32part.py"), "-q",
             str(csv), str(csv.with_suffix(".bin.pre"))], capture_output=True, text=True)
        made += result.returncode == 0
    print(f"  pre-generated {made} partition tables")
    (layout.core / "tools" / "partitions_posix.sh").write_text(
        '# usage: table-dir build-dir project\n'
        '# The core has already put the chosen table in build-dir/partitions.csv. Use the\n'
        '# pre-generated binary of the bundled table with the same text.\n'
        'for table in "$1"/*.csv "$1"/../../variants/*/*.csv; do\n'
        '  pre="${table%.csv}.bin.pre"\n'
        '  if [ -f "$pre" ] && cmp -s "$2/partitions.csv" "$table"; then\n'
        '    exec cp "$pre" "$2/$3.partitions.bin"\n'
        '  fi\n'
        'done\n'
        'echo "openform: custom partitions.csv is not supported on this system yet" >&2\n'
        'exit 1\n')
    (layout.core / "platform.local.txt").write_text(
        'recipe.objcopy.partitions.bin.pattern=/usr/bin/env bash '
        '"{runtime.platform.path}/tools/partitions_posix.sh" '
        '"{runtime.platform.path}/tools/partitions" "{build.path}" '
        '"{build.project_name}"\n')


def shim_dirs():
    """PATH for the build: empty on Windows, three OS utilities elsewhere."""
    if os.name == "nt":
        return []
    folder = E.work_dir("esp32") / "osbin"
    folder.mkdir(exist_ok=True)
    for name in ("bash", "cp", "cmp"):
        link = folder / name
        if not link.exists():
            real = next(p for p in (Path("/bin") / name, Path("/usr/bin") / name) if p.exists())
            link.symlink_to(real)
    return [folder]


def compile_env(layout):
    scratch = E.work_dir("esp32")
    env = {
        "ARDUINO_DIRECTORIES_DATA": str(layout.data),
        "ARDUINO_DIRECTORIES_DOWNLOADS": str(scratch / "cli-downloads"),
        "ARDUINO_DIRECTORIES_USER": str(scratch / "cli-user"),
        "ARDUINO_BUILD_CACHE_PATH": str(scratch / "cli-cache"),
        "ARDUINO_UPDATER_ENABLE_NOTIFICATION": "false",
        # Fixed __DATE__/__TIME__ so two builds can be compared.
        "SOURCE_DATE_EPOCH": "1700000000",
    }
    # A dead proxy: arduino-cli must not be able to download anything. It reads
    # its own setting; the others cover child processes.
    for key in ("ARDUINO_NETWORK_PROXY", "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        env[key] = "http://127.0.0.1:9"
    return env


def compile_sketch(layout, name, options, label, check=True, board="esp32s3"):
    scratch = E.work_dir("esp32")
    build = scratch / "build" / name
    out = scratch / "firmware" / label / name
    shutil.rmtree(build, ignore_errors=True)
    shutil.rmtree(scratch / "cli-cache", ignore_errors=True)
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    fqbn = f"esp32:esp32:{board}" + (f":{options}" if options else "")
    log(f"compile {name} ({label}) {fqbn}")
    started = time.time()
    result = E.run_clean(
        [layout.cli / f"arduino-cli{EXE}", "compile", "--fqbn", fqbn, "--jobs", "0",
         "--build-path", build, "--warnings", "none", HERE / "sketches" / name],
        path_dirs=shim_dirs(), extra_env=compile_env(layout), timeout=2400, check=False)
    seconds = round(time.time() - started, 1)
    if result.returncode:
        if check:
            # Re-run verbosely so one CI log is enough to see what went wrong.
            E.run_clean(
                [layout.cli / f"arduino-cli{EXE}", "compile", "-v", "--fqbn", fqbn,
                 "--build-path", build, HERE / "sketches" / name],
                path_dirs=shim_dirs(), extra_env=compile_env(layout), timeout=2400, check=False)
            raise SystemExit(f"compile of {name} ({label}) failed")
        return {"ok": False, "seconds": seconds, "output": result.stdout + result.stderr}
    for suffix in (".ino.bin", ".ino.bootloader.bin", ".ino.partitions.bin", ".ino.merged.bin"):
        source = build / (name + suffix)
        if source.exists():
            shutil.copyfile(source, out / source.name)
    print(f"  compiled in {seconds} s")
    return {"ok": True, "seconds": seconds, "dir": out}


def check_image(layout, path):
    """Magic byte 0xE9, chip id 9 (ESP32-S3), and esptool agrees."""
    data = path.read_bytes()
    magic, chip = data[0], struct.unpack_from("<H", data, 12)[0]
    if magic != 0xE9 or chip != 9:
        raise SystemExit(f"{path.name}: magic {magic:#x} chip id {chip}, not an ESP32-S3 image")
    info = E.run_clean([layout.esptool / f"esptool{EXE}", "image-info", path]).stdout
    if "ESP32-S3" not in info or "(invalid" in info:
        raise SystemExit(f"esptool rejects {path.name}")
    return {"bytes": len(data), "sha256": E.sha256(path), "magic": hex(magic), "chip_id": chip}


def normalised(data):
    """An app image without the fields that change when only debug info does.

    0xB0..0xD0 holds the SHA-256 of the ELF file (which includes debug info);
    the last 33 bytes are the image checksum and the image's own SHA-256.
    """
    buf = bytearray(data)
    buf[0xB0:0xD0] = bytes(32)
    buf[-33:] = bytes(33)
    return bytes(buf)


def compare(full, trimmed, name):
    result = {}
    for suffix, label in ((".ino.bin", "app"), (".ino.bootloader.bin", "bootloader"),
                          (".ino.partitions.bin", "partitions")):
        a, b = (full / (name + suffix)).read_bytes(), (trimmed / (name + suffix)).read_bytes()
        entry = {"identical": a == b, "full_bytes": len(a), "trimmed_bytes": len(b)}
        if label == "app" and a != b:
            x, y = normalised(a), normalised(b)
            entry["identical_except_elf_hash_and_checksums"] = x == y
            if len(x) == len(y):
                entry["other_differing_bytes"] = sum(i != j for i, j in zip(x, y))
        result[label] = entry
    return result


def remove(paths):
    for path in paths:
        if path.is_dir() and not path.is_symlink():
            shutil.rmtree(path)
        elif path.exists() or path.is_symlink():
            path.unlink()


def cut(layout, cuts, label, paths):
    before = E.tree_bytes(layout.root)
    remove(list(paths))
    saved = before - E.tree_bytes(layout.root)
    cuts.append({"cut": label, "bytes_saved": saved})
    print(f"  -{mb(saved):>10}  {label}")


def s3_variants(core):
    """Variant folders used by any board whose chip is the ESP32-S3."""
    boards = {}
    for line in (core / "boards.txt").read_text(encoding="utf-8").splitlines():
        match = re.match(r"([\w-]+)\.(?:menu\..*?\.)?build\.(mcu|variant)=(\S+)", line)
        if match:
            boards.setdefault(match[1], {}).setdefault(match[2], set()).add(match[3])
    keep = set()
    for info in boards.values():
        if "esp32s3" in info.get("mcu", ()):
            keep |= info.get("variant", set())
    if "esp32s3" not in keep:
        raise SystemExit("boards.txt parse failed: no esp32s3 variant found")
    return keep


def trim(layout):
    log("trim")
    cuts = []
    gcc_dir, core, libs = layout.gcc, layout.core, layout.libs
    target = gcc_dir / "xtensa-esp-elf"
    gcclib = next((gcc_dir / "lib" / "gcc" / "xtensa-esp-elf").iterdir())
    libexec = next((gcc_dir / "libexec" / "gcc" / "xtensa-esp-elf").iterdir())
    for needed in (target / "lib" / "esp32s3", gcclib / "esp32s3", libs / "lib"):
        if not needed.is_dir():
            raise SystemExit(f"unexpected layout, missing {needed}")

    cut(layout, cuts, "picolibc (the Arduino core uses newlib)", [gcc_dir / "picolibc"])
    cxx = next((target / "include" / "c++").iterdir()) / "xtensa-esp-elf"
    cut(layout, cuts, "libraries for ESP32 and ESP32-S2",
        [d / chip for d in (gcclib, target / "lib", cxx) for chip in ("esp32", "esp32s2")]
        + [gcc_dir / "lib" / f"xtensa_{c}.so" for c in ("esp32", "esp32s2", "esp8266")])
    cut(layout, cuts, "default-CPU libraries (never used for the S3)",
        list((target / "lib").glob("*.a")) + list(gcclib.glob("*.a")))
    # Compiler front end names kept, in wrapper and generic form.
    tools = {"gcc", "g++", "c++", "cc", "cpp", "gcc-ar", "gcc-nm", "gcc-ranlib", "ar", "as",
             "ld", "ld.bfd", "nm", "ranlib", "size", "strip", "objcopy", "addr2line", "c++filt"}
    drop = []
    for file in (gcc_dir / "bin").iterdir():
        match = re.match(r"(xtensa-esp(?:32|32s2|32s3|)-elf)-(.+?)(\.exe)?$", file.name)
        if not match:
            continue
        prefix, tool = match[1], re.sub(r"-\d+\.\d+\.\d+$", "", match[2])
        if prefix in ("xtensa-esp32-elf", "xtensa-esp32s2-elf") or tool not in tools:
            drop.append(file)
    cut(layout, cuts, "other-chip launchers, gcov, gprof, objdump and other unused tools", drop)
    cut(layout, cuts, "link-time optimiser, C++ module server, GCC plugin SDK",
        [p for p in libexec.iterdir()
         if p.name.startswith(("lto1", "lto-wrapper", "g++-mapper-server", "install-tools", "plugin"))
         and p.name != "liblto_plugin.so"]
        + [gcclib / "plugin", gcclib / "install-tools"]
        + list((gcc_dir / "bin").glob("*lto-dump*")))
    cut(layout, cuts, "toolchain documentation (licences copied first)", [gcc_dir / "share"])

    names = set()
    arduino_libs, patterns = [], []
    for libraries, pattern in EXCLUDED.values():
        arduino_libs += libraries
        patterns.append(pattern)
    excluded = re.compile("|".join(f"(?:{p})" for p in patterns))
    for label, (libraries, pattern) in EXCLUDED.items():
        regex = re.compile(pattern)
        found = [f for f in (libs / "lib").glob("lib*.a")
                 if regex.fullmatch(f.stem[3:].split(".")[0]) or regex.fullmatch(f.stem[3:])]
        names |= {f.stem[3:] for f in found}
        found += [d for d in (libs / "include").iterdir() if regex.fullmatch(d.name)]
        found += [core / "libraries" / n for n in libraries]
        if label.startswith("on-device"):
            found.append(libs / "esp_sr")
        cut(layout, cuts, label, found)
    ld_libs = libs / "flags" / "ld_libs"
    tokens = ld_libs.read_text().split()
    kept = [t for t in tokens
            if not (t.startswith("-l") and (t[2:] in names or excluded.fullmatch(t[2:])))]
    ld_libs.write_text(" ".join(kept))
    print(f"  removed {len(tokens) - len(kept)} of {len(tokens)} linker entries")

    keep = s3_variants(core)
    cut(layout, cuts, "board definitions' pin files for other chips",
        [d for d in (core / "variants").iterdir() if d.name not in keep])
    helpers = [core / "tools" / "ide-debug"]
    for stem in ("bin_signing", "gen_insights_package", "espota"):
        helpers += [core / "tools" / f"{stem}.exe", core / "tools" / f"{stem}.py"]
    if os.name != "nt":
        helpers += list((core / "tools").glob("*.exe"))
    cut(layout, cuts, "debugger files, OTA/signing/Insights helpers", helpers)
    cut(layout, cuts, "espefuse, espsecure and the RFC2217 server",
        [p for p in layout.esptool.iterdir()
         if p.stem in ("espefuse", "espsecure", "esp_rfc2217_server")])
    # arduino-cli writes this on first use.
    remove([layout.data / "inventory.yaml"])

    before = E.tree_bytes(layout.root)
    strip = layout.gcc / "bin" / f"xtensa-esp32s3-elf-strip{EXE}"
    archives = sorted(list((layout.libs).rglob("*.a")) + list(layout.gcc.rglob("*.a")))
    log(f"strip debug info from {len(archives)} static libraries")
    def strip_one(archive):
        result = subprocess.run([str(strip), "--strip-debug", str(archive)],
                                env=E.clean_env(), capture_output=True, text=True)
        if result.returncode:
            raise OSError(f"strip failed on {archive}: {result.stderr}")

    for archive in archives:
        retry(lambda: strip_one(archive))
    saved = before - E.tree_bytes(layout.root)
    cuts.append({"cut": "debug info in prebuilt libraries", "bytes_saved": saved})
    print(f"  -{mb(saved):>10}  debug info in prebuilt libraries")
    return cuts, sorted(names)


def longest_path(root):
    return max((str(p.relative_to(root)) for p in E._files(root)), key=len)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-compare", action="store_true")
    args = parser.parse_args()
    started = time.time()
    system, arch = E.host()
    if (system, arch) not in HOSTS:
        raise SystemExit(f"no pinned files for {system} {arch}")
    pins = {**COMMON, **HOSTS[(system, arch)]}
    scratch = E.work_dir("esp32")
    layout = Layout(scratch / "engine")
    for leftover in ("cli-downloads", "cli-cache", "build", "firmware"):
        shutil.rmtree(scratch / leftover, ignore_errors=True)
    print(f"host {system}-{arch}, python {sys.version.split()[0]}, work {scratch}, "
          f"free disk {mb(shutil.disk_usage(scratch).free)}")

    downloads = build_full(pins, layout)
    install_posix_shims(layout)
    untrimmed = E.tree_bytes(layout.root)
    log(f"untrimmed tree (S3 parts only): {mb(untrimmed)}")

    # The untrimmed build runs at the same paths as the trimmed one, so that
    # paths embedded in firmware cannot cause differences.
    full = {}
    if not args.no_compare:
        for name, options in SKETCHES:
            full[name] = compile_sketch(layout, name, options, "full")

    cuts, removed_components = trim(layout)
    trimmed = E.tree_bytes(layout.root)
    log(f"trimmed tree: {mb(trimmed)}")

    smoke = {}
    for name, options in SKETCHES:
        built = compile_sketch(layout, name, options, "trimmed")
        out = built["dir"]
        entry = {"passed": True, "seconds": built["seconds"], "board_options": options,
                 "image": check_image(layout, out / f"{name}.ino.bin"),
                 "bootloader": check_image(layout, out / f"{name}.ino.bootloader.bin")}
        merged = (out / f"{name}.ino.merged.bin").read_bytes()
        entry["merged_image_bytes"] = len(merged)
        if merged[0] != 0xE9:
            raise SystemExit("merged image does not start with a bootloader")
        if full:
            entry["compared_with_untrimmed"] = compare(full[name]["dir"], out, name)
            print(json.dumps(entry["compared_with_untrimmed"]))
        if full:
            entry["passed"] = all(
                part["identical"] or part.get("identical_except_elf_hash_and_checksums", False)
                for part in entry["compared_with_untrimmed"].values())
        smoke[name] = entry

    for board, options in BOARDS:
        built = compile_sketch(layout, "blink", options, f"board-{board}", board=board)
        smoke[f"board {board}"] = {
            "passed": True, "board_options": options,
            "image": check_image(layout, built["dir"] / "blink.ino.bin")}

    # A sketch's own partitions.csv: works on Windows, a stated limit elsewhere.
    custom = compile_sketch(layout, "custom_partitions", "", "trimmed", check=False)
    smoke["custom partitions.csv"] = {
        "supported": custom["ok"],
        "passed": custom["ok"] if os.name == "nt" else
        not custom["ok"] and "custom partitions.csv is not supported" in custom["output"]}

    check_offline_and_unchanged(layout, trimmed)
    excluded = compile_sketch(layout, "excluded", "", "trimmed", check=False)
    message = excluded.get("output", "")
    smoke["excluded_library_fails_clearly"] = {
        "passed": not excluded["ok"] and "Matter.h" in message}

    remove([layout.data / "inventory.yaml"])
    log("measure")
    components = {
        "toolchain": E.tree_bytes(layout.gcc),
        "esp32s3 libraries": E.tree_bytes(layout.libs),
        "arduino core": E.tree_bytes(layout.core),
        "esptool": E.tree_bytes(layout.esptool),
        "arduino-cli": E.tree_bytes(layout.cli),
        "ctags": E.tree_bytes(layout.ctags),
    }
    final = E.tree_bytes(layout.root)
    compressed = E.compressed_bytes(layout.root)
    deepest = longest_path(layout.root)
    passed = all(entry["passed"] for entry in smoke.values())
    E.write_report("esp32", {
        "passed": passed,
        "versions": {"arduino-esp32": CORE, "xtensa-esp-elf gcc": f"14.4.0 ({GCC})",
                     "esptool": ESPTOOL, "arduino-cli": CLI, "ctags": CTAGS},
        "downloads": downloads,
        "download_bytes": sum(d["bytes"] for d in downloads.values()),
        "untrimmed_tree_bytes": untrimmed,
        "tree_bytes": final,
        "compressed_bytes": compressed,
        "components_bytes": components,
        "cuts": cuts,
        "removed_sdk_components": removed_components,
        "longest_relative_path": {"characters": len(deepest), "path": deepest},
        "licences": {
            "arduino-esp32": {"licence": "LGPL-2.1", "source": f"https://github.com/espressif/arduino-esp32/tree/{CORE}"},
            "esp-idf libraries": {"licence": "Apache-2.0 and others", "source": "https://github.com/espressif/esp-idf"},
            "gcc, binutils": {"licence": "GPL-3.0 (runtime exception for libgcc/libstdc++)", "source": "https://github.com/espressif/crosstool-NG"},
            "esptool": {"licence": "GPL-2.0-or-later", "source": "https://github.com/espressif/esptool"},
            "arduino-cli": {"licence": "GPL-3.0", "source": "https://github.com/arduino/arduino-cli"},
            "ctags": {"licence": "GPL-2.0", "source": "https://github.com/arduino/ctags"},
        },
        "smoke": smoke,
        "total_seconds": round(time.time() - started),
    })
    if not passed:
        raise SystemExit("smoke test failed")
    log("all checks passed")


if __name__ == "__main__":
    main()
