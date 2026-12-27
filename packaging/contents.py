"""Looks inside what gets installed for code that only tests may have.

    python packaging/contents.py --must-find <a smoke build>

The second form checks the check: it fails unless the file is caught.
"""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Text that a binary carries when the code is in it: the crates that put a
# WebDriver server inside the app, and the switches of openform's own test builds.
MARKERS = [
    "tauri-plugin-webdriver",
    "tauri_plugin_webdriver",
    "tauri-plugin-wdio",
    "tauri_plugin_wdio",
    "OPENFORM_SMOKE_DATA",
    "OPENFORM_UPDATE_LOG",
]
CRATES = ("webdriver", "wdio")


def scan(files):
    """One line for each marker found in each file."""
    found = []
    for path in files:
        data = Path(path).read_bytes()
        found += [f"{path} contains {m}" for m in MARKERS if m.encode() in data or m.encode("utf-16-le") in data]
    return found


def shipped_crates():
    """No crate for a WebDriver server is linked into the app as it is shipped."""
    tree = subprocess.run(
        ["cargo", "tree", "-p", "openform-desktop", "-e", "normal", "--target", "all", "--prefix", "none", "--locked"],
        cwd=ROOT, check=True, capture_output=True, text=True,
    ).stdout
    names = {line.split()[0] for line in tree.splitlines() if line}
    return sorted(n for n in names if any(word in n.lower() for word in CRATES))


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--must-find":
        found = scan([sys.argv[2]])
        if not found:
            raise SystemExit(f"{sys.argv[2]} is a test build and the check did not notice")
        print(*found, sep="\n")
        return
    crates = shipped_crates()
    if crates:
        raise SystemExit(f"the shipped app links {crates}")
    print("No WebDriver crate is linked into the shipped app.")


if __name__ == "__main__":
    main()
