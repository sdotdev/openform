"""Web app tools engine trial: a private Node plus pnpm.

    python run.py                 build the trimmed engine and smoke test it
    python run.py --update-lock   rewrite app/pnpm-lock.yaml with the engine's pnpm
    python run.py --keep          keep downloads and smoke test folders
"""
import base64
import hashlib
import json
import os
import shutil
import socket
import stat
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "common"))
from engine import (clean_env, compressed_bytes, extract, fetch, host,  # noqa: E402
                    run_clean, tree_bytes, work_dir, write_report)

NODE_VERSION = "26.15.1"  # current LTS line ("Lithium")
NODE_BASE = f"https://nodejs.org/dist/v{NODE_VERSION}"
# From {NODE_BASE}/SHASUMS256.txt
NODE_FILES = {
    ("windows", "x64"): ("win-x64.zip", "d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e"),
    ("macos", "arm64"): ("darwin-arm64.tar.xz", "6c0bb15defe2f5ce840456c1fbb47a9e53a5783ae6a6da0014b73bb81f0d2d20"),
    ("linux", "x64"): ("linux-x64.tar.xz", "382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae"),
}

PNPM_VERSION = "11.29.1"
PNPM_URL = f"https://registry.npmjs.org/pnpm/-/pnpm-{PNPM_VERSION}.tgz"
PNPM_SHA256 = "80db3c56a93e915268e9e0f44cf98df41be811a0014bc01bbb9c1a732fc211cf"
# The registry's own `dist.integrity` for that version.
PNPM_INTEGRITY = "sha512-wTrf2/a6mt25cUyk3JU4gZ1JwW7T8UL/HVCcJZ34JTePaISqbGc7DGfe1dCOfKXgUjk6TWOPcu85gUcpiYNscw=="

# Options compared by size only; never run. Platform package names per OS.
OTHER_OPTIONS = {
    "pnpm 12 (native binary)": ("12.31.0", {"windows": "@pnpm/exe.win32-x64", "macos": "@pnpm/exe.darwin-arm64",
                                             "linux": "@pnpm/exe.linux-x64"}, "MIT"),
    "bun (own runtime)": ("1.5.0", {"windows": "@oven/bun-windows-x64", "macos": "@oven/bun-darwin-aarch64",
                                    "linux": "@oven/bun-linux-x64"}, "MIT"),
}

