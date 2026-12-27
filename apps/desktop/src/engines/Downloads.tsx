// Asks before an engine is downloaded, and shows downloads wherever the user is.

import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@openform/ui";
import { useRef } from "react";
import { type Engine, link } from "./manager";
import { useCommand, useEngines } from "./use";
import { size } from "./words";

export function Progress({ engine }: { engine: Engine }) {
  const name = `Downloading ${engine.name}`;
  return (
    <span className="flex items-center gap-2">
      <progress aria-label={name} max={engine.downloadBytes} value={engine.receivedBytes} />
      <span>
        {size(engine.receivedBytes)} of {size(engine.downloadBytes)}
      </span>
    </span>
  );
}

function Consent({ engine }: { engine: Engine }) {
  const { problem, run } = useCommand();
  const notNow = useRef<HTMLButtonElement>(null);
  const decline = () => void run(() => link.decline(engine.id));
  return (
    // Closing it any way means "not now".
    <Dialog open onOpenChange={(open) => !open && decline()}>
      <DialogContent className="sm:max-w-md" initialFocus={notNow} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Download {engine.name}?</DialogTitle>
          <DialogDescription>This project needs it. openform asks once for each engine.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Version</dt>
          <dd>{engine.version}</dd>
          <dt className="text-muted-foreground">Download</dt>
          <dd>{size(engine.downloadBytes)}</dd>
          <dt className="text-muted-foreground">On disk</dt>
          <dd>{size(engine.installedBytes)}</dd>
          <dt className="text-muted-foreground">Licence</dt>
          <dd>{engine.licence}</dd>
          <dt className="text-muted-foreground">From</dt>
          <dd className="break-all">{engine.source}</dd>
        </dl>
        {problem && (
          <p role="alert" className="text-status-warn">
            {problem}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button ref={notNow} variant="outline" onClick={decline}>
            Not now
          </Button>
          <Button onClick={() => void run(() => link.install(engine.id))}>Download</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function Downloads() {
  const { list } = useEngines();
  const { problem, run } = useCommand();
  const wanted = list.find((e) => e.state === "wanted");
  // A screen reader hears the start, the end and a failure, not every figure.
  const started = useRef(new Set<string>()).current;
  for (const e of list) if (e.state === "downloading") started.add(e.id);
  const news = list
    .map((e) => {
      if (e.state === "downloading") return `Downloading ${e.name}.`;
      if (e.state === "failed") return `${e.name} was not downloaded. ${e.problem ?? ""}`;
      return e.state === "installed" && started.has(e.id) ? `${e.name} is downloaded.` : "";
    })
    .join(" ")
    .trim();
  return (
    <>
      <p role="status" aria-label="Downloads" className="sr-only">
        {news}
      </p>
      <div>
        {list.map(
          (e) =>
            e.state === "downloading" && (
              <p key={e.id} className="flex flex-wrap items-center gap-3 border-b px-3 py-1.5">
                <span>{e.name}</span>
                <Progress engine={e} />
                <Button size="sm" variant="outline" onClick={() => void run(() => link.cancel(e.id))}>
                  Stop downloading
                </Button>
              </p>
            ),
        )}
        {list.map(
          (e) =>
            e.state === "failed" && (
              <p key={e.id} className="flex flex-wrap items-center gap-3 border-b px-3 py-1.5 text-status-warn">
                <span>
                  {e.name} was not downloaded. {e.problem}
                </span>
                <Button size="sm" variant="outline" onClick={() => void run(() => link.install(e.id))}>
                  Try again
                </Button>
              </p>
            ),
        )}
        {problem && (
          <p role="alert" className="border-b px-3 py-1.5 text-status-warn">
            {problem}
          </p>
        )}
      </div>
      {wanted && <Consent key={wanted.id} engine={wanted} />}
    </>
  );
}
