// How the pieces fit, by their exact shapes: the check, its answers, and what it says nothing about.
import type { FitPair } from "@openform/cad";
import { Button, Status, type Tone } from "@openform/ui";
import { useProject } from "../context";
import { useCad, useCadState } from "./context";
import { FIT, inOrder, leftOpen, pairText, summary } from "./fit";
import { Progress } from "./PartsPanel";

const TONES: Record<FitPair["fit"], [Tone, string]> = {
  overlap: ["clash", "Overlap"],
  not_checked: ["warn", "Not checked"],
  touch: ["info", "Touch"],
  apart: ["idle", "Apart"],
};

/** `shown` is the pair that is lit in the model. */
export function FitPanel({
  shown,
  show,
  close,
}: {
  shown: readonly string[] | undefined;
  show: (pieces: readonly string[] | undefined) => void;
  close: () => void;
}) {
  const { opened } = useProject();
  const { project, access } = opened;
  const cad = useCad();
  const state = useCadState(cad);
  const fit = state?.fit;
  const busy = state?.work !== undefined;
  const name = (id: string) => project.instances.find((i) => i.id === id)?.name ?? "A piece that is gone";
  const report = fit?.read === "done" ? fit.report : undefined;
  const when =
    fit?.read === "done" &&
    fit.made_at &&
    new Date(fit.made_at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
  const since = fit?.read === "done" ? fit.since : undefined;
  return (
    <section
      data-under
      aria-label="How the pieces fit"
      className="-mx-1 grid max-h-72 shrink-0 content-start gap-2 overflow-auto border-t px-1 pt-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">How the pieces fit</h2>
        <div className="ml-auto flex gap-2">
          {/* It stays where it is while it works, so that the keyboard does not lose its place. */}
          {cad && (
            <Button
              size="sm"
              className="aria-disabled:opacity-50"
              variant={report && since?.length === 0 ? "outline" : "default"}
              aria-disabled={busy}
              onClick={() => busy || cad.checkFit()}
            >
              {fit ? "Check again" : "Check now"}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={close}>
            Close
          </Button>
        </div>
      </div>
      {!fit && (
        <p className="text-muted-foreground">
          Compares the exact shapes of the pieces where they are placed, and says which overlap, which touch and how far
          the others are apart.
        </p>
      )}
      {cad && state && <Progress cad={cad} state={state} partId={FIT} />}
      {fit?.read === "failed" && <p className="text-status-warn">The last check cannot be shown. {fit.why}</p>}
      {report && (
        <>
          <p>{summary(report)}</p>
          {since && since.length > 0 && (
            <p className="text-status-warn">
              This is about an earlier design. Changed since: {since.slice(0, 3).join(", ")}
              {since.length > 3 && ` and ${since.length - 3} more`}. Check again.
            </p>
          )}
          {report.pairs.length > 0 && (
            <ul aria-label="Pairs of pieces" className="divide-y">
              {inOrder(report.pairs).map((pair) => {
                const [tone, word] = TONES[pair.fit];
                const key = pair.pieces.join(" ");
                return (
                  <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
                    <Status tone={tone}>{word}</Status>
                    <button
                      type="button"
                      aria-pressed={key === shown?.join(" ")}
                      className="min-h-6 cursor-pointer rounded-sm px-1 text-left underline-offset-4 hover:underline aria-pressed:bg-status-info-soft aria-pressed:font-medium aria-pressed:text-status-info"
                      onClick={() => show(key === shown?.join(" ") ? undefined : pair.pieces)}
                    >
                      {pair.pieces.map(name).join(" and ")}
                    </button>
                    <span className="text-muted-foreground">{pairText(pair)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {report.pairs.some((p) => p.fit === "overlap") && (
            <p className="text-muted-foreground">
              An overlap can be meant, as in a press fit, or be a mistake. openform cannot tell which.
            </p>
          )}
          <div>
            <h3 className="font-medium">Not checked</h3>
            <ul className="list-disc pl-5 text-muted-foreground">
              {leftOpen(project, report).map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
          <p className="text-muted-foreground">
            Pieces less than {report.touch_mm} mm apart, or in each other by less, count as touching.
            {when && ` Checked ${when}, saved as version ${fit?.read === "done" ? fit.version : ""}.`}
            {access.mode === "read_only" && " Not saved, because this project is open for reading only."}
          </p>
        </>
      )}
    </section>
  );
}
