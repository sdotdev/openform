import { describe, expect, it } from "vitest";
import { UsbComputer } from "../src/usb.ts";

const bytes = (hex: string) => Uint8Array.from(hex.trim().split(/\s+/), (b) => Number.parseInt(b, 16));

/** HID 1.11, appendix E.6: the keyboard that every start-up menu understands. */
const KEYBOARD = `05 01 09 06 a1 01 05 07 19 e0 29 e7 15 00 25 01 75 01 95 08 81 02 95 01 75 08 81 01
  95 05 75 01 05 08 19 01 29 05 91 02 95 01 75 03 91 01 95 06 75 08 15 00 25 65 05 07 19 00 29 65 81 00 c0`;
/** Appendix E.10: a mouse of three buttons. */
const MOUSE = `05 01 09 02 a1 01 09 01 a1 00 05 09 19 01 29 03 15 00 25 01 95 03 75 01 81 02 95 01 75 05 81 01
  05 01 09 30 09 31 15 81 25 7f 75 08 95 02 81 06 c0 c0`;
/** One interface with both: report 1 is a key, and report 2 is one media key of 16 bits. */
const BOTH = `05 01 09 06 a1 01 85 01 05 07 19 e0 29 e7 15 00 25 01 75 01 95 08 81 02 95 06 75 08 26 ff 00 19 00 2a ff 00 81 00 c0
  05 0c 09 01 a1 01 85 02 15 00 26 ff 03 19 00 2a ff 03 95 01 75 10 81 00 c0`;

const [GONE, NAME, READY, FORM, REPORT, TROUBLE] = [0, 1, 2, 3, 4, 5] as const;

function computer(...forms: string[]) {
  const usb = new UsbComputer();
  usb.hears(NAME, new TextEncoder().encode("Test"));
  usb.hears(READY, new Uint8Array());
  for (const [i, form] of forms.entries()) usb.hears(FORM, Uint8Array.of(i, ...bytes(form)));
  return {
    usb,
    /** Reports of one interface, one after another. */
    send(...reports: string[]) {
      for (const report of reports) usb.hears(REPORT, Uint8Array.of(0, ...bytes(report)));
      return usb.now()?.sent;
    },
  };
}
const NONE = "00 00 00 00 00 00 00 00";
const key = (code: string, held = "00") => `${held} 00 ${code} 00 00 00 00 00`;

