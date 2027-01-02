import type { InstanceId, JointAt, JointId, Project, Show } from "@openform/contracts";
import { entryOf } from "@openform/library";
import { add, type Frame, litArea, Mechanism, posesAt, putAt, turnBy, wireWay } from "@openform/twin";
import { Button, Status, Vector } from "@openform/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@openform/ui/components/popover";
import {
  ArrowDown as ArrowDownIcon,
  ArrowLeft as ArrowLeftIcon,
  ArrowRight as ArrowRightIcon,
  ArrowUp as ArrowUpIcon,
  Boxes as BoxesIcon,
  Box as BoxIcon,
  Check as CheckIcon,
  CircleHelp as CircleHelpIcon,
  Download as DownloadIcon,
  Eye as EyeIcon,
  Layers,
  LayoutGrid as LayoutGridIcon,
  Maximize as MaximizeIcon,
  Minus as MinusIcon,
  Move3d as Move3dIcon,
  Plus as PlusIcon,
  Printer as PrinterIcon,
  Ruler as RulerIcon,
} from "@openform/ui/icons";
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { UnderSkeleton } from "@/components/openform/skeletons";
import type { Tool } from "../cad/CadTools";
import { exportsOf } from "../cad/exports";
import { exactOf, printable } from "../cad/fit";
import { Joints, useRanges } from "../cad/Joints";
import { OpenIn } from "../cad/OpenIn";
import { PrintBed } from "../cad/PrintBed";
import { useMeshes } from "../cad/use-meshes";
import type { FixState } from "../clash/store";
import { useFixes } from "../clash/use-fixes";
import { useProject } from "../context";
import { CrewContext } from "../crew";
import { useActivity } from "../features/shell/AgentCursor";
import { useShown } from "../features/shell/shown";
import { useKept } from "../kept";
import type { Missing, Target } from "../learn/arrows";
import { useExplain } from "../learn/explain";
import { missingWords, targetsOf } from "../learn/targets";
import { preloadable } from "../preloadable";
import { resultOf } from "../results/saved-runs";
import { useRoles } from "../roles";
import { AskBox } from "./AskBox";
import { Builders } from "./Builders";
import { CameraView } from "./CameraView";
import { Cursors } from "./Cursors";
import { useChosen, usePicked } from "./chosen";
import { colourOf, wireColour } from "./colours";
import { freshText, useFresh } from "./fresh";
import { controlOf, grab } from "./hands";
import { viewKey } from "./keys";
import { cutText, LookSettings, Ways, WHOLE } from "./Looks";
import { lookingAt } from "./looking";
import { keepPicture } from "./picture";
import { picture } from "./Shown";
import { type CutAt, type Places, View } from "./scene";
import { Undrawn, useUndrawn } from "./Undrawn";
import { useTwin } from "./use-twin";

// CAD mode's tools, loaded when it is first used.
const CadBar = preloadable(async () => (await import("../cad/CadTools")).CadBar);
const CadBrowser = preloadable(async () => (await import("../cad/CadTools")).CadBrowser);
const CadDialog = preloadable(async () => (await import("../cad/CadTools")).CadDialog);

// It brings the weights along, so it loads with the first piece that is picked.
const Picked = preloadable(async () => (await import("../cad/Picked")).Picked);
const FitPanel = preloadable(async () => (await import("../cad/FitPanel")).FitPanel);
const ExportPanel = preloadable(async () => (await import("../cad/ExportPanel")).ExportPanel);

// Its texts are read only by who asks for them.
const Explanation = preloadable(async () => (await import("../learn/Explanation")).Explanation);
const NONE: ReadonlyMap<string, Missing> = new Map();

/** A press that moves the mouse further than this, in pixels, turns the view and picks nothing. */
const STILL = 4;

const MOVES = [
  ["Turn left", "ArrowLeft", ArrowLeftIcon],
  ["Turn right", "ArrowRight", ArrowRightIcon],
  ["Tip up", "ArrowUp", ArrowUpIcon],
  ["Tip down", "ArrowDown", ArrowDownIcon],
  ["Zoom in", "+", PlusIcon],
  ["Zoom out", "-", MinusIcon],
] as const;

/** Long enough to follow with the eye. */
const MOVE_FRAMES = 40;

/** Turns and zooms bit by bit, as a hand on the mouse would. */
function moveCamera(view: View, show: Show, interrupted: () => boolean) {
  const { fit, turn_degrees: turn = 0, tip_degrees: tip = 0, zoom = 0 } = show;
  if (!fit && !turn && !tip && !zoom) return;
  const frames = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : MOVE_FRAMES;
  const radians = Math.PI / 180 / frames;
  const step = (left: number) => {
    if (interrupted()) return;
    if (turn || tip) view.turn(turn * radians, tip * radians);
    if (zoom) view.zoom(0.8 ** (zoom / frames));
    if (left > 1) requestAnimationFrame(() => step(left - 1));
  };
  // Two frames on, when the pieces stand where this request put them.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (fit && !interrupted()) view.fit();
      step(frames);
    }),
  );
}

const SETS = [
  ["all", "Full assembly", BoxIcon],
  ["printable", "Printable parts", PrinterIcon],
  ["bed", "Print bed", LayoutGridIcon],
] as const;

interface Under {
  name: "Run" | "Check fit" | "Export";
  /** Two pieces that were chosen in the list of what fits. */
  pair?: readonly string[] | undefined;
}

/** The pieces that a change moves, or gives another shape. */
const changedPieces = (project: Project, { places, meshes }: NonNullable<FixState["preview"]>) =>
  project.instances.filter((i) => places[i.id] || meshes[i.part_id]).map((i) => i.id);

/** A control that floats on the model: flat until it is on. */
const TOOL = "rounded-full aria-pressed:bg-muted aria-pressed:text-foreground aria-expanded:bg-muted";

/** The model fills the tab. One thing at a time opens beside it: the run, a picked piece, how the pieces fit,
 * or the files to write. `run` stays on the page while it is closed, so that what it knows is kept. */
