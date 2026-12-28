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
| Icons | lucide-react, and openform's own pixel pictures where "The pixel look" names them |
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
The owner approved it on 28 December 2026 (https://claude.ai/artifact/VQtsofvCMtqxAfWrx6BzgF). Words, fields and menus stay clean and in Geist. Only pictures and decoration are made of dots: flat theme colours mixed by a regular grid (ordered dithering). The pieces are in `packages/ui` (`pixel.tsx`, `sprite.tsx` and `styles.css`); use them and do not draw new ones.

| Where | What |
|---|---|
| Under the title bar | One light of dots that follows the mouse across (`pixel-rule` with `useGlow`). Only there: never a second one |
| Bottom of Home | A dotted light rising from the edge, well below the first box, so that it frames nothing |
| The strongest button on a screen | Dots gathering towards its right side. It comes with the accent button |
| Send | The dots slide in once there is something to send, sweep across twice and stop |
| Some cards | A faint patch of dots in one corner (`pixel-card`). Quieter than a button, and not on every card |
| Dialogs and popovers | A short fade of dots at the top |
| Tabs, the command menu, files, Settings | Pixel pictures (`Sprite`) in place of the lucide icon |
| Faces of agents and of AI programs | Drawn in pixels, put together a few dots at a time |
| Empty screens | A pixel picture, the words and the buttons, centred, with no box round them |
| Progress and waiting | Dotted bars, and the nine dots of `PixelLoader` |
| Drawings | A blueprint sheet: blue ground, fine grid, frame and measuring lines (`blueprint`). No dots on a drawing |

- The chat has its own shade, clearly apart from the workspace, in both themes.
- The 3D model is drawn sharp, never in pixels. Exploding it and closing it glide for half a second.
- A picture arrives once and then stays still. Only waiting and working move on and on. With reduced motion everything is still.
- Dots are `aria-hidden` and take no pointer. Text on top of them must stay readable in light and dark.
- A picture must look meant: one large shape cut off in a corner looked like a fault and was removed.
- Screens say little. Say a thing once, and give the work the room.

## Behaviour that must not change
- openform asks before every command. No "don't ask again".
- A simulation is always labelled as one. Never show a made-up measurement, price or check result.
- Do not build a backend to make a screen look finished. If the data does not exist, show the empty state and list what is missing.

## Reference folder
`reference/` shows the intended look and flow. It is a mock: fake data, a stand-in 3D renderer and stand-in animation code.
Copy layout, wording and spacing from it. Do not copy its code. Ignore the "Prototype tour" bar.
