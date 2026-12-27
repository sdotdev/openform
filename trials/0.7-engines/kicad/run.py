"""Trial 0.7: the smallest KiCad engine that runs DRC, ERC and factory export.

    python run.py

Windows x64 only. Needs 7-Zip (preinstalled on GitHub's Windows runners; or set
SEVENZIP to the program). Downloads the pinned official KiCad installer,
unpacks it without installing, keeps only what `kicad-cli` needs, records
reference outputs from the unpacked full copy, deletes that copy, then tests
the trimmed engine with a cleared PATH and environment.
"""
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "common"))
import engine  # noqa: E402  (shared helper)

VERSION = "10.0.9"
INSTALLER_BYTES = 974011872
# Matches InstallerSha256 in Microsoft's winget manifest for KiCad.KiCad 10.0.9:
# https://github.com/microsoft/winget-pkgs/blob/master/manifests/k/KiCad/KiCad/10.0.9/KiCad.KiCad.installer.yaml
INSTALLER_SHA = "57fbbddd41a2a5b9d12d7c650bb159033d508396088582be2e79ac9c1286130a"
INSTALLER_URLS = [
    # KiCad's own download storage (behind downloads.kicad.org).
    f"https://kicad-downloads.s3.cern.ch/windows/stable/kicad-{VERSION}-x86_64.exe",
    # KiCad's GitHub release, the URL the winget manifest names.
    f"https://github.com/KiCad/kicad-source-mirror/releases/download/{VERSION}/kicad-{VERSION}-x86_64.exe",
]
# The installer ships no GPL text, so the engine adds the copy from KiCad's
# source at this version (byte for byte the text at gnu.org/licenses/gpl-3.0.txt).
GPL_URL = f"https://gitlab.com/kicad/code/kicad/-/raw/{VERSION}/LICENSE.GPLv3"
GPL_SHA = "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986"

# The program we run, and the three libraries it loads by name at run time (so
# they appear in no import table). ERC loads _cvpcb.dll for its footprint checks.
# Every other DLL is found from import tables.
ROOTS = ["kicad-cli.exe", "_eeschema.dll", "_pcbnew.dll", "_cvpcb.dll"]
# Data folders and files kicad-cli reads. Paths are relative to the install.
DATA = [
    "share/kicad/schemas",  # kicad-cli stops with an error without these
    "etc/fonts",            # fontconfig settings, read when text uses system fonts
    "COPYRIGHT.txt",
]

