//! Writes the TypeScript for every shape that crosses to the screen.

use std::any::TypeId;
use std::collections::{BTreeMap, HashSet};

use ts_rs::{Config, TS, TypeVisitor};

use crate::artifact::Solids;
use crate::command::{Command, Reply, Request, TIME_LIMITS_MS};
use crate::event::{EVENT_SCHEMA_VERSION, Event};
use crate::kinds::Body;
use crate::material::{MassReport, Property, Reading};
use crate::project::PROJECT_SCHEMA_VERSION;
use crate::run::{Attempt, Lease, Reservation};
use crate::stream::{BATCH_EVERY_MS, Batch};

const HEADER: &str = "// Written from crates/contracts by `pnpm contracts`. Do not edit by hand.\n";

/// `Event` leaves unknown kinds out so that TypeScript can tell the payload from
/// the kind. This puts them back, and makes the reader deal with them.
const UNKNOWN: &str = "
/** A kind from a newer openform. Show it as unknown. It still counts in the stream. */
export type UnknownEvent = Omit<Event, 'kind' | 'payload'> & { kind: string; payload: unknown; unreadable: true };

/** What a batch holds. Ask `isKnown` before using the payload. */
export type ReceivedEvent = Event | UnknownEvent;
";

/// The whole of `ts/generated.ts`.
pub fn generate() -> String {
    let config = Config::default();
    let mut found = Declarations {
        config: &config,
        seen: HashSet::new(),
        by_name: BTreeMap::new(),
    };
    // Everything else is reached from these. `Event`, `Command` and `Reading` are named
    // on their own because flattening, maps and written types hide them from the visitor.
    // The TypeScript check fails when a used type is missing here.
    found.visit::<Batch>();
    found.visit::<Event>();
    found.visit::<Request>();
    found.visit::<Command>();
    found.visit::<Reply>();
    found.visit::<Body>();
    found.visit::<Property>();
    found.visit::<Reading>();
    found.visit::<MassReport>();
    // What a shape file holds.
    found.visit::<Solids>();
    // Saved with the events, and shown on the board.
    found.visit::<Attempt>();
    found.visit::<Lease>();
    found.visit::<Reservation>();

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
    // `satisfies` makes the type check fail when a command has no limit.
    let limits: Vec<String> = TIME_LIMITS_MS
        .iter()
        .map(|(command, ms)| format!("  {command}: {ms},"))
        .collect();
    out += &format!(
        "\n/** How long to wait for the reply to each command. */\nexport const TIME_LIMITS_MS = {{\n{}\n}} as const satisfies Record<Command['command'], number>;\n",
        limits.join("\n")
    );
    out += UNKNOWN;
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
