// openform's own visual language: drawings with dimensions, a signal trace, and a twin that runs.
import React, { useEffect, useRef, useState } from "react";
import { LuCheck } from "react-icons/lu";
import { Model, type Solid } from "./model";
import { cn } from "./ui";

export const Mark = () => (
  <span className="flex items-center gap-1.5 pr-2 pl-1">
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden><path d="M9 1.5 16 5.5v7L9 16.5 2 12.5v-7Z" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M2 5.5 9 9.5l7-4M9 9.5v7" fill="none" stroke="currentColor" strokeWidth="1.4" /><circle cx="9" cy="9.5" r="2.2" fill="#f2914a" /></svg>
    <span className="text-[13px] font-semibold tracking-tight">openform</span>
  </span>
);

/** The build path drawn as a circuit trace: it carries signal only as far as the product has got. */
export function Trace({ views, view, setView }: { views: [string, any, boolean][]; view: string; setView: (v: string) => void }) {
  return (
    <nav aria-label="Build path" className="flex items-center">
      {views.map(([v, I, ready], i) => (
        <React.Fragment key={v}>
          {i > 0 && (
            <svg width="34" height="20" viewBox="0 0 34 20" aria-hidden>
              <path d="M0 10H10L16 5H28L34 10" fill="none" stroke={ready ? "#f2914a" : "var(--line)"} strokeWidth="1.6" className={ready ? "flow" : ""} />
            </svg>
          )}
          <button type="button" disabled={!ready} onClick={() => setView(v)} title={ready ? v : "Opens once there is something to show"}
            className={cn("flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition", view === v ? "border-accent bg-accent/12 text-fg" : ready ? "border-line text-fg hover:bg-hover" : "border-line border-dashed text-muted/60")}>
            <span className={cn("size-1.5 rounded-full ring-2", ready ? "bg-accent ring-accent/25" : "bg-transparent ring-line")} />
            <I className="size-3.5" />{v}
          </button>
        </React.Fragment>
      ))}
    </nav>
  );
}

