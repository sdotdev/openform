//! The Agent Client Protocol, version 1.
//!
//! ACP leaves much to each agent, so messages are read by hand and field by
//! field. A word that openform does not know costs that word, not the message.
//! What one program does differently is in its [`Habits`].

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use openform_contracts::command::CommandError;
use openform_contracts::id::ApprovalId;
use openform_contracts::kinds::{
    AccountChanged, AccountStatus, ApprovalDetails, Body, ConnectionOpened, Decision, FileChange,
    IgnoredReason, ModelsListed, OfferedModel, Problem, ProblemKind, ToolKind, TurnOutcome,
};
use openform_contracts::stream::PreviewOf;
use serde_json::{Value as Json, json};

use crate::attached::{Attached, Kind, address};
use crate::ordinary;
use crate::paths::{Files, Now, cannot_show, diff, is_whole, links, same_path, whole};
use crate::rpc::{Message, NOT_JSON, Rpc};
use crate::turn::{About, NewTool, Question, Said, Turn};
use crate::usage;
use crate::{Access, Adapter, Open, Output, limits};

const VERSION: u64 = 1;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Pending {
    Initialize,
    SignIn,
    Account,
    Open,
    Model,
    Mode,
    /// Its reply is what ends the turn.
    Prompt,
    Add,
}

/// What is known of a tool so far. Agents tell it bit by bit.
struct Known {
    title: String,
    kind: ToolKind,
    /// The agent's word for that.
    called: Option<String>,
    /// One of openform's own tools, whose answer the user can read.
    own: bool,
    /// openform's `show`, whose input the screen acts on.
    shows: bool,
    /// Those of openform's tools that its titles named.
    names: BTreeSet<&'static str>,
    /// It asked with no more than such a name, so it has to be that tool.
    by_name: bool,
    /// Whether it has to ask, and whether that is certain by now.
    must_ask: bool,
    certain: bool,
    /// Its real name was once that of a tool that goes to the web. A title can
    /// change later, and this stays.
    web: bool,
    input: Json,
    edits: Vec<Edit>,
    /// The files and folders that it names.
    places: Vec<String>,
    output: String,
    /// What the user should know beside the change itself.
    wider: Vec<String>,
    /// What the user was shown, or would have been.
    asked: Option<Asked>,
}

/// A change to a file, as ACP sends it: the text before and after.
#[derive(Clone)]
struct Edit {
    path: String,
    old: String,
    new: String,
}

struct Asked {
    input: Json,
    edits: Vec<Edit>,
    places: Vec<String>,
    /// The agent's word for what kind of tool it is.
    called: Option<String>,
    folder: Option<String>,
    /// The tool as the request has it.
    request: Json,
}

/// What an agent says about a tool, next to what it had asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Next {
    Same,
    /// It adds something that the question did not say.
    More,
    Other,
}

/// How a program names the tools of a server that openform gave it.
#[derive(Debug, Clone, Copy)]
pub enum OwnTools {
    /// Each is a tool of its own, with this before its name. openform's rules for the
    /// program let these through.
    Before(&'static str),
    /// All of them go through one tool of the program's, whose input names the one that
    /// is meant. It asks each time, and openform answers for its own.
    Through {
        tool: &'static str,
        named: for<'a> fn(&'a Json, &str) -> Option<&'a str>,
        /// The field of the input that holds what that tool is asked.
        arguments: &'static str,
        /// Where its raw output has the answer, when it is not in the content.
        answer: &'static str,
    },
    /// Nobody knows how. When it asks, the user answers. When it does not ask, a step
    /// that names one of openform's tools is let through only if openform's own server noted
    /// such a call, once for each call.
    Noted,
}

impl OwnTools {
    /// Which of openform's tools this is, by the program's own name for it.
    fn named<'a>(self, real: &'a str, input: &'a Json, server: &str) -> Option<&'a str> {
        let named = match self {
            Self::Before(before) => real.strip_prefix(before),
            Self::Through { tool, named, .. } if tool == real => named(input, server),
            Self::Through { .. } | Self::Noted => None,
        };
        named.filter(|named| crate::TOOLS.contains(named))
    }

    /// What the tool itself was asked, out of the input of the step.
    fn arguments(self, input: &Json) -> &Json {
        match self {
            Self::Before(_) | Self::Noted => input,
            Self::Through { arguments, .. } => &input[arguments],
        }
    }

    fn answer(self, update: &Json) -> Option<&str> {
        match self {
            Self::Before(_) | Self::Noted => None,
            Self::Through { answer, .. } => update["rawOutput"].pointer(answer)?.as_str(),
        }
    }

    fn is_through(self, real: &str) -> bool {
        matches!(self, Self::Through { tool, .. } if tool == real)
    }
}

/// What a program does in its own way.
#[derive(Debug, Clone, Copy)]
pub struct Habits {
    pub provider: &'static str,
    /// Where it gives a tool's real name, as a JSON pointer into the message. The
    /// title can change, or hold what the model wrote.
    pub tool_name: &'static str,
    /// Tools of no particular kind that need not ask, by their names.
    pub harmless: &'static [&'static str],
    /// How it names a tool of openform's server. Absent for a program that openform
    /// does not give the server yet.
    pub own_tools: Option<OwnTools>,
    /// Tools that have to ask, whatever kind the program calls them.
    pub must_ask: &'static [&'static str],
    /// Tools that go to the web though the program does not call their kind `fetch`.
    pub web: &'static [&'static str],
    /// Whether its "always allow" ends with the session. Others keep it for good, so
    /// it is not offered to the user.
    pub always_is_for_session: bool,
    /// The names of its two ways in, for a stored sign-in and for a key, when it
    /// wants to be told. The one that opens a window is not used here.
    pub signs_in: Option<(&'static str, &'static str)>,
    /// Whether it says whose account it will use when it is asked. Then nothing is
    /// opened before it did.
    pub tells_account: bool,
    /// How a reply begins that is really an error, in a program that calls such a turn
    /// a good one.
    pub error_in_reply: Option<&'static str>,
    /// How the names of its own notices begin, which ACP leaves room for. They are
    /// passed over.
    pub own_notices: Option<&'static str>,
    /// What it adds to a title when it asks. It is only noise to the user.
    pub title_ends_at: Option<&'static str>,
    /// What openform sends it with every session, under `_meta`.
    pub session: Option<fn(chats: bool, every_change: bool) -> Json>,
    /// Whether its own auto mode stands in for openform's checks in "Auto".
    pub own_mode: bool,
    /// Whether it begins a turn of its own when a command ends that it had left
    /// running.
    pub wakes: bool,
    /// Whether it sends each file that a text names with `@`, without asking or saying
    /// so, and cannot be told not to. Then it does not get to see such a name.
    pub sends_named_files: bool,
    /// The first main version that openform's rules were not tried with. They may do
    /// nothing there, so it is not used, nor is one that does not say its version.
    pub too_new: Option<u64>,
}

/// A program that openform knows nothing more about.
pub const PLAIN: Habits = Habits {
    provider: "other",
    tool_name: TITLE,
    harmless: &[],
    must_ask: &[],
    web: &[],
    always_is_for_session: false,
    signs_in: None,
    tells_account: false,
    error_in_reply: None,
    own_notices: None,
    title_ends_at: None,
    session: None,
    own_mode: false,
    own_tools: Some(OwnTools::Noted),
    wakes: false,
    // Nobody has looked whether it does.
    sends_named_files: true,
    too_new: None,
};

/// How long after a call to openform's server its step may end, in thousandths of a
/// second. The server notes the call just before it answers.
const SOON: u64 = 10_000;

/// The place of a tool's name in programs that give it no other.
pub const TITLE: &str = "/title";

pub struct Acp {
    /// The name of openform's tool server in this session.
    server: String,
    /// Which of the calls that the server noted belong to a step, or to an earlier turn.
    matched: BTreeSet<usize>,
    files: Arc<dyn Files>,
    habits: Habits,
    rpc: Rpc<Pending>,
    turn: Turn,
    open: Open,
    session: Option<String>,
    /// Whether the program lists an auto mode of its own.
    offers_auto: bool,
    /// The model that `ready` tells once the mode is set.
    model: Option<String>,
    account: Option<AccountStatus>,
    can_resume: bool,
    /// The other way to go on, which first says the whole old conversation again.
    can_load: bool,
    /// It takes more words while a turn runs.
    steers: bool,
    /// Which of pictures and recordings it takes as part of a message.
    takes: (bool, bool),
    /// The files of the words that are sent next.
    attached: Vec<Attached>,
    /// It is saying it again now, and all of it is in the history already.
    loading: bool,
    tools: BTreeMap<String, Known>,
    /// The agent's names for its messages, in this turn and in earlier ones. ACP
    /// does not name turns, so only these show that a piece of text came late.
    messages: BTreeSet<String>,
    past: BTreeSet<String>,
    /// An error that came as a reply, if nothing came after it.
    failed: Option<Problem>,
    /// Commands that the user allowed and that go on after their tool ended, by the
    /// program's name for each, with the tool that started it.
    left_running: BTreeMap<String, Left>,
    /// The program's name for the last turn that such a command began.
    woken: Option<String>,
    /// The tools of that turn, and whether each need not ask.
    woken_tools: BTreeMap<String, bool>,
    /// The program's name for the last time it shortened the conversation.
    shortened: Option<String>,
}

struct Left {
    call: String,
    command: String,
}

