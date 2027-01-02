//! Starting an outside agent, whose own actions openform cannot stop.

use std::path::{Path, PathBuf};

use openform_contracts::event::Context;
use openform_processes::{Launcher, Program, Running};

use crate::copies::InCrew;
use crate::gate::{Asking, Gate, NotAllowed, Permit, Refused};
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
    /// Set when `program` only speaks for another one, which it runs: that one, as
    /// openform asks it for its version first. The yes is for both, as they are now.
    pub speaks_for: Option<Program>,
    /// Set when `program` runs files that are not its own: the folder with all of them.
    /// The yes is for these as they are now, too.
    pub loads: Option<PathBuf>,
    /// The folder that it is told to work in, where it starts in another one.
    pub works_in: Option<PathBuf>,
    pub sandbox: Sandbox,
    /// It is known to ask openform before it acts.
    pub asks_first: bool,
    /// Set for an agent of a crew that works in a copy. Then the user can also say
    /// yes to all agents of the run at once.
    pub in_crew: Option<InCrew>,
    /// What else the user should know when they are asked.
    pub notes: Vec<String>,
    /// The one that was chosen. Without it the program takes what is set up in it.
    pub model: Option<String>,
}

impl Agent {
    fn works_in(&self) -> &Path {
        self.works_in.as_deref().unwrap_or(&self.program.folder)
    }

    fn lies_in_its_folder(&self) -> bool {
        let real = |path: &Path| std::fs::canonicalize(path).ok();
        let folder = real(self.works_in());
        let mut programs = std::iter::once(&self.program).chain(&self.speaks_for);
        folder.is_some_and(|folder| {
            programs.any(|program| real(&program.path).is_some_and(|p| p.starts_with(&folder)))
        })
    }

    /// What the user must know and agree to first. Empty when the agent has a
    /// sandbox and asks.
    pub fn warnings(&self) -> Vec<String> {
        let name = &self.name;
        let mut all = vec![];
        if self.sandbox == Sandbox::None {
            all.push(format!(
                "{name} has no sandbox on this computer. This program can read and change \
                 anything your account can, run any program and use the network"
            ));
        }
        if !self.asks_first {
            all.push(format!(
                "openform cannot confirm that {name} asks before it acts"
            ));
        }
        if self.lies_in_its_folder() {
            all.push(format!(
                "The program itself lies in this folder, so it may have come with the project \
                 and not from the maker of {name}"
            ));
        }
        all
    }

    /// A yes for the rest of a run is for this model only, because it can decide what
    /// the work costs.
    fn model_note(&self) -> Vec<String> {
        match &self.model {
            Some(model) => vec![format!("It uses the model {model}")],
            None if self.in_crew.is_some() => vec!["It uses the model that is set up in it".into()],
            None => vec![],
        }
    }
}

impl Gate {
    /// Asks to start an agent that the user chose to connect. Where something is
    /// missing it says so, and waits for a yes. Either way it is recorded first.
    ///
    /// The user can take long. So whoever starts it looks at the project's folder
    /// between this and [`Permit::start`], and can take the question back with
    /// [`Gate::withdraw`]. `why` is for the user to read.
    pub fn ask_agent(
        &self,
        context: &Context,
        agent: &Agent,
        why: &str,
        asking: &Asking,
    ) -> Result<Permit, Refused> {
        // Connecting an agent was the user's yes to starting it (record 0055). What
        // it can do without a sandbox stands on its card. A program that may have
        // come with the project is asked about, whatever the setting.
        let warnings = agent.warnings();
        let chat = agent.in_crew.is_none() && self.chats_start_unasked();
        let asks =
            agent.lies_in_its_folder() || !chat && self.asks_at_start() && !warnings.is_empty();
        let wanted = Wanted::run(&format!("Start {}", agent.name), &agent.program)
            .because(why)
            .while_wanted(asking)
            .with_these_contents()
            .loading(agent.loads.as_deref())
            .speaking_for(agent.speaks_for.as_ref())
            .of_agent(agent);
        if !asks {
            // The others are asked about, and that question names the folder.
            let crew = agent.in_crew.as_ref();
            if crew.is_some_and(|crew| !crew.is_at(agent.works_in())) {
                return Err(Refused::Unclear(
                    "its folder is not the copy that openform made for it any more".into(),
                ));
            }
            self.by_hand(context, wanted)
        } else {
            let place = agent.works_in.iter();
            // Terms are compared as well, so a yes is not for work in another folder.
            let place = place.map(|folder| format!("It works in {}", folder.display()));
            let terms = [
                warnings,
                place.collect(),
                agent.model_note(),
                agent.notes.clone(),
            ]
            .concat();
            self.ask(context, wanted.on_terms(terms))
        }
    }

    /// The same for an agent that nobody takes back, and starts it.
    pub fn start_agent(
        &self,
        context: &Context,
        launcher: &Launcher,
        agent: &Agent,
    ) -> Result<Running, NotAllowed> {
        let permit = self.ask_agent(
            context,
            agent,
            "You chose to connect it",
            &Asking::default(),
        );
        let mut permit = permit.map_err(NotAllowed::Refused)?;
        permit.start(launcher, &agent.program)
    }
}
