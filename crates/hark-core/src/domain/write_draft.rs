//! A file read while the agent is still writing it.
//!
//! A tool call that writes a whole file carries the file as its input,
//! and a backend that streams partial messages sends that input in
//! pieces of json: `{"file_path": "/x/pa`, then `ge.html", "content": "<h1`,
//! and so on for as long as the file is long. The page used to show up
//! only when the last piece was in and the tool had run.
//!
//! `WriteDraft` takes the pieces of ONE call and knows, as they come,
//! which file it is (once the path is whole) and the text so far, with
//! the json escapes undone up to the last whole one: a piece may end in
//! the middle of `\u00e9`, or between the two halves of an emoji, and
//! what is not whole yet is simply not there yet.
//!
//! It is agent output: any text at all may come in. It never panics,
//! keeps a bounded amount, and what it yields is only ever compared (the
//! path) and shown (the text); `page_draft` is the guard that decides
//! what of it may reach the window. Pure: nothing here opens or writes
//! a file.

use super::pages_home::{page_at, Home};

/// The most text one draft holds. A page longer than this stops growing
/// in the preview; the real file is not this code's business.
pub const MAX_TEXT: usize = 256 * 1024;
const MAX_PATH: usize = 4096;
const MAX_KEY: usize = 64;
const BAD: char = '\u{FFFD}';

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Slot {
    Key,
    Path,
    Text,
    Skip,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum At {
    /// Before the `{` of the input.
    Open,
    /// Between members: a key comes, or the end.
    Member,
    /// After a key, before its `:`.
    Colon,
    /// Before a value.
    Value,
    /// Inside a string: a key, or a value of the top object.
    Str(Slot),
    /// Inside a value that is not a string of the top object.
    Other { depth: u32, in_str: bool, esc: bool },
    Closed,
    /// Not an input this code follows: nothing more is read.
    Broken,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Esc {
    None,
    Slash,
    Hex { digits: u8, value: u16 },
}

/// The pieces of one tool call's input, read as they come.
#[derive(Debug, Clone)]
pub struct WriteDraft {
    at: At,
    esc: Esc,
    /// The first half of a pair (`\uD83D`), waiting for the second.
    high: Option<u16>,
    key: String,
    path_buf: String,
    path: Option<String>,
    text: String,
    capped: bool,
}

impl Default for WriteDraft {
    fn default() -> Self {
        Self::new()
    }
}

impl WriteDraft {
    pub fn new() -> Self {
        Self { at: At::Open, esc: Esc::None, high: None, key: String::new(), path_buf: String::new(), path: None, text: String::new(), capped: false }
    }

    /// The file being written, once its path is whole.
    pub fn path(&self) -> Option<&str> {
        self.path.as_deref()
    }

    /// The file's text so far.
    pub fn text(&self) -> &str {
        &self.text
    }

    /// The text reached `MAX_TEXT` and stopped growing.
    pub fn capped(&self) -> bool {
        self.capped
    }

    /// One more piece of the input.
    pub fn push(&mut self, chunk: &str) {
        for c in chunk.chars() {
            if matches!(self.at, At::Closed | At::Broken) {
                return;
            }
            self.step(c);
        }
    }

    fn step(&mut self, c: char) {
        match self.at {
            At::Open => match c {
                '{' => self.at = At::Member,
                c if c.is_whitespace() => {}
                _ => self.at = At::Broken,
            },
            At::Member => match c {
                '"' => {
                    self.key.clear();
                    self.at = At::Str(Slot::Key);
                }
                '}' => self.at = At::Closed,
                ',' => {}
                c if c.is_whitespace() => {}
                _ => self.at = At::Broken,
            },
            At::Colon => match c {
                ':' => self.at = At::Value,
                c if c.is_whitespace() => {}
                _ => self.at = At::Broken,
            },
            At::Value => match c {
                c if c.is_whitespace() => {}
                '"' => {
                    let slot = match self.key.as_str() {
                        "file_path" => Slot::Path,
                        "content" => Slot::Text,
                        _ => Slot::Skip,
                    };
                    // A key that comes twice starts over: the last one is the input's.
                    match slot {
                        Slot::Path => {
                            self.path_buf.clear();
                            self.path = None;
                        }
                        Slot::Text => {
                            self.text.clear();
                            self.capped = false;
                        }
                        _ => {}
                    }
                    self.at = At::Str(slot);
                }
                _ => {
                    self.at = At::Other { depth: 0, in_str: false, esc: false };
                    self.step(c);
                }
            },
            At::Str(slot) => self.in_string(slot, c),
            At::Other { depth, in_str, esc } => {
                self.at = if in_str {
                    if esc {
                        At::Other { depth, in_str, esc: false }
                    } else {
                        match c {
                            '\\' => At::Other { depth, in_str, esc: true },
                            '"' => At::Other { depth, in_str: false, esc: false },
                            _ => self.at,
                        }
                    }
                } else {
                    match c {
                        '"' => At::Other { depth, in_str: true, esc: false },
                        '{' | '[' => At::Other { depth: depth.saturating_add(1), in_str, esc },
                        '}' if depth == 0 => At::Closed,
                        ']' if depth == 0 => At::Broken,
                        '}' | ']' => At::Other { depth: depth - 1, in_str, esc },
                        ',' if depth == 0 => At::Member,
                        _ => self.at,
                    }
                };
            }
            At::Closed | At::Broken => {}
        }
    }

    fn in_string(&mut self, slot: Slot, c: char) {
        match self.esc {
            Esc::None => match c {
                '"' => {
                    self.unpaired(slot);
                    self.at = match slot {
                        Slot::Key => At::Colon,
                        Slot::Path => {
                            if !self.path_buf.is_empty() && self.path_buf.len() <= MAX_PATH {
                                self.path = Some(self.path_buf.clone());
                            }
                            At::Member
                        }
                        Slot::Text | Slot::Skip => At::Member,
                    };
                }
                '\\' => self.esc = Esc::Slash,
                c => {
                    self.unpaired(slot);
                    self.emit(slot, c);
                }
            },
            Esc::Slash => {
                self.esc = Esc::None;
                if c == 'u' {
                    self.esc = Esc::Hex { digits: 0, value: 0 };
                    return;
                }
                self.unpaired(slot);
                let plain = match c {
                    '"' | '\\' | '/' => c,
                    'b' => '\u{8}',
                    'f' => '\u{c}',
                    'n' => '\n',
                    'r' => '\r',
                    't' => '\t',
                    _ => BAD,
                };
                self.emit(slot, plain);
            }
            Esc::Hex { digits, value } => match c.to_digit(16) {
                Some(d) => {
                    let value = (value << 4) | d as u16;
                    if digits == 3 {
                        self.esc = Esc::None;
                        self.unit(slot, value);
                    } else {
                        self.esc = Esc::Hex { digits: digits + 1, value };
                    }
                }
                None => {
                    // Not an escape after all: say so, and read the letter for what it is.
                    self.esc = Esc::None;
                    self.unpaired(slot);
                    self.emit(slot, BAD);
                    self.in_string(slot, c);
                }
            },
        }
    }

    /// One `\uXXXX` read whole: a letter, or one half of a pair.
    fn unit(&mut self, slot: Slot, value: u16) {
        match value {
            0xD800..=0xDBFF => {
                self.unpaired(slot);
                self.high = Some(value);
            }
            0xDC00..=0xDFFF => match self.high.take() {
                Some(high) => {
                    let code = 0x10000 + (((high as u32) - 0xD800) << 10) + ((value as u32) - 0xDC00);
                    self.emit(slot, char::from_u32(code).unwrap_or(BAD));
                }
                None => self.emit(slot, BAD),
            },
            _ => {
                self.unpaired(slot);
                self.emit(slot, char::from_u32(value as u32).unwrap_or(BAD));
            }
        }
    }

    /// A first half whose second never came is not a letter.
    fn unpaired(&mut self, slot: Slot) {
        if self.high.take().is_some() {
            self.emit(slot, BAD);
        }
    }

    fn emit(&mut self, slot: Slot, c: char) {
        match slot {
            Slot::Key => {
                if self.key.len() < MAX_KEY {
                    self.key.push(c);
                } else {
                    // No key of ours is this long: whatever it names is skipped.
                    self.key.push('\u{0}');
                    self.key.truncate(MAX_KEY + 1);
                }
            }
            Slot::Path => {
                if self.path_buf.len() <= MAX_PATH {
                    self.path_buf.push(c);
                }
            }
            Slot::Text => {
                if self.text.len() + c.len_utf8() > MAX_TEXT {
                    self.capped = true;
                } else if !self.capped {
                    self.text.push(c);
                }
            }
            Slot::Skip => {}
        }
    }
}

/// A page being written, as the window may see it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageDraft {
    pub space: String,
    /// The page's file inside its space.
    pub path: String,
    pub text: String,
}

/// The kinds of page a half-written text can be shown as: a document in
/// markdown or a page in html. A sheet, a board or a dashboard is json,
/// and half a json is nothing.
fn previews(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    [".md", ".html", ".htm"].iter().any(|ext| lower.ends_with(ext))
}

/// The guard between a file an agent is writing and the window: only a
/// page (a file where pages live, `pages_home::page_at`), only of a kind
/// that reads half-written, and no more text than a draft holds. The
/// path is compared and never opened; anything else the agent writes
/// (source, a file elsewhere, a path that climbs) is None and stays
/// where it was.
pub fn page_draft(file: &str, text: &str, root: &str, homes: &[Home]) -> Option<PageDraft> {
    let (space, path) = page_at(file, root, homes)?;
    if !previews(&path) {
        return None;
    }
    let mut end = text.len().min(MAX_TEXT);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    Some(PageDraft { space, path, text: text[..end].to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fed(chunks: &[&str]) -> WriteDraft {
        let mut d = WriteDraft::new();
        for c in chunks {
            d.push(c);
        }
        d
    }

    #[test]
    fn the_file_is_known_only_when_its_path_is_whole() {
        let mut d = WriteDraft::new();
        d.push(r#"{"file_path": "/Users/ana/.hark/artifacts/tulipa/co"#);
        assert_eq!(d.path(), None, "half a path names another file");
        d.push(r#"branca.html", "con"#);
        assert_eq!(d.path(), Some("/Users/ana/.hark/artifacts/tulipa/cobranca.html"));
        assert_eq!(d.text(), "");
        d.push(r#"tent": "<h1>Cob"#);
        assert_eq!(d.text(), "<h1>Cob");
        d.push(r#"rança</h1>"}"#);
        assert_eq!(d.text(), "<h1>Cobrança</h1>");
    }

    #[test]
    fn the_text_comes_with_its_escapes_undone() {
        let d = fed(&[r##"{"file_path":"/p/a.md","content":"# Título\n\nEla disse \"oi\" e saiu.\n\tc:\\temp\\x \/ fim\r\n"}"##]);
        assert_eq!(d.text(), "# Título\n\nEla disse \"oi\" e saiu.\n\tc:\\temp\\x / fim\r\n");
    }

    /// The whole input cut in two at every place, and letter by letter:
    /// the text is always the same in the end, and on the way it is
    /// always a beginning of it, never half an escape.
    #[test]
    fn a_piece_may_end_anywhere_and_the_text_is_never_half_an_escape() {
        let input = r#"{"file_path":"/p/caf\u00e9.md","content":"caf\u00e9 \"a\\b\" \ud83d\ude00 fim\n\u00e7\u00e3o \ud83c\udf37!"}"#;
        let want = "café \"a\\b\" 😀 fim\nção 🌷!";
        let whole = fed(&[input]);
        assert_eq!(whole.text(), want);
        assert_eq!(whole.path(), Some("/p/café.md"));
        for cut in 0..=input.len() {
            if !input.is_char_boundary(cut) {
                continue;
            }
            let mut d = WriteDraft::new();
            d.push(&input[..cut]);
            assert!(want.starts_with(d.text()), "cut at {cut}: {:?} is not a beginning of the text", d.text());
            assert!(!d.text().contains(BAD), "cut at {cut}: a half escape was let out");
            d.push(&input[cut..]);
            assert_eq!(d.text(), want, "cut at {cut}");
            assert_eq!(d.path(), Some("/p/café.md"), "cut at {cut}");
        }
        let mut d = WriteDraft::new();
        let mut seen = 0;
        for c in input.chars() {
            d.push(c.encode_utf8(&mut [0; 4]));
            assert!(want.starts_with(d.text()));
            assert!(d.text().len() >= seen, "the text only grows");
            seen = d.text().len();
        }
        assert_eq!(d.text(), want);
    }

    #[test]
    fn the_keys_come_in_either_order_and_the_others_are_skipped() {
        let mut d = WriteDraft::new();
        d.push(r#"{ "content" : "<p>um</p>", "#);
        assert_eq!(d.text(), "<p>um</p>");
        assert_eq!(d.path(), None, "the text is there before the file is known");
        d.push(r#""meta": {"content": "no", "list": [1, "}", {"file_path": "/nope"}], "q": "a\"]"}, "n": 3, "ok": true, "file_path": "/p/um.html"}"#);
        assert_eq!(d.path(), Some("/p/um.html"));
        assert_eq!(d.text(), "<p>um</p>", "a key inside another value is not the input's");
        d.push(r#" trailing "content": "x""#);
        assert_eq!(d.text(), "<p>um</p>", "after the input closed nothing more is read");
    }

    #[test]
    fn a_stream_cut_short_keeps_what_came() {
        let d = fed(&[r#"{"file_path":"/p/a.html","content":"<main>meio \u00e"#]);
        assert_eq!(d.path(), Some("/p/a.html"));
        assert_eq!(d.text(), "<main>meio ");
        let d = fed(&[r#"{"file_path":"/p/a.ht"#]);
        assert_eq!(d.path(), None);
        assert_eq!(d.text(), "");
    }

    #[test]
    fn what_is_not_an_escape_becomes_a_mark_and_never_a_panic() {
        // A second half alone, a first half alone, a bad letter after the slash, a short \u.
        let d = fed(&[r#"{"content":"a\ude00b\ud83dc\qd\u12zz\ud83d\ud83d\ude00"}"#]);
        assert_eq!(d.text(), "a\u{FFFD}b\u{FFFD}c\u{FFFD}d\u{FFFD}zz\u{FFFD}😀");
        // A first half at the very end of the text.
        let d = fed(&[r#"{"content":"x\ud83d"}"#]);
        assert_eq!(d.text(), "x\u{FFFD}");
        // Not an input at all.
        for junk in ["", "null", "[1,2]", "\"content\"", "{]", "{\"a\" 1}", "{\"content\":[\"x\"]]", "\\", "{\"\\", "}{", "{{{{", "\u{0}\u{1}{\"content\":\"", "{\"content\":\"\\u"] {
            let d = fed(&[junk]);
            assert!(d.text().len() <= junk.len());
            assert_eq!(d.path(), None);
        }
        // Every beginning of a few odd inputs, one letter at a time.
        for odd in [r#"{"content":"\\\\\"\\u\\\ud83d\\ud"}"#, r#"{"file_path":"\u0000\n","content":{"content":"\""}}"#, "{\"conteúdo\":\"é\",\"content\":\"\u{1F600}\\\u{1F600}\"}"] {
            let mut d = WriteDraft::new();
            for c in odd.chars() {
                d.push(c.encode_utf8(&mut [0; 4]));
                let _ = (d.path(), d.text());
            }
        }
    }

    #[test]
    fn a_draft_holds_a_bounded_text_and_a_bounded_path() {
        let mut d = WriteDraft::new();
        d.push(r#"{"content":""#);
        let piece = "ç".repeat(4096);
        for _ in 0..40 {
            d.push(&piece);
        }
        assert!(d.text().len() <= MAX_TEXT);
        assert!(d.text().len() > MAX_TEXT - 4);
        assert!(d.capped());
        d.push(r#"", "file_path": ""#);
        d.push(&"a".repeat(MAX_PATH + 10));
        d.push(r#""}"#);
        assert_eq!(d.path(), None, "a path this long is nobody's page");
        // A key longer than any of ours is not mistaken for one.
        let long_key = format!("{{\"{}\":\"x\",\"content\":\"y\"}}", "content".repeat(20));
        assert_eq!(fed(&[&long_key]).text(), "y");
    }

    #[test]
    fn a_key_that_comes_twice_starts_over() {
        let d = fed(&[r#"{"content":"velho","file_path":"/p/a.md","content":"novo","file_path":"/p/b.md"}"#]);
        assert_eq!(d.text(), "novo");
        assert_eq!(d.path(), Some("/p/b.md"));
    }

    // ---------- the guard ----------

    const ROOT: &str = "/Users/ana/.hark/artifacts";

    fn homes() -> Vec<Home> {
        vec![Home { space: "tulipa".into(), dir: "/Users/ana/code/tulipa/docs/hark".into() }]
    }

    #[test]
    fn only_a_page_being_written_reaches_the_window() {
        let d = page_draft("/Users/ana/code/tulipa/docs/hark/design/cobranca.html", "<h1>oi", ROOT, &homes()).unwrap();
        assert_eq!(d, PageDraft { space: "tulipa".into(), path: "design/cobranca.html".into(), text: "<h1>oi".into() });
        let d = page_draft("/Users/ana/.hark/artifacts/infra/Runbook.MD", "# oi", ROOT, &homes()).unwrap();
        assert_eq!((d.space.as_str(), d.path.as_str()), ("infra", "Runbook.MD"));
        // The agent's other writes are not the window's business.
        assert_eq!(page_draft("/Users/ana/code/tulipa/src/main.rs", "fn main() {}", ROOT, &homes()), None);
        assert_eq!(page_draft("/Users/ana/code/tulipa/docs/hark/../../.env", "KEY=1", ROOT, &homes()), None);
        assert_eq!(page_draft("/Users/ana/.hark/artifacts/../config.toml", "x", ROOT, &homes()), None);
        assert_eq!(page_draft("/etc/hosts.html", "x", ROOT, &homes()), None);
        assert_eq!(page_draft("docs/hark/a.html", "x", ROOT, &homes()), None);
        assert_eq!(page_draft("", "x", ROOT, &homes()), None);
    }

    #[test]
    fn a_page_that_is_json_is_not_shown_half_written() {
        for name in ["custos.sheet.json", "quadro.board.json", "uso.dash.json", "dados.csv", "foto.png", "html", "a.html.bak"] {
            assert_eq!(page_draft(&format!("{ROOT}/infra/{name}"), "{", ROOT, &homes()), None, "{name}");
        }
    }

    #[test]
    fn the_text_that_passes_is_bounded_and_cut_between_letters() {
        let long = "ç".repeat(MAX_TEXT);
        let d = page_draft(&format!("{ROOT}/infra/a.md"), &long, ROOT, &homes()).unwrap();
        assert!(d.text.len() <= MAX_TEXT);
        assert!(d.text.len() >= MAX_TEXT - 1);
        assert!(d.text.chars().all(|c| c == 'ç'));
    }
}
