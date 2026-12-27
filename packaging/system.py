"""What differs between the three systems: installing, running and removing openform."""

import ctypes
import os
import platform
import shutil
import subprocess
import time
from pathlib import Path

import psutil

SYSTEM = {"Windows": "windows", "Darwin": "macos", "Linux": "linux"}[platform.system()]
IDENTIFIER = "io.github.sdotdev.openform"
HOME = Path.home()


def app_data():
    """openform's own folder: history and settings. Uninstalling must keep it."""
    if SYSTEM == "windows":
        return Path(os.environ["APPDATA"]) / IDENTIFIER
    if SYSTEM == "macos":
        return HOME / "Library/Application Support" / IDENTIFIER
    return HOME / ".local/share" / IDENTIFIER


def run(*args, **options):
    print("$", " ".join(str(a) for a in args), flush=True)
    return subprocess.run([str(a) for a in args], check=True, **options)


def size_of(path):
    path = Path(path)
    if path.is_file() and not path.is_symlink():
        return path.stat().st_size
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file() and not p.is_symlink())


def wait_until(condition, what, seconds=120):
    end = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > end:
            raise SystemExit(f"timed out waiting until {what}")
        time.sleep(0.5)


def installers(bundle):
    """{kind: installer file} from a `tauri build` bundle folder."""
    patterns = {
        "windows": {"nsis": "nsis/*-setup.exe"},
        "macos": {"dmg": "dmg/*.dmg"},
        "linux": {"deb": "deb/*.deb", "appimage": "appimage/*.AppImage"},
    }[SYSTEM]
    found = {}
    for kind, pattern in patterns.items():
        files = sorted(Path(bundle).glob(pattern))
        if len(files) != 1:
            raise SystemExit(f"expected one {kind} installer in {bundle}, found {files}")
        found[kind] = files[0].resolve()
    return found


class Install:
    """One installer's life: install, the program to start, its files, removal."""

    def __init__(self, kind, installer, workspace):
        self.kind, self.installer = kind, Path(installer)
        self.folder = Path(workspace).resolve() / kind

    def install(self):
        if self.kind == "nsis":
            run(self.installer, "/S")
            wait_until(self.program.exists, "the program is installed")
        elif self.kind == "dmg":
            mount = self.folder / "mount"
            mount.mkdir(parents=True, exist_ok=True)
            run("hdiutil", "attach", self.installer, "-nobrowse", "-readonly", "-mountpoint", mount)
            try:
                shutil.rmtree(self.app, ignore_errors=True)
                self.app.parent.mkdir(parents=True, exist_ok=True)
                run("cp", "-R", mount / "openform.app", self.app)
            finally:
                run("hdiutil", "detach", mount)
        elif self.kind == "deb":
            run("sudo", "apt-get", "install", "-y", "-qq", "--reinstall", self.installer)
        else:
            self.folder.mkdir(parents=True, exist_ok=True)
            shutil.copy2(self.installer, self.program)
            self.program.chmod(0o755)

    @property
    def app(self):
        return HOME / "Applications/openform.app"

    @property
    def program(self):
        return {
            "nsis": lambda: Path(os.environ["LOCALAPPDATA"]) / "openform/openform.exe",
            "dmg": lambda: self.app / "Contents/MacOS/openform",
            "deb": lambda: Path("/usr/bin/openform"),
            "appimage": lambda: self.folder / "openform.AppImage",
        }[self.kind]()

    def files(self):
        """Every installed file."""
        if self.kind == "deb":
            listed = subprocess.run(["dpkg", "-L", "openform"], check=True, capture_output=True, text=True)
            return [Path(p) for p in listed.stdout.splitlines() if Path(p).is_file()]
        root = {"nsis": self.program.parent, "dmg": self.app, "appimage": self.program}[self.kind]
        if root.is_file():
            return [root]
        return [p for p in root.rglob("*") if p.is_file() and not p.is_symlink()]

    def contents(self):
        """The installed files, with an AppImage unpacked so they can be read."""
        if self.kind != "appimage":
            return self.files()
        unpacked = self.folder / "unpacked"
        unpacked.mkdir(exist_ok=True)
        run(self.program, "--appimage-extract", cwd=unpacked, stdout=subprocess.DEVNULL)
        return [p for p in unpacked.rglob("*") if p.is_file() and not p.is_symlink()]

    def installed_bytes(self):
        return sum(p.stat().st_size for p in self.files())

    def uninstall(self):
        if self.kind == "nsis":
            # The uninstaller copies itself elsewhere and returns at once.
            run(self.program.parent / "uninstall.exe", "/S")
            wait_until(lambda: not self.program.exists(), "the program is removed")
            time.sleep(5)
        elif self.kind == "dmg":
            shutil.rmtree(self.app)
        elif self.kind == "deb":
            run("sudo", "apt-get", "remove", "-y", "-qq", "openform")
        else:
            self.program.unlink()


def footprint(process):
    """The figure each system itself reports for one process's own memory."""
    if SYSTEM == "linux":
        return process.memory_full_info().pss
    if SYSTEM == "windows":
        return process.memory_full_info().uss  # private working set
    # macOS: physical footprint, what Activity Monitor shows.
    info = (ctypes.c_uint64 * 64)()
    lib = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
    if lib.proc_pid_rusage(process.pid, 4, ctypes.byref(info)) != 0:
        raise psutil.AccessDenied(process.pid)
    return info[9]  # a 16 byte id, then ri_phys_footprint as the eighth counter


def webkit():
    """macOS starts web view processes from launchd, not from the app."""
    if SYSTEM != "macos":
        return set()
    return {p for p in psutil.process_iter(["name"]) if (p.info["name"] or "").startswith("com.apple.WebKit")}


class Running:
    """The app, started as a user would, and every process that belongs to it."""

    def __init__(self, program, env=None):
        self.before = webkit()
        args = [str(program)]
        if SYSTEM == "linux":
            args = ["dbus-run-session", "--", *args]
        self.process = subprocess.Popen(args, env={**os.environ, **(env or {})})
        self.root = psutil.Process(self.process.pid)

    def processes(self):
        if self.process.poll() is not None:
            raise SystemExit(f"the app ended by itself with {self.process.returncode}")
        own = [self.root, *self.root.children(recursive=True)]
        if SYSTEM == "linux":  # leave the message bus out: it is not part of the app
            own = [p for p in own if not p.name().startswith("dbus-")]
        return own + list(webkit() - self.before)

    def stop(self):
        processes = [self.root, *self.root.children(recursive=True), *(webkit() - self.before)]
        for process in processes:
            try:
                process.kill()
            except psutil.NoSuchProcess:
                pass
        psutil.wait_procs(processes, timeout=30)
        self.process.wait(timeout=30)
        time.sleep(3)
