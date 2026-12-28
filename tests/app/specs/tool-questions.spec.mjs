// An agent's tool server, started as the agent program is told to start it, asks,
// and the real window answers with the real engines (record 0035).
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { button, createProject, firstRequest } from "../page.mjs";
import { projects } from "../running.mjs";

const bin = () => join(projects(), "..", "bin");

async function toolServer() {
  const told = join(bin(), "opencode.tools.json");
  await browser.waitUntil(() => existsSync(told) && readFileSync(told, "utf8").endsWith("]"));
  const [{ command, args, env }] = JSON.parse(readFileSync(told, "utf8"));
  const server = spawn(command, args, {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, ...Object.fromEntries(env.map(({ name, value }) => [name, value])) },
  });
  const waiting = new Map();
  createInterface({ input: server.stdout }).on("line", (line) => {
    const { id, result, error } = JSON.parse(line);
    waiting.get(id)?.(result ?? error);
  });
  let count = 0;
  const request = async (method, params) => {
    const id = ++count;
    let reply;
    waiting.set(id, (value) => {
      reply = value;
    });
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    await browser.waitUntil(() => reply !== undefined, { timeout: 180_000, timeoutMsg: "no answer came" });
    return reply;
  };
  await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } });
  return {
    async call(name, given) {
      const { content } = await request("tools/call", { name, arguments: given });
      return {
        text: content[0].text,
        pictures: content.filter((c) => c.type === "image").map((c) => c.data),
      };
    },
    end: () => server.kill(),
  };
}

const script = (code) => ({ code, language: "build123d" });
const skill = readFileSync(new URL("../../../crates/tools/skills/shapes.md", import.meta.url), "utf8");
// The neck and the shade are the examples that the skill "shapes" shows an agent.
const [neck, shade] = [...skill.matchAll(/^```python\r?\n([\s\S]*?)^```/gm)].map(([, code]) => code);
/** Name, where each piece stands with z up, and its code. */
const LAMP = [
  ["Base", [[0, 0, 0]], { code: "function main(cad) { return cad.makeCylinder(60, 18, [0, 0, 0]); }" }],
  ["Neck", [[0, 0, 16]], script(neck)],
  ["Shade", [[0, -110, 143]], script(shade)],
  [
    "Bulb",
    [[0, -110, 188]],
    { code: "function main(cad) { return cad.makeSphere(20).fuse(cad.makeCylinder(9, 30, [0, 0, 0])); }" },
  ],
  // One part with two pieces.
  [
    "Foot",
    [
      [-35, 0, -4],
      [35, 0, -4],
    ],
    { code: "function main(cad) { return cad.makeCylinder(8, 6, [0, 0, 0]); }" },
  ],
];

describe("the questions of an agent's tools", () => {
  it("are answered by the window", async function () {
    // Python and build123d start for each script.
    this.timeout(400_000);
    // The fake agent, here as OpenCode, keeps what it is told about the tools.
    writeFileSync(join(bin(), "opencode.keep-tools"), "");
    const folder = await createProject("Asked about");
    await firstRequest("Hello");
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    // A turn that waits for the user's yes, so that what the tools save is that turn's change.
    await $("#prompt").setValue("fake:approve");
    await $('button[aria-label="Send message"]').waitForEnabled();
    await $('button[aria-label="Send message"]').click();
    await $('//h2[starts-with(., "The agent asks") and contains(., "Run a command")]').waitForExist();
    const tools = await toolServer();

    const wiring = await tools.call("wiring", {});
    expect(wiring.text).toContain("There are no wires yet, so there is nothing to check.");

    const shape = await tools.call("shape", {
      code: `function main(cad) {
        const tray = cad.makeBox([0, 0, 0], [60, 40, 20]).cut(cad.makeBox([2, 2, 2], [58, 38, 25]));
        return tray.cut(cad.makeCylinder(6, 10, [20, 20, -2])).fuse(cad.makeCylinder(4, 14, [45, 20, 0]));
      }`,
    });
    expect(shape.text).toContain('"size_mm":[60,40,20]');
    expect(shape.pictures).toHaveLength(1);
    expect(Buffer.from(shape.pictures[0], "base64").subarray(1, 4).toString()).toBe("PNG");
    // A desk lamp with a curved neck and a hollow shade, saved and then seen as a whole.
    for (const [name, at, how] of LAMP) {
      const saved = await tools.call("save_shape", { name, at, ...how });
      expect(saved.text).toContain('"saved":{');
      expect(saved.pictures).toHaveLength(1);
    }
    const look = await tools.call("look", { cut: { across: "width", at: 50 } });
    for (const [name] of LAMP) expect(look.text).toContain(`"name":"${name}"`);
    expect(look.text).toContain('"name":"Foot 2"');
    expect(look.text).not.toContain("apart_from_all_others");
    expect(look.pictures).toHaveLength(1);
    // For a person to look at, when asked for.
    const keep = process.env.OPENFORM_KEEP_PICTURES;
    if (keep) writeFileSync(join(keep, "lamp.png"), Buffer.from(look.pictures[0], "base64"));
    const fit = await tools.call("fit", {});
    expect(fit.text).toContain('"summary"');
    // The swept neck is compared with the shade and the bulb, and not given up on.
    expect(fit.text).not.toContain("could not compare");
    if (keep) writeFileSync(join(keep, "lamp-fit.txt"), fit.text);
    tools.end();

    // The turn ends, and what was saved during it can be taken out again, all at once.
    const parts = () => readdirSync(join(folder, "parts")).filter((file) => file.endsWith(".json"));
    expect(parts()).toHaveLength(LAMP.length);
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
    await button("Undo these changes").waitForEnabled({ timeout: 60_000 });
    await button("Undo these changes").click();
    await browser.waitUntil(() => parts().length === 0, { timeout: 60_000, timeoutMsg: "The lamp was not taken out." });
  });
});
