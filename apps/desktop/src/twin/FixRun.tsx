// The one next step after a run that found a problem: the AI puts it right.
import { SendToAi } from "../sessions/SendToAi";
import { visible } from "../sessions/visible";

const plain = (text: string) => visible(text).replace(/\s+/g, " ");

export const fixRequest = (problems: readonly string[], seconds: number) =>
  [
    `openform ran this design in its simulation for ${seconds} s and found:`,
    ...problems.map((text, n) => `${n + 1}. ${plain(text)}`),
    'Please change the design so that this no longer happens. If a part that openform knows does the job better, use it. Then run "check", "wiring" and "run", and tell me in a few words what you changed and what is still open.',
  ].join("\n");

export function FixRun({ problems, seconds }: { problems: readonly string[]; seconds: number }) {
  if (!problems.length) return null;
  return (
    <div className="grid justify-items-start gap-1">
      <SendToAi label={(agent) => `Ask ${agent} to fix it`} text={() => fixRequest(problems, seconds)} />
    </div>
  );
}
