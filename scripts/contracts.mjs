// Writes the TypeScript again after a change to crates/contracts.
import { runAll } from "./run.mjs";

runAll(["cargo test -q -p openform-contracts --test shapes typescript"], { OPENFORM_WRITE_CONTRACTS: "1" });
