import { expect, type Page, test } from "@playwright/test";
import type { BoardSaid } from "../../../../crates/contracts/ts/generated";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

// The ports and the board here are stand-ins: no real board is used.
const port = { name: "/dev/ttyACM0", device: "Arduino Uno", likely_arduino: true, pico: false, drive: false };
const said = (value: Partial<BoardSaid>) => ({
  answer: "said" as const,
  value: { port: port.name, text: "", next: 0, ...value },
});

const firmware = (project: Parameters<NonNullable<Core["change"]>>[0], path = "firmware.hex") => {
  const latest = { version: 3, sources: [], made_at: "2026-12-28T00:00:00Z", made_by: { by: "user" as const } };
  const file = { path, sha256: "0".repeat(64), bytes: 10 };
  return {
    ...project,
    artifacts: [
      ...project.artifacts.filter((a) => a.id !== "firmware"),
      { id: "firmware", name: "Firmware", kind: "firmware", latest: { ...latest, files: [file] } } as never,
    ],
  };
};

async function open(page: Page, core: Core, name = "Arduino Uno") {
  await fakeCore(page, { example: true, change: firmware, ...core });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Model");
  await page.getByText("On a real board").click();
  return page.getByRole("region", { name: `On a real ${name}` });
}

test("nothing touches a board before its own press, and each button names the port", async ({ page }) => {
  const board = await open(page, {
    replies: {
      list_board_ports: [{ answer: "board_ports", value: [port] }],
      write_board: [{ answer: "written", value: { port: port.name, version: 3, bytes: 444, listen: port.name } }],
      listen_board: [said({})],
      read_board: [said({ text: "ready\r\n<b>42</b>\r\n", next: 18 }), said({ next: 18 })],
    },
  });
  for (const command of ["list_board_ports", "write_board", "listen_board"] as const)
    expect(await sent(page, command)).toHaveLength(0);
  await board.getByRole("button", { name: "Find my board" }).press("Enter");
  expect(await sent(page, "write_board")).toHaveLength(0);
  await board.getByRole("button", { name: "Put version 3 on /dev/ttyACM0" }).press("Enter");
  await expect(board.getByRole("status")).toContainText("Version 3 is on the board at /dev/ttyACM0");
  // What the board prints is shown as text, not as markup, and without its returns.
  await expect(board.getByRole("region", { name: "From the real board" })).toHaveText("ready\n<b>42</b>\n", {
    useInnerText: false,
  });
  expect((await sent(page, "write_board"))[0]).toMatchObject({ args: { port: port.name, version: 3 } });
  // Looking again keeps what is listened to.
  await board.getByRole("button", { name: "Look again" }).press("Enter");
  await expect.poll(() => sent(page, "list_board_ports")).toHaveLength(2);
  expect(await sent(page, "leave_board")).toHaveLength(0);
  await board.getByRole("button", { name: "Stop listening" }).press("Enter");
  await expect.poll(() => sent(page, "leave_board")).toHaveLength(1);
});

test("a board that does not answer says what to do, and no board is said plainly", async ({ page }) => {
  const board = await open(page, {
    replies: {
      list_board_ports: [
        { answer: "board_ports", value: [] },
        { answer: "board_ports", value: [port] },
      ],
      write_board: [
        { code: "not_allowed", message: "The board did not answer.", next_step: "Check the cable.", conflicts: [] },
      ],
    },
  });
  await board.getByRole("button", { name: "Find my board" }).press("Enter");
  await expect(board).toContainText("No board found.");
  await board.getByRole("button", { name: "Look again" }).press("Enter");
  await board.getByRole("button", { name: "Put version 3 on /dev/ttyACM0" }).press("Enter");
  await expect(board.getByRole("alert")).toHaveText("The board did not answer. Check the cable.");
});

const pico: NonNullable<Core["change"]> = (project) => {
  const built = firmware(project, "firmware.bin");
  return { ...built, parts: built.parts.map((p) => (p.twin_model === "uno-r3" ? { ...p, twin_model: "pico" } : p)) };
};

test("a Pico's drive is given the program, and its port is then listened to", async ({ page }) => {
  const drive = {
    name: "/media/sam/RPI-RP2",
    device: "Raspberry Pi Pico, waiting for a program",
    likely_arduino: false,
    pico: true,
    drive: true,
  };
  const written = { port: drive.name, version: 3, bytes: 58_000, listen: "/dev/ttyACM0" };
  const board = await open(
    page,
    {
      change: pico,
      replies: {
        list_board_ports: [{ answer: "board_ports", value: [port, drive] }],
        write_board: [{ answer: "written", value: written }],
        listen_board: [said({})],
        read_board: [said({ text: "hello from the Pico\r\n", next: 21 }), said({ next: 21 })],
      },
    },
    "Raspberry Pi Pico",
  );
  await board.getByRole("button", { name: "Find my board" }).press("Enter");
  // The Arduino is no place for a Pico's program, and a drive says nothing to listen to.
  await expect(board.getByRole("button", { name: /ttyACM0|Listen/ })).toHaveCount(0);
  await board.getByRole("button", { name: `Put version 3 on ${drive.name}` }).press("Enter");
  await expect(board.getByRole("status")).toContainText("Version 3 was copied to the Pico");
  await expect(board.getByRole("region", { name: "From the real board" })).toContainText("hello from the Pico");
  expect((await sent(page, "listen_board"))[0]).toMatchObject({ args: { port: "/dev/ttyACM0" } });
  await expect(board.getByRole("button", { name: "Stop listening" })).toBeVisible();
});
