//! Brings two changed versions of a text together, line by line.

use similar::{Algorithm, DiffOp, capture_diff_slices};

/// A piece of the result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Piece {
    /// Only one side changed it, or neither, or both in the same way.
    Agreed(String),
    /// Both changed it, and not in the same way.
    Differs {
        base: String,
        project: String,
        attempt: String,
        /// Lines of the project's version, counted from 1. When the project has
        /// none of them left, both name the line that comes next.
        first_line: u32,
        last_line: u32,
    },
}

/// Lines `from..to` of the base became `new_from..new_to`.
#[derive(Clone, Copy)]
struct Change {
    from: usize,
    to: usize,
    new_from: usize,
    new_to: usize,
    /// It could as well have happened anywhere in these lines of the base, because
    /// they repeat: of three empty lines, nobody can say which one went.
    room: (usize, usize),
}

pub fn merge(base: &str, project: &str, attempt: &str) -> Vec<Piece> {
    let (b, p, a) = (lines(base), lines(project), lines(attempt));
    let ours = changes(&b, &p);
    let theirs = changes(&b, &a);
    let mut pieces = Vec::new();
    let mut agreed = String::new();
    let (mut i, mut j) = (0, 0);
    // How far each side is ahead of the base, for lines that did not change.
    let mut at = 0;
    while i < ours.len() || j < theirs.len() {
        let first = [ours.get(i), theirs.get(j)]
            .into_iter()
            .flatten()
            .min_by_key(|c| c.from)
            .copied();
        let Some(first) = first else { break };
        // Changes that overlap or touch belong together. Two that only touch may
        // still be about the same thing, such as a value and its comment.
        let (mut start, mut end, mut room) = (first.from, first.to, first.room);
        let (first_i, first_j) = (i, j);
        // Whether two belong together only because the lines between them repeat.
        let mut unsure = false;
        loop {
            let near = |c: &&Change| c.from <= end || c.room.0 < room.1;
            let c = if let Some(c) = ours.get(i).filter(near) {
                i += 1;
                c
            } else if let Some(c) = theirs.get(j).filter(near) {
                j += 1;
                c
            } else {
                break;
            };
            unsure |= c.from > end;
            end = end.max(c.to);
            room = (room.0.min(c.room.0), room.1.max(c.room.1));
        }
        if unsure {
            (start, end) = (room.0.max(at), room.1);
        }
        agreed.extend(b[at..start].iter().copied());
        at = end;
        let now = |all: &[Change], from: usize, to: usize| -> (usize, usize) {
            // Before the first change here, a side is as far ahead as the last
            // change before it left it.
            let shift = |n: usize| {
                n.checked_sub(1)
                    .map_or((0, 0), |n| (all[n].to, all[n].new_to))
            };
            let (old, new) = shift(from);
            let first = new + (start - old);
            let (old, new) = shift(to);
            let last = if to > from {
                new + (end - old)
            } else {
                first + (end - start)
            };
            (first, last)
        };
        let (p_from, p_to) = now(&ours, first_i, i);
        let (a_from, a_to) = now(&theirs, first_j, j);
        let project = &p[p_from..p_to];
        let attempt = &a[a_from..a_to];
        if i == first_i || (project == attempt && !unsure) {
            agreed.extend(attempt.iter().copied());
        } else if j == first_j {
            agreed.extend(project.iter().copied());
        } else {
            if !agreed.is_empty() {
                pieces.push(Piece::Agreed(std::mem::take(&mut agreed)));
            }
            pieces.push(Piece::Differs {
                base: b[start..end].concat(),
                project: project.concat(),
                attempt: attempt.concat(),
                first_line: p_from as u32 + 1,
                last_line: p_to.max(p_from + 1) as u32,
            });
        }
    }
    agreed.extend(b[at..].iter().copied());
    if !agreed.is_empty() {
        pieces.push(Piece::Agreed(agreed));
    }
    pieces
}

/// Each line with its ending, so that nothing about endings is lost.
fn lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

