fn main() {
    // The emulator puts the code that it makes while it runs into the module's own table.
    println!("cargo:rustc-link-arg=--export-table");
    println!("cargo:rustc-link-arg=--growable-table");
}
