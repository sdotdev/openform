//! The public list of agents, and what the user agrees to.

#![allow(clippy::unwrap_used, clippy::panic)]

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use openform_adapters::other::{Agreed, NO_SANDBOX, unchanged};
use openform_adapters::registry::{self, From, Listed, Registry};
use openform_adapters::{Launch, Provider};
use serde_json::{Value, json};

const SUM: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

/// Written by hand, in the form of the real list.
fn entry() -> Value {
    json!({
        "id": "sample", "name": "Sample", "version": "1.2.3", "description": "A sample.",
        "authors": ["Somebody"], "license": "MIT",
        "license_url": "https://example.com/licence", "repository": "https://example.com/code",
        "icon": "https://example.com/icon.svg",
        "distribution": {
            "binary": {
                "linux-x86_64": {
                    "archive": "https://example.com/sample.tar.gz", "cmd": "./bin/sample",
                    "args": ["acp"], "env": { "SAMPLE_UPDATES": "0" }, "sha256": SUM,
                },
                "windows-x86_64": { "archive": "https://example.com/sample.zip", "cmd": "./bin\\sample.exe" },
            },
            "npx": { "package": "@some/sample@1.2.3", "args": ["--acp"] },
        },
    })
}

fn read(agents: &[Value], system: &str) -> Registry {
    let text = json!({ "version": "1.0.0", "agents": agents, "extensions": [] });
    registry::read(text.to_string().as_bytes(), system).unwrap()
}

fn one(entry: Value) -> Listed {
    let mut all = read(&[entry], "linux-x86_64");
    assert!(all.left_out.is_empty(), "{:?}", all.left_out);
    all.agents.remove(0)
}

#[test]
fn an_agent_is_shown_with_all_that_its_publisher_says() {
    let agent = one(entry());
    assert_eq!((&*agent.name, &*agent.version), ("Sample", "1.2.3"));
    assert_eq!(agent.publishers, ["Somebody"]);
    assert_eq!(agent.licence, "MIT");
    assert_eq!(
        agent.ways[0].from,
        From::Archive {
            address: "https://example.com/sample.tar.gz".into(),
            sha256: Some(SUM.into()),
            program: "bin/sample".into(),
        }
    );
    assert_eq!(agent.ways[0].environment["SAMPLE_UPDATES"], "0");
    assert_eq!(
        agent.ways[1].from,
        From::Npm {
            package: "@some/sample@1.2.3".into()
        }
    );
    // Another computer gets its own, and one that has none is shown all the same.
    let windows = read(&[entry()], "windows-x86_64").agents.remove(0);
    let From::Archive {
        program, sha256, ..
    } = &windows.ways[0].from
    else {
        panic!("{windows:?}");
    };
    assert_eq!((&**program, sha256), ("bin/sample.exe", &None));
    let mut only = entry();
    only["distribution"].as_object_mut().unwrap().remove("npx");
    assert!(read(&[only], "plan9-mips").agents[0].ways.is_empty());
}

#[test]
fn a_bad_entry_is_left_out_and_named() {
    let archive = "/distribution/binary/linux-x86_64";
    let changes = [
        ("/id", json!("../up"), "name cannot be used"),
        ("/id", json!("Sample"), "name cannot be used"),
        ("/name", json!("Sam\u{202e}ple"), "cannot be seen"),
        ("/name", json!(" "), "no name"),
        ("/version", json!(7), "missing"),
        ("/license", json!("MIT\nfree"), "cannot be seen"),
        ("/authors/0", json!("x".repeat(3000)), "too long"),
        ("archive", json!("http://example.com/a"), "safe connection"),
        (
            "archive",
            json!("https://example.com@evil.test/a"),
            "safe connection",
        ),
        ("sha256", json!("abc"), "checksum"),
        ("cmd", json!("../sample"), "not inside"),
        ("cmd", json!("/bin/sh"), "not inside"),
        ("cmd", json!("C:\\x.exe"), "not inside"),
        ("cmd", json!("./"), "not inside"),
        ("args/0", json!("acp\u{200b}"), "cannot be seen"),
        ("env", json!({ "LD_PRELOAD": "x" }), "LD_PRELOAD"),
        ("env", json!({ "Path": "x" }), "Path"),
        ("env", json!({ "NODE_OPTIONS": "x" }), "NODE_OPTIONS"),
        ("env", json!({ "https_proxy": "x" }), "https_proxy"),
        ("env", json!({ "Ssl_Cert_File": "x" }), "Ssl_Cert_File"),
        (
            "env",
            json!({ "NODE_TLS_REJECT_UNAUTHORIZED": "0" }),
            "NODE_TLS",
        ),
        ("args", json!(vec!["x"; 21]), "anyone would read"),
        ("/id", json!(".."), "name cannot be used"),
        ("/id", json!("sample."), "name cannot be used"),
        ("/id", json!("con"), "name cannot be used"),
        ("/id", json!("com1.agent"), "name cannot be used"),
        ("/name", json!("é".repeat(81)), "name is too long"),
        ("/authors", json!(vec!["x"; 21]), "too many publishers"),
        ("/license", json!("x".repeat(201)), "too long"),
        ("/version", json!("1.2.4"), "another version"),
    ];
    for (place, value, said) in changes {
        let mut bad = entry();
        let place = if place.starts_with('/') {
            place.to_owned()
        } else {
            format!("{archive}/{place}")
        };
        *bad.pointer_mut(&place).unwrap() = value.clone();
        let mut good = entry();
        good["id"] = json!("good");
        let all = read(&[bad, good], "linux-x86_64");
        assert_eq!(all.agents.len(), 1, "{place} {value}");
        assert_eq!(all.agents[0].id, "good");
        assert!(all.left_out[0].contains(said), "{:?}", all.left_out);
    }
    let twice = read(&[entry(), entry()], "linux-x86_64");
    assert_eq!((twice.agents.len(), twice.left_out.len()), (1, 1));
}

