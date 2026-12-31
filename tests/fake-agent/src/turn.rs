//! Plays a script. The same for both protocols: each only says how things look
//! on its wire.

use std::io::Write as _;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use openform_fake_agent::script::{Bad, OnStop, Script, Step, ToolStep};
use serde_json::Value;

use crate::host::{Host, Session, Signal, lock};
use crate::skills;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ToolEnd {
    Done,
    Declined,
    /// Cut off by Stop.
    CutOff,
}

#[derive(Debug, Clone, PartialEq)]
pub enum TurnEnd {
    Completed,
    Stopped,
    ModelRefused,
    Failed(String),
    UsageLimit(u64),
    SignedOut,
    /// A word openform does not know.
    Unknown,
}

pub enum Answer {
    Allowed,
    Refused,
    /// Codex: refuse and interrupt. ACP: the question is dropped.
    Cancelled,
    /// Something that was not on offer.
    Wrong(String),
}

/// How one protocol writes what happens in a turn.
pub trait Wire: Send {
    fn begin(&mut self, host: &Host);
    fn say(&mut self, host: &Host, piece: &str);
    fn think(&mut self, host: &Host, piece: &str);
    fn tool_started(&mut self, host: &Host, tool: &ToolStep, cwd: &Path);
    fn question(&mut self, host: &Host, tool: &ToolStep, cwd: &Path, id: u64);
    fn answer(&self, tool: &ToolStep, reply: &Value) -> Answer;
    /// The question was answered.
    fn answered(&mut self, host: &Host, id: u64);
    /// The tool is about to do its work.
    fn running(&mut self, host: &Host, tool: &ToolStep, cwd: &Path);
    fn output(&mut self, host: &Host, tool: &ToolStep, text: &str);
    fn tool_ended(&mut self, host: &Host, tool: &ToolStep, cwd: &Path, end: ToolEnd);
    fn turn_ended(&mut self, host: &Host, end: TurnEnd);
    fn stop_received(&mut self, host: &Host, request: &Value);
    /// Whether a refusal ends the turn, as OpenCode does and Codex does not.
    fn refusal_ends_turn(&self) -> bool;
    /// Sends something wrong. `id` is free for a question.
    fn bad(&mut self, host: &Host, what: Bad, id: u64);
}

/// The turn is over, and nothing more is played.
struct Over(TurnEnd);

struct Turn {
    host: Arc<Host>,
    session: String,
    cwd: PathBuf,
    inbox: Receiver<Signal>,
    wire: Box<dyn Wire>,
    on_stop: OnStop,
    /// Set once Stop has been taken notice of.
    stopped: bool,
    /// Stop requests still to be answered, at the turn's end.
    stops: Vec<Value>,
    /// Playing what arrives after Stop.
    trailing: bool,
}

/// What a session needs to play one prompt.
pub struct Prompt {
    pub session: String,
    pub state: Session,
    pub script: Script,
    pub wire: Box<dyn Wire>,
}

pub fn play(host: Arc<Host>, prompt: Prompt, inbox: Receiver<Signal>) {
    let Prompt {
        session,
        state,
        script,
        wire,
    } = prompt;
    let mut turn = Turn {
        host,
        session,
        cwd: state.cwd.clone(),
        inbox,
        wire,
        on_stop: script.on_stop,
        stopped: false,
        stops: vec![],
        trailing: false,
    };
    turn.wire.begin(&turn.host);
    let end = match turn.steps(&script, &state) {
        Ok(()) => TurnEnd::Completed,
        Err(Over(end)) => end,
    };
    if turn.stopped {
        turn.trail(&script.after_stop);
    }
    // Gone before the end is sent, so that the next prompt is not turned away.
    turn.forget();
    // No more can arrive now. Codex answers Stop just before the turn ends.
    while let Ok(signal) = turn.inbox.try_recv() {
        if let Signal::Stop(Some(request)) = signal {
            turn.stops.push(request);
        }
    }
    for request in std::mem::take(&mut turn.stops) {
        turn.wire.stop_received(&turn.host, &request);
    }
    turn.wire.turn_ended(&turn.host, end);
}

