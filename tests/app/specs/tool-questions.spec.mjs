// An agent's tool server, started as the agent program is told to start it, asks,
// and the real window answers with the real engines (record 0035).
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { button, createProject } from "../page.mjs";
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
    await browser.waitUntil(() => reply !== undefined, { timeout: 45_000, timeoutMsg: "no answer came" });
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

describe("the questions of an agent's tools", () => {
  it("are answered by the window", async () => {
    // The fake agent, here as OpenCode, keeps what it is told about the tools.
    writeFileSync(join(bin(), "opencode.keep-tools"), "");
    await createProject("Asked about");
    await button("Start a session").waitForEnabled();
    await button("Start a session").click();
    await button("Allow once").waitForEnabled();
    await button("Allow once").click();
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
    tools.end();
  });
});
