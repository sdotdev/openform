use std::time::Duration;

use openform_contracts::id::{AttemptId, RunId};
use openform_contracts::kinds::{
    Body, ChangedBy, Discipline, MessagePublic, ProblemKind, ProblemReported, TaskState,
};
use openform_contracts::project::{Checker, PassCondition};
use openform_contracts::run::{AttemptState, Budget, Cost, Money, Tokens};

use super::bench::{Bench, Dice, at, edit, id, on_plan, usd, with_key};
use crate::{
    Allowed, Approved, Begun, CrewError, Doing, EndNow, Limits, Model, Most, Next, Rate, Reached,
    Refusal, Refused, Rule, Usage, Window, limit_in_log,
};

fn limit(resets: Option<i64>) -> Refusal {
    Refusal {
        why: Refused::Limit {
            resets: resets.map(at),
        },
        said: "You have hit your usage limit.".into(),
    }
}

fn wrong_key() -> Refusal {
    Refusal {
        why: Refused::Key,
        said: String::new(),
    }
}

fn an_agent() -> ChangedBy {
    ChangedBy::Agent {
        agent_id: "agent-a".parse().unwrap(),
    }
}

fn cap(dollars: f64) -> Budget {
    Budget {
        money: Some(usd(dollars)),
        ..Budget::default()
    }
}

fn known(dollars: f64) -> Cost {
    Cost::Known {
        money: usd(dollars),
    }
}

impl Bench {
    fn begin_with(&mut self, run: &RunId, task: &str, model: &Model, now: i64) -> Begun {
        self.try_begin(run, task, model, now).unwrap()
    }

    fn try_begin(
        &mut self,
        run: &RunId,
        task: &str,
        model: &Model,
        now: i64,
    ) -> Result<Begun, CrewError> {
        self.crew.begin(
            &mut self.project,
            run,
            &id(task),
            &format!("{}-{task}", model.provider).parse().unwrap(),
            model,
            openform_contracts::kinds::Asker::User,
            at(now),
        )
    }

    fn ask(&self, attempt: &AttemptId, now: i64) -> Result<Allowed, CrewError> {
        let most = Most {
            input: Some(1_000),
            output: Some(1_000),
        };
        self.crew
            .before_prompt(&self.project, attempt, most, None, at(now))
    }

    fn answered(&self, asked: &Allowed, cost: Cost, tokens: Tokens) -> Option<Reached> {
        self.crew
            .after_prompt(&self.project, &asked.prompt, cost, tokens, None, at(0))
            .unwrap()
    }

    fn refuse(&mut self, begun: &Begun, refusal: Refusal, now: i64) -> Next {
        self.crew
            .refused(
                &mut self.project,
                &begun.attempt.id,
                refusal,
                at(now),
                at(now),
            )
            .unwrap()
    }

    fn costs_each(&self, model: &Model, dollars: f64) {
        let rate = Rate::Prompt {
            at_most: usd(dollars),
        };
        self.crew
            .set_rate(model, Some(&rate), &ChangedBy::User)
            .unwrap();
    }

    fn problems(&self) -> Vec<ProblemReported> {
        let events = self.history.events();
        let bodies = events.iter().filter_map(|e| e.known());
        bodies
            .filter_map(|b| match b {
                Body::ProblemReported(p) => Some(p.clone()),
                _ => None,
            })
            .collect()
    }
}

#[test]
fn work_goes_only_to_models_that_the_user_chose_for_it() {
    let mut bench = Bench::new();
    let (first, second, other) = (on_plan("one"), on_plan("two"), on_plan("three"));
    let approved = Approved(vec![
        Rule {
            auto: false,
            work: None,
            models: vec![first.clone(), second.clone()],
        },
        Rule {
            auto: false,
            work: Some(Discipline::Firmware),
            models: vec![other.clone()],
        },
        Rule {
            auto: false,
            work: Some(Discipline::Brand),
            models: vec![],
        },
    ]);
    for by in [an_agent(), ChangedBy::Openform, ChangedBy::Outside] {
        assert!(matches!(
            bench.crew.approve(&bench.project, &approved, &by),
            Err(CrewError::NotForAgents(_))
        ));
    }
    bench
        .crew
        .approve(&bench.project, &approved, &ChangedBy::User)
        .unwrap();
    bench.set_task("b", |t| t.discipline = Some(Discipline::Firmware));
    bench.set_task("c", |t| t.discipline = Some(Discipline::Brand));
    let run = bench.start();
    let pick =
        |bench: &Bench, task: &str| bench.crew.pick(&bench.project, &id(task), at(0)).unwrap();
    assert_eq!(pick(&bench, "a"), first);
    assert_eq!(pick(&bench, "b"), other);
    let ready = bench.crew.ready(&mut bench.project, &run, at(0)).unwrap();
    assert!(!ready.tasks.contains(&id("c")));
    let waits = ready.waiting.iter().find(|w| w.task == id("c")).unwrap();
    assert_eq!(waits.wait.until, None);

    assert!(matches!(
        bench.try_begin(&run, "a", &other, 0),
        Err(CrewError::NotApproved(_))
    ));
    // The same model paid for in another way is another choice.
    assert!(matches!(
        bench.try_begin(&run, "a", &with_key("one"), 0),
        Err(CrewError::NotApproved(_))
    ));
    // A stand-in does not go before the first choice.
    assert!(matches!(
        bench.try_begin(&run, "a", &second, 0),
        Err(CrewError::NotNow(_))
    ));
    let begun = bench.begin_with(&run, "a", &first, 0);
    assert_eq!(bench.ask(&begun.attempt.id, 0).unwrap().model, first);
    assert!(matches!(
        bench.crew.help(
            &mut bench.project,
            &begun.attempt.id,
            &"helper".parse().unwrap(),
            &other,
            at(0),
        ),
        Err(CrewError::NotApproved(_))
    ));
}

