import { Collapsible } from "@base-ui/react/collapsible";
import { Button } from "@openform/ui";
import { AppWindow as AppWindowIcon, ChevronDown } from "@openform/ui/icons";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AsciiSpinner } from "@/components/affectui/ascii";
import { useProject } from "../context";
import { OpenApp, QrCode } from "../preview/Preview";
import { visible } from "../sessions/visible";
import type { TwinStore } from "./store";

/** release: sent on letting go, which makes it a button that is held. keys: that work it too, in lower case. */
export type Control = { label: string; send: string; release?: string; keys?: string[]; main?: boolean };

/** The buttons of a project's own page that send text to its board, which is how the examples' apps steer. */
export function controlsOf(page: string): Control[] {
  return [...page.matchAll(/<button\b([^>]*\bdata-send="[^"<>&]+"[^>]*)>([^<>&]+)<\/button>/g)].map(
    ([, tag, label]) => {
      const of = (name: string) => tag?.match(new RegExp(`\\bdata-${name}="([^"<>&]+)"`))?.[1];
      const [release, keys] = [of("release"), of("keys")?.toLowerCase().split(" ")];
      return {
        send: of("send") as string,
        label: (label as string).trim(),
        ...(release && { release }),
        ...(keys && { keys }),
        ...(/\sdata-main(?![\w-])/.test(tag as string) && { main: true }),
      };
    },
  );
}

/** Up to this many buttons are all shown. A product can have dozens, and the card is not its app. */
const FEW = 6;

/** The buttons that are shown at once, and the ones behind "more": those the page marks data-main come first. */
export function split(controls: Control[]): [Control[], Control[]] {
  if (controls.length <= FEW) return [controls, []];
  const marked = controls.filter((c) => c.main).slice(0, FEW);
  const shown = marked.length ? marked : controls.slice(0, 4);
  return [shown, controls.filter((c) => !shown.includes(c))];
}

/** A key pressed while someone writes is theirs. */
const writing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) ||
    target.closest("[role=combobox], [role=listbox]") !== null);

/** A joystick of such a page. `keys` work it: up, left, down, right. Each push sends a letter, and `rest` lets go. */
export type Stick = {
  name: string;
  keys: string;
  up: string;
  left: string;
  down: string;
  right: string;
  rest: string;
  /** What its keys move, for a person. Empty when the page does not say. */
  does: string;
};

export function sticksOf(page: string): Stick[] {
  return [...page.matchAll(/<div\b[^>]*\bdata-stick="[^"<>&]+"[^>]*>/g)].map(([tag]) => {
    const read = (key: string) => tag.match(new RegExp(`\\bdata-${key}="([^"<>&]*)"`))?.[1] ?? "";
    const keys = ["stick", "keys", "up", "left", "down", "right", "rest", "does"] as const;
    const [name, ...rest] = keys.map(read);
    const [k, up, left, down, right, let_go, does] = rest as [string, string, string, string, string, string, string];
    return { name: name as string, keys: k, up, left, down, right, rest: let_go, does };
  });
}

type Way = -1 | 0 | 1;

