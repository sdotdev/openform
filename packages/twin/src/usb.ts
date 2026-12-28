// The computer at the other end of a chip's USB cable: what it is told, and what a keyboard, media keys or a mouse would do there.

/** One thing that reached the computer: letters in a row, or a key or keys with a name. */
export type Sent = { text: string } | { keys: string };

export interface UsbNow {
  /** False after the device left again. */
  connected: boolean;
  /** What the device calls itself. */
  name?: string;
  /** Only the last ones are kept, and `dropped` counts those before. */
  sent: Sent[];
  dropped: number;
  /** Why the computer cannot use the device, in plain words. */
  trouble?: string;
}

/** Stands beside whatever this model shows, always (decision 0037). */
export const USB_WARNING =
  "This is openform's own model of USB, not compared with a real board. A real computer may refuse the device.";

const MOST_SENT = 100;
const MOST_LETTERS = 500;
/** Far more values than any keyboard has. A program can claim billions of them. */
const MOST_VALUES = 4096;

/** Pages of the USB HID usage tables. */
const DESKTOP = 0x01;
const KEYBOARD = 0x07;
const BUTTON = 0x09;
const CONSUMER = 0x0c;

/** A run of values in a report. */
interface Field {
  bit: number;
  size: number;
  count: number;
  /** One place for each usage, where the other kind holds the numbers of those that are pressed. */
  eachHasItsPlace: boolean;
  /** A key or a button, and nothing that moves by an amount. */
  isOnOff: boolean;
  least: number;
  usages: { page: number; from: number; to: number }[];
}

/** What reports look like, by their number. 0 when the device numbers none. */
type Form = Map<number, Field[]>;

/** Reads a HID report descriptor: Device Class Definition for HID 1.11, section 6.2.2. Undefined when it names too many values. */
export function readForm(bytes: Uint8Array): Form | undefined {
  const form: Form = new Map();
  let values = 0;
  const ends = new Map<number, number>();
  let global = { page: 0, least: 0, most: 0, size: 0, count: 0, report: 0 };
  const kept: (typeof global)[] = [];
  let usages: Field["usages"] = [];
  let from: number | undefined;
  for (let at = 0; at < bytes.length; ) {
    const head = bytes[at] ?? 0;
    if (head === 0xfe) {
      at += 3 + (bytes[at + 1] ?? 0);
      continue;
    }
    const length = (head & 3) === 3 ? 4 : head & 3;
    let value = 0;
    for (let i = 0; i < length; i++) value += (bytes[at + 1 + i] ?? 0) * 2 ** (8 * i);
    const signed = length > 0 && value >= 2 ** (8 * length - 1) ? value - 2 ** (8 * length) : value;
    at += 1 + length;
    // A usage of four bytes brings its page with it.
    const usage = length === 4 ? { page: Math.floor(value / 65536), id: value % 65536 } : { page: -1, id: value };
    switch (head & 0xfc) {
      case 0x04:
        global = { ...global, page: value };
        break;
      case 0x14:
        global = { ...global, least: signed };
        break;
      case 0x24:
        global = { ...global, most: signed };
        break;
      case 0x74:
        global = { ...global, size: value };
        break;
      case 0x94:
        global = { ...global, count: value };
        break;
      case 0x84:
        global = { ...global, report: value };
        break;
      case 0xa4:
        kept.push(global);
        break;
      case 0xb4:
        global = kept.pop() ?? global;
        break;
      case 0x08:
        usages.push({ page: usage.page, from: usage.id, to: usage.id });
        break;
      case 0x18:
        from = usage.id;
        break;
      case 0x28:
        usages.push({ page: usage.page, from: from ?? usage.id, to: usage.id });
        break;
      case 0x80: {
        const bit = ends.get(global.report) ?? 0;
        const { size, count, least, most, page, report } = global;
        ends.set(report, bit + size * count);
        const isPadding = (value & 1) !== 0;
        if (!isPadding && size > 0 && size <= 32) {
          values += count;
          if (values > MOST_VALUES) return undefined;
          const mine = usages.map((u) => ({ ...u, page: u.page < 0 ? page : u.page }));
          // A key may have a whole byte for its 0 or 1.
          const isOnOff = size === 1 || (least === 0 && most === 1);
          const field = { bit, size, count, eachHasItsPlace: (value & 2) !== 0, isOnOff, least, usages: mine };
          form.set(report, [...(form.get(report) ?? []), field]);
        }
        break;
      }
    }
    const isMain = (head & 0x0c) === 0;
    if (isMain) {
      usages = [];
      from = undefined;
    }
  }
  return form;
}

/** The usage at this place in the field's own list. The last one stands for all after it. */
function usageAt(field: Field, place: number) {
  // Below the least value, which is how a list says that nothing is pressed.
  if (place < 0) return undefined;
  let left = place;
  for (const { page, from, to } of field.usages) {
    if (left <= to - from) return { page, id: from + left };
    left -= to - from + 1;
  }
  const last = field.usages.at(-1);
  return field.eachHasItsPlace && last ? { page: last.page, id: last.to } : undefined;
}

