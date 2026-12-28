import type { AgentId, ArtifactRef, Asker } from "@openform/contracts";
import {
  BaseEdge,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  Handle,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  useReactFlow,
} from "@xyflow/react";
import { Maximize, Minus, Package, Plus } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AgentCharacter } from "./AgentCharacter";
import { type Agent, type ArtifactName, activityOf, artifactWords, type Crew, nameOf, oneLine, waitsFor } from "./crew";
import { layoutCrew, NODE, neighbour, type Place } from "./map-layout";
import { useReducedMotion, useShownBefore } from "./motion";
import { StatusMark } from "./StatusMark";

export interface CrewMapProps {
  crew: Crew;
  selectedId?: AgentId | undefined;
  onSelect(id: string): void;
  /** Without it, a handoff reads "a result". */
  artifactName?: ArtifactName | undefined;
}

interface Shared {
  crew: Crew;
  selectedId?: AgentId | undefined;
  tabStop: string;
  onSelect(id: string): void;
  onKey(e: KeyboardEvent, id: string): void;
  placeOf(id: string): Place;
  lookOf(id: string): { x: number; y: number };
}
const MapContext = createContext<Shared | null>(null);
const agentOf = (asker: Asker | undefined) => (asker?.who === "agent" ? asker.agent_id : undefined);
const useShared = () => useContext(MapContext)!;

type AgentNode = Node<{ agentId: string }, "agent">;
type LinkEdge = Edge<
  {
    from: Place;
    to: Place;
    via: Place;
    kind: "report" | "task" | "handoff" | "wait";
    path?: string;
    fresh: boolean;
    quiet: boolean;
    artifact?: ArtifactRef;
    /** The name of what is handed over. */
    label?: string;
    sequence?: number;
    /** Its event came while the map was open. */
    travels: boolean;
    agent: string;
    discipline: string | undefined;
  },
  "link"
>;

const handedIn = (a: Agent) => a.status === "done" || a.status === "review";

/** How far the drawn body reaches from its centre, so lines stop at its edge. */
const BODY_Y = -34;
const reach = (tier: Agent["tier"]) => (tier === "lead" ? 54 : tier === "helper" ? 34 : 44);
const sizeOf = (tier: Agent["tier"]) => (tier === "lead" ? 92 : tier === "helper" ? 52 : 72);