/** One joystick: held with the mouse or with its four keys, and back in the middle when let go. */
function Joystick({
  stick,
  send,
  tilt,
}: {
  stick: Stick;
  send: (text: string) => void;
  /** Where the stick now is, across and down. */
  tilt: (at: [Way, Way]) => void;
}) {
  const [at, setAt] = useState<[Way, Way]>([0, 0]);
  const pad = useRef<HTMLFieldSetElement>(null);
  const held = useRef({ keys: new Set<string>(), mouse: [0, 0] as [Way, Way], at: [0, 0] as [Way, Way] });
  const move = useEffectEvent(() => {
    const { keys, mouse, at: was } = held.current;
    const [up, left, down, right] = stick.keys
      .toLowerCase()
      .split(" ")
      .map((key) => (keys.has(key) ? 1 : 0)) as [number, number, number, number];
    const to: [Way, Way] = [(right - left || mouse[0]) as Way, (down - up || mouse[1]) as Way];
    const [restY, restX] = stick.rest.split(" ") as [string, string];
    if (to[0] !== was[0]) send(to[0] < 0 ? stick.left : to[0] > 0 ? stick.right : restX);
    if (to[1] !== was[1]) send(to[1] < 0 ? stick.up : to[1] > 0 ? stick.down : restY);
    if (to[0] !== was[0] || to[1] !== was[1]) tilt(to);
    held.current.at = to;
    setAt(to);
  });
  const letGo = useEffectEvent(() => {
    held.current.keys.clear();
    held.current.mouse = [0, 0];
    move();
  });
  useEffect(() => {
    // Whether the focus was brought where it is with Tab. A tab that was clicked shows a focus ring too
    // once any key is pressed, and its arrows are still the stick's.
    let tabbed = false;
    const pressed = () => {
      tabbed = false;
    };
    const key = (e: KeyboardEvent, down: boolean) => {
      if (down && e.key === "Tab") tabbed = true;
      const name = e.key.toLowerCase();
      if (!stick.keys.toLowerCase().split(" ").includes(name)) return;
      if (!down) {
        if (held.current.keys.delete(name)) move();
        return;
      }
      const to = e.target as HTMLElement;
      // The keys work while the card is folded, and not while its view is away.
      const card = pad.current?.closest("[role=toolbar]");
      if (e.ctrlKey || e.metaKey || e.altKey || !card?.checkVisibility()) return;
      // Keys typed into a box are text. Arrows are also how a keyboard user moves along what they are on.
      if (
        to.isContentEditable ||
        to.closest("input, textarea, select, [role=slider], [role=menu], [role=combobox], [role=listbox]")
      )
        return;
      if (name.startsWith("arrow") && tabbed && to.matches(":focus-visible")) return;
      e.stopPropagation();
      e.preventDefault();
      held.current.keys.add(name);
      move();
    };
    const down = (e: KeyboardEvent) => key(e, true);
    const up = (e: KeyboardEvent) => key(e, false);
    const away = () => letGo();
    // Before the views' own keys.
    addEventListener("keydown", down, true);
    addEventListener("keyup", up);
    addEventListener("blur", away);
    addEventListener("pointerdown", pressed, true);
    return () => {
      removeEventListener("keydown", down, true);
      removeEventListener("keyup", up);
      removeEventListener("blur", away);
      removeEventListener("pointerdown", pressed, true);
    };
  }, [stick.keys]);

  const drag = (e: ReactPointerEvent<HTMLFieldSetElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const box = e.currentTarget.getBoundingClientRect();
    const way = (off: number) => (Math.abs(off) > box.width / 6 ? Math.sign(off) : 0) as Way;
    held.current.mouse = [way(e.clientX - box.left - box.width / 2), way(e.clientY - box.top - box.height / 2)];
    move();
  };
  const letters = stick.keys.startsWith("Arrow") ? "Arrow keys" : stick.keys.replaceAll(" ", "").toUpperCase();
  return (
    <div className="grid justify-items-center gap-1">
      <fieldset
        ref={pad}
        aria-label={`${stick.name}, ${letters}`}
        data-way={at.join(" ")}
        className="relative m-0 size-20 border-0 p-0 cursor-pointer touch-none rounded-full bg-muted"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(e);
        }}
        onPointerMove={drag}
        onLostPointerCapture={() => {
          held.current.mouse = [0, 0];
          move();
        }}
      >
        <span
          className="absolute inset-6 rounded-full bg-primary"
          style={{ translate: `${at[0] * 1.25}rem ${at[1] * 1.25}rem` }}
        />
      </fieldset>
      <span className="text-xs text-muted-foreground">{letters}</span>
      {stick.does && <span className="max-w-36 text-center text-xs text-muted-foreground">{visible(stick.does)}</span>}
    </div>
  );
}

