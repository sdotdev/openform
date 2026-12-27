import { expect, test, vi } from "vitest";
import { link } from "./manager";

const answers: ((state: string) => void)[] = [];
const failures: (() => void)[] = [];
vi.mock("../transport", () => ({
  send: () =>
    new Promise((resolve, reject) => {
      failures.push(() => reject(new Error("lost")));
      answers.push((state) =>
        resolve({
          result: "done",
          answer: { answer: "engines", value: { cache_bytes: 0, list: [{ id: "node", state }] } },
        }),
      );
    }),
}));

vi.stubGlobal("reportError", vi.fn());

test("an answer that comes after a later one does not replace it", async () => {
  const stop = link.subscribe(() => {});
  const other = link.subscribe(() => {});
  answers[1]?.("downloading");
  answers[0]?.("absent");
  await new Promise((done) => setTimeout(done));
  expect(link.get().list[0]?.state).toBe("downloading");
  // The download is still asked about.
  await vi.waitFor(() => expect(answers).toHaveLength(3), { timeout: 2000 });
  answers[2]?.("installed");
  stop();
  other();
});

test("one failed read does not end the progress", async () => {
  const before = answers.length;
  const stop = link.subscribe(() => {});
  failures[before]?.();
  await vi.waitFor(() => expect(answers).toHaveLength(before + 2), { timeout: 4000 });
  answers[before + 1]?.("installed");
  await new Promise((done) => setTimeout(done));
  expect(link.get().list[0]?.state).toBe("installed");
  stop();
});
