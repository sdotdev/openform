# Crew visuals trial

Characters, the agent map and its list, and agents pointing and drawing on parts. It runs on written sample events: no agents, models or simulators are involved.

```
npm ci
npm run dev        # http://localhost:5186
npm run check      # types, build, unit tests, browser tests
npm run shots      # rewrites screenshots/
npm run fakes      # proves the tests catch invented activity, about a minute
npm run bench      # timings
```

Links for a review: `?at=working|handoff|clash|approval|fixed`, `&theme=light`, `&agent=mech`, then `#map`, `#list`, `#parts` or `#characters`.

## Using it in the app

```tsx
import "../crew/src/crew.css";
import { CrewMap, CrewList, CrewOverlay, AgentDetails, SourceNote, replay } from "../crew/src";

const crew = replay(events);            // or applyEvent(crew, event) as they arrive
<CrewMap crew={crew} selectedId={id} onSelect={setId} />
```

- `CrewMap` fills its parent, so give the parent a height.
- Check `crew.resync` after every event. When it is set, something is missing or out of order: fetch the run again and rebuild with `replay`. Start a new run from `emptyCrew`. Sequences count from 0 with no gaps.
- Always show `<SourceNote source={crew.source} />`. It stays empty for live events and says so for sample data and replays.
- The page needs the usual shadcn/ui variables: `--background`, `--foreground`, `--card`, `--popover`, `--muted`, `--muted-foreground`, `--border`, `--input`, `--ring` and `--font-sans`. Status colours follow `--status-ok`, `--status-warn` and `--status-clash` when they exist. Dark is the `.dark` class. If the map sits on something other than `--background`, set `--crew-ground` to that colour.
- Agent colours are in `src/crew-tokens.css`. Override them there or later in your own CSS.
- `CrewOverlay` draws over any viewer that can supply a `PartsSurface`. `src/parts/three.ts` makes one from a Three.js scene. `demo/DeskArm.tsx` shows the wiring.
- `demo/` is only the demo page. Do not import from it.
