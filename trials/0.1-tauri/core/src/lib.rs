//! The part of the trial that knows nothing about the desktop shell.
//!
//! It produces a paced, numbered stream of joint events and hands them to any
//! [`Sink`]. The Tauri app supplies one sink per transport it wants to measure.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// Monotonic clock whose zero is the moment it was created.
#[derive(Clone, Copy, Debug)]
pub struct Clock(Instant);

impl Clock {
    pub fn start() -> Self {
        Self(Instant::now())
    }

    /// Nanoseconds since the clock started. Stays exact in a JavaScript number
    /// for about 104 days.
    pub fn now_ns(&self) -> u64 {
        self.0.elapsed().as_nanos() as u64
    }
}

/// Roughly the shape a simulated servo would report.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JointEvent {
    pub run: u32,
    pub seq: u32,
    pub sent_ns: u64,
    pub kind: String,
    pub source: String,
    pub joint: u8,
    pub angle_deg: f64,
    pub pulse_us: f64,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamSpec {
    pub run: u32,
    pub rate_per_s: u32,
    pub duration_ms: u32,
    /// Zero sends each event on its own. Otherwise events are collected and
    /// handed over together this often.
    pub batch_ms: u32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamReport {
    pub sent: u32,
    pub messages: u32,
    pub elapsed_ms: f64,
    pub cancelled: bool,
    /// How much longer than asked the system let this thread sleep.
    pub mean_overslept_ms: f64,
    pub max_overslept_ms: f64,
}

pub trait Sink {
    type Error;
    fn deliver(&mut self, events: Vec<JointEvent>) -> Result<(), Self::Error>;
}

impl<F, E> Sink for F
where
    F: FnMut(Vec<JointEvent>) -> Result<(), E>,
{
    type Error = E;
    fn deliver(&mut self, events: Vec<JointEvent>) -> Result<(), E> {
        self(events)
    }
}

/// Servo motion for one joint: a slow sweep, offset so the joints differ.
pub fn joint_angle(joint: u8, at_ns: u64) -> f64 {
    let t = at_ns as f64 / 1e9;
    let speed = 0.6 + 0.25 * f64::from(joint);
    90.0 + 45.0 * (t * speed + f64::from(joint)).sin()
}

/// Standard hobby servo mapping: 0 to 180 degrees is 1000 to 2000 microseconds.
pub fn pulse_us(angle_deg: f64) -> f64 {
    1000.0 + angle_deg.clamp(0.0, 180.0) / 180.0 * 1000.0
}

/// Runs a stream on the calling thread until it is finished or cancelled.
///
/// Each event has a due time. When the thread wakes late it sends everything
/// that is due, so the average rate holds even though sleeps are coarse.
pub fn run_stream<S: Sink>(
    spec: StreamSpec,
    clock: Clock,
    cancel: &AtomicBool,
    sink: &mut S,
) -> Result<StreamReport, S::Error> {
    let total = (u64::from(spec.rate_per_s) * u64::from(spec.duration_ms) / 1000) as u32;
    let started = Instant::now();
    let mut report = StreamReport::default();
    let mut sleeps = 0u32;
    let mut overslept_total = 0.0;

    while report.sent < total {
        if cancel.load(Ordering::Relaxed) {
            report.cancelled = true;
            break;
        }
        let elapsed = started.elapsed().as_secs_f64();
        let due = ((elapsed * f64::from(spec.rate_per_s)) as u32 + 1).min(total);
        if due > report.sent {
            if spec.batch_ms == 0 {
                while report.sent < due && !cancel.load(Ordering::Relaxed) {
                    sink.deliver(vec![event(&spec, report.sent, clock)])?;
                    report.sent += 1;
                    report.messages += 1;
                }
            } else {
                // Stamp each event with the time it was due, not the time the
                // batch left, so waiting in the batch counts as delay.
                let now = clock.now_ns();
                let events = (report.sent..due)
                    .map(|seq| {
                        let mut e = event(&spec, seq, clock);
                        let late = elapsed - f64::from(seq) / f64::from(spec.rate_per_s);
                        e.sent_ns = now.saturating_sub((late.max(0.0) * 1e9) as u64);
                        e
                    })
                    .collect();
                sink.deliver(events)?;
                report.sent = due;
                report.messages += 1;
            }
        }
        let next = f64::from(report.sent) / f64::from(spec.rate_per_s);
        let wait = (next - started.elapsed().as_secs_f64()).max(f64::from(spec.batch_ms) / 1000.0);
        if wait > 0.0 {
            // Cap the sleep so that cancelling a slow stream is prompt.
            let asked = wait.min(0.05);
            let before = Instant::now();
            std::thread::sleep(Duration::from_secs_f64(asked));
            let over = (before.elapsed().as_secs_f64() - asked).max(0.0) * 1000.0;
            sleeps += 1;
            overslept_total += over;
            report.max_overslept_ms = report.max_overslept_ms.max(over);
        }
    }
    report.mean_overslept_ms = overslept_total / f64::from(sleeps.max(1));
    report.elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
    Ok(report)
}

fn event(spec: &StreamSpec, seq: u32, clock: Clock) -> JointEvent {
    let sent_ns = clock.now_ns();
    let joint = (seq % 3) as u8;
    let angle_deg = joint_angle(joint, sent_ns);
    JointEvent {
        run: spec.run,
        seq,
        sent_ns,
        kind: "joint.moved".into(),
        source: "trial-generator".into(),
        joint,
        angle_deg,
        pulse_us: pulse_us(angle_deg),
    }
}