/** The corner block every engineering drawing has, filled in as the product becomes real. */
export function TitleBlock({ parts, fixed, step }: { parts: number; fixed: boolean; step: number }) {
  const cells: [string, string][] = [
    ["Envelope", parts ? "108 × 84 × 31 mm" : "unknown"],
    ["Weight", parts >= 4 ? "about 50 g" : "unknown"],
    ["Parts cost", parts >= 4 ? "at least £14.10" : "unknown"],
    ["Checks", step <= 6 ? "not run" : step === 7 && !fixed ? "1 clash" : "no clash found"],
  ];
  return (
    <dl className="pointer-events-none grid grid-cols-2 overflow-hidden rounded-md border border-line bg-bg/85 font-mono text-[10.5px]">
      <div className="col-span-2 flex justify-between gap-6 border-line border-b px-2.5 py-1"><span className="font-semibold">MACROPAD</span><span className="text-muted">REV {step >= 8 ? "B" : "A"}</span></div>
      {cells.map(([k, v], i) => (
        <div key={k} className={cn("px-2.5 py-1", i % 2 === 0 && "border-line border-r", i < 2 && "border-line border-b")}>
          <dt className="text-[9px] text-muted">{k}</dt><dd className={cn(v === "1 clash" && "text-bad", v === "unknown" && "text-muted")}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A dimension line between two 3D points. */
export const dim = (P: any, a: number[], b: number[], label: string, color = "var(--muted)") => {
  const p = P(...a), q = P(...b), ang = Math.atan2(q.y - p.y, q.x - p.x), nx = -Math.sin(ang) * 6, ny = Math.cos(ang) * 6;
  return (
    <g key={label} stroke={color} strokeWidth="1" style={{ pointerEvents: "none" }}>
      <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} />
      {[p, q].map((e, i) => <line key={i} x1={e.x - nx} y1={e.y - ny} x2={e.x + nx} y2={e.y + ny} />)}
      <rect x={(p.x + q.x) / 2 - label.length * 3.6 - 4} y={(p.y + q.y) / 2 - 8} width={label.length * 7.2 + 8} height="16" rx="3" fill="var(--bg)" stroke="none" />
      <text x={(p.x + q.x) / 2} y={(p.y + q.y) / 2 + 4} textAnchor="middle" fontSize="11" fill={color} stroke="none">{label}</text>
    </g>
  );
};

/** Code, pin and computer, side by side: press a key and watch the signal travel. */
export function Bench({ pressed, press, keys, auto }: any) {
  const [hist, setHist] = useState<number[][]>(() => Array.from({ length: 6 }, () => Array(56).fill(0)));
  const [log, setLog] = useState<string[]>([]);
  const now = useRef<number | null>(pressed);
  now.current = pressed;
  const touched = useRef(false);
  useEffect(() => { const t = setInterval(() => setHist((h) => h.map((row, i) => [...row.slice(1), now.current === i ? 1 : 0])), 90); return () => clearInterval(t); }, []);
  useEffect(() => { if (pressed !== null) setLog((l) => [`${keys[pressed][0]}`, ...l].slice(0, 3)); }, [pressed]);
  useEffect(() => {
    if (!auto) return;
    let i = 0;
    const t = setInterval(() => { if (!touched.current) press(i++ % 6); }, 2400);
    return () => clearInterval(t);
  }, [auto]);
  const Head = ({ children }: any) => <p className="mb-1 text-[9.5px] text-muted">{children}</p>;
  const n = pressed ?? "n";
  const code = [`if (pressed(KEY[${n}])) {`, `  Keyboard.send(shortcut[${n}]);`, `}`, `knob.update();`];
  return (
    <div onPointerDown={() => (touched.current = true)} className="grid h-[148px] shrink-0 grid-cols-[1.15fr_1.3fr_.8fr] border-line border-t bg-chrome font-mono text-[11px]">
      <div className="border-line border-r px-3 py-2">
        <Head>Firmware · macropad.ino</Head>
        {code.map((l, i) => <p key={i} className={cn("whitespace-pre rounded px-1 leading-[22px]", pressed !== null && i < 2 ? "bg-accent/18 text-fg" : "text-muted")}>{l}</p>)}
      </div>
      <div className="border-line border-r px-3 py-2">
        <Head>Pins on the simulated board</Head>
        {hist.map((row, i) => (
          <div key={i} className="flex h-[17px] items-center gap-2">
            <span className={cn("w-5", pressed === i ? "text-accent" : "text-muted")}>D{i + 2}</span>
            <svg viewBox="0 0 224 14" preserveAspectRatio="none" className="h-3 flex-1"><polyline fill="none" stroke={row.some(Boolean) ? "#f2914a" : "var(--muted)"} strokeWidth="1.3" points={row.map((v, x) => `${x * 4},${v ? 2 : 12} ${x * 4 + 4},${v ? 2 : 12}`).join(" ")} /></svg>
          </div>
        ))}
      </div>
      <div className="px-3 py-2">
        <Head>Windows receives</Head>
        {log.length === 0 && <p className="text-muted">press a key</p>}
        {log.map((l, i) => <p key={i + l} className={cn("leading-[22px]", i === 0 ? "pop text-accent" : "text-muted")}>› {l}</p>)}
      </div>
    </div>
  );
}

const armSolids = (t: number): Solid[] => [
  { id: "base", x: 0, y: 10, z: 0, w: 132, d: 72, h: 6, color: "#2c2f36" },
  { id: "box", x: 30, y: 10, z: 6, w: 46, d: 46, h: 28, color: "#3d414b" },
  { id: "lid", x: 30, y: 10, z: 34 + t * 24, w: 50, d: 50, h: 5, color: "#6a6f7a" },
  { id: "servo", x: -40, y: 10, z: 6, w: 18, d: 24, h: 24, color: "#2f5d8a" },
  { id: "post", x: -40, y: 10, z: 30, w: 9, d: 9, h: 2 + t * 24, color: "#8b8f99" },
  { id: "arm", x: -11, y: 10, z: 34 + t * 24 - 6, w: 66, d: 9, h: 5, color: "#f2914a" },
  { id: "btn", x: -46, y: 40, z: 6, w: 12, d: 12, h: t > 0.02 ? 3 : 6, color: "#c64b4b", round: 16 },
];

/** The home screen shows the promise running: button, code, part. */
export function HomeTwin() {
  const [ms, setMs] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setMs((m) => (m + 50) % 4200), 50);
    return () => clearInterval(t);
  }, []);
  const ease = (x: number) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
  const t = ms < 2400 ? ease((ms - 700) / 800) : 1 - ease((ms - 2600) / 800);
  const line = ms < 500 ? -1 : ms < 800 ? 0 : ms < 2500 ? 1 : 2;
  return (
    <figure className="overflow-hidden rounded-xl border border-line bg-card">
      <div className="grid-bg relative h-[330px]">
        <Model solids={armSolids(t)} scale={4.5} cy={95} floor fixedView>
          {(P: any) => <>{dim(P, [-66, 50, 0], [66, 50, 0], "132 mm")}{dim(P, [62, 36, 34], [62, 36, 39 + t * 24], `${Math.round(t * 24)} mm`, "#f2914a")}</>}
        </Model>
        <span className="absolute top-3 left-3 font-mono text-[10px] text-muted">Desk arm · example, running</span>
      </div>
      <div className="border-line border-t bg-chrome px-3 py-2 font-mono text-[11px] leading-[20px]">
        {["if (digitalRead(BUTTON) == LOW) {", "  lid.write(70);   // lift", "} else lid.write(0);"].map((l, i) => <p key={l} className={cn("whitespace-pre rounded px-1", line === i ? "bg-accent/18 text-fg" : "text-muted")}>{l}</p>)}
      </div>
    </figure>
  );
}

export const Thumb = ({ solids, scale }: { solids: Solid[]; scale: number }) => (
  <span className="pointer-events-none block h-14 w-full"><Model solids={solids} scale={scale} cy={20} fixedView /></span>
);
export const armThumb = armSolids(0.6);

/** A top view that draws itself in as the answers arrive. */
export function Sketch({ known }: { known: boolean }) {
  return (
    <svg viewBox="0 0 440 290" className="w-full" fill="none" stroke="currentColor" strokeWidth="1.2" role="img" aria-label="Top view sketch of the macropad">
      <rect x="70" y="30" width="300" height="220" rx="14" strokeDasharray={known ? "" : "5 6"} className={known ? "draw" : ""} />
      {known ? (
        <>
          {[0, 1, 2, 3, 4, 5].map((i) => <g key={i}><rect className="draw" x={96 + (i % 3) * 68} y={96 + Math.floor(i / 3) * 68} width="56" height="56" rx="8" /><text x={124 + (i % 3) * 68} y={129 + Math.floor(i / 3) * 68} textAnchor="middle" fontSize="13" fill="currentColor" stroke="none">{i + 1}</text></g>)}
          <circle className="draw" cx="330" cy="68" r="24" stroke="#f2914a" /><line x1="330" y1="68" x2="330" y2="48" stroke="#f2914a" />
          <g stroke="var(--muted)"><path d="M70 268H370M70 262v12M370 262v12M46 30V250M40 30h12M40 250h12" /></g>
          <g fill="var(--muted)" stroke="none" fontSize="11"><text x="220" y="284" textAnchor="middle">108 mm</text><text x="32" y="140" textAnchor="middle" transform="rotate(-90 32 140)">84 mm</text></g>
        </>
      ) : <text x="220" y="146" textAnchor="middle" fontSize="13" fill="var(--muted)" stroke="none">size and layout: waiting for your answers</text>}
    </svg>
  );
}

/** How your AI, openform and your files connect, drawn as wiring. */
export function Wiring({ agent }: { agent: string }) {
  const node = (x: number, a: string, b: string, on = false) => (
    <g><rect x={x} y="14" width="128" height="50" rx="8" fill="var(--card)" stroke={on ? "#f2914a" : "var(--line)"} />
      <text x={x + 64} y="36" textAnchor="middle" fontSize="12.5" fontWeight="600" fill="var(--fg)">{a}</text>
      <text x={x + 64} y="52" textAnchor="middle" fontSize="10" fill="var(--muted)">{b}</text>
      {[x, x + 128].map((px) => <circle key={px} cx={px} cy="39" r="3.5" fill="var(--bg)" stroke="#f2914a" />)}
    </g>
  );
  return (
    <svg viewBox="-6 0 492 80" className="w-full" role="img" aria-label="Your AI connects to openform, which works on your project folder">
      <path d="M128 39H176M304 39H352" stroke="#f2914a" strokeWidth="1.6" className="flow" fill="none" />
      {node(0, agent, "your account")}{node(176, "openform", "asks before it starts", true)}{node(352, "Your folder", "plain files")}
    </svg>
  );
}

/** Exploded assembly drawing: each balloon number is a line in the parts list. */
export function Assembly({ solids, hot }: { solids: Solid[]; hot: string | null }) {
  const balloon = (P: any, at: number[], to: number[], n: number, id: string) => {
    const a = P(...at), x = a.x + to[0], y = a.y + to[1], on = hot === id;
    return (
      <g key={n} style={{ pointerEvents: "none" }}>
        <line x1={a.x} y1={a.y} x2={x} y2={y} stroke={on ? "#f2914a" : "var(--muted)"} /><circle cx={a.x} cy={a.y} r="2.5" fill="var(--fg)" />
        <circle cx={x} cy={y} r="14" fill={on ? "#f2914a" : "var(--bg)"} stroke={on ? "#f2914a" : "var(--muted)"} strokeWidth="1.4" />
        <text x={x} y={y + 4} textAnchor="middle" fontSize="12" fontWeight="700" fill={on ? "#1a0d03" : "var(--fg)"}>{n}</text>
      </g>
    );
  };
  return (
    <Model solids={solids.map((s) => ({ ...s, hot: false, color: hot && (s.id === hot || s.id.startsWith(hot)) ? "#f2914a" : s.color }))} explode={1.15} scale={3.7} cy={95} fixedView>
      {(P: any) => <>
        {balloon(P, [-35, -10, 43], [-105, 0], 1, "board")}
        {balloon(P, [-13, 12, 90], [-150, -35], 2, "key")}
        {balloon(P, [-34, 12, 93], [-115, 45], 3, "key")}
        {balloon(P, [34, -18, 110], [100, -20], 4, "knob")}
        {balloon(P, [46, 30, 12], [70, 55], 5, "case")}
      </>}
    </Model>
  );
}
