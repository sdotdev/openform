import { expect, it, vi } from "vitest";
import { STILL, takeAnswer } from "./take";

/** What is sent after the last turn of these, when openform's check still finds something. */
async function sentAfter(...prompts: string[]) {
  const turns = prompts.map((prompt, n) => ({ id: `t${n}`, prompt, items: [] }));
  const current = { id: "s", provider: "claude", told: true, turns };
  const type = vi.fn();
  await takeAnswer(
    { getState: () => ({ opened: { project: { manifest: { id: "p" } } } }) } as never,
    {
      getState: () => ({ sessions: [current], drafts: {}, busy: false }),
      current: () => current,
      type,
      prompt: async () => {},
    } as never,
    async () => undefined,
    turns.at(-1)?.id as string,
    async () => ["Arm hits Lid."],
  );
  return type.mock.calls[0]?.[0] as string | undefined;
}

it("sends what still fails back twice, and then stops", async () => {
  const check = "openform noticed that you changed the project.";
  expect(await sentAfter("Tidy it", check)).toContain("Arm hits Lid.");
  expect(await sentAfter("Tidy it", check, STILL)).toContain("Arm hits Lid.");
  expect(await sentAfter("Tidy it", check, STILL, STILL)).toBeUndefined();
  // A later change starts over.
  expect(await sentAfter(STILL, STILL, "Again", check)).toContain("Arm hits Lid.");
});
