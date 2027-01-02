//! JSON-RPC, as far as both protocols share it: one message on each line.

use std::collections::BTreeMap;

use serde_json::{Value as Json, json};

/// What a line that is no JSON object is called in the history.
pub const NOT_JSON: &str = "openform/not-json";

/// The requests we sent and are waiting for. `P` says what each was.
pub struct Rpc<P> {
    /// ACP wants `"jsonrpc": "2.0"` in every message. Codex leaves it out.
    named: bool,
    next: i64,
    pending: BTreeMap<i64, P>,
}

pub enum Message<P> {
    Request {
        id: Json,
        method: String,
        params: Json,
    },
    Notice {
        method: String,
        params: Json,
    },
    Reply {
        to: P,
        result: Result<Json, Json>,
    },
    /// Not a message at all. It is the line, as far as it is text.
    NotJson(Json),
    /// The answer to nothing that we asked.
    Stray,
}

impl<P> Rpc<P> {
    pub fn new(named: bool) -> Self {
        Self {
            named,
            next: 0,
            pending: BTreeMap::new(),
        }
    }

    fn message(&self, mut message: Json) -> Json {
        if self.named {
            message["jsonrpc"] = json!("2.0");
        }
        message
    }

    pub fn request(&mut self, method: &str, params: Json, what: P) -> Json {
        self.next += 1;
        self.pending.insert(self.next, what);
        self.message(json!({ "id": self.next, "method": method, "params": params }))
    }

    pub fn notice(&self, method: &str, params: Option<Json>) -> Json {
        let mut message = json!({ "method": method });
        if let Some(params) = params {
            message["params"] = params;
        }
        self.message(message)
    }

    pub fn answer(&self, id: &Json, result: Json) -> Json {
        self.message(json!({ "id": id, "result": result }))
    }

    /// No request may be left hanging, so one we do not know gets this.
    pub fn not_supported(&self, id: &Json, method: &str) -> Json {
        let message = format!("openform does not support {method}");
        self.message(json!({ "id": id, "error": { "code": -32601, "message": message } }))
    }

    pub fn read(&mut self, line: &[u8]) -> Message<P> {
        let message = serde_json::from_slice::<Json>(line).ok();
        let Some(mut message) = message.filter(Json::is_object) else {
            return Message::NotJson(String::from_utf8_lossy(line).trim_end().into());
        };
        let params = message["params"].take();
        let id = message.get("id").filter(|id| !id.is_null()).cloned();
        if let Some(method) = message["method"].as_str() {
            let method = method.to_owned();
            return match id {
                Some(id) => Message::Request { id, method, params },
                None => Message::Notice { method, params },
            };
        }
        let to = id.and_then(|id| self.pending.remove(&id.as_i64()?));
        let Some(to) = to else {
            return Message::Stray;
        };
        let result = match message.get_mut("error") {
            // Some send "error": null beside the result.
            Some(error) if !error.is_null() => Err(error.take()),
            _ => Ok(message["result"].take()),
        };
        Message::Reply { to, result }
    }
}
