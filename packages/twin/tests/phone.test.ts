import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { Esp32S3, loadEsp32S3 } from "../src/esp32-s3.ts";
import { readAnswer, within } from "../src/phone.ts";

const file = (name: string) => readFileSync(new URL(name, import.meta.url));
const flash = new Uint8Array(gunzipSync(file("firmware/phone.bin.gz")));

beforeAll(() =>
  loadEsp32S3(async () => ({
    chip: file("../esp32-s3/dist/esp32-s3.wasm"),
    rom: new Uint8Array(file("../esp32-s3/dist/rom.elf")),
  })),
);

describe("a phone on the sketch's own Wi-Fi", () => {
  it("joins with the password, and the board's web server switches its lamp", () => {
    const chip = new Esp32S3(flash);
    const run = () => chip.runTo(chip.seconds + 0.5);
    run();
    expect(chip.phone.now()).toEqual({ network: "Lamp", state: "password" });

    chip.phone.join("lamp1234");
    run();
    expect(chip.phone.now()).toMatchObject({ state: "joined", page: { path: "/", status: 200 } });
    expect(chip.phone.now()?.page?.text).toContain("The lamp is off.");

    // The board answers with a redirect to its first page.
    chip.phone.open("GET", "/toggle");
    run();
    expect(chip.phone.now()?.page?.text).toContain("The lamp is on.");
    expect(chip.drive("io4")).toBe("high");

    chip.phone.open("POST", "/name", "who=Sam");
    run();
    expect(chip.phone.now()?.page?.text).toContain("Hello, Sam");

    expect(() => chip.phone.open("GET", "/a b")).toThrow("cannot open");
  });

  it("is told when the password is wrong", () => {
    const chip = new Esp32S3(flash);
    chip.phone.join("nope-nope");
    chip.runTo(6);
    expect(chip.phone.now()?.state).toBe("wrong_password");
    expect(chip.phone.now()?.page).toBeUndefined();
  });
});

describe("what a web server answers", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it("is read once it is whole, also in pieces", () => {
    const head = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n";
    expect(readAnswer(bytes(`${head}Content-Length: 4\r\n\r\nab`), false)).toBeUndefined();
    expect(readAnswer(bytes(`${head}Content-Length: 4\r\n\r\nabcd`), false)?.text).toBe("abcd");
    const chunked = `${head}Transfer-Encoding: chunked\r\n\r\n2\r\nab\r\n1\r\nc\r\n0\r\n\r\n`;
    expect(readAnswer(bytes(chunked), false)?.text).toBe("abc");
    expect(readAnswer(bytes(""), true)?.status).toBe(0);
  });

  it("only leads to the board's own pages", () => {
    expect(within("on?x=1", "/led/")).toBe("/led/on?x=1");
    expect(within("http://192.168.4.1/", "/a")).toBe("/");
    expect(within("https://example.com/", "/")).toBeUndefined();
    expect(within("javascript:alert(1)", "/")).toBeUndefined();
  });
});
