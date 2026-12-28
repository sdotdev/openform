import { Button } from "@openform/ui";

/** Asks before something is taken back that the user has changed since. */
export function Changed({
  why,
  what,
  anyway,
  keep,
  go,
}: {
  why: string;
  what: string[];
  /** What the button says that deletes the changes. */
  anyway: string;
  keep: () => void;
  go: () => void;
}) {
  return (
    <div role="alert" className="grid gap-2 text-status-warn">
      <p>{why}</p>
      <ul className="list-disc pl-5 wrap-anywhere">
        {[...new Set(what)].map((each) => (
          <li key={each}>{each}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={keep}>
          Keep it
        </Button>
        <Button variant="destructive" onClick={go}>
          {anyway}
        </Button>
      </div>
    </div>
  );
}
