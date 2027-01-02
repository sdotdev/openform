import type { Batch, Command, ProjectId, Reply } from "@openform/contracts";
import { expect, test, vi } from "vitest";
import { asked, briefed } from "../guide/briefing";
import { SessionStore } from "./store";

const project = "p" as ProjectId;
const stream = { stream: "project", project_id: project } as const;

const event = (sequence: number) => ({
  event_id: `e${sequence}`,
  sequence,
  timestamp: "2026-01-01T00:00:00Z",
  source: "test",
  schema_version: 1,
  project_id: project,
  session_id: "s",
  turn_id: `t${sequence}`,
  kind: "turn.started",
  payload: { prompt: `Request ${sequence}`, asked_by: { who: "user" } },
});

const batch = (sequences: number[], head: number) =>
  ({ stream, events: sequences.map(event), previews: [], head }) as unknown as Batch;

const settle = () => new Promise((done) => setTimeout(done, 0));

test("an event told of while the history is read is asked for too", async () => {
  const asked: { after: number; give: (reply: Batch) => void }[] = [];
  let live: (b: Batch) => void = () => {};
  const ask = (command: Command) =>
    new Promise<Reply>((resolve) => {
      if (command.command !== "read_events") return;
      asked.push({
        after: command.args.after,
        give: (value) => resolve({ command_id: "c", result: "done", answer: { answer: "events", value } } as Reply),
      });
    });
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  live(batch([4], 4));
  asked[0]?.give(batch([1, 2], 2));
  await settle();
  expect(asked.map((a) => a.after)).toEqual([0, 2]);
  asked[1]?.give(batch([3, 4], 4));
  await settle();
  expect(store.getState().sessions[0]?.turns.map((t) => t.prompt)).toEqual([
    "Request 1",
    "Request 2",
    "Request 3",
    "Request 4",
  ]);
});

test("a whole batch is told of once", async () => {
  let live: (b: Batch) => void = () => {};
  const ask = async () =>
    ({ command_id: "c", result: "done", answer: { answer: "events", value: batch([], 0) } }) as unknown as Reply;
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  await settle();
  let told = 0;
  store.subscribe(() => told++);
  live(batch([1, 2, 3, 4, 5], 5));
  expect(told).toBe(1);
  expect(store.getState().sessions[0]?.turns).toHaveLength(5);
});

test("a session is starting until it opens or cannot", async () => {
  let live: (b: Batch) => void = () => {};
  let before: (() => void) | undefined;
  const ask = async ({ command }: Command) => {
    before?.();
    const answer =
      command === "read_events" ? { answer: "events", value: batch([], 0) } : { answer: "session", value: "s" };
    return { command_id: "c", result: "done", answer } as unknown as Reply;
  };
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  await settle();
  let sequence = 0;
  const tell = (kind: string, payload: object) => {
    const told = { ...event(++sequence), turn_id: undefined, kind, payload };
    live({ stream, events: [told], previews: [], head: sequence } as unknown as Batch);
  };
  const ready = () => tell("session.ready", { provider: "opencode", resumed: false });
  const starting = () => store.getState().starting.size > 0;

  await store.start("opencode");
  expect(starting()).toBe(true);
  tell("problem.reported", { problem: { kind: "network", message: "No answer yet." }, retrying: true });
  expect(starting()).toBe(true);
  tell("problem.reported", { problem: { kind: "other", message: "You said no." }, retrying: false });
  expect(starting()).toBe(false);
  expect(store.current()?.trouble).toBe("You said no.");

  await store.resume();
  expect(starting()).toBe(true);
  ready();
  expect(starting()).toBe(false);
  expect(store.current()?.trouble).toBeUndefined();

  // Told of before the command itself was answered.
  before = ready;
  await store.resume();
  expect(starting()).toBe(false);
});

