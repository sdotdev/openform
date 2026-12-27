//! Starting an outside agent, whose own actions openform cannot stop.

use openform_contracts::event::Context;
use openform_processes::{Launcher, Program, Running};

use crate::gate::{Gate, NotAllowed};
use crate::wanted::Wanted;

/// What keeps an agent's own commands in check on this computer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sandbox {
    /// The agent's maker built one in, and it works on this system.
    Maker,
    /// The system has one, and openform starts the agent in it.
    System,
    None,
}

/// How an agent will start. Package 1.8 finds out both answers for each agent
/// and version, and gives the less good one where it cannot tell.
#[derive(Debug, Clone)]
pub struct Agent {
    pub name: String,
    pub program: Program,
    pub sandbox: Sandbox,
    /// It is known to ask openform before it acts.
    pub asks_first: bool,
}

impl Agent {
    /// What the user must know and agree to first. Empty when the agent has a
    /// sandbox and asks.
    pub fn warnings(&self) -> Vec<String> {
        let name = &self.name;
        let mut all = vec![];
        if self.sandbox == Sandbox::None {
            all.push(format!(
                "{name} has no sandbox on this computer. It can change any file that you can, \
                 run any program and use the network"
            ));
        }
        if !self.asks_first {
            all.push(format!(
                "openform cannot confirm that {name} asks before it acts"
            ));
        }
        all
    }
}

impl Gate {
    /// Starts an agent that the user chose to connect. Where something is
    /// missing it says so, and starts only after a yes. Either way it is recorded
    /// first.
    pub fn start_agent(
        &self,
        context: &Context,
        launcher: &Launcher,
        agent: &Agent,
    ) -> Result<Running, NotAllowed> {
        let warnings = agent.warnings();
        let wanted = Wanted::run(&format!("Start {}", agent.name), &agent.program);
        let permit = if warnings.is_empty() {
            self.by_hand(context, wanted.because("You chose to connect it"))
        } else {
            self.ask(context, wanted.on_terms(warnings))
        };
        let mut permit = permit.map_err(NotAllowed::Refused)?;
        permit.start(launcher, &agent.program)
    }
}