export function CrewMap({ crew, selectedId, onSelect, artifactName }: CrewMapProps) {
  const agents = useMemo(() => [...crew.agents.values()], [crew.agents]);
  // Places depend on who is in the crew, never on what they are doing.
  const roster = agents.map((a) => `${a.id}:${a.tier}:${a.reportsTo ?? ""}`).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the roster holds all that the layout reads.
  const places = useMemo(() => layoutCrew(agents), [roster]);
  const root = useRef<HTMLDivElement>(null);

  const lead = agents.find((a) => a.tier === "lead");
  const tabStop = selectedId && places.has(selectedId) ? selectedId : (lead?.id ?? agents[0]?.id ?? "");
  const shownBefore = useShownBefore(crew);
  const latestHandoff = crew.handoffs.at(-1);

  const lookOf = (id: string) => {
    const here = places.get(id);
    const a = crew.agents.get(id);
    if (!here || !a) return { x: 0, y: 0 };
    // Who this agent is dealing with, from its own latest events.
    const other =
      crew.message?.agentId === id
        ? agentOf(crew.message.to)
        : agentOf(crew.message?.to) === id && crew.message
          ? crew.message.agentId
          : latestHandoff?.from === id
            ? latestHandoff.to
            : latestHandoff?.to === id
              ? latestHandoff.from
              : undefined;
    const there = other && a.status !== "waiting" ? places.get(other) : undefined;
    if (!there) return { x: 0, y: a.tools.length ? 0.7 : 0 };
    const [dx, dy] = [there.x - here.x, there.y - here.y];
    const len = Math.hypot(dx, dy) || 1;
    return { x: (dx / len) * 0.95, y: dy / len };
  };

  const speaker = crew.message?.agentId;
  // The same list as long as nobody joins or speaks, so React Flow leaves the nodes alone.
  const nodes = useMemo(
    (): AgentNode[] =>
      [...places].map(([id, position]) => ({
        id,
        type: "agent",
        position,
        data: { agentId: id },
        width: NODE.width,
        height: NODE.height,
        zIndex: speaker === id ? 10 : 1,
      })),
    [places, speaker],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: everything else it reads comes from these.
  const drawn = useMemo(() => {
    const out: LinkEdge[] = [];
    // The clear space under the lead, inside the ring.
    const open = {
      x: lead ? places.get(lead.id)!.x : 0,
      y: Math.max(0, ...[...places.values()].map((p) => p.y)) * 0.5,
    };
    const add = (
      id: string,
      source: string,
      target: string,
      d: Omit<NonNullable<LinkEdge["data"]>, "from" | "to" | "via" | "label" | "travels" | "discipline">,
    ) => {
      const [p, q] = [places.get(source), places.get(target)];
      const [s, t] = [crew.agents.get(source), crew.agents.get(target)];
      if (!p || !q || !s || !t || source === target) return;
      const [a, b] = [
        { x: p.x, y: p.y + BODY_Y },
        { x: q.x, y: q.y + BODY_Y },
      ];
      const via =
        d.kind === "task" || d.kind === "report" ? middle(a, b) : control(a, b, open, d.kind === "wait" ? 0.5 : 0.28);
      out.push({
        id,
        source,
        target,
        type: "link",
        focusable: false,
        data: {
          ...d,
          via,
          travels: (d.sequence ?? 0) > shownBefore,
          discipline: crew.agents.get(d.agent)?.discipline,
          ...(d.artifact && { label: artifactWords(d.artifact, artifactName) }),
          from: towards(a, via, reach(s.tier) + 4),
          to: towards(b, via, reach(t.tier) + 8),
        },
      });
    };
    for (const a of crew.agents.values()) {
      // Who reports to whom is always shown. The line is stronger while there is work on it.
      const boss = a.reportsTo ? crew.agents.get(a.reportsTo) : undefined;
      const given = !!boss && agentOf(a.task?.from) === boss.id;
      if (boss) {
        const path = reportPath(
          places.get(boss.id)!,
          places.get(a.id)!,
          reach(boss.tier),
          reach(a.tier),
          a.tier === "helper",
        );
        add(`report-${a.id}`, boss.id, a.id, {
          kind: given ? "task" : "report",
          path,
          fresh: false,
          quiet: handedIn(a),
          agent: boss.id,
        });
      }
      const giver = agentOf(a.task?.from);
      if (giver && !given)
        add(`task-${a.id}`, giver, a.id, { kind: "task", fresh: false, quiet: handedIn(a), agent: giver });
      for (const w of new Set(waitsFor(crew, a).map((t) => t?.agentId)))
        if (w) add(`wait-${a.id}-${w}`, w, a.id, { kind: "wait", fresh: false, quiet: false, agent: w });
    }
    // One line per pair, showing the newest thing that was handed over.
    for (const h of crew.handoffs) {
      const fresh = h === latestHandoff;
      add(`handoff-${h.from}>${h.to}`, h.from, h.to, {
        kind: "handoff",
        fresh,
        quiet: !fresh,
        artifact: h.artifact,
        sequence: h.sequence,
        agent: h.from,
      });
    }
    return out;
  }, [crew.agents, crew.tasks, crew.handoffs, places, artifactName]);
  const edges = useSame(drawn);

  const onKey = (e: KeyboardEvent, id: string) => {
    const to = e.key === "Home" ? lead?.id : neighbour(places, id, e.key);
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(to);
    root.current?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(to)}"]`)?.focus({ preventScroll: true });
  };

  return (
    <MapContext.Provider
      value={{
        crew,
        selectedId,
        tabStop,
        onSelect,
        onKey,
        lookOf,
        placeOf: (id) => places.get(id) ?? { x: 0, y: 0 },
      }}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms. */}
      <div
        ref={root}
        className="crew crew-map"
        role="group"
        aria-label="Agent map. Use the arrow keys to move between agents. The list view holds the same information."
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodeOrigin={[0.5, 0.5]}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          disableKeyboardA11y
          minZoom={0.4}
          maxZoom={1.6}
          panOnScroll
          attributionPosition="bottom-left"
          zoomOnDoubleClick={false}
        >
          <Camera roster={roster} />
        </ReactFlow>
      </div>
    </MapContext.Provider>
  );
}