const SKIPPED: &[&str] = &[
    "available_commands_update",
    "config_option_update",
    "current_mode_update",
    "session_info_update",
    "user_message_chunk",
];

fn mode_in(options: &Json) -> Option<&str> {
    let mode = options.as_array()?.iter().find(|o| o["id"] == "mode")?;
    mode["currentValue"].as_str()
}

fn text<'a>(value: &'a Json, name: &str) -> &'a str {
    value[name].as_str().unwrap_or_default()
}

fn owned(value: &Json) -> Option<String> {
    value.as_str().map(str::to_owned)
}

fn name(value: &Json) -> Option<String> {
    value.as_str().filter(|n| !n.is_empty()).map(limits::name)
}

/// ACP has a code for a missing sign-in and none for a usage limit. Grok Build has
/// its own, and passes on what the AI's address answered. Claude's adapter has words.
fn problem(error: &Json) -> Problem {
    let mut message =
        owned(&error["message"]).unwrap_or_else(|| "The agent did not say what went wrong.".into());
    let data = &error["data"];
    if let Some(more) = data["message"].as_str().or(data.as_str()) {
        message = format!("{message}: {more}");
    }
    let kind = match (error["code"].as_i64(), data["http_status"].as_u64()) {
        (Some(-32000), _) | (_, Some(401 | 403)) => ProblemKind::SignInNeeded,
        (Some(-32003), _) | (_, Some(402 | 429)) => ProblemKind::UsageLimit,
        (_, Some(500..=599)) => ProblemKind::Overloaded,
        _ => match text(data, "errorKind") {
            "authentication_failed" => ProblemKind::SignInNeeded,
            "rate_limit" | "billing_error" => ProblemKind::UsageLimit,
            "overloaded" | "server_error" => ProblemKind::Overloaded,
            _ => ProblemKind::Other,
        },
    };
    // It can repeat a part of the key.
    let message = limits::clean(&message);
    Problem { kind, message }
}

/// What went wrong, from words such as "Error 429, Message: You exceeded your current
/// quota". Google says 400 for a key that is not valid.
fn said_problem(text: &str) -> Problem {
    let code = text.split_once("Error ").map(|(_, after)| {
        let end = after.find(|c: char| !c.is_ascii_digit());
        &after[..end.unwrap_or(after.len())]
    });
    let kind = match code {
        Some("401" | "403") => ProblemKind::SignInNeeded,
        Some("400") if text.contains("API_KEY_INVALID") => ProblemKind::SignInNeeded,
        Some("402" | "429") => ProblemKind::UsageLimit,
        Some(code) if code.len() == 3 && code.starts_with('5') => ProblemKind::Overloaded,
        _ => ProblemKind::Other,
    };
    let message = limits::clean(text.trim());
    Problem { kind, message }
}

/// What agents call the command in a tool's input, and what they put beside it.
/// See [`plain_name`].
const COMMAND: &[&str] = &["command", "cmd", "commandline", "script"];
const WORDS: &[&str] = &["args", "argv", "arguments"];
const HOST: &[&str] = &["url", "uri", "host"];
/// The first one counts, and is within the second when it is not a whole path.
/// An `@` that could name a file is broken up. One inside a word, as in an address
/// or `library@1.2`, is no mention and stays as written.
fn quiet_mentions(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = ' ';
    for c in text.chars() {
        out.push(c);
        if c == '@' && !last.is_alphanumeric() {
            out.push('\u{200b}');
        }
        last = c;
    }
    out
}

/// OpenCode gives its own folder as `cwd`, and the command's as `workdir`.
const FOLDER: &[&str] = &["workdir", "cwd"];
/// The agent's own words about what it does.
const REASON: &str = "description";

/// Where a tool works, when its input says so.
fn folder_in(input: &Json, session: &str) -> Option<String> {
    let mut named = folders(input).filter_map(Json::as_str);
    let first = named.find(|folder| !folder.is_empty())?;
    let within = named.find(|folder| is_whole(folder)).unwrap_or(session);
    Some(whole(first, within))
}

fn folders(input: &Json) -> impl Iterator<Item = &Json> {
    let all = FOLDER.iter();
    all.flat_map(|name| under(input, std::slice::from_ref(name)))
}

/// Whether a folder is given in a way that nobody can read.
fn has_odd_folder(input: &Json) -> bool {
    folders(input).any(|folder| !folder.is_string() && !folder.is_null())
}

fn has(value: &Json) -> bool {
    match value {
        Json::Null => false,
        Json::String(text) => !text.is_empty(),
        Json::Array(all) => !all.is_empty(),
        Json::Object(fields) => !fields.is_empty(),
        _ => true,
    }
}

/// One and the same name is `CommandLine`, `command_line` or `commandLine`.
fn plain_name(name: &str) -> String {
    name.replace(['_', '-'], "").to_lowercase()
}

/// What stands under any of these names, however they are written.
fn under<'a>(fields: &'a Json, names: &'a [&str]) -> impl Iterator<Item = &'a Json> {
    let all = fields.as_object().into_iter().flatten();
    all.filter(|(name, _)| names.contains(&&*plain_name(name)))
        .map(|(_, value)| value)
}

/// The command in a tool's input. When it is spread over several fields, it is
/// the whole input, so that no part of it goes unseen.
fn command_in(input: &Json) -> Option<String> {
    let mut named = under(input, COMMAND).filter(|v| has(v));
    let command = named.next()?;
    if named.next().is_some() || under(input, WORDS).any(has) {
        return Some(input.to_string());
    }
    let plain = |word: &Json| {
        let word = word.as_str()?;
        let odd = |c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '\\');
        (!word.is_empty() && !word.contains(odd)).then(|| word.to_owned())
    };
    Some(match command {
        Json::String(command) => command.clone(),
        Json::Array(words) => {
            let words: Option<Vec<_>> = words.iter().map(plain).collect();
            words.map_or_else(|| command.to_string(), |words| words.join(" "))
        }
        _ => input.to_string(),
    })
}

/// Whether the input says what the tool is for, apart from its folder and what
/// the agent says about it.
fn says_what(input: &Json) -> bool {
    match input {
        Json::Object(fields) => fields.iter().any(|(name, value)| {
            has(value) && name != REASON && !FOLDER.contains(&&*plain_name(name))
        }),
        other => has(other),
    }
}

/// Only a command that ran has an exit code, or an output of its own. ACP has no
/// field for them, so this knows the names that agents use. A code of null is one
/// that a signal ended.
fn has_run(output: &Json) -> bool {
    [output, &output["metadata"]].iter().any(|place| {
        under(place, &["exit", "exitcode", "exitstatus"])
            .next()
            .is_some()
            || under(place, &["stdout", "stderr"]).any(has)
    })
}

impl Edit {
    fn read(content: &Json) -> Self {
        Self {
            path: text(content, "path").into(),
            old: text(content, "oldText").into(),
            new: text(content, "newText").into(),
        }
    }

    /// The piece to replace and what comes in its place, as a tool's input has them.
    fn in_input(input: &Json) -> Option<Self> {
        let named = |names: [&str; 2]| names.iter().find_map(|name| input[*name].as_str());
        let old = named(["oldString", "old_string"]);
        let new = named(["newString", "new_string"]);
        (old.is_some() || new.is_some()).then(|| Self {
            path: String::new(),
            old: old.unwrap_or_default().into(),
            new: new.unwrap_or_default().into(),
        })
    }

    /// Whether this is no more than the change that was asked for. Some name only
    /// the piece that changed when they ask, or once it is done.
    fn is_part_of(&self, asked: &Self) -> bool {
        let plain = |text: &str| text.replace('\r', "");
        let (old, new) = (plain(&self.old), plain(&self.new));
        let (from, to) = (plain(&asked.old), plain(&asked.new));
        if to == new {
            // Some leave out the old text when they ask, or once it is done.
            return old == from || old.is_empty() || from.is_empty();
        }
        let turns = |piece: &str, into: &str, before: &str, after: &str| {
            !piece.is_empty()
                && (before.replacen(piece, into, 1) == after
                    || before.replace(piece, into) == after)
        };
        turns(&old, &new, &from, &to) || turns(&from, &to, &old, &new)
    }

    fn shown(&self) -> FileChange {
        FileChange {
            path: self.path.clone(),
            diff: diff(&self.old, &self.new),
            left_out_bytes: None,
        }
    }
}

impl Known {
    /// Until it says what it is, it has to ask.
    fn new() -> Self {
        Self {
            title: String::new(),
            kind: ToolKind::Other,
            called: None,
            must_ask: true,
            certain: false,
            web: false,
            own: false,
            shows: false,
            names: BTreeSet::new(),
            by_name: false,
            input: Json::Null,
            edits: vec![],
            places: vec![],
            output: String::new(),
            wider: vec![],
            asked: None,
        }
    }