test("a page that was loaded again sees which session is starting", async () => {
  const now = Date.now();
  const asked = { asked_by: "openform", approval_id: "a" };
  const closed = (outcome: string) => ["approval.closed", { ...asked, outcome }] as const;
  const requested = ["approval.requested", { ...asked, title: "Start", details: {}, choices: [] }] as const;
  const ready = ["session.ready", { provider: "opencode", resumed: false }] as const;
  const of = async (ago: number, ...events: (readonly [string, object])[]) => {
    const all = events.map(([kind, payload], i) => ({
      ...event(i + 1),
      turn_id: undefined,
      timestamp: new Date(now - ago).toISOString(),
      kind,
      payload,
    }));
    const value = { stream, events: all, previews: [], head: all.length };
    const ask = async () => ({ command_id: "c", result: "done", answer: { answer: "events", value } });
    const store = new SessionStore(project, ask as unknown as (command: Command) => Promise<Reply>, () => () => {});
    await settle();
    return store.getState().starting.has("s");
  };
  expect(await of(0, requested)).toBe(true);
  expect(await of(0, requested, closed("allowed"))).toBe(true);
  expect(await of(0, requested, closed("allowed"), ready)).toBe(false);
  expect(await of(0, requested, closed("refused"))).toBe(false);
  // openform crashed right after the yes.
  expect(await of(600_000, requested, closed("allowed"))).toBe(false);
});

/** A core that keeps a list of what it was sent, and answers each with what `say` gives. */
async function talk(say: (command: Command) => { code: string; message: string } | undefined = () => undefined) {
  let live: (b: Batch) => void = () => {};
  const sent: string[] = [];
  /** For each request, whether openform's words went ahead of it. */
  const briefings: boolean[] = [];
  let sessions = 0;
  /** Set for a session whose program is still there, which is not opened again. */
  const alive = { now: false };
  const ask = async (command: Command) => {
    if (command.command === "prompt") {
      // openform's own words are not the point here, but whether they went along is.
      const { words, told } = asked(command.args.text);
      sent.push(`prompt ${words}`);
      briefings.push(told);
    } else if (command.command !== "read_events") sent.push(command.command);
    const error = say(command);
    if (error) return { command_id: "c", result: "failed", error: { next_step: "", ...error } } as unknown as Reply;
    if (alive.now && command.command === "resume_session")
      return { command_id: "c", result: "done", answer: { answer: "done" } } as unknown as Reply;
    const answer =
      command.command === "read_events"
        ? { answer: "events", value: batch([], 0) }
        : { answer: "session", value: command.command === "start_session" ? `s${++sessions}` : "s1" };
    return { command_id: "c", result: "done", answer } as unknown as Reply;
  };
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  await settle();
  let sequence = 0;
  const tell = async (session: string, kind: string, payload: object, turn?: string) => {
    const told = { ...event(++sequence), session_id: session, turn_id: turn, kind, payload };
    live({ stream, events: [told], previews: [], head: sequence } as unknown as Batch);
    await settle();
  };
  const together = async (sessions: string[]) => {
    const events = sessions.map((session) => ({
      ...event(++sequence),
      session_id: session,
      kind: "session.ready",
      payload: { provider: "codex", resumed: false },
    }));
    live({ stream, events, previews: [], head: sequence } as unknown as Batch);
    await settle();
  };
  const ready = (session = "s1", resumed = false) => tell(session, "session.ready", { provider: "codex", resumed });
  return {
    alive,
    store,
    sent,
    briefings,
    tell,
    ready,
    together,
    feed: (batch: Batch) => live(batch),
    draft: (id = "s1") => store.getState().drafts[id] ?? "",
  };
}

test("an agent of a run never shows up as the chat, not even while it streams", async () => {
  const { store, feed } = await talk();
  const told = {
    ...event(1),
    run_id: "r1",
    session_id: "crew",
    kind: "session.ready",
    payload: { provider: "codex", resumed: false },
  };
  const previews = [{ session_id: "crew", turn_id: "t", of: "reply", block: "1", piece: 0, text: "half a sen" }];
  feed({ stream, events: [told], previews, head: 1 } as unknown as Batch);
  expect(store.getState().sessions.map((s) => s.id)).not.toContain("crew");
});

test("what is sent while the agent starts goes out when it is ready", async () => {
  const { store, sent, ready, draft } = await talk();
  await store.start("codex", "A macropad");
  expect(draft()).toBe("A macropad");
  await store.prompt();
  expect(sent).toEqual(["start_session"]);
  expect(store.getState().waiting.has("s1" as never)).toBe(true);
  await ready();
  expect(sent).toEqual(["start_session", "prompt A macropad"]);
  expect(draft()).toBe("");
  // Another opening sends nothing again.
  await ready();
  expect(sent).toHaveLength(2);
});

test("two sessions that open at once both get what waits for them", async () => {
  const { store, sent, together } = await talk();
  await store.start("codex", "For the first");
  await store.start("codex");
  store.choose("s1" as never);
  store.type("For the first");
  await store.prompt();
  store.choose("s2" as never);
  store.type("For the second");
  await store.prompt();
  await together(["s1", "s2"]);
  expect(sent.slice(2)).toEqual(["prompt For the first", "prompt For the second"]);
  expect(store.getState().waiting.size).toBe(0);
});

