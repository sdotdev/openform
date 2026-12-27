// Only in the build that smoke.mjs makes. Changes a real project and shows what
// came back as live events, so that the test sees the whole way there and back.
import { type Batch, isKnown, StreamReader } from "@openform/contracts";
import { listen, onBatch, send } from "./transport";

export async function showLiveEvents(folder: string) {
  const early: Batch[] = [];
  let take = (batch: Batch) => void early.push(batch);
  onBatch((batch) => take(batch));
  await listen();

  const made = await send({ command: "create_project", args: { folder, name: "Arm" } });
  if (made.result === "failed" || made.answer.answer !== "project") throw new Error(JSON.stringify(made));
  const { project, revisions } = made.answer.value;
  const reader = new StreamReader({ stream: "project", project_id: project.manifest.id });
  take = (batch) => {
    for (const event of reader.take(batch).events) {
      if (!isKnown(event) || event.kind !== "project.changed") continue;
      const line = document.createElement("p");
      line.textContent = `Live event ${event.sequence}: ${event.payload.changes[0]?.target.record} changed.`;
      document.body.append(line);
    }
  };
  early.forEach(take);

  const brief = revisions.find((r) => r.target.record === "brief");
  if (!brief?.revision) throw new Error("the new project has no brief");
  const record = { record: "brief" as const, value: "Lift 200 g" };
  const edits = [{ edit: "write" as const, record, based_on: brief.revision }];
  await send({ command: "change_project", args: { project_id: project.manifest.id, edits } });
}
