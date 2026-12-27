// Everything that can be checked without running the code: format, lint, types.
import { runAll } from "./run.mjs";

runAll([
  // The desktop crate takes the built page in, so the page comes first.
  "pnpm -r run build",
  "cargo fmt --all --check",
  "cargo clippy --workspace --all-targets --all-features --locked -- -D warnings",
  "node scripts/core-stays-free.mjs",
  "pnpm exec biome ci .",
  "pnpm -r run typecheck",
]);