/// Whatever is not one version of one package of the public registries could be
/// something else tomorrow.
#[test]
fn only_an_exact_version_of_a_package_can_start() {
    let with = |way: &str, package: &str| {
        let mut entry = entry();
        entry["distribution"] = json!({ way: { "package": package } });
        // As the list has it. Without one it stays what it was.
        if let Some((_, version)) = package.rsplit_once(['@', '=']) {
            entry["version"] = json!(version);
        }
        read(&[entry], "linux-x86_64").left_out
    };
    for package in [
        "sample",
        "sample@latest",
        "sample@^1.2.3",
        "sample@1",
        "sample@1.2",
        "sample@1.2.x",
        "sample@1.2.3 || 2.0.0",
        "sample==1.2.3",
        "@some/sample",
        "@some/sample@next",
        "--call=x@1.2.3",
        "user/sample@1.2.3",
        "github:user/sample@1.2.3",
        "https://example.com/sample@1.2.3",
        "./sample@1.2.3",
        "../sample@1.2.3",
        "sample@npm:other@1.2.3",
    ] {
        let left_out = with("npx", package);
        assert!(left_out[0].contains("which version"), "{package}");
    }
    for package in [
        "sample",
        "sample@latest",
        "sample>=1.2",
        "sample==1.*",
        "sample==1.2,<2",
        "-c==1.2",
        "sample @ https://example.com/a==1.2",
        "git+https://example.com/a@1.2",
        "./sample@1.2",
    ] {
        let left_out = with("uvx", package);
        assert!(left_out[0].contains("which version"), "{package}");
    }
    for package in ["sample@1.2.3", "@some/sam.ple@1.2.3-beta.1+7"] {
        assert_eq!(with("npx", package), [""; 0], "{package}");
    }
    for package in ["sample==1.2", "sam-ple@0.1.44", "sample==1.2rc1"] {
        assert_eq!(with("uvx", package), [""; 0], "{package}");
    }
}

#[test]
fn a_list_that_is_not_one_says_so() {
    for text in ["", "[]", "<html>", r#"{"version":"2.0.0","agents":[]}"#] {
        assert!(registry::read(text.as_bytes(), "linux-x86_64").is_err());
    }
    let long = " ".repeat(5 * 1024 * 1024);
    assert!(
        registry::read(long.as_bytes(), "x")
            .unwrap_err()
            .contains("larger")
    );
}

#[test]
fn any_change_asks_again_and_says_what_it_is() {
    let agent = one(entry());
    let agreed = Agreed::from_registry(&agent, &agent.ways[0]);
    assert_eq!(agreed.changes(&agreed.clone()), Vec::<String>::new());
    let archive = "/distribution/binary/linux-x86_64";
    for (place, value, said) in [
        ("/name".to_owned(), json!("Other"), "The name"),
        (
            "/version".into(),
            json!("1.2.4"),
            "The version was 1.2.3, and is now 1.2.4.",
        ),
        ("/authors".into(), json!(["Somebody else"]), "The publisher"),
        ("/license".into(), json!("proprietary"), "The licence"),
        (
            format!("{archive}/archive"),
            json!("https://example.com/b"),
            "The download",
        ),
        (format!("{archive}/cmd"), json!("./other"), "The command"),
        (
            format!("{archive}/args"),
            json!(["acp", "--yolo"]),
            "The command",
        ),
        (format!("{archive}/env"), json!({}), "Its settings"),
        (
            format!("{archive}/sha256"),
            json!("f".repeat(64)),
            "The checksum",
        ),
    ] {
        let mut new = entry();
        *new.pointer_mut(&place).unwrap() = value;
        let version = new["version"].as_str().unwrap();
        new["distribution"]["npx"]["package"] = json!(format!("@some/sample@{version}"));
        let new = one(new);
        let told = agreed.changes(&Agreed::from_registry(&new, &new.ways[0]));
        assert_eq!(told.len(), 1, "{place}: {told:?}");
        assert!(told[0].starts_with(said), "{told:?}");
    }
    let mut more = agreed.clone();
    more.keys.insert("SAMPLE_KEY".into());
    assert!(agreed.changes(&more)[0].contains("SAMPLE_KEY"));
    // The words of one argument are not those of two.
    let mut split = agreed.clone();
    split.start = vec!["bin/sample".into(), "a b".into()];
    let mut joined = split.clone();
    joined.start = vec!["bin/sample".into(), "a".into(), "b".into()];
    assert_eq!(split.changes(&joined).len(), 1);
    // It is kept between two starts of openform.
    let kept = serde_json::to_string(&agreed).unwrap();
    assert_eq!(serde_json::from_str::<Agreed>(&kept).unwrap(), agreed);
}

