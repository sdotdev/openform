// A design with an ESP32-S3, from its first run on. The chip runs in the app's own worker, under its content policy.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import type { Artifact, Project } from "../../../../crates/contracts/ts/generated";
import * as b from "../../../../packages/twin/tests/build";
import { fakeCore } from "./fake-core";
import { tab } from "./panel";

const firmware = (name: string) =>
  readFileSync(new URL(`../../../../packages/twin/tests/firmware/${name}`, import.meta.url));
const bin = gunzipSync(firmware("controls.bin.gz")).toString("base64");
const hex = firmware("dial.hex").toString();
const program = (path: string): Artifact => ({
  id: "program",
  name: "Controls",
  kind: "firmware",
  latest: {
    version: 1,
    made_at: "2026-12-28T10:00:00Z",
    made_by: { who: "openform" },
    sources: [],
    files: [{ path, bytes: 1, sha256: "0".repeat(64) }],
  },
});
const design = (pieces: b.Plan["pieces"], wires: string[], path: string): Project => ({
  ...b.plan({ pieces, wires }).project,
  simulations: [],
  requirements: [],
  tasks: [],
  artifacts: [program(path)],
});
const keys = design(
  { esp: b.esp, button: b.button, r: b.resistor(150), lamp: b.light },
  ["esp.io4 button.a1", "button.b1 esp.gnd-1", "esp.io5 r.a", "r.b lamp.plus", "lamp.minus esp.gnd-1"],
  "firmware/controls.ino.merged.bin",
);

// A sketch that never waits keeps the chip busy all the time, and a busy computer then takes far longer than 5 s for 5 s.
test.setTimeout(150_000);

async function open(page: Page, project: Project, supply: object) {
  const problems: string[] = [];
  const read: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("response", (r) => read.push(new URL(r.url()).pathname));
  await fakeCore(page, { example: true, change: () => project });
  await page.addInitScript((supply) => Object.assign(window, { openformSupply: { shapes: {}, ...supply } }), supply);
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Keys");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/keys");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Model");
  // The chip and its ROM by name: "rom" alone is also in "FromScript".
  return { problems, chip: () => read.filter((path) => /esp32-s3|\/rom-/.test(path)) };
}
const run = (page: Page) => page.locator("#panel-run");
const start = (page: Page) => page.getByRole("button", { name: "Set up the run and start it" }).press("Enter");

test("a design with an ESP32-S3 runs with one press, and its light follows its button", async ({ page }) => {
  const { problems, chip } = await open(page, keys, { bin });
  await expect(run(page)).toContainText('esp runs "Controls", version 1.');
  // Two megabytes that most designs never need.
  expect(chip()).toEqual([]);
  await start(page);
  await expect(page.getByTestId("time")).toContainText("5.00 of 5 s", { timeout: 60_000 });
  expect(chip()).toHaveLength(2);
  await expect(page.getByLabel("Printed by the board")).toContainText(/entry 0x\w+\s+ready\s+pressed\s+let go\s*$/);
  await run(page).getByText("What this simulation leaves out").click();
  await expect(run(page)).toContainText("has not been compared with a real board yet");
  expect(problems).toEqual([]);
});

test("a design with an Uno never reads the ESP32-S3", async ({ page }) => {
  const { problems, chip } = await open(page, design({ uno: b.uno }, [], "dial.hex"), { hex });
  await start(page);
  await expect(page.getByTestId("time")).toContainText("5.00 of 5 s", { timeout: 60_000 });
  expect(chip()).toEqual([]);
  expect(problems).toEqual([]);
});

test("a file that is no program for this chip is refused in plain words", async ({ page }) => {
  await open(page, keys, { bin: btoa("nothing") });
  await start(page);
  await expect(run(page).getByRole("alert")).toContainText("It must be the merged .bin file of the whole flash.");
});

test("a chip that the app cannot read is said, with what to do", async ({ page }) => {
  await page.route(/esp32-s3.*\.wasm/, (route) => route.fulfill({ status: 404 }));
  await open(page, keys, { bin });
  await start(page);
  await expect(run(page).getByRole("alert")).toContainText("could not be read from the app. Install openform again.");
});

