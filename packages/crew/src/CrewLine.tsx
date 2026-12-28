// One line of the log: a sentence, which opens to what came of it.
import { Answer, type Draw, Step, type StepTone } from "@openform/ui/components/step";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type ArtifactName, clock, type LogLine, lineText, oneLine } from "./crew";

/** Without a Markdown reader, the words are shown as they were written. */
export const PLAIN: Draw = {
  words: (text) => <span className="crew-words">{text}</span>,
  plain: (text) => text,
};

const tones: Record<NonNullable<LogLine["step"]>["outcome"], [state: string, tone: StepTone]> = {
  running: ["Running", "quiet"],
  completed: ["Done", "done"],
  refused: ["Refused", "failed"],
  stopped: ["Stopped", "quiet"],
  withdrawn: ["Did not start", "quiet"],
  failed: ["Failed", "failed"],
  interrupted: ["Interrupted", "warning"],
};

/** Drawn only while it is open, so that a long log stays light. */
function More({ title, children }: { title: string; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="crew-more" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <ChevronRight size={14} aria-hidden />
        <span>{title}</span>
      </summary>
      {open && <div>{children()}</div>}
    </details>
  );
}

export function CrewLine({
  line,
  artifactName,
  draw = PLAIN,
}: {
  line: LogLine;
  artifactName?: ArtifactName | undefined;
  draw?: Draw | undefined;
}) {
  const text = draw.plain(lineText(line, artifactName));
  const { body, step } = line;
  if (step) {
    const [state, tone] = tones[step.outcome];
    // Who did it, and then what. How it ended is shown beside them.
    const who = lineText(line, artifactName).split(":", 1)[0] as string;
    return (
      <Step name={draw.plain(`${who}: ${step.name}`)} state={state} tone={tone}>
        {body ? <Answer text={body} draw={draw} /> : undefined}
      </Step>
    );
  }
  // Nothing to open when the sentence already says all of it.
  if (!body || body.trim() === oneLine(body)) return <span>{text}</span>;
  return <More title={text}>{() => <Answer text={body} draw={draw} />}</More>;
}

export function TimedLine({ line, ...rest }: Parameters<typeof CrewLine>[0]) {
  return (
    <>
      <time dateTime={line.at}>{clock.format(new Date(line.at))}</time>
      <CrewLine line={line} {...rest} />
    </>
  );
}
