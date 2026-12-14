//! Ports: traits implemented by adapters. The domain and app layers depend
//! only on these abstractions, never on concrete adapters.

use hark_agent::{AgentEvent, TurnResult};
use crate::domain::prompt::{LiveSession, RepoStatus};
use crate::domain::snapshot::SessionSummary;

/// One fast-mode turn to run: a schema-constrained one-shot with no tools.
/// Both the voice ask and the dispatch gate ride this — same seam, two
/// prompts.
pub struct TurnRequest<'a> {
    pub prompt: &'a str,
    /// Pasted screenshots: ordered (media_type, base64) blocks.
    pub images: &'a [(String, String)],
    /// Model alias chosen by the router or the user.
    pub model: &'a str,
    /// System prompt of the run (voice persona, gate router…).
    pub system_prompt: &'a str,
    /// JSON schema constraining the structured reply.
    pub schema: &'a str,
    /// Reasoning effort ("low" keeps latency and cost flat).
    pub effort: &'a str,
}

/// Runs one question through the agent backend, streaming events.
pub trait AgentRunner {
    fn ask(
        &self,
        request: &TurnRequest,
        on_event: &mut dyn FnMut(&AgentEvent),
    ) -> anyhow::Result<TurnResult>;
}

/// The event pipe every backend feeds. std mpsc on purpose: the driver's
/// reader loop is a plain thread, and senders must work from sync (claude
/// stdout bridge) and async (ACP LocalSet) contexts alike.
pub type EventRx = std::sync::mpsc::Receiver<AgentEvent>;

/// One live conversational session, whatever the backend. Shaped 1:1 on
/// the claude PersistentWorker so that impl is a rename, not a rewrite.
/// Which knobs a live directive change actually moved.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DirectivesApplied {
    pub mode: bool,
    pub model: bool,
    pub effort: bool,
}

/// A backend's answer to "apply these directives to the running session".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LiveDirectives {
    /// No live path at all (the CLI takes flags at spawn): the driver
    /// reopens the session with the new flags, as it always did.
    Unsupported,
    /// The backend can change knobs live; here is what it moved. A knob
    /// the agent does not offer stays false, and the driver says so —
    /// reopening would not help, the spawn drops it too.
    Applied(DirectivesApplied),
}

pub trait AgentSession: Send + Sync {
    /// Follow-up user message (text + pasted (media_type, base64) images).
    fn send_text(&self, text: &str, images: &[(String, String)]) -> anyhow::Result<()>;
    /// Change mode/model/effort on the LIVE session, no restart. The
    /// default is "no such path"; ACP agents override with
    /// `session/set_mode` and `session/set_config_option`.
    fn set_directives(
        &self,
        _directives: &crate::domain::directives::Directives,
    ) -> anyhow::Result<LiveDirectives> {
        Ok(LiveDirectives::Unsupported)
    }
    /// Answer a pending permission request.
    fn respond_permission(
        &self,
        request_id: &str,
        decision: hark_agent::PermissionDecision,
    ) -> anyhow::Result<()>;
    /// Cancel the in-flight turn WITHOUT ending the session.
    fn interrupt(&self) -> anyhow::Result<()> {
        anyhow::bail!("interrupt not supported by this backend")
    }
    /// End the session; the event stream closes soon after.
    fn shutdown(&self);
    /// OS pid when process-backed (display only — never restart identity).
    fn pid(&self) -> Option<u32>;
    /// Exit code + last stderr words, after the event stream closed.
    fn exit_report(&self) -> (Option<i32>, String);
}

/// Neutral spawn spec — what the DRIVER knows about a session. The
/// binary, args and base env live in the backend (registry entry);
/// this is the per-session half.
#[derive(Debug, Clone)]
pub struct SessionSpec {
    /// Registry id ("claude", "gemini", …) — for the ledger and records.
    pub agent: String,
    pub cwd: std::path::PathBuf,
    /// Session to resume; empty = brand-new (id arrives via SessionStarted).
    pub session_id: String,
    pub instruction: String,
    /// Generic directives; a backend translates what it can and DROPS the
    /// rest per its capabilities — never errors on an unsupported knob.
    pub directives: crate::domain::directives::Directives,
    pub limits: hark_agent::SpawnLimits,
    /// Per-process env (eco tools) — backends may ignore.
    pub envs: Vec<(String, String)>,
    /// Fork instead of resume (requires Capabilities.fork).
    pub fork: bool,
    /// Folders granted besides `cwd` (the artifacts root): a backend that
    /// has no such notion ignores them.
    pub extra_dirs: Vec<std::path::PathBuf>,
}