    /// Works out what the tool is, from everything that is known of it.
    /// `named` says whether it is one that need not ask, or must, when its name tells.
    fn judge(&mut self, kind: Option<&str>, named: Option<bool>) {
        let free = named == Some(true);
        // Whatever the agent calls it, this is what it does.
        let acts = if command_in(&self.input).is_some() {
            Some(ToolKind::Command)
        } else if self.edits.is_empty() {
            None
        } else {
            Some(ToolKind::Edit)
        };
        let (kind, must_ask) = match (acts, kind) {
            (Some(kind), _) => (kind, true),
            (None, _) if self.certain => return,
            (None, _) if named == Some(false) => (ToolKind::Other, true),
            (None, Some("execute")) => (ToolKind::Command, true),
            (None, Some("edit" | "delete" | "move")) => (ToolKind::Edit, true),
            (None, Some("fetch")) => (ToolKind::Web, true),
            // From here on, a later message can change it. Grok Build says what
            // kind it is only after the first one.
            (None, Some("search")) => (ToolKind::Search, false),
            (None, Some("read")) => (ToolKind::Read, false),
            (None, Some(_)) => (ToolKind::Other, !free),
            (None, None) if free => (ToolKind::Other, false),
            (None, None) => return,
        };
        self.kind = kind;
        self.must_ask = must_ask;
        self.certain = must_ask && (kind != ToolKind::Other || named == Some(false));
    }

    /// Takes the change from the tool's input when nothing else tells it. OpenCode
    /// leaves it out of its question when all lines around the change are indented,
    /// which is so for most code, and sends it once the change is made.
    fn find_change(&mut self) {
        let [path] = &*self.places else {
            return;
        };
        if self.kind != ToolKind::Edit || !self.edits.is_empty() {
            return;
        }
        let whole = || {
            let new = self.input["content"].as_str()?;
            Some(Edit {
                path: String::new(),
                old: String::new(),
                new: new.into(),
            })
        };
        if let Some(edit) = Edit::in_input(&self.input).or_else(whole) {
            let path = path.clone();
            self.edits = vec![Edit { path, ..edit }];
        }
    }

    /// Finds what a file holds when the agent only says what it will hold, and where
    /// links lead, so that the user sees what they would lose.
    fn find_replaced(&mut self, files: &dyn Files, folder: &str) {
        self.wider.clear();
        if self.kind != ToolKind::Edit {
            return;
        }
        for edit in self.edits.iter_mut().filter(|e| e.old.is_empty()) {
            match files.now(&whole(&edit.path, folder)) {
                Now::Missing => {}
                Now::Text(old) => edit.old = old,
                Now::Other => self.wider.push(cannot_show(&edit.path)),
            }
        }
        let paths = self.edits.iter().map(|edit| &*edit.path);
        let paths = paths.chain(self.places.iter().map(|place| &**place));
        let paths: BTreeSet<&str> = paths.filter(|path| !path.is_empty()).collect();
        self.wider.extend(links(files, folder, paths.into_iter()));
    }

    /// Compares a new message with what the user was asked.
    fn next(&self, update: &Json, folder: &str) -> Next {
        let Some(asked) = &self.asked else {
            return Next::Same;
        };
        // To delete a file is not the same as to change it.
        if let Some(kind) = update["kind"].as_str()
            && asked.called.as_deref() != Some(kind)
            && [Some(kind), asked.called.as_deref()]
                .iter()
                .any(|kind| matches!(kind, Some("delete" | "move")))
        {
            return Next::Other;
        }
        if has_odd_folder(&update["rawInput"]) {
            return Next::Other;
        }
        let nothing = serde_json::Map::new();
        let mut next = Next::Same;
        match (&asked.input, &update["rawInput"]) {
            (_, Json::Null) => {}
            (Json::Null | Json::Object(_), Json::Object(now)) => {
                let before = asked.input.as_object().unwrap_or(&nothing);
                for (name, value) in now {
                    match before.get(name).filter(|b| !b.is_null()) {
                        // See `Acp::moved`.
                        _ if name == REASON || FOLDER.contains(&&*plain_name(name)) => {}
                        Some(before) if before == value => {}
                        Some(_) => return Next::Other,
                        None if !has(value) => {}
                        None => next = Next::More,
                    }
                }
            }
            (before, now) if before == now => {}
            (before, _) if !has(before) => next = Next::More,
            _ => return Next::Other,
        }
        for edit in content(update, "diff").map(Edit::read) {
            let mut same = asked
                .edits
                .iter()
                .filter(|a| same_path(&a.path, &edit.path, folder));
            // OpenCode also finds a piece whose spaces are not quite right, and names
            // it in the end as its input did.
            let input = Edit::in_input(&asked.input);
            let as_input = input.is_some_and(|i| i.old == edit.old && i.new == edit.new);
            if asked.edits.is_empty() {
                next = Next::More;
            } else if !same.any(|asked| as_input || edit.is_part_of(asked)) {
                return Next::Other;
            }
        }
        // For a command, a location is only the folder that it runs in.
        if self.kind != ToolKind::Command {
            let shown = asked.edits.iter().map(|edit| &edit.path);
            let shown: Vec<_> = shown.chain(&asked.places).collect();
            for place in places_in(update) {
                if shown.is_empty() {
                    next = Next::More;
                } else if !shown.iter().any(|shown| same_path(shown, &place, folder)) {
                    return Next::Other;
                }
            }
        }
        next
    }
}

fn places_in(call: &Json) -> Vec<String> {
    let all = call["locations"].as_array().into_iter().flatten();
    let all = all.map(|place| text(place, "path"));
    all.filter(|p| !p.is_empty()).map(str::to_owned).collect()
}

/// Replaces each text that is the command and nothing else. One that says more stays.
fn without_copies(raw: &mut Json, command: &str) {
    match raw {
        // Claude Code puts its title between backticks.
        Json::String(text) if text.trim_matches('`') == command.trim_matches('`') => {
            *text = "[shown as the command]".into();
        }
        Json::Array(all) => all.iter_mut().for_each(|x| without_copies(x, command)),
        Json::Object(all) => all.values_mut().for_each(|x| without_copies(x, command)),
        _ => {}
    }
}

/// Takes the parts out of a long request that only repeat the changes, which are
/// shown beside it. When one of them says anything else, all of it stays, and then
/// the request is too long to be allowed.
fn without_changes(raw: &mut Json, edits: &[Edit]) {
    const SHOWN: &str = "[shown as the change]";
    const PARTS: &[&str] = &[
        "content",
        "diff",
        "oldString",
        "newString",
        "old_string",
        "new_string",
    ];
    // The head of a diff names the file. After it, each line must be one that the
    // user sees as well, or one of the lines around the change.
    let repeats = |diff: &str| {
        let head = diff.lines().take_while(|line| !line.starts_with("@@ "));
        let named = ["Index: ", "--- ", "+++ "];
        let is_head = |line: &str| {
            let file = named.iter().find_map(|name| line.strip_prefix(name));
            let file = file.and_then(|file| file.split('\t').next());
            line.starts_with("====") || edits.iter().any(|edit| file == Some(&edit.path))
        };
        let is_around = |line: &str| {
            let place = |c: char| c.is_ascii_digit() || " ,+-@".contains(c);
            let hunk = line.starts_with("@@ ") && line.chars().all(place);
            hunk || line.is_empty() || line.starts_with([' ', '\\'])
        };
        let body: Vec<_> = diff.lines().skip(head.clone().count()).collect();
        let shown: Vec<_> = edits.iter().filter_map(|e| e.shown().diff).collect();
        let shown = || shown.iter().flat_map(|diff| diff.lines());
        // OpenCode takes away the space that all of the lines begin with.
        let with = |indent: &str, line: &str| format!("{}{indent}{}", &line[..1], &line[1..]);
        let in_order = |sign: char, indent: &str| {
            let mut shown = shown();
            let mut lines = body.iter().filter(|line| line.starts_with(sign));
            // Each one is looked for after the last, so none counts twice.
            lines.all(|line| shown.any(|shown| shown == with(indent, line)))
        };
        let first = body.iter().find(|line| line.starts_with(['-', '+']));
        let indents: BTreeSet<&str> = first
            .into_iter()
            .flat_map(|first| {
                shown().filter_map(|line| line.strip_prefix(&first[..1])?.strip_suffix(&first[1..]))
            })
            .filter(|indent| indent.trim().is_empty())
            .collect();
        head.clone().all(is_head)
            && (first.is_none()
                || indents
                    .iter()
                    .any(|indent| in_order('-', indent) && in_order('+', indent)))
            && body
                .iter()
                .all(|line| line.starts_with(['-', '+']) || is_around(line))
    };
    let known = |fields: &Json| {
        let text = |name: &str| fields[name].as_str();
        let whole = text("content").is_none_or(|all| edits.iter().any(|edit| edit.new == all));
        let piece = Edit::in_input(fields)
            .is_none_or(|piece| edits.iter().any(|edit| piece.is_part_of(edit)));
        // One of two spellings would be believed for both.
        let once = [["oldString", "old_string"], ["newString", "new_string"]]
            .iter()
            .all(|names| {
                names
                    .iter()
                    .filter(|name| !fields[**name].is_null())
                    .count()
                    < 2
            });
        whole && piece && once && text("diff").is_none_or(repeats)
    };
    let inputs = ["/input", "/request/rawInput"];
    if !inputs
        .iter()
        .all(|part| raw.pointer(part).is_none_or(known))
    {
        return;
    }
    for part in inputs {
        let fields = raw.pointer_mut(part).and_then(Json::as_object_mut);
        for (name, value) in fields.into_iter().flatten() {
            if PARTS.contains(&&**name) && value.is_string() {
                *value = SHOWN.into();
            }
        }
    }
    let content = raw.pointer_mut("/request/content");
    for item in content.and_then(Json::as_array_mut).into_iter().flatten() {
        if item["type"] == "diff" {
            for name in ["oldText", "newText"] {
                item[name] = SHOWN.into();
            }
        }
    }
}

