import type { Command, Reply } from "@openform/contracts";
import { expect, test, vi } from "vitest";
import { link as engines } from "../engines/manager";
import { ConnectionsStore } from "./store";

test("a command is not done until a reading made after it, however many were on their way", async () => {
  const waiting: (() => void)[] = [];
  let held = 0;
  const ask = (command: Command) => {
    const answer =
      command.command === "read_connections"
        ? { answer: "connections", value: [{ provider: String(held) }] }
        : command.command === "read_events"
          ? { answer: "events", value: { stream: { stream: "app" }, events: [], head: 0 } }
          : { answer: "done" };
    if (command.command === "choose_connection") held++;
    const reply = { command_id: "", result: "done", answer } as unknown as Reply;
    if (command.command !== "read_connections") return Promise.resolve(reply);
    return new Promise<Reply>((done) => waiting.push(() => done(reply)));
  };
  // The first reading is on its way, and was asked before the choice.
  const store = new ConnectionsStore(ask, () => () => {});
  let done = false;
  const choice = { on: true, accepts_plan_risk: false, crew_on_plan: false };
  void store.act({ command: "choose_connection", args: { provider: "codex", choice } }).then(() => {
    done = true;
  });
  const next = () => new Promise((r) => setTimeout(r));
  await next();
  waiting.shift()?.();
  await next();
  expect(done).toBe(false);
  waiting.shift()?.();
  await next();
  expect(done).toBe(true);
  expect(store.getState().list).toEqual([{ provider: "1" }]);
});

test("a check that failed may have found that an engine is missing, so the engines are read again", async () => {
  const look = vi.spyOn(engines, "look").mockImplementation(() => {});
  const error = { code: "not_supported", message: "OpenCode needs ripgrep.", next_step: "", conflicts: [] };
  const ask = (command: Command) =>
    Promise.resolve(
      (command.command === "check_connection"
        ? { command_id: "", result: "failed", error }
        : { command_id: "", result: "done", answer: { answer: "connections", value: [] } }) as unknown as Reply,
    );
  const store = new ConnectionsStore(ask, () => () => {});
  await store.act({ command: "sign_in", args: { provider: "opencode" } });
  expect(look).not.toHaveBeenCalled();
  await store.act({ command: "check_connection", args: { provider: "opencode", ask_ai: false } });
  expect(look).toHaveBeenCalledOnce();
  look.mockRestore();
});
