import type { Reply as CoreReply } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, it, vi } from "vitest";
import type { Reply } from "./answer";
import { userRuns } from "./first";
import { type Asked, type Stopped, serveQuestions } from "./serve";

const question = (id: string): Asked => ({
  id,
  project_id: "pad",
  project: example,
  older: [],
  question: { check: "wiring" },
});

vi.stubGlobal("reportError", (error: unknown) => console.error(error));

it("answers each question that comes, by its id, without waiting for the one before", async () => {
  const stop = new AbortController();
  const waiting = [question("a"), question("b")];
  const answered: [string, Reply][] = [];
  let release = () => {};
  const first = new Promise<void>((done) => {
    release = done;
  });
  let calls = 0;
  const serving = serveQuestions(
    {
      next: async () => {
        const next = waiting.shift();
        if (!next) stop.abort();
        return next ?? null;
      },
      answer: async (id, reply) => void answered.push([id, reply]),
    },
    async () => ({ result: "failed" }) as CoreReply,
    {
      answer: async () => {
        const n = ++calls;
        if (n === 1) await first;
        return { answer: { n }, not_checked: [] };
      },
    },
    stop.signal,
  );
  await serving;
  expect(answered.map(([id]) => id)).toEqual(["b"]);
  release();
  await expect.poll(() => answered.map(([id]) => id)).toEqual(["b", "a"]);
});

/** Hands out what is put in, as the core does. */
function desk() {
  const stop = new AbortController();
  const waiting: (Asked | Stopped)[] = [];
  const answered: string[] = [];
  const sent: string[] = [];
  return {
    stop,
    waiting,
    answered,
    sent,
    desk: {
      next: async () => waiting.shift() ?? new Promise<null>((done) => setTimeout(() => done(null), 1)),
      answer: async (id: string) => void answered.push(id),
    },
    ask: async ({ command }: { command: string }) => {
      sent.push(command);
      return { result: "failed", error: { message: "No.", next_step: "" } } as CoreReply;
    },
  };
}

it("stops the check of a question that nobody waits for", async () => {
  const at = desk();
  let ended = false;
  at.waiting.push(question("a"));
  const serving = serveQuestions(
    at.desk,
    at.ask,
    {
      answer: async (_, { stop }) => {
        at.waiting.push({ stop: "a" });
        await new Promise((done) => stop.addEventListener("abort", done));
        ended = true;
        return { problem: "Stopped.", not_checked: [] };
      },
    },
    at.stop.signal,
  );
  await expect.poll(() => ended).toBe(true);
  at.stop.abort();
  await serving;
});

it("waits for the user's own run, except to check the wiring", async () => {
  const at = desk();
  const user = {};
  userRuns(user, true);
  at.waiting.push({ ...question("run"), question: { check: "run" } }, question("wires"));
  const serving = serveQuestions(
    at.desk,
    at.ask,
    { answer: async () => ({ answer: {}, not_checked: [] }) },
    at.stop.signal,
  );
  await expect.poll(() => at.answered).toEqual(["wires"]);
  userRuns(user, false);
  await expect.poll(() => at.answered).toEqual(["wires", "run"]);
  at.stop.abort();
  await serving;
});

it("only reads through the core, whatever a check reads", async () => {
  const at = desk();
  at.waiting.push(question("a"));
  const old = { ...example, artifacts: example.artifacts.slice(0, 1) };
  const serving = serveQuestions(
    at.desk,
    at.ask,
    {
      answer: async (_, { read, versionOf }) => {
        const [result] = old.artifacts;
        if (result) {
          const ref = { artifact_id: result.id, version: result.latest.version };
          await versionOf({ ...ref, version: 1 }).catch(() => {});
          await read(ref, result.latest.files[0]?.path ?? "").catch(() => {});
        }
        return { answer: {}, not_checked: [] };
      },
    },
    at.stop.signal,
  );
  await expect.poll(() => at.answered).toEqual(["a"]);
  at.stop.abort();
  await serving;
  expect(at.sent.length).toBeGreaterThan(0);
  for (const command of at.sent) expect(command).toMatch(/^read_/);
});

/** "abc", and its SHA-256. */
const ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

it("refuses a file of the user's project that is not the one in the agent's records", async () => {
  const at = desk();
  const [result] = example.artifacts;
  if (!result) throw new Error("The example has no result.");
  const version = (number: number, sha256: string) => ({
    ...result.latest,
    version: number,
    files: [{ path: "out/x", bytes: 3, sha256 }],
  });
  at.waiting.push({
    ...question("a"),
    project: { ...example, artifacts: [{ ...result, latest: version(2, ABC) }] },
    older: [[result.id, version(1, "0".repeat(64))]],
  });
  const got: unknown[] = [];
  const serving = serveQuestions(
    at.desk,
    async () =>
      ({
        command_id: "",
        result: "done",
        answer: { answer: "file", value: { as: "text", content: "abc" } },
      }) as CoreReply,
    {
      answer: async (_, { read }) => {
        for (const number of [2, 1]) {
          const ref = { artifact_id: result.id, version: number };
          got.push(await read(ref, "out/x").then(String, (error: Error) => error.message));
        }
        return { answer: {}, not_checked: [] };
      },
    },
    at.stop.signal,
  );
  await expect.poll(() => at.answered).toEqual(["a"]);
  at.stop.abort();
  await serving;
  expect(got).toEqual(["97,98,99", expect.stringContaining("not the same file")]);
});
