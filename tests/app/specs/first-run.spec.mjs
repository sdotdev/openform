// A new project, in which an agent has written parts, wires and firmware and no run:
// one press sets the run up, and the real core saves it. Its light follows its button.
import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, closeProject, createProject, onDisk, openProject, results, tab } from "../page.mjs";

const run = () => $("#panel-run");
const says = (text, wait = 60_000) => expect(run()).toHaveText(expect.stringContaining(text), { wait });
const model = async () => {
  await tab("Model");
  await results();
};

describe("the first run of a new design", () => {
  let folder;
  /** What an agent would write. The records are those of the tests' own project, without its arm. */
  const add = (files) => {
    const from = join(root, "tests/fixtures/projects/v3");
    for (const file of files) {
      mkdirSync(join(folder, file, ".."), { recursive: true });
      cpSync(join(from, file), join(folder, file));
    }
  };
  /** Opens the project again, as it is on disk. */
  const again = async () => {
    await closeProject();
    await openProject(folder);
    await model();
  };

  it("says what an empty project lacks", async () => {
    folder = await createProject("Lamp");
    await model();
    await says("This design cannot run yet");
    await says("Nothing is placed in the product yet.");
  });

  it("says that the board has no program", async () => {
    const wires = ["button-ground", "button-signal", "light-ground", "light-power", "light-resistor"];
    const pieces = ["board", "button", "light", "resistor"];
    add([
      ...pieces.flatMap((id) => [`parts/${id}.json`, `instances/${id}.json`]),
      ...wires.map((id) => `wires/${id}.json`),
    ]);
    await again();
    await says("There is no program for");
  });

  it("runs with one press once there is one", async function () {
    this.timeout(180_000);
    // The program as a build leaves it: its record, and its bytes under their own hash.
    add(["firmware/arm.ino", "firmware/arm.hex", "artifacts/sketch.json", "artifacts/firmware.json"]);
    const { latest } = JSON.parse(onDisk(folder, "artifacts/firmware.json"));
    add(latest.files.map((file) => `artifacts/files/${file.sha256}`));
    await again();
    await says("This design can run");
    await button("Set up the run and start it").click();
    await says("5.00 of 5 s");
    await says("Result saved as version 1,");
    const saved = JSON.parse(onDisk(folder, "simulations/first-run.json"));
    expect(saved.inputs.map((i) => i.input.input)).toEqual(["press", "let_go"]);
    expect(saved.boards).toEqual([{ instance_id: "board", firmware: { artifact_id: "firmware", version: 1 } }]);
  });
});
