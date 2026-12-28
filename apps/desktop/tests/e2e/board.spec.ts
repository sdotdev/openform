import { expect, type Page, test } from "@playwright/test";
import type { BoardSaid } from "../../../../crates/contracts/ts/generated";
import { type Core, fakeCore, sent } from "./fake-core";
import { tab } from "./panel";

// The ports and the board here are stand-ins: no real board is used.
const port = { name: "/dev/ttyACM0", device: "Arduino Uno", likely_arduino: true };
const said = (value: Partial<BoardSaid>) => ({
  answer: "said" as const,
  value: { port: port.name, text: "", next: 0, ...value },
});

const firmware: NonNullable<Core["change"]> = (project) => {
  const latest = { version: 3, sources: [], made_at: "2026-12-28T00:00:00Z", made_by: { by: "user" as const } };
  const file = { path: "firmware.hex", sha256: "0".repeat(64), bytes: 10 };
  return {
    ...project,
    artifacts: [
      ...project.artifacts.filter((a) => a.id !== "firmware"),
      { id: "firmware", name: "Firmware", kind: "firmware", latest: { ...latest, files: [file] } } as never,
    ],
  };
};

async function open(page: Page, core: Core) {
  await fakeCore(page, { example: true, change: firmware, ...core });
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("is ready.");
  await page.getByText("Name and folder").click();
  await page.getByLabel("Name").fill("Desk arm");
  await page.getByLabel("Folder for the new project", { exact: true }).fill("/work/desk-arm");
  await page.getByRole("button", { name: "Send message" }).press("Enter");
  await tab(page, "Model");
  await page.getByText("On a real board").click();
  return page.getByRole("region", { name: "On a real Arduino Uno" });
}

test("nothing touches a board before its own press, and each button names the port", async ({ page }) => {
  const board = await open(page, {
    replies: {
      list_board_ports: [{ answer: "board_ports", value: [port] }],
      write_board: [{ answer: "written", value: { port: port.name, version: 3, bytes: 444 } }],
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
