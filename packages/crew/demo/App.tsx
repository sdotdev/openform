import type { Discipline, Drawing } from "@openform/contracts";
import {
  Box,
  CloudDownload,
  Hand,
  History,
  List,
  Moon,
  MousePointer as MousePointer2,
  Network,
  Pause,
  Pencil,
  Play,
  Rotate3d,
  SkipBack,
  SkipForward,
  Smile,
  Sun,
  Trash as Trash2,
  Users,
} from "@openform/ui/icons";
import { useEffect, useMemo, useState } from "react";
import { CrewMap } from "../src/CrewMap";
import {
  AgentCharacter,
  AgentDetails,
  type AgentStatus,
  CrewList,
  CrewNotes,
  CrewTimeline,
  describeEvent,
  disciplineLabel,
  emptyCrew,
  type PlacedDrawing,
  replay,
  StatusMark,
  shapes,
} from "../src/index";
import { CrewOverlay, YOU } from "../src/parts/index";
import { CatchUp } from "./CatchUp";
import { Crowd } from "./Crowd";
import { DeskArm, partNames } from "./DeskArm";
import { artifactName, moments, poseAt, sampleEvents, sampleRun } from "./sample-events";

const views = [
  { id: "map", label: "Map", Icon: Network },
  { id: "list", label: "List", Icon: List },
  { id: "timeline", label: "Timeline", Icon: History },
  { id: "parts", label: "On the parts", Icon: Box },
  { id: "catch-up", label: "Catching up", Icon: CloudDownload },
  { id: "crowd", label: "Crew of 20", Icon: Users },
  { id: "characters", label: "Characters", Icon: Smile },
] as const;
type View = (typeof views)[number]["id"];
const viewFromHash = (): View => views.find((v) => v.id === location.hash.slice(1))?.id ?? "map";
const query = new URLSearchParams(location.search);
const last = sampleEvents.length - 1;
const startAt = (() => {
  const at = query.get("at") ?? "working";
  const n = at in moments ? moments[at as keyof typeof moments] : Number(at);
  return Number.isInteger(n) ? Math.max(0, Math.min(last, n)) : moments.working;
})();