/** What a report says is pressed, as "page:usage", and what it says has moved. */
export function readReport(form: Form, bytes: Uint8Array) {
  const isNumbered = !form.has(0);
  const fields = form.get(isNumbered ? (bytes[0] ?? 0) : 0) ?? [];
  const body = isNumbered ? bytes.subarray(1) : bytes;
  const pressed = new Set<string>();
  const moved: { page: number; id: number }[] = [];
  for (const field of fields) {
    for (let i = 0; i < field.count; i++) {
      const start = field.bit + i * field.size;
      if (start + field.size > 8 * body.length) break;
      let value = 0;
      for (let bit = 0; bit < field.size; bit++)
        value += (((body[(start + bit) >> 3] ?? 0) >> ((start + bit) & 7)) & 1) * 2 ** bit;
      const usage = usageAt(field, field.eachHasItsPlace ? i : value - field.least);
      if (!usage) continue;
      if (!field.eachHasItsPlace) {
        if (usage.id !== 0) pressed.add(`${usage.page}:${usage.id}`);
      } else if (field.isOnOff) {
        if (value) pressed.add(`${usage.page}:${usage.id}`);
      } else if (value !== 0) moved.push(usage);
    }
  }
  return { report: isNumbered ? (bytes[0] ?? 0) : 0, pressed, moved };
}

/** USB HID usage tables 1.5, section 10, as a computer with a US keyboard reads them: without and with Shift. */
const LETTERS = new Map<number, string>([
  ...Array.from("abcdefghijklmnopqrstuvwxyz", (c, i) => [0x04 + i, c + c.toUpperCase()] as const),
  ...["1!", "2@", "3#", "4$", "5%", "6^", "7&", "8*", "9(", "0)"].map((c, i) => [0x1e + i, c] as const),
  [0x2c, "  "],
  ...["-_", "=+", "[{", "]}", "\\|", "\\|", ";:", "'\"", "`~", ",<", ".>", "/?"].map((c, i) => [0x2d + i, c] as const),
]);

const KEYS = new Map<number, string>([
  ...["Enter", "Esc", "Backspace", "Tab"].map((name, i) => [0x28 + i, name] as const),
  [0x39, "Caps Lock"],
  ...Array.from({ length: 12 }, (_, i) => [0x3a + i, `F${i + 1}`] as const),
  ...[
    "Print Screen",
    "Scroll Lock",
    "Pause",
    "Insert",
    "Home",
    "Page Up",
    "Delete",
    "End",
    "Page Down",
    "Right",
    "Left",
    "Down",
    "Up",
    "Num Lock",
    "Keypad /",
    "Keypad *",
    "Keypad -",
    "Keypad +",
    "Keypad Enter",
    ...Array.from("1234567890", (n) => `Keypad ${n}`),
    "Keypad .",
  ].map((name, i) => [0x46 + i, name] as const),
  [0x65, "Menu"],
  ...Array.from({ length: 12 }, (_, i) => [0x68 + i, `F${i + 13}`] as const),
  [0x7f, "Mute"],
  [0x80, "Volume up"],
  [0x81, "Volume down"],
]);

const CTRL = 0xe0;
const SHIFT = 0xe1;
/** Left and right, in the same order from 0xe0 on. */
const HELD = ["Ctrl", "Shift", "Alt", "Cmd/Win"];

/** Section 15 of the same tables. */
const MEDIA = new Map<number, string>([
  [0x30, "Power"],
  [0x32, "Sleep"],
  [0x6f, "Brightness up"],
  [0x70, "Brightness down"],
  [0xb3, "Fast forward"],
  [0xb4, "Rewind"],
  [0xb5, "Next track"],
  [0xb6, "Previous track"],
  [0xb7, "Stop"],
  [0xb8, "Eject"],
  [0xcd, "Play or pause"],
  [0xe2, "Mute"],
  [0xe9, "Volume up"],
  [0xea, "Volume down"],
  [0x183, "Open the media player"],
  [0x18a, "Open the mail"],
  [0x192, "Open the calculator"],
  [0x194, "Open the files"],
  [0x196, "Open the web browser"],
  [0x221, "Search"],
  [0x223, "Browser home"],
  [0x224, "Browser back"],
  [0x225, "Browser forward"],
  [0x226, "Browser stop"],
  [0x227, "Browser reload"],
]);

const BUTTONS = ["left", "right", "middle"];

const inHex = (n: number) => `0x${n.toString(16).toUpperCase()}`;

/** `kind` is the number of `Heard` in esp32-s3/usb_otg.rs. */
const GONE = 0;
const NAME = 1;
const READY = 2;
const FORM = 3;
const REPORT = 4;
const TROUBLE = 5;

