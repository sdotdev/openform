// The phone on the board's own Wi-Fi: what it asks the board's web server, and what comes back. The
// network itself is the simulated chip's (esp32-s3/src/lib.rs), so the sketch's own stack answers.

export interface PhoneNow {
  /** The name of the board's network. */
  network: string;
  state: "password" | "joining" | "joined" | "wrong_password";
  /** What the phone's browser shows, once it has joined. */
  page?: {
    path: string;
    /** Missing while the board has not answered yet. */
    status?: number;
    type?: string;
    text?: string;
  };
}

/** What the phone needs of the chip's radio. */
export interface Radio {
  now(): Omit<PhoneNow, "page"> | undefined;
  join(password: string): void;
  ask(request: Uint8Array): void;
  answered(): number;
  answer(): { bytes: Uint8Array; closed: boolean };
}

/** The most that a password of a WPA2 network may have, and more than any page here sends. */
const LONGEST = { password: 63, path: 2000, body: 4000 };
/** A board that sends the phone on and on. */
const MOST_HOPS = 5;

export class Phone {
  readonly #radio: Radio;
  #page: PhoneNow["page"];
  #seen = 0;
  #hops = 0;
  #joined = false;

  constructor(radio: Radio) {
    this.#radio = radio;
  }

  now(): PhoneNow | undefined {
    const now = this.#radio.now();
    return now && { ...now, ...(this.#page && { page: { ...this.#page } }) };
  }

  join(password: string) {
    if (password.length > LONGEST.password) throw new Error("A Wi-Fi password has 63 characters at most.");
    this.#page = undefined;
    this.#joined = false;
    this.#radio.join(password);
  }

  open(method: "GET" | "POST", path: string, body = "") {
    if (method !== "GET" && method !== "POST") throw new Error("The phone only asks with GET and POST.");
    // No spaces and no line ends, which would change what is asked.
    if (!/^\/[!-~]*$/.test(path) || path.length > LONGEST.path) throw new Error("The phone cannot open this address.");
    if (body.length > LONGEST.body) throw new Error("This form holds too much to send.");
    if (this.#radio.now()?.state !== "joined") throw new Error("The phone has not joined the board's network.");
    this.#hops = 0;
    this.#ask(method, path, body);
  }

  /** The board started again. */
  forget() {
    this.#page = undefined;
    this.#joined = false;
  }

  /** Looks what has come in. A phone that has just joined opens the board's first page by itself. */
  tick() {
    const joined = this.#radio.now()?.state === "joined";
    if (joined && !this.#joined) this.open("GET", "/");
    this.#joined = joined;
    const page = this.#page;
    if (!page || page.status !== undefined) return;
    const length = this.#radio.answered();
    const { bytes, closed } =
      length === this.#seen ? { bytes: undefined, closed: this.#radio.answer().closed } : this.#radio.answer();
    this.#seen = length;
    if (!bytes && !closed) return;
    const answer = readAnswer(bytes ?? this.#radio.answer().bytes, closed);
    if (!answer) return;
    const { status, type, text, location } = answer;
    if (location !== undefined && status >= 300 && status < 400 && this.#hops < MOST_HOPS) {
      const to = within(location, page.path);
      if (to !== undefined) {
        this.#hops += 1;
        this.#ask("GET", to, "");
        return;
      }
    }
    this.#page = { path: page.path, status, type, text };
  }

  #ask(method: string, path: string, body: string) {
    const head = [`${method} ${path} HTTP/1.1`, "Host: 192.168.4.1", "Connection: close"];
    const bytes = new TextEncoder().encode(body);
    if (method === "POST")
      head.push("Content-Type: application/x-www-form-urlencoded", `Content-Length: ${bytes.length}`);
    this.#radio.ask(new TextEncoder().encode(`${head.join("\r\n")}\r\n\r\n${body}`));
    this.#page = { path };
    this.#seen = 0;
  }
}

/** A link or a redirect on the board's own pages, as a path. Undefined when it leads elsewhere. */
export function within(link: string, from: string): string | undefined {
  try {
    const to = new URL(link, `http://192.168.4.1${from}`);
    return to.protocol === "http:" && to.host === "192.168.4.1" ? to.pathname + to.search : undefined;
  } catch {
    return undefined;
  }
}

/** An HTTP answer, once it is whole. A status of 0 means that the board hung up and said nothing. */
export function readAnswer(bytes: Uint8Array, closed: boolean) {
  // One letter for each byte, so that places in the text are places in the bytes.
  const raw = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  const end = raw.indexOf("\r\n\r\n");
  if (end < 0) return closed ? { status: 0, type: "", text: "", location: undefined } : undefined;
  const head = raw.slice(0, end);
  const field = (name: string) => new RegExp(`\r\n${name}:[ \t]*([^\r\n]*)`, "i").exec(head)?.[1]?.trim();
  let body = bytes.subarray(end + 4);
  const length = field("content-length");
  if (/chunked/i.test(field("transfer-encoding") ?? "")) {
    const parts: number[] = [];
    let whole = false;
    for (let at = end + 4; ; ) {
      const line = raw.indexOf("\r\n", at);
      const size = Number.parseInt(raw.slice(at, line), 16);
      if (line < 0 || Number.isNaN(size)) break;
      if (size === 0) {
        whole = true;
        break;
      }
      parts.push(...bytes.subarray(line + 2, line + 2 + size));
      at = line + 2 + size + 2;
    }
    if (!whole && !closed) return;
    body = new Uint8Array(parts);
  } else if (length !== undefined) {
    if (body.length < Number(length) && !closed) return;
    body = body.subarray(0, Number(length));
  } else if (!closed) return;
  return {
    status: Number(head.split(" ")[1]) || 0,
    type: field("content-type") ?? "",
    text: new TextDecoder().decode(body),
    location: field("location"),
  };
}