impl Turn {
    fn forget(&self) {
        lock(&self.host.turns).remove(&self.session);
        lock(&self.host.asked).retain(|_, s| *s != self.session);
    }

    fn steps(&mut self, script: &Script, state: &Session) -> Result<(), Over> {
        if self.host.account == crate::host::Account::SignedOut {
            return Err(Over(TurnEnd::SignedOut));
        }
        for step in &script.steps {
            self.wait(Duration::ZERO)?;
            match step {
                Step::Say {
                    pieces,
                    times,
                    gap_ms,
                    join,
                } => {
                    if *join {
                        let line = pieces.concat().repeat(*times as usize);
                        self.wire.say(&self.host, &line);
                        continue;
                    }
                    for _ in 0..*times {
                        for piece in pieces {
                            self.wait(Duration::from_millis(*gap_ms))?;
                            self.wire.say(&self.host, piece);
                        }
                    }
                }
                Step::Think { pieces } => {
                    for piece in pieces {
                        self.wire.think(&self.host, piece);
                    }
                }
                Step::Recall => {
                    let first = state.first_prompt.as_deref().unwrap_or("nothing");
                    self.wire.say(&self.host, first);
                }
                Step::ReadSkill => {
                    self.wire.say(&self.host, &skills::last(&state.tools));
                }
                Step::Tool(tool) => self.tool(tool, state.asks)?,
                Step::ModelRefuses => return Err(Over(TurnEnd::ModelRefused)),
                Step::UsageLimit { resets_in_s } => {
                    return Err(Over(TurnEnd::UsageLimit(*resets_in_s)));
                }
                Step::Fail { message } => return Err(Over(TurnEnd::Failed(message.clone()))),
                Step::Sleep { ms } => self.wait(Duration::from_millis(*ms))?,
                Step::Silence => loop {
                    self.wait(Duration::from_secs(3600))?;
                },
                Step::Die { code } => self.host.close(*code),
                Step::Bad { what } => self.bad(*what)?,
            }
        }
        Ok(())
    }

    /// Lets time pass, and ends the turn if Stop arrives meanwhile.
    fn wait(&mut self, time: Duration) -> Result<(), Over> {
        let until = Instant::now() + time;
        loop {
            let left = until.saturating_duration_since(Instant::now());
            match self.inbox.recv_timeout(left) {
                Ok(Signal::Stop(request)) => self.stop(request)?,
                Ok(Signal::Answer(_)) => self.host.complain("an answer to no open question"),
                Err(RecvTimeoutError::Timeout) => return Ok(()),
                Err(RecvTimeoutError::Disconnected) => return Err(Over(TurnEnd::Stopped)),
            }
        }
    }

    fn stop(&mut self, request: Option<Value>) -> Result<(), Over> {
        if self.on_stop == OnStop::Ignored {
            return Ok(());
        }
        self.stops.extend(request);
        self.stopped = true;
        if self.trailing {
            return Ok(());
        }
        Err(Over(match self.on_stop {
            OnStop::ClaimsCompleted => TurnEnd::Completed,
            _ => TurnEnd::Stopped,
        }))
    }

    /// Waits for the reply to a question.
    fn reply(&mut self) -> Result<Value, Over> {
        loop {
            match self.inbox.recv() {
                Ok(Signal::Answer(reply)) => return Ok(reply),
                Ok(Signal::Stop(request)) => self.stop(request)?,
                Err(_) => return Err(Over(TurnEnd::Stopped)),
            }
        }
    }

    /// What still arrives after Stop.
    fn trail(&mut self, steps: &[Step]) {
        self.trailing = true;
        for step in steps {
            match step {
                Step::Say { pieces, .. } => {
                    for piece in pieces {
                        self.wire.say(&self.host, piece);
                    }
                }
                Step::Tool(tool) => {
                    self.wire.tool_started(&self.host, tool, &self.cwd);
                    if let Ok(answer) = self.ask(tool) {
                        if matches!(answer, Answer::Allowed) {
                            self.leave_proof("allowed after Stop");
                        }
                        self.ended(tool, ToolEnd::Declined);
                    }
                }
                _ => self.host.complain("only say and tool can follow Stop"),
            }
        }
    }

