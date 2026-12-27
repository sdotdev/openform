# KiCad engine trial

Run `python run.py` on Windows x64. It needs Python 3 and 7-Zip (both on GitHub's Windows runners), about 6 GB of free disk and a 974 MB download. The result is written to `../out/kicad-windows-x64.json`; only that file's `smoke.passed` counts.

**Status:** passed on a GitHub `windows-latest` machine (run 52060973765): every check passed, no DLL was unresolved, and the trimmed engine is 168.3 MB (44.4 MB as `.tar.xz`). It also passed earlier under Wine on Linux (below).

## Source and checksum

- KiCad 10.0.9, `kicad-10.0.9-x86_64.exe`, 974,011,872 bytes, from KiCad's download storage, with KiCad's GitHub release as fallback.
- SHA-256 `57fbbddd41a2a5b9d12d7c650bb159033d508396088582be2e79ac9c1286130a`. It matches `InstallerSha256` in Microsoft's [winget manifest](https://github.com/microsoft/winget-pkgs/blob/master/manifests/k/KiCad/KiCad/10.0.9/KiCad.KiCad.installer.yaml). KiCad's download storage has no checksum file that we found. We did not check the installer's Windows signature.
- The installer is unpacked with 7-Zip. It is never run, so nothing is installed or registered.

## How the trim list was derived

It is a list of what to keep, not what to delete:

1. `kicad-cli.exe`, plus `_eeschema.dll`, `_pcbnew.dll` and `_cvpcb.dll`, which it loads by name. ERC needs `_cvpcb.dll`; leaving it out failed with exit code 255.
2. Every DLL those import, directly or indirectly, read from the files' import tables.
3. `share/kicad/schemas` (without it `kicad-cli` shows an error and stops), `etc/fonts` and `COPYRIGHT.txt`.
4. Added: the GPL-3.0 text (from KiCad's source at tag 10.0.9) and `licenses/THIRD-PARTY.json`.

## What was removed

| Part | Size in the full copy | Why |
| --- | --- | --- |
| 3D models | about 3.2 GB | Only for 3D views and STEP export |
| Demo projects | about 350 MB | Examples |
| Python standard library and packages (`bin/Lib`, `bin/DLLs`) | about 290 MB | The tested commands run without it |
| Symbol libraries | 246 MB | See below |
| Footprint libraries | 166 MB | See below |
| Translations, templates, icons | about 60 MB | GUI only |
| Editors and tools (`kicad.exe`, `pcbnew.exe` and others), `ngspice`, build libraries | rest | GUI, simulation and development |

`python311.dll` and the Open CASCADE (`TK*`) DLLs stay because the KiCad libraries import them. Removing them would need a custom KiCad build.

## Libraries: a choice for the lead

The engine ships no symbol or footprint libraries. KiCad files carry copies of the symbols and footprints they use, so checks and exports still run. A project that names a library the engine cannot find gets warnings (`lib_symbol_issues`, `footprint_link_issues`, `lib_footprint_issues`), not errors; the smoke test checks this. The app must either supply the libraries a project uses or hide those warnings, and it loses KiCad's comparison of each part against its library.

Shipping all of both libraries would add about 412 MB on disk but only about 13 MB to the download (measured with `xz -2`: symbols 4.0 MB, footprints 9.0 MB). Whether KiCad then needs global library tables as well is untested.

## Local validation (Wine, not Windows)

`run.py` was run in an Ubuntu 24.04 container with Wine 9.0, with a wrapper that starts `kicad-cli.exe` through Wine. All checks passed, and 26 output files matched those of the untrimmed copy once dates were removed.

| Measure | Wine run |
| --- | --- |
| Unpacked full installer | 4,813 MB |
| Trimmed engine | 168 MB, 149 files |
| Trimmed engine as `.tar.xz` | 44 MB |

These are file sizes, so Windows should give nearly the same ones.

Under Wine with two or more processors, board checks and drill export hung, **with the untrimmed copy too**. Limited to one processor they ran, so the run above used one. On Windows, with four processors, nothing hung.

## Licences

KiCad is GPL-3.0-or-later ([source](https://gitlab.com/kicad/code/kicad/-/tree/10.0.9)). The engine runs as a separate program. `run.py` lists each shipped DLL with its component, licence and source link in the report and in `engine/licenses/THIRD-PARTY.json`: wxWidgets, CPython, Open CASCADE (LGPL-2.1 with exception), libgit2 (GPL-2.0 with linking exception), cairo (LGPL or MPL), OpenSSL, curl, FreeType, HarfBuzz and other permissive libraries, and Microsoft's C++ runtime (redistributable, not open source).

Those licence names were assigned by file name from our knowledge of each project; they have not been audited. Before any release:

- Collect each third-party licence text. The installer ships only KiCad's `COPYRIGHT.txt`.
- Provide matching source for the GPL and LGPL parts, including the dependency versions KiCad built with ([kicad-win-builder](https://gitlab.com/kicad/packaging/kicad-win-builder)).

## Linux and macOS

Not done. Both are optional for this engine.

- **Linux:** KiCad publishes a "lite" AppImage without 3D models, including for 10.0.9. Trimming it means separating its bundled libraries from the system's and testing on several distributions.
- **macOS:** the download is a 1.4 GB `.dmg`. Trimming the app means rewriting library paths and signing it again.

## Untested

- A clean PC without Visual C++ installed. GitHub's runner has the runtime in System32, so it cannot prove the bundled copy is enough.
- Projects larger than three parts, copper zones, several sheets, custom design rules, system fonts in text, and paths with spaces or non-English characters.
- Boards exported from tscircuit.
- STEP export, 3D rendering, SPICE, IPC-2581 and ODB++ export, and anything that runs Python.
- Windows on Arm.
- Memory use and speed.
