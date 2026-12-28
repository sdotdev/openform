// Temporary: what is left of a box on a Mac.
import { execSync } from "node:child_process";
import { button, createProject } from "../page.mjs";
const kind = "endless";
const sh = (c) => { try { return execSync(c + " 2>&1", { encoding: "utf8", timeout: 40000 }).trim(); } catch (e) { return "FAILED " + String(e.stdout ?? e).slice(0, 300); } };
const look = (when) => {
  console.log("MEM " + kind + " " + when + " | " + sh("ps -axo pid=,rss=,time=,%cpu=,comm= | grep -E 'WebContent|WebKitWebProc' | grep -v grep").replace(/\s+/g, " "));
  if (process.platform === "darwin") console.log("TOP " + kind + " " + when + " | " + sh("top -l 1 -stats pid,command,cpu,time,mem,cmprs,purg | grep -E 'WebKit.Web|WebContent|com.apple.WebKi'").replace(/\s+/g, " "));
};
const shows = (text) => expect($("#panel-parts")).toHaveText(expect.stringContaining(text), { wait: 90000 });
const make = async (code) => { await $("#panel-parts textarea").setValue(code); await button("Make the part from this code").click(); };
describe("memory " + kind, () => {
  it("is measured", async function () {
    this.timeout(400000);
    if (process.platform !== "darwin") return;
    await createProject("Bracket");
    await $('[role="tab"][aria-label="Parts"]').click();
    look("start");
    await button("Make a part from a Python script").click();
    await shows("60 × 40 × 5 mm");
    look("made");
    await $("summary=Its code").click();
    if (kind === "endless") { await make("while True:\n    pass\n"); await browser.pause(3000); look("running"); await button("Stop").click(); }
    if (kind === "greedy") { await make("held = []\nwhile True:\n    held.append(bytes(50_000_000))\n"); await shows("more memory than a part may have"); look("refused"); }
    await browser.waitUntil(() => browser.execute(() => !document.querySelector("iframe")), { timeout: 60000 });
    for (const s of [2, 15, 30]) { await browser.pause(s * 1000); look("gone+" + s); }
    const pid = sh("ps -axo pid=,rss=,comm= | grep WebContent | grep -v grep | sort -k2 -n | tail -1").split(/\s+/)[0];
    console.log("FOOT " + kind + " " + sh("sudo -n footprint " + pid + " | head -40"));
    console.log("VMMAP " + kind + " " + sh("sudo -n vmmap --summary " + pid + " | head -80"));
    console.log("PRESS " + kind + " " + sh("sudo -n memory_pressure -S -l critical -s 5 | tail -3"));
    await browser.pause(5000);
    look("pressed");
  });
});