test("text that is changed while it waits is not sent before the user sends it", async () => {
  const { store, sent, ready, draft } = await talk();
  await store.start("codex", "A macropad");
  await store.prompt();
  store.type("A macropad with");
  await ready();
  expect(sent).toEqual(["start_session"]);
  expect(draft()).toBe("A macropad with");
  await store.prompt();
  expect(sent.at(-1)).toBe("prompt A macropad with");
});

test("nothing goes out by itself that the user did not send", async () => {
  const { store, sent, ready, draft } = await talk();
  await store.start("codex", "A macropad");
  await ready();
  expect(sent).toEqual(["start_session"]);
  expect(draft()).toBe("A macropad");
});

test("text that was never sent goes along into the next session", async () => {
  const { store, sent, tell, ready, draft } = await talk();
  await store.start("opencode", "A macropad");
  await store.prompt();
  await tell("s1", "problem.reported", { problem: { kind: "other", message: "It ended." }, retrying: false });
  expect(draft()).toBe("A macropad");
  expect(store.getState().waiting.size).toBe(0);
  await store.start("codex", "A macropad");
  expect([draft("s1"), draft("s2")]).toEqual(["", "A macropad"]);
  // The first one opens late, and has nothing to send.
  await ready("s1");
  expect(sent).toEqual(["start_session", "start_session"]);
  await ready("s2");
  await store.prompt();
  await tell("s2", "turn.started", { prompt: "A macropad", asked_by: { who: "user" } }, "t1");
  await store.start("codex", "A macropad");
  expect(draft("s3")).toBe("");
});

test("a request to a session that has ended opens it, and is sent once", async () => {
  let ended = true;
  const { store, sent, ready, draft } = await talk(({ command }) =>
    command === "prompt" && ended ? { code: "not_found", message: "This session is not open." } : undefined,
  );
  await store.start("codex");
  await ready();
  store.type("go");
  await store.prompt();
  expect(sent).toEqual(["start_session", "prompt go", "resume_session"]);
  expect(store.getState().problem).toBeUndefined();
  expect(draft()).toBe("go");
  ended = false;
  await ready();
  expect(sent.slice(3)).toEqual(["prompt go"]);
  expect(draft()).toBe("");
});

test("a session that cannot be opened again keeps the text, and it does not go round", async () => {
  const gone = { code: "not_found", message: "Its note is gone." };
  const { store, sent, ready, draft } = await talk(({ command }) => (command === "prompt" ? gone : undefined));
  await store.start("codex");
  await ready();
  store.type("go");
  await store.prompt();
  await ready();
  expect(sent).toEqual(["start_session", "prompt go", "resume_session", "prompt go"]);
  expect(store.getState().problem?.message).toBe(gone.message);
  expect(draft()).toBe("go");

  const other = await talk(({ command }) => (command === "start_session" ? undefined : gone));
  await other.store.start("codex");
  await other.ready();
  other.store.type("go");
  await other.store.prompt();
  expect(other.sent).toEqual(["start_session", "prompt go", "resume_session"]);
  expect([other.draft(), other.store.getState().waiting.size]).toEqual(["go", 0]);
});

test("another refusal is told, and opens nothing", async () => {
  const { store, sent, ready } = await talk(({ command }) =>
    command === "prompt" ? { code: "not_allowed", message: "No." } : undefined,
  );
  await store.start("codex");
  await ready();
  store.type("go");
  await store.prompt();
  expect(sent).toEqual(["start_session", "prompt go"]);
  expect(store.getState().problem?.message).toBe("No.");
});

test("a session that begins anew says where", async () => {
  const { store, tell, ready } = await talk();
  await store.start("codex");
  await ready();
  await tell("s1", "turn.started", { prompt: "One", asked_by: { who: "user" } }, "t1");
  await ready("s1", true);
  expect(store.current()?.turns[0]?.forgotten).toBeUndefined();
  await ready("s1", false);
  expect(store.current()?.turns[0]?.forgotten).toBe(true);
  expect(store.current()?.turns[0]?.given).toBeUndefined();
  await tell("s1", "session.ready", { provider: "codex", resumed: false, given_earlier: true });
  expect(store.current()?.turns[0]?.given).toBe(true);
});

