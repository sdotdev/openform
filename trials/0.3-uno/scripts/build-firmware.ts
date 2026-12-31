// Downloads the pinned Arduino AVR toolchain, core and Servo library, checks
// their SHA-256, and compiles each sketch to build/<name>.hex.
// The downloads are GPL/LGPL programs and libraries. They stay in .cache, which is not committed.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache');
const BUILD = join(ROOT, 'build');

const TOOLS = 'https://downloads.arduino.cc/tools/avr-gcc-7.3.0-atmel3.6.1-arduino7-';
const TOOLCHAINS: Record<string, [url: string, sha256: string]> = {
  'linux-x64': [`${TOOLS}x86_64-pc-linux-gnu.tar.bz2`, 'bd8c37f6952a2130ac9ee32c53f6a660feb79bee8353c8e289eb60fdcefed91e'],
  'linux-arm64': [`${TOOLS}aarch64-pc-linux-gnu.tar.bz2`, '03d322b9df6da17289e9e7c6233c34a8535d9c645c19efc772ba19e56914f339'],
  // Arduino ships no arm64 macOS build of this toolchain. Apple silicon needs Rosetta.
  'darwin-x64': [`${TOOLS}x86_64-apple-darwin14.tar.bz2`, 'f6ed2346953fcf88df223469088633eb86de997fa27ece117fd1ef170d69c1f8'],
  'darwin-arm64': [`${TOOLS}x86_64-apple-darwin14.tar.bz2`, 'f6ed2346953fcf88df223469088633eb86de997fa27ece117fd1ef170d69c1f8'],
  'win32-x64': [`${TOOLS}i686-w64-mingw32.zip`, 'a54f64755fff4cb792a1495e5defdd789902a2a3503982e81b898299cf39800e'],
};
const CORE: [string, string] = [
  'https://downloads.arduino.cc/cores/staging/avr-1.8.6.tar.bz2',
  'ff1d17274b5a952f172074bd36c3924336baefded0232e10982f8999c2f7c3b6',
];
const SERVO: [string, string] = [
  'https://downloads.arduino.cc/libraries/github.com/arduino-libraries/Servo-1.3.0.zip',
  'd25b0d77f10a810d24876c570410f32cc3129f9cc3d0370c861a278b969b4b38',
];

// Sketch variants: same source, different build-time setting.
const VARIANTS = [
  { name: 'desk-arm', sketch: 'desk-arm', defines: [] as string[] },
  { name: 'desk-arm-limited', sketch: 'desk-arm', defines: ['-DSWEEP_TOP=30'] },
  { name: 'no-servo', sketch: 'no-servo', defines: [] },
  { name: 'wrong-pin', sketch: 'wrong-pin', defines: [] },
  { name: 'serial-lies', sketch: 'serial-lies', defines: [] },
];

