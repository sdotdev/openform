//! What arduino-cli did to a sketch before the compiler saw it: join the `.ino`
//! tabs, include `Arduino.h`, declare the functions before they are used, and
//! say which libraries are asked for.

/// The libraries that come with the compiler.
const LIBRARIES: [&str; 5] = ["EEPROM", "Servo", "SoftwareSerial", "SPI", "Wire"];

/// One `.cpp` from the `.ino` files, each given as its path and text, in order.
/// `#line` keeps every mistake at the file and line the user wrote.
pub(crate) fn join(tabs: &[(String, String)]) -> String {
    let mut all = String::new();
    for (path, text) in tabs {
        all.push_str(&format!("#line 1 \"{path}\"\n{text}"));
        if !all.ends_with('\n') {
            all.push('\n');
        }
    }
    let (found, directives) = functions(&all);
    let Some(&(function, _)) = found.first() else {
        return format!("#include <Arduino.h>\n{all}");
    };
    // Declarations inside an `#if` would be there only when it holds.
    let first = conditional(&all, &directives, function).unwrap_or(function);
    let (before, after) = all.split_at(first);
    let mut out = format!("#include <Arduino.h>\n{before}");
    if !out.ends_with('\n') {
        out.push('\n');
    }
    // The functions are in order, so the text and its directives are gone through
    // once for all of them.
    let lines = places(&all);
    let place = |at: usize| lines[lines.partition_point(|l| l.0 <= at) - 1];
    let mut open = Vec::new();
    let mut ahead = directives.iter().copied().peekable();
    for (at, declaration) in &found {
        let (_, path, line) = place(*at);
        while let Some(hash) = ahead.next_if(|&hash| hash < *at) {
            branch(&mut open, &all[hash..]);
        }
        // Declared only where it is defined: its types may exist nowhere else.
        for condition in open.iter().flatten() {
            out.push_str(condition);
            out.push('\n');
        }
        out.push_str(&format!("#line {line} \"{path}\"\n{declaration};\n"));
        out.push_str(&"#endif\n".repeat(open.len()));
    }
    let (_, path, line) = place(first);
    out.push_str(&format!("#line {line} \"{path}\"\n{after}"));
    out
}

/// Keeps `open`, the `#if`s that are open, outermost first, each with the lines
/// of its branches, after the directive that `from` starts with.
fn branch(open: &mut Vec<Vec<String>>, from: &str) {
    let word = from[1..].trim_start();
    if word.starts_with("if") {
        open.push(vec![whole(from)]);
    } else if word.starts_with("el") {
        if let Some(branches) = open.last_mut() {
            branches.push(whole(from));
        }
    } else if word.starts_with("endif") {
        open.pop();
    }
}

/// A directive with the lines that go on from it, without a comment at its end.
fn whole(from: &str) -> String {
    let mut out = String::new();
    for line in from.lines() {
        let comment = ["//", "/*"].iter().filter_map(|mark| line.find(mark)).min();
        let line = line[..comment.unwrap_or(line.len())].trim_end();
        out.push_str(line.strip_suffix('\\').unwrap_or(line));
        if !line.ends_with('\\') {
            break;
        }
    }
    out
}

/// The start of the outermost `#if` that is still open at `at`.
fn conditional(all: &str, directives: &[usize], at: usize) -> Option<usize> {
    let mut open = Vec::new();
    for &hash in directives.iter().take_while(|&&hash| hash < at) {
        let word = all[hash + 1..].trim_start();
        if word.starts_with("if") {
            open.push(all[..hash].rfind('\n').map_or(0, |n| n + 1));
        } else if word.starts_with("endif") {
            open.pop();
        }
    }
    open.first().copied()
}

/// Where each line of the joined text starts, with its tab and its number there.
fn places(all: &str) -> Vec<(usize, &str, usize)> {
    let (mut path, mut line) = ("", 1);
    let mut start = 0;
    let mut found = Vec::new();
    for text in all.split_inclusive('\n') {
        found.push((start, path, line));
        start += text.len();
        match text
            .strip_prefix("#line 1 \"")
            .and_then(|r| r.strip_suffix("\"\n"))
        {
            Some(named) => (path, line) = (named, 1),
            None => line += 1,
        }
    }
    found.push((start, path, line));
    found
}