test("an opened project shows its newest session, as one that is not open", async () => {
  const opened = (session: string, at: number) => ({
    ...event(at),
    session_id: session,
    turn_id: undefined,
    kind: "session.ready",
    payload: { provider: "codex", resumed: false },
  });
  const value = { stream, events: [opened("old", 1), opened("new", 2)], previews: [], head: 2 };
  const ask = async () => ({ command_id: "c", result: "done", answer: { answer: "events", value } });
  const store = new SessionStore(project, ask as unknown as (command: Command) => Promise<Reply>, () => () => {});
  await settle();
  expect(store.current()?.id).toBe("new");
  expect(store.getState().open.size).toBe(0);
});

/** A request that the agent took, so that the history says what it got. */
async function took(t: Awaited<ReturnType<typeof talk>>, words: string, turn: string) {
  t.store.type(words);
  await t.store.prompt();
  const prompt = t.briefings.at(-1) ? briefed(words) : words;
  await t.tell("s1", "turn.started", { prompt, asked_by: { who: "user" } }, turn);
  // And ended, as words sent during a turn wait for it.
  await t.tell("s1", "turn.ended", { outcome: "completed", interrupted: false }, turn);
}

test("openform's words go with the first request after a session is started, and only that one", async () => {
  const t = await talk();
  await t.store.start("codex");
  await t.ready();
  await took(t, "one", "t1");
  await took(t, "two", "t2");
  expect(t.briefings).toEqual([true, false]);
});

test("they are not sent again after Resume, only after an agent began the session anew", async () => {
  const t = await talk();
  await t.store.start("codex");
  await t.ready();
  await took(t, "one", "t1");
  await t.store.resume();
  await t.ready("s1", true);
  await took(t, "two", "t2");
  await t.ready("s1", false);
  await took(t, "three", "t3");
  await t.ready("s1", true);
  await took(t, "four", "t4");
  expect(t.briefings).toEqual([true, false, true, false]);
});

test("they go again after Resume when the agent never took them", async () => {
  const t = await talk();
  await t.store.start("codex");
  await t.ready();
  t.store.type("one");
  await t.store.prompt();
  await t.tell("s1", "turn.started", { prompt: briefed("one"), asked_by: { who: "user" } }, "t1");
  await t.tell("s1", "turn.ended", { outcome: "failed", interrupted: false }, "t1");
  await t.ready("s1", true);
  await took(t, "two", "t2");
  expect(t.briefings).toEqual([true, true]);
});

test("a request that opens an ended session by itself does not pay for them again", async () => {
  let ended = false;
  const t = await talk(({ command }) =>
    command === "prompt" && ended ? { code: "not_found", message: "This session is not open." } : undefined,
  );
  await t.store.start("codex");
  await t.ready();
  await took(t, "one", "t1");
  ended = true;
  t.store.type("two");
  await t.store.prompt();
  ended = false;
  await t.ready("s1", true);
  expect(t.sent.at(-1)).toBe("prompt two");
  expect(t.briefings.at(-1)).toBe(false);
});

test("what waits in line is neither lost nor held back by another session", async () => {
  let live: (b: Batch) => void = () => {};
  const prompts: string[] = [];
  let release: ((reply: Reply) => void) | undefined;
  let hold = false;
  const done = (answer: object) => ({ command_id: "c", result: "done", answer }) as unknown as Reply;
  const ask = async (command: Command) => {
    if (command.command === "read_events") return done({ answer: "events", value: batch([], 0) });
    if (command.command === "prompt") prompts.push(command.args.session_id);
    if (hold) return new Promise<Reply>((resolve) => (release = resolve));
    return done({ answer: "done" });
  };
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  await settle();
  let sequence = 0;
  const tell = (session: string, turn: string, kind: string, payload: object) => {
    const told = { ...event(++sequence), session_id: session, turn_id: turn, kind, payload };
    live({ stream, events: [told], previews: [], head: sequence } as unknown as Batch);
  };
  const begin = (session: string, turn: string) =>
    tell(session, turn, "turn.started", { prompt: "Go", asked_by: { who: "user" } });
  const end = (session: string, turn: string) =>
    tell(session, turn, "turn.ended", { outcome: "completed", interrupted: false });
  const line = async (session: string, words: string) => {
    store.choose(session as never);
    store.type(words);
    await store.prompt();
  };

  begin("a", "a1");
  begin("b", "b1");
  await line("a", "First");
  end("a", "a1");
  await settle();
  expect(store.getState().queued.a).toEqual([]);

  // The next request has begun before its command is answered, and more is put in line.
  begin("a", "a2");
  await line("a", "Second");
  hold = true;
  end("a", "a2");
  await settle();
  begin("a", "a3");
  await line("a", "Third");
  await line("b", "Other");
  // It ends while the first command is still on its way.
  end("b", "b1");
  await settle();
  hold = false;
  release?.(done({ answer: "turn", value: "a3" }));
  await settle();
  expect(store.getState().queued.a?.map((q) => q.text)).toEqual(["Third"]);
  expect(prompts).toEqual(["a", "a", "b"]);
});