export class UsbComputer {
  #heard = false;
  #connected = false;
  #name = "";
  #trouble = "";
  /** The interfaces whose reports nobody can read. */
  readonly #unread = new Set<number>();
  #sent: Sent[] = [];
  #dropped = 0;
  readonly #forms = new Map<number, Form>();
  /** What is pressed now, by interface and number of the report. */
  readonly #pressed = new Map<string, Set<string>>();
  /** A key that is held, such as Shift, and has done nothing with another key yet. */
  readonly #alone = new Set<string>();

  hears(kind: number, bytes: Uint8Array) {
    const [from = 0, ...rest] = bytes;
    if (kind === GONE) {
      this.#connected = false;
      this.#forms.clear();
      this.#unread.clear();
      this.#pressed.clear();
      this.#alone.clear();
      return;
    }
    this.#heard = true;
    if (kind === NAME) this.#name = new TextDecoder().decode(bytes);
    else if (kind === READY) {
      this.#connected = true;
      this.#trouble = "";
    } else if (kind === FORM) this.#form(from, Uint8Array.from(rest));
    else if (kind === REPORT) this.#report(from, Uint8Array.from(rest));
    else if (kind === TROUBLE) this.#trouble = new TextDecoder().decode(bytes);
  }

  #form(from: number, bytes: Uint8Array) {
    const form = readForm(bytes);
    if (form) {
      this.#forms.set(from, form);
      this.#unread.delete(from);
    } else {
      this.#forms.delete(from);
      this.#unread.add(from);
    }
  }

  /** Undefined until a device has said something. */
  now(): UsbNow | undefined {
    if (!this.#heard) return undefined;
    const trouble =
      this.#trouble ||
      (this.#unread.size > 0 &&
        `The device says that one report holds more than ${MOST_VALUES} values, so openform does not read what it sends. Correct the report descriptor in the sketch.`);
    return {
      connected: this.#connected,
      ...(this.#name && { name: this.#name }),
      sent: this.#sent.map((one) => ({ ...one })),
      dropped: this.#dropped,
      ...(trouble && { trouble }),
    };
  }

  #report(from: number, bytes: Uint8Array) {
    const form = this.#forms.get(from);
    if (!form) return;
    const { report, pressed, moved } = readReport(form, bytes);
    const place = `${from}/${report}`;
    const before = this.#pressed.get(place) ?? new Set<string>();
    this.#pressed.set(place, pressed);

    const isHeld = (usage: string) => /^7:(22[4-9]|23[01])$/.test(usage);
    for (const usage of before)
      if (!pressed.has(usage) && this.#alone.delete(usage)) this.#keys(this.#held(new Set([usage])).join(""));
    const fresh = [...pressed].filter((usage) => !before.has(usage));
    for (const usage of fresh) if (isHeld(usage)) this.#alone.add(usage);
    for (const usage of fresh) {
      if (isHeld(usage)) continue;
      this.#alone.clear();
      const [page = 0, id = 0] = usage.split(":").map(Number);
      this.#press(page, id);
    }
    for (const { page, id } of moved.filter((m) => m.page === DESKTOP)) {
      const what = page === DESKTOP && id === 0x38 ? "Mouse wheel" : "Mouse moved";
      const last = this.#sent.at(-1);
      if (!(last && "keys" in last && last.keys === what)) this.#keys(what);
    }
  }

  /** Two interfaces of one device can share a Shift, as a computer joins them all. */
  #held(only?: Set<string>) {
    const all = only ?? new Set([...this.#pressed.values()].flatMap((set) => [...set]));
    return HELD.filter((_, i) => all.has(`${KEYBOARD}:${CTRL + i}`) || all.has(`${KEYBOARD}:${CTRL + 4 + i}`));
  }

  #press(page: number, id: number) {
    const held = this.#held();
    const withHeld = (name: string) => this.#keys([...held, name].join(" + "));
    if (page === KEYBOARD) {
      const letter = LETTERS.get(id);
      // 1 to 3 say that too many keys are down, and are no keys.
      if (id <= 3) return;
      const isText = held.every((name) => name === HELD[SHIFT - CTRL]);
      if (letter && isText) this.#text(letter[held.length] ?? "");
      else withHeld(letter ? (letter[0] ?? "").trim().toUpperCase() || "Space" : (KEYS.get(id) ?? `key ${inHex(id)}`));
    } else if (page === CONSUMER) withHeld(MEDIA.get(id) ?? `media key ${inHex(id)}`);
    else if (page === BUTTON) withHeld(`Mouse ${BUTTONS[id - 1] ?? `button ${id}`}${id <= 3 ? " button" : ""}`);
    else withHeld(`control ${inHex(id)} of kind ${inHex(page)}`);
  }

  #text(letter: string) {
    const last = this.#sent.at(-1);
    if (last && "text" in last && last.text.length < MOST_LETTERS) last.text += letter;
    else this.#add({ text: letter });
  }

  #keys(keys: string) {
    this.#add({ keys });
  }

  #add(sent: Sent) {
    this.#sent.push(sent);
    if (this.#sent.length <= MOST_SENT) return;
    this.#sent.shift();
    this.#dropped++;
  }
}
