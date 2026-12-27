// Every test that needs no window. `cargo test` also fails when the generated
// TypeScript differs from the Rust types.
import { runAll } from "./run.mjs";

// The desktop crate has no tests of its own. `pnpm smoke` opens the real window.
runAll(["cargo test --workspace --exclude openform-desktop --all-features --locked", "pnpm -r run test"]);
