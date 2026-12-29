# The pixel look

openform's look from 28 December 2026, approved by the owner (preview: https://claude.ai/artifact/VQtsofvCMtqxAfWrx6BzgF). It adds to [UI-RULES.md](UI-RULES.md): Geist, sentence case, theme variables only, the same accent and status colours.

The idea: flat theme colours mixed by a regular grid of dots (4x4 ordered dithering). Words, fields and menus stay clean. Only pictures and surfaces are made of dots, and they stay quiet where people read.

## The pieces
Use these. Do not draw new ones.

| What | Where |
| --- | --- |
| Dot fields: `PixelField`, `horizon`, `cube`, `area`, `useGlow` | `packages/ui/src/pixel.tsx` |
| 16x16 pictures: `Sprite`, `sketch`, `PixelLoader` | `packages/ui/src/sprite.tsx` |
| `pixel-rule`, `pixel-pill`, `pixel-card`, `pixel-key`, `blueprint`, and the dots on primary buttons, dialogs, popovers and progress bars | `packages/ui/src/styles.css` |
| Pixel faces | `packages/crew` |

## Where it goes

| Where | What |
| --- | --- |
| Under the title bar | One light of dots that eases after the mouse, left and right. Never a second one |
| Bottom of Home | A dotted light rising from the edge, well below the first box, so that it frames nothing |
| Primary buttons and the chosen tab | A faint checker gathering towards one side |
| Send | The dots slide in once there is something to send, run across twice and stop |
| Cards that group content | A small quiet patch in the bottom corner (`pixel-card`): settings and connection lists, branding, the Brief's list, costs, parts in the circuit |
| Dialogs and popovers | A short fade of dots at the top |
| Icons for views, Settings parts, files and the command menu | Pixel pictures. Everything else stays lucide |
| Faces of agents and AI programs | Pixels, put together a few dots at a time |
| Empty screens | Picture, title, line and button centred on the page, with no box |
| Settings pages | A low banner of dots with the part's picture |
| Waiting and progress | `PixelLoader` and dotted bars |
| Drawings | A blueprint: blue sheet, fine grid, frame and measuring lines. No dots on or behind a drawing |

- The chat and the workspace never share a background.
- The 3D model is drawn sharp. Exploding it and closing it glide for half a second.
- Usage is a small popover on hover, with a way into AI connections for the full view.

## Motion
Dots arrive once and then stay still. Something moves on and on only while openform is really working. A finished animation uses no forwards fill: browser tests wait until no animation is left. With reduced motion, everything is still.

## What the owner turned down
- Dots on the drawing: "too much going on".
- A 3D model drawn in pixels.
- A large picture cut off in a view's corner: it looked like a fault.
- A second glow.
- A box round an empty screen.
- Loud dots on cards: "the cards dont nee to look crazy extravagant".
- Screens that are cramped or full of words. Say a thing once, and give the work the room.

## Always
Dots are `aria-hidden` and take no pointer. Never show made-up figures. Check each screen in light and dark, wide and narrow, by keyboard and with reduced motion.