# Network settings only, passed into the clean environment if the machine has
# them (a company proxy or its own certificate authority). Recorded in the report.
NETWORK_VARS = ("HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "no_proxy", "NODE_EXTRA_CA_CERTS")

MARKER = "openform-smoke-marker"
SYSTEM, ARCH = host()
EXE = ".exe" if SYSTEM == "windows" else ""


def log(message):
    print(f"\n=== {message}", flush=True)


def remove(path):
    """rmtree that also copes with Windows read-only files."""
    def retry(function, target, _error):
        os.chmod(target, stat.S_IWRITE)
        function(target)

    if Path(path).is_dir():
        shutil.rmtree(path, onerror=retry)
    elif Path(path).exists():
        Path(path).unlink()


def mb(size):
    return f"{size / 1e6:.1f} MB"


def fetch_all(downloads):
    if (SYSTEM, ARCH) not in NODE_FILES:
        raise SystemExit(f"no pinned Node for {SYSTEM}-{ARCH}")
    suffix, sha = NODE_FILES[(SYSTEM, ARCH)]
    log(f"download Node {NODE_VERSION} and pnpm {PNPM_VERSION}")
    node_archive = fetch(f"{NODE_BASE}/node-v{NODE_VERSION}-{suffix}", sha, downloads)
    pnpm_archive = fetch(PNPM_URL, PNPM_SHA256, downloads)
    integrity = "sha512-" + base64.b64encode(hashlib.sha512(pnpm_archive.read_bytes()).digest()).decode()
    if integrity != PNPM_INTEGRITY:
        raise SystemExit(f"pnpm sha512 mismatch: {integrity}")
    return node_archive, pnpm_archive


def build(node_archive, pnpm_archive, work):
    """Assemble work/engine from the two archives and return facts about it."""
    raw, engine = work / "raw", work / "engine"
    remove(raw)
    remove(engine)
    log("unpack")
    node_root = next(extract(node_archive, raw / "node").iterdir())
    pnpm_root = extract(pnpm_archive, raw / "pnpm") / "package"
    facts = {"untrimmed_bytes": {"node": tree_bytes(node_root), "pnpm": tree_bytes(pnpm_root)}}

    # npm as bundled with Node, measured before it is dropped.
    npm_dir = node_root / ("node_modules" if SYSTEM == "windows" else "lib/node_modules") / "npm"
    facts["bundled_npm"] = {
        "version": json.loads((npm_dir / "package.json").read_text(encoding="utf-8"))["version"],
        "unpacked_bytes": tree_bytes(npm_dir),
        "compressed_bytes": compressed_bytes(npm_dir),
    }
    facts["pnpm_untrimmed_compressed_bytes"] = compressed_bytes(pnpm_root)

    log("assemble trimmed engine")
    bin_dir = engine / "bin"
    bin_dir.mkdir(parents=True)
    node_binary = bin_dir / f"node{EXE}"
    source = node_root / "node.exe" if SYSTEM == "windows" else node_root / "bin" / "node"
    shutil.copy2(source, node_binary)

    facts["node_binary_bytes"] = node_binary.stat().st_size
    facts["stripped"] = False
    # Linux only: stripping would break the code signature on macOS and Windows.
    # `strip` is a tool of the build machine; users never need it.
    strip = shutil.which("strip")
    if SYSTEM == "linux" and strip:
        subprocess.run([strip, "--strip-unneeded", str(node_binary)], check=True)
        facts["stripped"] = True
        facts["node_binary_stripped_bytes"] = node_binary.stat().st_size
        print(f"strip: {mb(facts['node_binary_bytes'])} -> {mb(facts['node_binary_stripped_bytes'])}")

    pnpm_dir = engine / "pnpm"
    shutil.copytree(pnpm_root, pnpm_dir)
    dist = pnpm_dir / "dist"
    keep_reflink = {"windows": "reflink-win32-x64-msvc", "macos": f"reflink-darwin-{ARCH}"}.get(SYSTEM)
    drop = [pnpm_dir / "CHANGELOG.md", pnpm_dir / "README.md",
            dist / "node_modules" / "node-gyp", dist / "node-gyp-bin",
            dist / "vendor" / "fastlist-0.3.0-x86.exe"]
    if SYSTEM != "windows":
        drop.append(dist / "vendor" / "fastlist-0.3.0-x64.exe")
    drop += [p for p in (dist / "node_modules" / "@reflink").glob("reflink-*") if p.name != keep_reflink]
    removed = {}
    for path in drop:
        if path.exists():
            size = tree_bytes(path) if path.is_dir() else path.stat().st_size
            removed[path.relative_to(pnpm_dir).as_posix()] = size
            remove(path)
    facts["pnpm_removed_bytes"] = removed

    # So that a package.json script which itself calls `pnpm` still works.
    if SYSTEM == "windows":
        (bin_dir / "pnpm.cmd").write_text('@"%~dp0node.exe" "%~dp0..\\pnpm\\bin\\pnpm.mjs" %*\r\n', newline="")
    else:
        shim = bin_dir / "pnpm"
        shim.write_text('#!/bin/sh\nd="${0%/*}"\nexec "$d/node" "$d/../pnpm/bin/pnpm.mjs" "$@"\n', newline="\n")
        shim.chmod(0o755)

    licences = engine / "LICENSES"
    licences.mkdir()
    shutil.copy2(node_root / "LICENSE", licences / "node-LICENSE.txt")
    shutil.copy2(pnpm_dir / "LICENSE", licences / "pnpm-LICENSE.txt")
    remove(raw)
    facts["components_bytes"] = {"node": node_binary.stat().st_size, "pnpm": tree_bytes(pnpm_dir)}
    return engine, facts


class Engine:
    """Runs things with only the trimmed engine, a private home and store."""

    def __init__(self, engine, private):
        self.bin = engine / "bin"
        self.node = self.bin / f"node{EXE}"
        self.pnpm = engine / "pnpm" / "bin" / "pnpm.mjs"
        self.home = private / "home"
        self.store = private / "store"
        self.cache = private / "cache"
        home = self.home
        self.env = {
            "HOME": str(home),
            "PNPM_HOME": str(private / "pnpm-home"),
            "XDG_CACHE_HOME": str(self.cache / "xdg"),
            "XDG_CONFIG_HOME": str(private / "config"),
            "XDG_DATA_HOME": str(private / "data"),
            "XDG_STATE_HOME": str(private / "state"),
            "pnpm_config_store_dir": str(self.store),
            "pnpm_config_cache_dir": str(self.cache),
            # Never download another pnpm or Node because a project asks for one.
            "pnpm_config_pm_on_fail": "ignore",
            "pnpm_config_runtime_on_fail": "ignore",
            "pnpm_config_update_notifier": "false",
            "CI": "true",
        }
        if SYSTEM != "windows":
            # pnpm looks `sh` up on PATH for package.json scripts, and our PATH
            # holds only the engine. Name the system shell by its full path.
            self.env["pnpm_config_script_shell"] = "/bin/sh"
        self.passed_through = [key for key in NETWORK_VARS if os.environ.get(key)]
        self.env.update({key: os.environ[key] for key in self.passed_through})
        if SYSTEM == "windows":
            self.env.update({"USERPROFILE": str(home),
                             "APPDATA": str(home / "AppData" / "Roaming"),
                             "LOCALAPPDATA": str(home / "AppData" / "Local")})
        for path in (home / "AppData" / "Roaming", home / "AppData" / "Local"):
            path.mkdir(parents=True, exist_ok=True)

    def run(self, *args, cwd=None):
        return run_clean([self.node, *args], [self.bin], cwd=cwd, extra_env=self.env)

    def run_pnpm(self, *args, cwd=None):
        return self.run(self.pnpm, *args, cwd=cwd)


def rss_bytes(pid):
    """Resident memory of one process, or None if it cannot be read."""
    try:
        if SYSTEM == "linux":
            for line in Path(f"/proc/{pid}/status").read_text().splitlines():
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) * 1024
        elif SYSTEM == "macos":
            out = subprocess.run(["/bin/ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True)
            return int(out.stdout.strip()) * 1024
        else:
            import ctypes
            from ctypes import wintypes

            class Counters(ctypes.Structure):
                _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
                    (name, ctypes.c_size_t) for name in (
                        "PeakWorkingSetSize", "WorkingSetSize", "a", "b", "c", "d", "e", "f")]

            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel.OpenProcess.restype = wintypes.HANDLE
            kernel.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
            kernel.CloseHandle.argtypes = [wintypes.HANDLE]
            handle = kernel.OpenProcess(0x1000, False, pid)
            counters = Counters(cb=ctypes.sizeof(Counters))
            ok = kernel.K32GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb)
            kernel.CloseHandle(handle)
            return counters.WorkingSetSize if ok else None
    except (OSError, ValueError) as error:
        print(f"memory not read: {error}")
    return None