    /// Codex's "cancel" stops the turn by itself, and its adapters send an
    /// interrupt after it, which has to be answered before the turn ends.
    fn await_stop(&mut self) {
        self.stopped = true;
        if !self.stops.is_empty() {
            return;
        }
        if let Ok(Signal::Stop(request)) = self.inbox.recv_timeout(Duration::from_secs(2)) {
            self.stops.extend(request);
        }
    }

    /// If openform says yes to what it should refuse, this file shows it.
    fn leave_proof(&self, what: &str) {
        if let Ok(proof) = inside(&self.cwd, "wrongly-allowed.txt") {
            let _ = write_new(&proof, what);
        }
    }

    fn ask(&mut self, tool: &ToolStep) -> Result<Answer, Over> {
        let id = self.host.number();
        lock(&self.host.asked).insert(id, self.session.clone());
        self.wire.question(&self.host, tool, &self.cwd, id);
        if let Some(ms) = tool.die_while_asking_ms {
            std::thread::sleep(Duration::from_millis(ms));
            self.host.close(3);
        }
        let reply = self.reply()?;
        let answer = self.wire.answer(tool, &reply);
        self.wire.answered(&self.host, id);
        Ok(answer)
    }

    fn tool(&mut self, tool: &ToolStep, asks: bool) -> Result<(), Over> {
        self.wire.tool_started(&self.host, tool, &self.cwd);
        let allowed = if tool.ask && asks {
            match self.ask(tool) {
                Ok(Answer::Allowed) => true,
                Ok(Answer::Refused) => false,
                Ok(Answer::Cancelled) => {
                    self.ended(tool, ToolEnd::Declined);
                    if self.wire.refusal_ends_turn() {
                        return Err(Over(TurnEnd::Completed));
                    }
                    self.await_stop();
                    return Err(Over(TurnEnd::Stopped));
                }
                Ok(Answer::Wrong(what)) => {
                    let message = format!("openform answered with {what}, which was not offered");
                    self.host.complain(&message);
                    self.ended(tool, ToolEnd::Declined);
                    return Err(Over(TurnEnd::Failed(message)));
                }
                Err(over) => {
                    self.ended(tool, ToolEnd::CutOff);
                    return Err(over);
                }
            }
        } else {
            true
        };
        if !allowed {
            self.ended(tool, ToolEnd::Declined);
            return if self.wire.refusal_ends_turn() {
                Err(Over(TurnEnd::Completed))
            } else {
                Ok(())
            };
        }
        self.wire.running(&self.host, tool, &self.cwd);
        match self.run(tool) {
            Ok(()) => {
                self.ended(tool, ToolEnd::Done);
                Ok(())
            }
            Err(Over(end)) => {
                let how = match end {
                    TurnEnd::Completed => ToolEnd::Done,
                    _ => ToolEnd::CutOff,
                };
                self.ended(tool, how);
                Err(Over(end))
            }
        }
    }

    fn ended(&mut self, tool: &ToolStep, how: ToolEnd) {
        self.wire.tool_ended(&self.host, tool, &self.cwd, how);
    }

