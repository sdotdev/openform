// The licence text of every package that openform ships, in one file that the app
// carries and shows. The app's build calls this, and fails when a package has no
// text.
//
//   node packaging/notices.mjs [licences.txt]
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..");

/** Build tools whose own code ends up in the app, such as Tailwind's base styles. */
const alsoShipped = new Set(["tailwindcss", "vite"]);

const arduino = (
  source,
) => `This is in the firmware of the example desk arm, which runs on the simulated Uno. Its source is
at ${source}. To build the firmware with your own
version of it, compile firmware/arm.ino of the example for arduino:avr:uno.`;

/** What a licence asks beyond its text. Open CASCADE's: where its source is. */
const sources = {
  "replicad-opencascadejs": `This is Open CASCADE Technology, built as a WebAssembly file of its own, which you may
replace with your own build. Its source is at https://github.com/Open-Cascade-SAS/OCCT, and
the files that build it at https://github.com/sgenoud/replicad (packages/replicad-opencascadejs).`,
  nanocct: `This holds Open CASCADE Technology 8.0.2, unchanged, as WebAssembly libraries of their own, in shapes.zip, which you
may replace with your own build. Its source is at https://github.com/Open-Cascade-SAS/OCCT, and the
files that build it at https://github.com/build123d/nanocct. The parts for pictures, documents and
files are left out, so FreeImage and FreeType are not in openform.`,
  "Arduino AVR core": arduino("https://github.com/arduino/ArduinoCore-avr/tree/1.8.6"),
  "Arduino Servo": arduino("https://github.com/arduino-libraries/Servo/tree/1.3.0"),
};

/** Text that a crate carries for code inside it, beyond its own licence. */
const inside = { "liblzma-sys": ["xz/COPYING", "xz/COPYING.0BSD"] };

const LICENCE_FILE = /^(un)?(licen[sc]e|copying|notice|copyright)/i;

