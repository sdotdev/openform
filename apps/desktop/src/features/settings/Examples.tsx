// The projects that come with openform, each to be loaded as a copy of one's own.

import { Button } from "@openform/ui";

/** By the keys that the core knows them by (crates/core/src/example.rs). */
const ALL = [
  ["robot-arm", "Robot arm", "An arm that reaches and grips."],
  ["waving-cat", "Waving cat", "A cat that waves its paw."],
  ["desk-lamp", "Desk lamp", "A lamp that looks up."],
  ["rocket", "Rocket", "A rocket that lifts off."],
  ["car", "Car", "A small car."],
  ["flower", "Flower", "A flower that opens its petals and lights up when you press its button."],
  ["desk-robot", "AI desk robot", "A small robot that listens, looks and talks back."],
  ["drawing-robot", "Drawing robot", "A pen arm that draws what you draw, write or open in its app."],
  ["desk-arm-fixed", "Desk arm", "A small arm that turns up while you hold a button."],
  ["calculator", "Calculator", "A scientific calculator that you type on, with its answers on a small screen."],
  ["every-part", "Every part", "Every electrical part openform knows, side by side."],
] as const;

export function Examples({ onLoad }: { onLoad: (key: string) => void }) {
  return (
    <ul className="divide-y divide-border rounded-2xl bg-card px-5">
      {ALL.map(([key, name, note]) => (
        <li key={key} className="flex min-h-19 items-center justify-between gap-3 py-4">
          <div>
            <p className="font-semibold">{name}</p>
            <p className="text-muted-foreground">{note}</p>
          </div>
          <Button variant="secondary" aria-label={`Load ${name}`} onClick={() => onLoad(key)}>
            Load
          </Button>
        </li>
      ))}
    </ul>
  );
}