const fit = { padding: 0.06, maxZoom: 1.15 };
/** The smallest words on the map are 12 px, so below this they are too small to read. */
const readable = { ...fit, minZoom: 1 };

/** How far to move so that a stretch comes into view. One that is too long shows its start. */
const shift = (lo: number, hi: number, min: number, max: number) =>
  hi - lo > max - min || lo < min ? min - lo : hi > max ? max - hi : 0;

/**
 * Zoom buttons, and refitting when the crew or the panel changes size. A crew
 * that does not fit at a readable size is not shrunk: the chosen agent, or else
 * the lead, is in view and the rest can be reached by panning or with the arrow
 * keys. Only the person can make it smaller, with the buttons.
 */
function Camera({ roster }: { roster: string }) {
  const { tabStop, placeOf } = useShared();
  const first = useRef(placeOf(tabStop));
  useEffect(() => {
    first.current = placeOf(tabStop);
  });
  const flow = useReactFlow();
  const still = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const duration = still ? 0 : 180;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new roster needs a new fit.
  useEffect(() => {
    const pane = ref.current?.closest(".react-flow");
    if (!pane) return;
    const ro = new ResizeObserver(async () => {
      await flow.fitView(readable);
      const { x, y, zoom } = flow.getViewport();
      const [cx, cy] = [first.current.x * zoom + x, first.current.y * zoom + y];
      const [w, h] = [(NODE.width / 2) * zoom, (NODE.height / 2) * zoom];
      const dx = shift(cx - w, cx + w, 12, pane.clientWidth - 12);
      const dy = shift(cy - h, cy + h, 12, pane.clientHeight - 12);
      if (dx || dy) void flow.setViewport({ x: x + dx, y: y + dy, zoom });
    });
    ro.observe(pane);
    return () => ro.disconnect();
  }, [flow, roster]);
  // Focus must never land out of sight, however it got there.
  useEffect(() => {
    const pane = ref.current?.closest<HTMLElement>(".react-flow");
    const show = (e: FocusEvent) => {
      if (!pane || !(e.target instanceof HTMLElement) || !e.target.dataset.agent) return;
      const [p, n] = [pane.getBoundingClientRect(), e.target.getBoundingClientRect()];
      const dx = shift(n.left, n.right, p.left + 12, p.right - 12);
      const dy = shift(n.top, n.bottom, p.top + 12, p.bottom - 12);
      const v = flow.getViewport();
      if (dx || dy) void flow.setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom }, { duration });
    };
    pane?.addEventListener("focusin", show);
    return () => pane?.removeEventListener("focusin", show);
  }, [flow, duration]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms.
    <div ref={ref} className="crew-zoom" role="group" aria-label="Map zoom">
      <button type="button" aria-label="Zoom in" onClick={() => void flow.zoomIn({ duration })}>
        <Plus size={16} aria-hidden />
      </button>
      <button type="button" aria-label="Zoom out" onClick={() => void flow.zoomOut({ duration })}>
        <Minus size={16} aria-hidden />
      </button>
      <button type="button" aria-label="Show the whole crew" onClick={() => void flow.fitView({ ...fit, duration })}>
        <Maximize size={16} aria-hidden />
      </button>
    </div>
  );
}

/**
 * Keeps the lines that did not change as the very same objects. Most events
 * change one line or none, and React Flow then draws only that.
 */
