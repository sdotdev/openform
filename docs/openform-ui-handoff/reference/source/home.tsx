// The app's home: one clear place to start, then your projects.
import React from "react";
import { LuChevronRight, LuFolderOpen } from "react-icons/lu";
import EmptyState from "./kokonutui/empty-state";
import { Model, type Solid } from "./model";
import { Button, cn } from "./ui";

const view = (solids: Solid[], scale: number) => <span className="pointer-events-none block h-full w-full"><Model solids={solids} scale={scale} cy={15} floor fixedView /></span>;
const plant: Solid[] = [
  { id: "p", x: 0, y: 0, z: 0, w: 52, d: 52, h: 34, color: "#3a3d46", round: 20 },
  { id: "s", x: 0, y: 0, z: 34, w: 44, d: 44, h: 2, color: "#5b4636", round: 20 },
  { id: "l", x: 0, y: 0, z: 36, w: 14, d: 14, h: 30, color: "#2f8f63", round: 12 },
  { id: "b", x: 40, y: 18, z: 0, w: 20, d: 28, h: 14, color: "#2f5d8a" },
];
const dimmer: Solid[] = [
  { id: "c", x: 0, y: 0, z: 0, w: 74, d: 58, h: 18, color: "#2c2f36" },
  { id: "k", x: -12, y: 0, z: 18, w: 28, d: 28, h: 14, color: "#8b8f99", round: 24 },
  { id: "led", x: 24, y: 0, z: 18, w: 10, d: 10, h: 7, color: "#f2914a", round: 12 },
];

export function Home({ empty, composer, pad, arm, step, setStep, openDemo }: any) {
  const next = step >= 10 && step < 12 ? "Ready to flash" : step === 7 ? "The knob hits key 3" : "Set your shortcuts";
  const projects = [
    { n: "Macropad", solids: pad, sc: 2.9, next, hot: true, when: "2 min ago", open: () => setStep(step >= 6 && step < 12 ? step : 8) },
    { n: "Plant monitor", solids: plant, sc: 3.1, next: "Waiting for your answers", hot: true, when: "Yesterday" },
    { n: "Desk dimmer", solids: dimmer, sc: 3.2, next: "On the board", when: "Thursday" },
    { n: "Desk arm", solids: arm, sc: 2.5, next: "Example", when: "No AI needed", open: openDemo },
  ];
  return (
    <div className="h-full overflow-auto">
      <div className={cn("mx-auto w-full max-w-[1000px] px-6", empty ? "pt-10" : "pt-14")}>
        <div className="mx-auto max-w-[720px]">
          <h1 className="text-center text-[22px] font-semibold tracking-tight">What do you want to make?</h1>
          <div className="composer-focus">{composer}</div>
        </div>
        {empty ? (
          <div className="mt-2 flex justify-center pb-6">
            <EmptyState title="No projects yet" description="Describe something above, or start from one of these." className="min-h-[330px] max-w-[720px]" onCreate={(p) => (p.from === "new" ? openDemo() : undefined)} />
          </div>
        ) : (
          <div className="mt-6 pb-8">
            <div className="mb-3 flex items-center"><h2 className="flex-1 text-[14px] font-medium">Recent projects</h2><Button size="sm"><LuFolderOpen className="size-3.5" />Open folder or CAD file</Button></div>
            <div className="grid grid-cols-4 gap-3">
              {projects.map((p) => (
                <button type="button" key={p.n} onClick={p.open} title={p.open ? "Open " + p.n : "Sample project, not openable in this prototype"} className="group overflow-hidden rounded-2xl border border-line bg-card text-left transition hover:border-accent/60">
                  <span className="block h-[140px] bg-bg">{view(p.solids, p.sc)}</span>
                  <span className="block p-3">
                    <span className="block text-[13.5px] font-medium">{p.n}</span>
                    <span className={cn("mt-0.5 flex items-center gap-0.5 text-[12px]", p.hot ? "text-accent" : "text-muted")}>{p.next}{p.open && <LuChevronRight className="size-3" />}</span>
                    <span className="mt-1.5 block text-[11.5px] text-muted">{p.when}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