async function fetchAndUnpack(name: string, [url, sha256]: [string, string]): Promise<string> {
  const target = join(CACHE, `${name}-${sha256.slice(0, 12)}`);
  if (!existsSync(target)) {
    console.log(`downloading ${url}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== sha256) throw new Error(`${url}: SHA-256 is ${actual}, expected ${sha256}`);

    const staging = `${target}.partial`;
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    if (url.endsWith('.zip')) {
      for (const [path, data] of Object.entries(unzipSync(bytes))) {
        const file = join(staging, path);
        if (!file.startsWith(staging + sep)) throw new Error(`unsafe path in archive: ${path}`);
        if (path.endsWith('/')) continue;
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, data);
      }
    } else {
      const archive = `${staging}.tar.bz2`;
      writeFileSync(archive, bytes);
      // Relative names: GNU tar on Windows reads "C:" as a remote host.
      run('tar', ['-xjf', `../${name}-${sha256.slice(0, 12)}.partial.tar.bz2`], staging);
      rmSync(archive);
    }
    renameSync(staging, target);
  }
  // Every archive holds exactly one top folder.
  return join(target, readdirSync(target)[0]!);
}

function run(command: string, args: string[], cwd = ROOT): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

const platform = `${process.platform}-${process.arch}`;
const toolchain = TOOLCHAINS[platform];
if (!toolchain) throw new Error(`no pinned AVR toolchain for ${platform}`);
mkdirSync(CACHE, { recursive: true });
mkdirSync(BUILD, { recursive: true });

const avr = await fetchAndUnpack('avr-gcc', toolchain);
const core = await fetchAndUnpack('core', CORE);
const servo = await fetchAndUnpack('servo', SERVO);
const tool = (name: string) => join(avr, 'bin', process.platform === 'win32' ? `${name}.exe` : name);

// Flags follow the Arduino core's platform.txt for the Uno.
const COMMON = [
  '-c', '-g', '-Os', '-w', '-ffunction-sections', '-fdata-sections', '-MMD', '-flto', '-mmcu=atmega328p',
  '-DF_CPU=16000000L', '-DARDUINO=10819', '-DARDUINO_AVR_UNO', '-DARDUINO_ARCH_AVR',
  `-I${join(core, 'cores/arduino')}`, `-I${join(core, 'variants/standard')}`, `-I${join(servo, 'src')}`,
];
const C = [...COMMON, '-std=gnu11', '-fno-fat-lto-objects'];
const CXX = [...COMMON, '-std=gnu++11', '-fpermissive', '-fno-exceptions', '-fno-threadsafe-statics', '-Wno-error=narrowing'];

function compile(source: string, object: string, extra: string[] = []) {
  if (source.endsWith('.S')) run(tool('avr-gcc'), ['-x', 'assembler-with-cpp', ...COMMON, source, '-o', object]);
  else if (source.endsWith('.c')) run(tool('avr-gcc'), [...C, ...extra, source, '-o', object]);
  else run(tool('avr-g++'), [...CXX, ...extra, source, '-o', object]);
}

const objects = join(BUILD, 'obj');
rmSync(objects, { recursive: true, force: true });
mkdirSync(objects, { recursive: true });
const coreFolder = join(core, 'cores/arduino');
const coreObjects = readdirSync(coreFolder).filter((f) => /\.(c|cpp|S)$/.test(f)).map((file) => {
  const object = join(objects, `core_${file}.o`);
  compile(join(coreFolder, file), object);
  return object;
});
const archive = join(objects, 'core.a');
run(tool('avr-gcc-ar'), ['rcs', archive, ...coreObjects]);
const servoObject = join(objects, 'Servo.o');
compile(join(servo, 'src/avr/Servo.cpp'), servoObject);

// A path to a sketch of its own builds only that one, beside it.
const asked = process.argv[2];
const builds = asked
  ? [{ name: basename(asked, '.ino'), sketch: basename(asked, '.ino'), defines: [] as string[], file: asked, to: dirname(asked) }]
  : VARIANTS.map((v) => ({ ...v, file: join(ROOT, 'firmware', v.sketch, `${v.sketch}.ino`), to: BUILD }));
for (const { name, sketch, defines, file, to } of builds) {
  const source = join(objects, `${name}.cpp`);
  const ino = readFileSync(file, 'utf8');
  writeFileSync(source, `#include <Arduino.h>\n#line 1 "${sketch}.ino"\n${ino}`);
  const object = join(objects, `${name}.o`);
  compile(source, object, defines);
  const elf = join(BUILD, `${name}.elf`);
  const hex = join(to, `${name}.hex`);
  run(tool('avr-gcc'), ['-w', '-Os', '-g', '-flto', '-fuse-linker-plugin', '-Wl,--gc-sections', '-mmcu=atmega328p',
    '-o', elf, object, servoObject, archive, '-lm']);
  run(tool('avr-objcopy'), ['-O', 'ihex', '-R', '.eeprom', elf, hex]);
  const bytes = readFileSync(hex);
  console.log(`${name}.hex  sha256 ${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`);
  console.log(run(tool('avr-size'), ['-A', elf]).split('\n').filter((l) => /^\.(text|data|bss)/.test(l)).join('\n'));
}