fn content<'a>(call: &'a Json, kind: &'static str) -> impl Iterator<Item = &'a Json> {
    let all = call["content"].as_array().into_iter().flatten();
    all.filter(move |c| c["type"] == kind)
}

/// The helper that a call sends, where it is one that sends a helper.
fn sent_to(input: &Json) -> Option<&str> {
    input["subagent_type"].as_str()
}

fn said_in(call: &Json) -> String {
    content(call, "content")
        .map(|c| text(&c["content"], "text"))
        .collect()
}

fn model_in(options: &Json) -> Option<&Json> {
    options
        .as_array()?
        .iter()
        .find(|o| o["category"] == "model")
}

/// The models in the option, which may be in groups. "default" is no model of its own.
fn offered(option: &Json) -> Vec<OfferedModel> {
    let all = option["options"].as_array().into_iter().flatten();
    all.flat_map(|one| match one["options"].as_array() {
        Some(group) => group.iter().collect(),
        None => vec![one],
    })
    .filter_map(|one| {
        let id = one["value"].as_str().filter(|&id| id != "default")?;
        Some(OfferedModel {
            id: id.into(),
            name: one["name"].as_str().unwrap_or(id).into(),
        })
    })
    .collect()
}

impl Acp {
    pub fn new(habits: Habits, open: Open, files: Arc<dyn Files>) -> Self {
        let mut server = crate::TOOLS_SERVER.to_owned();
        // A project's settings can name a server too, and Grok Build then takes the
        // project's in place of openform's. Nobody can name this one before.
        if let Some(OwnTools::Through { .. } | OwnTools::Noted) = habits.own_tools {
            let id = ApprovalId::new().to_string();
            // Its end is the part that nobody can guess.
            server = format!("{server}_{}", id.rsplit('-').next().unwrap_or_default());
        }
        Self {
            server,
            matched: BTreeSet::new(),
            files,
            habits,
            rpc: Rpc::new(true),
            turn: Turn::new(habits.provider),
            open,
            session: None,
            offers_auto: false,
            model: None,
            account: None,
            can_resume: false,
            can_load: false,
            steers: false,
            takes: (false, false),
            attached: vec![],
            loading: false,
            tools: BTreeMap::new(),
            messages: BTreeSet::new(),
            past: BTreeSet::new(),
            failed: None,
            left_running: BTreeMap::new(),
            woken: None,
            woken_tools: BTreeMap::new(),
            shortened: None,
        }
    }

    /// The user's words, as the program is given them.
    fn written(&mut self, text: &str) -> Json {
        let text = if self.habits.sends_named_files {
            // The model still reads it, and can read the file with its tool.
            quiet_mentions(text)
        } else {
            text.to_owned()
        };
        let mut blocks = vec![json!({ "type": "text", "text": text })];
        // A picture or a recording goes along when the agent takes it. Anything else is
        // linked, which every agent of ACP has to accept.
        blocks.extend(self.attached.drain(..).map(|file| {
            let kind = match file.kind {
                Kind::Picture if self.takes.0 => Some("image"),
                Kind::Sound if self.takes.1 => Some("audio"),
                _ => None,
            };
            match (kind, file.data) {
                (Some(kind), Some(data)) => {
                    json!({ "type": kind, "mimeType": file.mime, "data": data })
                }
                _ => json!({
                    "type": "resource_link",
                    "uri": address(&file.path),
                    "name": file.name,
                    "mimeType": file.mime,
                }),
            }
        }));
        Json::Array(blocks)
    }

    fn request(&mut self, method: &str, params: Json, what: Pending) {
        let message = self.rpc.request(method, params, what);
        self.turn.push(Output::Send(message));
    }

    fn unusable(&mut self, kind: ProblemKind, message: impl Into<String>) {
        let message = message.into();
        self.turn.push(Output::Unusable(Problem { kind, message }));
    }

    fn reply(&mut self, to: Pending, result: Result<Json, Json>) {
        let result = match result {
            Ok(result) => result,
            Err(error) => {
                let found = problem(&error);
                if matches!(to, Pending::Open) {
                    self.loading = false;
                    // A missing sign-in, a limit or an overload passes, and the session
                    // may still be there. Anything else is taken to mean that the
                    // program cannot give it back. What was said is in the history, and
                    // the new one is given it.
                    let gone = self.has_nothing(&error) || found.kind == ProblemKind::Other;
                    if gone && self.open.resume.is_some() {
                        // With the same rules, model and payer as before.
                        (self.open.resume, self.session) = (None, None);
                        return self.open_session();
                    }
                }
                return match to {
                    Pending::Add => self.turn.push(Output::Added(false)),
                    Pending::Prompt => self.end(TurnOutcome::Failed, Some(found)),
                    _ => self.turn.push(Output::Unusable(found)),
                };
            }
        };
        match to {
            Pending::Initialize => self.initialized(&result),
            Pending::SignIn => self.open_session(),
            Pending::Account => self.first_account(&result),
            Pending::Open => {
                self.loading = false;
                if self.session.is_none() {
                    self.session = owned(&result["sessionId"]);
                }
                if self.session.is_none() {
                    let message = "The agent started a session without a name.";
                    return self.unusable(ProblemKind::Protocol, message);
                }
                let modes = result["modes"]["availableModes"].as_array();
                self.offers_auto = modes.is_some_and(|all| all.iter().any(|m| m["id"] == "auto"));
                self.choose_model(&result["configOptions"]);
            }
            Pending::Mode => match mode_in(&result["configOptions"]) {
                Some("auto" | "default") => {
                    self.turn.own_checks(true);
                    let model = self.model.take();
                    self.tell_ready(model);
                }
                // Where the model has no auto mode, Claude's adapter takes one that
                // edits without asking instead.
                _ => self.set_mode("default"),
            },
            Pending::Model => {
                let now =
                    model_in(&result["configOptions"]).and_then(|m| owned(&m["currentValue"]));
                if now == self.open.model {
                    return self.ready(now);
                }
                let wanted = self.open.model.clone().unwrap_or_default();
                let now = now.unwrap_or_else(|| "another model".into());
                let message =
                    format!("openform asked for the model {wanted}, and the agent uses {now}.");
                self.unusable(ProblemKind::Other, message);
            }
            Pending::Prompt => self.finished(&result),
            Pending::Add => {
                let taken = result["outcome"] == "injected";
                self.turn.push(Output::Added(taken));
            }
        }
    }

    fn initialized(&mut self, result: &Json) {
        if result["protocolVersion"].as_u64() != Some(VERSION) {
            let message = format!(
                "The agent speaks version {} of ACP, and openform speaks {VERSION}. Install the version that openform offers.",
                result["protocolVersion"]
            );
            return self.unusable(ProblemKind::Protocol, message);
        }
        let agent = &result["agentInfo"];
        let can_resume = result["agentCapabilities"]["sessionCapabilities"]["resume"].is_object();
        self.can_resume = can_resume;
        self.steers = result["_meta"]["steering"]["supported"] == true;
        self.can_load = result["agentCapabilities"]["loadSession"] == true;
        let takes = &result["agentCapabilities"]["promptCapabilities"];
        self.takes = (takes["image"] == true, takes["audio"] == true);
        let can_resume = can_resume || self.can_load;
        self.turn.event(Body::ConnectionOpened(ConnectionOpened {
            provider: self.habits.provider.into(),
            program: owned(&agent["name"]).unwrap_or_else(|| "ACP agent".into()),
            // Grok Build has only the second one.
            version: owned(&agent["version"]).or_else(|| owned(&result["_meta"]["agentVersion"])),
            can_resume,
        }));
        let version = text(agent, "version");
        let main = version.trim_start_matches('v').split('.').next();
        let main = main.and_then(|n| n.parse::<u64>().ok());
        if let Some(first) = self.habits.too_new
            && main.is_none_or(|main| main >= first)
        {
            let version = match main {
                Some(_) => format!("This is version {version} of the agent program"),
                None => "The agent program does not say which version it is".into(),
            };
            return self.unusable(
                ProblemKind::Other,
                format!("{version}. openform does not yet know that its rules for asking you hold there, so it did not start a session. Install a version before {first}.0."),
            );
        }
        if self.account.is_none() {
            self.account_is(AccountStatus::NotReported);
        }
        if self.habits.tells_account {
            return self.request("auth/status", json!({}), Pending::Account);
        }
        let Some((account, key)) = self.habits.signs_in else {
            return self.open_session();
        };
        if self.open.access == Access::Key {
            // Grok Build does not list a key that it could not check.
            return self.request("authenticate", json!({ "methodId": key }), Pending::SignIn);
        }
        // It lists a stored sign-in only when there is one. When it is told to use one
        // all the same, it can open a window to sign in.
        let mut ways = result["authMethods"].as_array().into_iter().flatten();
        if !ways.any(|way| way["id"] == account) {
            self.account_is(AccountStatus::SignedOut);
            let message = "Nobody is signed in to the agent in openform.";
            return self.unusable(ProblemKind::SignInNeeded, message);
        }
        self.request(
            "authenticate",
            json!({ "methodId": account }),
            Pending::SignIn,
        );
    }

    /// Whether the program names the session as not there, with ACP's code for that.
    /// Claude Code writes one down at its first turn only.
    fn has_nothing(&self, error: &Json) -> bool {
        self.open.resume.as_ref().is_some_and(|session| {
            error["code"] == -32002 && error["data"]["sessionId"] == **session
        })
    }