#[test]
fn at_a_limit_the_work_goes_to_an_approved_model_with_what_it_needs() {
    let mut bench = Bench::new();
    let (first, second) = (on_plan("one"), on_plan("two"));
    bench.approve(vec![first.clone(), second.clone()]);
    let lifts = PassCondition {
        text: "It lifts 200 g.".into(),
        checked_by: Checker::User,
    };
    bench.conditions("a", vec![lifts.clone()]);
    let run = bench.start();
    let begun = bench.begin_with(&run, "a", &first, 0);
    assert_eq!(begun.handover, None);
    bench.ask(&begun.attempt.id, 0).unwrap();
    let said = Body::MessagePublic(MessagePublic {
        text: "I use the longer arm.".into(),
        to: None,
    });
    bench
        .crew
        .report(
            &mut bench.project,
            &run,
            &begun.attempt.agent_id,
            said,
            at(1),
        )
        .unwrap();
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    assert_eq!(
        bench.refuse(&begun, limit(Some(3600)), 2),
        Next::HandOver(second.clone())
    );
    // It goes on by itself, although a prompt was sent, because the user chose this.
    assert_eq!(bench.state("a"), TaskState::Queued);
    let problem = &bench.problems()[0].problem;
    assert_eq!(problem.kind, ProblemKind::UsageLimit);
    assert!(problem.message.contains("You have hit your usage limit."));

    // It holds after a restart as well.
    let mut bench = bench.restart();
    let run = bench.start();
    let next = bench.begin_with(&run, "a", &second, 3);
    assert_eq!(next.attempt.continues, Some(begun.attempt.id.clone()));
    let text = std::fs::read_to_string(next.folder.join("code/arm.ino")).unwrap();
    assert!(text.contains("speed = 20"));
    let sent = next.handover.clone().unwrap();
    for part in [
        "Task a",
        "It lifts 200 g.",
        "I use the longer arm.",
        "code/arm.ino (changed)",
        "one has reached its usage limit.",
        "None were run.",
    ] {
        assert!(sent.contains(part), "{part} is not in:\n{sent}");
    }
    // The user sees the very same words.
    let shown = bench.history.count(|e, b| {
        matches!(b, Body::MessagePublic(m) if m.text == sent)
            && e.context.agent_id == Some(begun.attempt.agent_id.clone())
    });
    assert_eq!(shown, 1);

    // A check that failed goes along to whoever is next.
    bench.hand_in(&next);
    let seen = bench.fits(&next.attempt.id).seen;
    bench
        .crew
        .checked(
            &mut bench.project,
            &next.attempt.id,
            &lifts,
            &seen,
            false,
            &ChangedBy::User,
            "It lifted 150 g.",
            at(4),
        )
        .unwrap();
    bench
        .crew
        .send_back(
            &mut bench.project,
            &next.attempt.id,
            "Too weak.",
            true,
            at(5),
        )
        .unwrap();
    let last = bench.begin_with(&run, "a", &second, 6).handover.unwrap();
    for part in [
        "Failed: It lifts 200 g. (It lifted 150 g.)",
        "Too weak.",
        "I use the longer arm.",
    ] {
        assert!(last.contains(part), "{part} is not in:\n{last}");
    }
}

#[test]
fn without_a_stand_in_only_that_work_waits() {
    let mut bench = Bench::new();
    let (one, two) = (on_plan("one"), on_plan("two"));
    bench
        .crew
        .approve(
            &bench.project,
            &Approved(vec![
                Rule {
                    auto: false,
                    work: None,
                    models: vec![one.clone()],
                },
                Rule {
                    auto: false,
                    work: Some(Discipline::Firmware),
                    models: vec![two.clone()],
                },
            ]),
            &ChangedBy::User,
        )
        .unwrap();
    bench.set_task("b", |t| t.discipline = Some(Discipline::Firmware));
    let run = bench.start();
    let begun = bench.begin_with(&run, "a", &one, 0);
    let sibling = bench.begin_with(&run, "c", &one, 0);
    bench.ask(&begun.attempt.id, 0).unwrap();
    let Next::Wait(wait) = bench.refuse(&begun, limit(Some(3600)), 10) else {
        panic!()
    };
    assert_eq!((wait.until, wait.promised), (Some(at(3600)), true));
    // Nobody asks the same account again, and that agent's work is saved too.
    assert!(matches!(
        bench.ask(&sibling.attempt.id, 11),
        Err(CrewError::ModelWaits(_))
    ));
    let next = bench
        .crew
        .move_on(&mut bench.project, &sibling.attempt.id, at(11))
        .unwrap();
    assert!(matches!(next, Next::Wait(_)));
    assert_eq!(bench.state("c"), TaskState::Queued);

    let ready = |bench: &mut Bench, now: i64| {
        let ready = bench.crew.ready(&mut bench.project, &run, at(now)).unwrap();
        let waiting: Vec<_> = ready.waiting.into_iter().map(|w| w.task).collect();
        (ready.tasks, waiting)
    };
    let (tasks, waiting) = ready(&mut bench, 12);
    assert!(tasks.contains(&id("b")));
    for task in ["a", "c"] {
        assert!(!tasks.contains(&id(task)) && waiting.contains(&id(task)));
    }
    assert!(matches!(
        bench.try_begin(&run, "a", &one, 3599),
        Err(CrewError::ModelWaits(_))
    ));
    // The rest goes on, and this does when the limit has ended.
    let other = bench.begin_with(&run, "b", &two, 12);
    bench.ask(&other.attempt.id, 12).unwrap();
    assert!(ready(&mut bench, 3600).0.contains(&id("a")));
    let again = bench.begin_with(&run, "a", &one, 3600);
    bench.ask(&again.attempt.id, 3600).unwrap();

    // Nobody says when it ends, or names a time that has passed. Then it is tried
    // again after an hour, and that is no promise.
    for resets in [None, Some(3000)] {
        let begun = bench.crew.attempts().unwrap().pop().unwrap();
        let next = bench
            .crew
            .refused(
                &mut bench.project,
                &begun.attempt.id,
                limit(resets),
                at(4000),
                at(4000),
            )
            .unwrap();
        let Next::Wait(wait) = next else { panic!() };
        assert_eq!((wait.until, wait.promised), (Some(at(7600)), false));
        bench
            .crew
            .try_again(&one.account(), &ChangedBy::User)
            .unwrap();
        bench.begin_with(&run, "a", &one, 4001);
    }
}

