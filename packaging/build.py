"""`tauri build`, tried again when macOS will not let go of a disk image.

    python packaging/build.py --config packaging/tauri.dev.json

It also builds `openform-supervisor`, which ends everything that an agent started,
and puts it beside the app. Windows does that by itself.

Making a .dmg mounts a disk image, and on a busy Mac something else, such as the
system's own file scanner, can still have it open when it is ejected. Only that
failure is tried again; any other one stops at once.
"""

import json
import os
import platform
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "apps/desktop"
BUSY = "Resource busy"
TRIES = 3


def supervisor():
    """Builds it, and gives the settings that put it into the installers."""
    if platform.system() == "Windows":
        return []
    name = "openform-supervisor"
    subprocess.run(["cargo", "build", "--release", "--locked", "-p", "openform-processes", "--bin", name], cwd=ROOT, check=True)
    told = subprocess.run(["rustc", "-vV"], cwd=ROOT, check=True, capture_output=True, encoding="utf-8").stdout
    system = next(line.split()[1] for line in told.splitlines() if line.startswith("host:"))
    # Tauri wants the system in the name, and takes it out again.
    kept = DESKTOP / "src-tauri/binaries"
    kept.mkdir(exist_ok=True)
    shutil.copy2(ROOT / "target/release" / name, kept / f"{name}-{system}")
    return ["--config", json.dumps({"bundle": {"externalBin": [f"binaries/{name}"]}})]


def tauri_build(args, env=None):
    command = [shutil.which("pnpm"), "exec", "tauri", "build", *map(str, args), *supervisor()]
    for attempt in range(1, TRIES + 1):
        print("$", " ".join(command), flush=True)
        process = subprocess.Popen(
            command, cwd=DESKTOP, env={**os.environ, **(env or {})},
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace",
        )
        busy = False
        for line in process.stdout:
            print(line, end="", flush=True)
            busy = busy or BUSY in line
        if process.wait() == 0:
            return
        if not busy or attempt == TRIES:
            raise SystemExit(f"tauri build failed with {process.returncode}")
        print(f"the disk image was busy, trying again ({attempt} of {TRIES - 1})", flush=True)
        time.sleep(30)


if __name__ == "__main__":
    # Paths are given from where this is run, and tauri runs in the app's folder.
    tauri_build([str(Path(a).resolve()) if Path(a).is_file() else a for a in sys.argv[1:]])
