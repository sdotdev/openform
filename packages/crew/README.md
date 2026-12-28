# @openform/crew

The agents on screen: their colours and characters, the agent map and its list, and agents pointing and drawing on parts. Everything shown comes from recorded events. Lines, words and places change only with a new one. The characters also blink, look about and stretch (`src/life.ts`): the movement shows the status, only an agent at work reads and nods, and nothing moves when the system asks for less motion.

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
<AgentDetails crew={state.crew} agentId={id} onStop={stop} readChange={(at, path) => feed.readChange(at, path)} />
<CrewNews crew={state.crew} /> // reads out questions, handovers, results and trouble
```

| Import | Holds |
| --- | --- |
| `@openform/crew` | Characters, list, timeline, details, notes, status marks, the feed |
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
- Give `AgentDetails` an `onStop` that sends `stop` for each session. The button is there only for a live run that goes on. It says "Stopping" until an event says that the turn has ended.

## The user's own chats

A chat runs outside any crew, so its events name a session and neither a run nor an agent. `CrewFeed` keeps them apart in `state.chats`, a crew of its own in which each chat is one agent ("Chat 1") and each request its task. `lastChats` picks the ones used last, and `withChats` puts them beside the crew for `CrewOverlay`. An answer in a chat is "Answered" and never "Done", because nobody checked it. Pass `CrewFeed` a `program` to turn `codex` into the name that people know.

## Where a cursor goes

An agent stands beside a part only because an event says so. The newest that applies counts:

| Event | Where the cursor goes |
| --- | --- |
| `cursor.pointed` | To its `part_id`, until `cursor.left`, another `cursor.pointed` or an action that names a part. An action that names none does not move it |
| `tool.started` with a `part_id` | To that part, until the agent starts an action that names none, or its turn, its attempt or the run ends |
| `tool.started` without one | Back to its task, unless a running action still names a part |
| `tool.ended` with `files` | To the part of the last file, unless the agent or a running action names one |
| `tool.ended`, refused or withdrawn | Back to its task, because nothing was done there |
| `cursor.left` | Back to its task |

A file belongs to a part when it is one of the current files of a result whose record is `about` that part (`partOfFileIn`). Paths have to match whole, from the project folder. A file that no record names, or that two parts share, places nothing: openform never guesses from a name. So whoever records `files` has to give them relative to the project folder.

A part that the product uses more than once gets the cursor at its first placed piece, because events name parts and not pieces.

## What an agent waits for

`waitingOn` says one of: you (an open question or a clash), a usage limit (the provider reported one), another agent (who has the task it waits for), a task that nobody has yet, or a tool that runs.

## Speed

`pnpm speed` measures the time from an event reaching the screen's side to the frame that shows it, with 20 agents and 10,000 events before it. `SLOWER=4 pnpm speed` slows the processor four times.

Why it reads the whole stream: [decision 0005](../../docs/decisions/0005-crew-from-the-whole-stream.md).

## Commands

Run these here, or from the root with `pnpm --filter @openform/crew`.

| Command | Does |
| --- | --- |
| `pnpm test` | Unit tests. Part of the root `pnpm test` |
| `pnpm test:browser` | Builds the demo and tests it in Chromium, with the automated WCAG 2.2 AA rules |
| `pnpm fakes` | Breaks the code on purpose, one lie at a time, and checks that a test fails |
| `pnpm demo` | The demo page, on written sample events. No agent, model or simulator is involved |
| `pnpm speed` | Measures how soon an update is on screen, in Chromium |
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