/// The text with its comments blank, and the lines that go on joined. With each
/// line, the number of the first line that it was made of.
fn logical(text: &str) -> Vec<(u32, String)> {
    let mut lines = Vec::new();
    let (mut now, mut began, mut number) = (String::new(), 1_u32, 1_u32);
    let mut quote = None;
    let mut comment = None;
    let mut letters = text.chars().filter(|c| *c != '\r').peekable();
    while let Some(c) = letters.next() {
        if c == '\\' && letters.peek() == Some(&'\n') {
            letters.next();
            number += 1;
            continue;
        }
        if c == '\n' {
            number += 1;
            // A comment of many lines does not end the line that it is on.
            if comment == Some('*') {
                continue;
            }
            (quote, comment) = (None, None);
            lines.push((began, std::mem::take(&mut now)));
            began = number;
            continue;
        }
        match (comment, quote) {
            (Some('*'), _) if c == '*' && letters.peek() == Some(&'/') => {
                letters.next();
                comment = None;
                now.push(' ');
            }
            (Some(_), _) => {}
            (None, Some(end)) => {
                now.push(c);
                if c == '\\' {
                    now.extend(letters.next_if(|c| *c != '\n'));
                } else if c == end {
                    quote = None;
                }
            }
            (None, None) => match (c, letters.peek()) {
                ('/', Some('/' | '*')) => comment = letters.next(),
                _ => {
                    if c == '"' || c == '\'' {
                        quote = Some(c);
                    } else if c == '<' && now.trim_end().ends_with("include") {
                        // `<a//b>` holds no comment.
                        quote = Some('>');
                    }
                    now.push(c);
                }
            },
        }
    }
    lines.push((began, now));
    lines
}

/// The first line with a directive that names a file by its path from the top of
/// this computer or another: `#include`, `__has_include` and `GCC dependency`.
/// A name that a macro makes is not seen here.
pub(crate) fn absolute_include(text: &str) -> Option<u32> {
    logical(text).into_iter().find_map(|(number, line)| {
        let line = line.trim_start();
        let directive = line.starts_with('#') || line.starts_with("%:");
        if !directive || !(line.contains("include") || line.contains("dependency")) {
            return None;
        }
        let absolute = line.match_indices(['"', '<']).any(|(at, _)| {
            let mut path = line[at + 1..].chars();
            let first = path.next();
            matches!(first, Some('/' | '\\'))
                || (first.is_some_and(|c| c.is_ascii_alphabetic()) && path.next() == Some(':'))
        });
        absolute.then_some(number)
    })
}

/// The text with comments, the insides of strings, and preprocessor lines made
/// blank. Each byte stays where it was. Also where each directive's `#` is.
fn bare(text: &str) -> (Vec<u8>, Vec<usize>) {
    let mut directives = Vec::new();
    let mut out = text.as_bytes().to_vec();
    let blank = |out: &mut [u8], from: usize, to: usize| {
        for byte in &mut out[from..to] {
            if *byte != b'\n' {
                *byte = b' ';
            }
        }
    };
    let bytes = text.as_bytes();
    let (mut at, mut line_start) = (0, true);
    while at < bytes.len() {
        let next = bytes.get(at + 1).copied();
        let end = match bytes[at] {
            b'/' if next == Some(b'/') => {
                let end = text[at..].find('\n').map_or(bytes.len(), |n| at + n);
                blank(&mut out, at, end);
                end
            }
            b'/' if next == Some(b'*') => {
                let end = text[at + 2..]
                    .find("*/")
                    .map_or(bytes.len(), |n| at + n + 4);
                blank(&mut out, at, end);
                end
            }
            quote @ (b'"' | b'\'') => {
                let mut end = at + 1;
                while end < bytes.len() && bytes[end] != quote && bytes[end] != b'\n' {
                    end += if bytes[end] == b'\\' { 2 } else { 1 };
                }
                let end = end.min(bytes.len());
                blank(&mut out, at + 1, end);
                (end + 1).min(bytes.len())
            }
            b'#' if line_start => {
                directives.push(at);
                let mut end = at;
                loop {
                    end = text[end..].find('\n').map_or(bytes.len(), |n| end + n);
                    if end == bytes.len() || !text[..end].trim_end().ends_with('\\') {
                        break;
                    }
                    end += 1;
                }
                blank(&mut out, at, end);
                end
            }
            _ => at + 1,
        };
        let last = bytes[end - 1];
        line_start = last == b'\n' || (line_start && last.is_ascii_whitespace());
        at = end;
    }
    (out, directives)
}