# (file name pattern, component, licence, source)
LICENCES = [
    (r"kicad|_eeschema|_pcbnew|_cvpcb|kicommon|kiapi|kigal", "KiCad", "GPL-3.0-or-later", "https://gitlab.com/kicad/code/kicad"),
    (r"wx(base|msw)", "wxWidgets", "wxWindows Library Licence 3.1", "https://github.com/wxWidgets/wxWidgets"),
    (r"python3", "CPython", "PSF-2.0", "https://github.com/python/cpython"),
    (r"boost_", "Boost", "BSL-1.0", "https://github.com/boostorg/boost"),
    (r"libcrypto|libssl", "OpenSSL", "Apache-2.0", "https://github.com/openssl/openssl"),
    (r"git2", "libgit2", "GPL-2.0 with linking exception", "https://github.com/libgit2/libgit2"),
    (r"libssh2", "libssh2", "BSD-3-Clause", "https://github.com/libssh2/libssh2"),
    (r"libcurl", "curl", "curl", "https://github.com/curl/curl"),
    (r"cairo", "cairo", "LGPL-2.1 or MPL-1.1", "https://gitlab.freedesktop.org/cairo/cairo"),
    (r"pixman", "pixman", "MIT", "https://gitlab.freedesktop.org/pixman/pixman"),
    (r"fontconfig", "fontconfig", "MIT-style (HPND)", "https://gitlab.freedesktop.org/fontconfig/fontconfig"),
    (r"freetype", "FreeType", "FTL or GPL-2.0", "https://gitlab.freedesktop.org/freetype/freetype"),
    (r"harfbuzz", "HarfBuzz", "MIT (Old MIT)", "https://github.com/harfbuzz/harfbuzz"),
    (r"libprotobuf|libprotoc", "Protocol Buffers", "BSD-3-Clause", "https://github.com/protocolbuffers/protobuf"),
    (r"nng", "NNG", "MIT", "https://github.com/nanomsg/nng"),
    (r"zstd", "Zstandard", "BSD-3-Clause or GPL-2.0", "https://github.com/facebook/zstd"),
    (r"z\.dll", "zlib", "Zlib", "https://github.com/madler/zlib"),
    (r"libpng", "libpng", "libpng-2.0", "https://github.com/pnggroup/libpng"),
    (r"tiff", "libtiff", "libtiff", "https://gitlab.com/libtiff/libtiff"),
    (r"jpeg62|turbojpeg", "libjpeg-turbo", "IJG, BSD-3-Clause, Zlib", "https://github.com/libjpeg-turbo/libjpeg-turbo"),
    (r"libwebp|libsharpyuv", "libwebp", "BSD-3-Clause", "https://chromium.googlesource.com/webm/libwebp"),
    (r"brotli", "Brotli", "MIT", "https://github.com/google/brotli"),
    (r"bz2", "bzip2", "bzip2-1.0.6", "https://sourceware.org/bzip2/"),
    (r"liblzma", "XZ Utils liblzma", "0BSD / public domain", "https://github.com/tukaani-project/xz"),
    (r"libexpat", "Expat", "MIT", "https://github.com/libexpat/libexpat"),
    (r"pcre", "PCRE / PCRE2", "BSD-3-Clause", "https://github.com/PCRE2Project/pcre2"),
    (r"iconv|intl-|charset-", "GNU libiconv / gettext runtime", "LGPL-2.1-or-later", "https://www.gnu.org/software/libiconv/"),
    (r"tk\w+\.dll", "Open CASCADE Technology", "LGPL-2.1 with exception", "https://github.com/Open-Cascade-SAS/OCCT"),
    (r"icu", "ICU", "Unicode-3.0", "https://github.com/unicode-org/icu"),
    (r"(vcruntime|msvcp|concrt|ucrtbase|api-ms-win)", "Microsoft Visual C++ / Universal CRT runtime",
     "Microsoft redistributable terms (not open source)", "https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files"),
]

WORK = engine.work_dir("kicad")
STAGE = WORK / "stage"        # the unpacked full install, deleted before the test
ENGINE = WORK / "engine"


def log(message):
    print(f"[kicad {time.strftime('%H:%M:%S')}] {message}", flush=True)


def long_path(path):
    """Windows extended-length form, so deep 3D model paths can be removed."""
    text = str(Path(path).resolve())
    return "\\\\?\\" + text if os.name == "nt" else text


def remove(path):
    def writable(function, target, _):  # Windows will not delete read-only files
        os.chmod(target, 0o700)
        function(target)

    if Path(path).exists():
        shutil.rmtree(long_path(path), onerror=writable)


def download():
    last = None
    for url in INSTALLER_URLS:
        try:
            log(f"fetching {url}")
            return url, engine.fetch(url, INSTALLER_SHA)
        except OSError as error:
            log(f"could not download: {error}")
            last = error
    raise SystemExit(f"no installer URL worked: {last}")


def seven_zip():
    candidates = [os.environ.get("SEVENZIP"), shutil.which("7z"), shutil.which("7zz"),
                  r"C:\Program Files\7-Zip\7z.exe", r"C:\Program Files (x86)\7-Zip\7z.exe"]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return candidate
    raise SystemExit("7-Zip not found. Install it or set SEVENZIP to 7z.exe.")


