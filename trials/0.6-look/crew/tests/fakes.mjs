/**
 * Proves the tests can catch a lie. Each fake is a small edit that makes the
 * screen show something no event said. Every one must make a test fail.
 * Works on copies in a temporary folder, so the real files are never touched.
 * Usage: npm run fakes            all of them, two at a time
 */
import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = resolve(import.meta.dirname, "..");
// [name, file, find, replace, which browser tests can see it]
const fakes = [
  ["sample label gone", "src/SourceNote.tsx", 'if (source === "live") return null;', 'if (source) return null;', "truth: working"],
  ["sample label gone from the list view only", "demo/App.tsx", "<SourceNote source={crew.source} />", '{view !== "list" && <SourceNote source={crew.source} />}', "truth: working"],
  ["everyone Working", "src/events.ts", "  a.status = statusOf(a);", '  a.status = "working";', "truth: working"],
  ["every status reads Working", "src/StatusMark.tsx", "{statusLabel[status]}", "{statusLabel.working}", "truth: working"],
  ["failed shown as done", "src/events.ts", '      return "failed";', '      return "done";', null],
  ["failed reads Done in the word only", "src/events.ts", 'failed: "Failed",', 'failed: "Done",', null],
  ["invented Brand to Tester handoff in the crew", "src/events.ts", "  a.tool = a.tools.at(-1);", '  if (e.sequence === 20) next.handoffs = [...next.handoffs, { id: "x", from: "brand", to: "test", artifact: "label.svg", summary: "", sequence: 20 }];\n  a.tool = a.tools.at(-1);', "truth: working"],
  ["invented Brand to Tester handoff on the map only", "src/CrewMap.tsx", "    return out;\n  }, [crew.agents", '    add("handoff-brand>test", "brand", "test", { kind: "handoff", fresh: false, quiet: true, agent: "brand" });\n    return out;\n  }, [crew.agents', "map tells the truth: working"],
  ["all cursors on the base, words unchanged", "src/parts/CrewOverlay.tsx", "outline: partOf(a.pointingAt!)!.outline, w: 156", 'outline: partOf("base")!.outline, w: 156', "parts tell the truth: working|sends the agent"],
  ["cursor.left ignored", "src/events.ts", '    case "cursor.left":\n      a.pointingAt = undefined;', '    case "cursor.left":', "parts tell the truth: fixed|sends the agent"],
  ["heads turn every 6 seconds", "src/AgentCharacter.tsx", "  const yaw = x * 0.85;", "  const [turn, setTurn] = useState(0);\n  useEffect(() => { const t = setInterval(() => setTurn((v) => (v ? 0 : 0.4)), 6000); return () => clearInterval(t); }, []);\n  const yaw = x * 0.85 + turn;", "nothing changes for ten"],
  ["a head turns once after 4 minutes", "src/AgentCharacter.tsx", "  const yaw = x * 0.85;", "  const [turn, setTurn] = useState(0);\n  useEffect(() => { const t = setTimeout(() => setTurn(0.4), 240000); return () => clearTimeout(t); }, []);\n  const yaw = x * 0.85 + turn;", "nothing changes for ten"],
  ["characters bob in CSS", "src/crew.css", ".crew-body-none", "", "nothing changes for ten"],
  ["opening a view replays motion", "src/motion.ts", "useState({ now: sequence, before: sequence })", "useState({ now: sequence, before: -1 })", "opening a view"],
  ["message kept for ever", "src/events.ts", "MESSAGE_SECONDS = 8", "MESSAGE_SECONDS = 800", "truth: handoff"],
  ["a missing event is not reported", "src/events.ts", 'flag("missing")', "crew.resync", null],
];

async function check([name, file, find, replace, browser], port) {
  const dir = mkdtempSync(join(tmpdir(), "crew-fake-"));
  try {
    for (const f of ["src", "demo", "tests", "index.html", "package.json", "tsconfig.json", "vite.config.ts", "playwright.config.ts"]) cpSync(join(root, f), join(dir, f), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
    const path = join(dir, file);
    let text = readFileSync(path, "utf8");
    if (name === "characters bob in CSS") text += "\n.crew-body { animation: bob 2s infinite alternate; } @keyframes bob { to { translate: 0 2px; } }\n";
    else if (text.split(find).length !== 2) throw new Error(`"${name}" no longer matches ${file}`);
    else text = text.replace(find, () => replace);
    if (replace.includes("useEffect(")) text = text.replace("{ memo, useId }", "{ memo, useEffect, useId, useState }");
    writeFileSync(path, text);
    const bin = (b) => join(root, "node_modules/.bin", b);
    const opts = { cwd: dir, env: { ...process.env, PORT: String(port), FORCE_COLOR: "0" }, maxBuffer: 1e8 };
    await run(bin("vite"), ["build"], opts);
    const caught = [];
    const attempt = async (command, args, pattern) => {
      try { await run(command, args, opts); } catch (e) {
        const out = `${e.stdout}\n${e.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
        // Only a failed assertion counts. A crash or a missing test does not.
        const hits = [...new Set([...out.matchAll(pattern)].map((m) => m[1].trim()))];
        if (!hits.length || !/\bexpect\((received|locator)\)|AssertionError/.test(out)) throw new Error(`${name}: broke without a failed check\n${out.slice(-1500)}`);
        caught.push(...hits);
      }
    };
    await attempt(bin("vitest"), ["run"], /FAIL\s+(.+)/g);
    if (browser) await attempt(bin("playwright"), ["test", "--trace", "off", "--workers", "2", "tests/e2e/honest.spec.ts", "-g", browser], /✘\s+\d+ \S+ › (.+?) \(/g);
    return { name, caught };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const queue = [...fakes];
const results = [];
await Promise.all([5201, 5202].map(async (port) => {
  for (let f = queue.shift(); f; f = queue.shift()) {
    const r = await check(f, port);
    results.push(r);
    console.log(`${r.caught.length ? "caught" : "MISSED"}  ${r.name}${r.caught.length ? `\n        ${r.caught.length} failed, such as: ${r.caught.at(-1)}` : ""}`);
  }
}));
const missed = results.filter((r) => !r.caught.length);
console.log(`\n${results.length - missed.length} of ${results.length} fakes caught`);
process.exit(missed.length ? 1 : 0);
