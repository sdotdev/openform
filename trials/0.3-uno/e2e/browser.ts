// Opens the built page in Chromium and checks what a person would see.
// Usage: node e2e/browser.ts [folder for screenshots]
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

const screenshots = process.argv[2];
const server = await preview({ preview: { port: 4303, strictPort: true } });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: screenshots ? 2 : 1 });
const problems: string[] = [];
page.on('pageerror', (error) => problems.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });

const text = (id: string) => page.locator(`#${id}`).innerText();
const waitFor = (id: string, pattern: RegExp) =>
  page.waitForFunction(([i, p]) => new RegExp(p!).test(document.getElementById(i!)!.textContent!), [id, pattern.source], { timeout: 60_000 });
const send = async (command: string) => {
  await page.fill('#command', command);
  await page.press('#command', 'Enter');
};
const setLid = (value: string) => page.fill('#lid', value);
const picture = async () => (await page.locator('canvas').screenshot()).toString('base64');
/** Counts clearly different pixels. The servo trembles by about 0.1 degrees, so a few always differ. */
const changedPixels = (a: string, b: string) => page.evaluate(async (images) => {
  const [first, second] = await Promise.all(images.map(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  }));
  let changed = 0;
  for (let i = 0; i < first!.length; i += 4) if (Math.abs(first![i]! - second![i]!) > 40) changed++;
  return changed;
}, [a, b]);

/** Linux only: memory of each Chromium process, with shared pages split between them. */
async function processMemory() {
  if (!existsSync('/proc/self/smaps_rollup')) return '';
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  const sizes = processInfo.map(({ type, id }) => {
    const kb = /^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${id}/smaps_rollup`, 'utf8'))![1]!;
    return { type, mb: Math.round(+kb / 1024) };
  });
  const total = sizes.reduce((sum, { mb }) => sum + mb, 0);
  return `Browser memory: ${total} MB (${sizes.map((s) => `${s.type} ${s.mb}`).join(', ')}). `;
}

try {
  await page.goto('http://localhost:4303');
  await waitFor('serial', /desk arm ready/);

  await send('a20');
  await waitFor('angle', /^(19\.[89]|20\.0)°$/);
  assert.equal(await text('clash'), 'No clash');
  const low = await picture();
  await page.waitForTimeout(300);
  const still = await changedPixels(low, await picture());

  await send('a45');
  await waitFor('clash', /into the lid/);
  await waitFor('angle', /^45\.0°$/);
  assert.match(await text('pulse'), /^100[5-9]\.\d µs$/);
  const moved = await changedPixels(low, await picture());
  assert.ok(moved > 2000 && moved > still * 10, `the drawn arm should have moved: ${moved} pixels against ${still} while holding`);
  if (screenshots) await page.screenshot({ path: `${screenshots}/clash.png` });

  await setLid('100');
  await waitFor('clash', /No clash/);
  if (screenshots) await page.screenshot({ path: `${screenshots}/lid-open.png` });

  await send('s');
  await page.waitForTimeout(3000);
  const speed = await text('speed');
  const memory = await processMemory();

  await setLid('0');
  await page.selectOption('#firmware', 'desk-arm-limited');
  // Anchored, so the previous firmware's output cannot match.
  await waitFor('serial', /^desk arm ready\s+top\s+bottom/);
  assert.equal(await text('log'), '');

  await page.selectOption('#firmware', 'wrong-pin');
  await waitFor('serial', /driving pin 10/);
  await waitFor('time', /^[1-9]/);
  assert.equal(await text('angle'), '0.0°');
  assert.equal(await text('pulse'), 'no signal');

  assert.deepEqual(problems, []);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')!;
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL);
  });
  console.log(`page test passed. Speed: ${speed}. ${memory}JS heap: ${(usedSize / 1048576).toFixed(1)} MB. Drawn by: ${gpu}`);
} finally {
  await browser.close();
  await server.close();
}
