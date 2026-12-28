// Every test that needs no window. `cargo test` also fails when the generated
// TypeScript differs from the Rust types. `pnpm test rust` and `pnpm test screen`
// run one half, which is how Check runs them side by side.
import { runAll } from "./run.mjs";

// The desktop crate has no tests of its own. `pnpm smoke` opens the real window.
const halves = {
  rust: "cargo test --workspace --exclude openform-desktop --all-features --locked",
  screen: "pnpm -r run test",
};
const asked = process.argv.slice(2);
const unknown = asked.filter((half) => !Object.hasOwn(halves, half));
if (unknown.length > 0) throw new Error(`no tests called ${unknown.join(", ")}: rust or screen`);
runAll(asked.length > 0 ? asked.map((half) => halves[half]) : Object.values(halves));
