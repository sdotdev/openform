import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// The desktop crate has a test of this too, but CI leaves that crate out.
test("the frame, its script and the app all name one policy", () => {
  const frame = read("../src/frame.html");
  const [, policy] = /Policy" content="([^"]+)"/.exec(frame) ?? [];
  const [, script] = /<script>([\s\S]*?)<\/script>/.exec(frame) ?? [];
  const hash = createHash("sha256")
    .update(script as string)
    .digest("base64");
  expect(policy).toContain(`script-src 'sha256-${hash}'`);
  expect(read("../../../apps/desktop/src-tauri/src/main.rs")).toContain(`"sandbox allow-scripts; ${policy}"`);
});