/// Each function that is defined outside every block: where its head starts,
/// and its declaration without default values.
fn functions(text: &str) -> (Vec<(usize, String)>, Vec<usize>) {
    let (bare, directives) = bare(text);
    let mut found = Vec::new();
    let (mut depth, mut start) = (0_u32, 0);
    for (at, byte) in bare.iter().enumerate() {
        match byte {
            b'{' => {
                if depth == 0 {
                    let head = &bare[start..at];
                    let skipped = head.iter().take_while(|b| b.is_ascii_whitespace()).count();
                    if let Some(declaration) = declaration(&String::from_utf8_lossy(head)) {
                        found.push((start + skipped, declaration));
                    }
                }
                depth += 1;
            }
            b'}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    start = at + 1;
                }
            }
            b';' if depth == 0 => start = at + 1,
            _ => {}
        }
    }
    (found, directives)
}

/// The head of a block as a declaration, when it is that of a plain function.
fn declaration(head: &str) -> Option<String> {
    let head = head.split_whitespace().collect::<Vec<_>>().join(" ");
    let open = head.find('(')?;
    let before = &head[..open];
    let words: Vec<_> = before
        .split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty())
        .collect();
    let other = [
        "class",
        "enum",
        "extern",
        "namespace",
        "struct",
        "template",
        "typedef",
        "union",
        "operator",
    ];
    // A type and a name. `ISR(TIMER1_COMPA_vect)` has no type.
    if !head.ends_with(')')
        || words.len() < 2
        || before.contains('=')
        || head.contains("::")
        || words.first().is_some_and(|w| other.contains(w))
        || words.contains(&"operator")
    {
        return None;
    }
    // A default may be given once, and the definition has it.
    let (mut out, mut depth, mut skipping) = (String::new(), 0_i32, false);
    for c in head.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        if skipping && (depth == 0 || (depth == 1 && c == ',')) {
            skipping = false;
        }
        if c == '=' && depth >= 1 {
            skipping = true;
        }
        if !skipping {
            out.push(c);
        }
    }
    // With a default, the definition keeps it and a second one is refused, so
    // such a function is left for the user to declare.
    (out == head).then_some(out)
}

/// The names that these files include, as they are written.
pub(crate) fn included(text: &str) -> impl Iterator<Item = &str> {
    text.lines().filter_map(|line| {
        let rest = line.trim_start().strip_prefix('#')?;
        let name = rest.trim_start().strip_prefix("include")?.trim_start();
        let name = name.strip_prefix(['<', '"'])?;
        Some(&name[..name.find(['>', '"'])?])
    })
}

/// Which of the Uno's libraries these files include, in a fixed order.
pub(crate) fn libraries<'a>(texts: impl Iterator<Item = &'a str>) -> Vec<&'static str> {
    let mut asked: Vec<_> = texts
        .flat_map(included)
        .filter_map(|name| name.strip_suffix(".h"))
        .filter_map(|name| LIBRARIES.iter().find(|library| **library == name))
        .copied()
        .collect();
    asked.sort_unstable();
    asked.dedup();
    asked
}

#[cfg(test)]
mod tests {
    use super::*;

    fn declared(text: &str) -> Vec<String> {
        functions(text).0.into_iter().map(|f| f.1).collect()
    }

