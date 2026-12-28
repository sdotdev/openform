// The foot of a view of the product: what is in it so far, and the step that
// usually comes next. Every figure is a count of the project's own records.
import { Button, horizon, PixelField, Sprite, type SpriteName } from "@openform/ui";
import { ArrowRightIcon } from "lucide-react";
import { useProject } from "../../context";
import { GROUPS, type Views } from "./views";

type Step = Exclude<(typeof GROUPS)[number]["id"], "team">;

const STEPS: Record<Step, { sprite: SpriteName; next: (typeof GROUPS)[number]["id"]; says: string }> = {
  brief: { sprite: "brief", next: "model", says: "Next, look at its shape." },
  model: { sprite: "cube", next: "circuit", says: "Next, join its pins." },
  circuit: { sprite: "chip", next: "code", says: "Next, the code that runs on it." },
  code: { sprite: "code", next: "build", says: "Next, what to get and how to put it together." },
  build: { sprite: "box", next: "brand", says: "Next, give it a name and a look." },
  brand: { sprite: "tag", next: "team", says: "Next, let the team work on it." },
};

const LIGHT = horizon(0.55, 0.3, 1.4);

const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? "" : "s"}` : "");

export function NextBar({ at, views }: { at: Step; views: Views }) {
  const { project } = useProject().opened;
  const step = STEPS[at];
  const next = GROUPS.find((g) => g.id === step.next) as (typeof GROUPS)[number];
  const has = {
    brief: count(project.requirements.length, "requirement"),
    model: count(project.instances.length, "piece"),
    circuit: count(project.wires.length, "wire"),
    code: "",
    build: count(project.parts.length, "part"),
    brand: "",
  }[at];
  return (
    <footer className="relative isolate mt-auto flex shrink-0 overflow-hidden items-center gap-3 border-t bg-card px-3 py-2">
      <div aria-hidden="true" className="absolute inset-y-0 left-0 -z-10 w-80 -translate-x-1/3 text-primary/35">
        <PixelField density={LIGHT} cell={3} arrive={0} />
      </div>
      <Sprite name={step.sprite} className="size-8 shrink-0 text-primary-ink" />
      <p className="min-w-0 flex-1 truncate">
        {has && <span className="font-medium">{has}. </span>}
        <span className="text-muted-foreground">{step.says}</span>
      </p>
      <Button size="sm" variant="secondary" onClick={() => views.go(next.views[0])}>
        {next.title}
        <ArrowRightIcon data-icon="inline-end" />
      </Button>
    </footer>
  );
}