test("words spoken while a session opens are sent once it has, and what is typed stays", async () => {
  let live: (b: Batch) => void = () => {};
  const sent: string[] = [];
  const ask = async (command: Command) => {
    if (command.command === "prompt") sent.push(command.args.text);
    const answer =
      command.command === "read_events" ? { answer: "events", value: batch([], 0) } : { answer: "session", value: "s" };
    return { command_id: "c", result: "done", answer } as unknown as Reply;
  };
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  await settle();
  await store.start("opencode");
  store.type("half typed");
  const said = store.say("make the lid blue");
  await settle();
  expect(sent).toEqual([]);
  const ready = { ...event(1), turn_id: undefined, kind: "session.ready", payload: { provider: "opencode" } };
  live({ stream, events: [ready], previews: [], head: 1 } as unknown as Batch);
  await said;
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("make the lid blue");
  expect(sent[0]).not.toContain("half typed");
  expect(store.getState().drafts.s).toBe("half typed");
});

test("an agent started ahead of the first request gets that request, and no second chat", async () => {
  const { store, sent, ready, draft } = await talk();
  store.type("A macro");
  store.warm("codex");
  store.warm("codex");
  store.type("A macropad");
  await store.warmed();
  expect(sent).toEqual(["start_session"]);
  expect(draft()).toBe("A macropad");
  await store.prompt();
  await ready();
  expect(sent).toEqual(["start_session", "prompt A macropad"]);
});

test("letters typed before the first chat is told of stay in the box", async () => {
  const { store, tell, draft } = await talk();
  store.type("f");
  store.warm("codex");
  // Told before the command that started it is answered.
  const told = tell("s1", "session.ready", { provider: "codex", resumed: false });
  store.type(`${draft()}ake`);
  await Promise.all([told, store.warmed()]);
  expect(draft()).toBe("fake");
});

test("a new chat uses an empty one of the same program", async () => {
  const { store, sent } = await talk();
  await store.newChat("codex");
  await store.newChat("codex");
  expect(sent).toEqual(["start_session"]);
});

test("a program that is still there is not waited for", async () => {
  const { store, sent, alive, tell } = await talk();
  // A chat from before the app was reloaded: told of, but not opened here.
  await tell("s1", "turn.started", { prompt: "earlier", asked_by: { who: "user" } }, "t1");
  await tell("s1", "turn.ended", { outcome: "completed" }, "t1");
  alive.now = true;
  store.warm("codex");
  await store.warmed();
  store.type("go");
  await store.prompt();
  expect(sent).toEqual(["resume_session", "prompt go"]);
});

test("the chat started ahead of a Send is known to be for the model picked", async () => {
  const { store } = await talk();
  store.warm("codex#gpt-x");
  await store.warmed();
  expect(store.current()?.model).toBe("gpt-x");
});

test("words spoken to a session that has ended go out once it opens, and what is typed stays", async () => {
  let ended = true;
  const { store, sent, ready, draft } = await talk(({ command }) =>
    command === "prompt" && ended ? { code: "not_found", message: "This session is not open." } : undefined,
  );
  await store.start("codex");
  await ready();
  store.type("half typed");
  const said = store.say("make the lid blue");
  await settle();
  ended = false;
  await ready();
  await said;
  expect(sent).toEqual(["start_session", "prompt make the lid blue", "resume_session", "prompt make the lid blue"]);
  expect(draft()).toBe("half typed");
});

test("what waits in line is kept as typed words, for after a restart", async () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  const { store, ready, tell } = await talk();
  await store.start("codex");
  await ready();
  await tell("s1", "turn.started", { prompt: "Go", asked_by: { who: "user" } }, "t1");
  store.type("and then this");
  await store.prompt();
  expect([...kept.values()].join()).toContain("and then this");
  vi.unstubAllGlobals();
});
