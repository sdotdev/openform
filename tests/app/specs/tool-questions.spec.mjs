// A question of an agent's tool server is answered by the real window with the
// real engines. The test puts it where the server would (record 0035).
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { button, createProject } from "../page.mjs";
import { projects } from "../running.mjs";

const asks = () => join(projects(), "..", "data", "asks");

/** The folder of the one session that is open. */
async function mailbox() {
  await browser.waitUntil(() => existsSync(asks()) && readdirSync(asks()).length === 1);
  return join(asks(), readdirSync(asks())[0]);
}

async function ask(folder, id, question) {
  writeFileSync(join(folder, "question.json.new"), JSON.stringify({ id, question }));
  renameSync(join(folder, "question.json.new"), join(folder, "question.json"));
  const answer = join(folder, "answer.json");
  await browser.waitUntil(() => existsSync(answer), { timeout: 45_000, timeoutMsg: "no answer came" });
  const { reply } = JSON.parse(readFileSync(answer, "utf8"));
  // The server takes each answer away.
  rmSync(answer);
  return reply;
}

describe("the questions of an agent's tools", () => {
  it("are answered by the window", async () => {
    await createProject("Asked about");
    await button("Start a session").waitForEnabled();
    await button("Start a session").click();
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    const folder = await mailbox();

    const wiring = await ask(folder, "1", { check: "wiring" });
    expect(wiring.answer.summary).toBe("There are no wires yet, so there is nothing to check.");

    const shape = await ask(folder, "2", {
      check: "shape",
      code: `function main(cad) {
        const tray = cad.makeBox([0, 0, 0], [60, 40, 20]).cut(cad.makeBox([2, 2, 2], [58, 38, 25]));
        return tray.cut(cad.makeCylinder(6, 10, [20, 20, -2])).fuse(cad.makeCylinder(4, 14, [45, 20, 0]));
      }`,
    });
    expect(shape.problem).toBeUndefined();
    expect(shape.answer.size_mm).toEqual([60, 40, 20]);
    expect(shape.pictures).toHaveLength(1);
    expect(Buffer.from(shape.pictures[0], "base64").subarray(1, 4).toString()).toBe("PNG");
  });
});
