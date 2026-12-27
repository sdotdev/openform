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
        let start = [ours.get(i), theirs.get(j)]
            .into_iter()
            .flatten()
            .map(|c| c.from)
            .min()
            .unwrap_or(b.len());
        // Changes that overlap or touch belong together. Two that only touch may
        // still be about the same thing, such as a value and its comment.
        let (mut end, first_i, first_j) = (start, i, j);
        loop {
            if let Some(c) = ours.get(i).filter(|c| c.from <= end) {
                end = end.max(c.to);
                i += 1;
            } else if let Some(c) = theirs.get(j).filter(|c| c.from <= end) {
                end = end.max(c.to);
                j += 1;
            } else {
                break;
            }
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
        if i == first_i || project == attempt {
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
            }
            _ => found.push(Change {
                from: o.start,
                to: o.end,
                new_from: n.start,
                new_to: n.end,
            }),
        }
    }
    debug_assert!(found.is_sorted_by_key(|c| c.new_from));
    found
}

#[cfg(test)]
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