def unpack(installer):
    """Unpack the NSIS installer. Nothing is installed or registered."""
    remove(STAGE)
    STAGE.mkdir(parents=True)
    program = seven_zip()
    log(f"unpacking with {program} (several GB, takes a few minutes)")
    result = subprocess.run([program, "x", "-y", "-bso0", "-bsp0", f"-o{STAGE}", str(installer)],
                            capture_output=True, text=True, errors="replace", timeout=1800)
    print(result.stdout[-4000:], result.stderr[-4000:])
    if result.returncode:
        raise SystemExit(f"7-Zip failed with {result.returncode}")
    remove(STAGE / "$PLUGINSDIR")  # installer's own UI files, never installed
    if not (STAGE / "bin" / "kicad-cli.exe").is_file():
        print("top level of the unpacked installer:", sorted(p.name for p in STAGE.iterdir()))
        raise SystemExit("bin/kicad-cli.exe is not where expected")


def imports(path):
    """DLL names in a PE file's import and delay-import tables (lower case)."""
    data = Path(path).read_bytes()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe:pe + 4] != b"PE\0\0":
        raise ValueError(f"not a PE file: {path}")
    section_count, optional_size = struct.unpack_from("<H12xH", data, pe + 6)
    optional = pe + 24
    pe32_plus = struct.unpack_from("<H", data, optional)[0] == 0x20B
    directories = optional + (112 if pe32_plus else 96)
    sections = []
    for index in range(section_count):
        base = optional + optional_size + 40 * index
        virtual_size, address, raw_size, raw = struct.unpack_from("<IIII", data, base + 8)
        sections.append((address, max(virtual_size, raw_size), raw))

    def offset(rva):
        for address, size, raw in sections:
            if address <= rva < address + size:
                return raw + rva - address
        raise ValueError(f"bad address {rva:#x} in {path}")

    def name(rva):
        start = offset(rva)
        return data[start:data.index(b"\0", start)].decode("ascii").lower()

    found = []
    # (data directory number, descriptor size, offset of the name field)
    for directory, step, field in ((1, 20, 12), (13, 32, 4)):
        rva = struct.unpack_from("<I", data, directories + 8 * directory)[0]
        if not rva:
            continue
        position = offset(rva)
        while True:
            name_rva = struct.unpack_from("<I", data, position + field)[0]
            if not name_rva:
                break
            found.append(name(name_rva))
            position += step
    return found


def closure(bin_dir, roots):
    """Every DLL in `bin_dir` that `roots` need, directly or indirectly."""
    available = {p.name.lower(): p for p in bin_dir.iterdir() if p.is_file()}
    needed, todo = {}, [(r.lower(), "root") for r in roots]
    while todo:
        name, wanted_by = todo.pop()
        if name in needed:
            continue
        if name not in available:
            raise SystemExit(f"{name} (needed by {wanted_by}) is not in {bin_dir}")
        needed[name] = available[name]
        todo += [(d, name) for d in imports(available[name]) if d in available]
    return needed


def build():
    """Copy only what is needed from STAGE into ENGINE."""
    remove(ENGINE)
    (ENGINE / "bin").mkdir(parents=True)
    needed = closure(STAGE / "bin", ROOTS)
    for path in needed.values():
        shutil.copy2(path, ENGINE / "bin" / path.name)
    for relative in DATA:
        source = STAGE / relative
        target = ENGINE / relative
        if source.is_dir():
            shutil.copytree(source, target)
        elif source.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
        else:
            raise SystemExit(f"expected {relative} in the installer")
    (ENGINE / "licenses").mkdir()
    shutil.copy2(engine.fetch(GPL_URL, GPL_SHA), ENGINE / "licenses" / "GPL-3.0.txt")
    components, unknown = {}, []
    for name in sorted(needed):
        for pattern, component, licence, source in LICENCES:
            if re.match(pattern, name):
                entry = components.setdefault(component, {"licence": licence, "source": source, "files": []})
                entry["files"].append(needed[name].name)
                break
        else:
            unknown.append(needed[name].name)
    (ENGINE / "licenses" / "THIRD-PARTY.json").write_text(json.dumps(components, indent=2) + "\n")
    log(f"engine has {len(needed)} programs and libraries; {len(unknown)} without a recorded licence: {unknown}")
    return components, unknown


