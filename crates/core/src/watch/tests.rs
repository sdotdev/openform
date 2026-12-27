use super::*;
use tempfile::TempDir;

fn files(all: &[(&str, &str)]) -> Files {
    let file = |(path, text): &(&str, &str)| ((*path).to_owned(), text.as_bytes().to_vec());
    all.iter().map(file).collect()
}

fn left(dir: &TempDir, now: &Files) -> Files {
    let project = "arm".parse().unwrap();
    let (_, before) = Watch::left(dir.path(), dir.path(), &project)
        .unwrap()
        .unwrap();
    before.when(now)
}

#[test]
fn a_save_that_was_cut_short_counts_only_when_it_is_there() {
    let dir = TempDir::new().unwrap();
    let project = "arm".parse().unwrap();
    let old = files(&[("a", "1"), ("b", "1"), ("c", "1")]);
    let new = files(&[("a", "2"), ("b", "1")]);
    let mut watch = Watch::start(dir.path(), dir.path(), &project, &old, None).unwrap();
    watch.next(&new).unwrap();
    assert_eq!(left(&dir, &old), old);
    assert_eq!(left(&dir, &new), new);
    // Both were changed since, so the save is what the user wanted last.
    assert_eq!(
        left(&dir, &files(&[("a", "x"), ("b", "1"), ("c", "x")])),
        new
    );
    // Someone changed one of them since.
    assert_eq!(left(&dir, &files(&[("a", "x"), ("b", "1")])), new);
    assert_eq!(
        left(&dir, &files(&[("a", "x"), ("b", "1"), ("c", "1")])),
        old
    );
    watch.placed(&new).unwrap();
    assert_eq!(left(&dir, &old), new);

    // One that came to nothing is forgotten by the next.
    watch.next(&files(&[("a", "3")])).unwrap();
    let last = files(&[("a", "2"), ("b", "4")]);
    watch.next(&last).unwrap();
    watch.placed(&last).unwrap();
    assert_eq!(left(&dir, &old), last);
}

#[test]
fn a_line_that_was_cut_short_is_written_over() {
    let dir = TempDir::new().unwrap();
    let project = "arm".parse().unwrap();
    let old = files(&[("a", "1")]);
    let mut watch = Watch::start(dir.path(), dir.path(), &project, &old, None).unwrap();
    let file = watch.file.clone();
    let mut text = fs::read(&file).unwrap();
    text.extend(b"half a li");
    fs::write(&file, text).unwrap();
    assert_eq!(left(&dir, &old), old);
    let new = files(&[("a", "2")]);
    watch.next(&new).unwrap();
    watch.placed(&new).unwrap();
    watch.join(&"claude".parse().unwrap()).unwrap();
    let (again, before) = Watch::left(dir.path(), dir.path(), &project)
        .unwrap()
        .unwrap();
    assert_eq!(before.when(&new), new);
    assert_eq!(again.during(), ["claude".parse().unwrap()]);
    watch.end().unwrap();
    assert!(
        Watch::left(dir.path(), dir.path(), &project)
            .unwrap()
            .is_none()
    );
}
