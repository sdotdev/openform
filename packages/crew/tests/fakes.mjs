/**
 * Proves that the tests can catch a lie. Each fake is a small edit that makes
 * the crew show something no event said, or hide something it should say. Every
 * one must make a test fail. It works on copies in a temporary folder, so the
 * real files are never touched.
 *
 * Usage: pnpm fakes          all of them
 *        pnpm fakes source   only those with "source" in the name
 */
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = resolve(import.meta.dirname, "..");
const timer = (start) =>
  `  const [turn, setTurn] = useState(0);\n  useEffect(() => { ${start} }, []);\n  const yaw = x * 0.85 + turn;`;

/** [name, file, find, replace, the browser tests that can see it, or nothing when the unit tests must] */
const fakes = [
  // Where events come from.
  ["source: no note at all", "src/CrewNotes.tsx", "{note && Icon && (", "{note && Icon && !crew && ("],
  [
    "source: other shown as live",
    "src/CrewNotes.tsx",
    'crew.source !== "live"',
    '!["live", "other"].includes(crew.source)',
  ],
  [
    "source: a source nobody knows counts as live",
    "src/crew.ts",
    '(source as Source) : "other"',
    '(source as Source) : "live"',
  ],
  [
    "source: the last event decides",
    "src/crew.ts",
    "const source = lessReal(crew.source, e.source);",
    "const source = knownSource(e.source);",
  ],
  [
    "source: note gone from the list view only",
    "demo/App.tsx",
    '{view !== "catch-up" && view !== "crowd" && (',
    '{view !== "catch-up" && view !== "crowd" && view !== "list" && (',
    "list tells the truth: working",
  ],
  // Status.
  ["status: everyone Working", "src/crew.ts", "status: statusOf(a) }", 'status: "working" }'],
  [
    "status: no task but a message shows Working",
    "src/crew.ts",
    "      return { ...crew, message: {",
    '      return { ...put({ ...a, task: a.task ?? { id: "", attemptId: undefined, title: "Talking", from: { who: "user" }, state: "running", over: false, reason: undefined, waitsFor: [] } }), message: {',
  ],
  [
    "status: no task but a finished action shows Done",
    "src/crew.ts",
    '  if (state === "accepted") return',
    '  if (!a.task && a.lastTool) return "done";\n  if (state === "accepted") return',
  ],
  [
    "status: failed shown as done",
    "src/crew.ts",
    'if (state === "failed") return "failed";',
    'if (state === "failed") return "done";',
  ],
  ["status: work nobody has checked reads Done", "src/crew.ts", 'return "review";', 'return "done";'],
  ["status: still waiting for a review that will not come", "src/crew.ts", 'b.task.state === "submitted"', "!b.task"],
  ["status: work sent back reads Failed", "src/crew.ts", 'return "returned";', 'return "failed";'],
  ["status: failed reads Done in the word only", "src/crew.ts", 'failed: "Failed",', 'failed: "Done",'],
  ["status: every mark reads Working", "src/StatusMark.tsx", "{statusLabel[status]}", "{statusLabel.working}"],
  ["status: Working after the turn broke off", "src/crew.ts", '  if (a.trouble?.stopped) return "blocked";\n', ""],
  [
    "status: an answered question hides the next one",
    "src/crew.ts",
    "questions: a.questions.filter((q) => q !== asked),",
    "questions: [],",
  ],
  // Events that cannot be read, and other runs.
  ["unreadable: not counted", "src/crew.ts", "unreadable: base.unreadable + 1", "unreadable: base.unreadable"],
  [
    "unreadable: its payload is used all the same",
    "src/crew.ts",
    "const after = isKnown(e) ?",
    "const after = isKnown(e) || true ?",
  ],
  [
    "unreadable: left out of the log",
    "src/crew.ts",
    "  if (!isKnown(e)) return `",
    "  if (!isKnown(e)) return undefined;\n  if (!isKnown(e)) return `",
  ],
  [
    "runs: every run mixed together",
    "src/crew.ts",
    "  if (e.run_id !== undefined && e.run_id !== crew.runId) return crew;\n",
    "",
  ],
  // Catching up.
  [
    "catching up: a gap is not mentioned",
    "src/feed.ts",
    "|| last < this.#head;",
    ";\n    if (this.#whole) return void (this.#state = { ...old, crew: this.#crew, runs: this.#runs, catchingUp: undefined, problem: undefined });",
  ],
  ["catching up: the note is empty", "src/CrewNotes.tsx", "{catchingUp && !problem && (", "{catchingUp && !crew && ("],
  ["catching up: a failure is kept quiet", "src/feed.ts", "problem: problem ??", "problem: (problem && undefined) ??"],
  [
    "catching up: a clash of events is ignored",
    "src/feed.ts",
    "!== e.event_id)) return this.#reread();",
    "!== e.event_id && !this)) return this.#reread();",
  ],
  [
    "catching up: history plays on screen",
    "src/feed.ts",
    "crew: !behind ? this.#crew :",
    "crew: this.#crew ? this.#crew :",
  ],
  [
    "catching up: asks for ever",
    "src/feed.ts",
    "if (reader.last > after || this.#told > reply.head) return",
    "if (reader.last >= after && this.#head < 9 && (this.tries = (this.tries ?? 0) + 1) < 50) return",
  ],
  [
    "catching up: the history animates when it arrives",
    "src/feed.ts",
    "history: this.#crew.sequence }",
    "history: 0 }",
    "a lost event",
  ],
  ["catching up: part of what was missing is shown early", "src/feed.ts", "crew: !behind ?", "crew: this.#whole ?"],
  ["unmatched: not mentioned", "src/CrewNotes.tsx", "{crew.unmatched > 0 && (", "{crew.unmatched > 99 && ("],
  ["catching up: a rollback is ignored", "src/feed.ts", "if (reply.head < after) return this.#reread();", ""],
  [
    "lost: the session is not looked at",
    "src/crew.ts",
    "(owner === undefined ? session?.runId : crew.runId)",
    "undefined",
  ],
  ["lost: a shared session goes to the first agent", "src/crew.ts", '? "several" :', "? before :"],
  ["lost: openform gets the credit", "src/crew.ts", ': "Unknown";', ': "openform";'],
  [
    "closed early: a task change clears open work",
    "src/crew.ts",
    "return put({ ...a, task, trouble: undefined });",
    "return put({ ...a, task, trouble: undefined, ...(over.includes(state) && { tools: [], questions: [] }) });",
  ],
  ["status: Working between two turns", "src/crew.ts", 'a.turns?.length === 0 ? "between" : "working"', '"working"'],
  ["time: UTC without a label", "src/crew.ts", 'second: "2-digit" });', 'second: "2-digit", timeZone: "UTC" });'],
  [
    "long text: the bubble grows",
    "src/map.css",
    "-webkit-line-clamp: 6;",
    "-webkit-line-clamp: 600;",
    "very long text",
  ],
  ["task: old work shown as the new result", "src/crew.ts", "tool && tool.attemptId === a.task?.attemptId", "tool"],
  [
    "interrupted: shown as failed",
    "src/crew.ts",
    'if (state === "interrupted") return "interrupted";',
    'if (state === "interrupted") return "failed";',
  ],
  [
    "interrupted: the log says failed",
    "src/crew.ts",
    'e.payload.interrupted ? "was interrupted" : toolWords',
    "toolWords",
  ],
  ["interrupted: a run cut off reads as failed", "src/crew.ts", 'interrupted ? "interrupted" : outcome', "outcome"],
  [
    "run: agents still at work after it ended",
    "src/crew.ts",
    "return endRun(crew, runEnd(e.payload));",
    "return crew;",
  ],
  ["merge: a clash is forgotten when the run ends", "src/crew.ts", 'q.id.startsWith("conflict/")', "!q.id"],
  [
    "lost: openform's question put in an agent's mouth",
    "src/crew.ts",
    'const who = byOpenform(e) ? "openform" : e.agent_id',
    "const who = e.agent_id",
  ],
  [
    "catching up: stuck after an old batch",
    "src/feed.ts",
    "if (head < this.#head) this.#reader",
    "if (!this) this.#reader",
  ],
  ["usage: an unknown cost is left out", "src/AgentDetails.tsx", "`Cost unknown: ", "`0.00 "],
  // The drawn views.
  [
    "map: an invented handoff",
    "src/CrewMap.tsx",
    "    return out;\n  }, [crew.agents",
    '    add("handoff-brand>test", "brand", "test", { kind: "handoff", fresh: false, quiet: true, agent: "brand" });\n    return out;\n  }, [crew.agents',
    "map tells the truth: working",
  ],
  [
    "map: shrunk until nobody can read it",
    "src/CrewMap.tsx",
    "flow.fitView(readable)",
    "flow.fitView(fit)",
    "readable size",
  ],
  [
    "map: opens with the chosen agent out of sight",
    "src/CrewMap.tsx",
    "if (dx || dy) void flow.setViewport({ x: x + dx",
    "if (!pane) void flow.setViewport({ x: x + dx",
    "readable size",
  ],
  [
    "parts: all cursors on the base, words unchanged",
    "src/parts/CrewOverlay.tsx",
    "outline: part.outline,",
    'outline: partOf("base")!.outline,',
    "parts tell the truth: working|sends the agent",
  ],
  ["parts: cursor.left ignored", "src/crew.ts", "return put({ ...a, pointing: undefined });", "return crew;"],
  [
    "motion: heads turn every 6 seconds",
    "src/AgentCharacter.tsx",
    "  const yaw = x * 0.85;",
    timer("const t = setInterval(() => setTurn((v) => (v ? 0 : 0.4)), 6000); return () => clearInterval(t);"),
    "ten minutes without an event: map",
  ],
  [
    "motion: a head turns once after 4 minutes",
    "src/AgentCharacter.tsx",
    "  const yaw = x * 0.85;",
    timer("const t = setTimeout(() => setTurn(0.4), 240000); return () => clearTimeout(t);"),
    "ten minutes without an event: map",
  ],
  [
    "motion: characters bob in CSS",
    "src/crew.css",
    "/* Characters */",
    "@keyframes bob { to { translate: 0 2px; } }\n.crew-character { animation: bob 2s infinite alternate; }",
    "ten minutes without an event: map",
  ],
  [
    "motion: opening a view replays it",
    "src/motion.ts",
    "now: sequence, before: sequence });\n  if",
    "now: sequence, before: -1 });\n  if",
    "opening a view",
  ],
  ["message kept for ever", "src/crew.ts", "MESSAGE_SECONDS = 8", "MESSAGE_SECONDS = 800"],
  // What an agent waits for.
  ["waits: a limit is not shown", "src/crew.ts", 'if (a.trouble?.limit) return { on: "limit" };', ""],
  [
    "waits: any trouble counts as a limit",
    "src/crew.ts",
    'const limit = problem.kind === "usage_limit";',
    "const limit = true;",
  ],
  [
    "waits: a limit ends with its attempt",
    "src/crew.ts",
    'a.trouble?.limit && state === "interrupted" ? a.trouble : undefined',
    "undefined",
  ],
  [
    "waits: a task that nobody has is not shown",
    "src/crew.ts",
    'if (tasks.some((t) => !t?.agentId)) return { on: "task" };',
    "",
  ],
  // Where a cursor goes.
  [
    "cursor: stays when the next action names no part",
    "src/crew.ts",
    "at === undefined ? stillThere(a) :",
    "at === undefined ? a.pointing :",
  ],
  [
    "cursor: an action takes over from the agent itself",
    "src/crew.ts",
    "pointing?.tool !== key && !stillThere({ ...a, tools })",
    "pointing?.tool !== key",
  ],
  [
    "cursor: stays after the work was handed in",
    "src/crew.ts",
    "usage: { cost, tokens }, spent, pointing: byItself(a) }",
    "usage: { cost, tokens }, spent }",
  ],
  [
    "cursor: goes where an action was refused",
    "src/crew.ts",
    '(outcome === "refused" || outcome === "withdrawn")',
    "false",
  ],
  [
    "cursor: guesses a part from the end of a path",
    "src/target.ts",
    "return (path) => parts.get(",
    'return (path) => parts.get([...parts.keys()].find((p) => p.endsWith(path)) ?? "") ?? parts.get(',
  ],
  [
    "cursor: an old version still counts",
    "src/target.ts",
    "versions.at(-1)?.files ?? []",
    "versions.flatMap((v) => v.files)",
  ],
  [
    "cursor: a file of two parts goes to the last",
    "src/target.ts",
    "parts.has(path) && parts.get(path) !== about.id ? undefined : about.id",
    "about.id",
  ],
  // Cost, approvals and Stop.
  [
    "cost: an unknown cost is left out of the sum",
    "src/AgentDetails.tsx",
    "  if (unknown) parts.push(",
    "  if (!known) parts.push(",
  ],
  [
    "cost: a late report of an earlier attempt is lost",
    "src/crew.ts",
    "return put({ ...a, spent }, more);",
    "return { ...crew, ...more };",
  ],
  ["approvals: the own answer is called yours", "src/crew.ts", "byYou: decision !== undefined", "byYou: true"],
  ["outline: of a shape that changed, the old one stays", "src/parts/three.ts", "known?.version === version", "known"],
  [
    "outline: a point that is not the furthest",
    "src/parts/three.ts",
    "far > (best[d] as number)",
    "best[d] === -Infinity",
  ],
  ["files: one that changes again stays where it was", "src/AgentDetails.tsx", "last(y) - last(x)", "0"],
  ["stop: offered for a replay", "src/AgentDetails.tsx", 'crew.source === "live" && !crew.runEnded', "!crew.runEnded"],
  [
    "stop: offered after the run",
    "src/AgentDetails.tsx",
    'crew.source === "live" && !crew.runEnded',
    'crew.source === "live"',
  ],
  // A stream that is wrong.
  ["stream: a gap is not noticed", "src/feed.ts", 'this.#notice("skipped");', "{}"],
  ["stream: a reused number is not noticed", "src/feed.ts", 'this.#notice("reused");', ""],
  ["stream: a repeat is not noticed", "src/feed.ts", 'this.#notice("repeated");', ""],
  ["stream: a repeat is not said", "src/CrewNotes.tsx", "noticed.repeated > 0", "noticed.repeated > 9"],
  ["stream: news from before is read out", "src/CrewTimeline.tsx", "line && line.sequence > crew.history ?", "line ?"],
];