test("a phone joins the board's own Wi-Fi, and its page switches the light", async ({ page }) => {
  const lamp = design(
    { esp: b.esp, r: b.resistor(150), lamp: b.light },
    ["esp.io4 r.a", "r.b lamp.plus", "lamp.minus esp.gnd-1"],
    "firmware/phone.ino.merged.bin",
  );
  const { problems } = await open(page, lamp, { bin: gunzipSync(firmware("phone.bin.gz")).toString("base64") });
  await start(page);
  // The panel opens by itself, as soon as the board's network is on the air.
  const phone = page.getByRole("region", { name: "Phone, in the simulation" });
  await expect(phone).toContainText('Sees the board\'s Wi-Fi "Lamp".', { timeout: 30_000 });
  await phone.getByLabel("Wi-Fi password").fill("lamp1234");
  await phone.getByRole("button", { name: "Join" }).click();
  const shown = phone.frameLocator("iframe");
  await expect(shown.locator("body")).toContainText("The lamp is off.", { timeout: 30_000 });
  await shown.getByRole("link", { name: "Switch" }).click();
  await expect(shown.locator("body")).toContainText("The lamp is on.", { timeout: 30_000 });
  await shown.getByPlaceholder("Your name").fill("Sam");
  await shown.getByRole("button", { name: "Greet" }).click();
  await expect(shown.locator("body")).toContainText("Hello, Sam", { timeout: 30_000 });
  // It is a run like any other: it can be paused, and a press on the phone takes it up again.
  await page.getByRole("button", { name: "Pause" }).click();
  await shown.getByRole("link", { name: "Switch" }).click();
  await expect(shown.locator("body")).toContainText("The lamp is off.", { timeout: 30_000 });
  expect(problems).toEqual([]);
});

const pad = (screen: b.Plan["pieces"][string]) =>
  design(
    { esp: b.esp, k1: b.button, k2: b.button, k3: b.button, k4: b.button, screen },
    [
      ...["esp.io10 k1.a1", "esp.io10 k2.a1", "esp.io11 k3.a1", "esp.io11 k4.a1"],
      ...["k1.b1 esp.io12", "k2.b1 esp.io13", "k3.b1 esp.io12", "k4.b1 esp.io13"],
      ...["esp.io17 screen.data", "esp.io18 screen.clock", "esp.3v3 screen.power", "esp.gnd-1 screen.ground"],
    ],
    "firmware/macropad.ino.merged.bin",
  );

test("a macropad types on the computer, and its screen shows what each key does", async ({ page }) => {
  const { problems } = await open(page, pad(b.pixels3), {
    bin: gunzipSync(firmware("macropad.bin.gz")).toString("base64"),
  });
  await expect(run(page)).toContainText("It holds k1, k2, k3 and k4 for 0.2 s, one after the other.");
  await start(page);
  await expect(page.getByTestId("time")).toContainText("5.00 of 5 s", { timeout: 60_000 });
  const typed = page.getByRole("region", { name: "Typed over USB, in the simulation" });
  await expect(typed).toContainText('The computer sees "Test macropad".');
  await expect(typed).toContainText("not compared with a real board. A real computer may refuse the device.");
  await expect(typed.getByRole("listitem")).toHaveText(['"Hi!"', "Cmd/Win + C", "Volume up", "Shift + F13"]);
  const lit = await page
    .getByRole("img", { name: "What screen shows in the simulation" })
    .evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height) ?? { data: [] };
      return {
        size: [canvas.width, canvas.height],
        dots: Array.from(data).filter((v, i) => i % 4 === 0 && v > 0).length,
      };
    });
  expect(lit.size).toEqual([128, 64]);
  expect(lit.dots).toBeGreaterThan(300);
  await expect(run(page)).toContainText("No other problem found so far.");
  expect(problems).toEqual([]);
});

test("a colour screen shows the picture that the program draws, in its colours", async ({ page }) => {
  const joined = { clock: "io12", data: "io11", select: "io10", command: "io7", reset: "io6" };
  const wires = Object.entries(joined).map(([pin, to]) => `esp.${to} screen.${pin}`);
  const project = design(
    { esp: b.esp, screen: b.colours },
    [...wires, "esp.3v3 screen.power", "esp.gnd-1 screen.ground"],
    "firmware/colour.ino.merged.bin",
  );
  const { problems } = await open(page, project, { bin: gunzipSync(firmware("colour.bin.gz")).toString("base64") });
  await start(page);
  await expect(page.getByTestId("time")).toContainText("5.00 of 5 s", { timeout: 120_000 });
  await expect(run(page)).toContainText("Screen on, 240 × 240");
  const seen = await page
    .getByRole("img", { name: "What screen shows in the simulation" })
    .evaluate((canvas: HTMLCanvasElement) => {
      const at = (x: number, y: number) => [...(canvas.getContext("2d")?.getImageData(x, y, 1, 1).data ?? [])];
      return { size: [canvas.width, canvas.height], ground: at(0, 0), red: at(22, 32), green: at(205, 215) };
    });
  expect(seen).toEqual({
    size: [240, 240],
    ground: [0, 0, 255, 255],
    red: [255, 0, 0, 255],
    green: [0, 255, 0, 255],
  });
  await expect(run(page)).toContainText("No other problem found so far.");
  expect(problems).toEqual([]);
});