def dev_server(engine, app):
    """Start Vite's dev server, fetch the page and a source file, stop it."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    vite = app / "node_modules" / "vite" / "bin" / "vite.js"
    log_path = app / "dev-server.log"
    args = [str(engine.node), str(vite), "--host", "127.0.0.1", "--port", str(port), "--strictPort"]
    print("$", " ".join(args), flush=True)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    base = f"http://127.0.0.1:{port}"
    with open(log_path, "w") as out:
        started = time.monotonic()
        process = subprocess.Popen(args, cwd=app, env=clean_env([engine.bin], extra=engine.env),
                                   stdout=out, stderr=subprocess.STDOUT)
        try:
            while True:
                if process.poll() is not None or time.monotonic() - started > 60:
                    raise SystemExit("dev server did not start:\n" + log_path.read_text(errors="replace"))
                try:
                    page = opener.open(base + "/", timeout=5).read().decode()
                    break
                except OSError:
                    time.sleep(0.1)
            ready = time.monotonic() - started
            source = opener.open(base + "/src/main.jsx", timeout=60).read().decode()
            if "/src/main.jsx" not in page or MARKER not in source:
                raise SystemExit("dev server served unexpected content")
            time.sleep(2)
            memory = rss_bytes(process.pid)
        finally:
            process.kill()
            process.wait(timeout=30)
    return {"ready_seconds": round(ready, 2), "rss_bytes_after_first_requests": memory}


def smoke(engine, work, update_lock):
    app = work / "smoke" / "app"
    remove(work / "smoke" / "app")
    shutil.copytree(HERE / "app", app, ignore=shutil.ignore_patterns("node_modules", "dist"))
    results, seconds = {"network_variables_passed_through": engine.passed_through}, {}

    def timed(name, action):
        log(f"smoke: {name}")
        started = time.monotonic()
        value = action()
        seconds[name] = round(time.monotonic() - started, 2)
        return value

    results["node_version"] = timed("node version", lambda: engine.run("--version")).stdout.strip()
    results["pnpm_version"] = timed("pnpm version", lambda: engine.run_pnpm("--version", cwd=app)).stdout.strip()
    if results["node_version"] != f"v{NODE_VERSION}" or results["pnpm_version"] != PNPM_VERSION:
        raise SystemExit(f"wrong versions: {results}")

    if update_lock:
        engine.run_pnpm("install", "--lockfile-only", cwd=app)
        shutil.copy2(app / "pnpm-lock.yaml", HERE / "app" / "pnpm-lock.yaml")

    timed("install from lockfile (empty store)",
          lambda: engine.run_pnpm("install", "--frozen-lockfile", cwd=app))
    if not any(engine.store.rglob("*")):
        raise SystemExit("the private store is empty: pnpm used another one")
    remove(app / "node_modules")
    timed("reinstall offline from private store",
          lambda: engine.run_pnpm("install", "--frozen-lockfile", "--offline", cwd=app))

    # A project script that calls `pnpm` itself must find the engine's shim.
    nested = timed("script that calls pnpm",
                   lambda: engine.run_pnpm("run", "nested", cwd=app)).stdout
    if PNPM_VERSION not in nested:
        raise SystemExit("a package.json script could not call pnpm")

    timed("build (pnpm run build)", lambda: engine.run_pnpm("run", "build", cwd=app))
    dist = app / "dist"
    page = (dist / "index.html").read_text(encoding="utf-8")
    scripts = list(dist.glob("assets/*.js"))
    styles = list(dist.glob("assets/*.css"))
    if not scripts or not styles or f"assets/{scripts[0].name}" not in page:
        raise SystemExit("build output is incomplete")
    bundle = scripts[0].read_text(encoding="utf-8")
    if MARKER not in bundle or "smoke-button" not in styles[0].read_text(encoding="utf-8"):
        raise SystemExit("build output lacks the expected content")
    results["build_output_bytes"] = tree_bytes(dist)
    results["dev_server"] = timed("dev server", lambda: dev_server(engine, app))

    modules = app / "node_modules" / ".pnpm"
    results["native_optional_packages"] = sorted(
        p.name for p in modules.iterdir()
        if p.name.startswith(("@rolldown+binding-", "lightningcss-", "@esbuild+", "@rollup+rollup-", "fsevents")))
    results["native_files"] = sorted(
        {p.name: p.stat().st_size for p in modules.rglob("*.node")}.items())
    results["project_node_modules_bytes"] = tree_bytes(app / "node_modules")
    results["store_bytes"] = tree_bytes(engine.store)
    results["seconds"] = seconds
    # Largest single process of any step so far (in practice the first install).
    results["largest_process_peak_rss_bytes"] = None
    if SYSTEM != "windows":
        import resource
        peak = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
        results["largest_process_peak_rss_bytes"] = peak if SYSTEM == "macos" else peak * 1024
    results["passed"] = True
    return results


def option_sizes():
    """Registry-reported sizes of the options we do not ship. Not fatal."""
    sizes = {}
    for label, (version, packages, licence) in OTHER_OPTIONS.items():
        package = packages[SYSTEM]
        try:
            url = f"https://registry.npmjs.org/{package}/{version}"
            with urllib.request.urlopen(url, timeout=60) as response:
                dist = json.load(response)["dist"]
            # Only the headers are read; the body is never downloaded.
            with urllib.request.urlopen(dist["tarball"], timeout=60) as response:
                length = response.headers.get("Content-Length")
            sizes[label] = {"package": package, "version": version, "licence": licence,
                            "unpacked_bytes": dist.get("unpackedSize"), "tarball_bytes": int(length) if length else None,
                            "source": "npm registry metadata, not run"}
        except Exception as error:  # a size comparison must never fail the trial
            sizes[label] = {"package": package, "version": version, "error": str(error)}
    return sizes


def main():
    keep = "--keep" in sys.argv
    work = work_dir("node")
    downloads = work / "downloads"
    print(f"host: {SYSTEM}-{ARCH}, work: {work}")
    for name in ("smoke", "raw"):
        remove(work / name)
    node_archive, pnpm_archive = fetch_all(downloads)
    download = {"node_archive_bytes": node_archive.stat().st_size,
                "pnpm_archive_bytes": pnpm_archive.stat().st_size}
    engine_dir, facts = build(node_archive, pnpm_archive, work)

    size = tree_bytes(engine_dir)
    log(f"trimmed engine: {mb(size)}; compressing")
    packed = compressed_bytes(engine_dir)
    print(f"compressed: {mb(packed)}")

    results = smoke(Engine(engine_dir, work / "smoke"), work, "--update-lock" in sys.argv)
    if tree_bytes(engine_dir) != size:
        print("note: the engine tree changed during the smoke test")

    package_managers = {
        "pnpm (chosen)": {"version": PNPM_VERSION, "licence": "MIT",
                          "tarball_bytes": download["pnpm_archive_bytes"],
                          "unpacked_bytes": facts["untrimmed_bytes"]["pnpm"],
                          "compressed_bytes": facts["pnpm_untrimmed_compressed_bytes"],
                          "trimmed_bytes": facts["components_bytes"]["pnpm"]},
        "npm (bundled with Node)": {"licence": "Artistic-2.0", **facts["bundled_npm"]},
        **option_sizes(),
    }
    suffix, sha = NODE_FILES[(SYSTEM, ARCH)]
    write_report("node", {
        "download_bytes": sum(download.values()),
        "downloads": download,
        "tree_bytes": size,
        "compressed_bytes": packed,
        "build": facts,
        "versions": {"node": NODE_VERSION, "pnpm": PNPM_VERSION},
        "checksums": {
            f"{NODE_BASE}/node-v{NODE_VERSION}-{suffix}": f"sha256:{sha}",
            PNPM_URL: f"sha256:{PNPM_SHA256}",
        },
        "licences": [
            {"name": "Node.js", "licence": "MIT, with bundled third-party notices (V8, OpenSSL, ICU, libuv and others)",
             "source": f"https://github.com/nodejs/node/tree/v{NODE_VERSION}",
             "source_archive": f"{NODE_BASE}/node-v{NODE_VERSION}.tar.xz"},
            {"name": "pnpm", "licence": "MIT (bundled dependencies carry their own notices)",
             "source": f"https://github.com/pnpm/pnpm/tree/v{PNPM_VERSION}"},
        ],
        "package_managers": package_managers,
        "smoke": results,
    })
    if not keep:
        log("delete downloads and smoke test folders (the trimmed engine stays)")
        for name in ("downloads", "raw", "smoke"):
            remove(work / name)


if __name__ == "__main__":
    main()
