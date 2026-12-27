# Web app tools engine: Node plus pnpm

Run: `python run.py` (Python 3.12+, standard library only). It writes
`node-<os>-<arch>.json` to `../out/`. `--keep` keeps downloads and smoke folders.
`--update-lock` rewrites `app/pnpm-lock.yaml`.

## Recommendation

Ship **Node 26.15.1 (LTS) and pnpm 11.29.1**, fetched on the first software
project. About **32 MB to download (.tar.xz of the trimmed tree), 140 MB on
disk** on Linux x64.

## Measured on Linux x64 (cloud container, 4 CPUs, 16 GB; 2026-12-27)

| Measure | Result |
| --- | --- |
| Fetched to build it (Node .tar.xz + pnpm .tgz) | 40.9 MB |
| Trimmed tree | 139.9 MB (Node 120.2, pnpm 19.5) |
| Trimmed tree as .tar.xz | 31.6 MB |
| `node_modules` of the small app | 52.7 MB, hard-linked from a 50.0 MB store |
| Dev server memory, idle after first requests | about 174 MB |
| Peak of the largest process, first install with an empty store | 460 to 510 MB, for about a second |
| Dev server ready | 0.2 s |

Smoke test, using only the trimmed tree with a cleared PATH and environment:
version checks, install from the committed lockfile, offline reinstall from the
private store, a `package.json` script that calls `pnpm`, `vite build` (output
checked), and the Vite dev server answering over HTTP. The container needs a
proxy and its certificate, so `HTTPS_PROXY`, `NO_PROXY` and
`NODE_EXTRA_CA_CERTS` were passed through; the report lists what was passed.

## Package manager choice

| Option | Unpacked | Packed | Licence |
| --- | --- | --- | --- |
| pnpm 11.29.1 (JavaScript, runs on our Node) | 23.7 MB, 19.5 trimmed | 4.2 MB xz | MIT |
| npm 11.21.3 (bundled with Node) | 12.3 MB | 1.9 MB xz | Artistic-2.0 |
| pnpm 12.31.0 (native binary) | 66.7 MB | 29.4 MB tgz | MIT |
| bun 1.5.0 (a second runtime) | 159.2 MB | 80.8 MB tgz | MIT |

pnpm 12 and bun figures are what the npm registry reports for the Linux x64
package; they were not run.

npm is smallest, but copies every package into every project. pnpm keeps one
store and links into projects, which fits "shared, never copied into each one"
and saves far more than the extra 7 MB after the second project. It also blocks
dependency install scripts by default. pnpm 12 is three times larger and its
releases are very new; look again later. bun would replace Node, not add to it.

## What is removed

| Removed | Why | Saves |
| --- | --- | --- |
| `include/` | C headers, only for compiling native addons | 67 MB of disk |
| npm, npx, `share/`, changelog, readme, Windows batch files | pnpm replaces npm; docs | about 13 MB plus docs |
| Debug symbols in `node` (Linux only) | not needed to run | 33.4 MB |
| pnpm's `node-gyp` | building native addons needs a compiler and Python, which we do not ship | 1.6 MB |
| pnpm's `reflink` and `fastlist` builds for other systems | never loaded here | up to 2 MB |
| pnpm changelog and readme | docs | 0.5 MB |

Node 26 no longer includes corepack. `node` is not stripped on macOS or Windows
because that would break its signature.

## What the app has to do

- Call `node pnpm/bin/pnpm.mjs`, not a `.cmd` shim. Put the engine's `bin` first
  on PATH; it holds `node` and a `pnpm` shim for scripts.
- Set `pnpm_config_store_dir`, the cache and `XDG_*` folders to openform's own,
  as `run.py` does, and `pm_on_fail` / `runtime_on_fail` to `ignore` so a project
  cannot make pnpm download another pnpm or Node.
- On macOS and Linux set `pnpm_config_script_shell=/bin/sh`: with only the engine
  on PATH, `pnpm run` cannot find `sh` by name.
- Show pnpm's "ignored build scripts" error as an approval prompt.
- There is no `npm` or `npx`. Tell the AI agents to use `pnpm` and `pnpm dlx`.
- Offer "clear package cache" on the storage screen (`pnpm store prune`); the
  store grows with every project and will usually outgrow the engine.

## Native optional dependencies

Vite 8 uses Rolldown and Lightning CSS, not esbuild or Rollup. Each system gets
its own prebuilt binary from npm (`@rolldown/binding-*`, `lightningcss-*`; on
Linux x64 about 26.6 MB and 10.0 MB). They are part of the project, not of the
engine, so a first install needs the network. The one lockfile lists every
system's binding. No compiler is needed.

## Licences

| Part | Licence | Source |
| --- | --- | --- |
| Node.js 26.15.1 | MIT, plus notices for V8, OpenSSL, ICU, libuv and others in its `LICENSE` | https://github.com/nodejs/node/tree/v26.15.1 |
| pnpm 11.29.1 | MIT; bundled dependencies have their own notices | https://github.com/pnpm/pnpm/tree/v11.29.1 |

Both `LICENSE` files are copied to `engine/LICENSES/`. The smoke app's packages
are installed only for the test and are not shipped: React, Vite, Rolldown (MIT)
and Lightning CSS (MPL-2.0).

## Not tested

- Windows and macOS passed the same smoke test on GitHub runners (sizes in
  `docs/findings/0.7.md`), but not on a clean computer.
- Machines without `libatomic.so.1`, which the Linux `node` binary needs, and old
  glibc versions. The test machine had both (glibc 2.39).
- Native addons on the stripped Linux `node` beyond Rolldown and Lightning CSS.
- Packages that need install scripts or compiling.
- Git dependencies: they need Git, which this engine does not include.
- Real projects larger than this app, and `pnpm dlx`.
- A GPG check of Node's `SHASUMS256.txt`; the checksum was copied over HTTPS.
