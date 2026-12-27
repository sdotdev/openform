#!/usr/bin/env python3
"""Start time and idle memory of each program, on Linux. Run after `npm ci`.

Uses an empty home folder, so nobody's account is involved. Memory is PSS: shared pages
are split between the programs that share them.
"""
import json, os, pathlib, shutil, subprocess, tempfile, time

modules = pathlib.Path(__file__).resolve().parent.parent / "node_modules"
work = tempfile.mkdtemp(prefix="openform-measure-")
client = {"name": "openform-trial", "version": "0.0.0"}
PROGRAMS = {
    "codex": (
        [next(modules.glob("@openai/codex-*/vendor/*/bin/codex")), "app-server"],
        [{"id": 1, "method": "initialize", "params": {"clientInfo": client}},
         {"method": "initialized"},
         {"id": 2, "method": "thread/start", "params": {"cwd": work}}],
    ),
    "opencode": (
        [modules / "opencode-ai/bin/opencode.exe", "acp"],
        [{"jsonrpc": "2.0", "id": 1, "method": "initialize",
          "params": {"protocolVersion": 1, "clientCapabilities": {}, "clientInfo": client}},
         {"jsonrpc": "2.0", "id": 2, "method": "session/new", "params": {"cwd": work, "mcpServers": []}}],
    ),
}


def family(root):
    rows = subprocess.run(["ps", "-A", "-o", "pid=,ppid="], capture_output=True, text=True).stdout.split()
    pairs = [(int(a), int(b)) for a, b in zip(rows[::2], rows[1::2])]
    found = [root]
    for pid in found:
        found += [child for child, parent in pairs if parent == pid]
    return found


def pss_mb(pid):
    with open(f"/proc/{pid}/smaps_rollup") as f:
        return sum(int(line.split()[1]) for line in f if line.startswith("Pss:")) / 1024


keep = ("PATH", "HTTPS_PROXY", "NODE_EXTRA_CA_CERTS")
env = {k: os.environ[k] for k in keep if k in os.environ} | {"HOME": work}
for name, (command, messages) in PROGRAMS.items():
    began = time.time()
    p = subprocess.Popen(command, stdin=-1, stdout=-1, stderr=subprocess.DEVNULL, text=True, env=env)
    for m in messages:
        p.stdin.write(json.dumps(m) + "\n")
        p.stdin.flush()
        if "id" in m:
            while json.loads(p.stdout.readline()).get("id") != m["id"]:
                pass
            print(f"{name} {m['method']}: {time.time() - began:.2f} s after starting")
    time.sleep(6)
    print(f"{name} idle memory: {sum(map(pss_mb, family(p.pid))):.0f} MB")
    p.kill()
    p.wait()
shutil.rmtree(work, ignore_errors=True)
