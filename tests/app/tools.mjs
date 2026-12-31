// openform's tool server, started as the agent program is told to start it. The spec has to
// leave "opencode.keep-tools" beside the fake agent before the first turn.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { projects } from "./running.mjs";

const bin = () => join(projects(), "..", "bin");

export async function toolServer() {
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
