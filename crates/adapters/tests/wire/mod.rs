//! Checks what openform sends against each protocol's own description.

use std::sync::LazyLock;

use agent_client_protocol_schema::v1 as acp;
use openform_adapters::Provider;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

static CODEX: LazyLock<Value> = LazyLock::new(|| {
    let text =
        include_str!("../../../../tests/fake-agent/schema/codex-app-server-0.180.0.subset.json");
    serde_json::from_str(text).unwrap()
});

fn codex(name: &str, value: &Value) {
    let mut schema = CODEX.clone();
    let fields = schema["definitions"][name]["properties"].as_object();
    let fields = fields.unwrap_or_else(|| panic!("{name} is not in the schema"));
    // The schema lets unknown fields pass, and Codex then ignores them.
    for field in value.as_object().unwrap().keys() {
        assert!(fields.contains_key(field), "{name} has no {field}");
    }
    schema["$ref"] = json!(format!("#/definitions/{name}"));
    let validator = jsonschema::validator_for(&schema).unwrap();
    let errors: Vec<_> = validator
        .iter_errors(value)
        .map(|e| e.to_string())
        .collect();
    assert!(errors.is_empty(), "not a {name}: {errors:?}\n{value}");
}

fn acp<T: DeserializeOwned>(value: &Value) {
    if let Err(e) = serde_json::from_value::<T>(value.clone()) {
        panic!("{e}: {value}");
    }
}

/// `answers` is the method of the question that this message answers, if any.
pub fn check_sent(provider: Provider, message: &Value, answers: Option<&str>) {
    let params = &message["params"];
    let method = message["method"].as_str();
    match (provider, method.or(answers).unwrap()) {
        _ if message.get("error").is_some() => {}
        (Provider::Codex, "initialized" | "account/read") => {}
        (Provider::Codex, "initialize") => codex("InitializeParams", params),
        (Provider::Codex, "thread/start") => codex("ThreadStartParams", params),
        (Provider::Codex, "thread/resume") => codex("ThreadResumeParams", params),
        (Provider::Codex, "thread/archive") => codex("ThreadArchiveParams", params),
        (Provider::Codex, "turn/start") => codex("TurnStartParams", params),
        (Provider::Codex, "turn/interrupt") => codex("TurnInterruptParams", params),
        (Provider::Codex, "item/commandExecution/requestApproval") => {
            codex(
                "CommandExecutionRequestApprovalResponse",
                &message["result"],
            );
        }
        (Provider::Codex, "item/fileChange/requestApproval") => {
            codex("FileChangeRequestApprovalResponse", &message["result"]);
        }
        (_, "initialize") => acp::<acp::InitializeRequest>(params),
        (_, "authenticate") => acp::<acp::AuthenticateRequest>(params),
        (_, "session/new") => acp::<acp::NewSessionRequest>(params),
        (_, "session/resume") => acp::<acp::ResumeSessionRequest>(params),
        (_, "session/set_config_option") => {
            acp::<acp::SetSessionConfigOptionRequest>(params);
        }
        (_, "session/prompt") => acp::<acp::PromptRequest>(params),
        (_, "session/cancel") => acp::<acp::CancelNotification>(params),
        (_, "session/request_permission") => {
            acp::<acp::RequestPermissionResponse>(&message["result"]);
        }
        (_, other) => panic!("openform sent something that nobody checks: {other}"),
    }
}
