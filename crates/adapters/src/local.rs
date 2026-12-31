//! Models that run on the user's own computer, through Ollama or LM Studio. They are
//! given to OpenCode as providers of its own, so that it asks as for any other model.
//!
//! shortcut: only the usual address of each program is looked at, not `OLLAMA_HOST`
//! or a changed port; add a setting when somebody needs one.

use std::time::Duration;

use serde_json::{Map, Value as Json, json};

/// The start of the name of each provider that openform adds. Not "ollama" or
/// "lmstudio", which would overwrite what the user set up under those names.
const PREFIX: &str = "local-";

#[derive(Debug, Clone, Copy)]
struct Server {
    id: &'static str,
    title: &'static str,
    /// This computer, and nowhere else.
    address: &'static str,
    list: &'static str,
}

const OLLAMA: Server = Server {
    id: "local-ollama",
    title: "Ollama",
    address: "http://127.0.0.1:11434",
    list: "/api/tags",
};
const LM_STUDIO: Server = Server {
    id: "local-lmstudio",
    title: "LM Studio",
    address: "http://127.0.0.1:1234",
    list: "/v1/models",
};

/// One model that a program on this computer offers now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Local {
    server: &'static str,
    title: &'static str,
    address: &'static str,
    pub model: String,
}

impl Local {
    /// As OpenCode names it.
    pub fn id(&self) -> String {
        format!("{}/{}", self.server, self.model)
    }

    /// For the user.
    pub fn name(&self) -> String {
        format!("{}/{}", self.title, self.model)
    }
}

/// Whether a model's name in OpenCode is one that openform added.
pub fn is_local(id: &str) -> bool {
    id.starts_with(PREFIX)
}

/// Asks the programs on this computer what they offer. One that is not there, or
/// does not answer at once, offers nothing.
pub fn find() -> Vec<Local> {
    [OLLAMA, LM_STUDIO]
        .into_iter()
        .flat_map(|server| read(server, ask(server).unwrap_or_default()))
        .collect()
}

#[allow(
    clippy::disallowed_methods,
    reason = "only what models there are, from two fixed addresses on this computer"
)]
fn ask(server: Server) -> Option<Json> {
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_millis(400)))
        // Neither a proxy nor another address comes between.
        .proxy(None)
        .max_redirects(0)
        .build();
    let url = format!("{}{}", server.address, server.list);
    let agent = ureq::Agent::new_with_config(config);
    let mut reply = agent.get(url).call().ok()?;
    let text = reply.body_mut().read_to_vec().ok()?;
    let mut list: Json = serde_json::from_slice(&text).ok()?;
    // Ollama's list says what a model can do only in newer versions. Else each is asked about.
    if server.id == OLLAMA.id {
        let show = format!("{}/api/show", server.address);
        for one in list["models"].as_array_mut().into_iter().flatten() {
            if one["capabilities"].is_null() {
                let asked = json!({ "model": one["name"] }).to_string();
                let told = agent.post(&show).send(asked).ok().and_then(|mut reply| {
                    serde_json::from_slice::<Json>(&reply.body_mut().read_to_vec().ok()?).ok()
                });
                if let Some(told) = told {
                    one["capabilities"] = told["capabilities"].clone();
                }
            }
        }
    }
    Some(list)
}

/// Both lists, Ollama's under "models" and LM Studio's under "data". Left out are
/// those that cannot use tools, so could make nothing, and Ollama's that run on its
/// servers, which are not on this computer and may cost money.
fn read(server: Server, list: Json) -> Vec<Local> {
    let all = list.get("models").or_else(|| list.get("data"));
    let all = all.and_then(Json::as_array).into_iter().flatten();
    all.filter(|one| {
        let can = one["capabilities"].as_array();
        one["remote_host"].is_null() && can.is_none_or(|can| can.iter().any(|c| c == "tools"))
    })
    .filter_map(|one| one["name"].as_str().or_else(|| one["id"].as_str()))
    .filter(|name| !name.ends_with("cloud") && !name.contains("embed"))
    .map(|name| Local {
        server: server.id,
        title: server.title,
        address: server.address,
        model: name.to_owned(),
    })
    .collect()
}

/// The `provider` part of OpenCode's settings.
pub(crate) fn providers(found: &[Local]) -> Json {
    let mut all = Map::new();
    for one in found {
        let provider = all.entry(one.server).or_insert_with(|| {
            json!({
                "npm": "@ai-sdk/openai-compatible",
                "name": one.title,
                "options": { "baseURL": format!("{}/v1", one.address) },
                "models": {},
            })
        });
        provider["models"][&one.model] = json!({ "name": one.model });
    }
    Json::Object(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_models_here_that_use_tools_are_offered() {
        let ollama = json!({ "models": [
            { "name": "qwen3:8b", "capabilities": ["completion", "tools"] },
            { "name": "gemma:2b", "capabilities": ["completion"] },
            { "name": "gpt-oss:120b-cloud", "capabilities": ["tools"] },
            { "name": "far:1b", "remote_host": "https://ollama.com" },
        ] });
        let studio =
            json!({ "data": [{ "id": "qwen/qwen3-8b" }, { "id": "text-embedding-nomic" }] });
        let mut found = read(OLLAMA, ollama);
        found.extend(read(LM_STUDIO, studio));
        let ids: Vec<_> = found.iter().map(Local::id).collect();
        assert_eq!(
            ids,
            ["local-ollama/qwen3:8b", "local-lmstudio/qwen/qwen3-8b"]
        );
        let providers = providers(&found);
        assert_eq!(
            providers["local-lmstudio"]["options"]["baseURL"],
            "http://127.0.0.1:1234/v1"
        );
        assert!(providers["local-ollama"]["models"]["qwen3:8b"].is_object());
    }
}