    #[test]
    fn functions_are_declared_and_other_blocks_are_not() {
        let text = "#include <Servo.h>\n#define TWICE(a) { a; a; }\n\
            struct Key { int pin; };\nint pins[] = {1, 2};\n\
            // void commented() {\n/* int also() { */\n\
            void setup() { if (x) { y(); } }\n\
            static unsigned long *since(Key &k,\n  int n) { return 0; }\n\
            ISR(TIMER1_COMPA_vect) {}\nvoid Thing::go() {}\n\
            void loop() { Serial.print(\"}{\"); char c = '{'; }\nvoid last() {}\n";
        assert_eq!(
            declared(text),
            [
                "void setup()",
                "static unsigned long *since(Key &k, int n)",
                "void loop()",
                "void last()"
            ]
        );
        assert!(declared("void say(int n = 2) {}").is_empty());
    }

    #[test]
    fn a_tab_is_joined_and_keeps_its_lines() {
        let tabs = [
            (
                "firmware/a.ino".into(),
                "int n;\nvoid setup() { go(); }\n".into(),
            ),
            ("firmware/b.ino".into(), "\nvoid go() {}".into()),
        ];
        let joined = join(&tabs);
        assert_eq!(
            joined,
            "#include <Arduino.h>\n#line 1 \"firmware/a.ino\"\nint n;\n\
             #line 2 \"firmware/a.ino\"\nvoid setup();\n\
             #line 2 \"firmware/b.ino\"\nvoid go();\n\
             #line 2 \"firmware/a.ino\"\nvoid setup() { go(); }\n\
             #line 1 \"firmware/b.ino\"\n\nvoid go() {}\n"
        );
    }

    #[test]
    fn declarations_stay_outside_a_conditional() {
        let text = "#if 0\nvoid off() {}\n#endif\nvoid setup() { go(); }\nvoid go() {}\n";
        let joined = join(&[("firmware/a.ino".into(), text.into())]);
        let declared = joined.find("void go();").unwrap();
        assert!(declared < joined.find("void off() {}").unwrap(), "{joined}");
        // A function that is left out of the build is not declared either.
        assert!(
            joined.contains("#if 0\n#line 2 \"firmware/a.ino\"\nvoid off();\n#endif\n"),
            "{joined}"
        );
    }

    #[test]
    fn a_declaration_keeps_the_branch_that_it_stands_in() {
        let text = "void setup() {}\n#if A /* one */\n#elif B && \\\n  C // two\nvoid b() {}\n#else\n#endif\n";
        let joined = join(&[("firmware/a.ino".into(), text.into())]);
        assert!(
            joined
                .contains("#if A\n#elif B &&   C\n#line 5 \"firmware/a.ino\"\nvoid b();\n#endif\n"),
            "{joined}"
        );
    }

    #[test]
    fn a_path_from_the_top_is_found_however_it_is_written() {
        for text in [
            "#include \"/x\"",
            "  # include </dev/zero>",
            "#include/**/\"//server/x.h\"",
            "#inc\\\nlude \"C:/x.h\"",
            "#include /* a\n b */ \"/x\"",
            "#if __has_include(\"//server/x.h\")\n#endif",
            "#pragma GCC dependency \"/x\"",
            "%:include \"\\\\s\\x\"",
        ] {
            assert!(absolute_include(text).is_some(), "{text}");
        }
        for text in [
            "#include \"a.h\" // as \"/x\"",
            "#include <avr/io.h>",
            "// #include \"/x\"",
            "const char *s = \"#include </x>\";",
            "#if A < 3\n#endif",
        ] {
            assert_eq!(absolute_include(text), None, "{text}");
        }
        assert_eq!(absolute_include("\n\n#include \"/x\""), Some(3));
    }

    #[test]
    fn only_the_libraries_that_are_included_are_built() {
        let text = "#include <Servo.h>\n  #  include \"Wire.h\"\n// #include <SPI.h>\n#include <ServoEasing.h>";
        assert_eq!(libraries([text].into_iter()), ["Servo", "Wire"]);
    }
}