/** A product's app inside the simulation: its buttons, sent to the simulated board. The run starts by itself. */
export function AppControls({ store }: { store: TwinStore }) {
  const { session, opened } = useProject();
  const app = useContext(OpenApp);
  const [controls, setControls] = useState<Control[]>([]);
  const [sticks, setSticks] = useState<Stick[]>([]);
  // Sent in the order they were made: a letting go that overtook its push would leave a joint running.
  const queue = useRef(Promise.resolve());
  const waiting = useRef(0);
  const id = opened.project.manifest.id;
  // The run that is chosen, which is the one that starts.
  const { simulation, opening, frame } = useSyncExternalStore(store.subscribe, store.getState);
  const [sent, setSent] = useState<string>();
  const [more, setMore] = useState(false);

  useEffect(() => {
    let gone = false;
    const read = () =>
      void session
        .ask({ command: "read_file", args: { project_id: id, path: "app/index.html" } })
        .then((reply) => {
          if (gone) return;
          // A project with no app has no controls.
          const page = reply.result === "done" && reply.answer.answer === "project_file" ? reply.answer.value.text : "";
          const next = controlsOf(page ?? "");
          setControls((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
          const pads = sticksOf(page ?? "");
          setSticks((before) => (JSON.stringify(before) === JSON.stringify(pads) ? before : pads));
        })
        .catch(() => {});
    read();
    // An agent or the user may change the page at any time, and no event says so.
    const timer = setInterval(() => document.visibilityState === "visible" && read(), 3000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [session, id]);

  // Once, and only when nothing has run: a run that the user paused stays paused.
  const begin = useEffectEvent(() => {
    const { frame, opening, pace } = store.getState();
    if (frame || opening || pace?.running) return;
    void store.takeOver();
  });
  const board = simulation?.boards[0]?.instance_id;
  const ready = (controls.length > 0 || sticks.length > 0) && board !== undefined;
  useEffect(() => {
    if (ready) begin();
  }, [ready]);

  const send = (text: string) => {
    waiting.current += 1;
    queue.current = queue.current.then(async () => {
      await store.takeOver();
      store.say(board as string, text);
      setSent(text);
      setTimeout(() => setSent((now) => (now === text ? undefined : now)), 400);
      waiting.current -= 1;
    });
  };
  // The stick of the same name in the model leans as this one is held, so that the two line up.
  const tilt = (name: string, [across, down]: [Way, Way]) => {
    const part = opened.project.instances.find((i) => i.name === name)?.id;
    if (!part) return;
    // After the letters that were sent with it, by when the run has started.
    queue.current = queue.current.then(() => {
      void store.act({ input: "dial", instance_id: part, axis: "x", share: (1 + across) / 2 });
      void store.act({ input: "dial", instance_id: part, axis: "y", share: (1 - down) / 2 });
    });
  };
  // Space is the press of the stick, as on the page itself. On a button, Space presses that button.
  const space = useEffectEvent((e: KeyboardEvent) => {
    const p = controls.find((c) => c.send === "p");
    if (e.key !== " " || e.repeat || e.target !== document.body || sticks.length === 0 || !p) return;
    e.preventDefault();
    send(p.send);
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => space(e);
    addEventListener("keydown", down);
    return () => removeEventListener("keydown", down);
  }, []);
  // Letting go of a stick must not start a run that was stopped, but must follow a push that is on its way.
  const steer = (text: string) => {
    if (
      waiting.current === 0 &&
      !store.getState().pace?.running &&
      (sticks.some((s) => s.rest.split(" ").includes(text)) || controls.some((c) => c.release === text))
    )
      return;
    send(text);
  };
  const held = useRef(new Set<Control>());
  const press = (c: Control) => {
    if (c.release !== undefined) held.current.add(c);
    send(c.send);
  };
  const letGo = (c: Control) => {
    if (c.release !== undefined && held.current.delete(c)) steer(c.release);
  };
  const key = useEffectEvent((e: KeyboardEvent) => {
    const down = e.type === "keydown";
    if (down && (writing(e.target) || e.ctrlKey || e.metaKey || e.altKey)) return;
    const name = e.key.toLowerCase();
    const control = ready && controls.find((c) => c.keys?.includes(name));
    if (!control) return;
    e.preventDefault();
    if (!down) letGo(control);
    else if (!e.repeat) press(control);
  });
  const letAllGo = useEffectEvent(() => {
    for (const c of held.current) letGo(c);
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => key(e);
    const away = () => letAllGo();
    window.addEventListener("keydown", on);
    window.addEventListener("keyup", on);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("keydown", on);
      window.removeEventListener("keyup", on);
      window.removeEventListener("blur", away);
    };
  }, []);

  if (!ready) return null;
  const [shown, rest] = split(controls);
  const button = (c: Control) => (
    <Button
      key={c.send}
      variant={sent === c.send ? "default" : "secondary"}
      className="flex-1 rounded-full transition-transform active:scale-95 motion-reduce:transition-none"
      // A press while the run is opening would be lost.
      disabled={opening}
      title={c.keys && `Keys: ${c.keys.join(", ")}`}
      // A held button is worked by the pointer, or by Space and Enter.
      {...(c.release === undefined
        ? { onClick: () => press(c) }
        : {
            onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              press(c);
            },
            onLostPointerCapture: () => letGo(c),
            onKeyDown: (e: ReactKeyboardEvent) => !e.repeat && (e.key === " " || e.key === "Enter") && press(c),
            onKeyUp: () => letGo(c),
          })}
    >
      {c.label}
    </Button>
  );
  // The last whole line that the board wrote, which is how a press is seen to have arrived.
  const heard = frame?.serial.text.split("\n").slice(0, -1).pop()?.trim();
  return (
    // Folded until asked for. The button stays at the foot, and the card grows up from it.
    <Collapsible.Root
      role="toolbar"
      aria-label="The product's app"
      className="absolute bottom-full left-1/2 mb-2 flex w-max max-w-full -translate-x-1/2 flex-col rounded-3xl bg-card p-1 shadow-lg [body:has([data-prints])_&]:hidden"
    >
      {/* Kept while folded: a joystick's keys and a held button's letting go live in it. */}
      <Collapsible.Panel
        keepMounted
        className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none"
      >
        {/* Wraps and scrolls, so that it fits a narrow or a short window. */}
        <div className="flex max-h-[50dvh] flex-wrap items-center justify-center gap-3 overflow-y-auto p-2">
          <div className="grid min-w-0 max-w-96 flex-1 basis-66 justify-items-stretch gap-2 text-center">
            <span className="truncate text-xs text-muted-foreground">
              {heard ? `Board: ${visible(heard)}` : "Controls the simulation"}
            </span>
            {sticks.length > 0 && (
              <div className="flex justify-center gap-8">
                {sticks.map((stick) => (
                  <Joystick key={stick.name} stick={stick} send={steer} tilt={(at) => tilt(stick.name, at)} />
                ))}
              </div>
            )}
            <div className="flex flex-wrap justify-center gap-1">{shown.map(button)}</div>
            {rest.length > 0 && (
              <Collapsible.Root open={more} onOpenChange={setMore} className="grid gap-1">
                <Collapsible.Panel className="flex flex-wrap justify-center gap-1">
                  {rest.map(button)}
                </Collapsible.Panel>
                <Collapsible.Trigger
                  render={<Button variant="ghost" size="sm" className="justify-self-center rounded-full" />}
                >
                  {more ? "Fewer buttons" : `${rest.length} more`}
                </Collapsible.Trigger>
              </Collapsible.Root>
            )}
            {app && (
              <Button
                variant="ghost"
                size="sm"
                className="justify-self-center rounded-full"
                disabled={app.opening}
                onClick={app.open}
              >
                {app.opening && <AsciiSpinner />}
                {app.opening ? "Opening the app…" : "Open the full app in a window"}
              </Button>
            )}
          </div>
          {app?.share?.url ? (
            <button
              type="button"
              aria-label="Use on your phone: show the link"
              title="Scan to use on your phone. Press for the link and to stop sharing."
              className="shrink-0 rounded-md"
              onClick={app.share.show}
            >
              <QrCode text={app.share.url} className="size-28" />
            </button>
          ) : (
            // Its place is held while it is made, so the buttons do not move under the pointer.
            app?.share?.starting && <span aria-hidden className="size-28 shrink-0" />
          )}
        </div>
      </Collapsible.Panel>
      <Collapsible.Trigger render={<Button variant="ghost" className="group justify-center gap-2 rounded-full" />}>
        <AppWindowIcon aria-hidden className="size-4 text-primary" />
        <span className="max-w-60 truncate">{visible(opened.project.manifest.name)} app controls</span>
        <ChevronDown aria-hidden className="size-4 rotate-180 group-data-panel-open:rotate-0" />
      </Collapsible.Trigger>
    </Collapsible.Root>
  );
}
