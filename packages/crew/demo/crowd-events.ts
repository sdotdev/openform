import type { Asker, Discipline, Event, Source } from "@openform/contracts";

/**
 * WRITTEN TEST EVENTS for a crew of 20: no agent did any of this. The same seed
 * always gives the same events. One agent, "late", joins with no task and then
 * sends a message, which the trial showed as work.
 */
type Payload<K extends Event["kind"]> = Extract<Event, { kind: K }>["payload"];
export const crowdProject = "crowd";
export const crowdRun = "crowd-run";

const disciplines: Discipline[] = ["mechanical", "electronics", "firmware", "software", "brand", "packaging", "tester"];
const partIds = ["base", "lid", "servo", "arm"];

export function crowdEvents(count: number, { seed = 1, source = "test" }: { seed?: number; source?: Source } = {}) {
  let x = seed;
  const random = () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647;
  };
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)] as T;
  const events: Event[] = [];
  const start = Date.UTC(2026, 11, 27, 9, 0, 0);

  interface Who {
    id: string;
    task: number;
    turn: number;
    open: boolean;
    call: number;
    tools: string[];
    ask: string | undefined;
  }
  const add = <K extends Event["kind"]>(who: Who | undefined, kind: K, payload: Payload<K>) =>
    events.push({
      event_id: `${seed}-${events.length + 1}`,
      sequence: events.length + 1,
      timestamp: new Date(start + events.length * 250).toISOString(),
      source,
      schema_version: 1,
      project_id: crowdProject,
      run_id: crowdRun,
      ...(who && { agent_id: who.id, session_id: `s-${who.id}`, turn_id: `turn-${who.turn}` }),
      ...(who?.task && { task_id: `t-${who.id}-${who.task}`, attempt_id: `try-${who.id}-${who.task}` }),
      kind,
      payload,
    } as unknown as Event);

  const crew: Who[] = [];
  const join = (
    id: string,
    name: string,
    discipline: Discipline,
    tier: "lead" | "discipline" | "helper",
    to?: string,
  ) => {
    const who: Who = { id, task: 0, turn: 0, open: false, call: 0, tools: [], ask: undefined };
    add(who, "agent.joined", { name, discipline, tier, provider: "Test", ...(to && { reports_to: to }) });
    crew.push(who);
    return who;
  };
  add(undefined, "run.started", { name: "Written test run", started_by: { who: "user" } });
  const lead = join("lead", "Lead", "lead", "lead");
  for (const d of disciplines) join(d, d[0]?.toUpperCase() + d.slice(1), d, "discipline", "lead");
  for (let i = 0; i < 11; i++) {
    const d = disciplines[i % disciplines.length] as Discipline;
    join(`h${i + 1}`, `Helper ${i + 1}`, d, "helper", d);
  }
  const late = join("late", "Late", "software", "helper", "software");
  add(late, "message.public", { text: "I joined and have no task yet." });

  const act = (who: Who) => {
    if (!who.open) {
      who.turn++;
      if (!who.task || random() < 0.5) {
        const from: Asker = who === lead ? { who: "user" } : { who: "agent", agent_id: "lead" };
        who.task++;
        add(who, "attempt.started", { title: `Task ${who.task} of ${who.id}`, from });
      }
      who.open = true;
      return void add(who, "turn.started", {} as Payload<"turn.started">);
    }
    if (who.ask) {
      const id = who.ask;
      who.ask = undefined;
      const yes = random() < 0.8;
      return void add(who, "approval.closed", {
        approval_id: id,
        asked_by: "agent",
        outcome: yes ? "allowed" : "refused",
        decision: yes ? "allow_once" : "refuse",
        interrupted: false,
      });
    }
    const dice = random();
    if (who.tools.length && dice < 0.35) {
      const call = who.tools.shift() as string;
      return void add(who, "tool.ended", {
        call,
        outcome: random() < 0.9 ? "completed" : "failed",
        summary: `Finished ${call}`,
        interrupted: false,
        ...(random() < 0.6 && { files: [{ path: `src/file-${Math.floor(random() * 400)}.ts`, diff: "-old\n+new" }] }),
      });
    }
    if (dice < 0.6) {
      const call = `call-${++who.call}`;
      who.tools.push(call);
      return void add(who, "tool.started", {
        call,
        tool: "edit",
        label: `Doing ${call}`,
        ...(random() < 0.4 && { part_id: pick(partIds) }),
      });
    }
    if (dice < 0.8)
      return void add(who, "reply.text", {
        block: "a",
        first_piece: 0,
        last_piece: 0,
        text: "Some words of an answer.",
      });
    if (dice < 0.85) return void add(who, "message.public", { text: "Here is how it goes.", to: { who: "user" } });
    if (dice < 0.88) {
      const to = pick(crew);
      if (to !== who)
        add(who, "handoff.sent", {
          to: to.id,
          artifact: { artifact_id: `a-${who.id}`, version: who.task },
          summary: "Ready to use",
        });
      return;
    }
    if (dice < 0.91) {
      who.ask = `ask-${events.length}`;
      return void add(who, "approval.requested", {
        approval_id: who.ask,
        asked_by: "agent",
        title: "Change a file?",
        details: { raw: null },
        choices: ["allow_once", "refuse"],
      });
    }
    if (dice < 0.93)
      return void add(who, "problem.reported", {
        problem: { kind: random() < 0.5 ? "usage_limit" : "network", message: "The provider said no." },
        retrying: true,
      });
    if (dice < 0.95) {
      const other = pick(crew);
      if (who.task && other.task && other !== who)
        add(who, "task.state", { state: "blocked", waits_for: [`t-${other.id}-${other.task}`] });
      return;
    }
    who.open = false;
    who.tools = [];
    add(who, "turn.ended", { outcome: random() < 0.9 ? "completed" : "failed", interrupted: false });
    if (who.task && random() < 0.5)
      add(who, "attempt.ended", {
        state: pick(["submitted", "merged", "rejected", "interrupted", "stopped", "failed"] as const),
        cost: pick([
          { state: "known", money: { millionths: 125_000, currency: "USD" } },
          { state: "included" },
          { state: "unknown", reason: "The provider did not say" },
        ] as const),
        tokens: { input: 1000 },
      });
  };
  const workers = crew.filter((w) => w !== late);
  while (events.length < count) act(pick(workers));
  return events.slice(0, count);
}
