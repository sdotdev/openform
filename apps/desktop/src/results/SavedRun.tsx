import type { Simulation } from "@openform/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { useProject } from "../context";
import type { TwinStore } from "../twin/store";
import { resultOf, savedRunsOf } from "./saved-runs";

/** The first few, and how many more there are. */
function some(names: string[]) {
  const [first, more] = [names.slice(0, 3), names.length - 3];
  return `${first.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** Which version of the project the saved result of this run is about. */
export function SavedRun({ twin, simulation }: { twin: TwinStore; simulation: Simulation }) {
  const { session, opened } = useProject();
  const store = savedRunsOf(twin, session);
  const { saving, problem } = useSyncExternalStore(store.subscribe, store.getState);
  const { project, access } = opened;
  const { manual } = useSyncExternalStore(twin.subscribe, twin.getState);
  useEffect(() => void store.look(project), [store, project]);
  const result = resultOf(project, simulation);
  const version = result?.latest;
  const since = result && store.since(project, simulation, result);
  const when = version && new Date(version.made_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
  return (
    <section aria-label="Saved result">
      <p role="status" className="text-xs text-muted-foreground">
        {saving
          ? "Saving the result…"
          : twin.unsaved && manual
            ? `You are pressing the parts, so this run is not saved.${simulation.inputs.length ? " Choose Demo for one that is." : " Press Stop, then Start, for one that is."}`
            : twin.unsaved
              ? "The agent played this run, so it is not saved. Press Start to make your own."
              : !result
                ? access.mode === "read_write"
                  ? "A run that reaches its end is saved, with the version of the project that it tested."
                  : "The result is not saved, because this project is open for reading only."
                : since === undefined
                  ? `Result saved as version ${version?.version}, ${when}.`
                  : since.length === 0
                    ? `Result saved as version ${version?.version}, ${when}. It is about the project as it is now.`
                    : null}
      </p>
      {!saving && since && since.length > 0 && (
        <p className="text-status-warn">
          {`The saved result, version ${version?.version} of ${when}, is out of date. Changed since: ${some(since)}. Run it again to test the project as it is now.`}
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-1 rounded-md border-2 border-status-clash p-2">
          This run was not saved. {problem}
        </p>
      )}
    </section>
  );
}