def check_imports():
    """Name any DLL the engine imports that neither it nor Windows provides."""
    present = {p.name.lower(): p for p in (ENGINE / "bin").iterdir()}
    system32 = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32"
    missing = {}
    for name in sorted(present):
        for wanted in imports(present[name]):
            if wanted in present or wanted.startswith(("api-ms-win-", "ext-ms-")):
                continue
            if not (system32 / wanted).is_file():
                missing.setdefault(wanted, []).append(name)
    if missing:
        log(f"DLLs not found in the engine or System32: {json.dumps(missing, indent=2)}")
    return missing


def cli(root, label, args, cwd):
    """Run kicad-cli from `root` with its own empty settings folder."""
    home = WORK / f"home-{label}"
    env = {key: str(home / key) for key in ("APPDATA", "LOCALAPPDATA", "USERPROFILE", "KICAD_CONFIG_HOME")}
    for folder in env.values():
        Path(folder).mkdir(parents=True, exist_ok=True)
    try:
        return engine.run_clean([root / "bin" / "kicad-cli.exe", *args], path_dirs=[root / "bin"],
                                cwd=cwd, extra_env=env, timeout=300, check=False)
    except subprocess.TimeoutExpired:
        log("kicad-cli hung for 300 s. It may be showing an error window, often for a missing file.")
        raise


def make_projects(folder):
    """A good copy, one with a fault for ERC and DRC, and one without libraries."""
    remove(folder)
    for name in ("good", "bad", "nolib"):
        shutil.copytree(HERE / "project", folder / name)
    # The engine ships no libraries: see what a project that lists none gets.
    for table in ("sym-lib-table", "fp-lib-table"):
        (folder / "nolib" / table).unlink()
    schematic = folder / "bad" / "led.kicad_sch"
    text = schematic.read_text()
    # ERC fault: remove the wire from the connector to the resistor.
    broken, count = re.subn(r"\(wire \(pts \(xy 54\.61 50\.8\) \(xy 64\.77 50\.8\)\).*\n", "", text)
    if count != 1:
        raise SystemExit("could not introduce the ERC fault")
    schematic.write_text(broken)
    board = folder / "bad" / "led.kicad_pcb"
    # DRC fault: a track from the ground pad straight across the supply track.
    # It starts on a pad so KiCad cannot quietly move it to the supply net.
    fault = ('(segment (start 105 107.54) (end 108 103) (width 0.4) (layer "F.Cu") (net 3) '
             '(uuid "0f0f0f0f-0000-4000-8000-000000000001"))')
    board.write_text(board.read_text().rstrip()[:-1] + fault + "\n)\n")


def run_all(root, label):
    """Run every check and export. Returns exit codes and the output folder."""
    folder = WORK / f"smoke-{label}"
    make_projects(folder)
    codes = {}

    def step(name, project, *args):
        codes[name] = cli(root, label, args, folder / project).returncode

    step("version", "good", "version")
    for project in ("good", "bad"):
        step(f"erc_{project}", project, "sch", "erc", "--severity-all", "--exit-code-violations",
             "--format", "json", "-o", "erc.json", "led.kicad_sch")
        parity = ["--schematic-parity"] if project == "good" else []
        step(f"drc_{project}", project, "pcb", "drc", "--severity-all", "--exit-code-violations",
             *parity, "--format", "json", "-o", "drc.json", "led.kicad_pcb")
    step("erc_nolib", "nolib", "sch", "erc", "--severity-all", "--exit-code-violations",
         "--format", "json", "-o", "erc.json", "led.kicad_sch")
    step("drc_nolib", "nolib", "pcb", "drc", "--severity-all", "--exit-code-violations",
         "--format", "json", "-o", "drc.json", "led.kicad_pcb")
    step("gerbers", "good", "pcb", "export", "gerbers", "-o", "fab/", "led.kicad_pcb")
    step("drill", "good", "pcb", "export", "drill", "-o", "fab/", "led.kicad_pcb")
    step("position", "good", "pcb", "export", "pos", "--format", "csv", "--units", "mm",
         "-o", "fab/position.csv", "led.kicad_pcb")
    step("bom", "good", "sch", "export", "bom", "-o", "fab/bom.csv", "led.kicad_sch")
    return codes, folder


