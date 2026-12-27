import { expect, test, vi } from "vitest";
import { link } from "./manager";

const answers: ((state: string) => void)[] = [];
vi.mock("../transport", () => ({
  send: () =>
    new Promise((resolve) => {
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
