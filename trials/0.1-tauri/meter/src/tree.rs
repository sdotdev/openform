//! Finds every process that belongs to one launch of the app.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

use crate::memory;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Proc {
    pub pid: u32,
    pub parent: Option<u32>,
    pub started: u64,
}

/// Everything below `root`. A parent id can be reused after its process ends,
/// so a child that is older than its parent is not a child.
pub fn descendants(root: u32, all: &[Proc]) -> HashSet<u32> {
    let started: HashMap<u32, u64> = all.iter().map(|p| (p.pid, p.started)).collect();
    let mut found = HashSet::from([root]);
    loop {
        let before = found.len();
        for p in all {
            if let Some(parent) = p.parent.filter(|id| found.contains(id)) {
                if started.get(&parent).is_some_and(|s| *s <= p.started) {
                    found.insert(p.pid);
                }
            }
        }
        if found.len() == before {
            return found;
        }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub fair_bytes: u64,
    pub resident_bytes: u64,
    /// Processes whose fair figure could not be read; their resident size was used.
    pub unreadable: u32,
    #[serde(skip)]
    pub cpu_ms: HashMap<u32, u64>,
    pub by_name: BTreeMap<String, ProcGroup>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcGroup {
    pub count: u32,
    pub fair_bytes: u64,
}

pub struct Watcher {
    sys: System,
    root: u32,
    /// macOS starts web view processes from launchd, not from the app, so they
    /// are recognised as the WebKit processes that were not there before.
    existing_webkit: HashSet<u32>,
    look_for_webkit: bool,
}

/// Processor time used between two samples. Work done by a process that ended
/// in between cannot be seen, so the caller reports how many did.
pub fn cpu_between(first: &Sample, last: &Sample) -> (u64, usize) {
    let used = last
        .cpu_ms
        .iter()
        .map(|(pid, ms)| ms.saturating_sub(*first.cpu_ms.get(pid).unwrap_or(&0)))
        .sum();
    let ended = first
        .cpu_ms
        .keys()
        .filter(|pid| !last.cpu_ms.contains_key(pid))
        .count();
    (used, ended)
}

impl Watcher {
    /// Call before launching, then set the root with [`Watcher::follow`].
    pub fn new(system_web_view: bool) -> std::io::Result<Self> {
        let sys = System::new().map_err(|e| std::io::Error::other(e.to_string()))?;
        let mut w = Self {
            sys,
            root: 0,
            existing_webkit: HashSet::new(),
            look_for_webkit: cfg!(target_os = "macos") && system_web_view,
        };
        w.refresh();
        w.existing_webkit = w.webkit();
        Ok(w)
    }

    pub fn follow(&mut self, root: u32) {
        self.root = root;
    }

    fn refresh(&mut self) {
        let kind = ProcessRefreshKind::nothing()
            .with_memory()
            .with_cpu()
            .without_tasks();
        self.sys
            .refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
    }

    fn webkit(&self) -> HashSet<u32> {
        if !self.look_for_webkit {
            return HashSet::new();
        }
        self.sys
            .processes()
            .values()
            .filter(|p| p.name().to_string_lossy().starts_with("com.apple.WebKit"))
            .map(|p| p.pid().as_u32())
            .collect()
    }

    fn members(&self) -> HashSet<u32> {
        let all: Vec<Proc> = self
            .sys
            .processes()
            .values()
            .map(|p| Proc {
                pid: p.pid().as_u32(),
                parent: p.parent().map(Pid::as_u32),
                started: p.start_time(),
            })
            .collect();
        let mut found = descendants(self.root, &all);
        found.extend(self.webkit().difference(&self.existing_webkit));
        found
    }

    pub fn sample(&mut self) -> Sample {
        self.refresh();
        let mut out = Sample::default();
        for pid in self.members() {
            let Some(p) = self.sys.process(Pid::from_u32(pid)) else {
                continue;
            };
            let fair = memory::fair_bytes(pid).unwrap_or_else(|| {
                out.unreadable += 1;
                p.memory()
            });
            out.fair_bytes += fair;
            out.resident_bytes += p.memory();
            out.cpu_ms.insert(pid, p.accumulated_cpu_time());
            let group = out
                .by_name
                .entry(p.name().to_string_lossy().into_owned())
                .or_default();
            group.count += 1;
            group.fair_bytes += fair;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(pid: u32, parent: u32, started: u64) -> Proc {
        Proc {
            pid,
            parent: Some(parent),
            started,
        }
    }

    #[test]
    fn includes_grandchildren_and_nothing_else() {
        let all = [
            p(10, 1, 5),
            p(12, 11, 7),
            p(11, 10, 6),
            p(20, 1, 6),
            p(21, 20, 7),
        ];
        assert_eq!(descendants(10, &all), HashSet::from([10, 11, 12]));
    }

    #[test]
    fn processor_time_is_compared_per_process() {
        let at = |list: &[(u32, u64)]| Sample {
            cpu_ms: list.iter().copied().collect(),
            ..Sample::default()
        };
        // One process grew by 30, one is new with 5, and one ended.
        let got = cpu_between(&at(&[(1, 100), (2, 900)]), &at(&[(1, 130), (3, 5)]));
        assert_eq!(got, (35, 1));
    }

    #[test]
    fn ignores_an_older_process_with_a_reused_parent_id() {
        let all = [p(10, 1, 50), p(11, 10, 3), p(12, 10, 50)];
        assert_eq!(descendants(10, &all), HashSet::from([10, 12]));
    }
}
