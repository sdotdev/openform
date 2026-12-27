import type { Batch } from "@openform/contracts";
import { beforeEach, expect, test, vi } from "vitest";

const shell = vi.hoisted(() => ({ channels: [] as { onmessage?: (batch: unknown) => void }[] }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage?: (batch: unknown) => void;
    constructor() {
      shell.channels.push(this);
    }
  },
  invoke: async () => undefined,
}));

const { onBatch } = await import("./transport");
const batch: Batch = { stream: { stream: "app" }, events: [], previews: [], head: 0 };

beforeEach(() => vi.stubGlobal("reportError", vi.fn()));

test("a fault in one listener does not keep a batch from the others", () => {
  const fault = new Error("a fault");
  const heard: Batch[] = [];
  const end = onBatch(() => {
    throw fault;
  });
  onBatch((batch) => void heard.push(batch));
  // All of them share one place in the page.
  expect(shell.channels).toHaveLength(1);
  shell.channels[0]?.onmessage?.(batch);
  expect(heard).toEqual([batch]);
  expect(reportError).toHaveBeenCalledWith(fault);

  end();
  shell.channels[0]?.onmessage?.(batch);
  expect(heard).toHaveLength(2);
  expect(reportError).toHaveBeenCalledTimes(1);
});