#[test]
fn a_rejected_key_waits_for_the_user() {
    let mut bench = Bench::paid_by_key();
    let key = bench.model.clone();
    let run = bench.start();
    bench.costs_each(&key, 0.1);
    let begun = bench.begin(&run, "a");
    bench.ask(&begun.attempt.id, 0).unwrap();
    let Next::Wait(wait) = bench.refuse(&begun, wrong_key(), 1) else {
        panic!()
    };
    assert_eq!(wait.until, None);
    assert_eq!(bench.problems()[0].problem.kind, ProblemKind::SignInNeeded);
    // Time alone does not mend a key.
    assert!(matches!(
        bench.try_begin(&run, "a", &key, 1_000_000),
        Err(CrewError::ModelWaits(_))
    ));
    assert!(matches!(
        bench.crew.try_again(&key.account(), &an_agent()),
        Err(CrewError::NotForAgents(_))
    ));
    // The plan of the same provider is another account.
    let plan = on_plan("stand-in");
    bench.approve(vec![key.clone(), plan.clone()]);
    assert_eq!(
        bench.crew.pick(&bench.project, &id("a"), at(2)).unwrap(),
        plan
    );
    bench
        .crew
        .try_again(&key.account(), &ChangedBy::User)
        .unwrap();
    bench.begin(&run, "a");
}

#[test]
fn a_choice_that_is_taken_back_holds_at_once() {
    let mut bench = Bench::new();
    let (one, two) = (on_plan("one"), on_plan("two"));
    bench.approve(vec![one.clone()]);
    let run = bench.start();
    let begun = bench.begin_with(&run, "a", &one, 0);
    let early = bench
        .crew
        .move_on(&mut bench.project, &begun.attempt.id, at(0));
    assert!(matches!(early, Err(CrewError::NotNow(_))));
    let end: Vec<EndNow> = bench.approve(vec![two.clone()]);
    assert_eq!(end.len(), 1);
    assert_eq!(end[0].attempt, begun.attempt.id);
    assert!(matches!(
        bench.ask(&begun.attempt.id, 1),
        Err(CrewError::NotApproved(_))
    ));
    let next = bench
        .crew
        .move_on(&mut bench.project, &begun.attempt.id, at(1))
        .unwrap();
    assert_eq!(next, Next::HandOver(two));
}

#[test]
fn a_program_cannot_switch_to_a_model_that_nobody_chose() {
    let mut bench = Bench::new();
    let named = |name: &str| Model {
        name: Some(name.into()),
        ..on_plan("one")
    };
    bench.approve(vec![named("large"), named("small")]);
    let run = bench.start();
    let begun = bench.begin_with(&run, "a", &named("large"), 0);
    let says = |provider: &str, name: Option<&str>| {
        bench.crew.answered_by(
            &bench.project,
            &begun.attempt.id,
            provider,
            name,
            None,
            at(0),
        )
    };
    says("one", None).unwrap();
    says("one", Some("large")).unwrap();
    assert!(matches!(
        says("one", Some("huge")),
        Err(CrewError::NotApproved(_))
    ));
    assert!(matches!(
        says("two", Some("large")),
        Err(CrewError::NotApproved(_))
    ));
    // This one is approved, and is what works from now on.
    says("one", Some("small")).unwrap();
    assert_eq!(
        bench.ask(&begun.attempt.id, 0).unwrap().model,
        named("small")
    );
}

