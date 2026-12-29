// Every test that needs no window. `cargo test` also fails when the generated
// TypeScript differs from the Rust types. `pnpm test rust` and `pnpm test screen`
// run one half, which is how Check runs them side by side.
import { runAll } from "./run.mjs";

// The desktop crate has no tests of its own. `pnpm smoke` opens the real window.
const workspace = "--workspace --exclude openform-desktop";
// Check splits the Rust tests with RUST_GROUP, and narrows the others with SCREEN_TESTS.
const groups = {
  core: "-p openform-core",
  crew: "-p openform-crew",
  rest: `${workspace} --exclude openform-core --exclude openform-crew`,
};
const select = process.env.RUST_GROUP ? groups[process.env.RUST_GROUP] : workspace;
if (!select) throw new Error(`no group of Rust tests called ${process.env.RUST_GROUP}`);
const only = process.env.SCREEN_TESTS || "-r";
const halves = {
  rust: [`cargo test ${select} --all-features --locked`],
  // Tests of other packages read the twin's firmware, so it is built whichever are run.
  screen: ["node packages/twin/esp32-s3/build.mjs", `pnpm ${only} run test`],
};
const asked = process.argv.slice(2);
const unknown = asked.filter((half) => !Object.hasOwn(halves, half));
if (unknown.length > 0) throw new Error(`no tests called ${unknown.join(", ")}: rust or screen`);
runAll((asked.length > 0 ? asked : Object.keys(halves)).flatMap((half) => halves[half]));