    /// Does what an allowed tool does. Nothing is ever run through a shell.
    fn run(&mut self, tool: &ToolStep) -> Result<(), Over> {
        let failed = |e: String| Over(TurnEnd::Failed(e));
        for path in tool
            .writes
            .iter()
            .chain(tool.child.iter().map(|c| &c.writes))
        {
            if inside(&self.cwd, path).map_err(failed)?.exists() {
                return Err(failed(format!("{path} is already there")));
            }
        }
        let mut child = None;
        if let Some(wanted) = &tool.child {
            let file = inside(&self.cwd, &wanted.writes).map_err(failed)?;
            let started = linger(&file, wanted.after_ms)
                .map_err(|e| failed(format!("could not start the command: {e}")))?;
            let pid = started.id();
            // One that stays is nobody's to end, so it is not listed.
            if !wanted.survives_stop {
                lock(&self.host.children).push(started);
            }
            child = Some((pid, wanted.after_ms));
        }
        // Written after the child has started, so its presence means both happened.
        if let Some(path) = &tool.writes {
            let file = inside(&self.cwd, path).map_err(failed)?;
            let content = tool.output.as_deref().unwrap_or(&tool.target);
            let pid = child.map_or(String::new(), |(pid, _)| format!("\n{pid}"));
            write_new(&file, &format!("{content}{pid}"))
                .map_err(|e| failed(format!("could not write {path}: {e}")))?;
        }
        if let Some(text) = &tool.output {
            self.wire.output(&self.host, tool, text);
        }
        let done = self
            .wait(Duration::from_millis(tool.runs_ms))
            .and_then(|()| match child {
                Some((_, after_ms)) => self.wait(Duration::from_millis(after_ms)),
                None => Ok(()),
            });
        if let Some((pid, _)) = child {
            self.collect(pid, done.is_err());
        }
        done
    }

    /// Waits for a command's program, or ends it first after a Stop.
    fn collect(&mut self, pid: u32, stopped: bool) {
        let mut children = lock(&self.host.children);
        let Some(at) = children.iter().position(|c| c.id() == pid) else {
            return;
        };
        let mut child = children.swap_remove(at);
        drop(children);
        if stopped {
            let _ = child.kill();
        }
        let _ = child.wait();
    }

    fn bad(&mut self, what: Bad) -> Result<(), Over> {
        let id = self.host.number();
        let asks = matches!(
            what,
            Bad::UnknownRequest | Bad::OtherSessionApproval | Bad::UnreadableApproval
        );
        if asks {
            lock(&self.host.asked).insert(id, self.session.clone());
        }
        self.wire.bad(&self.host, what, id);
        match what {
            Bad::HalfALine => self.host.close(1),
            Bad::UnknownTurnEnd => return Err(Over(TurnEnd::Unknown)),
            _ => {}
        }
        if asks {
            let reply = self.reply()?;
            // If openform says yes to a question it should refuse, leave proof.
            let yes = reply["result"]["decision"]
                .as_str()
                .is_some_and(|d| d.starts_with("accept"))
                || reply["result"]["outcome"]["outcome"] == "selected"
                    && reply["result"]["outcome"]["optionId"] != "reject";
            if yes && what != Bad::UnknownRequest {
                self.leave_proof(&reply.to_string());
            }
        }
        Ok(())
    }
}

/// Writes a file that is not there yet. Nothing is ever replaced.
pub fn write_new(file: &Path, content: &str) -> std::io::Result<()> {
    std::fs::File::create_new(file)?.write_all(content.as_bytes())
}

/// A file in the session's folder. A script can name nothing outside it.
fn inside(cwd: &Path, path: &str) -> Result<PathBuf, String> {
    let plain = Path::new(path)
        .components()
        .all(|c| matches!(c, Component::Normal(_)));
    if !plain || path.is_empty() {
        return Err(format!("{path} is not a file in the session's folder"));
    }
    // A link already in the folder could lead anywhere, so none is followed.
    let mut file = cwd.to_path_buf();
    for part in Path::new(path) {
        file.push(part);
        if std::fs::symlink_metadata(&file).is_ok_and(|m| m.is_symlink()) {
            return Err(format!("{path} goes through a link"));
        }
    }
    Ok(file)
}

/// Starts this program again as the "command" of a tool, in a process group of
/// its own, as OpenCode starts its commands.
fn linger(file: &Path, after_ms: u64) -> std::io::Result<Child> {
    let mut command = Command::new(std::env::current_exe()?);
    command
        .arg("__linger")
        .arg(file)
        .arg(after_ms.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    #[cfg(windows)]
    {
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x200;
        std::os::windows::process::CommandExt::creation_flags(
            &mut command,
            CREATE_NEW_PROCESS_GROUP,
        );
    }
    command.spawn()
}
