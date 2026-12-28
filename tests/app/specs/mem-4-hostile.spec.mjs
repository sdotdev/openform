// Temporary: what is left of a box on a Mac.
import { execSync } from "node:child_process";
import { button, createProject } from "../page.mjs";
const kind = "hostile";
const sh = (c) => { try { return execSync(c + " 2>&1", { encoding: "utf8", timeout: 40000 }).trim(); } catch (e) { return "FAILED " + String(e.stdout ?? e).slice(0, 300); } };
const page = () => sh("ps -axo pid=,rss=,comm= | grep WebContent | grep -v grep | sort -k2 -n | tail -1").split(/\s+/)[0];
const look = (when) => {
  const pid = page();
  console.log("MEM " + kind + " " + when + " | " + sh("ps -o time=,%cpu= -p " + pid) + " | " + sh("top -l 1 -pid " + pid + " -stats pid,mem,cmprs | tail -1"));
};
const shows = (text) => expect($("#panel-parts")).toHaveText(expect.stringContaining(text), { wait: 90000 });
const make = async (code) => { await $("#panel-parts textarea").setValue(code); await button("Make the part from this code").click(); };
const greedy = async () => { await make("held = []\nwhile True:\n    held.append(bytes(50_000_000))\n"); await shows("more memory than a part may have"); look("refused"); };
const endless = async (ms) => { await make("while True:\n    pass\n"); if (ms) await browser.pause(ms); await button("Stop").click(); look("stopped"); await browser.pause(4000); look("stopped+4"); };
const good = async () => { await make("from build123d import *\npart = Box(12, 13, 14)\n"); await shows("12 × 13 × 14 mm"); look("good"); };
describe("memory " + kind, () => {
  it("is measured", async function () {
    this.timeout(400000);
    if (process.platform !== "darwin") return;
    await createProject("Bracket");
    await $('[role="tab"][aria-label="Parts"]').click();
    await button("Make a part from a Python script").click();
    await shows("60 × 40 × 5 mm");
    look("made");
    await $("summary=Its code").click();
    if (kind === "full") { await greedy(); await endless(0); await good(); }
    if (kind === "quick") { await endless(0); await good(); }
    if (kind === "grown") { await greedy(); await endless(3000); }
    if (kind === "hostile") { await greedy(); await good(); await endless(3000); await good(); }
    await browser.waitUntil(() => browser.execute(() => !document.querySelector("iframe")), { timeout: 60000 });
    for (const s of [2, 15, 30]) { await browser.pause(s * 1000); look("gone+" + s); }
    const pid = page();
    console.log("THREADS " + kind + "\n" + sh("ps -M " + pid + " | sort -k5 -rn | head -12"));
    console.log("SAMPLE " + kind + "\n" + sh("sudo -n sample " + pid + " 1 -mayDie | grep -E 'Thread_|Wasm|JSC::VM|Worker|wait|terminate' | cut -c1-170 | head -90"));
    console.log("VMMAP " + kind + "\n" + sh("sudo -n vmmap --summary " + pid + " | tail -60"));
    await browser.execute(() => { window.junk = Array.from({ length: 200 }, () => new ArrayBuffer(1e6)); window.junk = undefined; });
    await browser.pause(30000);
    look("later");
  });
});
