// Fetching a program that is missing, for the settings and for the first start.

import type { ConnectionSetup } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useEffect, useRef } from "react";
import { Details } from "../engines/Details";
import { Progress } from "../engines/Downloads";
import { link } from "../engines/manager";
import { useCommand, useEngines } from "../engines/use";
import { size } from "../engines/words";
import { visible } from "../sessions/visible";
import { getProgram } from "../transport";
import type { ConnectionsStore } from "./store";

/** A program is there, or gone, as soon as its engine is. */
export function useFollowEngines(store: ConnectionsStore | undefined) {
  const engines = useEngines()
    .list.filter((e) => e.state === "installed")
    .map((e) => e.id)
    .join(" ");
  const known = useRef(engines);
  useEffect(() => {
    if (known.current === engines) return;
    known.current = engines;
    void store?.read();
  }, [engines, store]);
}

/** Whether the maker's own page is where to get it: the program itself is not here. */
export const toDownload = (of: ConnectionSetup) =>
  of.state === "not_installed" &&
  !of.provider.startsWith("other/") &&
  (!of.gets.length || of.gets.includes(of.provider));

export function DownloadHere({ of }: { of: ConnectionSetup }) {
  const { problem, run } = useCommand();
  return (
    <>
      <Button
        variant="link"
        className="h-auto min-h-6 p-0"
        aria-label={`Download here: ${of.title}`}
        onClick={() => void run(async () => void (await getProgram(of.provider)))}
      >
        Download here
      </Button>
      {problem && (
        <span role="alert" className="text-status-warn">
          {problem}
        </span>
      )}
    </>
  );
}

/** Fetches what is missing. All that the gate's question would show stands beside the
 * button, because the press is the user's yes (decision 0010). */
export function Get({ of, onGet }: { of: ConnectionSetup; onGet: () => void }) {
  const { list } = useEngines();
  const { problem, run } = useCommand();
  const missing = list.filter((e) => of.gets.includes(e.id) && e.state !== "installed");
  if (!missing.length) return null;
  const downloading = missing.filter((e) => e.state === "downloading");
  // Claude Code itself is there, and only openform's own part is missing.
  const words = of.gets.includes(of.provider) ? `Get ${of.title}` : `Get what ${of.title} needs here`;
  const all = (act: (id: string) => Promise<void>, which = missing) =>
    void run(async () => {
      for (const { id } of which) await act(id);
    });
  return (
    <div className="grid gap-1.5">
      {missing.map((e) => (
        <div key={e.id} className="grid gap-1">
          <p className="font-medium">{e.name}</p>
          {e.state === "downloading" ? (
            <Progress engine={e} />
          ) : (
            <>
              {/* Size and hosts stay in sight, the rest of what the yes is for is one press away. */}
              <p className="break-words text-muted-foreground">
                {size(e.downloadBytes)} from {e.hosts.join(", ")}
              </p>
              <details>
                <summary className="min-h-6 cursor-pointer text-muted-foreground">What is downloaded</summary>
                <Details engine={e} />
              </details>
            </>
          )}
          {e.problem && <p className="break-words text-status-warn">{visible(e.problem)}</p>}
        </div>
      ))}
      {problem && (
        <p role="alert" className="text-status-warn">
          {problem}
        </p>
      )}
      {/* One button for both, so that it keeps the focus. */}
      <Button
        variant={downloading.length ? "outline" : "default"}
        size="sm"
        className="justify-self-start"
        onClick={() => {
          if (downloading.length) return all(link.cancel, downloading);
          onGet();
          all(link.install);
        }}
      >
        {downloading.length ? "Stop downloading" : words}
      </Button>
    </div>
  );
}
