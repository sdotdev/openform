# Pixel-art style

openform's look from 2026-12-28, approved by S. It adds to [UI-RULES.md](UI-RULES.md) and replaces nothing there: Geist, sentence case, theme variables only, the same accent and status colours.

The idea: flat colour mixed by a regular grid of dots (4x4 ordered dithering). Words stay in the normal font. Only pictures and surfaces are made of dots, and they stay quiet where people read.

## The pieces

| What | Where |
| --- | --- |
| Dot fields: `PixelField`, `bayer`, `horizon`, `cube`, `area` | `packages/ui/src/pixel.tsx` |
| 16x16 pictures: `Sprite`, `sketch`, `PixelLoader` | `packages/ui/src/sprite.tsx` |
| Classes: `pixel-rule`, `pixel-pill`, `pixel-card`, `pixel-key`, filled primary buttons, dialog and popover top band, dithered progress, `blueprint` | `packages/ui/src/styles.css` |
| Pixel agent faces | `packages/crew/src/pixels.ts`, `AgentCharacter.tsx`, `crew.css`, `map.css` |

## Where it goes

- **One glow**, under the top bar only, easing after the mouse left and right (`useGlow`). No second one under the view tabs.
- **Filled primary buttons** and the chosen tab pill carry a faint checker fading in from one side.
- **Send** fills with dots once there is something to send, and a band runs across twice.
- **Cards that group content** (usage, settings and connection lists, branding, brief breakdown, costs) get `pixel-card`: a faint patch in the bottom corner. Small and quiet.
- **Empty screens** have no box. Picture, title, line and button are centred on the page.
- **Home** has the glow rising from the bottom and a dot cube on project cards without a picture.
- **Icons** for views, settings parts, files and the command menu are sprites. Everything else stays Lucide.
- **Brief drawing** is a blueprint: blue sheet, fine grid, frame and dimension lines. No dots behind it.
- **Settings** pages have a low dot banner with their picture.
- **Loading** uses `PixelLoader`.
- **Chat and workspace** must not share a background.
- **The 3D model is never pixelated**, and there is no big decoration in view corners and no bar along the bottom.

## Motion

Dots arrive once and then stay still. Infinite animation only while something is really working. A finished animation must not use a forwards fill: browser tests wait for `document.getAnimations()` to be empty. All of it stops with reduced motion.

## Always

Never show made-up figures. Check each screen in dark and light, wide and narrow, with the keyboard, and with reduced motion.