fn changes(old: &[&str], new: &[&str]) -> Vec<Change> {
    let mut found: Vec<Change> = Vec::new();
    for op in capture_diff_slices(Algorithm::Patience, old, new) {
        if matches!(op, DiffOp::Equal { .. }) {
            continue;
        }
        let (o, n) = (op.old_range(), op.new_range());
        match found.last_mut() {
            // A removal and an addition at one place are one change.
            Some(last) if last.to == o.start && last.new_to == n.start => {
                last.to = o.end;
                last.new_to = n.end;
                last.room.1 = o.end;
            }
            _ => found.push(Change {
                from: o.start,
                to: o.end,
                new_from: n.start,
                new_to: n.end,
                room: (o.start, o.end),
            }),
        }
    }
    debug_assert!(found.is_sorted_by_key(|c| c.new_from));
    for change in &mut found {
        // Only lines that went, or only lines that came, can have moved.
        let Change { from, to, .. } = *change;
        let lines = match (from == to, change.new_from == change.new_to) {
            (false, true) => &old[from..to],
            (true, false) => &new[change.new_from..change.new_to],
            _ => continue,
        };
        let n = lines.len();
        let up = (0..from)
            .rev()
            .zip(0..)
            .take_while(|(at, k)| old[*at] == lines[n - 1 - k % n])
            .count();
        let down = (to..old.len())
            .zip(0..)
            .take_while(|(at, k)| old[*at] == lines[k % n])
            .count();
        change.room = (from - up, to + down);
    }
    found
}

#[cfg(test)]
// Only for tests, which start git and this test program itself.
#[allow(clippy::disallowed_methods)]
mod tests {
    use super::*;

    fn joined(base: &str, project: &str, attempt: &str) -> Option<String> {
        merge(base, project, attempt)
            .into_iter()
            .map(|piece| match piece {
                Piece::Agreed(text) => Some(text),
                Piece::Differs { .. } => None,
            })
            .collect()
    }

    const BASE: &str = "a\nb\nc\nd\ne\nf\n";

    #[test]
    fn changes_apart_from_each_other_are_joined() {
        let got = joined(BASE, "a\nB\nc\nd\ne\nf\n", "a\nb\nc\nd\nE\nf\ng\n");
        assert_eq!(got.as_deref(), Some("a\nB\nc\nd\nE\nf\ng\n"));
        // With lines added before the change, places in each version differ.
        let got = joined(BASE, "0\n0\na\nb\nc\nd\ne\n", "a\nb\nc\nX\nY\ne\nf\n");
        assert_eq!(got.as_deref(), Some("0\n0\na\nb\nc\nX\nY\ne\n"));
    }

    #[test]
    fn the_same_line_is_a_conflict_and_says_where() {
        let pieces = merge(BASE, "0\na\nb\nP\nd\ne\nf\n", "a\nb\nA\nd\ne\nf\n");
        assert_eq!(
            pieces[1],
            Piece::Differs {
                base: "c\n".into(),
                project: "P\n".into(),
                attempt: "A\n".into(),
                first_line: 4,
                last_line: 4,
            }
        );
        assert_eq!(pieces.len(), 3);
    }

    #[test]
    fn touching_changes_are_a_conflict() {
        assert_eq!(
            joined(BASE, "a\nB\nc\nd\ne\nf\n", "a\nb\nC\nd\ne\nf\n"),
            None
        );
        // Two additions at one place: nobody can know which comes first.
        assert_eq!(joined("a\n", "a\nb\n", "a\nc\n"), None);
    }

    #[test]
    fn the_same_change_on_both_sides_is_no_conflict() {
        let same = "a\nX\nc\nd\ne\nf\n";
        assert_eq!(joined(BASE, same, same).as_deref(), Some(same));
    }

    #[test]
    fn a_change_to_lines_that_repeat_is_never_made_twice() {
        // Each removed one of the empty lines, and nobody can say whether it was the
        // same one, wherever the comparison happens to put it.
        for (base, p, a) in [
            ("bacabbbaadb", "bacabbaadb", "baabbaadb"),
            ("abbcccccdabb", "bbccccdabb", "abbccccdabb"),
            ("cdbbbbbcc", "cdbbbbcP", "cAdbbbbcc"),
        ] {
            let text =
                |letters: &str| -> String { letters.chars().flat_map(|c| [c, '\n']).collect() };
            assert_eq!(joined(&text(base), &text(p), &text(a)), None, "{base}");
        }
        // Farther apart than the lines that repeat, they are two changes.
        assert_eq!(
            joined("a\nx\nb\nx\nc\n", "a\nb\nx\nc\n", "a\nx\nb\nc\n").as_deref(),
            Some("a\nb\nc\n")
        );
    }

