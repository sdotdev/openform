import type { ConnectionSetup } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { choiceOf, localModels, partsOf } from "./local";

describe("a model on this computer", () => {
  const opencode = {
    provider: "opencode",
    models: [
      { id: "local-ollama/qwen3:8b", name: "Ollama/qwen3:8b", on: true },
      { id: "local-ollama/off:1b", name: "Ollama/off:1b", on: false },
      { id: "anthropic/x", name: "Anthropic/X", on: true },
    ],
  } as ConnectionSetup;

  it("is offered when it is switched on, and its choice comes apart again", () => {
    const [only, ...rest] = localModels([opencode]);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ title: "qwen3:8b", through: "Ollama" });
    expect(partsOf(only?.value ?? "")).toEqual(["opencode", "local-ollama/qwen3:8b"]);
    expect(choiceOf("codex", "gpt")).toBe("codex");
  });
});
