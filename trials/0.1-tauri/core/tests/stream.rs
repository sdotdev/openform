use std::convert::Infallible;
use std::sync::atomic::{AtomicBool, Ordering};

use openform_trial_core::{pulse_us, run_stream, Clock, JointEvent, StreamSpec};

fn spec(rate_per_s: u32, duration_ms: u32, batch_ms: u32) -> StreamSpec {
    StreamSpec {
        run: 7,
        rate_per_s,
        duration_ms,
        batch_ms,
    }
}

fn collect(spec: StreamSpec) -> (Vec<JointEvent>, openform_trial_core::StreamReport) {
    let mut got = Vec::new();
    let report = run_stream(
        spec,
        Clock::start(),
        &AtomicBool::new(false),
        &mut |e: Vec<JointEvent>| {
            got.extend(e);
            Ok::<_, Infallible>(())
        },
    )
    .unwrap();
    (got, report)
}

#[test]
fn sends_every_event_once_in_order() {
    for batch_ms in [0, 8] {
        let (got, report) = collect(spec(5000, 200, batch_ms));
        assert_eq!(report.sent, 1000);
        assert!(!report.cancelled);
        let seqs: Vec<u32> = got.iter().map(|e| e.seq).collect();
        assert_eq!(seqs, (0..1000).collect::<Vec<_>>());
        assert!(
            got.windows(2).all(|w| w[0].sent_ns <= w[1].sent_ns),
            "batch_ms {batch_ms}"
        );
    }
}

#[test]
fn batching_reduces_messages_not_events() {
    let (got, report) = collect(spec(5000, 200, 10));
    assert_eq!(got.len(), 1000);
    assert!(report.messages < 50, "{} messages", report.messages);
}

#[test]
fn does_not_finish_early() {
    let (_, report) = collect(spec(1000, 200, 0));
    assert!(
        report.elapsed_ms >= 198.0,
        "finished in {} ms",
        report.elapsed_ms
    );
}

#[test]
fn cancel_stops_the_stream() {
    let cancel = AtomicBool::new(false);
    let mut seen = 0;
    let report = run_stream(
        spec(1000, 60_000, 0),
        Clock::start(),
        &cancel,
        &mut |_: Vec<JointEvent>| {
            seen += 1;
            if seen == 5 {
                cancel.store(true, Ordering::Relaxed);
            }
            Ok::<_, Infallible>(())
        },
    )
    .unwrap();
    assert!(report.cancelled);
    assert_eq!(report.sent, 5);
}

#[test]
fn a_failing_sink_is_reported() {
    let out = run_stream(
        spec(1000, 100, 0),
        Clock::start(),
        &AtomicBool::new(false),
        &mut |_: Vec<JointEvent>| Err("closed"),
    );
    assert_eq!(out.unwrap_err(), "closed");
}

#[test]
fn servo_pulse_matches_known_values() {
    assert_eq!(pulse_us(0.0), 1000.0);
    assert_eq!(pulse_us(90.0), 1500.0);
    assert_eq!(pulse_us(180.0), 2000.0);
    assert_eq!(pulse_us(400.0), 2000.0);
}

#[test]
fn json_uses_the_names_the_screen_expects() {
    let (got, _) = collect(spec(1000, 5, 0));
    let v = serde_json::to_value(&got[0]).unwrap();
    for key in [
        "run", "seq", "sentNs", "kind", "joint", "angleDeg", "pulseUs",
    ] {
        assert!(v.get(key).is_some(), "missing {key}");
    }
}
