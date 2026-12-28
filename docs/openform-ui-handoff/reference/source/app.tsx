import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  LuHouse, LuPlus, LuX, LuSearch, LuSun, LuMoon, LuSettings, LuArrowUp, LuPaperclip, LuFolder, LuCheck, LuChevronRight, LuArrowRight,
  LuTerminal, LuFileText, LuBox, LuKeyboard, LuZap, LuPackage, LuPlay, LuSquare, LuTriangleAlert, LuRotateCcw, LuCopy, LuSparkles,
  LuLayers, LuShieldCheck, LuArrowLeft, LuChevronLeft, LuPrinter, LuUsb, LuCircleAlert, LuWrench, LuMousePointer2, LuCodeXml } from "react-icons/lu";
import { Button, Shell, Orb, Shimmer, Menu, HoldButton, cn } from "./ui";
import { Model, type Solid } from "./model";
import { Mark, armThumb, Sketch, Wiring, Assembly, dim } from "./bench";
import { Home } from "./home";
import AIComposer from "./kokonutui/ai-composer";
import AIPlan from "./kokonutui/ai-plan";
import AIToolApproval from "./kokonutui/ai-tool-approval";
import { Circuit, Files } from "./views";
const partName = (id: string) => (id.startsWith("key") ? "Keys" : ({ case: "Case", board: "Board", knob: "Knob" } as any)[id]);

