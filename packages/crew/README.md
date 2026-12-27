# @openform/crew

The agents on screen: their colours and characters, the agent map and its list, and agents pointing and drawing on parts. Everything shown comes from recorded events. Nothing moves without a new one.

```tsx
import "@openform/crew/crew.css"; // brings the colours in tokens.css with it
import { CrewFeed, CrewList, CrewNotes, useCrewFeed } from "@openform/crew";

// Once per open project. It asks the core for the events so far.
const feed = new CrewFeed(projectId, send);
// Pass on every batch of that project's stream. Do not filter by run.
feed.take(batch);

const state = useCrewFeed(feed);
<CrewNotes {...state} onRetry={() => feed.retry()} />
<CrewList crew={state.crew} selectedId={id} onSelect={setId} />
```

| Import | Holds |
| --- | --- |
| `@openform/crew` | Characters, list, details, notes, status marks, the feed |
| `@openform/crew/map` and `map.css` | `CrewMap`. It brings React Flow, so load both when the map is first opened |
| `@openform/crew/parts` and `parts.css` | `CrewOverlay`, for any viewer that can supply a `PartsSurface` |
| `@openform/crew/three` | Makes a `PartsSurface` from a Three.js scene |
| `@openform/crew/tokens.css` | Only the colours: `--crew-lead`, `--crew-mechanical` and so on |

## What the app must do

- **Show `CrewNotes` beside every view of the crew.** It says when the events are not live, when some are missing, when the run was interrupted, stopped or failed, and when some could not be read or matched to an agent. It is empty when there is nothing to say.
- Give `CrewFeed` a `send` made with `sendWith` from the contracts. It always answers in the end. With one that may never answer, "Catching up" would stay for ever.
- The pen in `CrewOverlay` works only with a pointer. Offer a list of the parts beside it for keyboard users, as the demo does, and add their marks to `yourDrawings`.
- Pass `artifactName` to `CrewMap`, `CrewList` and `AgentDetails`, and `partName` to `AgentDetails`. Events hold only ids; the names are in the project's records. Without them a handoff reads "a result v2".
- Call `feed.close()` when the project closes, and `feed.show(runId)` to look at another run from `state.runs`, which holds each run's name and how it ended. Without a choice, the feed follows the newest run.
- Give `CrewMap` a parent with a height. It never opens with words under 12 px: in a small panel it shows part of the crew, and the user pans or uses the arrow keys for the rest. Take hidden views off the page; the feed goes on without them.
- Supply the usual shadcn/ui variables: `--background`, `--foreground`, `--card`, `--popover`, `--muted`, `--muted-foreground`, `--border`, `--input`, `--ring` and `--font-sans`. Status colours follow `--status-ok`, `--status-warn` and `--status-clash` when they exist. Dark is the `.dark` class. If the map sits on something other than `--background`, set `--crew-ground` to that colour.

Why it reads the whole stream: [decision 0005](../../docs/decisions/0005-crew-from-the-whole-stream.md).

## Commands

Run these here, or from the root with `pnpm --filter @openform/crew`.

| Command | Does |
| --- | --- |
| `pnpm test` | Unit tests. Part of the root `pnpm test` |
| `pnpm test:browser` | Builds the demo and tests it in Chromium, with the automated WCAG 2.2 AA rules |
| `pnpm fakes` | Breaks the code on purpose, one lie at a time, and checks that a test fails |
| `pnpm demo` | The demo page, on written sample events. No agent, model or simulator is involved |
| `pnpm bench`, `pnpm shots` | Timings, and screenshots in `screenshots/` |

`test:browser`, `fakes` and `shots` need the Chromium that belongs to Playwright 1.63.0.

## Licences

| Package | Licence | Used in |
| --- | --- | --- |
| `@xyflow/react` 13.1.0 | MIT | The map. Its credit stays visible |
| `lucide-react` 1.96.0 | ISC | Icons |
| `three` 0.188.0 | MIT | `./three`, supplied by the app |
| `react`, `react-dom` 19.3.1 | MIT | Supplied by the app |
| `@fontsource-variable/geist` 6.0.0 | OFL-1.1 | Demo only |
| `@playwright/test` 1.63.0 | Apache-2.0 | Tests only |
| `@axe-core/playwright` 4.14.1 | MPL-2.0 | Tests only |
| `vite`, `@vitejs/plugin-react`, `@types/*` | MIT | Demo and tests only |

The characters were drawn for openform.