/// A configured agent backend: one instance per registry entry.
pub trait AgentBackend: Send + Sync {
    fn id(&self) -> &str;
    fn capabilities(&self) -> hark_agent::Capabilities;
    /// Spawn a session: the live handle plus its event stream. The opening
    /// instruction is delivered by the backend before this returns.
    fn spawn(
        &self,
        spec: &SessionSpec,
    ) -> anyhow::Result<(std::sync::Arc<dyn AgentSession>, EventRx)>;
    /// The schema-constrained one-shot seam (voice ask / gate / intent).
    fn runner(&self) -> Box<dyn AgentRunner + Send + Sync>;
    /// What the chat should hear before this session opens — e.g. that
    /// the folder's own settings were left out because nobody trusted
    /// them. Most backends have nothing to say.
    fn spawn_note(&self, _spec: &SessionSpec) -> Option<String> {
        None
    }
}

/// Refreshes the on-disk session-history index before a snapshot. The
/// agent plugin implements this — it is the one that knows the backend's
/// history layout; the core only consumes neutral SessionEvents.
pub trait HistoryIndexer {
    fn refresh(
        &self,
        projects_dir: &std::path::Path,
        store: &mut dyn SessionStore,
    ) -> anyhow::Result<usize>;
    /// Write a session's name into its history file, in that history's
    /// own shape, so the backend and Hark show one name. `Ok(false)` says
    /// the file is not this indexer's (another one owns it); the default
    /// is an indexer that never writes (`Capabilities::title_write`).
    fn set_title(
        &self,
        _path: &std::path::Path,
        _session_id: &str,
        _title: &str,
        _source: hark_agent::TitleSource,
    ) -> anyhow::Result<bool> {
        Ok(false)
    }
}

/// The persistent token/cost ledger. Every Claude turn lands here — the
/// window closing must never erase what was spent.
pub trait SpendLedger {
    fn record_spend(&mut self, rows: &[crate::domain::spend::SpendRow]) -> anyhow::Result<()>;
    /// Aggregate over a window. USD aggregations must filter source=live;
    /// token aggregations source=jsonl (never sum across sources).
    fn spend_summary(&self, query: &SpendQuery) -> anyhow::Result<Vec<SpendAgg>>;
    /// Most expensive sessions in USD (live rows), newest window first.
    fn spend_top_sessions(&self, since: &str, limit: usize) -> anyhow::Result<Vec<SpendAgg>>;
    /// Raw ledger rows since an ISO instant, oldest first — the export
    /// path (`hark spend --export`), for team-side aggregation.
    fn spend_rows(
        &self,
        since: &str,
        limit: usize,
    ) -> anyhow::Result<Vec<crate::domain::spend::SpendRow>>;
    /// One session's LIVE rows, oldest first — the usage card's breakdown
    /// (jsonl backfill duplicates live turns, so it stays out).
    fn spend_rows_session(
        &self,
        session_id: &str,
    ) -> anyhow::Result<Vec<crate::domain::spend::SpendRow>>;
}

/// Ledger aggregation request.
pub struct SpendQuery {
    /// ISO-8601 lower bound (inclusive); None = everything.
    pub since: Option<String>,
    pub group: SpendGroup,
    pub source: crate::domain::spend::SpendSource,
    /// Project root: keeps only rows whose workspace is that directory or
    /// lives under it. None = every project.
    pub workspace: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpendGroup {
    Kind,
    Model,
    Label,
    Workspace,
    Day,
    Session,
    /// By task id — the mother's chat ("hark-chat") reads its own line.
    Task,
}

/// What the newest turn of a session weighs, split into the parts that
/// occupy the context window (output is charged but not carried).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ContextWeight {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_created: u64,
    /// input + cache_read + cache_created: what the next turn drags along.
    pub total: u64,
    pub context_window: Option<u64>,
}

/// One aggregated ledger bucket.
#[derive(Debug, Clone, PartialEq)]
pub struct SpendAgg {
    pub key: String,
    pub cost_usd: f64,
    pub usage: hark_agent::TokenUsage,
    pub turns: u64,
    /// Turns that carry a USD cost. Fewer than `turns` when an agent
    /// reported no price: the sum is then a floor, not the bill.
    pub priced_turns: u64,
    pub errors: u64,
}