#[test]
fn a_silent_agent_is_shown_as_silent_and_its_log_can_say_why() {
    let mut bench = Bench::new();
    let limits = Limits {
        lease: Duration::from_secs(9000),
        ..Limits::default()
    };
    let run = bench.start_with(Budget::default(), limits);
    let (begun, idle) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    let attempt = &begun.attempt.id;
    let silent = |bench: &mut Bench, now: i64| {
        let found = bench.crew.silent(&mut bench.project, at(now)).unwrap();
        found
            .into_iter()
            .map(|s| (s.attempt, s.since))
            .collect::<Vec<_>>()
    };
    let asked = bench.ask(attempt, 0).unwrap();
    assert_eq!(silent(&mut bench, 59), []);
    assert_eq!(silent(&mut bench, 60), [(attempt.clone(), at(0))]);
    assert_eq!(silent(&mut bench, 70), [(attempt.clone(), at(0))]);
    assert_eq!(bench.problems().len(), 1);
    bench.crew.heard(attempt, Doing::Working, at(80));
    assert_eq!(silent(&mut bench, 139), []);
    assert_eq!(silent(&mut bench, 140), [(attempt.clone(), at(80))]);
    assert_eq!(bench.problems().len(), 2);
    // A long command, or a question that the user has not seen, is not silence.
    for doing in [Doing::Tool, Doing::Asking] {
        bench.crew.heard(attempt, doing, at(150));
        assert_eq!(silent(&mut bench, 5000), []);
    }
    // Nor is an agent that nobody asked anything.
    bench.crew.heard(&idle.attempt.id, Doing::Working, at(150));
    bench.crew.heard(attempt, Doing::Working, at(5000));

    let log = "INFO stream\nERROR 429 {\"type\":\"usage_limit_reached\",\"resets_in_seconds\":3600}\nINFO retrying\n";
    let behind = |bench: &mut Bench, log: &str, now: i64| {
        bench
            .crew
            .limit_behind(&mut bench.project, attempt, log, at(now))
            .unwrap()
    };
    // One that still talks is getting over it by itself.
    assert_eq!(behind(&mut bench, log, 5010), None);
    assert_eq!(behind(&mut bench, "INFO stream\n", 5060), None);
    let refusal = behind(&mut bench, log, 5060).unwrap();
    assert_eq!(
        refusal.why,
        Refused::LogSays {
            resets: Some(at(8660))
        }
    );
    assert!(matches!(
        bench.refuse(&begun, refusal, 5061),
        Next::Wait(w) if w.until == Some(at(8660))
    ));
    assert_eq!(silent(&mut bench, 9000), []);
    bench.answered(&asked, Cost::Included, Tokens::default());
}