    fn open_session(&mut self) {
        let server = self
            .open
            .server()
            .filter(|_| self.habits.own_tools.is_some());
        let tools = server.map(|(program, args)| {
            let env: Vec<_> = self
                .open
                .asks
                .iter()
                .flat_map(|at| {
                    [
                        json!({ "name": crate::TOOLS_ASKS, "value": at.folder }),
                        json!({ "name": crate::TOOLS_ASKS_KEY, "value": at.key }),
                    ]
                })
                .collect();
            json!({ "name": self.server, "command": program, "args": args, "env": env })
        });
        let servers: Vec<_> = tools.into_iter().collect();
        let mut params = json!({ "cwd": self.open.folder, "mcpServers": servers });
        if let Some(session) = self.habits.session {
            params["_meta"] = session(self.open.chats, self.open.every_change);
        }
        if !self.can_resume && !self.can_load {
            // It can never give a session back, so this is a new one.
            self.open.resume = None;
        }
        let Some(session) = self.open.resume.clone() else {
            return self.request("session/new", params, Pending::Open);
        };
        params["sessionId"] = json!(session);
        self.session = Some(session);
        self.loading = !self.can_resume;
        let method = match self.loading {
            true => "session/load",
            false => "session/resume",
        };
        self.request(method, params, Pending::Open);
    }

    fn choose_model(&mut self, options: &Json) {
        let option = model_in(options);
        let now = option.and_then(|m| owned(&m["currentValue"]));
        let offered = option.map(offered).unwrap_or_default();
        if !offered.is_empty() {
            self.turn.event(Body::ModelsListed(ModelsListed {
                provider: self.habits.provider.into(),
                models: offered.clone(),
            }));
        }
        let off = self.open.models_off.clone().unwrap_or_default();
        let is_off = |id: &str| off.iter().any(|one| one == id);
        // "default" can stand for a model that is off, so it is not trusted then.
        let held = !off.is_empty()
            && !offered.is_empty()
            && now
                .as_deref()
                .is_none_or(|now| now == "default" || is_off(now));
        // A model that openform wished for itself, which this program does not have.
        if self.open.pick_models
            && self
                .open
                .model
                .as_ref()
                .is_some_and(|wanted| !offered.iter().any(|one| one.id == *wanted))
        {
            self.open.model = None;
        }
        match &self.open.model {
            Some(model) if is_off(model) => {}
            None if held => {}
            _ => return self.choose(option, now),
        }
        let Some(other) = offered.iter().find(|m| !is_off(&m.id)) else {
            let message = "Every model of this agent is switched off. Switch one on where it is set up in openform.";
            return self.unusable(ProblemKind::Other, message);
        };
        self.open.model = Some(other.id.clone());
        self.choose(option, now);
    }

    fn choose(&mut self, option: Option<&Json>, now: Option<String>) {
        let Some(wanted) = self.open.model.clone().filter(|w| Some(w) != now.as_ref()) else {
            return self.ready(now);
        };
        let Some(id) = option.map(|o| o["id"].clone()) else {
            let message = "This agent does not let openform choose the model.";
            return self.unusable(ProblemKind::Other, message);
        };
        let params = json!({ "sessionId": self.session, "configId": id, "value": wanted });
        self.request("session/set_config_option", params, Pending::Model);
    }

    /// In "Auto", Claude Code's own auto mode decides what runs (record 0060), and
    /// its mode for asking where it has none.
    fn ready(&mut self, model: Option<String>) {
        if !self.habits.own_mode || self.open.every_change {
            return self.tell_ready(model);
        }
        self.model = model;
        self.set_mode(if self.offers_auto { "auto" } else { "default" });
    }

    fn set_mode(&mut self, mode: &str) {
        let params = json!({ "sessionId": self.session, "configId": "mode", "value": mode });
        self.request("session/set_config_option", params, Pending::Mode);
    }

    fn tell_ready(&mut self, model: Option<String>) {
        self.turn.push(Output::Ready {
            session: self.session.clone().unwrap_or_default(),
            resumed: self.open.resume.is_some(),
            model,
        });
    }

    fn finished(&mut self, result: &Json) {
        let failed = |kind, message: String| Some(Problem { kind, message });
        let (outcome, problem) = match text(result, "stopReason") {
            "end_turn" if self.failed.is_some() => (TurnOutcome::Failed, self.failed.take()),
            "end_turn" => (TurnOutcome::Completed, None),
            "cancelled" => (TurnOutcome::Stopped, None),
            "refusal" => (TurnOutcome::ModelRefused, None),
            "max_tokens" => (
                TurnOutcome::Failed,
                failed(ProblemKind::ContextFull, "The agent ran out of room for its answer. Start a new session, or ask for less at once.".into()),
            ),
            "max_turn_requests" => (
                TurnOutcome::Failed,
                failed(ProblemKind::Other, "The agent reached its limit of steps for one prompt. Send another to go on.".into()),
            ),
            other => (
                TurnOutcome::Failed,
                failed(ProblemKind::Protocol, format!("The agent ended the turn in a way that openform does not know: {other}")),
            ),
        };
        self.end(outcome, problem);
    }

    fn end(&mut self, outcome: TurnOutcome, problem: Option<Problem>) {
        for reply in self.turn.end(outcome, problem) {
            self.turn.push(Output::Send(reply));
        }
        self.tools.clear();
        self.past.append(&mut self.messages);
        self.failed = None;
    }

    fn notice(&mut self, method: &str, params: &Json) {
        if method == ACCOUNT {
            self.account(params);
            return;
        }
        if method != "session/update" {
            if self.habits.wakes && self.is_mine(params) {
                self.left(method, params);
            }
            let own = self.habits.own_notices;
            if own.is_some_and(|own| method.starts_with(own)) {
                return;
            }
            return self.turn.unknown(method, params.clone());
        }
        if self.loading && self.is_mine(params) {
            return;
        }
        if !self.is_mine(params) {
            let works = matches!(
                text(&params["update"], "sessionUpdate"),
                "agent_message_chunk"
                    | "agent_thought_chunk"
                    | "plan"
                    | "tool_call"
                    | "tool_call_update"
            );
            if works && self.is_another(params) {
                return self.turn.unasked_turn();
            }
            return self.turn.ignore(method, IgnoredReason::OtherSession);
        }
        let update = &params["update"];
        if self.is_woken(params) {
            return self.woken_works(update);
        }
        match text(update, "sessionUpdate") {
            "compaction_update" => self.shortened(update),
            "compaction_summary_chunk" => {}
            "agent_message_chunk" => self.piece(PreviewOf::Reply, update),
            "agent_thought_chunk" => self.piece(PreviewOf::Thinking, update),
            "plan" => self.turn.plan(&update["entries"], "content"),
            "tool_call" => self.tool(update, true),
            "tool_call_update" => self.tool(update, false),
            // Claude's adapter says here how much of the plan is used.
            "usage_update" => {
                let sent = &update["_meta"]["_claude/rateLimit"];
                if self.open.access == Access::Account
                    && let Some(used) = usage::claude(self.habits.provider, sent)
                {
                    self.turn.event(Body::UsageReported(used));
                }
            }
            skipped if SKIPPED.contains(&skipped) => {}
            other => self
                .turn
                .unknown(&format!("session/update {other}"), update.clone()),
        }
    }

    fn is_mine(&self, params: &Json) -> bool {
        self.session.is_some() && params["sessionId"].as_str() == self.session.as_deref()
    }

    /// Follows the commands that the program leaves running. When one ends, it begins a
    /// turn to report that. The user would pay for it without having asked, so it is
    /// stopped, and the session goes on.
    fn left(&mut self, method: &str, params: &Json) {
        let update = &params["update"];
        match method {
            "_x.ai/task_backgrounded" => {
                let left = Left {
                    call: name(&update["tool_call_id"]).unwrap_or_default(),
                    command: text(update, "command").into(),
                };
                self.turn.goes_on(&left.call);
                self.left_running
                    .insert(text(update, "task_id").into(), left);
            }
            // The other ones it tells the AI in the turn that runs.
            "_x.ai/task_completed" if update["will_wake"] != true => {
                let task = &update["task_snapshot"]["task_id"];
                let left = self.left_running.remove(task.as_str().unwrap_or_default());
                if let Some(left) = left {
                    self.turn.is_over(&left.call);
                }
            }
            "_x.ai/queue/changed" => {
                let turn = text(params, "runningPromptId");
                let Some(left) = turn
                    .strip_prefix("task-completed-")
                    .and_then(|task| self.left_running.remove(task))
                else {
                    return;
                };
                self.turn.is_over(&left.call);
                self.woken_tools.clear();
                self.woken = Some(turn.into());
                // A prompt of the user's waits behind it, and a cancel could end that.
                if self.turn.is_running() {
                    let message = format!(
                        "A command that the agent had left running has ended: {}\nThe agent works on that first, which uses your plan or your key. Your request comes after it.",
                        left.command
                    );
                    return self.turn.tell(ProblemKind::Other, &message);
                }
                let cancel = json!({ "sessionId": self.session });
                let cancel = self.rpc.notice("session/cancel", Some(cancel));
                self.turn.push(Output::Send(cancel));
                self.turn.unwanted(true);
                let message = format!(
                    "A command that the agent had left running has ended: {}\nThe agent began to work on that by itself, and openform stopped it, because it uses your plan or your key. Send a prompt to go on.",
                    left.command
                );
                self.turn.tell(ProblemKind::Other, &message);
            }
            "_x.ai/session_notification"
                if update["sessionUpdate"] == "turn_completed"
                    && update["prompt_id"].as_str() == self.woken.as_deref() =>
            {
                self.turn.unwanted(false);
                // The user's next turn may use the same names.
                self.woken_tools.clear();
            }
            _ => {}
        }
    }

