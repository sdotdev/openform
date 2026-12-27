# Design: a drawing that runs

openform looks like a technical drawing that moves. Dark first, with a light theme that follows the same rules. The inspiration is an animated mechanics figure; nothing of that picture is stored or copied here.

## The one rule

Every line says something true. A dimension is a measured size, a trail is a path a part took, an arrow is a direction or a force. An unknown value says unknown. The drawing on the first screen is a figure with symbols and no numbers, because no project is open.

## Lines and fills

| Token | Use |
| --- | --- |
| `--ink` | Edges of what is shown, and paths taken |
| `--line` | Dimensions, the ground, leaders, angle arcs |
| `--muted`, `--accent` | Dim flat fills |
| `--border` | Hairlines between parts of the interface |

Colour belongs to agents and to status. Material colours in the 3D view are mixed towards grey. Symbols on a drawing are italic serif; sizes are monospace; all else is Geist. Space separates things before a box does.

The pieces are in `packages/ui/src/drawing.tsx`: `Dimension`, `Vector`, `Ground`. Add a piece there when a second screen needs it.

## Words

One main action on a screen. Plain words, and no symbol without its name where a value is shown. An empty screen says what to do next. Detail appears on selection or on request.

## Movement

- It explains a change: what moved, where it went, what is running.
- `--motion-quick` (140 ms) for controls, `--motion-move` (220 ms) for things that change place, `--motion-draw` (900 ms) for a drawing that appears once. One curve, `--motion-ease`.
- Nothing loops while idle. Under 1% processor at rest.
- Reduced motion shows the end state, which holds the same information: a trail is already drawn.
- Simulated parts move only as the run says, and characters only when an agent acts.