#[test]
fn logs_are_read_for_limits_and_their_ends() {
    let end = |line: &str| match limit_in_log(line, at(0)) {
        Some(Refusal {
            why: Refused::LogSays { resets },
            ..
        }) => Some(resets),
        None => None,
        other => panic!("{other:?}"),
    };
    assert_eq!(end("ERROR http 429 Too Many Requests"), Some(None));
    assert_eq!(end("[error] 429; Retry-After: 20"), Some(Some(at(20))));
    // As the body that a provider sends looks.
    assert_eq!(
        end(r#"{"error":{"type":"usage_limit_reached","resets_at":1800000060}}"#),
        Some(Some(at(60)))
    );
    assert_eq!(end("level=ERROR code=insufficient_quota"), Some(None));
    // Something else follows the name, so the number means something else.
    assert_eq!(end("ERROR 429, retry-after-ms: 20"), Some(None));
    assert_eq!(end("ERROR 429, resets_at: soon, code 7"), Some(None));
    assert_eq!(
        end("ERROR 429 resets_in_seconds: 99999999999999999999999"),
        Some(None)
    );
    // A log is no promise, so it counts for an hour at the most.
    assert_eq!(
        end("ERROR usage_limit_reached resets_in_seconds: 360000"),
        Some(Some(at(3600)))
    );
}

/// Healthy reports, text of the project, and trouble that is over.
#[test]
fn most_words_on_limits_in_a_log_are_no_limit() {
    for log in [
        r#"{"type":"token_count","rate_limits":{"primary":{"used_percent":3.0,"resets_at":1800500000}}}"#,
        r#"DEBUG prompt: "Show the usage limit of the motor""#,
        r#"DEBUG tool read src/api.ts: throw new Error("usage_limit_reached")"#,
        "INFO all is well, 429 lines written",
        "WARN stream error: too many requests; retrying 1/5 in 200ms",
        "Rate limit reached for this model",
        // A number that only looks the same.
        "12:00:01.429 ERROR the file is gone",
        "ERROR src/api.ts:429 is not closed",
        "ERROR took 1,429 ms",
        "ERROR id 429a",
        "ERROR the usage of the motor is over its limit",
        "ERROR 429.5 mm is too long",
        "ERROR took 429 ms",
        "ERROR request id 429",
        "ERROR tool failed: assert_eq!(status, 429)",
        "ERROR expected 429 apples, retry_after: 999999999",
        // It went on after it.
        "ERROR 429 Too Many Requests\nINFO retrying 1/5\nINFO response.created",
    ] {
        assert_eq!(limit_in_log(log, at(0)), None, "{log}");
    }
    let still = "ERROR 429 Too Many Requests\nINFO retrying 1/5\n\nERROR gave up";
    assert!(limit_in_log(still, at(0)).is_some());
    // Where in the program it was belongs to the error.
    for more in [
        "stack: at x.rs",
        "    at send (client.js:10:4)",
        "at send",
        "Caused by: closed",
    ] {
        let log = format!("ERROR 429 Too Many Requests\n{more}");
        assert!(limit_in_log(&log, at(0)).is_some(), "{log}");
    }
    for real in [
        r#"[error] {"status":429}"#,
        "ERROR HTTP/1.1 429",
        "ERROR HTTP 429: slow down",
        "ERROR core: unexpected status 429",
        "ERROR core: 429 Too Many Requests",
    ] {
        assert!(limit_in_log(real, at(0)).is_some(), "{real}");
    }
}

#[test]
fn a_limit_that_only_a_log_tells_of_never_leads_to_a_paid_key() {
    let mut bench = Bench::new();
    let (plan, other, key) = (on_plan("one"), on_plan("two"), with_key("three"));
    bench.costs_each(&key, 0.1);
    let guess = || Refusal {
        why: Refused::LogSays { resets: None },
        said: "ERROR 429".into(),
    };
    let run = bench.start_with(cap(1.0), Limits::default());

    // To another plan it goes by itself.
    bench.approve(vec![plan.clone(), key.clone(), other.clone()]);
    let begun = bench.begin_with(&run, "a", &plan, 0);
    let next = bench.refuse(&begun, guess(), 1);
    assert_eq!(next, Next::HandOver(other.clone()));

    // With only a key left, the user is asked.
    bench.approve(vec![plan.clone(), key.clone()]);
    let Next::Wait(wait) = ({
        bench
            .crew
            .try_again(&plan.account(), &ChangedBy::User)
            .unwrap();
        let begun = bench.begin_with(&run, "b", &plan, 2);
        bench.refuse(&begun, guess(), 3)
    }) else {
        panic!("it went on");
    };
    assert_eq!((wait.until, wait.promised), (Some(at(3603)), false));
    assert_eq!(wait.ask, Some(key.clone()));
    let asked = bench.problems().pop().unwrap().problem;
    assert_eq!(asked.kind, ProblemKind::UsageLimit);
    assert!(asked.message.contains("with a paid key"), "{asked:?}");
    assert!(matches!(
        bench.try_begin(&run, "b", &key, 4),
        Err(CrewError::ModelWaits(_))
    ));
    // Only the user can answer, and then it goes on.
    for by in [an_agent(), ChangedBy::Openform, ChangedBy::Outside] {
        assert!(matches!(
            bench.crew.limit_is_real(&plan.account(), &by),
            Err(CrewError::NotForAgents(_))
        ));
    }
    bench
        .crew
        .limit_is_real(&plan.account(), &ChangedBy::User)
        .unwrap();
    assert_eq!(
        bench.crew.pick(&bench.project, &id("b"), at(4)).unwrap(),
        key
    );
}

#[test]
fn of_two_refusals_the_newer_and_the_surer_counts() {
    let mut bench = Bench::new();
    let plan = on_plan("one");
    bench.approve(vec![plan.clone()]);
    let run = bench.start();
    let (a, b, c) = (
        bench.begin_with(&run, "a", &plan, 0),
        bench.begin_with(&run, "b", &plan, 0),
        bench.begin_with(&run, "c", &plan, 0),
    );
    let mut refuse = |begun: &Begun, refusal: Refusal, came: i64, now: i64| {
        let Bench { crew, project, .. } = &mut bench;
        crew.refused(project, &begun.attempt.id, refusal, at(came), at(now))
            .unwrap();
        crew.standing(at(now)).unwrap()[0]
            .wait
            .clone()
            .unwrap()
            .until
    };
    assert_eq!(refuse(&a, limit(Some(900)), 10, 11), Some(at(900)));
    // This came in before, and its program took longer to end.
    assert_eq!(refuse(&b, limit(Some(20)), 5, 12), Some(at(900)));
    let guess = Refusal {
        why: Refused::LogSays { resets: None },
        said: String::new(),
    };
    assert_eq!(refuse(&c, guess, 13, 14), Some(at(900)));
}

#[test]
fn usage_is_shown_as_reported_or_as_unknown() {
    let bench = Bench::new();
    let account = bench.model.account();
    let one = |bench: &Bench, now: i64| bench.crew.standing(at(now)).unwrap().remove(0);
    assert_eq!(one(&bench, 0).usage, None);
    let window = |used: Option<f64>| Window {
        name: "5 hours".into(),
        used_percent: used,
        resets: Some(at(100)),
    };
    let reported = |used| {
        let usage = Usage {
            windows: vec![window(used)],
            at: at(0),
        };
        bench.crew.usage_reported(&account, usage).unwrap();
    };
    let shown = |now: i64| one(&bench, now).usage.unwrap().windows[0].used_percent;
    reported(Some(42.0));
    assert_eq!(shown(99), Some(42.0));
    // From the reset on, nobody knows.
    assert_eq!(shown(100), None);
    for nonsense in [None, Some(-1.0)] {
        reported(nonsense);
        assert_eq!(shown(1), None);
    }
}

#[test]
fn paid_prompts_need_a_limit_or_a_yes_to_none() {
    let mut bench = Bench::paid_by_key();
    let model = bench.model.clone();
    bench.costs_each(&model, 0.1);
    let plan = |without_cap: bool, budget: Budget| crate::Plan {
        name: "Build".into(),
        by: openform_contracts::kinds::Asker::User,
        budget,
        limits: Limits::default(),
        without_cap,
        allowed: vec![],
        only: vec![],
    };
    assert!(matches!(
        bench
            .crew
            .start_run(&mut bench.project, plan(true, cap(1.0)), at(0)),
        Err(CrewError::NotNow(_))
    ));
    let run = bench
        .crew
        .start_run(&mut bench.project, plan(false, Budget::default()), at(0))
        .unwrap();
    let begun = bench.begin(&run, "a");
    let attempt = &begun.attempt.id;
    assert!(matches!(bench.ask(attempt, 0), Err(CrewError::NotNow(_))));
    let set = |bench: &Bench, budget: Budget, without_cap: bool| {
        bench
            .crew
            .set_limits(
                &run,
                budget,
                Limits::default(),
                without_cap,
                &ChangedBy::User,
            )
            .unwrap();
    };
    set(&bench, cap(1.0), false);
    let asked = bench.ask(attempt, 0).unwrap();
    assert_eq!(bench.answered(&asked, known(0.1), Tokens::default()), None);

    // Nobody knows the price any more.
    bench
        .crew
        .set_rate(&model, None, &ChangedBy::Openform)
        .unwrap();
    assert!(matches!(
        bench.crew.set_rate(&model, None, &an_agent()),
        Err(CrewError::NotForAgents(_))
    ));
    assert!(matches!(bench.ask(attempt, 0), Err(CrewError::NotNow(_))));
    set(&bench, Budget::default(), true);
    let asked = bench.ask(attempt, 0).unwrap();
    let nobody_said = Cost::Unknown {
        reason: "Not reported.".into(),
    };
    bench.answered(&asked, nobody_said, Tokens::default());
    let spending = bench.crew.spending(&run).unwrap();
    assert_eq!(spending.used.cost_unknown, 1);
    assert!(spending.notes[0].contains("no limit on money"));
    assert!(spending.notes[1].contains("unknown"));
    // A limit for this task or this day still needs a price.
    bench.set_task("a", |t| t.budget = Some(cap(1.0)));
    assert!(matches!(
        bench.ask(attempt, 0),
        Err(CrewError::TaskLimit { passes: false, .. })
    ));
}

#[test]
fn prices_go_up_while_agents_work() {
    let mut bench = Bench::paid_by_key();
    let model = bench.model.clone();
    let rate = |input: u64, output: u64| Rate::Tokens {
        currency: "USD".into(),
        input,
        output,
    };
    let set = |bench: &Bench, rate: Rate| {
        bench
            .crew
            .set_rate(&model, Some(&rate), &ChangedBy::Openform)
            .unwrap();
    };
    let run = bench.start_with(cap(0.05), Limits::default());
    let set_cap = |bench: &Bench| {
        bench
            .crew
            .set_limits(&run, cap(0.05), Limits::default(), false, &ChangedBy::User)
            .unwrap();
    };
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    let used = |bench: &Bench| bench.crew.used(&run).unwrap().money;
    // 1,000 tokens in at 3 USD for a million, and 1,000 out at 15.
    set(&bench, rate(3_000_000, 15_000_000));
    let asked = bench.ask(&one.attempt.id, 0).unwrap();
    assert_eq!(used(&bench), [usd(0.018)]);
    // What is under way may now cost more, so it sets more aside. The other agent
    // cannot have that money.
    set(&bench, rate(6_000_000, 30_000_000));
    assert_eq!(used(&bench), [usd(0.036)]);
    assert!(matches!(
        bench.ask(&two.attempt.id, 0),
        Err(CrewError::NotNow(_))
    ));
    // It may have begun at the old price, so less is not certain.
    set(&bench, rate(1_000_000, 1_000_000));
    assert_eq!(used(&bench), [usd(0.036)]);
    bench.answered(&asked, known(0.02), Tokens::default());
    assert_eq!(used(&bench), [usd(0.02)]);
    bench.ask(&two.attempt.id, 0).unwrap();
    assert_eq!(used(&bench), [usd(0.022)]);
    // The most is never less than it can be, not even by a millionth.
    set(&bench, rate(1, 0));
    bench
        .crew
        .set_limits(
            &run,
            Budget::default(),
            Limits::default(),
            true,
            &ChangedBy::User,
        )
        .unwrap();
    let before = used(&bench)[0].millionths;
    bench.ask(&two.attempt.id, 0).unwrap();
    assert_eq!(used(&bench)[0].millionths, before + 1);
    set_cap(&bench);
    // Without a most for the tokens, a price for each says nothing.
    let open = Most {
        input: Some(1_000),
        output: None,
    };
    assert!(matches!(
        bench
            .crew
            .before_prompt(&bench.project, &one.attempt.id, open, None, at(0)),
        Err(CrewError::NotNow(_))
    ));
}

#[test]
fn wrong_and_missing_cost_reports_count_as_the_most() {
    let mut bench = Bench::paid_by_key();
    let model = bench.model.clone();
    bench.costs_each(&model, 0.4);
    let run = bench.start_with(cap(10.0), Limits::default());
    let begun = bench.begin(&run, "a");
    let used = |bench: &Bench| bench.crew.used(&run).unwrap();
    let some = Tokens {
        input: Some(500),
        output: Some(20),
    };
    for (n, (cost, tokens)) in [
        (known(0.0), some),
        (known(0.0), Tokens::default()),
        (Cost::Included, some),
    ]
    .into_iter()
    .enumerate()
    {
        let asked = bench.ask(&begun.attempt.id, 0).unwrap();
        bench.answered(&asked, cost, tokens);
        let n = n as u32 + 1;
        assert_eq!(used(&bench).cost_unknown, n);
        assert_eq!(used(&bench).money, [usd(0.4 * f64::from(n))]);
        // The same report twice is one cost.
        bench.answered(&asked, Cost::Included, tokens);
        assert_eq!(used(&bench).cost_unknown, n);
    }
    // A prompt that took nothing can cost nothing.
    let asked = bench.ask(&begun.attempt.id, 0).unwrap();
    let nothing = Tokens {
        input: Some(0),
        output: Some(0),
    };
    bench.answered(&asked, known(0.0), nothing);
    assert_eq!(used(&bench).cost_unknown, 3);
    // It never left, they said, and then the bill came.
    let asked = bench.ask(&begun.attempt.id, 0).unwrap();
    bench.crew.never_left(&asked.prompt).unwrap();
    bench.answered(&asked, known(0.3), some);
    assert_eq!(used(&bench).money, [usd(1.5)]);
}

#[test]
fn an_agent_stops_at_the_cap_and_what_went_over_is_shown() {
    let mut bench = Bench::paid_by_key();
    let model = bench.model.clone();
    bench.costs_each(&model, 0.4);
    let run = bench.start_with(cap(1.0), Limits::default());
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    let asked = bench.ask(&one.attempt.id, 0).unwrap();
    let other = bench.ask(&two.attempt.id, 0).unwrap();
    let during = |bench: &Bench, money: Money| {
        bench
            .crew
            .during_prompt(
                &bench.project,
                &asked.prompt,
                Some(money),
                Tokens::default(),
                None,
                at(1),
            )
            .unwrap()
    };
    // What the other set aside is not spent yet, so it is no reason to stop.
    assert_eq!(during(&bench, usd(0.9)), None);
    // A smaller number later is a mistake, or comes from an earlier moment.
    assert_eq!(during(&bench, usd(0.1)), None);
    assert_eq!(bench.crew.used(&run).unwrap().money, [usd(1.3)]);
    let reached = during(&bench, usd(1.0)).unwrap();
    assert_eq!(reached.over, None);
    let reached = during(&bench, usd(1.25)).unwrap();
    assert_eq!(
        reached.to_string(),
        "It went over the limit for the money of this run by 0.25 USD."
    );
    // The agent is cut short, and the bill comes after that.
    bench
        .crew
        .cut(
            &mut bench.project,
            &one.attempt.id,
            crate::Cut::Stopped,
            &reached.to_string(),
            at(2),
        )
        .unwrap();
    // Nobody said what it cost in the end, so it is at least what was seen.
    assert_eq!(bench.crew.spending(&run).unwrap().over, Some(usd(0.25)));
    bench.answered(&asked, known(1.5), Tokens::default());
    let reached = bench.answered(&other, known(0.1), Tokens::default());
    assert_eq!(reached.unwrap().over, Some(usd(0.6)));
    let spending = bench.crew.spending(&run).unwrap();
    assert_eq!(spending.over, Some(usd(0.6)));
    assert!(spending.notes[0].contains("can pass the limit"));
    bench.crew.deliver(&mut bench.project).unwrap();
    let told: Vec<String> = bench
        .problems()
        .into_iter()
        .map(|p| p.problem.message)
        .collect();
    assert_eq!(told.len(), 3, "{told:?}");
    assert!(told[2].contains("0.60 USD over"), "{told:?}");
}

#[test]
fn nothing_goes_on_by_itself_in_a_run_that_the_user_stopped() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    bench.ask(&begun.attempt.id, 0).unwrap();
    bench.crew.stop(&run).unwrap();
    assert_eq!(bench.refuse(&begun, limit(None), 1), Next::Ask);
    assert_eq!(bench.state("a"), TaskState::Interrupted);
    let row = bench.crew.attempt(&begun.attempt.id).unwrap();
    assert_eq!(row.attempt.state, AttemptState::Stopped);
    // A second word about it changes nothing.
    assert_eq!(bench.refuse(&begun, limit(None), 2), Next::Ask);
}

