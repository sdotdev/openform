# Packaging

How openform's installers are built and checked. Everything here makes
**unsigned development builds**. Nothing is published or released.

| File | What it does |
| --- | --- |
| `measure.py` | Installs each installer, measures it, reinstalls and uninstalls it |
| `build.py` | `tauri build` with `openform-supervisor` beside the app, tried again only when macOS holds the disk image open |
| `update_test.py` | Builds two versions and updates the older one, with keys made for the run |
| `check-limits.mjs`, `limits.json` | Fails a build that breaks a limit in the build plan |
| `contents.py` | Fails a build that has a test-only server or switch in it |
| `licences.mjs` | Lists every dependency's licence and fails on an unapproved one |
| `test-only-licences.json` | The test tools whose licences are allowed only because they never ship |
| `affected.mjs` | Decides which checks a change needs |
| `unchanged.mjs` | Skips a long workflow when a push left its files as they were |
| `night.mjs` | Lets one run a night through, of a timer that rings every hour |
| `tauri.dev.json` | Labels the builds as development builds |

The installers are Windows x64 (`.exe`), macOS Apple silicon and Intel (`.dmg`)
and Linux x64 (`.deb` and `.AppImage`). The `Installers` workflow runs once a
night on main (`night.mjs` picks the hour) and by hand, so start it on a branch
that changes packaging before it merges. It keeps them for
five days. Because they are unsigned, Windows and macOS warn before opening one.

An installer is offered twice. `openform-unchecked-*` appears as soon as it is
built, before its size, start, contents and update checks. The one named
`openform-unsigned-development-*` appears after all but the update test, which
on Windows and Linux runs in a job of its own (`update`). Trust a build only when
the whole run is green.

## What may remain after uninstalling

Uninstalling removes the program and keeps projects, history and settings.
Projects are ordinary folders wherever you made them, and are never touched.
These are the only other paths openform may leave behind, and
`remaining-paths.json` is the list the check uses.

**Windows**

- `%APPDATA%\io.github.sdotdev.openform`: history and settings
- `%LOCALAPPDATA%\io.github.sdotdev.openform`: the web view's own data
- `HKEY_CURRENT_USER\Software\github\openform` (registry): where the installer
  put the program, so that the next install offers the same folder

**macOS** (drag `openform.app` to the Bin; all under `~/Library`)

- `Application Support/io.github.sdotdev.openform`: history and settings
- `Caches/io.github.sdotdev.openform`, `Caches/openform`: caches
- `WebKit/io.github.sdotdev.openform`, `WebKit/openform`: the web view's own data
- `Preferences/io.github.sdotdev.openform.plist`: window preferences
- `Saved Application State/io.github.sdotdev.openform.savedState`: window positions

**Linux**

- `~/.local/share/io.github.sdotdev.openform`: history and settings
- `~/.cache/io.github.sdotdev.openform`, `~/.cache/openform`: caches
- `~/.config/io.github.sdotdev.openform`, `~/.local/share/openform`: the web view's own data

(`Documents/openform-check-project` is in the list too. It is the stand-in
project the check makes, to show that uninstalling leaves projects alone.)

## Limits

`limits.json` holds the limits from the build plan. A build that breaks one
fails, unless the lead has written this line, alone, in a file in
`docs/decisions/`:

    Limit exception: idle_memory_mb on linux up to 380

Idle memory is the sum over the app's processes of the figure each system
reports: PSS on Linux, private working set on Windows, physical footprint on
macOS. It and idle processor use are read three times after half a minute, and
the start time five times after a first, cold one. The medians are kept. The
start time is taken from a release build that closes itself once its first
screen is up and a change to a new project has come back to it.

## Size history

`history.jsonl` has one line for each measured system: the commit, the machine
and the figures. The workflow cannot write to the repository (its permission is
read only), so lines are copied from a run's `measurements-*` files when the
figures matter, such as when a change moves them.

## Updating

A release of openform has no updates yet. The updater is compiled only with the
`update-test` feature, into builds the test throws away, and with `test-updates`,
into the testing channel: `test-updates.yml` puts a signed Windows installer of
the newest main on the prerelease `testing`, and that build's Settings, About has
an Update button. It needs the secret `TEST_UPDATE_KEY`, the private half of the
public key in `tauri.test-updates.json`. A new pair: `pnpm exec tauri signer
generate`; installed testing builds then have to be installed once more. The test covers
the AppImage, the Windows installer and the macOS app. A `.deb` is updated by
installing the newer package, which the test also does.
