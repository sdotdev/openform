// Every test that needs no window. `cargo test` also fails when the generated
// TypeScript differs from the Rust types.
import { runAll } from "./run.mjs";

runAll(["cargo test --workspace --all-features --locked", "pnpm -r run test"]);
