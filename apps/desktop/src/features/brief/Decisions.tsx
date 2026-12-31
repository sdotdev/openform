// What was decided and why: `decisions.md` in the project folder. Agents add to
// it and read it through openform's tools; the user changes it as any file.
import type { ProjectFile, ProjectPath } from "@openform/contracts";
import { Button } from "@openform/ui";
import { Pencil as PencilIcon } from "@openform/ui/icons";
import { lazy, Suspense, useCallback, useContext, useEffect, useState } from "react";
import { useProject } from "../../context";
import { openNext } from "../../files/FilesPanel";
import { ViewsContext } from "../shell/views";

const Markdown = lazy(() => import("./Markdown"));
const PATH = "decisions.md" as ProjectPath;
const FIRST = "# Decisions\n\n- ";

export function Decisions() {
  const { session, opened } = useProject();
  const id = opened.project.manifest.id;
  const readOnly = opened.access.mode === "read_only";
  const views = useContext(ViewsContext);
  // `null` when there is no such file yet, `undefined` until that is known.
  const [file, setFile] = useState<ProjectFile | null>();
  const [failed, setFailed] = useState("");

  const look = useCallback(async () => {
    const reply = await session.ask({ command: "read_file", args: { project_id: id, path: PATH } });
    if (reply.result === "done" && reply.answer.answer === "project_file") setFile(reply.answer.value);
    else if (reply.result === "failed" && reply.error.code === "not_found") setFile(null);
  }, [session, id]);

  // An agent may write it while the brief is open.
  useEffect(() => {
    void look();
    const timer = setInterval(() => document.visibilityState === "visible" && void look(), 3000);
    return () => clearInterval(timer);
  }, [look]);

  if (!views || file === undefined || (file === null && readOnly)) return null;
  const change = async () => {
    setFailed("");
    if (file === null) {
      const reply = await session.ask({ command: "write_file", args: { project_id: id, path: PATH, text: FIRST } });
      // A conflict means it was written meanwhile, so it is there to be opened.
      if (reply.result === "failed" && reply.error.code !== "conflict") {
        return setFailed(`${reply.error.message} ${reply.error.next_step}`);
      }
    }
    openNext(id, PATH);
    views.shown.dropFile();
    views.show("files");
  };
  return (
    <section aria-label="Decisions" className="space-y-1">
      <h3 className="text-base font-semibold">Decisions</h3>
      {file?.text ? (
        <Suspense fallback={<p className="whitespace-pre-wrap">{file.text}</p>}>
          {/* The section has its heading already. */}
          <Markdown text={file.text.replace(/^\uFEFF?\s*#\s+Decisions[ \t]*\r?\n/, "")} />
        </Suspense>
      ) : (
        <p className="text-muted-foreground">
          What was decided and why is kept here, and every AI that works on the project reads it.
        </p>
      )}
      <Button variant="ghost" size="sm" onClick={() => void change()}>
        <PencilIcon aria-hidden />
        {file === null ? "Write one down" : "Change"}
      </Button>
      {failed && (
        <p role="alert" className="text-status-warn">
          {failed}
        </p>
      )}
    </section>
  );
}
