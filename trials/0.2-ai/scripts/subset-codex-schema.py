#!/usr/bin/env python3
"""Cut the official Codex app-server schema down to the messages this trial uses.

Input:  the folder written by `codex app-server generate-json-schema --out DIR`
Output: one JSON Schema with the roots below and everything they refer to.
Dropped: descriptions, to keep the file readable, and two shapes that typify
0.11.0 cannot turn into Rust. Those are an `anyOf` beside `properties` (image and
audio parts) and `properties` beside a `oneOf` (two optional timestamps on
ThreadItem). CodexErrorInfo's `anyOf` becomes `oneOf`, since its cases never
overlap. The script prints each place it does this.
"""
import json, sys

ROOTS = [
    "InitializeParams", "InitializeResponse",
    "v2/GetAccountResponse",
    "v2/ThreadStartParams", "v2/ThreadStartResponse",
    "v2/ThreadResumeParams", "v2/ThreadResumeResponse",
    "v2/TurnStartParams", "v2/TurnStartResponse", "v2/TurnInterruptParams",
    "v2/TurnStartedNotification", "v2/TurnCompletedNotification",
    "v2/ItemStartedNotification", "v2/ItemCompletedNotification",
    "v2/AgentMessageDeltaNotification", "v2/CommandExecutionOutputDeltaNotification",
    "v2/ErrorNotification",
    "CommandExecutionRequestApprovalParams", "CommandExecutionRequestApprovalResponse",
    "FileChangeRequestApprovalParams", "FileChangeRequestApprovalResponse",
]

src, dst, version = sys.argv[1:4]
bundle = json.load(open(f"{src}/codex_app_server_protocol.schemas.json"))["definitions"]
v2 = bundle.pop("v2")
out = {}

def name_of(path):
    return path.split("/")[-1]

def lookup(path):
    return v2[path[3:]] if path.startswith("v2/") else bundle[path]

def clean(node, in_v2):
    if isinstance(node, list):
        return [clean(n, in_v2) for n in node]
    if not isinstance(node, dict):
        return node
    res = {}
    for k, v in node.items():
        if k == "$ref":
            path = v.removeprefix("#/definitions/")
            add(path)
            res[k] = "#/definitions/" + name_of(path)
        elif k == "anyOf" and "properties" in node:
            print("dropped anyOf beside properties in", node.get("title"))
        elif k == "properties" and "oneOf" in node:
            print("dropped properties beside oneOf:", ", ".join(v))
        elif k == "$schema" or (k == "description" and isinstance(v, str)):
            continue
        else:
            res[k] = clean(v, in_v2)
    return res

def add(path):
    """Copy one definition, and everything it refers to, into the output."""
    name = name_of(path)
    if name in out:
        if out[name][0] != path:
            sys.exit(f"name clash: {path} and {out[name][0]}")
        return
    out[name] = (path, None)
    out[name] = (path, clean(lookup(path), path.startswith("v2/")))

for r in ROOTS:
    add(r)

error_info = out["CodexErrorInfo"][1]
error_info["oneOf"] = error_info.pop("anyOf")
print("anyOf became oneOf in CodexErrorInfo")

json.dump({
    "$schema": "http://json-schema.org/draft-07/schema#",
    "$comment": f"Subset of the schema printed by codex-cli {version} (Apache-2.0, OpenAI). Made by scripts/subset-codex-schema.py.",
    "definitions": {k: out[k][1] for k in sorted(out)},
}, open(dst, "w"), indent=1)
open(dst, "a").write("\n")
print(len(out), "definitions")
