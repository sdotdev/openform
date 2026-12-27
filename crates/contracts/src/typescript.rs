//! Writes the TypeScript for every shape that crosses to the screen.

use std::any::TypeId;
use std::collections::{BTreeMap, HashSet};

use ts_rs::{Config, TS, TypeVisitor};

use crate::command::{Command, Reply, Request};
use crate::event::EVENT_SCHEMA_VERSION;
use crate::kinds::Body;
use crate::material::{MassReport, Property, Reading};
use crate::project::PROJECT_SCHEMA_VERSION;
use crate::stream::{BATCH_EVERY_MS, Batch};

const HEADER: &str = "// Written from crates/contracts by `pnpm contracts`. Do not edit by hand.\n";

/// The whole of `ts/generated.ts`.
pub fn generate() -> String {
    let config = Config::default();
    let mut found = Declarations {
        config: &config,
        seen: HashSet::new(),
        by_name: BTreeMap::new(),
    };
    // Everything else is reached from these. `Command` and `Reading` are named
    // on their own because flattening and maps hide them from the visitor.
    // The TypeScript check fails when a used type is missing here.
    found.visit::<Batch>();
    found.visit::<Request>();
    found.visit::<Command>();
    found.visit::<Reply>();
    found.visit::<Body>();
    found.visit::<Property>();
    found.visit::<Reading>();
    found.visit::<MassReport>();

    let needs: Vec<String> = Body::KINDS
        .iter()
        .map(|(kind, fields)| format!("  {}: {},", quoted(kind), quoted(fields)))
        .collect();
    let mut out = String::from(HEADER);
    out += &format!("\nexport const EVENT_SCHEMA_VERSION = {EVENT_SCHEMA_VERSION};\n");
    out += &format!("export const PROJECT_SCHEMA_VERSION = {PROJECT_SCHEMA_VERSION};\n");
    out += &format!("export const BATCH_EVERY_MS = {BATCH_EVERY_MS};\n");
    out += &format!(
        "\n/** The ids that each kind of event must carry. */\nexport const KIND_NEEDS = {{\n{}\n}} as const;\n",
        needs.join("\n")
    );
    for declaration in found.by_name.values() {
        out += "\n";
        out += declaration;
        out += "\n";
    }
    out
}

fn quoted(value: impl serde::Serialize) -> String {
    serde_json::to_string(&value).unwrap_or_default()
}

struct Declarations<'a> {
    config: &'a Config,
    seen: HashSet<TypeId>,
    by_name: BTreeMap<String, String>,
}

impl TypeVisitor for Declarations<'_> {
    fn visit<T: TS + 'static + ?Sized>(&mut self) {
        if !self.seen.insert(TypeId::of::<T>()) {
            return;
        }
        // Built-in types have no file of their own, and so no declaration.
        if T::output_path().is_some() {
            let docs = T::docs().unwrap_or_default();
            let text = format!("{docs}export {}", T::decl(self.config));
            self.by_name.insert(T::ident(self.config), text);
        }
        T::visit_dependencies(self);
        T::visit_generics(self);
    }
}