describe("what a computer gets over USB", () => {
  it("is nothing at all until a device says something", () => {
    expect(new UsbComputer().now()).toBeUndefined();
    expect(computer().usb.now()).toEqual({ connected: true, name: "Test", sent: [], dropped: 0 });
  });

  it("letters as a US keyboard gives them, each once for each press", () => {
    const { send } = computer(KEYBOARD);
    expect(send(key("0b", "02"), NONE, key("08"), NONE, key("0f"), key("0f"), NONE, key("0f"), NONE)).toEqual([
      { text: "Hell" },
    ]);
    // Space, 2 with Shift, the full stop, and the last key of the row of figures.
    expect(send(key("2c"), NONE, key("1f", "20"), NONE, key("37"), NONE, key("2e"))).toEqual([{ text: "Hell @.=" }]);
  });

  it("two keys that are down together, in the order in which they came", () => {
    const { send } = computer(KEYBOARD);
    expect(send("00 00 04 00 00 00 00 00", "00 00 04 05 00 00 00 00", "00 00 05 00 00 00 00 00")).toEqual([
      { text: "ab" },
    ]);
  });

  it("a key with others held, by its name and never as a letter", () => {
    const { send } = computer(KEYBOARD);
    expect(
      send(key("00", "08"), key("06", "08"), NONE, key("2b", "04"), NONE, key("16", "03"), NONE, key("28"), NONE),
    ).toEqual([{ keys: "Cmd/Win + C" }, { keys: "Alt + Tab" }, { keys: "Ctrl + Shift + S" }, { keys: "Enter" }]);
  });

  it("a held key alone only once it is let go, and one without a name by its number", () => {
    const { send } = computer(KEYBOARD);
    expect(send(key("00", "08"))).toEqual([]);
    expect(send(NONE)).toEqual([{ keys: "Cmd/Win" }]);
    const wide = computer(BOTH);
    expect(wide.send("01 00 9b 00 00 00 00 00")).toEqual([{ keys: "key 0x9B" }]);
  });

  it("no letters when too many keys are down", () => {
    expect(computer(KEYBOARD).send("00 00 01 01 01 01 01 01", NONE)).toEqual([]);
  });

  it("media keys, beside a keyboard in the same interface", () => {
    const { send } = computer(BOTH);
    expect(send("02 e9 00", "02 00 00", "01 00 04 00 00 00 00 00", "02 cd 00", "02 00 00", "02 34 02")).toEqual([
      { keys: "Volume up" },
      { text: "a" },
      { keys: "Play or pause" },
      { keys: "media key 0x234" },
    ]);
  });

  it("only what a report holds, however much its form claims", () => {
    // A list of eight keys, and a report of one byte. The seven that did not come are not pressed.
    const list = computer("05 01 09 06 a1 01 05 07 15 ff 25 06 19 04 29 0b 75 08 95 08 81 00 c0");
    expect(list.send("03")).toEqual([{ text: "e" }]);
    // Four billion values.
    const from = performance.now();
    const { usb, send } = computer("05 01 09 06 a1 01 05 07 15 00 25 01 19 00 29 ff 75 01 97 ff ff ff ff 81 02 c0");
    expect(send("ff ff", "00 00")).toEqual([]);
    expect(performance.now() - from).toBeLessThan(1000);
    expect(usb.now()?.trouble).toMatch(/more than 4096 values.*Correct the report descriptor/);
    // The device leaves and comes back with a form that can be read.
    usb.hears(GONE, new Uint8Array());
    usb.hears(READY, new Uint8Array());
    usb.hears(FORM, Uint8Array.of(0, ...bytes(KEYBOARD)));
    expect(send(key("04"))).toEqual([{ text: "a" }]);
    expect(usb.now()?.trouble).toBeUndefined();
  });

  it("a media key that has a whole byte for its 0 or 1", () => {
    const { send } = computer("05 0c 09 01 a1 01 15 00 25 01 75 08 95 02 09 e9 09 ea 81 02 c0");
    expect(send("01 00", "00 00", "00 01", "00 00")).toEqual([{ keys: "Volume up" }, { keys: "Volume down" }]);
  });

  it("a mouse, with one line for a whole movement", () => {
    expect(computer(MOUSE).send("00 05 fb", "00 03 00", "01 00 00", "00 00 00", "00 01 00")).toEqual([
      { keys: "Mouse moved" },
      { keys: "Mouse left button" },
      { keys: "Mouse moved" },
    ]);
  });

  it("a list of keys that begins at 1, and nothing from what is only there to fill", () => {
    // Two keys, 1 and 2, as numbers from 1 on, then eight bits that carry a key's name and mean nothing.
    const { send } = computer(`05 07 19 1e 29 1f 15 01 25 02 75 08 95 01 81 00
      19 04 29 0b 15 00 25 01 75 01 95 08 81 03`);
    expect(send("02 ff", "00 ff", "01 00")).toEqual([{ text: "21" }]);
  });

  it("Shift of one interface together with a letter of another", () => {
    const { usb } = computer(KEYBOARD, KEYBOARD);
    usb.hears(REPORT, Uint8Array.of(0, ...bytes(key("00", "02"))));
    usb.hears(REPORT, Uint8Array.of(1, ...bytes(key("04"))));
    expect(usb.now()?.sent).toEqual([{ text: "A" }]);
  });

  it("only the end of a long list, and how much came before", () => {
    const { send, usb } = computer(KEYBOARD);
    for (let i = 0; i < 103; i++) send(key("28"), NONE);
    expect(usb.now()).toMatchObject({ dropped: 3, sent: { length: 100 } });
  });

  it("why it cannot use the device, and that the device left", () => {
    const { usb, send } = computer(KEYBOARD);
    send(key("04"));
    usb.hears(GONE, new Uint8Array());
    expect(usb.now()).toMatchObject({ connected: false, sent: [{ text: "a" }] });
    usb.hears(TROUBLE, new TextEncoder().encode("It gave no answer."));
    expect(usb.now()?.trouble).toBe("It gave no answer.");
  });
});
