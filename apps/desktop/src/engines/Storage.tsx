// What the engines take on disk, and how to take any of it away.

import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@openform/ui";
import { useRef, useState } from "react";
import { DRAFT_KEYS } from "../drafts";
import { Details } from "./Details";
import { Progress } from "./Downloads";
import { link } from "./manager";
import { useCommand, useEngines } from "./use";
import { size } from "./words";

function RemoveEverything({ onRemoved }: { onRemoved: () => void }) {
  const { list, cacheBytes } = useEngines();
  const { problem, run } = useCommand();
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const [note, setNote] = useState<string>();
  const keep = useRef<HTMLButtonElement>(null);
  const installed = list.filter((e) => e.state === "installed");
  return (
    <div>
      <Button
        variant="destructive"
        onClick={() => {
          setDone(false);
          setAsking(true);
        }}
      >
        Remove engines, keys, caches and screen settings…
      </Button>
      <p role="status">
        {done && "Removed. Your projects are as they were."}
        {done && note && ` ${note}`}
      </p>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="sm:max-w-md" initialFocus={keep}>
          <DialogHeader>
            <DialogTitle>Remove all of this from this computer?</DialogTitle>
            <DialogDescription>
              This cannot be undone. Your projects stay where they are, with any text in them that is not saved yet. So
              do your choices for the AI connections, and the sign-ins of their programs.
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc pl-5">
            <li>
              Engines: {installed.length ? installed.map((e) => e.name).join(", ") : "none installed"}
              {installed.length > 0 && ` (${size(installed.reduce((sum, e) => sum + e.installedBytes, 0))})`},
              unfinished downloads and older files ({size(list.reduce((sum, e) => sum + e.leftoverBytes, 0))})
            </li>
            <li>API keys that you gave openform, from your system's keychain</li>
            <li>Caches ({size(cacheBytes)})</li>
            <li>Screen settings, such as the theme, the panel layout and recent projects</li>
          </ul>
          {problem && (
            <p role="alert" className="text-status-warn">
              {problem}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button ref={keep} variant="outline" onClick={() => setAsking(false)}>
              Keep everything
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                const removed = async () => setNote(await link.removeEverything());
                if (!(await run(removed))) return;
                // What is on screen goes back first, or it would be stored again.
                onRemoved();
                // The screen's own settings are kept by the page, not by the core.
                // Text typed for a project and not yet saved is kept with the projects.
                for (const key of Object.keys(localStorage))
                  if (!key.startsWith(DRAFT_KEYS)) localStorage.removeItem(key);
                setAsking(false);
                setDone(true);
              }}
            >
              Remove it all
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function Storage({ onRemoved }: { onRemoved: () => void }) {
  const { list, cacheBytes } = useEngines();
  const { problem, run } = useCommand();
  return (
    <section aria-labelledby="storage" className="grid gap-2">
      <div className="mb-3">
        <h2 id="storage" className="font-semibold text-base">
          Engines and storage
        </h2>
        <p className="mt-1 text-muted-foreground">Programs openform downloads when a project first needs them.</p>
      </div>
      <ul className="pixel-card divide-y divide-border rounded-2xl bg-card px-5">
        {list.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-4">
            <span>
              {e.name} <span className="text-muted-foreground">{e.version}</span>
              <br />
              <span className="text-muted-foreground">
                {e.state === "installed"
                  ? `${size(e.installedBytes)} on disk, ${e.licence}`
                  : e.state === "downloading"
                    ? "Downloading"
                    : e.receivedBytes > 0
                      ? `Stopped with ${size(e.receivedBytes)} of ${size(e.downloadBytes)} on disk`
                      : "Not installed"}
              </span>
            </span>
            {e.state === "downloading" ? (
              <Progress engine={e} />
            ) : e.state === "installed" ? (
              <Button size="sm" variant="outline" onClick={() => void run(() => link.remove(e.id))}>
                Remove {e.name}
              </Button>
            ) : (
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void run(() => link.install(e.id))}>
                  {e.receivedBytes > 0 ? "Carry on downloading" : `Download ${e.name}`}
                </Button>
                {e.receivedBytes > 0 && (
                  <Button size="sm" variant="outline" onClick={() => void run(() => link.remove(e.id))}>
                    Remove what arrived
                  </Button>
                )}
              </span>
            )}
            {e.leftoverBytes > 0 && (
              <span className="flex basis-full flex-wrap items-center gap-2">
                {size(e.leftoverBytes)} of older files
                <Button size="sm" variant="outline" onClick={() => void run(() => link.removeLeftovers(e.id))}>
                  Remove older files of {e.name}
                </Button>
              </span>
            )}
            {e.state !== "installed" && e.state !== "downloading" && (
              <details className="basis-full">
                {/* What it takes and where from stays in sight, and the rest is a press away. */}
                <summary className="cursor-pointer text-muted-foreground">
                  {size(e.downloadBytes)} to download from {e.hosts.join(", ")}
                </summary>
                <div className="pt-2">
                  <Details engine={e} />
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">Caches: {size(cacheBytes)}</p>
      {problem && (
        <p role="alert" className="text-status-warn">
          {problem}
        </p>
      )}
      <RemoveEverything onRemoved={onRemoved} />
    </section>
  );
}