#[test]
fn the_user_reads_what_openform_cannot_check() {
    let agent = one(entry());
    let told = |agreed: &Agreed| agreed.warnings().join("\n");
    let mut archive = Agreed::from_registry(&agent, &agent.ways[0]);
    let all = told(&archive);
    assert!(all.starts_with(NO_SANDBOX), "{all}");
    assert!(all.contains("has not tried it"), "{all}");
    assert!(!all.contains("checksum"), "{all}");
    archive.sha256 = None;
    assert!(told(&archive).contains("gives no checksum"));
    archive.keys.insert("SAMPLE_KEY".into());
    assert!(told(&archive).contains("your key SAMPLE_KEY"));
    let npm = told(&Agreed::from_registry(&agent, &agent.ways[1]));
    for word in ["npx downloads this", "cannot check", "run code while"] {
        assert!(npm.contains(word), "{npm}");
    }
    let mut unnamed = entry();
    unnamed["authors"] = json!([]);
    unnamed["license"] = json!("");
    let unnamed = one(unnamed);
    let all = told(&Agreed::from_registry(&unnamed, &unnamed.ways[0]));
    assert!(all.contains("does not give a name"), "{all}");
    assert!(all.contains("names no licence"), "{all}");
}

#[test]
fn an_agent_added_by_hand_is_noticed_when_it_changes() {
    // It would be another program in another folder.
    let near = Agreed::by_hand("mine", "Mine", Path::new("Cargo.toml"), &[]);
    assert!(near.unwrap_err().contains("whole path"));
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("agent");
    fs::write(&path, "one").unwrap();
    let args = ["acp".to_owned()];
    let agreed = Agreed::by_hand("mine", " Mine ", &path, &args).unwrap();
    assert_eq!(agreed.name, "Mine");
    assert_eq!(agreed.start, [path.to_str().unwrap(), "acp"]);
    let same = || unchanged(agreed.provider(), &path, agreed.only().unwrap()).is_ok();
    assert!(same());
    fs::write(&path, "two").unwrap();
    assert!(!same());
    let again = Agreed::by_hand("mine", "Mine", &path, &args).unwrap();
    assert!(agreed.changes(&again)[0].starts_with("The checksum"));
    fs::remove_file(&path).unwrap();
    assert!(!same());

    for (id, name, path) in [
        ("mine", "Mine", Path::new("agent")),
        ("mine", "Mine", dir.path()),
        ("mine", "", &std::env::current_exe().unwrap()),
        ("mine", &"x".repeat(81), &std::env::current_exe().unwrap()),
        ("mine", "Mi\u{200b}ne", &std::env::current_exe().unwrap()),
        ("Mi/ne", "Mine", &std::env::current_exe().unwrap()),
    ] {
        assert!(Agreed::by_hand(id, name, path, &[]).is_err(), "{id} {name}");
    }
}

#[test]
fn it_starts_with_its_own_settings_and_only_the_keys_that_were_picked() {
    let agent = one(entry());
    let mut agreed = Agreed::from_registry(&agent, &agent.ways[0]);
    let keys = BTreeMap::from([("SAMPLE_KEY".to_owned(), "k".into())]);
    let start =
        |agreed: &Agreed| agreed.program(Launch::of("/a/bin/sample".into()), "/p".into(), &keys);
    let program = start(&agreed);
    assert_eq!(program.args, ["acp"]);
    assert_eq!(program.environment.added(), ["SAMPLE_UPDATES"]);
    agreed.keys.insert("SAMPLE_KEY".into());
    let program = start(&agreed);
    assert_eq!(
        program.environment.added(),
        ["SAMPLE_KEY", "SAMPLE_UPDATES"]
    );
}

#[test]
fn its_name_is_never_that_of_a_provider_openform_knows() {
    for known in Provider::ALL {
        let mut same = entry();
        same["id"] = json!(known.name());
        same["name"] = json!(known.title());
        let agent = one(same);
        let other = Agreed::from_registry(&agent, &agent.ways[0]).provider();
        assert_ne!(other.name(), known.name());
        assert_ne!(other, known);
        // Nor does a question read as if it were about the known one.
        assert_eq!(other.title(), format!("{} (added by you)", known.title()));
        assert!(!other.facts().on_by_default);
        assert!(other.facts().terms_read.is_none());
    }
}