    /// Whether this belongs to a turn that a command began, and not to the user's.
    fn is_woken(&self, params: &Json) -> bool {
        let turn = params["_meta"]["promptId"].as_str();
        let call = name(&params["update"]["toolCallId"]);
        self.woken.is_some()
            && (turn == self.woken.as_deref()
                || turn.is_none() && call.is_some_and(|call| self.woken_tools.contains_key(&call)))
    }

    /// What it says is passed over, and so are looks at files. Anything else has to ask,
    /// and gets no yes.
    fn woken_works(&mut self, update: &Json) {
        let Some(call) = name(&update["toolCallId"]) else {
            return self
                .turn
                .ignore("session/update text", IgnoredReason::OtherTurn);
        };
        let real = update.pointer(self.habits.tool_name).and_then(Json::as_str);
        let free = real.map(|name| self.habits.harmless.contains(&name));
        let known = self.woken_tools.entry(call).or_insert(false);
        *known = free.unwrap_or(*known);
        if !*known && matches!(text(update, "status"), "in_progress" | "completed") {
            return self.turn.unasked_turn();
        }
        self.turn.ignore("tool call", IgnoredReason::OtherTurn);
    }

    /// Whether this is about a command that was left running, and not a new tool.
    fn is_left(&self, call: &str) -> bool {
        !self.turn.has_open(call) && self.left_running.values().any(|left| left.call == call)
    }

    fn shortened(&mut self, update: &Json) {
        let this = owned(&update["compactionId"]);
        if text(update, "status") != "completed" || this.is_some() && this == self.shortened {
            return;
        }
        self.shortened = this;
        let message = "The agent shortened the earlier conversation to make room. It may have lost details, so repeat what matters.";
        self.turn.tell(ProblemKind::Other, message);
    }

    /// Before the session. Whoever does not know what it will use may use anything.
    fn first_account(&mut self, status: &Json) {
        if !self.account(status) {
            return;
        }
        let message = match self.account {
            Some(AccountStatus::SignedIn | AccountStatus::NotNeeded) => {
                return self.open_session();
            }
            Some(AccountStatus::SignedOut) => {
                if self.open.access == Access::Key {
                    "Claude Code says that it has no key. Add your key once more in Settings, then try again."
                } else {
                    "Nobody is signed in to your Claude Code. Run `claude auth login` in a terminal, sign in there, and try again."
                }
            }
            _ => {
                "Claude Code did not say whether it would use your plan or a key, so openform did not start a session. Open Claude Code once yourself and see that it works, then try again."
            }
        };
        self.unusable(ProblemKind::SignInNeeded, message);
    }

    /// ACP's proposal for telling whose account is in use. What the account is
    /// called may be somebody's address, so it is not kept. Gives false when it is not
    /// what the user chose, which ends the program.
    fn account(&mut self, params: &Json) -> bool {
        let accounts = params["accounts"].as_array().into_iter().flatten();
        let key = accounts
            .filter(|a| a["active"] == true)
            .any(|a| !["", "account"].contains(&text(&a["_meta"]["claudeCode"], "kind")));
        let status = match text(params, "state") {
            "authenticated" if key => AccountStatus::NotNeeded,
            "authenticated" => AccountStatus::SignedIn,
            "unauthenticated" => AccountStatus::SignedOut,
            _ => AccountStatus::NotReported,
        };
        self.account_is(status);
        // Claude Code takes whatever it finds, and a key before a plan.
        let other = match (self.open.access, status) {
            (Access::Key, AccountStatus::SignedIn) => {
                "You chose to use a key, and Claude Code would use the plan of your account. openform has ended it. Check your key, or choose your plan."
            }
            (Access::Account, AccountStatus::NotNeeded) => {
                "You chose your plan, and Claude Code would use a key that it found. openform has ended it. Sign in to your plan in Claude Code, or choose the key."
            }
            _ => return true,
        };
        self.unusable(ProblemKind::SignInNeeded, other);
        false
    }

    fn account_is(&mut self, status: AccountStatus) {
        if self.account.replace(status) != Some(status) {
            self.turn.event(Body::AccountChanged(AccountChanged {
                provider: self.habits.provider.into(),
                status,
            }));
        }
    }

    fn piece(&mut self, of: PreviewOf, update: &Json) {
        let message = &*limits::name(text(update, "messageId"));
        if self.past.contains(message) {
            return self
                .turn
                .ignore("session/update text", IgnoredReason::OtherTurn);
        }
        if !self.turn.is_running() {
            return self.turn.outside();
        }
        if !message.is_empty() {
            self.messages.insert(message.into());
        }
        self.went_on();
        let said = text(&update["content"], "text");
        let error = self.habits.error_in_reply;
        if of == PreviewOf::Reply && error.is_some_and(|e| said.trim_start().starts_with(e)) {
            self.failed = Some(said_problem(said));
            return;
        }
        // Pictures and links have no place in a reply yet.
        self.turn
            .text(of, message, text(&update["content"], "text"));
    }

    /// After an error it tried again by itself.
    fn went_on(&mut self) {
        if let Some(Problem { kind, message }) = self.failed.take() {
            self.turn.problem(kind, &message, false);
        }
    }

    /// The first sight of a tool starts it, whichever message that is. Gives false
    /// when it has no place in this turn, or ended it.
    fn see(&mut self, name: &str, call: &str, update: &Json, new: bool) -> bool {
        if !new && self.is_left(call) {
            self.turn.ignore(name, IgnoredReason::AlreadyFinished);
            if matches!(text(update, "status"), "in_progress" | "completed") {
                self.turn.still_moves();
            }
            return false;
        }
        if self.turn.is_new_outside(call) {
            self.turn.outside();
            return false;
        }
        if self.turn.is_late(name, call, new) {
            if matches!(text(update, "status"), "in_progress" | "completed") {
                self.turn.still_moves();
            }
            if matches!(text(update, "status"), "completed" | "failed") {
                self.turn.is_over(call);
            }
            return false;
        }
        self.went_on();
        let first = !self.tools.contains_key(call);
        let known = self.tools.entry(call.into()).or_insert_with(Known::new);
        let next = known.next(update, &self.open.folder);
        if let Some(input) = update.get("rawInput").filter(|i| !i.is_null()) {
            // Later messages often repeat only a part. OpenCode's question leaves
            // out the folder, for example. The newest value of each field counts.
            match (&mut known.input, input) {
                (Json::Object(old), Json::Object(new)) => old.extend(new.clone()),
                (old, new) => *old = new.clone(),
            }
        }
        let edits: Vec<_> = content(update, "diff").map(Edit::read).collect();
        if !edits.is_empty() {
            known.edits = edits;
        }
        let places = places_in(update);
        if !places.is_empty() {
            known.places = places;
        }
        let title = update["title"].as_str();
        let title = match self.habits.title_ends_at {
            Some(end) => title.map(|t| t.split(end).next().unwrap_or(t)),
            None => title,
        };
        let ended = matches!(text(update, "status"), "completed" | "failed");
        let real = update.pointer(self.habits.tool_name).and_then(Json::as_str);
        // A title at the end is a result, not a name.
        let is_name = !ended || self.habits.tool_name != TITLE;
        let own = self.habits.own_tools.filter(|_| self.open.tools.is_some());
        let own = real.filter(|_| is_name).zip(own);
        let through = own.is_some_and(|(name, own)| own.is_through(name));
        if let Some((name, own)) = own {
            let tool = own.named(name, &known.input, &self.server);
            // The input tells it, and a later message can hold another one.
            known.own = tool.is_some() || (known.own && !through);
            known.shows = tool == Some("show") || (known.shows && !through);
        }
        let is_own = known.own;
        let named = real.filter(|_| is_name).and_then(|name| {
            let is_in = |all: &[&str]| all.contains(&name);
            let free = is_own || is_in(self.habits.harmless);
            let other = through && has(&known.input);
            (free || other || is_in(self.habits.must_ask)).then_some(free)
        });
        if let Some(called) = owned(&update["kind"]) {
            known.called = Some(called);
        }
        // The kind is that of the program's own tool, and says nothing of the one meant.
        let kind = update["kind"].as_str().filter(|_| !(through && is_own));
        known.judge(kind, named);
        if real.is_some_and(|name| is_name && self.habits.web.contains(&name)) {
            known.web = true;
        }
        if known.web && matches!(known.kind, ToolKind::Other | ToolKind::Search) {
            known.kind = ToolKind::Web;
        }
        // The real command counts for more than what the agent calls it.
        let plain = |title: &str| {
            let title = title.replace(&self.server, crate::TOOLS_SERVER);
            // goose writes it with spaces.
            let spaced = |name: &str| name.replace('_', " ");
            title.replace(&spaced(&self.server), &spaced(crate::TOOLS_SERVER))
        };
        let title = title.map(|title| match self.habits.own_tools {
            Some(OwnTools::Noted) => plain(title),
            _ if is_own => plain(title),
            _ => title.to_owned(),
        });
        let words = title.as_deref().unwrap_or_default();
        let words: Vec<_> = words.split(|c: char| !c.is_alphanumeric()).collect();
        let named = crate::TOOLS.into_iter().filter(|t| words.contains(t));
        known.names.extend(named);
        let title = command_in(&known.input).or(title);
        if let Some(title) = title {
            known.title = title;
        }
        let title = if known.title.is_empty() {
            "A tool without a name".into()
        } else if let Some(helper) = sent_to(&known.input) {
            // The chat shows it as the lead speaking to this helper.
            format!("{helper}: {}", known.title)
        } else {
            known.title.clone()
        };
        let (kind, must_ask) = (known.kind, known.must_ask);
        if first {
            // Claude's adapter says which call started the helper that takes this step.
            let parent = update["_meta"]["claudeCode"]["parentToolUseId"].as_str();
            let agent = parent
                .and_then(|parent| self.tools.get(parent))
                .and_then(|k| owned(&k.input["subagent_type"]));
            self.turn.tool_started(NewTool {
                call: call.into(),
                kind,
                label: title,
                must_ask,
                agent,
            });
        } else {
            self.turn.tool_renamed(call, &title);
            self.turn.tool_is(call, kind, must_ask);
        }
        let asks = name == ASKS;
        match next {
            Next::Same if asks => {}
            Next::Same => self.moved(call),
            // It asks for the new thing, which is as it should be.
            Next::More | Next::Other if asks => self.turn.replaced(call),
            Next::More => self.turn.uncovered(call),
            Next::Other => return !self.turn.changed(call),
        }
        true
    }

