import type { Reply as CoreReply } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, it, vi } from "vitest";
import type { Reply } from "./answer";
import { type Asked, serveQuestions } from "./serve";

const question = (id: string): Asked => ({ id, project_id: "pad", project: example, question: { check: "wiring" } });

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