/// Everything goes wrong in every order. What must hold is checked each time that a
/// prompt would leave, because after that it is too late.
#[test]
fn no_order_of_trouble_leads_to_a_model_that_nobody_chose() {
    let models = [
        on_plan("one"),
        with_key("one"),
        on_plan("two"),
        with_key("three"),
    ];
    let mut left = [0u32; 4];
    let mut moved = 0;
    for seed in 1..=4u64 {
        let mut dice = Dice(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15));
        let mut bench = Bench::new();
        for model in &models {
            bench.costs_each(model, 0.3);
        }
        let mut approved = models.to_vec();
        // Each of them is the first choice once.
        approved.rotate_left(seed as usize - 1);
        bench.approve(approved.clone());
        let mut refused: Vec<(crate::Account, i64)> = vec![];
        let run = bench.start_with(cap(3.0), Limits::default());
        let mut open: Vec<Allowed> = vec![];
        for step in 0..60 {
            let now = step * 20;
            let rows = bench.crew.attempts().unwrap();
            let working: Vec<_> = rows
                .iter()
                .filter(|r| r.attempt.state == AttemptState::Running)
                .collect();
            match dice.roll(8) {
                0 => {
                    approved = models
                        .iter()
                        .filter(|_| dice.roll(2) == 0)
                        .cloned()
                        .collect();
                    if !approved.is_empty() {
                        let by = dice.roll(approved.len() as u64) as usize;
                        approved.rotate_left(by);
                    }
                    bench.approve(approved.clone());
                }
                1 if !working.is_empty() => {
                    let row = working[dice.roll(working.len() as u64) as usize];
                    let account = row.model.as_ref().unwrap().account();
                    let until = now + 100;
                    let next = bench
                        .crew
                        .refused(
                            &mut bench.project,
                            &row.attempt.id,
                            limit(Some(until)),
                            at(now),
                            at(now),
                        )
                        .unwrap();
                    refused.retain(|(a, _)| *a != account);
                    refused.push((account, until));
                    if let Next::HandOver(model) = next {
                        assert!(approved.contains(&model));
                        moved += 1;
                    }
                }
                2 if !open.is_empty() => {
                    let asked = open.swap_remove(dice.roll(open.len() as u64) as usize);
                    let cost = match asked.model.paid {
                        crate::Paid::Plan => Cost::Included,
                        crate::Paid::Key => known(dice.roll(6) as f64 / 10.0),
                    };
                    bench.answered(&asked, cost, Tokens::default());
                }
                3 => bench.costs_each(&models[1], 0.1 + dice.roll(5) as f64 / 10.0),
                _ => {}
            }
            let ready = bench.crew.ready(&mut bench.project, &run, at(now)).unwrap();
            if ready.free > 0
                && let Some(task) = ready
                    .tasks
                    .iter()
                    .find(|t| ["a", "b", "c"].contains(&t.as_str()))
            {
                let model = bench.crew.pick(&bench.project, task, at(now)).unwrap();
                bench.begin_with(&run, task.as_str(), &model, now);
            }
            for row in bench.crew.attempts().unwrap() {
                let attempt = &row.attempt.id;
                if row.attempt.state != AttemptState::Running {
                    continue;
                }
                bench.crew.renew(attempt, at(now)).unwrap();
                let before = bench.crew.used(&run).unwrap().money;
                match bench.ask(attempt, now) {
                    Ok(asked) => {
                        // It would leave here.
                        assert!(approved.contains(&asked.model), "{seed} {step}");
                        let account = asked.model.account();
                        assert!(
                            !refused
                                .iter()
                                .any(|(a, until)| *a == account && *until > now),
                            "{seed} {step}"
                        );
                        let after = bench.crew.used(&run).unwrap().money;
                        let limit = usd(3.0).millionths;
                        assert!(
                            after == before || after.iter().all(|m| m.millionths <= limit),
                            "{seed} {step}: {after:?}"
                        );
                        let which = models.iter().position(|m| *m == asked.model).unwrap();
                        left[which] += 1;
                        open.push(asked);
                    }
                    Err(CrewError::NotApproved(_) | CrewError::ModelWaits(_)) => {
                        bench
                            .crew
                            .move_on(&mut bench.project, attempt, at(now))
                            .unwrap();
                    }
                    Err(CrewError::NotNow(_) | CrewError::OverBudget(_)) => {}
                    Err(e) => panic!("{seed} {step}: {e}"),
                }
            }
        }
    }
    // Otherwise this proves nothing.
    assert!(left.iter().all(|n| *n > 3) && moved > 3, "{left:?} {moved}");
}

