# Damaged projects

Project folders that are broken on purpose, each with what openform should do:
refuse it and change nothing, open it to read only, or open it and say what it did.

```sh
cargo test -p openform-damaged-projects              # opens each one with the core
cargo run -p openform-damaged-projects -- new-folder # writes them out, to try in the app
```

They are made from the frozen project in `tests/fixtures/projects` when needed,
not committed, because git would tidy some of the damage away. To add one, add a
line to `cases!` in `src/lib.rs`.
