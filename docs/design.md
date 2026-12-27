# Design: say it, then look at it

openform puts the chat on the left and the product on the right. Dark first, charcoal with orange, with a light theme that follows the same rules. The layout comes from the user's mockup ([0020](decisions/0020-new-look.md)).

## The one rule

Every line says something true. A dimension is a measured size, a trail is a path a part took, an arrow is a direction or a force. An unknown value says unknown. An empty screen is honest about being empty.

## Lines and fills

| Token | Use |
| --- | --- |
| `--primary`, `--ring` | The one main action, the open tab, keyboard focus |
| `--ink` | Edges of what is shown, and paths taken |
| `--line` | Dimensions, the ground, leaders, angle arcs |
| `--muted`, `--accent` | Dim flat fills |
| `--border` | Hairlines between parts of the interface |

Orange belongs to the main action; other colour belongs to agents and to status. Material colours in the 3D view are mixed towards grey. Sizes are monospace (IBM Plex Mono); all else is Instrument Sans. Space separates things before a box does.

## Surfaces and controls

Flat sheets with hairlines and rounded corners (`--radius`). No pattern behind them and no blur.

## Layout

The chat takes 36% of the window and can be dragged. The product is one group of tabs: Model, Brief, Parts, Materials, Team (`ORDER` in `apps/desktop/src/dock.ts`). A run stands under the model, requirements under the brief, and tasks with the agents under Team. A new panel is a new tab.

## Words

One main action on a screen. Plain words, and no symbol without its name where a value is shown. An empty screen says what to do next. Detail appears on selection or on request.

## Movement

- It explains a change: what moved, where it went, what is running.
- `--motion-quick` (140 ms) for controls, `--motion-move` (220 ms) for things that change place, `--motion-draw` (900 ms) for a drawing that appears once. One curve, `--motion-ease`.
- Nothing loops while idle. Under 1% processor at rest.
- Reduced motion shows the end state, which holds the same information: a trail is already drawn.
- Simulated parts move only as the run says, and characters only when an agent acts.
