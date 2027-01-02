"""Installs each installer, measures it, and removes it again.

    python packaging/measure.py --bundle target/release/bundle --start-app <smoke build>
        --start-project <its VITE_SMOKE_FOLDER> --out results.json

It checks on the way that nothing only for tests was installed, that reinstalling and uninstalling keep the user's files and
that nothing is left behind except the paths in remaining-paths.json.
On Linux, run it under xvfb-run.
"""

import argparse
import fnmatch
import json
import os
import platform
import shutil
import statistics
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path

import psutil

import system as S
from contents import scan

HERE = Path(__file__).resolve().parent
MB = 1e6
WARM_UP_SECONDS = 30
CPU_SECONDS = 20
REPEATS = 3


def idle(install):
    """Memory and processor use of the installed app, left alone."""
    app = S.Running(install.program)
    try:
        time.sleep(WARM_UP_SECONDS)
        memory, cpu = [], []
        for _ in range(REPEATS):
            processes = app.processes()
            servers = [c.laddr for p in processes for c in p.net_connections("tcp") if c.status == "LISTEN"]
            if servers:
                raise SystemExit(f"the installed app is listening for connections on {servers}")
            names = sorted(p.name() for p in processes)
            if not any("webkit" in n.lower() or "webview2" in n.lower() for n in names):
                raise SystemExit(f"no web view process was found, so the figure would be wrong: {names}")
            memory.append(sum(S.footprint(p) for p in processes) / MB)
            start = {p: sum(p.cpu_times()[:2]) for p in processes}
            began = time.monotonic()
            time.sleep(CPU_SECONDS)
            used = 0.0
            for process in app.processes():
                used += sum(process.cpu_times()[:2]) - start.get(process, 0.0)
            cpu.append(100 * used / (time.monotonic() - began))
        print(f"{install.kind}: processes {names}, memory {memory}, cpu {cpu}")
        return statistics.median(memory), statistics.median(cpu), memory, cpu
    finally:
        app.stop()


def start_times(program, project):
    """Seconds from starting a `smoke` build until its page shows the core's answer.

    That build also makes a project in `project`, changes it and waits for the
    event, and prints a line at that moment. It is never put in an installer.
    What it does after the line, a check of extra windows and then quitting, is
    not part of starting and is not counted.
    """
    times = []
    for _ in range(1 + 5):
        shutil.rmtree(project, ignore_errors=True)  # the page makes it anew
        with tempfile.TemporaryDirectory() as data:
            args = [str(Path(program).resolve())]
            if S.SYSTEM == "linux":
                args = ["dbus-run-session", "--", *args]
            began = time.monotonic()
            shown, said = None, []
            with subprocess.Popen(
                args, env={**os.environ, "OPENFORM_TEST_DATA": data, "OPENFORM_SMOKE_TIMED": "1"},
                stdout=subprocess.PIPE, encoding="utf-8", errors="replace",
            ) as app:
                limit = threading.Timer(180, app.kill)
                limit.start()
                for line in app.stdout:
                    if shown is None and line.startswith("The page shows:"):
                        shown = time.monotonic() - began
                    said.append(line)
                app.wait()
                limit.cancel()
        # The words and the exit code: the app can end with 0 after giving up.
        if app.returncode != 0 or shown is None:
            raise SystemExit(f"the start timer never reached its first screen: {app.returncode}\n{''.join(said)}")
        times.append(round(shown, 2))
    print(f"start times, the first one cold: {times}")
    return times


def traces():
    """Every path on this computer whose name says it is openform's."""
    roots = {
        "windows": [S.HOME, os.environ.get("PROGRAMDATA"), os.environ.get("ProgramFiles")],
        "macos": [S.HOME, "/Applications", "/Library"],
        "linux": [S.HOME, "/usr", "/opt", "/etc", "/var/lib"],
    }[S.SYSTEM]
    # Where the build itself lives. The repository is called openform too.
    skip = {str(Path(p).resolve()) for p in (HERE.parent, os.environ.get("RUNNER_TEMP")) if p}
    skip |= {str(S.HOME / name) for name in (".cargo", ".rustup", "work", "Library/pnpm", ".local/share/pnpm")}
    found = set()
    for root in filter(None, roots):
        for folder, folders, files in os.walk(root):
            # Windows keeps old folder names as junctions that lead back up, so
            # following them finds the same files again and again.
            folders[:] = [
                f for f in folders
                if os.path.join(folder, f) not in skip and not os.path.isjunction(os.path.join(folder, f))
            ]
            for name in folders + files:
                if "openform" in name.lower():
                    found.add(os.path.join(folder, name))
            # One entry for a whole matching folder is enough.
            folders[:] = [f for f in folders if "openform" not in f.lower()]
    if S.SYSTEM == "windows":
        for hive in ("HKCU\\Software", "HKLM\\Software"):
            done = subprocess.run(["reg", "query", hive, "/s", "/f", "openform", "/k"], capture_output=True, text=True)
            found |= {line.strip() for line in done.stdout.splitlines() if line.startswith("HKEY_")}
    return found