/// Nobody should do this, and a sum that leaves one out would say too little.
#[test]
fn a_prompt_that_is_paid_in_two_currencies_counts_in_both() {
    let mut bench = Bench::paid_by_key();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let (crew, store) = (&bench.crew, &bench.project);
    let ask = || {
        crew.before_prompt(
            store,
            &begun.attempt.id,
            crate::Most::default(),
            None,
            at(0),
        )
    };
    let prompt = ask().unwrap().prompt;
    for currency in ["USD", "EUR"] {
        let money = openform_contracts::run::Money {
            millionths: 7,
            currency: currency.into(),
        };
        let none = Tokens::default();
        crew.during_prompt(store, &prompt, Some(money), none, None, at(1))
            .unwrap();
    }
    let unknown = Cost::Unknown {
        reason: "It did not say.".into(),
    };
    crew.after_prompt(store, &prompt, unknown, Tokens::default(), None, at(2))
        .unwrap();
    assert_eq!(crew.used(&run).unwrap().money.len(), 2);
}

#[test]
fn auto_takes_the_model_that_fits_and_the_plan_with_the_most_left() {
    let mut bench = Bench::new();
    let (mut sonnet, mut opus) = (on_plan("claude"), on_plan("claude"));
    sonnet.name = Some("sonnet".into());
    opus.name = Some("opus".into());
    let codex = on_plan("codex");
    let approved = Approved(vec![Rule {
        auto: true,
        work: None,
        models: vec![opus.clone(), sonnet.clone(), codex.clone()],
    }]);
    bench
        .crew
        .approve(&bench.project, &approved, &ChangedBy::User)
        .unwrap();
    bench.set_task("b", |t| t.discipline = Some(Discipline::Tester));
    bench.start();
    let pick =
        |bench: &Bench, task: &str| bench.crew.pick(&bench.project, &id(task), at(0)).unwrap();
    // Nothing is known of either plan, so the list's order holds among equals.
    assert_eq!(pick(&bench, "a"), sonnet);
    assert_eq!(pick(&bench, "b"), opus);
    let used = |percent| Usage {
        windows: vec![Window {
            name: "week".into(),
            used_percent: Some(percent),
            resets: None,
        }],
        at: at(0),
    };
    bench
        .crew
        .usage_reported(&sonnet.account(), used(80.0))
        .unwrap();
    bench
        .crew
        .usage_reported(&codex.account(), used(20.0))
        .unwrap();
    assert_eq!(pick(&bench, "a"), codex);
    // Hard work stays with the model for it while its plan has anything left.
    assert_eq!(pick(&bench, "b"), opus);
    bench
        .crew
        .usage_reported(&sonnet.account(), used(100.0))
        .unwrap();
    assert_eq!(pick(&bench, "b"), codex);
}