/// Persistent index of session summaries and file read offsets.
pub trait SessionStore: SpendLedger {
    /// Stored fold state for a log file: (summary so far, byte offset, mtime).
    fn file_state(&self, path: &str) -> anyhow::Result<Option<(SessionSummary, u64, i64)>>;
    fn save_file_state(
        &mut self,
        path: &str,
        summary: &SessionSummary,
        offset: u64,
        mtime: i64,
    ) -> anyhow::Result<()>;
    /// Sessions with activity at or after the given ISO-8601 instant,
    /// newest first.
    fn sessions_since(&self, iso_ts: &str) -> anyhow::Result<Vec<SessionSummary>>;
    /// Sessions matching ANY of the topic terms (title, last prompt or any
    /// stored prompt), best match first, regardless of age.
    fn search_sessions(&self, terms: &[String], limit: usize) -> anyhow::Result<Vec<SessionSummary>>;
    /// Log file backing a session, for the read-only viewer.
    fn session_path(&self, session_id: &str) -> anyhow::Result<Option<String>>;
    /// The full-text index of what was SAID (fase 16). Session files the
    /// message index has not read to the end, newest session first, each
    /// with the byte it stopped at. A store without the index has no
    /// backlog and finds nothing.
    fn message_backlog(&self) -> anyhow::Result<Vec<(String, u64)>> {
        Ok(Vec::new())
    }
    /// Index a file's new prose and move its cursor to `offset`.
    fn add_messages(
        &mut self,
        _path: &str,
        _messages: &[crate::domain::history_search::IndexedMessage],
        _offset: u64,
    ) -> anyhow::Result<()> {
        Ok(())
    }
    /// Forget what a file said and rewind its cursor (a rotated file).
    fn clear_messages(&mut self, _path: &str) -> anyhow::Result<()> {
        Ok(())
    }
    /// Messages matching an FTS query (`domain::history_search::fts_query`),
    /// best match first. `not_in` leaves out the sessions of one folder:
    /// Hark's own data dir, whose sessions are its machinery.
    fn search_messages(
        &self,
        _query: &str,
        _limit: usize,
        _not_in: Option<&str>,
    ) -> anyhow::Result<Vec<crate::domain::history_search::MessageHit>> {
        Ok(Vec::new())
    }
    /// The invisible kanban.
    fn board(&self) -> anyhow::Result<Vec<crate::domain::board::Task>>;
    fn save_board(&mut self, tasks: &[crate::domain::board::Task]) -> anyhow::Result<()>;
    /// The person's own requests ("me lembra de…"), done ones included.
    /// A store that keeps none says so with an empty list.
    fn requests(&self) -> anyhow::Result<Vec<crate::domain::demands::Request>> {
        Ok(Vec::new())
    }
    fn save_requests(&mut self, _requests: &[crate::domain::demands::Request]) -> anyhow::Result<()> {
        Ok(())
    }
    /// Drop every indexed session file under a path prefix (the agent's
    /// history folder, when the person switches its reading off).
    fn forget_under(&mut self, _prefix: &str) -> anyhow::Result<usize> {
        Ok(0)
    }
    /// The notifications behind the bell, newest last; a store that keeps
    /// none says so with an empty list.
    fn notifications(&self) -> anyhow::Result<Vec<crate::domain::notifications::Notification>> {
        Ok(Vec::new())
    }
    fn save_notifications(&mut self, _list: &[crate::domain::notifications::Notification]) -> anyhow::Result<()> {
        Ok(())
    }
}

/// Discovers live Claude Code sessions.
pub trait LiveSessions {
    fn list(&self) -> anyhow::Result<Vec<LiveSession>>;
}

/// Collects working-tree status from configured repositories.
pub trait RepoCollector {
    fn collect(&self, repos: &[String]) -> Vec<RepoStatus>;
}

/// Hark's Q&A journal, one per root directory (`<root>/.hark/journal.md`).
pub trait Journal {
    fn tail(&self, root: &std::path::Path, n: usize) -> Vec<String>;
    fn append(&self, root: &std::path::Path, entry: &str) -> anyhow::Result<()>;
}

/// Records one utterance: 16kHz mono f32 until end-of-speech (VAD) or stop.
pub trait AudioIn {
    fn record_utterance(&self) -> anyhow::Result<Vec<f32>>;
}

/// Speech to text.
pub trait Stt {
    fn transcribe(&self, samples: &[f32]) -> anyhow::Result<String>;
}

