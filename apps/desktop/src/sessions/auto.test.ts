import type { ConnectionSetup, ConnectionState, Pays } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { autoPick, LIMIT_MS, resolve, withLimits } from "./auto";

const one = (provider: string, state: ConnectionState, pays?: Pays, on = true): ConnectionSetup => ({
  provider,
  title: provider,
  state,
  connected: true,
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

  it("moves on when a chat was told of a limit, until it answers again or an hour passes", () => {
    const list = [one("codex", "ready", "plan"), one("claude", "ready", "plan")];
    const at = (limitedAt: number, answeredAt: number, now: number) =>
      autoPick(withLimits(list, [{ provider: "codex", limitedAt, answeredAt }], now))?.provider;
    expect(at(1000, 0, 2000)).toBe("claude");
    expect(at(1000, 1500, 2000)).toBe("codex");
    expect(at(1000, 0, 1000 + LIMIT_MS)).toBe("codex");
  });

  it("takes the plan with the most left, and leaves one that is full until it resets", () => {
    const at = "2026-01-01T12:00:00Z";
    const of = (provider: string, used_percent: number): ConnectionSetup => ({
      ...one(provider, "ready", "plan"),
      usage: { provider, windows: [{ name: "week", used_percent, resets: at }] },
    });
    const pick = (now: string, ...list: ConnectionSetup[]) => autoPick(withLimits(list, [], Date.parse(now)))?.provider;
    expect(pick("2026-01-01T10:00:00Z", of("codex", 80), of("claude", 20))).toBe("claude");
    expect(pick("2026-01-01T10:00:00Z", of("codex", 100), of("claude", 99))).toBe("claude");
    expect(pick("2026-01-01T13:00:00Z", of("codex", 100), of("claude", 100))).toBe("codex");
  });

  it("reads the saved choice: several ticked, one, or what can no longer be started", () => {
    const list = [one("codex", "ready", "plan"), one("claude", "ready", "key"), one("opencode", "ready")];
    const of = (saved: string | null) => resolve(saved, list, []).choice;
    expect(of("claude\nopencode")).toBe("claude");
    expect(of("opencode")).toBe("opencode");
    expect(of("auto")).toBe("codex");
    expect(of("gone\nalso-gone")).toBe("codex");
    expect(of(null)).toBe("codex");
  });
});
