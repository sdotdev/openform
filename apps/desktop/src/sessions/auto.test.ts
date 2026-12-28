import type { ConnectionSetup, ConnectionState, Pays } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { autoName, autoPick } from "./auto";

const one = (provider: string, state: ConnectionState, pays?: Pays, on = true): ConnectionSetup => ({
  provider,
  title: provider,
  state,
  gets: [],
  choice: { on, ...(pays && { pays }), accepts_plan_risk: false, crew_on_plan: false },
  facts: {
    asks_who_pays: provider !== "opencode",
    keeps_key: false,
  } as ConnectionSetup["facts"],
});

const picked = (...list: ConnectionSetup[]) => autoPick(list)?.provider;

describe("Auto", () => {
  it("takes a plan before a key or a program whose cost is not known", () => {
    expect(picked(one("opencode", "ready"), one("codex", "ready", "key"), one("claude", "not_checked", "plan"))).toBe(
      "claude",
    );
  });

  it("stays on a plan at its limit, and never moves to a key by itself", () => {
    expect(picked(one("codex", "limited", "plan"), one("claude", "ready", "key"))).toBe("codex");
  });

  it("takes another plan while one is at its limit", () => {
    expect(picked(one("codex", "limited", "plan"), one("claude", "not_checked", "plan"))).toBe("claude");
  });

  it("uses a key when no plan is connected", () => {
    expect(picked(one("codex", "signed_out", "plan"), one("claude", "ready", "key"))).toBe("claude");
  });

  it("never takes one that is off, or whose payer nobody chose", () => {
    expect(picked(one("codex", "ready", "plan", false), one("claude", "ready"))).toBeUndefined();
  });

  it("prefers one that works over one that was never checked", () => {
    expect(picked(one("codex", "not_checked", "plan"), one("claude", "ready", "plan"))).toBe("claude");
  });

  it("says in a few words what it chose", () => {
    expect(autoName(one("codex", "ready", "plan"), "Codex")).toBe("Auto (Codex, your plan)");
    expect(autoName(one("opencode", "ready"), "OpenCode")).toBe("Auto (OpenCode)");
    expect(autoName(undefined, "")).toBe("Auto");
  });
});
