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

Orange belongs to the main action; other colour belongs to agents and to status. Material colours in the 3D view are mixed towards grey. Sizes are monospace (IBM Plex Mono); all else is Geist. Space separates things before a box does.

## Type and spacing

Tailwind's scales are the tokens. Screens keep to these steps.

| Size | Class | Use |
| --- | --- | --- |
| 12 px | `text-xs` | Notes under a field, small print |
| 13 px | (in CSS) | Tabs, and the dense map and lists of the crew |
| 14 px | `text-sm`, the body | Everything else |
| 16 px | `text-base` | A heading inside a screen, and what is typed into a field |
| 18 and 20 px | `text-lg`, `text-xl` | A dialog's or a screen's title |
| 30 px | `text-3xl` | The question on the first screen |

Weights are regular, `font-medium` for names and headings, and `font-semibold` for titles.

Space goes in steps of 4 px: `1`, `2`, `3`, `4`, `6` and `8`. The half steps `0.5`, `1.5` and `3.5` are for the inside of small controls, and any other value only to line one thing up with another.

## Surfaces and controls

Flat sheets with hairlines and rounded corners (`--radius`). No pattern behind them and no blur.

## Layout

The chat takes 36% of the window and can be dragged. The product is one group of tabs: Brief, 3D model, Circuit, Code and files, Build, Brand and Tests, with Team at the end (`apps/desktop/src/panels.tsx`). Materials is under the model; the assembly steps, parts and buying are under Build; tasks are with the agents under Team. A new panel is a new tab.

## Words

One main action on a screen. Plain words, and no symbol without its name where a value is shown. An empty screen says what to do next. Detail appears on selection or on request.

## Movement

- It explains a change: what moved, where it went, what is running.
- `--motion-quick` (140 ms) for controls and dialogs, `--motion-move` (220 ms) for things that change place. One curve, `--motion-ease`.
- Nothing loops while idle. Under 1% processor at rest.
- Reduced motion shows the end state, which holds the same information: a trail is already drawn.
- Simulated parts move only as the run says. Characters read and nod only when their agent works; at rest they blink and look about now and then (asked for by the owner on 28 December 2026).