function read(path) {
  try {
    if (statSync(path).isDirectory())
      return readdirSync(path)
        .sort()
        .flatMap((name) => read(join(path, name)));
    return [readFileSync(path, "utf8").replaceAll("\r\n", "\n").trim()];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

/** The licence files that a package carries in its own folder. */
export function filesIn(folder, extra = []) {
  const own = readdirSync(folder)
    .filter((name) => LICENCE_FILE.test(name))
    .sort();
  return [...own, ...extra].flatMap((name) => read(join(folder, name))).filter(Boolean);
}

const MIT = (holder) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

const BSD3 = (holder) => `Copyright (c) ${holder}

Redistribution and use in source and binary forms, with or without modification, are permitted
provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and
the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions
and the following disclaimer in the documentation and/or other materials provided with the
distribution.
3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse
or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR
IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER
IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF
THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

/**
 * For a package published without its licence file. Apache-2.0 and MPL-2.0 are
 * the same words for everyone, so they are taken from a package that has them.
 * MIT and BSD name the holder, so the package's authors are put in. A licence
 * joined with AND asks for every part, so it has no text unless each part has one.
 */
export function standardText({ name, licence, authors }, borrowed) {
  const holder = `the authors of ${name}${authors ? `: ${authors}` : ""}`;
  const one = (part) => {
    const offered = part.split(/[()\s]+/);
    for (const id of ["Apache-2.0", "MPL-2.0"]) if (offered.includes(id) && borrowed[id]) return borrowed[id];
    if (offered.includes("MIT")) return MIT(holder);
    if (offered.includes("BSD-3-Clause")) return BSD3(holder);
    return undefined;
  };
  const texts = String(licence ?? "")
    .replaceAll("/", " OR ")
    .split(/\bAND\b/)
    .map(one);
  return texts.every(Boolean) ? texts.join("\n\n") : undefined;
}

/** One entry per distinct text, naming every package that it is for. Throws when one has none. */
export function notices(packages) {
  const borrowed = {};
  const mark = {
    "Apache-2.0": "TERMS AND CONDITIONS FOR USE, REPRODUCTION",
    "MPL-2.0": "Mozilla Public License Version 2.0",
  };
  for (const { texts } of packages)
    for (const [id, words] of Object.entries(mark)) {
      // The shortest is the one with the least of its own package's words in it.
      const found = texts.filter((text) => text.includes(words)).sort((a, b) => a.length - b.length)[0];
      if (found && !(borrowed[id]?.length <= found.length)) borrowed[id] = found;
    }
  const none = [];
  const byText = new Map();
  for (const each of packages) {
    const standard = each.texts.length ? undefined : standardText(each, borrowed);
    const text = standard
      ? `The package carries no licence file. This is the standard text of its licence.\n\n${standard}`
      : each.texts.join("\n\n");
    if (!text) none.push(`${each.name} ${each.version} (${each.licence ?? "no licence"})`);
    const note = sources[each.name];
    const whole = note ? `${note}\n\n${text}` : text;
    byText.set(whole, [...(byText.get(whole) ?? []), `${each.name} ${each.version} (${each.licence})`]);
  }
  if (none.length) throw new Error(`No licence text for: ${none.join(", ")}`);
  const head = "openform is built with the work of others. Each part is listed here with its licence.";
  const entries = [...byText].map(([text, names]) => `${names.sort().join("\n")}\n\n${text}`).sort();
  return `${[head, ...entries].join(`\n\n${"-".repeat(72)}\n\n`)}\n`;
}

function run(program, args) {
  // pnpm is a script on Windows, which needs a shell to start.
  const options = { cwd: root, encoding: "utf8", maxBuffer: 2 ** 28, shell: process.platform === "win32" };
  return JSON.parse(execFileSync(program, args, options));
}

/** The crates that are linked into the desktop app, for every system. */
function crates() {
  const all = run("cargo", ["metadata", "--format-version", "1", "--all-features", "--locked"]);
  const packages = new Map(all.packages.map((p) => [p.id, p]));
  const nodes = new Map(all.resolve.nodes.map((n) => [n.id, n]));
  const found = new Set([all.packages.find((p) => p.name === "openform-desktop").id]);
  // A set also visits what is added while it is walked. Kind null is a normal
  // dependency: not one that only builds or tests.
  for (const id of found)
    for (const dep of nodes.get(id).deps) if (dep.dep_kinds.some((k) => k.kind === null)) found.add(dep.pkg);
  return [...found]
    .filter((id) => !all.workspace_members.includes(id))
    .map((id) => packages.get(id))
    .map((p) => ({
      name: p.name,
      version: p.version,
      licence: p.license,
      authors: p.authors.join(", "),
      texts: filesIn(dirname(p.manifest_path), inside[p.name]),
    }));
}

/** The JavaScript packages that the desktop's screens are built from. */
function scripts() {
  const list = (...args) =>
    Object.values(run("pnpm", ["--filter", "@openform/desktop...", "licenses", "list", "--json", ...args])).flat();
  const tools = list("--dev").filter((p) => alsoShipped.has(p.name));
  return [...list("--prod"), ...tools].flatMap((p) =>
    p.paths.map((folder) => {
      const own = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
      const author = typeof own.author === "string" ? own.author : own.author?.name;
      return { name: p.name, version: own.version, licence: p.license, authors: author, texts: filesIn(folder) };
    }),
  );
}

/** Python, build123d and what is with them, for the scripts of parts. `packages/script/tools/pack.mjs` lists the wheels. */
function python() {
  const folder = join(root, "packages/script");
  const texts = readdirSync(join(folder, "licences"))
    .sort()
    .flatMap((name) => read(join(folder, "licences", name)));
  const inPyodide = { name: "Python, and what is built into Pyodide with it", version: "3.14", licence: "PSF-2.0" };
  return [{ ...inPyodide, texts }, ...JSON.parse(readFileSync(join(folder, "pack/licences.json"), "utf8"))];
}

/** What is built into the firmware of the example that comes with openform. */
export function example(packages) {
  // The same licence word for word, which the Arduino packages only name.
  const lgpl = packages.find((p) => p.name === "replicad-opencascadejs")?.texts ?? [];
  const licence = "LGPL-2.1-or-later";
  return [
    { name: "Arduino AVR core", version: "1.8.6", licence, texts: lgpl },
    { name: "Arduino Servo", version: "1.3.0", licence, texts: lgpl },
    {
      name: "avr-libc",
      version: "of avr-gcc 7.3.0",
      licence: "BSD",
      texts: read(join(root, "packaging/texts/avr-libc.txt")),
    },
  ];
}

/** The simulated ESP32s, which is neither a crate of the app nor a package of its screens. */
function chip() {
  const folder = join(root, "packages/twin/esp32-s3");
  const texts = (...names) => names.flatMap((name) => read(join(folder, name)));
  const [, commit] = /COMMIT = "([0-9a-f]{40})"/.exec(readFileSync(join(folder, "build.mjs"), "utf8"));
  return [
    {
      name: "esp32sim",
      version: commit,
      licence: "MIT AND Apache-2.0",
      texts: texts("dist/emulator.txt", "dist/apache.txt"),
    },
    {
      name: "ESP32-S3 and ESP32-C3 mask ROMs",
      version: "20260528",
      licence: "Apache-2.0",
      texts: texts("rom-notice.txt", "dist/apache.txt", "rom-newlib.txt"),
    },
    {
      name: "RP2040 boot ROM",
      version: "B1",
      licence: "BSD-3-Clause AND GPL-2.0-only",
      texts: [...texts("pico-rom-notice.txt"), ...read(join(root, "packaging/texts/gpl-2.0.txt"))],
    },
  ];
}

/** The drawings of parts in the picture of the wiring, copied from a package that is not installed. */
function drawings() {
  const texts = read(join(root, "apps/desktop/src/wiring/pictures/LICENSE.txt"));
  return [{ name: "Wokwi Elements (drawings of parts)", version: "1.9.2", licence: "MIT", texts }];
}

/** The parts for agents' work, copied into openform's own source. */
function affectui() {
  const texts = read(join(root, "apps/desktop/src/components/affectui/LICENSE.txt"));
  return [{ name: "affectUI (parts that show agents at work)", version: "1", licence: "MIT", texts }];
}

export function collect() {
  const packages = scripts();
  return notices([
    ...crates(),
    ...packages,
    ...example(packages),
    ...drawings(),
    ...affectui(),
    ...python(),
    ...chip(),
  ]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const text = collect();
  if (process.argv[2]) writeFileSync(process.argv[2], text);
  console.log(`${text.length} characters of licence texts.`);
}