def violations(path):
    """Violation types in a KiCad JSON report (ERC or DRC)."""
    report = json.loads(Path(path).read_text(encoding="utf-8"))
    found = [v for sheet in report.get("sheets", []) for v in sheet["violations"]]
    for key in ("violations", "unconnected_items", "schematic_parity"):
        found += report.get(key, [])
    return sorted(v["type"] for v in found)


def outputs(folder):
    """Every output file with dates removed, for comparing two runs."""
    result = {}
    paths = [*folder.glob("*/*.json"), *folder.glob("good/fab/*")]
    for path in sorted(paths):
        text = path.read_text(encoding="utf-8", errors="replace")
        text = "\n".join(line for line in text.splitlines()
                         if not re.search(r"CreationDate|\"date\"|G04 Created|; DRILL file|CreationDate", line))
        result[path.relative_to(folder).as_posix()] = text
    return result


def check(codes, folder):
    """Judge the trimmed engine's results. Returns {check name: detail}."""
    results = {}

    def expect(name, test):
        try:
            results[name] = {"passed": True, "detail": test()}
        except Exception as error:  # record every failure, not just the first
            results[name] = {"passed": False, "detail": f"{type(error).__name__}: {error}"}

    def need(condition, message):
        if not condition:
            raise AssertionError(message)

    def clean(name, report):
        need(codes[name] == 0, f"exit code {codes[name]}")
        need(violations(report) == [], f"violations: {violations(report)}")
        return "ran, no violations"

    def faulty(name, report, types):
        need(codes[name] == 5, f"exit code {codes[name]}, expected 5 (violations found)")
        found = violations(report)
        need(set(found) & types, f"expected one of {sorted(types)}, got {found}")
        return found

    def only_library_warnings(name, report):
        found = violations(report)
        library = {"lib_symbol_issues", "lib_footprint_issues", "footprint_link_issues"}
        need(codes[name] == (5 if found else 0), f"exit code {codes[name]}")
        need(set(found) <= library, f"unexpected: {found}")
        return found

    fab = folder / "good" / "fab"

    def gerbers():
        counts = {}
        # extension: (minimum pad flashes, minimum drawn lines)
        for suffix, (flashes, draws) in {"gtl": (6, 2), "gbl": (2, 0), "gts": (6, 0), "gm1": (0, 4)}.items():
            path = fab / f"led-{ {'gtl': 'F_Cu', 'gbl': 'B_Cu', 'gts': 'F_Mask', 'gm1': 'Edge_Cuts'}[suffix] }.{suffix}"
            text = path.read_text()
            got = (len(re.findall(r"D03\*", text)), len(re.findall(r"D01\*", text)))
            need(got[0] >= flashes and got[1] >= draws, f"{path.name}: {got[0]} flashes, {got[1]} draws")
            need(text.rstrip().endswith("M02*"), f"{path.name} is cut off")
            counts[path.name] = {"bytes": path.stat().st_size, "flashes": got[0], "draws": got[1]}
        return counts

    def drill():
        text = (fab / "led.drl").read_text()
        holes = re.findall(r"^X-?[\d.]+Y-?[\d.]+", text, re.M)
        need(len(holes) == 2 and "C1.000" in text, f"expected two 1.0 mm holes:\n{text}")
        need("M30" in text, "drill file is cut off")
        return holes

    def table(file, refs):
        def test():
            text = (fab / file).read_text()
            need(all(f'"{ref}"' in text for ref in refs), f"{file}:\n{text}")
            return len(text.splitlines()) - 1
        return test

    def version():
        need(codes["version"] == 0, f"exit code {codes['version']}")
        return VERSION

    expect("version", version)
    expect("erc_clean_project", lambda: clean("erc_good", folder / "good" / "erc.json"))
    expect("erc_finds_fault", lambda: faulty("erc_bad", folder / "bad" / "erc.json",
                                             {"pin_not_connected"}))
    expect("drc_clean_project", lambda: clean("drc_good", folder / "good" / "drc.json"))
    expect("drc_finds_fault", lambda: faulty("drc_bad", folder / "bad" / "drc.json",
                                             {"tracks_crossing", "shorting_items"}))
    expect("erc_without_libraries", lambda: only_library_warnings("erc_nolib", folder / "nolib" / "erc.json"))
    expect("drc_without_libraries", lambda: only_library_warnings("drc_nolib", folder / "nolib" / "drc.json"))
    expect("gerbers", gerbers)
    expect("drill", drill)
    expect("position", table("position.csv", ["J1", "R1", "D1"]))
    expect("bom", table("bom.csv", ["J1", "R1", "D1"]))
    return results


