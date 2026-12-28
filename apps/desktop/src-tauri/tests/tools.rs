//! The built app answers as the tool server over pipes, and opens no window. On
//! Windows a program without a console has to do that too.

#![allow(clippy::disallowed_methods, clippy::unwrap_used)]

use std::io::Write as _;
use std::process::{Command, Stdio};

#[test]
fn openform_answers_as_its_own_tool_server() {
    let folder = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../tests/fixtures/projects/v2"
    );
    let mut openform = Command::new(env!("CARGO_BIN_EXE_openform"))
        .args([
            openform_tools::FLAG,
            &openform_adapters::tools_folder(folder),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let call = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"overview"}}"#;
    let mut input = openform.stdin.take().unwrap();
    writeln!(input, "{call}").unwrap();
    // It ends when its input does, as when the agent ends.
    drop(input);
    let done = openform.wait_with_output().unwrap();
    assert!(done.status.success(), "{done:?}");
    let answer = String::from_utf8(done.stdout).unwrap();
    assert!(
        answer.contains("desk arm") && answer.contains("\"isError\":false"),
        "{answer}"
    );
}