    /// Tells the user when a tool works in another folder than the question said.
    /// OpenCode names the right one only just after it has asked.
    fn moved(&mut self, call: &str) {
        let session = &self.open.folder;
        let Some(known) = self.tools.get_mut(call) else {
            return;
        };
        let now = folder_in(&known.input, session);
        let Some(asked) = &mut known.asked else {
            return;
        };
        let place = |folder: &Option<String>| folder.clone().unwrap_or_else(|| session.clone());
        let (before, after) = (place(&asked.folder), place(&now));
        asked.folder = now;
        if same_path(&before, &after, session) {
            return;
        }
        let request = asked.request.clone();
        let again = question(known, &request, session);
        let shown =
            again.is_some_and(|(title, details)| self.turn.show_again(call, title, details));
        if !shown && self.turn.is_allowed(call) {
            let label = self.turn.label(call);
            let message = format!(
                "The agent works in another folder than its question showed: {label}\nThe question showed {before}, and it works in {after}. Check what it changed there."
            );
            self.turn.problem(ProblemKind::Protocol, &message, false);
        }
    }

    fn tool(&mut self, update: &Json, new: bool) {
        let Some(call) = &name(&update["toolCallId"]) else {
            let message = "The agent used a tool without giving it a name.";
            return self.turn.problem(ProblemKind::Protocol, message, false);
        };
        if !self.see("tool call", call, update, new) {
            return;
        }
        let status = text(update, "status");
        let said = said_in(update);
        let runs = self
            .tools
            .get(call)
            .is_some_and(|k| command_in(&k.input).is_some());
        if runs && matches!(status, "in_progress" | "completed") {
            self.output(call, &said);
        }
        // What a helper tells the lead when it is done, without the program's own footnotes.
        let sent = self
            .tools
            .get(call)
            .and_then(|k| sent_to(&k.input))
            .is_some();
        if sent && status == "completed" {
            let end = ["agentId:", "<usage>"]
                .iter()
                .filter_map(|m| said.find(m))
                .min();
            self.output(call, said[..end.unwrap_or(said.len())].trim_end());
        }
        if matches!(status, "completed" | "failed")
            && !self.match_noted(call)
            && status == "completed"
            && self.tools.get(call).is_some_and(|known| known.by_name)
            && self.turn.changed(call)
        {
            return;
        }
        match status {
            "in_progress" => self.turn.tool_works(call),
            "completed" => {
                let known = self.tools.remove(call);
                if let Some(known) = known.as_ref().filter(|k| k.shows) {
                    let asked = self.habits.own_tools.map(|own| own.arguments(&known.input));
                    self.turn.tool_shows(call, asked.unwrap_or(&known.input));
                }
                let raw = || self.habits.own_tools?.answer(update);
                let answer = known.as_ref().filter(|k| k.own);
                let answer =
                    answer.and_then(|_| Some(&*said).filter(|s| !s.is_empty()).or_else(raw));
                let answer = answer.map(|s| s.chars().take(2000).collect());
                let files = known.map(|k| k.edits).filter(|e| !e.is_empty());
                let files = files.map(|e| e.iter().map(Edit::shown).collect());
                self.turn.tool_ended(call, Said::Completed, files, answer);
            }
            "failed" => {
                self.tools.remove(call);
                let why = Some(said).filter(|s| !s.is_empty());
                // Its words alone prove nothing: a refusal by the program's own
                // rules, or a wrong input, looks just the same.
                let ran = has_run(&update["rawOutput"]);
                self.turn.tool_ended(call, Said::Failed { ran }, None, why);
            }
            _ => {}
        }
    }

    /// The calls that the server noted, each with when it came.
    fn noted(&self) -> Vec<(u64, String)> {
        let called = self.open.called.as_deref().filter(|_| {
            let noted = matches!(self.habits.own_tools, Some(OwnTools::Noted));
            noted && self.open.tools.is_some()
        });
        let Some(Now::Text(all)) = called.map(|called| self.files.now(called)) else {
            return vec![];
        };
        let read = |line: &str| {
            let (at, tool) = line.split_once(' ')?;
            Some((at.parse().ok()?, tool.to_owned()))
        };
        // One that cannot be read keeps its place, and fits no step.
        all.lines()
            .map(|line| read(line).unwrap_or_default())
            .collect()
    }

    /// Finds the call at openform's own server that this step stands for. Its title
    /// alone proves nothing.
    fn match_noted(&mut self, call: &str) -> bool {
        let noted = self.noted();
        let Some(known) = self.tools.get_mut(call) else {
            return false;
        };
        let goes_somewhere = !known.places.is_empty() || under(&known.input, HOST).any(has);
        if known.kind != ToolKind::Other || known.certain || goes_somewhere {
            return false;
        }
        let now = self.files.clock();
        let fits = |(at, (when, tool)): (usize, &(u64, String))| {
            let fits = !self.matched.contains(&at)
                && now.abs_diff(*when) <= SOON
                && known.names.contains(&**tool);
            fits.then_some(at)
        };
        let Some(at) = noted.iter().enumerate().find_map(fits) else {
            return false;
        };
        self.matched.insert(at);
        known.shows = noted[at].1 == "show";
        (known.own, known.must_ask) = (true, false);
        self.turn.tool_is(call, ToolKind::Other, false);
        true
    }

    /// Each message carries all of the output so far, so only the rest is new.
    fn output(&mut self, call: &str, all: &str) {
        let Some(known) = self.tools.get_mut(call) else {
            return;
        };
        if let Some(new) = all.strip_prefix(&known.output) {
            let new = new.to_owned();
            known.output = all.into();
            self.turn.tool_output(call, &new);
        }
    }

    /// Whether this is about a session beside the one that is open. openform opens no
    /// other, so it is that of a helper which the program started.
    fn is_another(&self, params: &Json) -> bool {
        let session = params["sessionId"].as_str();
        self.session.is_some() && session.is_some_and(|it| self.session.as_deref() != Some(it))
    }