    /// Git knows this trade. Where both join by themselves, it has to be the same.
    #[test]
    fn what_is_joined_is_what_git_joins() {
        let temp = tempfile::tempdir().unwrap();
        let mut dice = 0x9e37_79b9_7f4a_7c15_u64;
        let mut roll = |sides: usize| {
            dice ^= dice << 13;
            dice ^= dice >> 7;
            dice ^= dice << 17;
            (dice % sides as u64) as usize
        };
        let mut same = 0;
        for _ in 0..800 {
            let base: Vec<&str> = (0..4 + roll(10))
                .map(|_| ["a\n", "b\n", "c\n", "d\n"][roll(4)])
                .collect();
            let mut change = |mark: &'static str| {
                let mut lines = base.clone();
                for _ in 0..1 + roll(2) {
                    let at = roll(lines.len() + 1);
                    if at < lines.len() && roll(3) > 0 {
                        lines.remove(at);
                    } else {
                        lines.insert(at, mark);
                    }
                }
                lines.concat()
            };
            let (p, a, b) = (change("P\n"), change("A\n"), base.concat());
            let Some(mine) = joined(&b, &p, &a) else {
                continue;
            };
            for (name, text) in [("p", &p), ("b", &b), ("a", &a)] {
                std::fs::write(temp.path().join(name), text).unwrap();
            }
            let git = std::process::Command::new("git")
                .current_dir(temp.path())
                .args(["merge-file", "-p", "-q", "p", "b", "a"])
                .output()
                .unwrap();
            if git.status.success() {
                assert_eq!(mine.as_bytes(), git.stdout, "{b:?} {p:?} {a:?}");
                same += 1;
            }
        }
        assert!(same > 300, "{same}");
    }

    #[test]
    fn a_removal_against_a_change_is_a_conflict() {
        let pieces = merge(BASE, "a\nb\ne\nf\n", "a\nb\nC\nd\ne\nf\n");
        let Piece::Differs {
            project,
            first_line,
            last_line,
            ..
        } = &pieces[1]
        else {
            unreachable!("{pieces:?}")
        };
        assert_eq!((project.as_str(), *first_line, *last_line), ("", 3, 3));
    }

    #[test]
    fn no_line_is_ever_lost_or_made_up() {
        // Every way to change four lines on each side: keep, drop, change, add.
        let change = |mut way: usize, mark: &str| {
            let mut out = String::new();
            for line in ["a", "b", "c", "d"] {
                match way % 4 {
                    0 => out += &format!("{line}\n"),
                    1 => {}
                    2 => out += &format!("{line}{mark}\n"),
                    _ => out += &format!("{line}\n{mark}{line}\n"),
                }
                way /= 4;
            }
            out
        };
        let base = "a\nb\nc\nd\n";
        for p in 0..256 {
            for a in 0..256 {
                let (project, attempt) = (change(p, "P"), change(a, "A"));
                let pieces = merge(base, &project, &attempt);
                // Taking one side everywhere gives a text with all of its changes.
                let side = |ours: bool| -> String {
                    pieces
                        .iter()
                        .map(|piece| match piece {
                            Piece::Agreed(text) => text.as_str(),
                            Piece::Differs { project, .. } if ours => project,
                            Piece::Differs { attempt, .. } => attempt,
                        })
                        .collect()
                };
                for (text, mark) in [(side(true), 'P'), (side(false), 'A')] {
                    let own = if mark == 'P' { &project } else { &attempt };
                    for line in own.lines().filter(|l| l.contains(mark)) {
                        assert!(text.lines().any(|l| l == line), "{project:?} {attempt:?}");
                    }
                }
                if project == base {
                    assert_eq!(side(true), attempt);
                }
                if attempt == base {
                    assert_eq!(side(true), project);
                }
            }
        }
    }
}