export function View3d({ run }: { run: (side: { open: boolean; toggle: () => void }) => ReactNode }) {
  const { store, state, project } = useTwin();
  const feed = useContext(CrewContext);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixel = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>();
  const [failed, setFailed] = useState(false);
  const working = useActivity() !== undefined;
  // A design written in a reply is added just after the turn ends, and is watched too.
  const worked = useRef(0);
  if (working) worked.current = Date.now();
  const [lost, setLost] = useState(false);
  const [sizes, setSizes] = useState("");
  // Its figures, because every reading of the project gives a new list. A canvas
  // whose view was taken down cannot draw again, so another way up gets a new one.
  const up = (project.manifest.up ?? [0, 1, 0]).join(" ");

  useEffect(() => {
    if (!canvas.current || !pixel.current || !labels.current) return;
    let made: View;
    try {
      made = new View(
        canvas.current,
        pixel.current,
        labels.current,
        up.split(" ").map(Number) as [number, number, number],
        setLost,
        setSizes,
      );
    } catch {
      setFailed(true);
      return;
    }
    const size = new ResizeObserver(([entry]) => {
      if (entry) made.resize(entry.contentRect.width, entry.contentRect.height);
    });
    size.observe(canvas.current);
    setView(made);
    return () => {
      size.disconnect();
      made.dispose();
      setView(undefined);
    };
  }, [up]);

  // Which pieces are looked at. There is only a choice when the product has both kinds.
  const [set, chooseSet] = useKept<(typeof SETS)[number][0]>("pieces in the model", "all");
  // One list as long as the project is the same, or the print bed would be drawn anew at each frame of a run.
  const made = useMemo(() => project.instances.filter((i) => printable(project, i.part_id)), [project]);
  const both = made.length > 0 && made.length < project.instances.length;
  const onBed = set === "bed" && made.length > 0;
  const only = onBed || (both && set === "printable");
  const instances = only ? made : project.instances;

  const { shapes } = state;
  const meshes = useMeshes();
  const shaped = (partId: string) => meshes[partId] !== undefined || shapes[partId] !== undefined;
  const gaps = useUndrawn(shaped);
  // A change that somebody looks at before saying yes to it.
  const { preview, looking: searching } = useFixes(store).state;
  const undrawn = preview || only ? undefined : gaps;
  // How a piece would move on what holds it, for as long as somebody tries that.
  const [held, setTried] = useState<Places>();
  /** Where the joints were dragged or slid to, only to see it. `still` follows when one is let go of. */
  const [pose, setPose] = useState<readonly JointAt[]>([]);
  const [still, setStill] = useState(pose);
  const playing = state.frame !== undefined;
  const turned = useMemo(
    () => (playing || !pose.some((p) => p.position) ? undefined : posesAt(project, pose)),
    [playing, project, pose],
  );
  const tried = held ?? turned;
  const { ranges, open: unchecked, current } = useRanges(project, meshes, still);
  const drag = useRef<{ joint: string; x: number; y: number; to: number }>(undefined);
  const jointTo = (joint: string, to: number) => {
    if (!current) return;
    const range = ranges.find((r) => r.joint.id === joint);
    setPose((was) => {
      const from = was.find((p) => p.joint_id === joint)?.position ?? 0;
      // It stops before something is in the way, and can always go back.
      const [low, high] = range ? [Math.min(range.free[0], from), Math.max(range.free[1], from)] : [to, to];
      const position = Math.min(high, Math.max(low, to));
      return [...was.filter((p) => p.joint_id !== joint), { joint_id: joint as JointId, position }];
    });
  };
  /** Joints that the agent asked to move. One at a time, so that each stops at what the others leave free. */
  const [wanted, setWanted] = useState<readonly [string, number][]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a step is taken when new limits have arrived.
  useEffect(() => {
    const [next, ...rest] = wanted;
    if (!next || !current) return;
    const range = ranges.find((r) => r.joint.id === next[0] || r.joint.name === next[0]);
    setWanted(rest);
    if (!range) return;
    const to = Math.min(range.free[1], Math.max(range.free[0], next[1]));
    const moved = [...pose.filter((p) => p.joint_id !== range.joint.id), { joint_id: range.joint.id, position: to }];
    setPose(moved);
    setStill(moved);
  }, [wanted, current]);
  /** The joint that moves a piece, when it can be dragged. */
  const jointAt = (x: number, y: number) => {
    const id = playing || preview ? undefined : view?.at(x, y);
    if (!id) return undefined;
    const joint = new Mechanism(project, pose, new Set())
      .chain(id)
      .find((j) => j.moves.motion !== "fixed" && !j.follows);
    return ranges.find((r) => r.joint.id === joint?.id);
  };
  /** How far a move of the mouse turns or slides a joint. */
  const dragged = (joint: string, from: { x: number; y: number }, to: { x: number; y: number }) => {
    const line = new Mechanism(project, pose, new Set()).line(joint as JointId);
    if (!line || !view) return 0;
    const centre = view.sight(line.point, line.axis);
    if (!line.turns) {
      const end = view.sight(
        line.point.map((p, n) => p + 10 * (line.axis[n] as number)),
        line.axis,
      );
      const [x, y] = [(end.x - centre.x) / 10, (end.y - centre.y) / 10];
      return ((to.x - from.x) * x + (to.y - from.y) * y) / Math.max(x * x + y * y, 0.01);
    }
    // Seen along its edge there is no circle to follow, so the mouse goes sideways.
    if (Math.abs(centre.towards) < 0.25) return (to.x - from.x + (from.y - to.y)) * 0.5;
    const angle = (p: { x: number; y: number }) => Math.atan2(p.y - centre.y, p.x - centre.x);
    const by = ((angle(to) - angle(from)) * 180) / Math.PI;
    // The screen's y goes down, so the other way round.
    return -Math.sign(centre.towards) * (((by + 540) % 360) - 180);
  };
  useEffect(() => {
    if (!view) return;
    const look = (partId: string) => {
      const at = project.parts.findIndex((p) => p.id === partId);
      const part = project.parts[at];
      return {
        colour: part && colourOf(project, part),
        tone: at,
        bought: part?.twin_model !== undefined || !!part?.settings.bought,
        control: part && controlOf(project, project.instances.find((i) => i.part_id === partId)?.id ?? ""),
      };
    };
    view.show(
      project.instances.flatMap((i) => {
        if (only && !printable(project, i.part_id)) return [];
        const [solids, mesh] = [shapes[i.part_id], preview?.meshes[i.part_id] ?? meshes[i.part_id]];
        return solids || mesh ? [{ id: i.id, solids: solids ?? [], mesh, ...look(i.part_id) }] : [];
      }),
      Date.now() - worked.current < 15_000,
    );
    // Before a run, each piece sits where its record says.
    const recorded: Places = Object.fromEntries(
      project.instances.flatMap((i) =>
        i.place.state === "known" ? [[i.id, { at_mm: i.place.at_mm, turn: i.place.turn }]] : [],
      ),
    );
    view.stand(recorded);
    view.wire(
      project.wires.map((wire) => {
        const end = ({ instance_id, pin_id }: typeof wire.from) => {
          const piece = project.instances.find((i) => i.id === instance_id);
          const pin = project.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === pin_id);
          return { id: instance_id, at: pin?.place?.state === "known" ? pin.place.at_mm : undefined };
        };
        return { from: end(wire.from), to: end(wire.to), via: wireWay(project, wire), colour: wireColour(wire.colour) };
      }),
      Date.now() - worked.current < 15_000,
    );
    // Not known at first: the same pieces can still have the tint of before.
    let touched: string | undefined;
    let last = 0;
    const place = () => {
      const { frame, pace } = store.getState();
      // Time going back is a reset, so the paths of the run before are dropped.
      const seconds = frame?.seconds ?? 0;
      const again = !frame || seconds < last;
      last = seconds;
      view.work(preview || tried ? undefined : frame?.readings);
      if (preview) {
        view.place({ ...recorded, ...preview.places }, false, true);
        view.glow(new Map());
        view.screens(new Map());
        view.touching(new Set());
        touched = "";
        return;
      }
      if (tried) {
        view.place({ ...recorded, ...tried }, false, true);
        view.glow(new Map());
        view.screens(new Map());
        view.touching(new Set());
        touched = "";
        return;
      }
      view.place(frame?.places ?? recorded, Boolean(frame?.moving && pace?.running), again, frame?.driven);
      const lights = new Map(
        Object.entries(frame?.readings ?? {}).flatMap(([id, reading]) =>
          reading.kind === "light" && reading.lit === "yes"
            ? [[id, { colour: reading.colour ?? "#ffd27a", strength: reading.share ?? 1 }] as const]
            : [],
        ),
      );
      view.glow(lights);
      view.screens(
        new Map(
          Object.entries(frame?.readings ?? {}).flatMap(([id, reading]) => {
            const part = project.instances.find((i) => i.id === id)?.part_id;
            const known = project.parts.find((p) => p.id === part);
            if (!known || reading.kind !== "pixels" || !reading.on) return [];
            // Only a screen whose lit area is known. The library's small screen was drawn before parts could say it.
            const lit =
              litArea(known) ??
              (entryOf(known)?.id === "oled-128x64" ? { width: 21.74, height: 10.86, x: 0, y: 2.03 } : undefined);
            return lit ? [[id, { picture: picture(reading), lit }] as const] : [];
          }),
        ),
      );
      view.arena(frame?.arena_mm);
      view.strings(strung(project, frame?.lines, recorded));
      const ids = (frame?.touches ?? []).flatMap((t) => (t.now ? t.pieces : []));
      if (ids.join(" ") === touched) return;
      touched = ids.join(" ");
      view.touching(new Set(ids));
    };
    place();
    return store.onFrame(place);
  }, [view, store, project, shapes, meshes, preview, tried, only]);

  // General asks the AI about what is pressed. CAD shapes and moves it by hand. Who said they do CAD starts there.
  const role = useRoles();
  const [picked_mode, setMode] = useKept<"general" | "cad" | undefined>("how the model is changed", undefined);
  const mode = picked_mode ?? (role("cad") || role("design") ? "cad" : "general");
  const { session, opened } = useProject();
  const canEdit = opened.access.mode === "read_write";
  const [hand, setHand] = useState<"translate" | "rotate">();
  const [tool, setTool] = useState<Tool>();
  /** Where in the picture the last press picked a piece, for the box that asks about it. */
  const [asked, setAsked] = useState<{ id: string; x: number; y: number }>();
  const [chosen] = useChosen(store);
  const [pickedId, setPicked] = usePicked(store);
  useEffect(() => lookingAt(project, pickedId, still), [project, pickedId, still]);
  // Only one thing is under the picture: what is known of a piece, how all of them fit, or files to write.
  const [under, setUnder] = useKept<Under | undefined>("under the model", undefined);
  const [turning, setTurning] = useState(false);
  // Whether the run was opened over a piece that is still picked.
  const [over, setOver] = useState(false);
  const [listed, setListed] = useKept("list of pieces", false);
  // The piece that the pointer or the keyboard is on in the list, lit to show which it is.
  const [hovered, setHovered] = useState<string>();
  const tools = useRef<HTMLDivElement>(null);
  // A press anywhere else puts the list away.
  useEffect(() => {
    if (!listed) return setHovered(undefined);
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && !tools.current?.contains(e.target)) setListed(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [listed, setListed]);
  const runPanel = useRef<HTMLElement>(null);
  // A search for a change can be asked for from the chat, and is shown in the run.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the start of a search opens it.
  useEffect(() => {
    if (!searching) return;
    setUnder({ name: "Run" });
    setOver(true);
  }, [Boolean(searching)]);
  const pick = (id: string | undefined) => {
    setAsked(undefined);
    if (id === undefined) setTool(undefined);
    setPicked(id);
    setOver(false);
    // What the run found comes back when the piece is put down. The other two do not.
    if (id !== undefined && under?.name !== "Run") setUnder(undefined);
  };
  // It may have been taken out of the project since.
  const picked = instances.find((i) => i.id === pickedId);
  const pair = under?.pair;
  const pressed = useRef<{ x: number; y: number }>(undefined);
  /** A stick, button or knob of the run that the mouse has hold of, and where it took it. */
  const held_by = useRef<{ x: number; y: number; part: ReturnType<typeof grab> }>(undefined);
  const [looking, look] = useKept("look into the model", WHOLE);
  const [cut, setCut] = useState<CutAt>();
  // A reset puts them back at 0 s.
  const moved = (state.frame?.seconds ?? 0) > 0 || preview !== undefined || tried !== undefined;
  const { way, section, apart } = looking;
  const spread = way === "apart" && !moved ? apart : 0;
  // After the pieces were placed. `sizes` says that the product has other ones, so the cut is somewhere else.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  useEffect(() => {
    if (!view) return;
    view.explode(spread);
    view.seeThrough(way === "through");
    setCut(view.section(way === "section" ? section : undefined));
  }, [view, way, section, spread, sizes, project, shapes, meshes, preview, only]);
  // A reset ends the run, and what was picked from it.
  const ran = state.frame !== undefined;
  // Joints turned by hand are put back by a run, so that Stop leaves everything as it was drawn.
  useEffect(() => {
    if (!ran) return;
    setPose([]);
    setStill([]);
  }, [ran]);
  /** What the last answer added or moved, lit until the user picks something or puts it away. */
  const fresh = useFresh(project);
  // biome-ignore lint/correctness/useExhaustiveDependencies: new pieces must be lit again.
  useEffect(
    () =>
      // A change that is only looked at is lit alone. Else all that was picked is: in the run, in the fit and here.
      view?.light(
        new Set(
          preview
            ? changedPieces(project, preview)
            : picked || pair || hovered || (ran && chosen.length)
              ? [...(ran ? chosen : []), ...(pair ?? []), ...(picked ? [picked.id] : []), ...(hovered ? [hovered] : [])]
              : fresh.pieces.keys(),
        ),
        // Two that were asked for by name are found among the others.
        !preview && pair !== undefined,
      ),
    [view, chosen, ran, picked?.id, pair, hovered, shapes, meshes, preview, project, only, fresh.pieces],
  );

  const [explain, setExplain] = useExplain(store);
  const arrows = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState(NONE);
  const placed = (id: string) => {
    const piece = instances.find((i) => i.id === id);
    return piece !== undefined && shaped(piece.part_id) && piece.place.state === "known";
  };
  const targets = explain && picked && !preview ? targetsOf(project, picked.id, placed, state.frame?.touches) : [];
  // As text, because the words follow the run ten times a second and the arrows need not be made again.
  const pointed = JSON.stringify(targets);
  useEffect(() => {
    setMissing(NONE);
    const wanted: Target[] = JSON.parse(pointed);
    if (!view || !arrows.current || !wanted.length) return;
    return view.point(arrows.current, wanted, setMissing);
  }, [view, pointed]);

  const handled = hand && mode === "cad" && canEdit && !playing && !preview && !tried ? picked?.id : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: after the pieces are drawn anew they are other objects.
  useEffect(() => {
    view?.handle(handled, hand ?? "translate", (id, pose) => {
      const records = putAt(project, id as Parameters<typeof putAt>[1], { at: pose.at_mm, turn: pose.turn });
      void session.write(records, []);
    });
  }, [view, handled, hand, project, shapes, meshes, only]);

  const press = (event: Parameters<typeof viewKey>[0]) => {
    const to = viewKey(event);
    if (!to || !view) return false;
    switch (to.do) {
      case "turn":
        view.turn(to.angle, to.height);
        break;
      case "look":
        view.look(to.angle, to.height);
        break;
      case "pan":
        view.pan(to.x, to.y);
        break;
      case "zoom":
        view.zoom(to.by);
        break;
      case "frame":
        view.fit(picked && new Set([picked.id]));
        break;
      case "all":
        view.fit();
        break;
      case "through":
        look({ ...looking, way: looking.way === "through" ? "whole" : "through" });
        break;
      case "move":
      case "rotate": {
        if (mode !== "cad" || !canEdit) return false;
        const next = to.do === "move" ? "translate" : "rotate";
        setTool(undefined);
        setHand(hand === next ? undefined : next);
        break;
      }
      case "drop":
        if (hand || tool) {
          setHand(undefined);
          setTool(undefined);
        } else pick(undefined);
    }
    return true;
  };

  // The run needs no picture, so it is played also where none can be drawn.
  const runs = useShown(
    "view3d",
    true,
    ({ run }, confirmed) => {
      if (!run) return;
      // What came of the agent's run is said beside the model.
      setUnder({ name: "Run" });
      setOver(true);
      if (!store.forAgent(run, confirmed)) runs?.hold({ run });
    },
    "run",
  );
  const shown = useShown("view3d", view !== undefined, (show) => {
    if (!view || !shown) return;
    if (show.piece) pick(show.piece);
    if (show.joints) setWanted(Object.entries(show.joints).map(([joint, to]) => [joint, to ?? 0]));
    const { cut, explode } = show;
    if (cut) {
      const section = { across: cut.across, share: cut.at / 100, other: cut.other_side === true };
      look((now) => ({ ...now, way: "section", section }));
    } else if (explode !== undefined) {
      look((now) => ({
        ...now,
        way: explode > 0 ? "apart" : "whole",
        apart: explode > 0 ? explode / 100 : now.apart,
      }));
    }
    moveCamera(view, show, shown.interrupted());
  });

  const name = (id: string) => project.instances.find((i) => i.id === id)?.name ?? id;
  const clashes = (preview || tried ? [] : (state.frame?.touches ?? []))
    .filter((t) => t.now)
    .map((t) => t.pieces.map(name).join(" touches "));

  const unsure = new Set(state.frame?.contact_unsure);
  const drawn = instances.filter((i) => shaped(i.part_id) && i.place.state === "known").length;
  // The picture on this project's card: the whole product, not cut open and not the printable parts alone.
  const { folder } = useProject().opened;
  const asMade = looking.way === "whole" && !only;
  useEffect(() => {
    if (!view || !asMade || drawn === 0) return;
    let taken = 0;
    const stop = view.onDrawn(() => {
      if (!canvas.current || Date.now() - taken < 2000) return;
      taken = Date.now();
      keepPicture(folder, canvas.current);
    });
    // It may have been drawn before this began to watch.
    view.draw();
    return stop;
  }, [view, folder, asMade, drawn]);

  // A part can be written to a file before it has a place, and files that were written can be looked up.
  const filed = exportsOf(project).length > 0 || project.parts.some((p) => exactOf(project, p.id));

  // Whether what the run found is what stands beside the model.
  const running = under?.name === "Run" && (picked === undefined || over);
  const open = (name: Under["name"]) => {
    const closing = name === "Run" ? running : under?.name === name;
    setOver(true);
    // The problems can be read with a piece still lit. The other two are about other pieces.
    if (name !== "Run") setPicked(undefined);
    setUnder(closing ? undefined : { name });
    // Only one thing is beside or over the model at a time.
    if (!closing) setListed(false);
    if (name === "Run" && !closing) requestAnimationFrame(() => runPanel.current?.focus({ preventScroll: true }));
  };

  const cadTools = mode === "cad" && canEdit && !playing;

  return (
    <div className="@container h-full min-h-0">
      <div className="grid h-full min-h-0 content-start gap-2 overflow-auto @2xl:grid-cols-[minmax(0,1fr)_auto] @2xl:grid-rows-[minmax(0,1fr)_auto] @2xl:overflow-hidden">
        <div className="flex flex-col gap-2 @2xl:col-start-1 @2xl:row-start-1 @2xl:min-h-0">
          {cadTools && (
            <CadBar
              picked={picked !== undefined}
              tool={tool}
              setTool={setTool}
              hand={hand}
              setHand={setHand}
              fallback={null}
            />
          )}
          <div
            data-show="model"
            className="@container relative h-[24rem] shrink-0 overflow-hidden rounded-2xl bg-background @2xl:h-auto @2xl:min-h-0 @2xl:flex-1 @2xl:shrink"
          >
            <canvas
              key={up}
              ref={canvas}
              tabIndex={0}
              role="img"
              aria-label={`3D view of ${drawn} of ${instances.length} pieces. Arrow keys turn it, plus and minus zoom, F frames the picked piece. Dragging a piece on a joint moves it. Pick a piece in the list of pieces.`}
              className="absolute inset-0 size-full touch-none"
              onKeyDown={(e) => {
                if (press(e)) e.preventDefault();
              }}
              onPointerDown={(e) => {
                if (view?.holding()) return;
                // The middle button would otherwise start the page scrolling by itself.
                if (e.button === 1) e.preventDefault();
                e.currentTarget.focus({ preventScroll: true });
                e.currentTarget.setPointerCapture(e.pointerId);
                // With Shift the view slides, and nothing is picked or dragged.
                const plain = e.button === 0 && !e.shiftKey;
                pressed.current = plain ? { x: e.clientX, y: e.clientY } : undefined;
                const { left, top } = e.currentTarget.getBoundingClientRect();
                const [x, y] = [e.clientX - left, e.clientY - top];
                // In a run, what a person works is taken hold of. With Alt the view turns.
                const worked = plain && !e.altKey && playing && !preview ? view?.at(x, y) : undefined;
                const control = worked ? controlOf(project, worked) : undefined;
                if (view && worked && control) {
                  pressed.current = undefined;
                  const reading = store.getState().frame?.readings[worked as keyof object];
                  const part = grab(store, control, worked as InstanceId, reading, view.axes(worked));
                  held_by.current = { x, y, part };
                  return;
                }
                // With Alt the view turns, also over a piece that could be dragged.
                const range = plain && !e.altKey ? jointAt(x, y) : undefined;
                const at = pose.find((p) => p.joint_id === range?.joint.id)?.position ?? 0;
                drag.current = range && { joint: range.joint.id, x, y, to: at };
              }}
              onPointerUp={(e) => {
                if (held_by.current) {
                  held_by.current.part.end();
                  held_by.current = undefined;
                  return;
                }
                const from = pressed.current;
                pressed.current = undefined;
                if (drag.current) {
                  drag.current = undefined;
                  setStill(pose);
                } else if (!from) view?.settle();
                if (!from) return;
                const { left, top } = e.currentTarget.getBoundingClientRect();
                const [x, y] = [e.clientX - left, e.clientY - top];
                const id = view?.at(x, y);
                pick(id);
                if (id && mode === "general" && !playing && !preview) setAsked({ id, x, y });
              }}
              onPointerCancel={() => {
                held_by.current?.part.end(true);
                held_by.current = undefined;
                pressed.current = undefined;
                drag.current = undefined;
              }}
              onPointerMove={(e) => {
                // A handle that is dragged must not turn the view as well.
                if (view?.holding()) return;
                const worked = held_by.current;
                if (worked) {
                  const { left, top } = e.currentTarget.getBoundingClientRect();
                  worked.part.move(e.clientX - left - worked.x, e.clientY - top - worked.y);
                  return;
                }
                const from = pressed.current;
                if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > STILL) pressed.current = undefined;
                const held = drag.current;
                if (held) {
                  if (from) return;
                  const { left, top } = e.currentTarget.getBoundingClientRect();
                  const to = { x: e.clientX - left, y: e.clientY - top };
                  const range = ranges.find((r) => r.joint.id === held.joint);
                  if (!range) return;
                  const next = held.to + dragged(held.joint, held, to);
                  // Kept within the free way, so that coming back takes effect at once.
                  Object.assign(held, to, { to: Math.min(range.free[1], Math.max(range.free[0], next)) });
                  jointTo(held.joint, held.to);
                  return;
                }
                // Left turns, right slides, middle turns. Shift makes left and middle slide.
                if (e.buttons === 2 || (e.shiftKey && (e.buttons === 1 || e.buttons === 4))) {
                  view?.pan(e.movementX, e.movementY);
                } else if (e.buttons === 1 || e.buttons === 4) view?.turn(-e.movementX * 0.01, e.movementY * 0.01);
              }}
              onWheel={(e) => view?.zoom(e.deltaY > 0 ? 1.1 : 0.9)}
              onContextMenu={(e) => e.preventDefault()}
              onDoubleClick={(e) => {
                const { left, top } = e.currentTarget.getBoundingClientRect();
                const id = view?.at(e.clientX - left, e.clientY - top);
                setAsked(undefined);
                view?.fit(id ? new Set([id]) : undefined);
              }}
              onAuxClick={(e) => {
                if (e.button === 1 && e.detail === 2) view?.fit();
              }}
            />
            <div
              ref={labels}
              aria-hidden="true"
              className="view-labels pointer-events-none absolute inset-0 overflow-hidden"
            />
            <div
              ref={arrows}
              aria-hidden="true"
              className="view-arrows pointer-events-none absolute inset-0 overflow-hidden"
            />
            {/* Gravity points down the screen, as the camera is always upright. */}
            {drawn > 0 && (
              <svg
                aria-hidden="true"
                viewBox="0 0 24 40"
                className="pointer-events-none absolute right-2 bottom-2 h-10 w-6"
              >
                <Vector from={[6, 2]} to={[6, 32]} label="g" />
              </svg>
            )}
            {/* With the tools for hand work out, the list of pieces has the left side. */}
            {!cadTools && !playing && !preview && ranges.length > 0 && (
              <Joints
                project={project}
                ranges={ranges}
                open={unchecked}
                pose={pose}
                move={jointTo}
                letGo={() => setStill(pose)}
                reset={() => {
                  setPose([]);
                  setStill([]);
                }}
              />
            )}
            {view && !failed && !lost && <Builders view={view} project={project} />}
            {view && feed && !failed && !lost && <Cursors feed={feed} view={view} project={project} />}
            {!only && !failed && !lost && (
              <CameraView store={store} project={project} held={preview?.places ?? tried} />
            )}

            {/* The product's app stands aside while the parts are laid out, or it covers them. */}
            {only && <span data-prints hidden />}
            {onBed && <PrintBed project={project} pieces={made} meshes={meshes} />}

            {/* Before the tools, so that they are drawn over it. */}
            {asked && asked.id === picked?.id && mode === "general" && (
              <AskBox key={asked.id} piece={picked} x={asked.x} y={asked.y} close={() => setAsked(undefined)} />
            )}

            <div className="pointer-events-none absolute top-2 right-2 left-2 flex flex-wrap items-start justify-between gap-2">
              <div className="grid min-w-0 justify-items-start gap-1.5 [&>:not(div:first-child)]:max-w-72">
                <div className="flex flex-wrap items-start gap-1">
                  <fieldset className="pointer-events-auto flex w-fit gap-0.5 rounded-full bg-card p-0.5">
                    <legend className="sr-only">How you change it</legend>
                    {(
                      [
                        ["general", "General", "Press a piece and say what to change"],
                        ["cad", "CAD", "Move, turn and shape pieces by hand"],
                      ] as const
                    ).map(([id, name, does]) => (
                      <Button
                        key={id}
                        size="sm"
                        variant="ghost"
                        className={TOOL}
                        aria-pressed={mode === id}
                        title={does}
                        onClick={() => {
                          setMode(id);
                          setAsked(undefined);
                        }}
                      >
                        {name}
                      </Button>
                    ))}
                  </fieldset>
                  {made.length > 0 && (
                    <fieldset className="pointer-events-auto flex w-fit gap-0.5 rounded-full bg-card p-0.5">
                      <legend className="sr-only">Pieces shown</legend>
                      {SETS.filter(([id]) => both || id !== "printable").map(([id, name, Icon]) => (
                        <Button
                          key={id}
                          size="sm"
                          variant="ghost"
                          className={TOOL}
                          title={name}
                          aria-pressed={id === (onBed ? "bed" : only ? "printable" : "all")}
                          onClick={() => {
                            chooseSet(id);
                            // One of two that were looked for may not be in this set.
                            if (pair) setUnder({ name: "Check fit" });
                          }}
                        >
                          <Icon aria-hidden />
                          <span className="@max-4xl:sr-only">{name}</span>
                        </Button>
                      ))}
                    </fieldset>
                  )}
                </div>
                {only && !onBed && (
                  <p className="w-fit rounded-lg bg-card px-2 py-1 text-xs text-muted-foreground">
                    Only the {made.length === 1 ? "part" : `${made.length} parts`} to print.{" "}
                    {project.instances.length - made.length === 1
                      ? "1 other piece is hidden."
                      : `${project.instances.length - made.length} other pieces are hidden.`}
                  </p>
                )}
                <Status tone="info">Simulation, not the real thing</Status>
                {/* What is plainly so is not written out: only who cannot see the picture is told. */}
                <span
                  className={
                    preview || tried || state.frame || spread > 0 || cut
                      ? "text-xs text-muted-foreground"
                      : state.earlier
                        ? "text-xs text-status-warn"
                        : "sr-only"
                  }
                >
                  {preview
                    ? `As it would be at the start. Not applied: ${preview.fix.text}`
                    : tried
                      ? held
                        ? "Only to see how it would move. Nothing is changed."
                        : "Nothing is saved."
                      : state.frame
                        ? `At ${state.frame.seconds.toFixed(2)} s of the run.`
                        : spread > 0
                          ? "The pieces are moved apart to show them. This is not how they go together."
                          : state.earlier
                            ? "The design changed after the last run. Run it again."
                            : state.simulation && resultOf(project, state.simulation)
                              ? "Shown as designed. A result of an earlier run is saved, under Results."
                              : "Shown as designed. Nothing has run yet."}
                  {cut && ` ${cutText(cut)}`}
                </span>
                {/* The picture draws these sizes on the product, so here they are only for who cannot see it. */}
                {sizes && (
                  <p className="sr-only">
                    {drawn < project.instances.length ? "The pieces drawn are" : "The product is"} {sizes}.
                  </p>
                )}
                {fresh.pieces.size > 0 && !preview && (
                  <p role="status" className="pointer-events-auto flex items-center gap-1">
                    <Status tone="info">{freshText(fresh.pieces)}</Status>
                    <Button variant="ghost" size="sm" className={TOOL} onClick={fresh.putAway}>
                      Got it
                    </Button>
                  </p>
                )}
                {/* Named in words too, so that the tint is not the only sign. */}
                <div role="status" className="grid justify-items-start gap-1">
                  {clashes.map((text) => (
                    <Status key={text} tone="clash">
                      {text}
                    </Status>
                  ))}
                </div>
                {undrawn && <Undrawn gaps={undrawn} />}
                {cadTools && <CadBrowser pieces={instances} picked={picked} pick={pick} fallback={null} />}
              </div>
              {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape puts the list away. */}
              <div
                ref={tools}
                className="ml-auto grid min-w-0 flex-1 basis-40 content-start justify-items-end gap-1.5"
                onKeyDown={(e) => e.key === "Escape" && setListed(false)}
              >
                <div className="flex flex-wrap justify-end gap-1">
                  <div className="pointer-events-auto flex flex-wrap justify-end gap-0.5 rounded-3xl bg-card p-0.5 empty:hidden">
                    {project.instances.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className={TOOL}
                        aria-expanded={listed}
                        onClick={() => {
                          setListed(!listed);
                          // The list and a popover would lie on each other.
                          if (!listed && under && under.name !== "Run") setUnder(undefined);
                        }}
                      >
                        <BoxesIcon aria-hidden />
                        <span className="@max-2xl:sr-only">Pieces</span>
                        <span className="text-muted-foreground">{instances.length}</span>
                      </Button>
                    )}
                    {/* These work with the shapes themselves, so they need no picture. */}
                    {(
                      [
                        ["Check fit", RulerIcon],
                        ["Export", DownloadIcon],
                      ] as const
                    )
                      .filter(([name]) => drawn > 0 || (name === "Export" && filed))
                      .map(([name, Icon]) => (
                        <Popover
                          key={name}
                          open={under?.name === name}
                          // It stays while the model is turned and looked at: only Escape, Close or its button.
                          onOpenChange={(_, event) => {
                            if (event.reason === "outside-press" || event.reason === "focus-out") event.cancel();
                            else open(name);
                          }}
                        >
                          <PopoverTrigger render={<Button variant="ghost" size="sm" className={TOOL} />} title={name}>
                            <Icon aria-hidden />
                            {/* A narrow view keeps one row of controls. The name is still read out. */}
                            <span className="@max-2xl:sr-only">{name}</span>
                          </PopoverTrigger>
                          <PopoverContent
                            align="end"
                            aria-label={name}
                            className="max-h-(--available-height) w-80 overflow-auto p-3"
                          >
                            {name === "Export" ? (
                              <ExportPanel
                                close={() => setUnder(undefined)}
                                fallback={
                                  <UnderSkeleton
                                    title="Export"
                                    about="Writes a file of a part or of the whole product."
                                  />
                                }
                              />
                            ) : (
                              <FitPanel
                                shown={pair}
                                show={(pair) => {
                                  // Both must be in the picture to be found there.
                                  if (pair?.some((id) => !instances.some((i) => i.id === id))) chooseSet("all");
                                  setUnder({ name: "Check fit", pair });
                                }}
                                close={() => setUnder(undefined)}
                                fallback={
                                  <UnderSkeleton
                                    title="How the pieces fit"
                                    about="Compares the exact shapes of the pieces where they are placed, and says which overlap, which touch and how far apart the rest are."
                                  />
                                }
                              />
                            )}
                          </PopoverContent>
                        </Popover>
                      ))}
                    <OpenIn menu />
                  </div>
                </div>
                {cadTools && tool && picked && (
                  <CadDialog
                    key={`${picked.id} ${tool}`}
                    piece={picked}
                    meshes={meshes}
                    tool={tool}
                    close={() => setTool(undefined)}
                    fallback={null}
                  />
                )}
                {project.instances.length > 0 && (
                  <div hidden={!listed} className="pointer-events-auto w-44 rounded-2xl bg-card p-1">
                    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a list that scrolls must be reachable by keyboard. */}
                    <ul aria-label="Pieces" className="max-h-[50cqh] overflow-auto" tabIndex={0}>
                      {instances.map((i) => {
                        const what = !shaped(i.part_id)
                          ? (state.unread[i.part_id] ?? "no 3D shape yet")
                          : i.place.state !== "known"
                            ? "not placed yet"
                            : failed || lost
                              ? "placed"
                              : "drawn";
                        const unchecked = unsure.has(i.id);
                        const swatch = what === "drawn" ? view?.swatch(i.id) : undefined;
                        return (
                          <li
                            key={i.id}
                            className="flex flex-wrap items-center gap-x-1.5 px-2"
                            onPointerEnter={() => setHovered(i.id)}
                            onPointerLeave={() => setHovered(undefined)}
                            onFocus={() => setHovered(i.id)}
                            onBlur={() => setHovered(undefined)}
                          >
                            {/* The colour it has in the picture. A ring says that it is not in it. */}
                            <span
                              aria-hidden="true"
                              className={`size-2.5 shrink-0 rounded-full ${swatch ? "" : "border border-muted-foreground"}`}
                              style={{ background: swatch }}
                            />
                            <button
                              type="button"
                              aria-pressed={i.id === picked?.id}
                              // A piece that is not in the picture is greyed, and why is said to who points at it.
                              title={what === "drawn" ? undefined : what}
                              className={`min-h-6 min-w-0 flex-1 cursor-pointer truncate rounded-sm px-1 text-left underline-offset-4 hover:underline aria-pressed:bg-status-info-soft aria-pressed:font-medium aria-pressed:text-status-info ${what === "drawn" ? "" : "text-muted-foreground"}`}
                              onClick={() => {
                                // The press has said which one, so pointing at it lights nothing more.
                                setHovered(undefined);
                                pick(i.id === picked?.id ? undefined : i.id);
                              }}
                            >
                              {i.name}
                              {fresh.pieces.has(i.id) && (
                                <span className="ml-1.5 text-xs text-status-info">{fresh.pieces.get(i.id)}</span>
                              )}
                            </button>
                            {/* A file that could not be read is the one reason that is also shown. */}
                            <span
                              className={
                                state.unread[i.part_id] ? "basis-full pl-5 text-xs text-muted-foreground" : "sr-only"
                              }
                            >
                              {what}
                              {unchecked && ", contact not checked"}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            {/* The card of what is left out says it already, and the two would lie on each other. */}
            {(failed || lost || (drawn === 0 && !undrawn)) && (
              <p className="pointer-events-none absolute inset-0 m-auto h-fit max-w-md p-3 text-center text-muted-foreground">
                {failed
                  ? "This computer cannot draw the 3D view. The pieces are in the list."
                  : lost
                    ? "The computer took the graphics away. The view is drawn again when they are back."
                    : project.parts.length === 0
                      ? working
                        ? "Designing it. The shape shows here as soon as there is one."
                        : "Nothing to draw yet. Say in the chat what you want to make."
                      : "Nothing to draw: no placed piece has a 3D shape yet. Open a CAD file or make a part in Parts."}
              </p>
            )}

            <div className="pointer-events-none absolute right-12 bottom-2 left-2 grid justify-items-center gap-1.5">
              {!failed && drawn > 0 && looking.way !== "whole" && (
                <div className="pointer-events-auto w-full max-w-xl rounded-2xl bg-card p-2">
                  <LookSettings looking={looking} change={look} cut={cut} running={moved} />
                </div>
              )}
            </div>
            {!failed && drawn > 0 && (
              <div className="pointer-events-none absolute right-2 bottom-14 flex items-end gap-1.5">
                {turning && (
                  <fieldset className="pointer-events-auto flex gap-0.5 rounded-full bg-card p-1">
                    <legend className="sr-only">Move the 3D view</legend>
                    {MOVES.map(([name, key, Icon]) => (
                      <Button
                        key={key}
                        variant="ghost"
                        size="icon-sm"
                        aria-label={name}
                        title={name}
                        onClick={() => press({ key })}
                      >
                        <Icon aria-hidden />
                      </Button>
                    ))}
                  </fieldset>
                )}
                <div className="pointer-events-auto grid gap-0.5 rounded-full bg-card p-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={TOOL}
                    aria-label="Turn and zoom"
                    title="Turn and zoom"
                    aria-expanded={turning}
                    onClick={() => setTurning(!turning)}
                  >
                    <Move3dIcon aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={TOOL}
                    aria-label="Show all"
                    title="Show all (Home)"
                    onClick={() => view?.fit()}
                  >
                    <MaximizeIcon aria-hidden />
                  </Button>
                  <Ways looking={looking} change={look} />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={TOOL}
                    aria-label="See through"
                    title="See through"
                    aria-pressed={looking.way === "through"}
                    onClick={() => look({ ...looking, way: looking.way === "through" ? "whole" : "through" })}
                  >
                    <EyeIcon aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={TOOL}
                    aria-label="Explode"
                    title="Explode"
                    aria-pressed={looking.way === "apart"}
                    onClick={() => look({ ...looking, way: looking.way === "apart" ? "whole" : "apart" })}
                  >
                    <Layers aria-hidden />
                  </Button>
                </div>
              </div>
            )}
            {/* Changes one pixel while parts move, so that macOS keeps full speed (decision 0001). */}
            <div ref={pixel} aria-hidden="true" className="pointer-events-none absolute right-0 bottom-0 size-px" />
          </div>
        </div>

        {/* Its children take their own places in the grid. */}
        <section id="panel-run" ref={runPanel} tabIndex={-1} aria-label="Run" className="contents">
          {run({ open: running, toggle: () => open("Run") })}
        </section>
        <div
          hidden={running || picked === undefined || cadTools}
          className="flex flex-col gap-3 rounded-2xl bg-card p-3 @2xl:col-start-2 @2xl:row-span-2 @2xl:row-start-1 @2xl:min-h-0 @2xl:w-72 @2xl:overflow-auto"
        >
          {picked && !running && !cadTools && (
            <Picked
              pose={pose}
              key={picked.id}
              piece={picked}
              meshes={meshes}
              show={setTried}
              close={() => pick(undefined)}
              fallback={<p className="text-muted-foreground">Loading {picked.name}…</p>}
            >
              <Button
                variant={explain ? "secondary" : "outline"}
                size="sm"
                className="justify-self-start"
                aria-pressed={explain}
                onClick={() => setExplain(!explain)}
              >
                {explain ? <CheckIcon aria-hidden /> : <CircleHelpIcon aria-hidden />}
                Explain
              </Button>
              {explain && (
                <Explanation
                  project={project}
                  piece={picked}
                  shaped={shaped(picked.part_id)}
                  frame={state.frame}
                  arrows={missingWords(targets, missing, way === "section")}
                />
              )}
            </Picked>
          )}
        </div>
      </div>
    </div>
  );
}

/** A rubber band's tan, a string's off-white and a spring's steel. */
const LINE_COLOURS: Record<string, number> = { "rubber-band": 0xc98f4e, string: 0xd9d4c7, spring: 0x9aa3af };

/** The way each band, string and spring runs: as the run has it, and before a run between the recorded places. */
function strung(project: Project, now: Frame["lines"], places: Places) {
  return project.instances.flatMap(({ id, part_id, strung: line }) => {
    if (!line) return [];
    const kind = project.parts.find((p) => p.id === part_id)?.twin_model ?? "";
    const points =
      now?.[id]?.points ??
      line.path.flatMap(({ instance_id, at_mm }) => {
        const place = places[instance_id];
        return place ? [add(place.at_mm, turnBy(place.turn, at_mm))] : [];
      });
    return [{ points, colour: LINE_COLOURS[kind] ?? 0x9aa3af }];
  });
}