/// Text to speech plus short cue sounds.
pub trait Tts {
    fn speak(&self, text: &str) -> anyhow::Result<()>;
    /// Cut whatever is being spoken right now (Esc in the window).
    fn stop(&self);
    fn beep(&self, kind: Cue);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cue {
    /// Recording started, go ahead and talk.
    Listening,
    /// Utterance captured.
    Captured,
    /// Something failed.
    Error,
}

/// The artifacts on disk: one folder per space under the artifacts root,
/// pages inside, an `index.json` per space. Paths are RELATIVE to the
/// space; the adapter refuses anything that climbs or goes through a link.
pub trait ArtifactStore {
    /// The spaces that exist as folders (the root is created when missing).
    fn spaces(&self) -> anyhow::Result<Vec<String>>;
    /// The space's index, or an empty string when it has none yet.
    fn read_index(&self, space: &str) -> anyhow::Result<String>;
    fn write_index(&self, space: &str, json: &str) -> anyhow::Result<()>;
    /// Every page file under the space, relative, sorted; hidden files
    /// and non-page formats are not listed.
    fn list_pages(&self, space: &str) -> anyhow::Result<Vec<String>>;
    fn read_page(&self, space: &str, path: &str) -> anyhow::Result<String>;
    /// Writes the page, creating its folders.
    fn write_page(&self, space: &str, path: &str, text: &str) -> anyhow::Result<()>;
    fn remove_page(&self, space: &str, path: &str) -> anyhow::Result<()>;
    /// The absolute path of a page, for the viewer and the Finder.
    fn absolute(&self, space: &str, path: &str) -> anyhow::Result<std::path::PathBuf>;
    /// The versions a page keeps (domain::page_history), oldest first;
    /// none is an empty list.
    fn list_versions(&self, space: &str, path: &str) -> anyhow::Result<Vec<PageVersion>>;
    fn read_version(&self, space: &str, path: &str, at: &str) -> anyhow::Result<String>;
    fn write_version(&self, space: &str, path: &str, at: &str, text: &str) -> anyhow::Result<()>;
    fn remove_version(&self, space: &str, path: &str, at: &str) -> anyhow::Result<()>;
    /// A file beside the pages that is not a page (a dashboard's cache):
    /// same folder rules, no page extension required. Absent is None.
    fn read_aside(&self, space: &str, path: &str) -> anyhow::Result<Option<String>>;
    fn write_aside(&self, space: &str, path: &str, text: &str) -> anyhow::Result<()>;
}

/// Runs what a dashboard's sources need, inside one project folder:
/// a read-only sql over a sqlite file, a file's text, a command's
/// output. The adapter owns the sandboxing (never outside the project);
/// the app owns when to run (a command only on the person's refresh).
pub trait DataRunner {
    fn sql(&self, project: &std::path::Path, path: &str, sql: &str) -> anyhow::Result<crate::domain::dash::Table>;
    fn file(&self, project: &std::path::Path, path: &str) -> anyhow::Result<String>;
    fn command(&self, project: &std::path::Path, command: &str) -> anyhow::Result<String>;
}

/// One kept version of a page: when it was taken, how big it is.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct PageVersion {
    pub at: String,
    pub bytes: u64,
}

/// The programs a motion page is filmed with: a browser that draws the
/// pictures and an encoder that makes the film of them. Neither is
/// Hark's; `adapters::film_tools` runs the ones the machine has.
pub trait FilmTools: Sync {
    /// Start the browser with these words and wait for its picture.
    /// `stop`, once set, ends it.
    fn shoot(&self, args: &[String], stop: &std::sync::atomic::AtomicBool) -> Result<(), String>;
    /// A picture the browser wrote, as pixels: width, height and rgb,
    /// three bytes each, row after row.
    fn pixels(&self, png: &std::path::Path) -> Result<(u32, u32, Vec<u8>), String>;
    /// Start the encoder with these words; it takes the frames next.
    fn encoder(&self, args: &[String]) -> Result<Box<dyn FilmEncoder>, String>;
}

/// An encoder that is running: frames in, in order, then the end.
pub trait FilmEncoder {
    /// One more frame, as rgb rows.
    fn frame(&mut self, rgb: &[u8]) -> Result<(), String>;
    /// No more frames: wait for the film to be whole.
    fn finish(self: Box<Self>) -> Result<(), String>;
    /// Give up: end it, whatever it has written.
    fn abandon(self: Box<Self>);
}