def may_remain(path):
    allowed = json.loads((HERE / "remaining-paths.json").read_text(encoding="utf-8"))[S.SYSTEM]
    variables = {"HOME": str(S.HOME), "APPDATA": os.environ.get("APPDATA", ""),
                 "LOCALAPPDATA": os.environ.get("LOCALAPPDATA", "")}
    for pattern in allowed:
        for name, value in variables.items():
            pattern = pattern.replace("{" + name + "}", value)
        pattern = os.path.normcase(os.path.normpath(pattern))
        here = os.path.normcase(os.path.normpath(path))
        if fnmatch.fnmatchcase(here, pattern) or fnmatch.fnmatchcase(here, pattern + os.sep + "*"):
            return True
    return False


class UserFiles:
    """Stand-ins for history, settings and a project, which must never change."""

    def __init__(self):
        self.files = {}
        for folder in (S.app_data(), S.HOME / "Documents/openform-check-project"):
            folder.mkdir(parents=True, exist_ok=True)
            path = folder / "keep-me.json"
            self.files[path] = json.dumps({"keep": uuid.uuid4().hex})
            path.write_text(self.files[path], encoding="utf-8")

    def check(self, when):
        for path, text in self.files.items():
            if not path.is_file() or path.read_text(encoding="utf-8") != text:
                raise SystemExit(f"{when} lost or changed {path}")
        print(f"{when} kept the user's files")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle", required=True)
    parser.add_argument("--start-app", help="a release build with the smoke feature")
    parser.add_argument("--start-project", help="the folder the smoke build was made to use")
    parser.add_argument("--out", required=True)
    parser.add_argument("--size-only", action="store_true", help="measure sizes and nothing else")
    args = parser.parse_args()

    result = {
        "system": S.SYSTEM,
        "machine": {
            "platform": platform.platform(),
            "arch": platform.machine(),
            "cpus": psutil.cpu_count(),
            "memory_gb": round(psutil.virtual_memory().total / 2**30, 1),
            "runner_image": os.environ.get("ImageOS"),
        },
        "commit": os.environ.get("GITHUB_SHA"),
        "download_mb": {},
        "installed_mb": {},
    }
    found = S.installers(args.bundle)
    for kind, installer in found.items():
        result["download_mb"][kind] = round(installer.stat().st_size / MB, 2)

    with tempfile.TemporaryDirectory() as workspace:
        before = traces()  # once, so a later installer cannot hide what an earlier one left
        for kind, installer in found.items():
            install = S.Install(kind, installer, workspace)
            install.install()
            result["installed_mb"][kind] = round(install.installed_bytes() / MB, 2)
            inside = install.contents()
            found_inside = scan(inside)
            if found_inside:
                raise SystemExit(f"{kind}: test code was installed: {found_inside}")
            # Without it, no agent starts there. The oversized build of the check is made without.
            brought = any(p.name == "openform-supervisor" and os.access(p, os.X_OK) for p in inside)
            if kind != "nsis" and not brought and not args.size_only:
                raise SystemExit(f"{kind}: openform-supervisor is missing beside the app")
            if args.size_only:
                install.uninstall()
                continue
            memory, cpu, all_memory, all_cpu = idle(install)
            result.setdefault("idle_memory_by_kind", {})[kind] = {"mb": all_memory, "cpu_percent": all_cpu}
            result["idle_memory_mb"] = round(max(memory, result.get("idle_memory_mb", 0)), 1)
            result["idle_cpu_percent"] = round(max(cpu, result.get("idle_cpu_percent", 0)), 2)

            user = UserFiles()
            install.install()
            user.check(f"reinstalling ({kind})")
            install.uninstall()
            user.check(f"uninstalling ({kind})")
            left = sorted(traces() - before)
            print("left behind:", *left, sep="\n  ")
            unexpected = [p for p in left if not may_remain(p)]
            if unexpected:
                raise SystemExit(f"{kind}: left behind paths that are not listed: {unexpected}")
            result.setdefault("remaining_paths", {})[kind] = left

    if args.size_only:
        result["expected"] = ["download_mb", "installed_mb"]
    else:
        if not args.start_app or not args.start_project:
            raise SystemExit("--start-app and --start-project are needed to measure the start time")
        times = start_times(args.start_app, args.start_project)
        result["first_start_seconds"] = times[0]
        result["start_seconds"] = statistics.median(times[1:])
    Path(args.out).write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