export function App() {
  const [view, setView] = useState<View>(viewFromHash);
  const [at, setAt] = useState(startAt);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState(query.get("agent") ?? "lead");
  const [onlyOne, setOnlyOne] = useState(false);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [tool, setTool] = useState<"look" | "point" | "draw">("look");
  const [yours, setYours] = useState<PlacedDrawing[]>([]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  useEffect(() => {
    const on = () => setView(viewFromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  // Plays with the gaps the events themselves were given.
  useEffect(() => {
    if (!playing) return;
    if (at >= last) return setPlaying(false);
    const gap = Date.parse(sampleEvents[at + 1]!.timestamp) - Date.parse(sampleEvents[at]!.timestamp);
    const t = setTimeout(() => setAt(at + 1), gap);
    return () => clearTimeout(t);
  }, [playing, at]);

  const crew = useMemo(() => replay(sampleEvents.slice(0, at + 1), sampleRun), [at]);
  const now = sampleEvents[at]!;
  const line = describeEvent(crew, now, artifactName) ?? "";
  const seek = (n: number) => {
    setPlaying(false);
    setAt(Math.max(0, Math.min(last, n)));
  };
  const pose = poseAt(at);
  const mark = (drawing: Drawing) =>
    setYours((y) => [
      ...y,
      { id: `you-${y.length ? Number(y.at(-1)!.id.slice(4)) + 1 : 1}`, agentId: YOU, drawing, sequence: at },
    ]);
  // Only what someone would want read out: questions, handoffs and test results.
  const spoken = ["approval.requested", "handoff.sent", "test.recorded"].includes(now.kind) ? line : "";

  return (
    <div className="app">
      <header className="top">
        <h1>Crew visuals</h1>
        <nav aria-label="Views">
          {views.map(({ id, label, Icon }) => (
            <a key={id} href={`#${id}`} aria-current={view === id ? "page" : undefined}>
              <Icon size={16} aria-hidden />
              {label}
            </a>
          ))}
        </nav>
        {view !== "catch-up" && view !== "crowd" && (
          <CrewNotes crew={view === "characters" ? { ...emptyCrew(), source: "sample" } : crew} />
        )}
        <button
          type="button"
          className="icon"
          aria-label={dark ? "Use the light theme" : "Use the dark theme"}
          onClick={() => setDark(!dark)}
        >
          {dark ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
        </button>
      </header>

      {view === "characters" ? (
        <Characters />
      ) : view === "catch-up" ? (
        <CatchUp />
      ) : view === "crowd" ? (
        <Crowd />
      ) : (
        <>
          <main className="work" aria-label={views.find((v) => v.id === view)!.label}>
            {view === "map" && (
              <CrewMap crew={crew} selectedId={selected} onSelect={setSelected} artifactName={artifactName} />
            )}
            {view === "list" && (
              <CrewList crew={crew} selectedId={selected} onSelect={setSelected} artifactName={artifactName} />
            )}
            {view === "timeline" && (
              <CrewTimeline
                crew={crew}
                agentId={onlyOne ? selected : undefined}
                onAgent={(id) => {
                  setOnlyOne(id !== undefined);
                  if (id) setSelected(id);
                }}
                artifactName={artifactName}
              />
            )}
            {view === "parts" && (
              <>
                <DeskArm angle={pose.angle} lid={pose.lid}>
                  {(surface) => (
                    <CrewOverlay
                      crew={crew}
                      surface={surface}
                      yourDrawings={yours}
                      tool={tool}
                      onDraw={mark}
                      inset={{ top: 48 }}
                    />
                  )}
                </DeskArm>
                <div className="tools" role="toolbar" aria-label="Your tools">
                  {(
                    [
                      ["look", "Turn", Rotate3d],
                      ["point", "Point", MousePointer2],
                      ["draw", "Draw", Pencil],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <button key={id} type="button" aria-pressed={tool === id} onClick={() => setTool(id)}>
                      <Icon size={15} aria-hidden />
                      {label}
                    </button>
                  ))}
                  <button type="button" disabled={!yours.length} onClick={() => setYours([])}>
                    <Trash2 size={15} aria-hidden />
                    Clear yours
                  </button>
                </div>
              </>
            )}
          </main>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it. */}
          <aside aria-label="Details" tabIndex={0}>
            {view === "parts" && (
              <YourMarks
                yours={yours}
                onMark={(partId) => mark({ part_id: partId, shape: { type: "outline" }, tone: "agent" })}
              />
            )}
            <AgentDetails
              crew={crew}
              agentId={selected}
              artifactName={artifactName}
              partName={(id) => partNames[id] ?? id}
            />
            {crew.agents.get(selected)?.questions.length ? (
              <p className="aside-note">
                <Hand size={15} aria-hidden /> The app’s approval card goes here. In this sample the answer comes from
                the next event.
              </p>
            ) : null}
          </aside>
          <footer className="player">
            <button
              type="button"
              className="icon"
              aria-label="Previous event"
              disabled={at === 0}
              onClick={() => seek(at - 1)}
            >
              <SkipBack size={16} aria-hidden />
            </button>
            <button
              type="button"
              className="play"
              onClick={() => {
                if (at >= last) setAt(0);
                setPlaying(!playing);
              }}
            >
              {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
              {playing ? "Pause" : "Play sample"}
            </button>
            <button
              type="button"
              className="icon"
              aria-label="Next event"
              disabled={at === last}
              onClick={() => seek(at + 1)}
            >
              <SkipForward size={16} aria-hidden />
            </button>
            <input
              type="range"
              id="event"
              aria-label="Event"
              min={0}
              max={last}
              value={at}
              aria-valuetext={`${at + 1} of ${last + 1}. ${line}`}
              onChange={(e) => seek(Number(e.target.value))}
            />
            <p>
              <span>
                {at + 1} of {last + 1}
              </span>{" "}
              {line}
            </p>
          </footer>
          <div className="crew-sr" aria-live="polite">
            {spoken}
          </div>
        </>
      )}
    </div>
  );
}

/** The keyboard way to mark a part, and a list of what was marked. */
function YourMarks({ yours, onMark }: { yours: readonly PlacedDrawing[]; onMark(partId: string): void }) {
  return (
    <section className="marks" aria-label="Your marks">
      <h2>Mark a part</h2>
      <div>
        {Object.entries(partNames).map(([id, label]) => (
          <button key={id} type="button" onClick={() => onMark(id)}>
            {label}
          </button>
        ))}
      </div>
      <p aria-live="polite">
        {yours.length
          ? `You marked ${partNames[yours.at(-1)!.drawing.part_id]}. This trial keeps marks on the page only.`
          : "Point or draw on the model, or choose a part here."}
      </p>
    </section>
  );
}

const moods: [AgentStatus, string][] = [
  ["ready", "In the crew, no task"],
  ["queued", "Has a task, not started"],
  ["working", "A task is running"],
  ["between", "Its turn ended, the task goes on"],
  ["waiting", "Asked you something"],
  ["blocked", "Needs another agent first"],
  ["interrupted", "Cut off, and yours to restart"],
  ["review", "Handed in, not checked yet"],
  ["returned", "A check turned the work down"],
  ["done", "Checked and in the project"],
  ["failed", "The task failed"],
];

function Characters() {
  const all = Object.keys(shapes) as Discipline[];
  const [who, setWho] = useState<Discipline>("mechanical");
  const [turn, setTurn] = useState(0);
  return (
    <main className="sheet" aria-label="Characters">
      <section className="big">
        <div className="big-face">
          <AgentCharacter
            discipline={who}
            status="working"
            look={{ x: turn, y: 0 }}
            size={260}
            label={`${disciplineLabel[who]} character, a ${shapes[who].what}`}
          />
        </div>
        <label htmlFor="turn">Turn the head</label>
        <input
          id="turn"
          type="range"
          min={-1}
          max={1}
          step={0.05}
          value={turn}
          onChange={(e) => setTurn(Number(e.target.value))}
        />
      </section>
      <section>
        <h2>One shape per discipline</h2>
        <div className="roster">
          {all.map((d) => (
            <button key={d} type="button" aria-pressed={who === d} onClick={() => setWho(d)}>
              <AgentCharacter discipline={d} status="working" size={76} />
              <b>{disciplineLabel[d]}</b>
              <small>{shapes[d].what}</small>
            </button>
          ))}
        </div>
        <h2>Lead, specialist, helper</h2>
        <div className="tiers">
          <span>
            <AgentCharacter discipline="lead" tier="lead" status="working" size={84} />
            Lead
          </span>
          <span>
            <AgentCharacter discipline={who} status="working" size={64} />
            Specialist
          </span>
          <span>
            <AgentCharacter discipline={who} tier="helper" status="working" size={46} />
            Helper, one eye
          </span>
          <span className="tiny">
            {all.map((d) => (
              <AgentCharacter key={d} discipline={d} status="working" size={24} />
            ))}
            At 24 pixels
          </span>
        </div>
      </section>
      <section className="moods">
        <h2>Faces follow status</h2>
        <ul>
          {moods.map(([s, text]) => (
            <li key={s}>
              <AgentCharacter discipline={who} status={s} size={72} />
              <StatusMark status={s} />
              <small>{text}</small>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
