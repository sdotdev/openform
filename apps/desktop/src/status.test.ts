import type { Reply } from "@openform/contracts";
import { replies } from "@openform/contracts/samples";
import { expect, it } from "vitest";
import { statusOf } from "./status";

it("says which version is ready", () => {
  const reply = replies.find((r) => r.result === "done" && r.answer.answer === "about");
  expect(statusOf(reply as Reply)).toEqual({ text: "Version 0.1.0 is ready.", failed: false });
});

it("says what went wrong, and what to do", () => {
  const reply = replies.find((r) => r.result === "failed") as Reply & { result: "failed" };
  const { text, failed } = statusOf(reply);
  expect(failed).toBe(true);
  expect(text).toContain(reply.error.message);
  expect(text).toContain(reply.error.next_step);
});

it("does not take any other answer for success", () => {
  expect(statusOf(replies[0] as Reply).failed).toBe(true);
});