def diagnose(folder):
    """Print what helps fix a failed run without another round trip."""
    log("engine files:")
    for path in sorted(ENGINE.rglob("*")):
        if path.is_file():
            print(f"  {path.stat().st_size:>11}  {path.relative_to(ENGINE).as_posix()}")
    if folder and folder.exists():
        log("smoke outputs:")
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                print(f"  {path.stat().st_size:>11}  {path.relative_to(folder).as_posix()}")
        for path in folder.glob("*/*rc.json"):
            print(f"--- {path.relative_to(folder)}\n{path.read_text(errors='replace')[:3000]}")


def main():
    if engine.host() != ("windows", "x64"):
        raise SystemExit("This trial supports Windows x64 only. See NOTES.md for Linux and macOS.")
    if os.name == "nt":
        import ctypes
        # Fail instead of showing a system error box; child processes inherit this.
        ctypes.windll.kernel32.SetErrorMode(0x0001 | 0x0002 | 0x8000)
    started = time.time()
    url, installer = download()
    unpack(installer)
    full_bytes = engine.tree_bytes(STAGE)
    components, unknown = build()
    missing = check_imports()
    preinstalled = Path(r"C:\Program Files\KiCad").exists()
    log(f"full install {full_bytes / 1e6:.0f} MB, engine {engine.tree_bytes(ENGINE) / 1e6:.1f} MB")

    log("reference run with the full, untrimmed copy")
    try:
        reference_codes, reference_folder = run_all(STAGE, "full")
        reference = outputs(reference_folder)
    except Exception:
        traceback.print_exc()
        reference_codes, reference = {}, {}

    log("deleting the full copy")
    remove(STAGE)
    if STAGE.exists():
        raise SystemExit("could not delete the full copy")

    log("smoke test of the trimmed engine")
    folder, codes, error = None, {}, None
    try:
        codes, folder = run_all(ENGINE, "trimmed")
        results = check(codes, folder)
        trimmed = outputs(folder)
        different = sorted(k for k in {*reference, *trimmed} if reference.get(k) != trimmed.get(k))
        results["same_output_as_full_install"] = {
            "passed": bool(reference) and codes == reference_codes and not different,
            "detail": {"files_compared": len(reference), "different": different,
                       "full_exit_codes": reference_codes, "trimmed_exit_codes": codes},
        }
    except Exception as problem:
        traceback.print_exc()
        error = f"{type(problem).__name__}: {problem}"
        results = {}
    passed = bool(results) and all(r["passed"] for r in results.values())
    if not passed:
        diagnose(WORK / "smoke-trimmed")

    engine.write_report("kicad", {
        "version": VERSION,
        "installer": {"url": url, "sha256": INSTALLER_SHA, "bytes": installer.stat().st_size,
                      "checksum_source": "microsoft/winget-pkgs manifest KiCad.KiCad 10.0.9"},
        "full_install_bytes": full_bytes,
        "tree_bytes": engine.tree_bytes(ENGINE),
        "compressed_bytes": engine.compressed_bytes(ENGINE),
        "files": sorted(p.relative_to(ENGINE).as_posix() for p in ENGINE.rglob("*") if p.is_file()),
        "licences": components,
        "files_without_recorded_licence": unknown,
        "unresolved_imports": missing,
        "kicad_preinstalled_on_machine": preinstalled,
        "seconds": round(time.time() - started),
        "smoke": {"passed": passed, "error": error, "checks": results},
    })
    log("PASSED" if passed else "FAILED")
    sys.exit(0 if passed else 1)


if __name__ == "__main__":
    main()