const STEPS = ["Connect AI", "Home", "Questions", "Plan", "Crew at work", "Approval", "Test it", "Problem found", "Fixed", "Set shortcuts", "Build it", "When it breaks", "First launch"];
const ORDER = [0, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const PROMPT = "a macropad for my windows device that i can add shortcuts to each key with";
const AGENTS = [
  { id: "codex", label: "Codex", hint: "Uses your ChatGPT plan", group: "On this computer" },
  { id: "opencode", label: "OpenCode", hint: "Free and local models", group: "On this computer" },
];
const agentName = (a: string) => AGENTS.find((x) => x.id === a)!.label;

/* ---------- assistant-ui style thread pieces ---------- */
const User = ({ children }: any) => <div className="rise max-w-[88%] self-end rounded-2xl rounded-br-md bg-tray px-3.5 py-2 text-[13.5px] leading-snug">{children}</div>;
const Assistant = ({ children, name = "Lead" }: any) => (
  <div className="rise flex flex-col gap-2 text-[13.5px] leading-relaxed">
    <div className="flex items-center gap-2 text-[12px] text-muted"><Orb size={16} />{name}</div>
    {children}
  </div>
);
function ActionBar() {
  const [ok, setOk] = useState(false);
  return (
    <div className="-mt-1 flex gap-0.5">
      <Button size="icon" className="size-6" aria-label="Copy" onClick={() => setOk(true)}>{ok ? <LuCheck className="size-3" /> : <LuCopy className="size-3" />}</Button>
      <Button size="icon" className="size-6" aria-label="Retry" onClick={() => setOk(false)}><LuRotateCcw className="size-3" /></Button>
    </div>
  );
}
function Tools({ items, shown = 99, label }: { items: [any, string, string][]; shown?: number; label: string }) {
  const [open, setOpen] = useState(shown < items.length);
  const done = shown >= items.length;
  useEffect(() => { if (done) setOpen(false); }, [done]);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} className="flex h-7 items-center gap-2 text-[12.5px] text-muted hover:text-fg">
        {done ? <LuCheck className="size-3.5 text-ok" /> : <span className="spinner" />}
        {done ? <span>{label}</span> : <Shimmer>{items[Math.min(shown, items.length - 1)][1]}</Shimmer>}
        <LuChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <ul className="ml-1.5 border-line border-l pl-3">
          {items.slice(0, shown + 1).map(([I, a, b], i) => (
            <li key={i} className="rise flex h-6 items-center gap-2 text-[12px] text-muted"><I className="size-3.5" /><span className="text-fg/85">{a}</span><span className="truncate">{b}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}

const PARTS = [["case", "Case"], ["board", "Board"], ["knob", "Knob"], ["key", "Keys"]];
function Composer({ placeholder, agent, setAgent, onSend, initial = "", busy = false, onStop, sources = false }: any) {
  return (
    <AIComposer
      key={initial}
      className="max-w-none"
      defaultValue={initial}
      placeholder={placeholder}
      defaultModel={agentName(agent)}
      models={AGENTS.slice(0, 2).map((a) => ({ name: a.label, icon: <Orb size={14} hue={a.id === "codex" ? 160 : 260} /> }))}
      sources={sources ? [...PARTS.map(([id, label]) => ({ id, label, kind: "doc" as const, detail: "Part" })), { id: "ino", label: "macropad.ino", kind: "file" as const, detail: "Code" }] : []}
      status={busy ? "streaming" : "ready"}
      onStop={onStop}
      onSubmit={(m: any) => { const a = AGENTS.find((x) => x.label === m.model); if (a) setAgent(a.id); onSend(m.text.trim()); }}
    />
  );
}

/* ---------- product geometry ---------- */
function macropad(o: { parts: number; clash: boolean; fixed: boolean; pressed: number | null; wire?: boolean }): Solid[] {
  const s: Solid[] = [];
  if (o.parts >= 1) s.push({ id: "case", x: 0, y: 0, z: 0, w: 108, d: 84, h: 12, color: "#2c2f36", lift: 0 });
  if (o.parts >= 2) s.push({ id: "board", x: -6, y: -4, z: 12, w: 70, d: 54, h: 2, color: "#1f6f54", lift: 26 });
  if (o.parts >= 3) for (let i = 0; i < 6; i++) {
    const c = i % 3, r = Math.floor(i / 3);
    s.push({ id: "key" + i, x: -34 + c * 21, y: -10 + r * 22, z: o.pressed === i ? 14 : 17, w: 18, d: 18, h: 7, color: o.pressed === i ? "#f2914a" : "#4a4e58", label: String(i + 1), lift: 52 });
  }
  if (o.parts >= 4) s.push({ id: "knob", x: o.fixed ? 34 : 24, y: o.fixed ? -18 : -12, z: 17, w: 20, d: 20, h: 14, round: 20, color: "#8b8f99", hot: o.clash, lift: 62 });
  return s;
}
const INFO: Record<string, [string, string, string]> = {
  case: ["Case", "PLA, 0.2 mm, 20% infill", "about 41 g"],
  board: ["Pro Micro board", "ATmega32U4, acts as a USB keyboard", "about 3 g"],
  knob: ["Rotary encoder", "Volume knob with push", "about 6 g"],
};

const Sim = () => <span className="rounded-full bg-sky/12 px-2.5 py-1 text-[11px] text-sky ring-1 ring-sky/25">Simulation, not the real board</span>;

/* ---------- canvas: the product ---------- */
function Twin({ step, parts, fixed, setStep, keys, pressed, press, preview, setPreview, sel, setSel }: any) {
  const [explode, setExplode] = useState(0);
  const isFixed = step >= 8 || preview;
  const clash = step === 7 && !preview;
  const solids = macropad({ parts, clash, fixed: isFixed, pressed });
  if (clash) solids.find((s) => s.id === "key2")!.hot = true;
  const info = sel && (INFO[sel] || (sel.startsWith("key") ? [`Key ${+sel.slice(3) + 1}`, "MX switch and cap", keys[+sel.slice(3)][1]] : null));
  return (
    <div className="flex h-full flex-col">
    <div className="relative min-h-0 flex-1 grid-bg">
      <div className="absolute top-3 left-3 z-10 text-[12px] text-muted">{parts >= 1 && <p className="rounded-full border border-line bg-card px-3 py-1">108 × 84 × 31 mm{step >= 6 && ", simulated"}</p>}</div>
      <div className="absolute top-3 right-3 z-10 flex gap-1 rounded-full bg-card p-1 ring-1 ring-line">
        <Button size="sm" variant={explode ? "primary" : "ghost"} onClick={() => setExplode(explode ? 0 : 1)}><LuLayers className="size-3.5" />Explode</Button>
      </div>
      <Model solids={solids} explode={explode} selected={sel} scale={4.5} cy={15} floor
        onPick={(id: string) => { setSel(id); if (id.startsWith("key")) press(+id.slice(3)); }}>
        {(P: any) => <>
          {step === 4 && parts > 0 && [["Mech", 24, 38 + parts * 4, -20], ["Elec", 200, -30, 14 - parts * 3], ["Code", 270, 6 * parts - 10, 30]].map(([n, h, x, y]: any) => {
          const p = P(x, y, 34);
          return (
            <g key={n} className="cursor-agent" style={{ transform: `translate(${p.x}px, ${p.y}px)` }}>
              <path d="M0 0 L0 17 L5 13 L11 12 Z" fill={`hsl(${h} 85% 62%)`} stroke="#fff" strokeWidth="1" />
              <rect x="10" y="15" rx="8" width="40" height="17" fill={`hsl(${h} 85% 62%)`} />
              <text x="30" y="27" textAnchor="middle" fontSize="11" fontWeight="600" fill="#111">{n}</text>
            </g>
          );
        })}
        </>}
      </Model>
      {parts === 0 && <div className="absolute inset-0 grid place-items-center text-[13px] text-muted"><Shimmer>Your product appears here as the crew makes it</Shimmer></div>}
      {pressed !== null && step >= 6 && (
        <div key={pressed + keys[pressed][0]} className="pop absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-fg px-4 py-1.5 text-[13px] font-medium text-bg shadow-lg">
          Windows receives <kbd className="font-mono">{keys[pressed][0]}</kbd>
        </div>
      )}
      {info && (
        <Shell className="pop absolute top-14 right-3 w-60" inner="p-3">
          <div className="flex items-start justify-between"><p className="text-[13px] font-medium">{(info as any)[0]}</p><button type="button" aria-label="Close" onClick={() => setSel(null)}><LuX className="size-3.5 text-muted" /></button></div>
          <p className="mt-1 text-[12px] text-muted">{(info as any)[1]}</p>
          <p className="text-[12px] text-muted">{(info as any)[2]}</p>
          <p className="mt-2 text-[11.5px] text-accent">The crew can see you picked this. Type what to change.</p>
        </Shell>
      )}
      {step === 6 && !info && (
        <div className="pop absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full bg-card py-1.5 pr-1.5 pl-4 text-[13px] ring-1 ring-line shadow-lg">
          Click any key to press it
          <Button size="sm" variant="accent" onClick={() => setStep(7)}><LuPlay className="size-3" />Run all checks</Button>
        </div>
      )}
      {step === 7 && (
        <Shell className="pop absolute bottom-3 left-1/2 w-[470px] -translate-x-1/2" inner="p-3.5">
          <div className="flex gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-bad/12 text-bad"><LuTriangleAlert className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-medium">The knob hits key 3</p>
              <p className="text-[12.5px] text-muted">They overlap by 3 mm (example figure). Move the knob 10 mm right and 6 mm back.</p>
              <div className="mt-2.5 flex gap-2">
                <div className="flex rounded-full bg-tray p-0.5 text-[12px]">
                  {[["Now", false], ["With fix", true]].map(([l, v]: any) => <button type="button" key={l} onClick={() => setPreview(v)} className={cn("rounded-full px-3 py-1", preview === v ? "bg-card ring-1 ring-line" : "text-muted")}>{l}</button>)}
                </div>
                <div className="flex-1" />
                <Button size="sm" variant="accent" onClick={() => { setPreview(false); setStep(8); }}>Apply fix</Button>
              </div>
            </div>
          </div>
        </Shell>
      )}
      {step === 8 && !info && <div className="pop absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-card px-4 py-2 text-[13px] ring-1 ring-ok/30"><LuShieldCheck className="size-4 text-ok" />No overlaps found in this simulation</div>}
    </div>
    </div>
  );
}

function Brief({ step, setStep }: any) {
  const rows = [["Keys", "6, in two rows of three"], ["Extra", "One volume knob"], ["Connects by", "USB to Windows"], ["Changing shortcuts", "In openform, no code"]];
  return (
    <div className="grid-bg h-full overflow-auto p-8">
      <div className="mx-auto max-w-lg">
        <p className="text-[13px] text-muted">Written from your words. Click any line to change it.</p>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight">Macropad for Windows</h2>
        <p className="mt-2 text-[14px] text-muted">“{PROMPT}”</p>
        <div className="mt-5 rounded-lg border border-line bg-card/60 p-3"><Sketch known={step >= 3} /></div>
        <Shell className="mt-4" inner="divide-y divide-line">
          {rows.map(([k, v], i) => (
            <div key={k} className="flex items-center gap-4 px-4 py-3 text-[13.5px]">
              <span className="w-36 text-muted">{k}</span>
              {step === 2 && i < 3 ? <Shimmer className="flex-1">waiting for your answer</Shimmer> : <span contentEditable suppressContentEditableWarning className="flex-1 rounded outline-none focus:ring-2 focus:ring-accent/40">{v}</span>}
            </div>
          ))}
        </Shell>
        {step === 3 && <p className="mt-4 text-center text-[12.5px] text-muted">Happy with this? Press <button type="button" className="text-accent underline" onClick={() => setStep(4)}>Start building</button>.</p>}
      </div>
    </div>
  );
}

function Keys({ keys, setKeys, press, pressed, setStep }: any) {
  const [sel, setSel] = useState(0);
  const [rec, setRec] = useState(false);
  const set = (combo: string, name: string) => { setKeys(keys.map((k: any, i: number) => (i === sel ? [combo, name] : k))); setRec(false); };
  useEffect(() => {
    if (!rec) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
      set([e.ctrlKey && "Ctrl", e.shiftKey && "Shift", e.altKey && "Alt", e.metaKey && "Win", e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join(" + "), "Custom");
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });
  return (
    <div className="grid-bg flex h-full flex-col items-center justify-center gap-6 p-6">
      <div className="text-center"><h2 className="text-xl font-semibold tracking-tight">What should each key do?</h2><p className="text-[13px] text-muted">Pick a key, then record a shortcut or choose one.</p></div>
      <div className="grid grid-cols-3 gap-3 rounded-[28px] bg-card p-5 ring-1 ring-line shadow-xl">
        {keys.map(([combo, name]: any, i: number) => (
          <button type="button" key={i} onClick={() => { setSel(i); setRec(false); press(i); }}
            className={cn("flex size-28 flex-col items-center justify-center gap-1 rounded-2xl bg-tray ring-1 ring-line shadow-[0_4px_0_var(--line)] transition active:translate-y-[3px] active:shadow-none", sel === i && "ring-2 ring-accent", pressed === i && "bg-accent/15")}>
            <span className="text-[13px] font-medium">{name}</span><span className="px-1 font-mono text-[10.5px] text-muted">{combo}</span>
          </button>
        ))}
      </div>
      <Shell className="w-[440px]" inner="p-3">
        <div className="flex items-center gap-2">
          <p className="flex-1 text-[13px]">Key {sel + 1}: <span className="font-mono text-accent">{keys[sel][0]}</span></p>
          <Button size="sm" variant={rec ? "accent" : "outline"} onClick={() => setRec(!rec)}><LuKeyboard className="size-3.5" />{rec ? "Press keys now…" : "Record"}</Button>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {[["Ctrl + C", "Copy"], ["Ctrl + V", "Paste"], ["Win + Shift + S", "Screenshot"], ["Win + L", "Lock PC"], ["Ctrl + Z", "Undo"], ["Play/Pause", "Music"]].map(([c, n]) => <Button key={n} size="sm" variant="outline" onClick={() => set(c, n)}>{n}</Button>)}
        </div>
      </Shell>
      <Button variant="accent" size="lg" onClick={() => setStep(10)}>Looks good, build it<LuArrowRight className="size-4" /></Button>
    </div>
  );
}

function Build() {
  const [flashed, setFlashed] = useState(false);
  const [got, setGot] = useState<number[]>([]);
  const [hot, setHot] = useState<string | null>(null);
  const parts = [[1, "Pro Micro (ATmega32U4)", 1, 7.5, "board"], [2, "MX-style switches", 6, 0.4, "key"], [3, "Keycaps", 6, 0.35, "key"], [4, "Rotary encoder", 1, 1.8, "knob"], [5, "Case, printed: about 41 g PLA", 1, null, "case"], ["–", "1N4148 diodes", 6, 0.05, null], ["–", "USB cable", 1, null, null]] as [any, string, number, number | null, string | null][];
  const total = parts.reduce((t, [, , q, p]) => t + q * (p ?? 0), 0);
  return (
    <div className="grid h-full grid-cols-[1fr_350px]">
      <div className="grid-bg relative min-w-0">
        <span className="absolute top-3 left-3 text-[12px] text-muted">How it goes together</span>
        <Assembly solids={macropad({ parts: 4, clash: false, fixed: true, pressed: null })} hot={hot} />
      </div>
      <div className="flex min-h-0 flex-col gap-3 overflow-auto border-line border-l p-3">
        <div className="flex items-baseline justify-between"><p className="text-[13.5px] font-medium">Parts</p><p className="text-[12px] text-muted">at least <span className="text-lg font-semibold text-fg tabular-nums">£{total.toFixed(2)}</span> <span className="text-[10px]">example prices</span></p></div>
        <ul className="rounded-lg border border-line bg-card">
          {parts.map(([no, n, q, p, id], i) => (
            <li key={n} onMouseEnter={() => setHot(id)} onMouseLeave={() => setHot(null)} className="border-line border-b last:border-0 hover:bg-hover">
              <label className="flex cursor-pointer items-center gap-2.5 px-2.5 py-1.5 text-[12.5px]">
                <span className="grid size-5 shrink-0 place-items-center rounded-full border border-muted/60 font-mono text-[10px]">{no}</span>
                <span className={cn("flex-1", got.includes(i) && "text-muted line-through")}>{n}</span><span className="text-muted">×{q}</span>
                <span className="w-14 text-right tabular-nums">{p === null ? "unknown" : "£" + (p * q).toFixed(2)}</span>
                <input type="checkbox" aria-label={"Have " + n} className="accent-[#f2914a]" checked={got.includes(i)} onChange={() => setGot(got.includes(i) ? got.filter((x) => x !== i) : [...got, i])} />
              </label>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-2 gap-2"><Button variant="outline" size="sm"><LuPrinter className="size-3.5" />Export STL</Button><Button variant="outline" size="sm"><LuZap className="size-3.5" />Wiring guide</Button></div>
        <div className="mt-auto rounded-lg border border-line bg-card p-3">
          <p className="flex items-center gap-2 font-mono text-[11px] text-muted"><LuUsb className="size-4" />Pro Micro, plugged in</p>
          <p className="mt-1 mb-2.5 text-[12px] text-muted">This replaces what is on the board.</p>
          <HoldButton label="Hold to flash the board" done={flashed} onConfirm={() => setFlashed(true)} />
        </div>
      </div>
    </div>
  );
}

/* ---------- conversation ---------- */
function Questions({ onDone }: any) {
  const qs = [
    ["How many keys?", [["6 keys", "Small, fits beside a laptop"], ["9 keys", "A 3 × 3 square"], ["12 keys", "Room for app layers"]]],
    ["Add a volume knob?", [["Yes, one knob", "Turn for volume, press to mute"], ["No", "Keys only"]]],
    ["Do you own a board already?", [["No, pick one for me", "I'll suggest one that can act as a keyboard"], ["I have an Arduino Uno", "It can't act as a USB keyboard without extra work"]]],
  ] as const;
  const [i, setI] = useState(0);
  const pick = () => (i === qs.length - 1 ? onDone() : setI(i + 1));
  return (
    <Shell className="rise" inner="p-2">
      <div className="flex items-center px-2 py-1.5"><p className="flex-1 text-[13.5px] font-medium">{qs[i][0]}</p><span className="text-[11px] text-muted">{i + 1} of 3</span></div>
      {qs[i][1].map(([a, b], n) => (
        <button type="button" key={a} onClick={pick} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-hover">
          <span className="grid size-5 place-items-center rounded-md bg-tray text-[11px] text-muted">{n + 1}</span>
          <span className="flex-1"><span className="block text-[13px]">{a}</span><span className="block text-[11.5px] text-muted">{b}</span></span>
        </button>
      ))}
      <div className="flex justify-end"><Button size="sm" onClick={onDone}>Skip, you decide</Button></div>
    </Shell>
  );
}

function Plan({ step, tick, setStep }: any) {
  const titles = ["Case and top plate", "Wiring for 6 keys and a knob", "Keyboard code", "Test on a simulated board"];
  const running = step === 4 ? Math.min(3, Math.floor(tick / 2)) : step > 5 ? 4 : step === 5 ? 2 : -1;
  return (
    <div>
      <AIPlan title="Plan" className="max-w-none" steps={titles.map((title, i) => ({ id: String(i), title, status: i < running ? "done" : i === running ? "running" : "pending" }))} />
      {step === 3 && <Button variant="accent" className="mt-2 w-full" onClick={() => setStep(4)}>Start building<LuArrowRight className="size-3.5" /></Button>}
    </div>
  );
}

function Approval({ setStep }: any) {
  return (
    <AIToolApproval className="max-w-none" onRespond={(_: string, ok: boolean) => setStep(ok ? 6 : 3)}
      calls={[{ id: "build", tool: "Code agent", title: "Build the keyboard code?", state: "approval-requested", input: { Where: "Your project folder", Internet: "Not needed" } }]} />
  );
}

function Thread({ step, setStep, tick, agent, setAgent, effort, setEffort, about, clearAbout }: any) {
  const [extra, setExtra] = useState<string[]>([]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { const v = end.current?.parentElement; if (v) v.scrollTop = step <= 3 ? 0 : v.scrollHeight; }, [step, extra, tick > 5]);
  const work: [any, string, string][] = [[LuBox, "Drew the case", "108 × 84 mm"], [LuZap, "Placed the board", "Pro Micro"], [LuKeyboard, "Added 6 switches", "2 rows"], [LuWrench, "Added the knob", "rotary encoder"], [LuFileText, "Wrote the code", "macropad.ino"]];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-4 pb-6 thread">
        <User>{PROMPT}</User>
        {step === 2 && <Assistant><p>Good one. Three quick choices and I can draw it.</p><Questions onDone={() => setStep(3)} /></Assistant>}
        {step >= 3 && step !== 11 && <Assistant><p>6 keys and a volume knob. I'll use a <b>Pro Micro</b>, because Windows sees it as a normal keyboard.</p><Plan step={step} tick={tick} setStep={setStep} /></Assistant>}
        {step >= 4 && step !== 11 && <Assistant name="Crew"><Tools items={work} shown={step === 4 ? Math.min(tick, 5) : 99} label="Made 4 parts and the code" />{step === 5 && <Approval setStep={setStep} />}</Assistant>}
        {step >= 6 && step !== 11 && <Assistant><Tools items={[[LuTerminal, "Built the code", "no errors"], [LuPlay, "Started the simulated board", ""]]} label="Built and loaded the code" /><p>It's running. Press a key on the model and see what Windows would receive.</p><ActionBar /></Assistant>}
        {step >= 7 && step !== 11 && <Assistant><p>One problem: <b>the knob overlaps key 3</b>. I tried a fix, and you can compare it on the model before applying.</p></Assistant>}
        {step >= 8 && step !== 11 && <Assistant><p>Fix applied and checked again. Next, choose your shortcuts.</p>{step === 8 && <Button variant="accent" className="self-start" onClick={() => setStep(9)}><LuKeyboard className="size-4" />Set shortcuts</Button>}</Assistant>}
        {step === 11 && <Assistant>
          <Tools items={[[LuBox, "Opened the case", ""], [LuFileText, "Read the code", ""]]} label="Read 2 files" />
          <Shell inner="p-3 ring-bad/40">
            <div className="flex gap-2.5"><LuCircleAlert className="mt-0.5 size-4 text-bad" /><div><p className="text-[13.5px] font-medium">{agentName(agent)} stopped unexpectedly</p><p className="text-[12px] text-muted">Your message and project are saved. Nothing was half-changed.</p></div></div>
            <div className="mt-3 flex gap-1.5"><Button size="sm" variant="primary" onClick={() => setStep(8)}><LuRotateCcw className="size-3.5" />Try again</Button><Button size="sm" variant="outline" onClick={() => { setAgent(agent === "codex" ? "opencode" : "codex"); setStep(8); }}>Continue with {agentName(agent === "codex" ? "opencode" : "codex")}</Button></div>
            <details className="mt-2 text-[12px] text-muted"><summary className="cursor-pointer">What it said</summary><pre className="mt-1 rounded-lg bg-tray p-2 font-mono text-[11px]">exit code 1: model is not available</pre></details>
          </Shell>
        </Assistant>}
        {extra.map((m, i) => <React.Fragment key={i}><User>{m}</User><Assistant><p className="text-muted">This is a prototype, so I can't really answer that. In the app the agent would change the model here.</p></Assistant></React.Fragment>)}
        <div ref={end} />
      </div>
      <div className="px-3 [&>div]:pt-0">
        <Composer sources initial={about ? `@${about} ` : ""} placeholder={step === 2 ? "Or answer in your own words" : "Ask for a change, or @ a part"} agent={agent} setAgent={setAgent}
          busy={step === 4} onStop={() => setStep(3)} onSend={(m: string) => (step === 2 ? setStep(3) : setExtra([...extra, m]))} />
      </div>
    </div>
  );
}

/* ---------- full screens ---------- */
function Connect({ agent, setAgent, setStep }: any) {
  const [ask, setAsk] = useState(false);
  return (
    <div className="hero-bg grid h-full place-items-center">
      <div className="rise w-[480px]">
        <h1 className="text-center text-3xl font-semibold tracking-tight">Pick who helps you make things</h1>
        <p className="mt-2 text-center text-[14px] text-muted">openform found these on your computer. You only do this once.</p>
        <div className="mt-5"><Wiring agent={agentName(agent)} /></div>
        <div className="mt-4 grid gap-2">
          {[["codex", 160, "Codex", "Signed in · uses your ChatGPT plan"], ["opencode", 260, "OpenCode", "Ready · includes free models"]].map(([id, h, n, d]: any) => (
            <button type="button" key={id} onClick={() => { setAgent(id); setAsk(false); }} className={cn("flex items-center gap-3 rounded-2xl bg-card p-3.5 text-left ring-1 ring-line transition", agent === id && "ring-2 ring-accent")}>
              <Orb hue={h} size={34} /><span className="flex-1"><span className="block text-[14px] font-medium">{n}</span><span className="block text-[12px] text-muted">{d}</span></span>{agent === id && <LuCheck className="size-4 text-accent" />}
            </button>
          ))}
        </div>
        {!ask
          ? <Button variant="accent" size="lg" className="mt-4 w-full" onClick={() => setAsk(true)}>Continue with {agentName(agent)}</Button>
          : <Shell className="pop mt-4" inner="p-4">
              <p className="flex items-center gap-2 text-[14px] font-medium"><LuShieldCheck className="size-4 text-accent" />Let openform start {agentName(agent)}?</p>
              <p className="mt-1 text-[12.5px] text-muted">{agentName(agent)} is not sandboxed. It can change your files and use the network, and openform cannot promise it will ask first.</p>
              <details className="mt-1 text-[12px] text-muted"><summary className="cursor-pointer">Show the program and folders</summary><pre className="mt-1 rounded-lg bg-tray p-2 font-mono text-[11px]">{agent === "codex" ? "codex.exe app-server" : "opencode.exe acp"}{"\n"}Documents\openform</pre></details>
              <div className="mt-3 flex justify-end gap-1.5"><Button onClick={() => setAsk(false)}>Not now</Button><Button variant="primary" onClick={() => setStep(12)}>Allow and continue</Button></div>
            </Shell>}
        <button type="button" onClick={() => setStep(12)} className="mt-4 block w-full text-center text-[12px] text-muted hover:text-fg">Look around first, without an AI</button>
      </div>
    </div>
  );
}

function Demo() {
  const [run, setRun] = useState(false);
  const solids: Solid[] = [
    { id: "base", x: 0, y: 10, z: 0, w: 130, d: 70, h: 6, color: "#2c2f36" },
    { id: "box", x: 30, y: 10, z: 6, w: 46, d: 46, h: 30, color: "#4a4e58" },
    { id: "lid", x: 30, y: 10, z: run ? 58 : 36, w: 50, d: 50, h: 5, color: "#6a6f7a" },
    { id: "post", x: -36, y: 10, z: 6, w: 14, d: 14, h: run ? 54 : 32, color: "#8b8f99" },
    { id: "arm", x: -9, y: 10, z: run ? 60 : 38, w: 62, d: 9, h: 6, color: "#f2914a" },
  ];
  return (
    <div className="grid-bg relative h-full">
      <div className="absolute top-4 left-4"><Sim /></div>
      <Model solids={solids} scale={3.6} cy={70} />
      <div className="absolute bottom-6 left-1/2 -translate-x-1/2"><Button variant="accent" size="lg" onClick={() => setRun(!run)}>{run ? "Release the button" : "Press the button"}</Button></div>
    </div>
  );
}

function SettingsPage({ close, dark, setDark }: any) {
  const [page, setPage] = useState("AI");
  const [on, setOn] = useState<Record<string, boolean>>({});
  const Row = ({ t, d, children }: any) => <div className="flex items-center gap-4 px-4 py-3.5"><div className="flex-1"><p className="text-[13.5px] font-medium">{t}</p><p className="text-[12px] text-muted">{d}</p></div>{children}</div>;
  const Toggle = ({ k }: any) => <button type="button" role="switch" aria-checked={!!on[k]} aria-label={k} onClick={() => setOn({ ...on, [k]: !on[k] })} className={cn("h-5 w-9 rounded-full p-0.5 transition", on[k] ? "bg-accent" : "bg-tray ring-1 ring-line")}><span className={cn("block size-4 rounded-full bg-white transition", on[k] && "translate-x-4")} /></button>;
  return (
    <div className="pop absolute inset-0 z-30 flex justify-center gap-10 bg-bg pt-12">
      <nav className="w-48">
        <Button className="mb-4" onClick={close}><LuArrowLeft className="size-4" />Back</Button>
        {["AI", "Safety", "Appearance", "Downloads"].map((p) => <button type="button" key={p} onClick={() => setPage(p)} className={cn("block w-full rounded-xl px-3 py-1.5 text-left text-[13px]", page === p ? "bg-tray" : "text-muted hover:bg-hover")}>{p}</button>)}
      </nav>
      <div className="w-[560px]">
        <h2 className="mb-4 text-xl font-semibold">{page}</h2>
        <Shell inner="divide-y divide-line">
          {page === "AI" && <><Row t="Codex" d="Signed in · your ChatGPT plan"><span className="text-[12px] text-ok">Ready</span></Row><Row t="OpenCode" d="Ready · free models"><span className="text-[12px] text-ok">Ready</span></Row><Row t="Add another agent" d="Any program that speaks ACP"><Button size="sm" variant="outline">Add</Button></Row></>}
          {page === "Safety" && <><Row t="Ask before every command" d="Applies to commands an agent asks openform to run"><span className="text-[12px] text-muted">Always on</span></Row><Row t="Remember agent start per project" d="Stops asking each time you open a project"><Toggle k="Remember agent start per project" /></Row></>}
          {page === "Appearance" && <><Row t="Dark theme" d="Charcoal with orange"><Button size="sm" variant="outline" onClick={() => setDark(!dark)}>{dark ? "On" : "Off"}</Button></Row><Row t="Reduce motion" d="Fewer animations"><Toggle k="Reduce motion" /></Row></>}
          {page === "Downloads" && <Row t="Engines" d="Downloaded only when a project first needs one. Size and licence shown first."><Button size="sm" variant="outline">Manage</Button></Row>}
        </Shell>
      </div>
    </div>
  );
}

function App() {
  const [step, setStepRaw] = useState(0);
  const [tab, setTab] = useState<"home" | "pad" | "demo">("home");
  const [padOpen, setPadOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [view, setView] = useState("Brief");
  const [agent, setAgent] = useState("codex");
  const [effort, setEffort] = useState("Balanced");
  const [dark, setDark] = useState(true);
  const [settings, setSettings] = useState(false);
  const [palette, setPalette] = useState(false);
  const [tick, setTick] = useState(0);
  const [pressed, setPressed] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [keys, setKeys] = useState([["Ctrl + C", "Copy"], ["Ctrl + V", "Paste"], ["Win + Shift + S", "Screenshot"], ["Ctrl + Z", "Undo"], ["Play/Pause", "Music"], ["Win + L", "Lock PC"]]);
  const [scale, setScale] = useState(1);
  const pt = useRef<any>(null);
  useEffect(() => {
    const hot = (window as any).claude?.hot;
    hot?.ready?.((d: any) => d?.step && setStep(d.step));
  }, []);
  useEffect(() => { (window as any).claude?.hot?.snapshot?.(() => ({ step })); }, [step]);

  const setStep = (n: number) => {
    setStepRaw(n); setSettings(false); setPalette(false); setPreview(false); setPressed(null); setTick(0); setSel(null);
    if (n <= 1 || n === 12) setTab("home");
    else { setTab("pad"); setPadOpen(true); setView(n <= 3 ? "Brief" : n === 9 ? "Shortcuts" : n === 10 ? "Build" : "Model"); }
  };
  const press = (i: number) => { setPressed(i); clearTimeout(pt.current); pt.current = setTimeout(() => setPressed(null), 1100); };
  useEffect(() => { document.documentElement.classList.toggle("light", !dark); document.documentElement.classList.toggle("dark", dark); }, [dark]);
  useEffect(() => { if (step !== 4) return; if (tick >= 7) { setStep(5); return; } const t = setTimeout(() => setTick(tick + 1), 900); return () => clearTimeout(t); }, [step, tick]);
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / 1280, window.innerHeight / 800));
    fit(); window.addEventListener("resize", fit);
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); } if (e.key === "Escape") setPalette(false); };
    window.addEventListener("keydown", k);
    return () => { window.removeEventListener("resize", fit); window.removeEventListener("keydown", k); };
  }, []);

  const parts = step < 4 ? 0 : step === 4 ? Math.min(4, tick) : 4;
  const made = step >= 4 && step !== 12;
  const views: [string, string, any, boolean][] = [["Brief", "Brief", LuFileText, true], ["Model", "3D model", LuBox, made], ["Circuit", "Circuit", LuZap, made], ["Files", "Code and files", LuCodeXml, made], ["Shortcuts", "Shortcuts", LuKeyboard, step >= 6], ["Build", "Build", LuPackage, step >= 8]];
  const needs = [2, 3, 5, 7, 11].includes(step);
  const openDemo = () => { setDemoOpen(true); setTab("demo"); };
  const Tab = ({ id, label, dot, onClose }: any) => (
    <div className={cn("group flex h-8 items-center gap-2 rounded-xl pr-1 pl-3 text-[12.5px] transition", tab === id ? "bg-card ring-1 ring-line" : "text-muted hover:bg-hover")}>
      <button type="button" className="flex items-center gap-2" onClick={() => setTab(id)}>{dot}<span>{label}</span></button>
      <button type="button" aria-label={"Close " + label} onClick={onClose} className="grid size-5 place-items-center rounded-md opacity-40 hover:bg-hover hover:opacity-100"><LuX className="size-3" /></button>
    </div>
  );

  return (
    <div className="fixed inset-0 grid place-items-center overflow-hidden bg-black">
      <div className="relative flex shrink-0 flex-col overflow-hidden bg-bg text-fg" style={{ width: 1280, height: 800, transform: `scale(${scale})` }}>
        <header className="flex h-11 shrink-0 items-center gap-1 border-line border-b bg-chrome px-2">
          <Mark />
          <Button size="icon" aria-label="Home" className={cn(tab === "home" && "bg-hover text-fg")} onClick={() => setTab("home")}><LuHouse className="size-4" /></Button>
          {padOpen && <Tab id="pad" label="Macropad" onClose={() => { setPadOpen(false); setTab("home"); }}
            dot={step === 4 ? <span className="spinner" /> : <span className={cn("size-2 rounded-full", needs ? "bg-accent pulse" : "bg-ok")} />} />}
          {demoOpen && <Tab id="demo" label="Desk arm demo" onClose={() => { setDemoOpen(false); setTab("home"); }} dot={<span className="size-2 rounded-full bg-muted" />} />}
          <Button size="icon" aria-label="New project" onClick={() => setTab("home")}><LuPlus className="size-4" /></Button>
          <div className="flex-1" />
          <Button size="sm" variant="outline" onClick={() => setPalette(true)}><LuSearch className="size-3.5" />Search or do anything<kbd className="rounded bg-tray px-1.5 text-[10px]">Ctrl K</kbd></Button>
          <Button size="icon" aria-label="Theme" onClick={() => setDark(!dark)}>{dark ? <LuSun className="size-4" /> : <LuMoon className="size-4" />}</Button>
          <Button size="icon" aria-label="Settings" onClick={() => setSettings(true)}><LuSettings className="size-4" /></Button>
        </header>
        <main className="relative min-h-0 flex-1">
          {tab === "home" && (step === 0 ? <Connect agent={agent} setAgent={setAgent} setStep={setStep} /> : <Home {...{ step, setStep, openDemo }} empty={step === 12} pad={macropad({ parts: 4, clash: step === 7, fixed: step !== 7, pressed: null })} arm={armThumb}
            composer={<Composer initial={step === 12 ? "" : PROMPT} placeholder="A macropad, a plant that asks for water, a lid that lifts itself" agent={agent} setAgent={setAgent} onSend={() => setStep(2)} />} />)}
          {tab === "demo" && <Demo />}
          {tab === "pad" && (
            <div className="flex h-full">
              <aside className="w-[384px] shrink-0 border-line border-r"><Thread {...{ step, setStep, tick, agent, setAgent, effort, setEffort }} about={sel ? partName(sel) : null} clearAbout={() => setSel(null)} /></aside>
              <section className="flex min-w-0 flex-1 flex-col">
                <div className="flex h-12 shrink-0 items-center gap-2 border-line border-b px-3">
                  <nav aria-label="Project views" className="flex rounded-full bg-tray p-0.5">
                    {views.map(([id, label, I, ready]) => (
                      <button type="button" key={id} disabled={!ready} onClick={() => setView(id)} title={ready ? label : "Opens once there is something to show"}
                        className={cn("flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] transition disabled:opacity-35", view === id ? "bg-card font-medium shadow-sm ring-1 ring-line" : "text-muted hover:text-fg")}>
                        <I className="size-3.5" />{label}
                      </button>
                    ))}
                  </nav>
                  <div className="flex-1" />
                  {step >= 4 && step !== 11 && <span className="flex -space-x-1.5" title={step === 4 ? "Mechanics, electronics and code agents are working" : "Crew idle"}><Orb size={18} live={step === 4} /><Orb size={18} hue={200} live={step === 4} /><Orb size={18} hue={270} live={step === 4} /></span>}
                </div>
                <div className="min-h-0 flex-1">
                  {view === "Brief" && <Brief step={step} setStep={setStep} />}
                  {view === "Model" && <Twin {...{ step, parts, setStep, keys, pressed, press, preview, setPreview, sel, setSel }} />}
                  {view === "Circuit" && <Circuit {...{ keys, pressed, press }} />}
                  {view === "Files" && <Files keys={keys} />}
                  {view === "Shortcuts" && <Keys {...{ keys, setKeys, press, pressed, setStep }} />}
                  {view === "Build" && <Build />}
                </div>
              </section>
            </div>
          )}
          {settings && <SettingsPage close={() => setSettings(false)} dark={dark} setDark={setDark} />}
          {palette && (
            <div className="absolute inset-0 z-40 bg-black/40" onClick={() => setPalette(false)}>
              <Shell className="pop mx-auto mt-24 w-[520px]" inner="p-2">
                <p className="flex items-center gap-2 px-2 py-1.5 text-[13px] text-muted"><LuSearch className="size-4" />Jump to a step in the flow</p>
                {STEPS.map((s, i) => <button type="button" key={s} onClick={() => setStep(i)} className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left text-[13px] hover:bg-hover"><LuSparkles className="size-3.5 text-muted" />{s}</button>)}
              </Shell>
            </div>
          )}
        </main>
        {/* prototype controls, not part of the product */}
        <footer className="flex h-10 shrink-0 items-center gap-2 border-line border-t border-dashed bg-chrome px-3 text-[11.5px] text-muted">
          <span className="rounded bg-tray px-1.5 py-0.5">Prototype tour</span>
          <Button size="icon" className="size-6" aria-label="Previous step" disabled={step === 0} onClick={() => setStep(ORDER[ORDER.indexOf(step) - 1])}><LuChevronLeft className="size-3.5" /></Button>
          <div className="flex flex-1 items-center gap-1">
            {ORDER.map((i, n) => <button type="button" key={i} title={STEPS[i]} aria-label={STEPS[i]} onClick={() => setStep(i)} className={cn("flex h-6 items-center rounded-full px-2 transition", i === step ? "bg-accent text-[#1a0d03] font-medium" : "hover:bg-hover")}>{i === step ? `${n + 1}. ${STEPS[i]}` : n + 1}</button>)}
          </div>
          <Button size="sm" variant="outline" disabled={step === 11} onClick={() => setStep(ORDER[ORDER.indexOf(step) + 1])}>Next<LuMousePointer2 className="size-3" /></Button>
        </footer>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
