# openform UI rules

These apply to every UI change. If a rule cannot be followed, stop and ask. Do not work around it.

## Libraries: only these
| Job | Use |
|---|---|
| Base components | shadcn/ui, Base UI flavour (`style` in components.json starts with `base-`) |
| Styling | Tailwind CSS v4 |
| Chat thread and messages | assistant-ui |
| Composer, plan, approval, file tree, empty state | KokonutUI |
| Extra agent visuals, only if the design needs one | ElevenLabs UI |
| How an agent's work shows: loader, tool call, plan | affectUI, free (MIT) items only, kept in `components/affectui/` (the owner's yes, 30 December 2026). Edited to theme colours and the ASCII characters, with no `<style>`, which the CSP blocks |
| Code editor | CodeMirror 6 (the owner's yes, 28 December 2026) |
| Icons | [Kubai](https://github.com/kubai087/kubai-icons), from `@openform/ui/icons` (the owner's yes, 31 December 2026). Line in slate for small or repeated things, layered in blue (`…Layered`, 20px or more) for what matters. After adding a registry component run `node scripts/icons.mjs`; a missing picture is drawn in Kubai's format in `icons.tsx` |
| Animation | motion |
| 3D view | the Three.js view openform already has |

- Packages that these components declare as dependencies are fine. List them after each install.
- Anything else needs a yes from me first: name it, say why, and give the option without it.
- If a component would add Radix next to Base UI, stop and ask.

## Components
- Install from the registry with the CLI. Never retype a library component from memory or from `reference/`.
- `components/ui/` holds shadcn primitives. `components/kokonutui/` and `components/assistant-ui/` hold registry components. `components/openform/` holds ours, built from the above.
- Screens live in `features/<name>/` and only arrange components.
- One of each: one Button, one Card, one Dialog, one Composer. Add a variant instead of a second component.
- Before making a component, search for one that already does the job.
- Edit a registry file only for theme tokens, wording, or to remove behaviour openform does not allow. Note each edit at the top of the file.

## Consistency
- Colours come from CSS variables only. No hex values or `zinc-*` / `violet-*` classes in our code, and replace them in registry files.
- Dark: background #0b0b0c, card #161618, text #f4f4f5, muted #98989f, lines white 5%, accent #2b59c3 (as words #8fb0ff).
- Light: background #fafafa, card #ffffff, text #18181b, muted #66666e, lines black 7%, accent #1e40af.
- **The owner changed the accent on 28 December 2026: dark blue, no longer orange** (`reference/` still shows orange). Red is for danger, orange for warnings and green for good, and no more of them than that. The exact blues are the tokens in `packages/ui`.
- Buttons and fields are filled, without a grey outline. A field with the keyboard has one thin accent edge.
- Scrollbars are thin and seen only under the pointer or the keyboard.
- Radius: pills for buttons and tabs, 16px for cards, 8px for small controls. Define these as tokens.
- One font (Geist, bundled with the app, never loaded from a CDN). Monospace only for code and key combinations.
- Sentence case everywhere. No all-caps labels.
- No technical readouts unless a screenshot shows one or I ask.

## The pixel look
The owner approved it on 28 December 2026. Every UI change follows [PIXEL-STYLE.md](PIXEL-STYLE.md) as well as this file.

## Behaviour that must not change
- openform asks only for what matters (record 0055). The owner changed this on 28 December 2026; it asked before every command. No "don't ask again".
- A simulation is always labelled as one. Never show a made-up measurement, price or check result.
- Do not build a backend to make a screen look finished. If the data does not exist, show the empty state and list what is missing.

## In use
From the first real session (28 December 2026). Each was broken there.
1. Every screen offers one next step, and never one already done.
2. While the AI works, something visible changes every few seconds and names the thing.
3. Nothing is called added or done until it can be seen.
4. No file paths, commands or ids unless Details is opened.
5. Nothing moves what is being read or is about to be clicked.

Before each installer, do the run in [WALK.md](WALK.md).

## Reference folder
`reference/` shows the intended look and flow. It is a mock: fake data, a stand-in 3D renderer and stand-in animation code.
Copy layout, wording and spacing from it. Do not copy its code. Ignore the "Prototype tour" bar.