    fn asked(&mut self, id: &Json, method: &str, params: &Json) {
        if method != ASKS {
            let reply = self.rpc.not_supported(id, method);
            self.turn.push(Output::Send(reply));
            return self.turn.unknown(method, params.clone());
        }
        let outcome =
            |rpc: &Rpc<Pending>, outcome: Json| rpc.answer(id, json!({ "outcome": outcome }));
        let no = outcome(&self.rpc, json!({ "outcome": "cancelled" }));
        if !self.is_mine(params) {
            self.turn.push(Output::Send(no));
            if self.is_another(params) {
                return self.turn.unasked_turn();
            }
            // One that names no session at all cannot be read either.
            return self.turn.ignore(method, IgnoredReason::OtherSession);
        }
        let asked = &params["toolCall"];
        let of_woken =
            name(&asked["toolCallId"]).is_some_and(|c| self.woken_tools.contains_key(&c));
        if of_woken || self.turn.is_unwanted() {
            return self.turn.push(Output::Send(no));
        }
        let Some(call) = &name(&asked["toolCallId"]) else {
            return self.turn.refuse(None, no, "openform cannot read");
        };
        if !self.see(method, call, asked, false) {
            self.turn.push(Output::Send(no));
            return self.turn.still_moves();
        }
        let Some(options) = options_in(params) else {
            return self.turn.refuse(Some(call), no, "openform cannot read");
        };
        let Some(known) = self.tools.get_mut(call) else {
            return;
        };
        known.find_change();
        known.find_replaced(&*self.files, &self.open.folder);
        known.asked = Some(Asked {
            input: known.input.clone(),
            edits: known.edits.clone(),
            places: known.places.clone(),
            called: known.called.clone(),
            folder: folder_in(&known.input, &self.open.folder),
            request: asked.clone(),
        });
        // Some of openform's tools take nothing, so there is no more to say of them.
        // Then the server has to have seen the call in the end.
        known.by_name = known.kind == ToolKind::Other
            && !known.names.is_empty()
            && !has(&known.input)
            && self.open.tools.is_some()
            && matches!(self.habits.own_tools, Some(OwnTools::Noted));
        let Some((title, details)) = question(known, asked, &self.open.folder) else {
            let why = "does not say what it wants to do";
            return self.turn.refuse(Some(call), no, why);
        };
        let option = |kind: &str| {
            let option = options.iter().find(|o| o["kind"] == kind)?;
            let chosen = json!({ "outcome": "selected", "optionId": option["optionId"] });
            Some(outcome(&self.rpc, chosen))
        };
        let is_named = |own: OwnTools| {
            let real = asked.pointer(self.habits.tool_name).and_then(Json::as_str);
            real.is_some_and(|real| {
                own.is_through(real) && own.named(real, &asked["rawInput"], &self.server).is_some()
            })
        };
        // The user agreed to these tools with the connection (0035), so nobody is asked.
        if known.own
            && !known.must_ask
            && self.habits.own_tools.is_some_and(is_named)
            && let Some(yes) = option("allow_once")
        {
            known.asked = None;
            self.turn.push(Output::Send(yes));
            return self.turn.still_moves();
        }
        let mut answers = vec![];
        for (decision, kind) in [
            (Decision::AllowOnce, "allow_once"),
            (Decision::AllowForSession, "allow_always"),
        ] {
            if decision == Decision::AllowForSession && !self.habits.always_is_for_session {
                continue;
            }
            answers.extend(option(kind).map(|reply| (decision, reply)));
        }
        // A person can always say no. "reject_always" is never used for that: one
        // no must not become a rule.
        let refuse = option("reject_once").unwrap_or_else(|| no.clone());
        answers.push((Decision::Refuse, refuse));
        // Nothing of a program that openform does not know: it does not know what
        // that one's tools do.
        let provider = self.habits.provider;
        let removes = matches!(known.called.as_deref(), Some("delete" | "move"));
        let wish = ordinary::Wish {
            kind: known.kind,
            details: &details,
            folder: &self.open.folder,
            removes,
            made: &self.turn.made,
            searches_web: known.kind == ToolKind::Web
                && known.input["query"].is_string()
                && details.hosts.is_none(),
        };
        let checked = if details.extra_access.is_some() {
            // What leads elsewhere is told beside the question, and is the user's.
            ordinary::Check::Ask(ordinary::Why::Outside)
        } else if !["claude", "gemini", "grok", "opencode"].contains(&provider) {
            // openform does not know what that one's tools do.
            ordinary::Check::Ask(ordinary::Why::Unsure)
        } else {
            ordinary::check(&wish)
        };
        let summary = ordinary::summary(&wish);
        let mut details = details;
        // In Manual the card says what it always said.
        let check = if self.open.every_change {
            ordinary::Check::Ask(ordinary::Why::Unsure)
        } else {
            ordinary::explain(&mut details, summary, &checked);
            checked
        };
        let makes = if known.kind == ToolKind::Edit && !removes {
            ordinary::makes(&self.open.folder, &details)
        } else {
            vec![]
        };
        self.turn.asked(Question {
            call: call.clone(),
            title,
            details,
            about: About::Use,
            check,
            makes,
            answers,
            withdraw: no,
        });
    }
}

const ACCOUNT: &str = "auth/status_update";
const ASKS: &str = "session/request_permission";

/// The answers that the agent takes. Two with one name cannot be told apart, and
/// a no could be taken for a yes.
fn options_in(params: &Json) -> Option<&[Json]> {
    let options = params["options"].as_array()?;
    let mut names = BTreeSet::new();
    let clear = options.iter().all(|o| {
        o["optionId"]
            .as_str()
            .is_some_and(|name| names.insert(name))
    });
    clear.then_some(options)
}

/// What to show the user, or nothing when the agent does not say what it wants.
/// `asked` is the tool as the request has it, and `session` the session's folder.
fn question(known: &Known, asked: &Json, session: &str) -> Option<(String, ApprovalDetails)> {
    let command = command_in(&known.input);
    let mut files: Vec<_> = known.edits.iter().map(Edit::shown).collect();
    // For a command, a location is only the folder that it runs in.
    if known.kind != ToolKind::Command {
        for path in &known.places {
            // Beside its changes, the project's own folder is where the tool runs, not a file.
            let folder = !files.is_empty() && path == session;
            if !folder && !files.iter().any(|f| f.path == *path) {
                files.push(FileChange {
                    path: path.clone(),
                    diff: None,
                    left_out_bytes: None,
                });
            }
        }
    }
    let hosts: Vec<_> = HOST
        .iter()
        .filter_map(|name| owned(&known.input[*name]))
        .collect();
    let says_what = says_what(&known.input);
    if has_odd_folder(&known.input)
        || !says_what && files.is_empty() && !known.by_name
        || files.iter().any(|f| f.path.is_empty())
    {
        return None;
    }
    // OpenCode asks for these first, and then once more for the command itself.
    let outside = asked["rawInput"]["directories"].as_array();
    let outside = outside.into_iter().flatten().filter_map(Json::as_str);
    // Its title need not say so, and a path alone looks like any other change.
    let gone = (known.called.as_deref() == Some("delete")).then(|| "This deletes files".to_owned());
    let outside: Vec<_> = outside
        .map(|folder| format!("Use a folder outside the project: {folder}"))
        .chain(known.wider.iter().cloned())
        .chain(gone)
        .collect();
    // A name that the agent made up must not stand for a command.
    let title = if known.kind == ToolKind::Command && command.is_none() && says_what {
        known.input.to_string()
    } else {
        known.title.clone()
    };
    let mut raw = json!({ "request": asked, "input": known.input });
    let mut left_out = None;
    if limits::is_long(&raw) || limits::has_secrets(&raw) {
        let before = raw.to_string().len();
        without_changes(&mut raw, &known.edits);
        // A long command is sent again in the title and the input. It is shown
        // whole as the command, so its copies need not be kept as well.
        // A command that is itself over the limit is still refused.
        let fits = |command: &&str| limits::is_long(&raw) && !limits::is_long(&json!(command));
        if let Some(command) = command.as_deref().filter(fits) {
            without_copies(&mut raw, command);
        }
        left_out = Some(before.saturating_sub(raw.to_string().len()) as u64);
    }
    let details = ApprovalDetails {
        command,
        folder: folder_in(&known.input, session),
        reason: owned(&known.input[REASON]),
        hosts: (!hosts.is_empty()).then_some(hosts),
        files: (!files.is_empty()).then_some(files),
        extra_access: (!outside.is_empty()).then_some(outside),
        raw,
        raw_left_out_bytes: left_out,
        ..Default::default()
    };
    Some((title, details))
}

impl Adapter for Acp {
    fn connect(&mut self) -> Vec<Output> {
        // No file or terminal access is offered, so the agent uses its own tools,
        // and asks first.
        let params = json!({
            "protocolVersion": VERSION,
            // So Claude's adapter does not call it a tool when it shortens the
            // conversation.
            "clientCapabilities": { "session": { "compaction": {} } },
            "clientInfo": { "name": "openform", "version": env!("CARGO_PKG_VERSION") },
        });
        self.request("initialize", params, Pending::Initialize);
        self.turn.take()
    }

    fn can_prompt(&self) -> Result<(), CommandError> {
        Ok(())
    }

    fn attach(&mut self, files: Vec<Attached>) {
        self.attached = files;
    }

    fn prompt(&mut self, text: &str) -> Vec<Output> {
        self.turn.begin();
        // What was called before has nothing to do with this turn.
        self.matched = (0..self.noted().len()).collect();
        let prompt = self.written(text);
        let params = json!({ "sessionId": self.session, "prompt": prompt });
        self.request("session/prompt", params, Pending::Prompt);
        self.turn.take()
    }

    fn can_add(&self) -> bool {
        self.steers
    }

    fn add(&mut self, text: &str) -> Vec<Output> {
        // "Promptrequired": with no turn running it keeps nothing, and begins none.
        let params = json!({
            "sessionId": self.session,
            "prompt": self.written(text),
            "_meta": { "steering": { "idleBehavior": "promptRequired" } },
        });
        self.request("_session/steering", params, Pending::Add);
        self.turn.take()
    }

    fn stop(&mut self) -> Vec<Output> {
        // Every open question must still be answered after a cancel.
        let replies = self.turn.stop();
        let cancel = self
            .rpc
            .notice("session/cancel", Some(json!({ "sessionId": self.session })));
        self.turn.push(Output::Send(cancel));
        for reply in replies {
            self.turn.push(Output::Send(reply));
        }
        self.turn.take()
    }

    fn receive(&mut self, line: &[u8]) -> Vec<Output> {
        match self.rpc.read(line) {
            Message::Request { id, method, params } => self.asked(&id, &method, &params),
            Message::Notice { method, params } => self.notice(&method, &params),
            Message::Reply { to, result } => self.reply(to, result),
            Message::NotJson(line) => self.turn.unknown(NOT_JSON, line),
            Message::Stray => {
                let message = "The agent answered a question that openform never asked. openform passed over the answer.";
                self.turn.problem(ProblemKind::Protocol, message, false);
            }
        }
        self.turn.take()
    }

    fn turn(&mut self) -> &mut Turn {
        &mut self.turn
    }
}
