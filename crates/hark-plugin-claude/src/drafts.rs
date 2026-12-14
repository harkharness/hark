//! The file a `Write` call carries, read off the stream while the model
//! is still writing it.
//!
//! With partial messages on, the CLI repeats the API's streaming events:
//! a `content_block_start` opens a tool call and names its tool, then
//! `content_block_delta` lines bring its input as pieces of json
//! (`input_json_delta`), and a `content_block_stop` closes it. The whole
//! `assistant` line, the one the rest of Hark reacts to, only comes after
//! the last piece. For a page that is the better part of a minute with
//! nothing on screen.
//!
//! `DraftWatch` follows the open `Write` calls of a process and says, at
//! a calm pace, what each file holds so far (`AgentEvent::FileDraft`).
//! It reads the path and the text and does nothing else with them: the
//! shell decides what may reach the window
//! (`hark_core::domain::write_draft::page_draft`).
//!
//! Only tools that carry the WHOLE file count. `Edit` and `MultiEdit`
//! send a piece to find and a piece to put in its place: half of that is
//! not half of the file.

use hark_agent::AgentEvent;
use hark_core::domain::write_draft::WriteDraft;
use serde_json::Value;
use std::collections::HashMap;

/// Tools whose input is `{file_path, content}`: the file, whole.
const WHOLE_FILE_TOOLS: [&str; 1] = ["Write"];

/// A draft is said again when this much time passed and it grew…
const EVERY_MS: u64 = 150;
/// …more slowly once it is large, since each saying carries all of it…
const EVERY_MS_LARGE: u64 = 400;
const LARGE: usize = 64 * 1024;
/// …or at once when it grew by this much.
const EVERY_BYTES: usize = 2048;
/// Calls followed at once. A turn writes one file at a time; a few
/// subagents may each write theirs.
const MAX_OPEN: usize = 8;

#[derive(Debug)]
struct Open {
    draft: WriteDraft,
    /// What the last saying carried, and when.
    said_len: usize,
    said_at: Option<u64>,
}

/// One per process, fed every stdout line.
#[derive(Debug, Default)]
pub struct DraftWatch {
    /// By the agent that speaks (a subagent's lines carry its parent
    /// tool call) and the block's place in its message.
    open: HashMap<(Option<String>, u64), Open>,
}