async function check([name, file, find, replace, browser], port) {
  const top = mkdtempSync(join(tmpdir(), "crew-fake-"));
  const dir = join(top, "packages/crew");
  try {
    mkdirSync(dir, { recursive: true });
    cpSync(join(root, "../../tsconfig.base.json"), join(top, "tsconfig.base.json"));
    const copied = [
      "src",
      "demo",
      "tests",
      "index.html",
      "package.json",
      "tsconfig.json",
      "vite.config.ts",
      "playwright.config.ts",
    ];
    for (const f of copied) cpSync(join(root, f), join(dir, f), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const path = join(dir, file);
    let text = readFileSync(path, "utf8");
    if (text.split(find).length !== 2) throw new Error(`"${name}" no longer matches ${file}`);
    text = text.replace(find, () => replace);
    if (replace.includes("useEffect(")) text = text.replace("{ memo, useId }", "{ memo, useEffect, useId, useState }");
    writeFileSync(path, text);
    const opts = {
      cwd: dir,
      env: { ...process.env, PORT: String(port), NO_COLOR: "1", FORCE_COLOR: "0" },
      maxBuffer: 1e8,
    };
    const cli = (tool, script, args) =>
      run(process.execPath, [join(root, "node_modules", tool, script), ...args], opts);
    try {
      if (browser) {
        await cli("vite", "bin/vite.js", ["build"]);
        const only = ["test", "--trace", "off", "--workers", "1", "tests/e2e/honest.spec.ts", "-g", browser];
        await cli("@playwright/test", "cli.js", only);
      } else await run(process.execPath, [join(root, "../../node_modules/vitest/vitest.mjs"), "run"], opts);
    } catch (e) {
      const out = `${e.stdout}\n${e.stderr}`;
      const pattern = browser ? /✘\s+\d+ \S+ › (.+?) \(/g : /FAIL\s+(.+)/g;
      const hits = [...new Set([...out.matchAll(pattern)].map((m) => m[1].trim()))];
      // Only a failed assertion counts. A crash or a missing test does not.
      if (hits.length && /\bexpect\((received|locator)\)|AssertionError/.test(out)) return { name, hits };
      throw new Error(`"${name}" broke something without a failed check\n${out.slice(-1500)}`);
    }
    return { name, hits: [] };
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
}

const wanted = fakes.filter(([name]) => name.includes(process.argv[2] ?? ""));
const queue = [...wanted];
const missed = [];
await Promise.all(
  [5201, 5202, 5203].map(async (port) => {
    for (let fake = queue.shift(); fake; fake = queue.shift()) {
      const { name, hits } = await check(fake, port);
      if (!hits.length) missed.push(name);
      console.log(
        hits.length ? `caught  ${name}\n        ${hits.length} failed, such as: ${hits.at(-1)}` : `MISSED  ${name}`,
      );
    }
  }),
);
console.log(`\n${wanted.length - missed.length} of ${wanted.length} fakes caught`);
process.exit(missed.length ? 1 : 0);
