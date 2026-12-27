"""Shared helpers for the engine trials. Standard library only.

Every engine script:
  1. fetches pinned files with `fetch` (SHA-256 checked),
  2. builds a trimmed copy under `work_dir(name)/engine`,
  3. runs its smoke test with `run_clean` (no inherited PATH or environment),
  4. records sizes and results with `write_report`.
"""
import hashlib
import json
import lzma
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(os.environ.get("ENGINE_OUT") or ROOT / "out")
WORK = Path(os.environ.get("ENGINE_WORK") or ROOT / "work")


def host():
    """('windows'|'macos'|'linux', 'x64'|'arm64')."""
    system = {"Windows": "windows", "Darwin": "macos", "Linux": "linux"}[platform.system()]
    machine = platform.machine().lower()
    arch = "arm64" if machine in ("arm64", "aarch64") else "x64"
    return system, arch


def work_dir(name):
    path = WORK / name
    path.mkdir(parents=True, exist_ok=True)
    return path


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def fetch(url, sha, dest_dir=None):
    """Download `url` once and require its SHA-256 to equal `sha`."""
    dest_dir = Path(dest_dir or WORK / "downloads")
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / url.rsplit("/", 1)[-1].split("?")[0]
    if not dest.exists():
        part = dest.with_name(dest.name + ".part")
        for attempt in range(1, 5):
            try:
                request = urllib.request.Request(url, headers={"User-Agent": "engine-trial"})
                with urllib.request.urlopen(request, timeout=120) as response, open(part, "wb") as out:
                    shutil.copyfileobj(response, out, 1 << 20)
                break
            except OSError as error:
                if attempt == 4:
                    raise
                print(f"download failed ({error}), retrying", file=sys.stderr)
                time.sleep(2 ** attempt)
        part.rename(dest)
    actual = sha256(dest)
    if actual != sha.lower():
        dest.unlink()
        raise SystemExit(f"checksum mismatch for {url}: expected {sha}, got {actual}")
    return dest


def extract(archive, dest):
    """Unpack a zip or tar archive into `dest`."""
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as handle:
            handle.extractall(dest)
            if os.name != "nt":
                for info in handle.infolist():
                    mode = info.external_attr >> 16
                    if mode & 0o111:
                        os.chmod(dest / info.filename, mode & 0o777)
    else:
        with tarfile.open(archive) as handle:
            handle.extractall(dest, filter="tar")
    return dest


def _files(path):
    for folder, _, names in os.walk(path):
        for name in names:
            yield Path(folder) / name


def tree_bytes(path):
    """Sum of file sizes. Symlinks are skipped and hard links count once."""
    seen, total = set(), 0
    for file in _files(path):
        if file.is_symlink():
            continue
        info = file.stat()
        key = (info.st_dev, info.st_ino) if info.st_ino else file
        if key not in seen:
            seen.add(key)
            total += info.st_size
    return total


def compressed_bytes(path):
    """Size of `path` as a .tar.xz, a stand-in for the download size."""
    class Counter:
        size = 0

        def write(self, data):
            self.size += len(data)
            return len(data)

        def flush(self):
            pass

    counter = Counter()
    with lzma.LZMAFile(counter, "w", preset=6) as compressed:
        with tarfile.open(fileobj=compressed, mode="w|") as archive:
            archive.add(path, arcname="engine")
    return counter.size


def clean_env(path_dirs=(), home=None, extra=None):
    """A minimal environment. PATH holds only the engine's own folders.

    Windows cannot start programs without SystemRoot, so that and the system
    folders stay; they contain no compiler, KiCad or Node.
    """
    home = Path(home or WORK / "home")
    tmp = home / "tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    paths = [str(p) for p in path_dirs]
    env = {"HOME": str(home), "TMPDIR": str(tmp), "LANG": "C.UTF-8"}
    if os.name == "nt":
        root = os.environ.get("SystemRoot", r"C:\Windows")
        paths += [rf"{root}\System32", root]
        env.update({
            "SystemRoot": root,
            "SystemDrive": os.environ.get("SystemDrive", "C:"),
            "ComSpec": rf"{root}\System32\cmd.exe",
            "PATHEXT": ".COM;.EXE;.BAT;.CMD",
            "USERPROFILE": str(home),
            "APPDATA": str(home / "AppData" / "Roaming"),
            "LOCALAPPDATA": str(home / "AppData" / "Local"),
            "TEMP": str(tmp),
            "TMP": str(tmp),
        })
        for key in ("APPDATA", "LOCALAPPDATA"):
            Path(env[key]).mkdir(parents=True, exist_ok=True)
    env["PATH"] = os.pathsep.join(paths)
    env.update(extra or {})
    return env


def run_clean(args, path_dirs=(), cwd=None, extra_env=None, timeout=900, check=True):
    """Run a command with `clean_env`. The program must be an absolute path."""
    args = [str(a) for a in args]
    if not Path(args[0]).is_absolute():
        raise ValueError(f"use an absolute program path: {args[0]}")
    print("$", " ".join(args), flush=True)
    result = subprocess.run(
        args, cwd=cwd, env=clean_env(path_dirs, extra=extra_env),
        capture_output=True, text=True, errors="replace", timeout=timeout,
    )
    if result.stdout:
        print(result.stdout[-4000:])
    if result.stderr:
        print(result.stderr[-4000:], file=sys.stderr)
    if check and result.returncode:
        raise SystemExit(f"{args[0]} exited with {result.returncode}")
    return result


def write_report(engine, data):
    """Write out/<engine>-<os>-<arch>.json. `data` should include a `smoke` dict."""
    system, arch = host()
    report = {
        "engine": engine,
        "os": system,
        "arch": arch,
        "platform": platform.platform(),
        "cpu_count": os.cpu_count(),
        "github_runner_image": os.environ.get("ImageOS"),
        **data,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{engine}-{system}-{arch}.json"
    path.write_text(json.dumps(report, indent=2) + "\n")
    print(path.read_text())
    return path
