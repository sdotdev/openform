"""Builds two versions, installs the older one and updates it to the newer one.

    xvfb-run -a python packaging/update_test.py

The signing keys are made here, for this run only, and the updates come from a
server on this computer. Nothing is published. It also checks that an update
signed with another key, or changed after signing, is refused.
"""

import json
import os
import platform
import shutil
import subprocess
import tempfile
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import psutil

import system as S
from build import tauri_build
from measure import UserFiles

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "apps/desktop"
PORT = 8765
OLD, NEW = "0.1.0", "0.1.1"
KIND = {"windows": "nsis", "macos": "dmg", "linux": "appimage"}[S.SYSTEM]
BUNDLES = {"windows": "nsis", "macos": "app,dmg", "linux": "appimage,deb"}[S.SYSTEM]
# What the updater downloads, which on macOS is not what a person installs.
UPDATE = {"windows": "nsis/*-setup.exe", "macos": "macos/*.app.tar.gz", "linux": "appimage/*.AppImage"}[S.SYSTEM]


def tauri(*args, env=None):
    pnpm = shutil.which("pnpm")
    S.run(pnpm, "exec", "tauri", *args, cwd=DESKTOP, env={**os.environ, **(env or {})})


def make_key(path):
    tauri("signer", "generate", "--ci", "-f", "-p", "", "-w", path)
    return path


def one(folder, pattern):
    files = sorted(folder.glob(pattern))
    if len(files) != 1:
        raise SystemExit(f"expected one {pattern} in {folder}, found {files}")
    return files[0]


def build(version, key, into):
    """A test build of one version, its installers copied into `into`."""
    overlay = into.parent / f"{version}.json"
    overlay.write_text(json.dumps({
        "version": version,
        "bundle": {"createUpdaterArtifacts": True},
        "plugins": {"updater": {
            "pubkey": Path(f"{key}.pub").read_text(encoding="utf-8").strip(),
            "endpoints": [f"http://127.0.0.1:{PORT}/latest.json"],
            # The test server has no certificate. No kept build has this.
            "dangerousInsecureTransportProtocol": True,
            "windows": {"installMode": "passive"},
        }},
    }), encoding="utf-8")
    target = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target"))
    bundle = target / "release/bundle"
    shutil.rmtree(bundle, ignore_errors=True)
    tauri_build(["--features", "update-test", "--bundles", BUNDLES, "--config", overlay], env={
        "TAURI_SIGNING_PRIVATE_KEY": Path(key).read_text(encoding="utf-8"),
        "TAURI_SIGNING_PRIVATE_KEY_PASSWORD": "",
    })
    shutil.copytree(bundle, into, symlinks=True)
    return into


def serve(folder):
    handler = partial(SimpleHTTPRequestHandler, directory=str(folder))
    server = ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def offer(served, artifact, signature):
    """Puts one file on the test server as the newest version."""
    shutil.copy2(artifact, served / artifact.name)
    target = {
        ("windows", "amd64"): "windows-x86_64",
        ("macos", "arm64"): "darwin-aarch64",
        ("macos", "x86_64"): "darwin-x86_64",
        ("linux", "x86_64"): "linux-x86_64",
    }[S.SYSTEM, platform.machine().lower()]
    (served / "latest.json").write_text(json.dumps({
        "version": NEW,
        "platforms": {target: {"url": f"http://127.0.0.1:{PORT}/{artifact.name}", "signature": signature}},
    }), encoding="utf-8")


def run_app(program, log):
    """Starts the installed test build and returns what it wrote before closing."""
    args = [str(program)]
    if S.SYSTEM == "linux":
        args = ["dbus-run-session", "--", *args]
    log.unlink(missing_ok=True)
    # Its result is not the answer: on Windows the installer ends the app.
    subprocess.run(args, env={**os.environ, "OPENFORM_UPDATE_LOG": str(log)}, timeout=300, check=False)
    lines = log.read_text(encoding="utf-8").splitlines() if log.exists() else []
    print(f"the app said: {lines}")
    return lines


def wait_for_installer(program):
    """Until no installer has run for a while, then closes the app it reopened.

    In passive mode the installer starts openform again when it is done, without
    this test's settings, so that copy would stay open for good.
    """
    quiet_since = time.monotonic()
    end = quiet_since + 300
    while time.monotonic() - quiet_since < 15:
        names = [(p.info["name"] or "").lower() for p in psutil.process_iter(["name"])]
        installers = [n for n in names if "openform" in n and n != program.name.lower()]
        if installers:
            quiet_since = time.monotonic()
        if time.monotonic() > end:
            raise SystemExit(f"the installer never finished: {installers}")
        time.sleep(1)
    reopened = []
    for process in psutil.process_iter(["exe"]):
        # Only the copy this test installed, never another openform.
        if process.info["exe"] and os.path.normcase(process.info["exe"]) == os.path.normcase(program):
            process.kill()
            reopened.append(process)
    if not reopened:
        raise SystemExit("the installer did not start openform again")
    print(f"closed {len(reopened)} copy the installer reopened")
    psutil.wait_procs(reopened, timeout=30)


def refused(lines, why):
    if not lines or not lines[-1].startswith(f"{OLD} failed:"):
        raise SystemExit(f"an update {why} was not refused: {lines}")
    print(f"an update {why} was refused")


def main():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        work = Path(folder).resolve()
        key, other_key = make_key(work / "key"), make_key(work / "other-key")
        old = build(OLD, key, work / "old")
        new = build(NEW, key, work / "new")
        artifact = one(new, UPDATE)
        signature = one(new, UPDATE + ".sig").read_text(encoding="utf-8")

        served = work / "served"
        served.mkdir()
        server = serve(served)
        install = S.Install(KIND, S.installers(old)[KIND], work / "install")
        log = work / "update.log"
        try:
            install.install()
            user = UserFiles()

            copy = work / "wrong" / artifact.name
            copy.parent.mkdir()
            shutil.copy2(artifact, copy)
            tauri("signer", "sign", "-f", other_key, "-p", "", copy)
            offer(served, copy, Path(f"{copy}.sig").read_text(encoding="utf-8"))
            refused(run_app(install.program, log), "signed with another key")

            data = bytearray(artifact.read_bytes())
            data[len(data) // 2] ^= 0xFF
            copy.write_bytes(data)
            offer(served, copy, signature)
            refused(run_app(install.program, log), "changed after it was signed")

            offer(served, artifact, signature)
            lines = run_app(install.program, log)
            if not any(line == f"{OLD} installing {NEW}" for line in lines):
                raise SystemExit(f"the update did not start: {lines}")
            if S.SYSTEM == "windows":
                wait_for_installer(install.program)
            lines = run_app(install.program, log)
            if not lines or lines[-1] != f"{NEW} is current":
                raise SystemExit(f"the app is not at {NEW} after updating: {lines}")
            user.check("updating")
            install.uninstall()
            user.check("uninstalling after an update")

            if S.SYSTEM == "linux":  # a package is updated by installing the newer one
                for bundle, version in ((old, OLD), (new, NEW)):
                    install = S.Install("deb", S.installers(bundle)["deb"], work / "install")
                    install.install()
                    lines = run_app(install.program, log)
                    if not lines or not lines[-1].startswith(f"{version} "):
                        raise SystemExit(f"the package did not install {version}: {lines}")
                user.check("installing a newer package")
                install.uninstall()
        finally:
            server.shutdown()
    print("Updating works and keeps the user's files.")


if __name__ == "__main__":
    main()