impl DraftWatch {
    /// What a line says about a file being written, if anything is due.
    /// `at_ms` is any clock that only goes forward.
    pub fn observe(&mut self, line: &Value, at_ms: u64) -> Option<AgentEvent> {
        if line.get("type").and_then(Value::as_str) != Some("stream_event") {
            return None;
        }
        let parent = line.get("parent_tool_use_id").and_then(Value::as_str).map(str::to_string);
        let event = line.get("event")?;
        let kind = event.get("type")?.as_str()?;
        if kind == "message_start" {
            // A new message of this agent: blocks of the last one that
            // never closed are gone with it.
            self.open.retain(|(p, _), _| *p != parent);
            return None;
        }
        let key = (parent, event.get("index")?.as_u64()?);
        match kind {
            "content_block_start" => {
                self.open.remove(&key);
                let block = event.get("content_block")?;
                let tool = block.get("name").and_then(Value::as_str)?;
                if block.get("type").and_then(Value::as_str) == Some("tool_use") && WHOLE_FILE_TOOLS.contains(&tool) && self.open.len() < MAX_OPEN {
                    self.open.insert(key, Open { draft: WriteDraft::new(), said_len: 0, said_at: None });
                }
                None
            }
            "content_block_delta" => {
                let delta = event.get("delta")?;
                if delta.get("type").and_then(Value::as_str) != Some("input_json_delta") {
                    return None;
                }
                let open = self.open.get_mut(&key)?;
                open.draft.push(delta.get("partial_json")?.as_str()?);
                let path = open.draft.path()?;
                let len = open.draft.text().len();
                let grew = len.saturating_sub(open.said_len);
                let every = if len >= LARGE { EVERY_MS_LARGE } else { EVERY_MS };
                let due = match open.said_at {
                    None => true,
                    Some(at) => grew >= EVERY_BYTES || (grew > 0 && at_ms.saturating_sub(at) >= every),
                };
                if !due {
                    return None;
                }
                let said = AgentEvent::FileDraft { path: path.to_string(), text: open.draft.text().to_string(), done: false };
                open.said_len = len;
                open.said_at = Some(at_ms);
                Some(said)
            }
            "content_block_stop" => {
                let open = self.open.remove(&key)?;
                let path = open.draft.path()?;
                Some(AgentEvent::FileDraft { path: path.to_string(), text: open.draft.text().to_string(), done: true })
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // The shapes are the API's streaming events as the CLI repeats them
    // under `stream_event` (the delta line is the one already recorded in
    // stream.rs; start and stop are its siblings from the same stream).
    fn start(index: u64, tool: &str) -> Value {
        json!({"type": "stream_event", "parent_tool_use_id": null, "session_id": "ae17",
            "event": {"type": "content_block_start", "index": index,
                "content_block": {"type": "tool_use", "id": "toolu_01", "name": tool, "input": {}}}})
    }
    fn delta(index: u64, piece: &str) -> Value {
        json!({"type": "stream_event", "parent_tool_use_id": null, "session_id": "ae17",
            "event": {"type": "content_block_delta", "index": index,
                "delta": {"type": "input_json_delta", "partial_json": piece}}})
    }
    fn stop(index: u64) -> Value {
        json!({"type": "stream_event", "parent_tool_use_id": null, "session_id": "ae17",
            "event": {"type": "content_block_stop", "index": index}})
    }
    fn draft(path: &str, text: &str, done: bool) -> Option<AgentEvent> {
        Some(AgentEvent::FileDraft { path: path.into(), text: text.into(), done })
    }

    #[test]
    fn a_file_being_written_is_said_as_soon_as_it_has_a_name_and_then_at_a_calm_pace() {
        let mut w = DraftWatch::default();
        assert_eq!(w.observe(&start(1, "Write"), 0), None);
        assert_eq!(w.observe(&delta(1, ""), 1), None);
        assert_eq!(w.observe(&delta(1, "{\"file_path\": \"/pages/tulipa/co"), 2), None, "half a path is no file yet");
        assert_eq!(w.observe(&delta(1, "branca.html\", \"content\": \"<h1>"), 3), draft("/pages/tulipa/cobranca.html", "<h1>", false));
        // The model writes a few letters every few milliseconds: not each of them is an event.
        assert_eq!(w.observe(&delta(1, "Cob"), 40), None);
        assert_eq!(w.observe(&delta(1, "rança"), 90), None);
        assert_eq!(w.observe(&delta(1, "</h1>"), 160), draft("/pages/tulipa/cobranca.html", "<h1>Cobrança</h1>", false));
        // Nothing new, nothing said, however long it takes.
        assert_eq!(w.observe(&delta(1, ""), 900), None);
        // A large piece does not wait for the clock.
        let big = "p".repeat(EVERY_BYTES);
        assert_eq!(w.observe(&delta(1, &big), 901), draft("/pages/tulipa/cobranca.html", &format!("<h1>Cobrança</h1>{big}"), false));
        assert_eq!(w.observe(&delta(1, "<p>fim</p>\"}"), 902), None);
        // The call closes: the text is whole, and said so.
        assert_eq!(w.observe(&stop(1), 903), draft("/pages/tulipa/cobranca.html", &format!("<h1>Cobrança</h1>{big}<p>fim</p>"), true));
        // And the watch has let go of it.
        assert_eq!(w.observe(&delta(1, "\"x\""), 904), None);
        assert_eq!(w.observe(&stop(1), 905), None);
    }

    #[test]
    fn a_large_file_is_said_less_often() {
        let mut w = DraftWatch::default();
        w.observe(&start(0, "Write"), 0);
        let big = "a".repeat(LARGE);
        assert!(w.observe(&delta(0, &format!("{{\"file_path\":\"/p/a.md\",\"content\":\"{big}")), 1).is_some());
        assert_eq!(w.observe(&delta(0, "b"), 1 + EVERY_MS), None);
        assert!(w.observe(&delta(0, "c"), 1 + EVERY_MS_LARGE).is_some());
    }

    #[test]
    fn a_tool_that_does_not_carry_the_whole_file_is_not_followed() {
        let mut w = DraftWatch::default();
        for tool in ["Edit", "MultiEdit", "Bash", "Read", "NotebookEdit"] {
            w.observe(&start(1, tool), 0);
            assert_eq!(w.observe(&delta(1, "{\"file_path\": \"/p/a.html\", \"content\": \"x\", \"old_string\": \"a\"}"), 1), None, "{tool}");
            assert_eq!(w.observe(&stop(1), 2), None, "{tool}");
        }
        // Prose and reasoning are blocks too, and not ours.
        let text = json!({"type": "stream_event", "event": {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}});
        assert_eq!(w.observe(&text, 3), None);
        let said = json!({"type": "stream_event", "event": {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "{\"file_path\":\"/p/a.html\"}"}}});
        assert_eq!(w.observe(&said, 4), None);
        // Lines that are not stream events, or are not shaped like one.
        for odd in [json!({"type": "assistant"}), json!({"type": "stream_event"}), json!({"type": "stream_event", "event": {"type": "content_block_delta"}}), json!(null), json!([1])] {
            assert_eq!(w.observe(&odd, 5), None);
        }
    }

    #[test]
    fn two_agents_writing_at_once_are_kept_apart_and_a_new_message_drops_what_never_closed() {
        let mut w = DraftWatch::default();
        let sub = |mut line: Value| {
            line["parent_tool_use_id"] = json!("toolu_task_1");
            line
        };
        w.observe(&start(1, "Write"), 0);
        w.observe(&sub(start(1, "Write")), 0);
        assert_eq!(w.observe(&delta(1, "{\"file_path\":\"/p/main.md\",\"content\":\"a"), 1), draft("/p/main.md", "a", false));
        assert_eq!(w.observe(&sub(delta(1, "{\"file_path\":\"/p/sub.md\",\"content\":\"b")), 2), draft("/p/sub.md", "b", false));
        // The main agent starts another message: its open call is gone, the subagent's is not.
        let again = json!({"type": "stream_event", "parent_tool_use_id": null, "event": {"type": "message_start", "message": {"usage": {}}}});
        assert_eq!(w.observe(&again, 3), None);
        assert_eq!(w.observe(&stop(1), 4), None);
        assert_eq!(w.observe(&sub(stop(1)), 5), draft("/p/sub.md", "b", true));
        // A call that closes before its path was whole says nothing.
        w.observe(&start(2, "Write"), 6);
        w.observe(&delta(2, "{\"file_path\":\"/p/half"), 7);
        assert_eq!(w.observe(&stop(2), 8), None);
    }

    #[test]
    fn only_so_many_calls_are_followed_at_once() {
        let mut w = DraftWatch::default();
        for i in 0..(MAX_OPEN as u64 + 4) {
            w.observe(&start(i, "Write"), 0);
        }
        assert_eq!(w.open.len(), MAX_OPEN);
    }
}
