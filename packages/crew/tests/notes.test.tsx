import type { Source } from "@openform/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentDetails, type Crew, CrewNotes, emptyCrew } from "../src/index";
import { Run, run } from "./run";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const notes = (crew: Crew) => text(renderToStaticMarkup(<CrewNotes crew={crew} />));
const from = (...all: string[]) => {
  const r = new Run().join("ann", "Ann", { source: all[0] as Source });
  for (const source of all) r.say("Hi", { source: source as Source });
  return r.crew();
};

describe("where the events come from", () => {
  it("says nothing for live events alone", () => expect(notes(from("live"))).toBe(""));
  it.each([
    ["replay", "Replay of recorded events"],
    ["sample", "Sample data, no agents are running"],
    ["test", "Test data, no agents are running"],
    ["other", "Not known to be live"],
    ["something newer", "Not known to be live"],
    ["LIVE", "Not known to be live"],
    ["", "Not known to be live"],
  ])("one event from %j among live ones is enough for a note", (source, note) => {
    expect(notes(from(source))).toBe(note);
    expect(notes(from("live", source, "live"))).toBe(note);
  });
  it("does not trust a crew that was put together by hand either", () => {
    expect(notes({ ...emptyCrew("r"), source: "constructor" as Source })).toBe("Not known to be live");
  });
  it("names the least real of several sources", () => {
    expect(notes(from("sample", "other", "replay", "live"))).toBe("Sample data, no agents are running");
    expect(notes(from("replay", "other"))).toBe("Not known to be live");
  });
});

describe("events this version cannot read", () => {
  const odd = () => run().task().state("running").unreadable("agent.danced").unreadable("task.state");
  it("counts them, keeps them in the log and never uses what is inside", () => {
    const crew = odd().crew();
    expect(notes(crew)).toBe("2 events this version of openform cannot read");
    expect(notes(run().unreadable("x").crew())).toBe("1 event this version of openform cannot read");
    expect(crew.agents.get("ann")?.status).toBe("working");
    const details = text(renderToStaticMarkup(<AgentDetails crew={crew} agentId="ann" />));
    expect(details).toContain("Ann: something this version of openform cannot read (agent.danced)");
  });
  it("still marks the crew when an unreadable event is not live", () => {
    expect(notes(run().unreadable("agent.danced", { source: "other" }).crew())).toContain("Not known to be live");
  });
  it("shows a provider's unknown message as unknown", () => {
    const crew = run().add("provider.unknown", { provider: "codex", name: "item/new", details: {} }).crew();
    expect(crew.log.at(-1)?.text).toBe("codex sent something openform does not know (item/new)");
  });
});

describe("a crew that is not complete", () => {
  const crew = from("live");
  const behind = { have: 3, of: 9 };
  const problem = { code: "no_reply", message: "No answer.", next_step: "Restart it." } as const;
  const html = (props: object) => renderToStaticMarkup(<CrewNotes crew={crew} {...props} />);
  it("says that it is catching up", () => {
    expect(text(html({ catchingUp: behind }))).toBe("Catching up. What you see may be out of date.");
    expect(text(html({}))).toBe("");
  });
  it("says what went wrong and what to do, with a way to try again", () => {
    expect(text(html({ catchingUp: behind, problem, onRetry: () => {} }))).toBe(
      "This may be out of date. No answer. Restart it. Try again",
    );
  });
});

describe("events that fit no agent", () => {
  const strip = (r: ReturnType<typeof run>, ...ids: ("run_id" | "agent_id")[]) => {
    for (const id of ids) delete r.events.at(-1)?.[id];
    return r;
  };
  // A session that nobody has named yet.
  const lost = (r: ReturnType<typeof run>, call: string, ...ids: ("run_id" | "agent_id")[]) =>
    strip(r.start(call, { session_id: `new-${call}` }), ...ids);
  it("counts an action without an agent, without a run, or by an agent that never joined", () => {
    const r = lost(lost(run(), "x", "agent_id"), "y", "run_id").start("z", { agent_id: "ghost" });
    expect(notes(r.crew())).toBe("3 events could not be matched to an agent");
    expect(r.crew().agents.get("ann")?.status).toBe("ready");
    expect(notes(lost(run(), "x", "agent_id").crew())).toBe("1 event could not be matched to an agent");
  });
  it("does not count a chat outside any run, another run, or an event that is not about an agent", () => {
    const chat = lost(run(), "x", "run_id", "agent_id").start("y", { run_id: "other", agent_id: "zed" });
    chat.add("test.recorded", { name: "Swing", passed: true, evidence: "seen", tested: [] });
    expect(notes(strip(chat, "agent_id").crew())).toBe("");
  });
});

it("shows times in this computer's own time zone", () => {
  const at = new Date("2026-12-27T09:00:00Z");
  expect(at.getHours(), "the tests run in another zone than UTC").not.toBe(9);
  const details = renderToStaticMarkup(<AgentDetails crew={run().crew()} agentId="ann" />);
  expect(text(details)).toContain(`${String(at.getHours()).padStart(2, "0")}:00:00`);
});
