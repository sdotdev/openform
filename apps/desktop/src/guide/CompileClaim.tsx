import { useEffect, useState } from "react";
import { useProject } from "../context";
import { lateResults } from "../results/tests";
import { claimsCompiled } from "./compiled";

/** Under the last reply, when it says a program compiled and openform has no build of it as it is now. */
export function CompileClaim({ text }: { text: string }) {
  const { opened, session } = useProject();
  const { project } = opened;
  const [wrong, setWrong] = useState(false);
  const claims = claimsCompiled(text);
  useEffect(() => {
    if (!claims) return setWrong(false);
    let gone = false;
    const built = project.artifacts.some((a) => a.id === "firmware" && a.kind === "firmware");
    void (built ? lateResults(session.ask, project.manifest.id) : Promise.resolve(undefined)).then((late) => {
      if (!gone) setWrong(!late || late.has("firmware"));
    });
    return () => {
      gone = true;
    };
  }, [claims, project, session]);
  if (!wrong) return null;
  return (
    <p role="note" className="rounded-md border border-status-warn p-2 text-sm">
      openform has not built the program as it is now, whatever the reply says. Only a build card or the Build button
      shows that it compiled.
    </p>
  );
}
