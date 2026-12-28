// Files for other programs: which part, which kind, and what was written before.
import type { Format } from "@openform/cad";
import { Button, Label } from "@openform/ui";
import { useId } from "react";
import { useProject } from "../context";
import { useKept } from "../kept";
import { useCad, useCadState } from "./context";
import { EXPORT, exportsOf, FORMATS } from "./exports";
import { exactOf } from "./fit";
import { Progress } from "./PartsPanel";

const ALL = "all";

export function ExportPanel({ close }: { close: () => void }) {
  const { opened } = useProject();
  const { project, access, folder } = opened;
  const id = useId();
  const cad = useCad();
  const state = useCadState(cad);
  const [chosen, choose] = useKept<{ what: string; format: Format }>("export", { what: ALL, format: "step" });
  const parts = project.parts.filter((p) => exactOf(project, p.id));
  // It may have been taken out of the project since.
  const what = parts.some((p) => p.id === chosen.what) ? chosen.what : ALL;
  const { format } = chosen;
  const busy = state?.work !== undefined;
  const files = exportsOf(project);
  return (
    <section
      data-under
      aria-label="Export"
      className="-mx-1 grid max-h-80 shrink-0 content-start gap-2 overflow-auto border-t px-1 pt-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">Export</h2>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={close}>
          Close
        </Button>
      </div>
      {access.mode === "read_only" ? (
        <p className="text-muted-foreground">This project is open for reading only, so no file can be written.</p>
      ) : parts.length === 0 ? (
        <p className="text-muted-foreground">
          No part has an exact shape yet. Open a CAD file or make a part from code in Parts.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={id}>What</Label>
            <select
              id={id}
              className="h-7 max-w-full rounded-md border border-input bg-background px-1.5"
              value={what}
              onChange={(e) => choose({ what: e.target.value, format })}
            >
              <option value={ALL}>The whole product, as designed</option>
              {parts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <fieldset className="grid gap-1">
            <legend className="sr-only">Kind of file</legend>
            {(Object.keys(FORMATS) as Format[]).map((kind) => (
              <label key={kind} className="flex items-baseline gap-2">
                <input
                  type="radio"
                  name={`${id}-kind`}
                  checked={format === kind}
                  onChange={() => choose({ what, format: kind })}
                />
                <span>
                  {FORMATS[kind].name} <span className="text-muted-foreground">{FORMATS[kind].use}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div>
            <Button
              size="sm"
              className="aria-disabled:opacity-50"
              aria-disabled={busy || !cad}
              onClick={() => busy || cad?.exportAs(what === ALL ? undefined : what, format)}
            >
              Write the file
            </Button>
          </div>
        </>
      )}
      {cad && state && <Progress cad={cad} state={state} partId={EXPORT} />}
      {files.length > 0 && (
        <div>
          <h3 className="font-medium">Files in the project</h3>
          <p className="break-all text-muted-foreground">
            In the folder <span className="font-mono text-xs">{folder}</span>
          </p>
          <ul aria-label="Files in the project" className="divide-y">
            {files.map((file) => {
              const since = state?.since[file.id];
              return (
                <li key={file.id} className="py-1.5">
                  <span className="break-all font-mono text-xs">{file.versions.at(-1)?.files[0]?.path}</span>{" "}
                  <span className="text-muted-foreground">{file.name}</span>
                  {since && since.length > 0 && (
                    <p className="text-status-warn">
                      Out of date. Changed since: {since.slice(0, 3).join(", ")}
                      {since.length > 3 && ` and ${since.length - 3} more`}. Write it again.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <p className="text-muted-foreground">
        openform does not check whether a part can be printed or cut. Look at it in the program for your machine first.
      </p>
    </section>
  );
}
