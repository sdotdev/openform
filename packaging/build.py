"""`tauri build`, tried again when macOS will not let go of a disk image.

    python packaging/build.py --config packaging/tauri.dev.json

Making a .dmg mounts a disk image, and on a busy Mac something else, such as the
system's own file scanner, can still have it open when it is ejected. Only that
failure is tried again; any other one stops at once.
"""

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

DESKTOP = Path(__file__).resolve().parent.parent / "apps/desktop"
BUSY = "Resource busy"
TRIES = 3


def tauri_build(args, env=None):
    command = [shutil.which("pnpm"), "exec", "tauri", "build", *map(str, args)]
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