function useSame(edges: LinkEdge[]): LinkEdge[] {
  const last = useRef<{ edges: LinkEdge[]; byId: Map<string, { key: string; edge: LinkEdge }> }>({
    edges: [],
    byId: new Map(),
  });
  return useMemo(() => {
    const byId = new Map(
      edges.map((edge) => {
        // Whether it travels matters only when it is first drawn.
        const key = JSON.stringify({ ...edge.data, travels: undefined });
        const old = last.current.byId.get(edge.id);
        return [edge.id, old?.key === key ? old : { key, edge }];
      }),
    );
    const next = [...byId.values()].map((e) => e.edge);
    const old = last.current.edges;
    const same = next.length === old.length && next.every((e, i) => e === old[i]);
    last.current = { edges: same ? old : next, byId };
    return last.current.edges;
  }, [edges]);
}

/** Works out what to show for one agent. Only a change in that draws it again. */
function AgentNodeView({ data }: NodeProps<AgentNode>) {
  const s = useShared();
  // Always calls the newest, without being a change itself.
  const now = useRef(s);
  useEffect(() => {
    now.current = s;
  });
  const [does] = useState(() => ({
    select: () => now.current.onSelect(data.agentId),
    key: (e: KeyboardEvent) => now.current.onKey(e, data.agentId),
  }));
  const a = s.crew.agents.get(data.agentId);
  if (!a) return null;
  const said = s.crew.message?.agentId === a.id ? s.crew.message : undefined;
  const look = s.lookOf(a.id);
  return (
    <Face
      id={a.id}
      name={a.name}
      badge={a.model ?? a.provider}
      discipline={a.discipline}
      tier={a.tier}
      status={a.status}
      doing={activityOf(s.crew, a)}
      lookX={look.x}
      lookY={look.y}
      selected={s.selectedId === a.id}
      tabStop={s.tabStop === a.id}
      said={(said && oneLine(said.text)) || undefined}
      saidTo={said?.to && (said.to.who === "user" ? "you" : nameOf(s.crew, said.to.agent_id))}
      saidAt={said?.sequence}
      onLeft={s.placeOf(a.id).x > 1}
      does={does}
    />
  );
}

const Face = memo(function Face(p: {
  id: string;
  name: string;
  badge: string;
  discipline: Agent["discipline"];
  tier: Agent["tier"];
  status: Agent["status"];
  doing: string;
  lookX: number;
  lookY: number;
  selected: boolean;
  tabStop: boolean;
  said: string | undefined;
  saidTo: string | undefined;
  saidAt: number | undefined;
  onLeft: boolean;
  does: { select(): void; key(e: KeyboardEvent): void };
}) {
  return (
    <div className="crew-node" data-tier={p.tier} data-status={p.status}>
      <Handle type="target" position={Position.Top} isConnectable={false} aria-hidden />
      <Handle type="source" position={Position.Top} isConnectable={false} aria-hidden />
      <button
        type="button"
        className="crew-node-button nopan nodrag"
        data-agent={p.id}
        aria-pressed={p.selected}
        tabIndex={p.tabStop ? 0 : -1}
        onClick={p.does.select}
        onKeyDown={p.does.key}
      >
        <span className="crew-node-face">
          <AgentCharacter
            discipline={p.discipline}
            tier={p.tier}
            status={p.status}
            look={{ x: p.lookX, y: p.lookY }}
            size={sizeOf(p.tier)}
          />
        </span>
        <span className="crew-node-name">
          <b>{p.name}</b>
          <span className="crew-badge">{p.badge}</span>
        </span>
        <span className="crew-node-doing">
          <StatusMark status={p.status} wordless />
          <span>{p.doing}</span>
        </span>
      </button>
      {p.said !== undefined && (
        <p className="crew-bubble" data-side={p.onLeft ? "left" : "right"} key={p.saidAt}>
          <span>
            {p.saidTo && <b>To {p.saidTo}. </b>}
            {p.said}
          </span>
        </p>
      )}
    </div>
  );
});

