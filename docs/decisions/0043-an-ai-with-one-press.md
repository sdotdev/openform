# 0043: An AI with one press

28 December 2026. Package 2.15. Builds on 0010 (the gate), 0011 (agent connections).

## Decided

- **openform fetches Codex and OpenCode, when the user presses for it.** The button stands on the program's card under AI connections. It stands there only when the program is missing. What the program needs beside it, such as ripgrep for OpenCode, comes with the same press.
- **The files come from their makers' own packages on npm, never from us.** openform holds no copy and passes none on. Each file is named in `crates/engines/src/catalog.rs` with its size and SHA-256, and another file is refused. The programs need no Node and no installer runs: the files are unpacked in openform's own folder, and "Remove" takes them away.
- **The press is the yes,** as for every engine (0010). Version, size, licence, source and host stand beside the button.
- **The user's own program goes first.** openform's is used only on a computer that has none, and no longer from the moment there is one.
- **Nothing is chosen for the user.** After the download the card says what comes next: who pays, then Sign in for Codex or Check for OpenCode. Before the program first runs, openform asks as it does for the user's own.
- **It is the user's normal sign-in.** Codex keeps it in its usual folder, so it stays when openform's copy is removed, and a Codex that the user installs later finds it.

## Licences

| Program | Licence | May openform fetch it? |
| --- | --- | --- |
| Codex 0.180.0 | Apache-2.0, named in OpenAI's package | Yes. The package has no text of the licence, so openform puts one beside it. |
| OpenCode 1.19.6 | MIT, named and with its text in the makers' package `opencode-ai` | Yes. The text is fetched with the program. |
| ripgrep 15.1.0 | MIT or Unlicense | Already in the list, see 0011. |
| Claude Code | Anthropic's own terms | No. Nobody has read whether an app may fetch it, and the Commercial Terms wait for the owner. The card says to install it from Anthropic. When it is there, one press fetches the two parts that openform needs beside it. |
| Antigravity, Grok Build | Google's own terms, and Apache-2.0 with terms at xAI that nobody has read | No. openform cannot use them yet either. |

Codex's package also holds GStreamer and other parts for speaking with a microphone, some of them under the LGPL. openform has no use for them and does not unpack them.

## Measured

| | Download on Windows | On disk on Windows | On disk on Linux |
| --- | --- | --- | --- |
| Codex | 173 MB | 496 MB | 382 MB |
| OpenCode, with ripgrep | 82 MB | 217 MB | 221 MB |

Leaving out Codex's microphone parts saves 20 MB on Windows and 54 MB on Linux. The rest is Codex itself. Its program for "code mode" (68 MB) stays, because nobody has shown that Codex works fully without it.

On Linux the real files were fetched and started through the same steps as in the app, on a made-up computer without any AI program: Codex says that nobody is signed in, and OpenCode is ready. The three tests of the real Codex also pass with the microphone parts left out. The workflow `engines.yml` does the first of these on Windows as well, and on a Mac every night.

## Limits

- **OpenCode's usual file needs a processor with AVX2,** which most computers have. On one without, it stops at once, and its card says that it does not work. Its makers have another file for those, which openform was not tested with.
- **openform does not update them by itself.** A new version comes with a new openform, once it is tested. The old one then counts as left over in "Engines and storage", and one press fetches the new one.
- A key for Codex is still given to Codex in a terminal. The card shows the whole line for openform's copy, because no terminal knows that by its name.

## Not chosen

- **Putting them in openform's installer.** It would add 250 MB for everybody, also for those who have the program already, and openform would be the one that passes them on.
- **Running the makers' own install scripts.** What they fetch cannot be checked beforehand, and they change the user's `PATH`.