const middle = (a: Place, b: Place) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const towards = (p: Place, q: Place, r: number) => {
  const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  return { x: p.x + ((q.x - p.x) / d) * r, y: p.y + ((q.y - p.y) / d) * r };
};
/** One unbroken line from an agent to someone who reports to it, clear of the words under each. */
function reportPath(p: Place, h: Place, rp: number, rh: number, helper: boolean): string {
  const [dx, dy] = [h.x - p.x, h.y - p.y];
  const [py, hy] = [p.y + BODY_Y, h.y + BODY_Y];
  const side = dx < 0 ? -1 : 1;
  if (dy > NODE.height * 0.9 && Math.abs(dx) < 12) return `M${p.x} ${p.y + NODE.height / 2 - 4}L${h.x} ${hy - rh - 6}`;
  // Just below: around the outside of the words, into the side.
  if (dy > NODE.height * 0.9 && Math.abs(dx) < 100) {
    const out = Math.max(p.x * side, h.x * side) * side + side * 92;
    return `M${p.x + side * (rp + 4)} ${py}C${out} ${py} ${out} ${hy} ${h.x + side * (rh + 4)} ${hy}`;
  }
  // A second helper further out: across, then down.
  if (helper && dy > NODE.height * 0.9 && Math.abs(dx) < 260)
    return `M${p.x + side * (rp + 4)} ${py}C${h.x} ${py} ${h.x} ${py + 20} ${h.x} ${hy - rh - 6}`;
  const [a, b] = [
    { x: p.x, y: py },
    { x: h.x, y: hy },
  ];
  const [from, to] = [towards(a, b, rp + 4), towards(b, a, rh + 8)];
  return `M${from.x} ${from.y}L${to.x} ${to.y}`;
}

/** Bends a line into the open middle, and below the lead's name when it would cross it. */
function control(a: Place, b: Place, open: Place, pull: number): Place {
  const m = middle(a, b);
  const on = { x: m.x + (open.x - m.x) * pull, y: m.y + (open.y - m.y) * pull };
  if (Math.abs(on.x - open.x) < 170) on.y = Math.max(on.y, open.y);
  return { x: 2 * on.x - m.x, y: 2 * on.y - m.y };
}

/** Travels along once if its event came while the map was open. */
function Parcel({
  fresh,
  discipline,
  style,
  children,
}: {
  fresh: boolean;
  discipline: string | undefined;
  style: CSSProperties;
  children: ReactNode;
}) {
  const [travels] = useState(fresh);
  return (
    <span className="crew-parcel" data-new={travels} data-discipline={discipline} style={style}>
      {children}
    </span>
  );
}

function LinkEdgeView({ id, data }: EdgeProps<LinkEdge>) {
  if (!data) return null;
  const { from, to, via: c, kind, fresh, quiet, label, discipline } = data;
  const path = data.path ?? `M${from.x} ${from.y}Q${c.x} ${c.y} ${to.x} ${to.y}`;
  const at = { x: from.x * 0.25 + c.x * 0.5 + to.x * 0.25, y: from.y * 0.25 + c.y * 0.5 + to.y * 0.25 };
  const angle = Math.atan2(to.y - c.y, to.x - c.x) * (180 / Math.PI);
  return (
    <g className="crew-link" data-kind={kind} data-fresh={fresh} data-quiet={quiet} data-discipline={discipline}>
      <BaseEdge id={id} path={path} />
      {(kind === "handoff" || kind === "wait") && (
        <path
          className="crew-link-head"
          d="M0 0L-10 -5.5L-7.5 0L-10 5.5Z"
          transform={`translate(${to.x} ${to.y}) rotate(${angle})`}
        />
      )}
      {label && fresh && (
        <EdgeLabelRenderer>
          <Parcel
            fresh={data.travels}
            discipline={discipline}
            key={data.sequence}
            style={{
              transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`,
              ["--from-x" as string]: `${from.x - at.x}px`,
              ["--from-y" as string]: `${from.y - at.y}px`,
            }}
          >
            <Package size={13} aria-hidden /> <span>{label}</span>
          </Parcel>
        </EdgeLabelRenderer>
      )}
    </g>
  );
}

const nodeTypes = { agent: AgentNodeView };
const edgeTypes = { link: LinkEdgeView };
