//! Tauri driver: the desktop window over the same hark-core used by the CLI.

mod held;
mod platform;
mod shell;
mod terminal;
mod voice;

use serde::Serialize;
use std::collections::HashMap;
use std::sync::{mpsc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
use hark_core::adapters::git_collect::GitCli;
use hark_plugin_claude::live::ClaudeAgentsCli;
use hark_core::adapters::memory_files::{self, HarkDir};
use hark_core::adapters::sqlite_store::SqliteStore;
use hark_core::adapters::artifacts_fs::FsArtifacts;
use hark_core::ports::ArtifactStore as _;
use hark_core::adapters::state_file;
use hark_core::adapters::{cpal_audio::CpalMic, os_tts, whisper_stt::WhisperStt};
use hark_core::app::ask::{ask_with_image, AskDeps};
use hark_core::app::dispatch::{plan, Plan};
use hark_core::chrono::{SecondsFormat, Utc};
use hark_core::config::Config;
use hark_core::domain::reply::VoiceReply;
use hark_agent::{AgentEvent as ClaudeEvent, PermissionDecision};
use hark_core::domain::memory::{WorkerRecord, WorkerStatus};
use hark_core::ports::{AgentBackend, AgentRunner, AgentSession, SessionSpec, Tts};
use hark_plugin_claude::backend::ClaudeBackend;

/// Permission requests waiting for a click, keyed by request_id.
struct Pending(Mutex<HashMap<String, mpsc::Sender<PermissionDecision>>>);

/// Every undecided permission ask, newest LAST: (request_id, label, tool).
/// The HUD's step-0 check answers the newest one by voice from anywhere.
#[derive(Default)]
pub(crate) struct PermLog(pub(crate) Mutex<Vec<(String, String, String)>>);

/// The backend behind one registry id: the native claude plugin for the
/// plain "claude" entry and for any entry that declares `plugin =
/// "claude"` (a twin pointed at a gateway, say), the ACP plugin for
/// everything else. An unknown id falls back to claude rather than
/// failing a spawn on a typo in config.
fn backend_for(config: &Config, agent: &str) -> std::sync::Arc<dyn AgentBackend> {
    use hark_core::domain::agents;
    let entries = agents::merge(&config.agents);
    let entry = agents::resolve(&entries, agent)
        .or_else(|| agents::resolve(&entries, "claude"))
        .cloned()
        .expect("claude is a builtin");
    let env: Vec<(String, String)> = entry.env.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    if entry.plugin == "claude" {
        // `claude` keeps Hark's own resolution of the binary (config path,
        // nvm shadows); a twin naming another binary runs that one.
        let bin = if entry.cmd == "claude" { config.claude_bin_resolved() } else { entry.cmd.clone() };
        std::sync::Arc::new(ClaudeBackend { bin, work_dir: config.data_dir(), envs: env })
    } else {
        std::sync::Arc::new(hark_plugin_acp::AcpBackend::new(
            entry.id,
            entry.cmd,
            entry.args,
            env,
            entry.memory_file,
            entry.login_hint,
            config.data_dir(),
        ))
    }
}

/// The one-shot runner for the cheap lane (voice ask, intent router,
/// dispatch gate): `[agent] ask` when set and usable, else the same choice
/// a new chat makes. Claude answers under a real schema; an ACP agent is
/// asked for JSON in the prompt and read leniently — so a machine with no
/// claude at all still has a voice.
fn ask_runner(config: &Config) -> Box<dyn AgentRunner + Send + Sync> {
    use hark_core::domain::agents;
    let entries = agents::merge(&config.agents);
    let detected = agents_detected(config, &entries);
    let preference = if config.agent.ask.is_empty() { &config.agent.plugin } else { &config.agent.ask };
    let id = agents::default_agent(&entries, &detected, preference).unwrap_or_else(|| "claude".into());
    let entry = agents::resolve(&entries, &id)
        .or_else(|| agents::resolve(&entries, "claude"))
        .cloned()
        .expect("claude is a builtin");
    // The tier the caller asks for, said in the agent's own vocabulary.
    Box::new(hark_core::app::runner::TieredRunner {
        inner: backend_for(config, &id).runner(),
        entry,
        tiers: config.models(),
    })
}

/// Directives said in the agent's own vocabulary: the model pill and the
/// router speak in tiers (or the global table's names for them), and the
/// registry line says what THIS agent calls each tier. Applied at the
/// spawn boundary — the handle keeps what the user said, so a restart
/// re-translates and a switch of agent re-translates differently.
fn directives_for(
    config: &Config,
    agent: &str,
    mut directives: hark_core::domain::directives::Directives,
) -> (hark_core::domain::directives::Directives, Option<String>) {
    use hark_core::domain::agents;
    let entries = agents::merge(&config.agents);
    let Some(entry) = agents::resolve(&entries, agent) else {
        return (directives, None);
    };
    directives.model = directives
        .model
        .as_deref()
        .and_then(|m| agents::model_id(entry, m, &config.models()));
    // Bypass has a deny floor on claude only; elsewhere it is accepting
    // edits, and the note is said in the chat.
    agents::with_floor(entry, directives)
}

/// The registry id a NEW session opens with: the user's pick when it is
/// usable, else claude when it is here, else the first usable backend.
fn selected_agent(config: &Config) -> String {
    use hark_core::domain::agents;
    let entries = agents::merge(&config.agents);
    let detected = agents_detected(config, &entries);
    agents::default_agent(&entries, &detected, &config.agent.plugin).unwrap_or_else(|| "claude".into())
}

/// Which plugin speaks for an id ("claude" or "acp").
fn agent_plugin(config: &Config, agent: &str) -> String {
    use hark_core::domain::agents;
    agents::resolve(&agents::merge(&config.agents), agent)
        .map(|e| e.plugin.clone())
        .unwrap_or_else(|| "claude".into())
}

/// The agent for a spawn: a NEW session (empty id) opens with the
/// selected backend; an existing one stays with the backend that created
/// it. Every spawn path and every registry record goes through here.
fn agent_for(config: &Config, session_id: &str) -> String {
    if session_id.is_empty() {
        selected_agent(config)
    } else {
        owner_of_session(config, session_id)
    }
}

/// The backend that OWNS an existing session. A session is resumed by
/// whoever created it — switching the default to gemini must not hand a
/// claude session to gemini. The worker registry remembers the agent;
/// a session it never saw came from the claude history index.
fn owner_of_session(config: &Config, session_id: &str) -> String {
    state_file::load(&config.data_dir())
        .workers
        .iter()
        .rev()
        .find(|w| w.session_id == session_id && !w.agent.is_empty())
        .map(|w| w.agent.clone())
        .unwrap_or_else(|| "claude".into())
}

/// Restart identity: each spawned session gets a generation number; a
/// reader thread only reports the exit of ITS generation (a pid can be
/// reused, and not every backend has one).
static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// A live session plus everything needed to restart it on the same task.
struct WorkerHandle {
    session: std::sync::Arc<dyn AgentSession>,
    /// What the chat is meant to run with. `spec.directives` is the
    /// intent: it survives a turn in flight, a reopen and a restart.
    spec: SessionSpec,
    /// The directives the running process actually has. They differ from
    /// the intent after a mode is picked over a running turn, until the
    /// process reopens.
    flags: hark_core::domain::directives::Directives,
    generation: u64,
    /// Hark's own record of the session, for an agent that keeps none on
    /// disk (`caps.history == false`): the user's words go in here at
    /// send time, the agent's in the reader loop. None for claude, whose
    /// files Hark indexes as they are.
    recorder: Option<std::sync::Arc<hark_core::adapters::recorder::Recorder>>,
}

/// Conversational workers still alive, keyed by task_id.
struct LiveWorkers(Mutex<HashMap<String, std::sync::Arc<WorkerHandle>>>);

/// The subscription meter as the last live turn reported it (the Claude
/// ACP adapter rides it on usage_update): what `subscription_limits`
/// answers when no bridge file is there. Stamped, so a stale reading is
/// treated like a stale bridge file — ten minutes, then nothing.
#[derive(Default)]
struct LiveLimits(Mutex<Option<(std::time::Instant, hark_plugin_claude::statusline::StatusLine)>>);

/// Permission requests raised by live workers: request_id -> task_id.
struct WorkerPermissions(Mutex<HashMap<String, String>>);

/// Whisper loads once per process (heavy); everything else is per-call.
/// Only a LOADED model is cached. Caching the failure was the wizard bug:
/// the first call happens on a machine with no model yet, and a
/// OnceLock<Result<..>> then answered "missing" for the rest of the
/// process — including the mic step right after the download finished.
///
/// Kept in a `Held`, not a plain static: it has to be let go on the way
/// out (`release_speech`), or quitting ends in a crash (see `held`).
static STT: held::Held<WhisperStt> = held::Held::new();

/// How long quitting waits for a transcription still running to end
/// before leaving anyway. One utterance on Metal is well under this.
const SPEECH_EXIT_PATIENCE: std::time::Duration = std::time::Duration::from_millis(1500);

/// Let the speech model go before the process ends: the Metal backend's
/// own teardown aborts when the model's buffers are still registered.
fn release_speech() {
    if !STT.release(SPEECH_EXIT_PATIENCE) {
        eprintln!("hark: o modelo de voz ainda estava em uso ao sair");
    }
}
/// A load is in flight (or finished). Not a mutex on purpose: the UI path
/// must never WAIT behind a 466MB read. It waited, once — on an Intel Mac
/// the boot warmup was still going when the user pressed the mic, and
/// hear_once blocked on the lock: no beep, no capture, and Esc inert
/// because the stop flag is only read inside the capture loop.
static STT_LOADING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// The model file itself is absent (nothing to load until it downloads).
static STT_ABSENT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whisper's initial prompt, built from what THIS machine talks about:
/// registered project names and the titles of recent sessions, on top of
/// the configured vocabulary. A generic list is why "Gladius Hydrator"
/// came back as "o gladus de dreater".
fn speech_bias(config: &Config) -> String {
    let data_dir = config.data_dir();
    let state = hark_core::adapters::state_file::load(&data_dir);
    let projects: Vec<String> = state.projects.iter().map(|p| p.name.clone()).collect();

    // Session titles are a nice-to-have: a missing index must never stop
    // the microphone from loading.
    use hark_core::ports::SessionStore;
    let titles: Vec<String> = SqliteStore::open(&data_dir.join("index.db"))
        .ok()
        .and_then(|store| {
            let since = (Utc::now() - hark_core::chrono::Duration::days(30)).to_rfc3339();
            store.sessions_since(&since).ok()
        })
        .map(|sessions| sessions.iter().filter_map(|s| s.title.clone()).collect())
        .unwrap_or_default();

    // Whisper truncates its prompt around 224 tokens; stay well under.
    hark_core::domain::vocab::speech_bias(&config.vocab, &projects, &titles, 600)
}

/// What the microphone can count on right now.
enum Speech {
    Ready(std::sync::Arc<WhisperStt>),
    /// Being read into memory; the caller should say so, not block.
    Loading,
    /// No model on disk yet.
    Absent,
}

/// Start reading the model, at most once at a time. Returns immediately.
fn ensure_speech_loading() {
    use std::sync::atomic::Ordering::SeqCst;
    if STT.is_set() || STT_LOADING.swap(true, SeqCst) {
        return;
    }
    STT_ABSENT.store(false, SeqCst);
    std::thread::spawn(|| {
        let config = Config::load();
        match WhisperStt::load(
            &config.whisper_model_path(),
            &config.stt_language(),
            &[speech_bias(&config)],
        ) {
            Ok(loaded) => {
                loaded.warmup();
                STT.set(loaded);
            }
            Err(err) => {
                eprintln!("hark: modelo de voz nao carregou: {err}");
                STT_ABSENT.store(true, SeqCst);
                // Let a later attempt retry — the file may be downloading.
                STT_LOADING.store(false, SeqCst);
            }
        }
    });
}

/// Never blocks and never loads inline: the mic path asks and reacts.
fn speech() -> Speech {
    use std::sync::atomic::Ordering::SeqCst;
    if let Some(loaded) = STT.get() {
        return Speech::Ready(loaded);
    }
    ensure_speech_loading();
    match STT_ABSENT.load(SeqCst) {
        true => Speech::Absent,
        false => Speech::Loading,
    }
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn emit_event(app: &AppHandle, payload: serde_json::Value) {
    // The log keeps the facts of an event (kind, task, error class), never
    // its bodies — domain::report decides which is which.
    if let Some(line) = hark_core::domain::report::summarize_event(&payload) {
        diag(app, &line);
    }
    let _ = app.emit("hark", payload);
}

/// One line into the app log. Scrubbed on the way in; silent if the log
/// could not be opened (a report without a log beats an app that cannot
/// boot for want of one).
/// Pages written this turn get their origin as soon as the file is on
/// disk. A page the index still does not know stays queued (another
/// tool's result may have come first); at the end of the turn what is
/// left is reported once and dropped.
fn attach_pending_pages(
    app: &AppHandle,
    task_id: &str,
    config: &Config,
    pending: &mut Vec<(hark_core::domain::artifact_links::Written, hark_core::domain::artifacts::Origin)>,
    last_chance: bool,
) {
    let store = store_for(config);
    pending.retain(|(page, origin)| {
        match hark_core::app::artifacts::attach_origin(&store, &page.space, &page.path, origin.clone(), &now_iso()) {
            Ok(node) => {
                // The chat wrote the page: the @hark comments sent to it
                // are answered (the version it wrote is the answer).
                let _ = hark_core::app::artifacts::comments_answered(&store, &page.space, &page.path, origin.session_id.as_deref(), origin.task.as_deref(), &now_iso());
                emit_event(app, serde_json::json!({ "kind": "artifact_written", "space": page.space, "id": node.id, "path": page.path, "task_id": task_id }));
                notify(app, hark_core::domain::notifications::Event::ArtifactWritten {
                    space: page.space.clone(),
                    id: node.id.clone(),
                    title: node.title.clone(),
                    task: Some(task_id.to_string()),
                });
                false
            }
            Err(err) if !last_chance && err.to_string().contains("not a page") => true,
            Err(err) => {
                diag(app, &format!("artifact origin: {err}"));
                false
            }
        }
    });
}

fn diag(app: &AppHandle, line: &str) {
    if let Some(d) = app.try_state::<Diag>() {
        d.0.append(line);
    }
}

fn build_deps<'a>(
    config: &'a Config,
    store: &'a mut SqliteStore,
    live: &'a ClaudeAgentsCli,
    runner: &'a dyn AgentRunner,
    active_project: Option<hark_core::domain::project::Project>,
) -> AskDeps<'a> {
    let state = state_file::load(&config.data_dir());
    // What Hark holds: its workers' sessions, its own chat's, and what it
    // let go inside the grace. The planner used to ask with an empty
    // list, so a chat Hark was driving read as "open in a terminal".
    let mut ours: Vec<String> = state.workers.iter().map(|w| w.session_id.clone()).filter(|s| !s.is_empty()).collect();
    ours.extend(state.hark_chat_session.iter().cloned());
    ours.extend(released().lock().unwrap().still_ours(now_ms(), hark_core::domain::owner::GRACE_MS));
    AskDeps {
        active_context: state.active_context,
        projects: state.projects,
        active_project,
        workers: state.workers,
        ours,
        demands: Vec::new(),
        conversation: None,
        journal: &HarkDir,
        store,
        live,
        repos: &GitCli,
        runner,
        config,
        indexer: &BothHistories,
    }
}

/// Claude's files on disk AND Hark's own records of the agents that leave
/// none: one index, refreshed together wherever a session is looked up.
struct BothHistories;

impl hark_core::ports::HistoryIndexer for BothHistories {
    fn refresh(
        &self,
        projects_dir: &std::path::Path,
        store: &mut dyn hark_core::ports::SessionStore,
    ) -> anyhow::Result<usize> {
        let files = hark_plugin_claude::history::refresh_index(projects_dir, store)?;
        let records = hark_core::adapters::recorder::refresh(&Config::load().data_dir(), store)?;
        Ok(files + records)
    }

    /// Claude's own file takes the CLI's line; a record of Hark's takes
    /// ours; any other path is nobody's and stays untouched.
    fn set_title(
        &self,
        path: &std::path::Path,
        session_id: &str,
        title: &str,
        source: hark_agent::TitleSource,
    ) -> anyhow::Result<bool> {
        let config = Config::load();
        if path.starts_with(&config.projects_dir) && path.is_file() {
            hark_plugin_claude::history::set_title(path, session_id, title, source)?;
            return Ok(true);
        }
        hark_core::adapters::recorder::RecordedHistory { data_dir: config.data_dir() }
            .set_title(path, session_id, title, source)
    }
}

/// Name a chat: the name goes into the session's OWN history (the CLI's
/// `custom-title` line, or a title line in Hark's record), so the agent's
/// resume list, Hark's index and every window read the same name. The
/// board is not touched: a task's name is the task's.
fn name_session(
    config: &Config,
    session_id: &str,
    title: &str,
    source: hark_agent::TitleSource,
) -> anyhow::Result<String> {
    use hark_core::ports::{HistoryIndexer, SessionStore};
    let title = title.trim();
    anyhow::ensure!(!title.is_empty(), "{}", ui("nome vazio", "empty name"));
    let mut store = SqliteStore::open(&config.data_dir().join("index.db"))?;
    refresh_histories(config, &mut store);
    let path = store
        .session_path(session_id)?
        .ok_or_else(|| anyhow::anyhow!("{}", ui("esse chat ainda não tem histórico em disco", "this chat has no history on disk yet")))?;
    let written = BothHistories.set_title(std::path::Path::new(&path), session_id, title, source)?;
    anyhow::ensure!(written, "{}", ui("o agente desse chat não guarda nome", "this chat's agent keeps no name"));
    refresh_histories(config, &mut store);
    Ok(title.to_string())
}

/// "renomeia esse chat para X", the row's menu, `/rename X`: the user
/// names the chat. Every window hears `chat_renamed` and re-reads.
#[tauri::command(async)]
fn chat_rename(app: AppHandle, session_id: String, title: String) -> Result<String, String> {
    let config = Config::load();
    let title = name_session(&config, &session_id, &title, hark_agent::TitleSource::User).map_err(|e| e.to_string())?;
    emit_event(&app, serde_json::json!({ "kind": "chat_renamed", "session_id": session_id, "title": title }));
    Ok(title)
}

fn refresh_histories(config: &Config, store: &mut (impl hark_core::ports::SessionStore + ?Sized)) {
    // `[agents.claude] history = "off"`: the CLI's own logs are never read,
    // and what an earlier run indexed leaves the index.
    if config.claude_history() == hark_core::config::HistoryMode::Off {
        let _ = store.forget_under(&config.projects_dir.to_string_lossy());
    } else {
        let _ = hark_plugin_claude::history::refresh_index(&config.projects_dir, store);
    }
    let _ = hark_core::adapters::recorder::refresh(&config.data_dir(), store);
}

struct NoopRunner;
impl AgentRunner for NoopRunner {
    fn ask(
        &self,
        _request: &hark_core::ports::TurnRequest,
        _e: &mut dyn FnMut(&ClaudeEvent),
    ) -> anyhow::Result<hark_plugin_claude::stream::TurnResult> {
        anyhow::bail!("not used")
    }
}

#[derive(Serialize)]
struct Overview {
    contexts: Vec<String>,
    active: String,
    workers: Vec<WorkerRecord>,
    board: Vec<hark_core::domain::board::Task>,
    projects: Vec<hark_core::domain::project::Project>,
    theme: String,
    /// Config defaults for the composer's three pills. Empty means "no
    /// directive": the CLI's own choice for mode and effort, the router's
    /// for the model. They are preferences, so they outlive the window.
    default_mode: String,
    default_model: String,
    default_effort: String,
    /// UI language ("pt" | "en") — separate from the spoken one.
    ui_language: String,
    /// SPOKEN language (STT/TTS) — drives the speech dictionary.
    language: String,
    /// The assistant's own name (chat header, feed, announcements).
    assistant_name: String,
    /// The human's first name (from $USER), for the greeting.
    user_name: String,
    /// Tasks with a turn in flight right now, with their sessions: the
    /// window reconciles its clocks against this, so a lost event never
    /// leaves one running for an hour (03/11).
    in_flight: Vec<InFlight>,
}

#[derive(Serialize, Clone)]
struct InFlight {
    task_id: String,
    session_id: String,
}

/// The editable project list. First run seeds it from what the machine
/// already knows: board workspaces and configured context repos.
fn load_projects(config: &Config) -> Vec<hark_core::domain::project::Project> {
    use hark_core::domain::project;
    use hark_core::ports::SessionStore;
    let mut state = state_file::load(&config.data_dir());
    if !state.projects.is_empty() {
        return state.projects;
    }
    let mut candidates = std::collections::BTreeSet::new();
    if let Ok(store) = SqliteStore::open(&config.data_dir().join("index.db")) {
        for task in store.board().unwrap_or_default() {
            if let Some(workspace) = task.workspace {
                candidates.insert(workspace);
            }
        }
    }
    for name in config.context_names() {
        if let Some(ctx) = config.context(&name) {
            candidates.extend(ctx.repos);
        }
    }
    let mut projects = Vec::new();
    for path in candidates {
        if std::path::Path::new(&path).is_dir() {
            let (next, _) = project::add(projects, &project::derive_name(&path), &path);
            projects = next;
        }
    }
    state.projects = projects.clone();
    let _ = state_file::save(&config.data_dir(), &state);
    projects
}

#[tauri::command]
fn overview(live: State<'_, LiveWorkers>, outboxes: State<'_, Outboxes>) -> Overview {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let state = state_file::load(&config.data_dir());
    let in_flight: Vec<InFlight> = {
        let boxes = outboxes.0.lock().unwrap();
        let handles = live.0.lock().unwrap();
        boxes
            .iter()
            .filter(|(_, o)| o.in_flight())
            .map(|(task_id, _)| InFlight {
                task_id: task_id.clone(),
                session_id: handles
                    .get(task_id)
                    .map(|h| h.spec.session_id.clone())
                    .filter(|s| !s.is_empty())
                    .or_else(|| state.workers.iter().find(|w| &w.task_id == task_id).map(|w| w.session_id.clone()))
                    .or_else(|| (task_id == HARK_CHAT_TASK).then(|| state.hark_chat_session.clone().unwrap_or_default()))
                    .unwrap_or_default(),
            })
            .collect()
    };
    let mut workers = state.workers;
    workers.reverse(); // newest first
    workers.truncate(12);
    let mut board = SqliteStore::open(&config.data_dir().join("index.db"))
        .and_then(|s| s.board())
        .unwrap_or_default();
    board.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Overview {
        contexts: config.context_names(),
        active: state
            .active_context
            .unwrap_or_else(|| config.default_context.clone()),
        workers,
        board,
        projects: load_projects(&config),
        theme: config.theme,
        ui_language: config.ui_language,
        language: config.language,
        assistant_name: config.assistant_name,
        user_name: std::env::var("USER")
            .ok()
            .and_then(|u| {
                let first = u.split(['.', '_', '-']).next()?.to_string();
                let mut chars = first.chars();
                chars
                    .next()
                    .map(|c| c.to_uppercase().collect::<String>() + chars.as_str())
            })
            .unwrap_or_default(),
        in_flight,
        default_mode: config.worker_mode,
        default_model: config.worker_model,
        default_effort: config.worker_effort,
    }
}

#[tauri::command]
fn project_add(path: String) -> Result<hark_core::domain::project::Project, String> {
    use hark_core::domain::project;
    let expanded = hark_core::config::expand_home(&path);
    let root = std::path::PathBuf::from(&expanded)
        .canonicalize()
        .map_err(|_| format!("diretório não existe: {expanded}"))?;
    if !root.is_dir() {
        return Err(ui(&format!("não é um diretório: {}", root.display()), &format!("not a directory: {}", root.display())));
    }
    let config = Config::load();
    let path_str = root.display().to_string();
    let mut state = state_file::load(&config.data_dir());
    let seeded = load_projects(&config);
    let (projects, entry) = project::add(seeded, &project::derive_name(&path_str), &path_str);
    state.projects = projects;
    state_file::save(&config.data_dir(), &state).map_err(|e| e.to_string())?;
    Ok(entry)
}

/// Rows the "add a project" field shows at once.
const FOLDER_HITS: usize = 8;

/// The folders the "add a project" field offers for what was typed so
/// far: the ones under a path, or the ones a bare name matches near the
/// projects already registered.
#[tauri::command(async)]
fn folder_complete(typed: String) -> hark_core::adapters::folder_scan::Completion {
    let projects = load_projects(&Config::load());
    let mut roots: Vec<std::path::PathBuf> = Vec::new();
    for project in &projects {
        if let Some(parent) = std::path::Path::new(&project.path).parent() {
            if !roots.iter().any(|r| r == parent) {
                roots.push(parent.to_path_buf());
            }
        }
    }
    let home = dirs::home_dir().unwrap_or_default();
    // An empty field is a shortlist of what could be added: asked for
    // with room to spare, so dropping the projects still leaves a list.
    let blank = typed.trim().is_empty();
    let limit = if blank { FOLDER_HITS + projects.len() } else { FOLDER_HITS };
    let mut done = hark_core::adapters::folder_scan::complete(&typed, &home, &roots, limit);
    for hit in &mut done.hits {
        hit.known = projects.iter().any(|p| p.path == hit.path);
    }
    if blank {
        done.hits.retain(|hit| !hit.known);
        done.hits.truncate(FOLDER_HITS);
    }
    done
}

#[tauri::command]
fn project_remove(key: String) -> Result<(), String> {
    let config = Config::load();
    let mut state = state_file::load(&config.data_dir());
    state.projects = hark_core::domain::project::remove(state.projects, &key);
    state_file::save(&config.data_dir(), &state).map_err(|e| e.to_string())
}

/// Fuzzy file search inside a project (drives @mention and quick-open).
#[tauri::command(async)]
fn project_files(path: String, query: String, limit: Option<usize>) -> Vec<String> {
    let root = std::path::PathBuf::from(hark_core::config::expand_home(&path));
    let files = hark_core::adapters::fs_files::list_files(&root, 8000);
    hark_core::domain::file_search::search(
        &query,
        files.iter().map(|s| s.as_str()),
        limit.unwrap_or(30),
    )
}

/// Only files inside registered projects — plus ~/.claude (plans, session
/// logs the user clicks open) — are readable/writable from the UI.
fn guard_project_path(path: &str) -> Result<std::path::PathBuf, String> {
    let config = Config::load();
    let target = std::path::PathBuf::from(hark_core::config::expand_home(path))
        .canonicalize()
        .map_err(|e| format!("{path}: {e}"))?;
    let projects = load_projects(&config);
    let roots = projects
        .iter()
        .map(|proj| proj.path.clone())
        .chain(std::iter::once("~/.claude".to_string()));
    let allowed = roots.into_iter().any(|root| {
        std::path::PathBuf::from(hark_core::config::expand_home(&root))
            .canonicalize()
            .map(|root| target.starts_with(root))
            .unwrap_or(false)
    });
    if allowed {
        Ok(target)
    } else {
        Err(ui("arquivo fora dos projetos registrados", "file outside the registered projects"))
    }
}

#[derive(Serialize)]
struct FileOut {
    content: String,
    truncated: bool,
}

/// Read a file for the local viewer. Zero tokens: never touches Claude.
#[tauri::command(async)]
fn file_read(path: String) -> Result<FileOut, String> {
    let target = guard_project_path(&path)?;
    let content = std::fs::read_to_string(&target).map_err(|e| e.to_string())?;
    const MAX: usize = 400_000;
    if content.chars().count() > MAX {
        Ok(FileOut {
            content: content.chars().take(MAX).collect(),
            truncated: true,
        })
    } else {
        Ok(FileOut {
            content,
            truncated: false,
        })
    }
}

/// Save a local edit made by the USER in the viewer (never by a model).
#[tauri::command(async)]
fn file_save(path: String, content: String) -> Result<(), String> {
    let target = guard_project_path(&path)?;
    std::fs::write(&target, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn use_context(name: String) -> Result<(), String> {
    let config = Config::load();
    if name != "all" && config.context(&name).is_none() {
        return Err(format!("unknown context {name}"));
    }
    let state = state_file::GlobalState {
        active_context: (name != "all").then_some(name),
        ..state_file::load(&config.data_dir())
    };
    state_file::save(&config.data_dir(), &state).map_err(|e| e.to_string())
}

#[tauri::command]
fn route_text(text: String) -> String {
    match hark_core::domain::intent::route(&text) {
        hark_core::domain::intent::Route::Dispatch => "dispatch".into(),
        hark_core::domain::intent::Route::Ask => "ask".into(),
    }
}

/// One mouth: utterances queue behind this lock instead of talking over
/// each other (two permission asks in a row used to speak simultaneously).
fn tts_lock() -> &'static std::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| std::sync::Mutex::new(()))
}

/// Bumped by speak_stop: queued utterances from before the cut give up
/// instead of speaking stale news after Esc.
fn tts_generation() -> &'static std::sync::atomic::AtomicU64 {
    static GEN: std::sync::OnceLock<std::sync::atomic::AtomicU64> = std::sync::OnceLock::new();
    GEN.get_or_init(|| std::sync::atomic::AtomicU64::new(0))
}

#[tauri::command]
fn speak(app: AppHandle, text: String) {
    let config = Config::load();
    let generation = tts_generation().load(std::sync::atomic::Ordering::SeqCst);
    std::thread::spawn(move || {
        // Serialize: the second utterance WAITS for the first to finish.
        let _mouth = tts_lock().lock().unwrap_or_else(|e| e.into_inner());
        if tts_generation().load(std::sync::atomic::Ordering::SeqCst) != generation {
            return; // cut (Esc) while queued: stale news stays unsaid
        }
        // The voice orb follows these events (no audio analysis needed).
        emit_event(&app, serde_json::json!({ "kind": "speaking", "on": true }));
        let _ = os_tts(&config).speak(&text);
        emit_event(&app, serde_json::json!({ "kind": "speaking", "on": false }));
    });
}

/// Cut any in-flight TTS immediately (Esc in the window) — and drop
/// whatever was queued behind it.
#[tauri::command]
fn speak_stop(app: AppHandle) {
    tts_generation().fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    os_tts(&Config::load()).stop();
    emit_event(&app, serde_json::json!({ "kind": "speaking", "on": false }));
}

/// Shared manual-cut flag: `hear_stop` (Esc) flips it, the capture loop in
/// `hear_once` sees it and returns what was said so far.
fn mic_stop_flag() -> std::sync::Arc<std::sync::atomic::AtomicBool> {
    static FLAG: std::sync::OnceLock<std::sync::Arc<std::sync::atomic::AtomicBool>> =
        std::sync::OnceLock::new();
    FLAG.get_or_init(|| std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)))
        .clone()
}

/// Kill-the-turn flag: `hear_abort` flips it and whatever `hear_once` is
/// doing — capturing OR transcribing — dies with `mic_aborted` instead of
/// delivering text. Separate from the stop flag on purpose: stop means
/// "I'm done talking, transcribe it"; abort means "forget the whole thing".
/// The distinction exists because on CPU (Intel) whisper grinds for tens
/// of seconds, and Esc used to be inert exactly there.
fn mic_abort_flag() -> std::sync::Arc<std::sync::atomic::AtomicBool> {
    static FLAG: std::sync::OnceLock<std::sync::Arc<std::sync::atomic::AtomicBool>> =
        std::sync::OnceLock::new();
    FLAG.get_or_init(|| std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)))
        .clone()
}

/// ONE microphone, one owner at a time. Concurrent hear_once calls used
/// to record in parallel over a single global stop flag; now the second
/// caller gets "mic_busy:<owner>" and decides (the HUD takes over with a
/// hear_stop + retry; modal loops just wait their turn).
#[derive(Default)]
struct MicLease(Mutex<Option<String>>);

struct MicGuard<'a>(&'a MicLease);
impl Drop for MicGuard<'_> {
    fn drop(&mut self) {
        *self.0 .0.lock().unwrap() = None;
    }
}

/// Narrates what the microphone is doing to every window. The windows own
/// a mic button and an orb but had no way to know: the phase used to be
/// implicit in a promise nobody could see, so the button stayed dead while
/// the machine listened. Dropping it says "idle" — so an error, an abort
/// or an early return can never leave a window stuck on "listening".
struct MicPhase {
    app: AppHandle,
    owner: String,
}

impl MicPhase {
    fn say(&self, phase: &str) {
        emit_event(
            &self.app,
            serde_json::json!({ "kind": "mic", "phase": phase, "owner": self.owner }),
        );
    }

    /// The words so far, while they are still being said.
    fn partial(&self, text: &str) {
        emit_event(
            &self.app,
            serde_json::json!({ "kind": "mic", "phase": "partial", "owner": self.owner, "text": text }),
        );
    }
}

impl Drop for MicPhase {
    fn drop(&mut self) {
        self.say("idle");
    }
}

#[tauri::command(async)]
fn hear_once(
    app: AppHandle,
    lease: State<'_, MicLease>,
    owner: Option<String>,
    // Seconds to wait for a voice before giving up (`mic_no_voice`): a
    // conversation re-arming the microphone by itself sets it.
    patience: Option<u32>,
) -> Result<String, String> {
    let owner = owner.unwrap_or_else(|| "janela".into());
    {
        let mut current = lease.0.lock().unwrap();
        if let Some(holder) = current.as_deref() {
            return Err(format!("mic_busy:{holder}"));
        }
        *current = Some(owner.clone());
    }
    let _guard = MicGuard(&lease);
    let config = Config::load();
    // External dictation (FASE 8.3): STT is a commodity and the user may
    // prefer their own tool. Hark keeps the part nobody else has — the
    // targeting — and the HUD swaps the mic for a text field.
    if config.stt == "external" {
        return Err("mic_external".into());
    }
    // Clear the manual cut BEFORE anything slow, so an Esc pressed while
    // the model is still loading is not silently swallowed by a later
    // reset — and so the flag means "cut the capture I am about to start".
    let stop = mic_stop_flag();
    stop.store(false, std::sync::atomic::Ordering::SeqCst);
    let abort = mic_abort_flag();
    abort.store(false, std::sync::atomic::Ordering::SeqCst);
    let stt = match speech() {
        Speech::Ready(loaded) => loaded,
        // Codes, not prose: the window turns these into its own words.
        // Loading carries the size so the UI can explain the wait — on a
        // cold Intel Mac "loading" lasts long enough to read as broken.
        Speech::Loading => {
            let wanted = config.whisper_model_path();
            let size = wanted
                .file_name()
                .and_then(|f| f.to_str())
                .and_then(|name| {
                    hark_core::adapters::model_fetch::whisper_models()
                        .iter()
                        .find(|m| m.filename == name)
                })
                .map(|m| m.size_label);
            return Err(match size {
                Some(label) => format!("mic_loading:{label}"),
                None => "mic_loading".into(),
            });
        }
        Speech::Absent => return Err("mic_no_model".into()),
    };
    // Phase events let the UI say what the mic is DOING. The promise alone
    // can't: on CPU the transcription runs tens of seconds after the
    // capture ended, and "listening" the whole way read as frozen.
    let log = app.clone();
    let phase = MicPhase { app, owner };
    let tts = os_tts(&config);
    tts.beep(hark_core::ports::Cue::Listening);
    phase.say("capturing");
    let mic = CpalMic {
        stop,
        patience_secs: patience.map(|s| s as usize),
        ..CpalMic::default()
    };
    // The words are read WHILE they are said (app::live_text): a second
    // thread passes over the buffer the capture is filling, settles each
    // phrase a pause closes and shows the open one. When the capture
    // ends only the last phrase is left to read, so the wait after the
    // last word is one phrase long, not one recording long.
    use hark_core::app::live_text::LiveText;
    use std::sync::atomic::{AtomicBool, Ordering};
    let shared = std::sync::Mutex::new(Vec::<f32>::new());
    let capturing = AtomicBool::new(true);
    let pass_cut = std::sync::Arc::new(AtomicBool::new(false));
    let (ended, live) = std::thread::scope(|scope| {
        let worker = scope.spawn(|| {
            let mut live = LiveText::default();
            let mut seen = 0usize;
            while capturing.load(Ordering::SeqCst) {
                std::thread::sleep(std::time::Duration::from_millis(350));
                let snapshot = {
                    let all = shared.lock().unwrap_or_else(|e| e.into_inner());
                    if all.len() == seen {
                        continue;
                    }
                    all.clone()
                };
                seen = snapshot.len();
                let mut read = |audio: &[f32]| stt.transcribe_with_abort(audio, pass_cut.clone());
                if let Ok(Some(text)) = live.pass(&snapshot, &mic.vad, &mut read) {
                    phase.partial(&text);
                }
            }
            live
        });
        let ended = mic.record_into(&shared);
        // The capture is over: whatever pass is in flight is cut short,
        // and the last phrase is read once, below.
        capturing.store(false, Ordering::SeqCst);
        pass_cut.store(true, Ordering::SeqCst);
        (ended, worker.join())
    });
    let ended = ended.map_err(|e| e.to_string())?;
    let live = live.map_err(|_| "the live text reader stopped".to_string())?;
    let audio = shared.into_inner().unwrap_or_else(|e| e.into_inner());
    // One line per capture: "it kept listening" is the cap, "it cut me
    // off" is silence too soon, and the cut says how loud the room was.
    diag(
        &log,
        &format!(
            "mic: {:.1}s captured, ended by {}, voice over {:.3}",
            audio.len() as f64 / 16_000.0,
            ended.as_str(),
            hark_core::domain::vad::threshold_for(&audio, &mic.vad),
        ),
    );
    if abort.load(Ordering::SeqCst) {
        return Err("mic_aborted".into());
    }
    if ended == hark_core::adapters::cpal_audio::CaptureEnd::NoVoice {
        return Err("mic_no_voice".into());
    }
    tts.beep(hark_core::ports::Cue::Captured);
    phase.say("transcribing");
    let mut read = |stretch: &[f32]| stt.transcribe_with_abort(stretch, abort.clone());
    match live.finish(&audio, &mic.vad, &mut read) {
        Ok(Some(text)) => Ok(text),
        Ok(None) => Err("mic_aborted".into()),
        Err(e) => Err(e.to_string()),
    }
}

/// Spoken verdict on whatever is pending (confirm modal, picker, warning
/// actions). Pure passthrough to the domain grammar — the ONE place that
/// decides what "sim", "a segunda" or a rephrase mean.
#[tauri::command]
fn interpret_verdict(
    utterance: String,
    options: Option<Vec<String>>,
    actions: Option<Vec<(String, Vec<String>)>>,
) -> Result<serde_json::Value, String> {
    use hark_core::domain::verdict::Verdict;
    let options = options.unwrap_or_default();
    let option_refs: Vec<&str> = options.iter().map(String::as_str).collect();
    let actions = actions.unwrap_or_default();
    let phrase_refs: Vec<Vec<&str>> = actions
        .iter()
        .map(|(_, ps)| ps.iter().map(String::as_str).collect())
        .collect();
    let action_refs: Vec<(&str, &[&str])> = actions
        .iter()
        .zip(&phrase_refs)
        .map(|((id, _), ps)| (id.as_str(), ps.as_slice()))
        .collect();
    Ok(
        match hark_core::domain::verdict::interpret(&utterance, &option_refs, &action_refs) {
            Verdict::Confirm { always } => serde_json::json!({ "kind": "confirm", "always": always }),
            Verdict::Deny => serde_json::json!({ "kind": "deny" }),
            Verdict::Pick(i) => serde_json::json!({ "kind": "pick", "index": i }),
            Verdict::Action(id) => serde_json::json!({ "kind": "action", "id": id }),
            Verdict::Instruction(text) => {
                serde_json::json!({ "kind": "instruction", "text": text })
            }
            Verdict::Unknown => serde_json::json!({ "kind": "unknown" }),
        },
    )
}

/// Esc while the orb is red: cut the capture NOW and transcribe what was
/// already said (the VAD can be slow in a noisy room).
#[tauri::command]
fn hear_stop() {
    mic_stop_flag().store(true, std::sync::atomic::Ordering::SeqCst);
}

/// Esc once the words no longer matter: kill the in-flight `hear_once`
/// wherever it is. The stop flag rides along so a still-running capture
/// ends immediately instead of waiting out the VAD.
#[tauri::command]
fn hear_abort() {
    mic_abort_flag().store(true, std::sync::atomic::Ordering::SeqCst);
    mic_stop_flag().store(true, std::sync::atomic::Ordering::SeqCst);
}

#[derive(Serialize)]
struct ReplyOut {
    fala: String,
    detalhes: String,
    itens: Vec<String>,
    cost_usd: Option<f64>,
    model: Option<String>,
}

#[tauri::command(async)]
fn ask_text(
    app: AppHandle,
    question: String,
    images: Option<Vec<(String, String)>>,
    project_name: Option<String>,
    project_path: Option<String>,
    conversation: Option<String>,
) -> Result<ReplyOut, String> {
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let live = ClaudeAgentsCli {
        claude_bin: config.claude_bin_resolved(),
    };
    let runner = ask_runner(&config);
    // The UI's focused project scopes this question (click = context).
    let active_project = match (project_name, project_path) {
        (Some(name), Some(path)) => Some(hark_core::domain::project::Project { name, path }),
        _ => None,
    };
    let demands = gather_demands(&app, &config, &store);
    let mut deps = build_deps(&config, &mut store, &live, runner.as_ref(), active_project);
    deps.demands = demands;
    // Which of Início's conversations asks: its own turns are its memory.
    deps.conversation = conversation.filter(|c| !c.trim().is_empty());
    let images = images.unwrap_or_default();
    let result = ask_with_image(&question, &images, &mut deps, &mut |event| {
        if let ClaudeEvent::ToolUse { name, input } = event {
            if name != "StructuredOutput" {
                emit_event(
                    &app,
                    serde_json::json!({ "kind": "tool", "name": name, "input": input }),
                );
            }
        }
    })
    .map_err(|e| format!("{e:#}"))?;

    match VoiceReply::from_turn(&result) {
        Some(VoiceReply { fala, detalhes, itens, .. }) => Ok(ReplyOut {
            fala,
            detalhes,
            itens,
            cost_usd: result.cost_usd,
            model: result.model,
        }),
        None if !result.is_error => Ok(ReplyOut {
            fala: result.raw.clone(),
            detalhes: result.raw,
            itens: vec![],
            cost_usd: result.cost_usd,
            model: result.model,
        }),
        None => Err(result.raw),
    }
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum DispatchOut {
    /// Conversational worker is up; results arrive as events.
    Started {
        task_id: String,
        directives: hark_core::domain::directives::Directives,
    },
    Done {
        task_id: String,
        summary: String,
        cost_usd: Option<f64>,
    },
    Failed {
        task_id: String,
        summary: String,
        /// Even failed turns burn tokens; the UI shows it.
        cost_usd: Option<f64>,
    },
    Choice {
        candidates: Vec<Candidate>,
    },
    Busy {
        session_id: String,
    },
    NoMatch,
}

#[derive(Serialize)]
struct Candidate {
    session_id: String,
    title: String,
    last_ts: String,
}

/// Start a CONVERSATIONAL worker: plans the target like dispatch, spawns a
/// persistent claude process, streams rich events, and stays alive for
/// follow-up messages via worker_send. Returns as soon as it starts.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
fn worker_start(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    perms: State<'_, WorkerPermissions>,
    instruction: String,
    session_id: Option<String>,
    mode: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    fork: Option<bool>,
) -> Result<DispatchOut, String> {
    let fork = fork.unwrap_or(false);
    let config = Config::load();
    let planned = {
        let mut store =
            SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
        let agents = ClaudeAgentsCli {
            claude_bin: config.claude_bin_resolved(),
        };
        let mut deps = build_deps(&config, &mut store, &agents, &NoopRunner, None);
        plan(&mut deps, &instruction, session_id.as_deref()).map_err(|e| e.to_string())?
    };
    let planned = match planned {
        Plan::Ready(p) => {
            // Hark's own chat (its session, in the data dir) is reached
            // from Início, never resumed as a project chat: a second
            // worker on that session answered into the general thread
            // while the window showed an empty chat (12/11).
            let data_dir = config.data_dir().display().to_string();
            let gstate = state_file::load(&config.data_dir());
            let own = gstate.hark_chat_session.as_deref() == Some(p.session.session_id.as_str())
                || hark_core::domain::owner::is_machinery_cwd(p.session.cwd.as_deref(), &data_dir);
            if own && !fork {
                return Err(ui(
                    "esse chat é o do próprio Hark: fale com ele no Início",
                    "that chat is Hark's own: talk to it in Início",
                ));
            }
            p
        }
        Plan::NeedsChoice(candidates) => {
            return Ok(DispatchOut::Choice {
                candidates: candidates
                    .into_iter()
                    .map(|c| Candidate {
                        title: c
                            .title
                            .or(c.last_prompt)
                            .unwrap_or_else(|| c.session_id.clone()),
                        session_id: c.session_id,
                        last_ts: c.last_ts.unwrap_or_default(),
                    })
                    .collect(),
            })
        }
        // A fork never co-writes: the owner's session only SEEDS the new
        // one, so "busy" does not apply (FASE 8.4 — parallel work while a
        // human holds the original at a terminal).
        Plan::TargetBusy(s) if fork => hark_core::app::dispatch::Planned {
            workspace_root: s.cwd.clone().unwrap_or_default().into(),
            session: s,
        },
        Plan::TargetBusy(s) => {
            return Ok(DispatchOut::Busy {
                session_id: s.session_id,
            })
        }
        Plan::NoMatch => return Ok(DispatchOut::NoMatch),
    };

    let task_id = format!(
        "t-{}-{}",
        &planned.session.session_id[..6.min(planned.session.session_id.len())],
        Utc::now().format("%m%d%H%M%S")
    );
    let brief = format!(
        "# Hark dispatch {task_id}\n\n- session: {}\n- workspace: {}\n\n## Instruction\n\n{instruction}\n",
        planned.session.session_id,
        planned.workspace_root.display()
    );
    let _ = memory_files::write_brief(&planned.workspace_root, &task_id, &brief);
    update_registry_and_board(
        &config,
        &agent_for(&config, &planned.session.session_id),
        &task_id,
        &planned.workspace_root,
        Some(&planned.session.session_id),
        &instruction,
        WorkerStatus::Running,
    );

    // Mode precedence: spoken directive > window selector > config default.
    let mut directives = hark_core::domain::directives::parse(&instruction);
    directives.mode = directives
        .mode
        .or_else(|| mode.as_deref().and_then(hark_core::domain::directives::Mode::from_flag))
        .or_else(|| config.default_worker_mode());
    // Model precedence: spoken > window selector > router hint (FASE 8.6:
    // "investiga a causa raiz" routes UP by itself; never down).
    directives.model = directives.model.or(model.filter(|m| !m.is_empty()));
    if directives.model.is_none() {
        directives.model =
            hark_core::domain::intent::worker_model_hint(&instruction, &config.models());
    }
    // Effort precedence: spoken ("capricha") > window selector. Absent on
    // both sides means no --effort at all, which the CLI answers with its
    // own default — a real third state the selector can return to.
    directives.effort = directives.effort.or_else(|| {
        effort.as_deref().and_then(hark_core::domain::directives::Effort::from_flag)
    });
    let mut spawn = fresh_spawn(
        &config,
        planned.workspace_root.clone(),
        planned.session.session_id.clone(),
        instruction.clone(),
        directives.clone(),
    );
    spawn.fork = fork;
    let _ = &perms; // permissions are looked up via app.state in the reader
    start_worker(&app, &live, &task_id, spawn).map_err(|e| e.to_string())?;
    Ok(DispatchOut::Started {
        task_id,
        directives,
    })
}

/// Spawn a worker process for `task_id` and pump its output into the UI.
/// Used by the first dispatch and by every restart (directive change).
fn start_worker(
    app: &AppHandle,
    live: &State<'_, LiveWorkers>,
    task_id: &str,
    spec: SessionSpec,
) -> anyhow::Result<()> {
    start_worker_titled(app, live, task_id, spec, None)
}

/// Same, with an explicit human title — the light restart opens a FRESH
/// session (empty session_id) whose instruction is a local brief; deriving
/// the title from that brief would fork the board card.
fn start_worker_titled(
    app: &AppHandle,
    live: &State<'_, LiveWorkers>,
    task_id: &str,
    spec: SessionSpec,
    title: Option<String>,
) -> anyhow::Result<()> {
    let config_now = Config::load();
    let backend = backend_for(&config_now, &spec.agent);
    let (directives, floor_note) = directives_for(&config_now, &spec.agent, spec.directives.clone());
    if let Some(note) = floor_note {
        emit_event(app, serde_json::json!({ "kind": "status", "task_id": task_id, "text": note }));
    }
    if let Some(note) = backend.spawn_note(&spec) {
        emit_event(app, serde_json::json!({ "kind": "status", "task_id": task_id, "text": note }));
    }
    // The agent gets a recipe's script with the words that called it;
    // everything that keeps `spec` keeps what was typed.
    let wired = SessionSpec { directives, instruction: as_delivered(&spec.instruction), ..spec.clone() };
    let (session, rx) = backend.spawn(&wired)?;
    diag(
        app,
        &format!(
            "spawn agent={} task={} session={} fork={} cwd={} directives={:?}",
            wired.agent,
            task_id,
            if wired.session_id.is_empty() { "new" } else { wired.session_id.as_str() },
            wired.fork,
            wired.cwd.display(),
            wired.directives
        ),
    );
    let caps = backend.capabilities();
    // Which tool is the shell, for the production gate: the plugin's sheet.
    let shell_tools = caps.shell_tools.clone();
    remember_agent_sheet(app, &spec.agent, caps.clone());
    // An agent that leaves no file gets Hark's record: the search, the
    // viewer, the mirror and the brief then work for this session too.
    // The opening prompt is written now; the file opens at SessionStarted,
    // when the id is known (new, resumed or forked alike).
    let recorder = (!caps.history).then(|| {
        let rec = hark_core::adapters::recorder::Recorder::new(&config_now.data_dir(), &spec.agent, &spec.cwd);
        rec.user(&spec.instruction);
        std::sync::Arc::new(rec)
    });
    let generation = GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    live.0.lock().unwrap().insert(
        task_id.to_string(),
        std::sync::Arc::new(WorkerHandle {
            session,
            spec: spec.clone(),
            flags: spec.directives.clone(),
            generation,
            recorder: recorder.clone(),
        }),
    );

    // Reader loop: consume the backend's event stream, forward rich events
    // to the UI, route permission requests, keep going until it closes.
    let app2 = app.clone();
    let task2 = task_id.to_string();
    let workspace = spec.cwd.clone();
    let is_new_session = spec.session_id.is_empty();
    // The per-turn ceiling this chat runs under. Held HERE, from the
    // metered stream: the CLI's own flag counts the whole process, and in
    // a chat that meant "$2 for the conversation, then every message
    // fails" (25/09).
    let turn_cap = spec.limits.max_budget_usd.filter(|b| *b > 0.0);
    // Which backend runs this session, and how one logs in to it: the
    // auth card's runnable fix is the AGENT's, not always `claude /login`.
    let agent_id = spec.agent.clone();
    let login_hint = {
        use hark_core::domain::agents;
        let config = Config::load();
        agents::resolve(&agents::merge(&config.agents), &agent_id).and_then(|e| e.login_hint.clone())
    };
    // The human name of this work: the session's title for resumes, the
    // instruction for brand-new sessions. Travels inside events so any
    // window (the mother above all) can speak about it by name.
    let board_title = if task_id == HARK_CHAT_TASK {
        // The chat speaks and asks permissions under its OWN name.
        Config::load().assistant_name
    } else {
        title.unwrap_or_else(|| {
            worker_board_title(
                (!spec.session_id.is_empty()).then_some(spec.session_id.as_str()),
                &spec.instruction,
            )
        })
    };
    let mut current_session = spec.session_id.clone();
    // Last phase reported to the window. The CLI streams its status many
    // times a second; only the transitions are worth an event.
    let mut last_phase: Option<hark_agent::AgentPhase> = None;
    // Which eco tools this spawn runs with — every turn's ledger row
    // carries it, so the costs panel can compare real per-tool averages.
    let eco_outcome = eco_fingerprint(&spec.envs);
    // The opening instruction IS a turn in flight.
    app.state::<Outboxes>()
        .0
        .lock()
        .unwrap()
        .entry(task_id.to_string())
        .or_default()
        .start();
    std::thread::spawn(move || {
        use hark_core::adapters::recorder::now_iso as record_ts;
        use hark_core::domain::transcript::{Entry, Role};
        let config = Config::load();
        // Pages a tool is writing this turn: the tool_use names the file
        // before the tool runs, and a permission prompt can sit between
        // the two for minutes. The origin is attached once the result is
        // in, when the file is there (a 5 s retry used to give up first).
        let mut pending_pages: Vec<(hark_core::domain::artifact_links::Written, hark_core::domain::artifacts::Origin)> = Vec::new();
        // Where pages live, as of the file being written now: asked once
        // per file, not once per piece of it.
        let mut draft_homes: Option<(String, Vec<hark_core::domain::pages_home::Home>)> = None;
        for event in rx.iter() {
            match event {
                // A page while it is written (Claude Code only). The path
                // is only COMPARED with where pages live and the text only
                // goes to the window, which shows it in the frame a page
                // is shown in: nothing here opens, writes or runs anything
                // (SECURITY.md, "A page while it is written").
                ClaudeEvent::FileDraft { path, text, done } => {
                    if draft_homes.as_ref().is_none_or(|(of, _)| *of != path) {
                        draft_homes = Some((path.clone(), store_for(&config).homes()));
                    }
                    let homes = draft_homes.as_ref().map(|(_, homes)| homes.as_slice()).unwrap_or_default();
                    let root = artifacts_root(&config);
                    if let Some(page) = hark_core::domain::write_draft::page_draft(&path, &text, &root.to_string_lossy(), homes) {
                        emit_event(
                            &app2,
                            serde_json::json!({ "kind": "page_draft", "task_id": task2,
                                "space": page.space, "path": page.path, "text": page.text, "done": done }),
                        );
                    }
                }
                ClaudeEvent::SessionStarted { session_id, slash_commands, mcp_servers } => {
                    current_session = session_id.clone();
                    if let Some(rec) = &recorder {
                        rec.started(&current_session);
                    }
                    // The init event names the session's slash commands:
                    // remember them per workspace for the "/" palette.
                    if !slash_commands.is_empty() {
                        let reg = app2.state::<SlashRegistry>();
                        let mut map = reg.0.lock().unwrap();
                        map.insert(workspace.display().to_string(), slash_commands.clone());
                        map.insert(String::new(), slash_commands);
                    }
                    if task2 == HARK_CHAT_TASK {
                        // The mother's chat lives OFF the board and OFF the
                        // worker registry; only its session id persists so
                        // the next send resumes the same conversation.
                        let mut gstate = state_file::load(&config.data_dir());
                        if gstate.hark_chat_session.as_deref() != Some(session_id.as_str())
                            || gstate.hark_chat_agent.as_deref() != Some(agent_id.as_str())
                        {
                            gstate.hark_chat_session = Some(session_id.clone());
                            // The chat belongs to the backend that opened
                            // it; the next resume goes there.
                            gstate.hark_chat_agent = Some(agent_id.clone());
                            let _ = state_file::save(&config.data_dir(), &gstate);
                        }
                        emit_event(
                            &app2,
                            serde_json::json!({ "kind": "session_started",
                                "task_id": task2, "session_id": session_id, "mcp_servers": mcp_servers }),
                        );
                        continue;
                    }
                    if !is_new_session {
                        continue;
                    }
                    // A fresh session finally has an id: link registry+board.
                    let mut gstate = state_file::load(&config.data_dir());
                    if let Some(w) = gstate.workers.iter_mut().find(|w| w.task_id == task2) {
                        w.session_id = session_id.clone();
                    }
                    let _ = state_file::save(&config.data_dir(), &gstate);
                    use hark_core::ports::SessionStore;
                    if let Ok(mut store) = SqliteStore::open(&config.data_dir().join("index.db")) {
                        if let Ok(current) = store.board() {
                            let updates = [hark_core::domain::board::BoardUpdate {
                                titulo: board_title.clone(),
                                status: hark_core::domain::board::TaskStatus::Doing,
                                nota: None,
                                sessao: None,
                            }];
                            let merged = hark_core::domain::board::apply_updates(
                                current,
                                &updates,
                                &now_iso(),
                                Some(&workspace.display().to_string()),
                                Some(&session_id),
                            );
                            let _ = store.save_board(&merged);
                        }
                    }
                    emit_event(
                        &app2,
                        serde_json::json!({ "kind": "session_started",
                            "task_id": task2, "session_id": session_id, "mcp_servers": mcp_servers }),
                    );
                }
                ClaudeEvent::AssistantText(text) => {
                    if let Some(rec) = &recorder {
                        rec.entry(Entry { ts: record_ts(), role: Role::Assistant, text: text.clone(), tool: None, is_error: false });
                    }
                    emit_event(
                        &app2,
                        serde_json::json!({ "kind": "assistant_text", "task_id": task2, "text": text }),
                    )
                }
                ClaudeEvent::BackgroundDone { status, summary } => {
                    emit_event(&app2, serde_json::json!({ "kind": "background_done", "task_id": task2, "status": status, "summary": summary }));
                }
                ClaudeEvent::ToolUse { name, input } => {
                    if let Some(rec) = &recorder {
                        rec.entry(Entry { ts: record_ts(), role: Role::ToolUse, text: input.clone(), tool: Some(name.clone()), is_error: false });
                    }
                    // A command left running in the background: the session
                    // bar lists it until its notification comes back.
                    if name == "Bash" {
                        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&input) {
                            if v.get("run_in_background").and_then(|b| b.as_bool()) == Some(true) {
                                emit_event(&app2, serde_json::json!({ "kind": "background_started", "task_id": task2,
                                    "description": v.get("description").and_then(|d| d.as_str()).unwrap_or(""),
                                    "command": v.get("command").and_then(|c| c.as_str()).unwrap_or("") }));
                            }
                        }
                    }
                    // A page written inside the artifacts root learns the
                    // chat and task that wrote it once the tool has run.
                    // Inside a project that keeps its pages in itself, or
                    // in a space of the machine's root.
                    let root = artifacts_root(&config);
                    if let Some(page) = hark_core::domain::artifact_links::written_page(&name, &input, &root.to_string_lossy(), &store_for(&config).homes()) {
                        let origin = hark_core::domain::artifacts::Origin {
                            session_id: Some(current_session.clone()).filter(|s| !s.is_empty()),
                            task: Some(board_title.clone()),
                        };
                        pending_pages.push((page, origin));
                    }
                    // An APPROVED plan becomes the task's visible checklist.
                    if name == "ExitPlanMode" {
                        let plan = serde_json::from_str::<serde_json::Value>(&input)
                            .ok()
                            .and_then(|v| v.get("plan").and_then(|p| p.as_str()).map(String::from));
                        if let Some(plan) = plan {
                            let subs = hark_core::domain::board::plan_to_subtasks(&plan);
                            if !subs.is_empty() {
                                use hark_core::ports::SessionStore;
                                if let Ok(mut store) =
                                    SqliteStore::open(&config.data_dir().join("index.db"))
                                {
                                    if let Ok(mut tasks) = store.board() {
                                        if let Some(task) =
                                            tasks.iter_mut().find(|t| t.title == board_title)
                                        {
                                            task.subtasks = subs;
                                            task.updated_at = now_iso();
                                            let _ = store.save_board(&tasks);
                                        }
                                    }
                                }
                            }
                        }
                    }
                    emit_event(
                        &app2,
                        serde_json::json!({ "kind": "worker", "task_id": task2, "name": name, "input": input }),
                    )
                }
                ClaudeEvent::ToolResult { content, is_error } => {
                    if let Some(rec) = &recorder {
                        rec.entry(Entry { ts: record_ts(), role: Role::ToolResult, text: content.clone(), tool: None, is_error });
                    }
                    if !pending_pages.is_empty() {
                        attach_pending_pages(&app2, &task2, &config, &mut pending_pages, false);
                    }
                    emit_event(
                        &app2,
                        serde_json::json!({ "kind": "tool_result", "task_id": task2,
                            "content": content.chars().take(4000).collect::<String>(), "is_error": is_error }),
                    )
                }
                ClaudeEvent::PermissionRequest {
                    request_id,
                    tool_name,
                    input,
                } => {
                    app2.state::<WorkerPermissions>()
                        .0
                        .lock()
                        .unwrap()
                        .insert(request_id.clone(), task2.clone());
                    app2.state::<PermLog>().0.lock().unwrap().push((
                        request_id.clone(),
                        board_title.clone(),
                        tool_name.clone(),
                    ));
                    // The production gate: a flagged ask NEVER auto-resolves
                    // (standing rules, permissive windows) — a human answers.
                    let prod_risk = hark_core::domain::prodgate::check(&tool_name, &input, &shell_tools);
                    // A relaxed mode picked over a running turn: the process
                    // still asks, the window answers for it. Decided here,
                    // from what the process was started with, so it does not
                    // hang on window state that a rename or a reload loses.
                    let mode_relaxed = app2
                        .state::<LiveWorkers>()
                        .0
                        .lock()
                        .unwrap()
                        .get(&task2)
                        .is_some_and(|h| {
                            hark_core::domain::directives::window_answers(h.spec.directives.mode, h.flags.mode)
                        });
                    let _ = app2.emit(
                        "hark-permission",
                        serde_json::json!({
                            "request_id": request_id,
                            "task_id": task2,
                            "label": board_title,
                            "tool_name": tool_name,
                            "input": input,
                            "prod_risk": prod_risk,
                            "mode_relaxed": mode_relaxed,
                        }),
                    );
                    notify(&app2, hark_core::domain::notifications::Event::PermissionAsked {
                        task: board_title.clone(),
                        tool: tool_name.clone(),
                        project: None,
                    });
                }
                ClaudeEvent::Result(turn) => {
                    // The next turn starts from scratch: re-announce its
                    // first phase even if it matches this turn's last.
                    last_phase = None;
                    if !pending_pages.is_empty() {
                        attach_pending_pages(&app2, &task2, &config, &mut pending_pages, true);
                    }
                    if let Some(rec) = &recorder {
                        // The record's token history, one line per model;
                        // the dollars are the live ledger row's below.
                        for m in &turn.usage {
                            rec.usage(hark_core::domain::recorded::Usage {
                                ts: record_ts(),
                                model: m.model.clone(),
                                usage: hark_agent::TokenUsage { ..m.usage },
                                cost_usd: m.cost_usd,
                            });
                        }
                    }
                    // Turn done, worker stays alive for the next message.
                    update_worker_summary(&config, &task2, &turn.raw);
                    // The light model's name for this chat (chat_start) goes
                    // into the session's own history now that the file
                    // exists: the CLI's resume list shows it from here on.
                    let pending = app2.state::<PendingTitles>().0.lock().unwrap().remove(&task2);
                    if let Some(title) = pending.filter(|_| !current_session.is_empty()) {
                        let (app3, sid) = (app2.clone(), current_session.clone());
                        std::thread::spawn(move || {
                            match name_session(&Config::load(), &sid, &title, hark_agent::TitleSource::Generated) {
                                Ok(title) => emit_event(
                                    &app3,
                                    serde_json::json!({ "kind": "chat_renamed", "session_id": sid, "title": title }),
                                ),
                                Err(e) => diag(&app3, &format!("generated title not written: {e}")),
                            }
                        });
                    }
                    if task2 != HARK_CHAT_TASK {
                        // (the chat's cwd is the data dir — no .hark there)
                        let _ = memory_files::append_state(
                            &workspace,
                            &format!("- {} {task2} [turn] {}", now_iso(), turn.raw.chars().take(160).collect::<String>()),
                        );
                    }
                    let workspace_str = workspace.display().to_string();
                    record_live_spend(
                        &config,
                        hark_core::domain::spend::SpendKind::Worker,
                        &hark_core::domain::spend::SpendMeta {
                            task_id: Some(&task2),
                            session_id: (!current_session.is_empty())
                                .then_some(current_session.as_str()),
                            workspace: Some(&workspace_str),
                            outcome: Some(&eco_outcome),
                            ..Default::default()
                        },
                        &turn,
                    );
                    // Tokens SUM across models (the bill is one bill); how
                    // full the window is does NOT — see domain::spend.
                    let mut usage = hark_plugin_claude::stream::TokenUsage::default();
                    for m in &turn.usage {
                        usage.input += m.usage.input;
                        usage.output += m.usage.output;
                        usage.cache_read += m.usage.cache_read;
                        usage.cache_created += m.usage.cache_created;
                    }
                    // The last call's prompt when the backend read it (the
                    // turn's usage adds every call up), and the window it
                    // was measured against, so the reading can be checked
                    // instead of believed.
                    let context_pct = hark_core::domain::spend::turn_fill(&turn);
                    let context_window = hark_core::domain::spend::turn_window(&turn);
                    // A failed turn carries its CLASS, so the windows can
                    // act (auth → open a terminal with `claude` typed) and
                    // know it is fatal — the crash-resend must never replay
                    // a message into a session that cannot authenticate.
                    // The user pressed stop: the CLI reports that turn as an
                    // error, and it is not one. Taken here so the very next
                    // turn is judged on its own.
                    let stopped = app2
                        .state::<Interrupting>()
                        .0
                        .lock()
                        .unwrap()
                        .remove(&task2);
                    // A turn Hark cut for its ceiling: an error that names
                    // the numbers, whatever the CLI said about the stop.
                    let ceiling = app2.state::<CeilingHits>().0.lock().unwrap().remove(&task2);
                    let is_error = (turn.is_error && !stopped) || ceiling.is_some();
                    let error_code = if ceiling.is_some() {
                        Some("budget")
                    } else if !is_error {
                        None
                    } else if hark_plugin_claude::health::looks_unauthenticated(&turn.raw) {
                        Some("agent_auth")
                    } else if hark_plugin_claude::health::budget_stop(&turn.raw) {
                        // The CLI's own flag (one-shot runs): its result has
                        // no text at all, so the window names the ceiling.
                        Some("budget")
                    } else {
                        None
                    };
                    let budget_usd = ceiling.map(|(_, cap)| cap).or_else(|| {
                        (error_code == Some("budget"))
                            .then(|| config.spawn_limits_for(&workspace).max_budget_usd)
                            .flatten()
                    });
                    let spent_usd = ceiling.map(|(spent, _)| spent);
                    // A stop ends as `error_during_execution` with no text,
                    // and the parser names the subtype for real failures:
                    // a stop is not one, and never shows it as a reply.
                    let cut = stopped || ceiling.is_some();
                    let text = if cut && hark_plugin_claude::health::subtype_text(&turn.raw) {
                        ""
                    } else {
                        turn.raw.as_str()
                    };
                    emit_event(
                        &app2,
                        serde_json::json!({ "kind": "worker_turn", "task_id": task2,
                            "label": board_title,
                            "session_id": (!current_session.is_empty()).then_some(current_session.as_str()),
                            "agent": agent_id,
                            "login_hint": login_hint,
                            "error_code": error_code,
                            "budget_usd": budget_usd,
                            "spent_usd": spent_usd,
                            "text": text, "cost_usd": turn.cost_usd, "model": turn.model,
                            "is_error": is_error, "stopped": stopped,
                            "usage": { "input": usage.input, "output": usage.output,
                                       "cache_read": usage.cache_read, "cache_created": usage.cache_created },
                            "context_pct": context_pct,
                            "context_window": context_window }),
                    );
                    notify(&app2, hark_core::domain::notifications::Event::TurnEnded {
                        task: board_title.clone(),
                        session: (!current_session.is_empty()).then(|| current_session.clone()),
                        project: None,
                        text: text.to_string(),
                        is_error,
                    });
                    // ACP has no capability flag for cost: the sheet says
                    // "no" until an agent prices a turn, and this is where
                    // that is learned — once, then the catalog knows.
                    if turn.cost_usd.is_some() {
                        remember_agent_prices(&app2, &agent_id);
                    }
                    // The turn ended, so the queue moves: the message at
                    // the front becomes the next turn (or all of them as
                    // one, under `batch_messages`), and an empty queue is
                    // what puts the worker back to idle.
                    let next = {
                        let state = app2.state::<Outboxes>();
                        let mut map = state.0.lock().unwrap();
                        map.get_mut(&task2).and_then(|o| o.finish(config.batch_messages))
                    };
                    if let Some(msg) = next {
                        let id = msg.id.clone();
                        match deliver(&app2, &task2, msg) {
                            Ok(_) => emit_event(
                                &app2,
                                serde_json::json!({ "kind": "queued_sent",
                                    "task_id": task2, "id": id }),
                            ),
                            Err(why) => emit_event(
                                &app2,
                                serde_json::json!({ "kind": "queued_failed",
                                    "task_id": task2, "id": id, "why": why }),
                            ),
                        }
                    }
                }
                ClaudeEvent::Spend(spend) => {
                    emit_event(
                        &app2,
                        serde_json::json!({ "kind": "worker_spend", "task_id": task2,
                            "label": board_title, "calls": spend.calls,
                            "usage": { "input": spend.usage.input, "output": spend.usage.output,
                                       "cache_read": spend.usage.cache_read,
                                       "cache_created": spend.usage.cache_created },
                            "cost_usd": spend.cost_usd }),
                    );
                    // Past the ceiling the turn is cut between calls — the
                    // call in flight is already paid for, so the overshoot
                    // is at most one call. Once per turn, and never on a
                    // chat whose ceiling the user lifted.
                    if let (Some(cap), Some(spent)) = (turn_cap, spend.cost_usd) {
                        let lifted = app2.state::<LiftedCaps>().0.lock().unwrap().contains(&task2);
                        let first = spent > cap
                            && !lifted
                            && !app2.state::<CeilingHits>().0.lock().unwrap().contains_key(&task2);
                        if first {
                            app2.state::<CeilingHits>().0.lock().unwrap().insert(task2.clone(), (spent, cap));
                            let handle = app2.state::<LiveWorkers>().0.lock().unwrap().get(&task2).cloned();
                            if let Some(handle) = handle {
                                let _ = handle.session.interrupt();
                            }
                        }
                    }
                }
                ClaudeEvent::RateLimit(info) => {
                    if !info.windows.is_empty() {
                        let line = hark_plugin_claude::statusline::StatusLine {
                            limits: info
                                .windows
                                .iter()
                                .map(|w| hark_plugin_claude::statusline::LimitWindow {
                                    key: w.kind.clone(),
                                    used: w.utilization,
                                    resets_at: w.resets_at.map(|t| t.to_string()),
                                })
                                .collect(),
                            ..Default::default()
                        };
                        *app2.state::<LiveLimits>().0.lock().unwrap() = Some((std::time::Instant::now(), line));
                    }
                    emit_event(
                        &app2,
                        serde_json::json!({ "kind": "rate_limit", "status": info.status,
                            "resets_at": info.resets_at, "limit_kind": info.kind, "windows": info.windows }),
                    )
                }
                // What the agent is doing while it is quiet. A turn spends
                // most of a minute here — reasoning, or waiting on the API
                // — and the window used to show nothing at all until the
                // first finished block arrived.
                ClaudeEvent::Status(phase) if last_phase != Some(phase) => {
                    last_phase = Some(phase);
                    emit_event(
                        &app2,
                        serde_json::json!({ "kind": "phase",
                            "task_id": task2, "phase": phase }),
                    );
                }
                _ => {}
            }
        }
        // Only report the exit if nobody restarted this task meanwhile:
        // each spawn stamps a generation; this thread reports only its own.
        let handle = app2.state::<LiveWorkers>().0.lock().unwrap().get(&task2).cloned();
        let restarted = handle.as_ref().is_some_and(|h| h.generation != generation);
        if !restarted {
            // Why it died travels with the event: exit code + the CLI's
            // final words on stderr. "encerrado" alone was unactionable.
            let (exit_code, stderr_tail) = handle
                .as_ref()
                .map(|h| h.session.exit_report())
                .unwrap_or((None, String::new()));
            let reason: String = stderr_tail.chars().rev().take(300).collect::<Vec<_>>()
                .into_iter().rev().collect();
            // Classify the death so the windows can refuse a doomed
            // resend: an unauthenticated worker dies again identically.
            let reason = if hark_plugin_claude::health::looks_unauthenticated(&reason) {
                format!("agent_auth: {}", reason.trim())
            } else {
                reason.trim().to_string()
            };
            emit_event(
                &app2,
                serde_json::json!({ "kind": "worker_exit", "task_id": task2,
                    "exit_code": exit_code,
                    "reason": (!reason.is_empty()).then_some(reason.as_str()) }),
            );
            let gone = app2.state::<LiveWorkers>().0.lock().unwrap().remove(&task2);
            release_session(gone.as_ref().map(|h| h.spec.session_id.as_str()), &task2);
            // Whatever was still waiting will never be sent by this
            // worker. The window has to say so on the messages themselves
            // — text you typed does not get to disappear quietly.
            let orphaned = app2
                .state::<Outboxes>()
                .0
                .lock()
                .unwrap()
                .remove(&task2)
                .map(|o| o.held().iter().map(|h| h.id.clone()).collect::<Vec<_>>())
                .unwrap_or_default();
            for id in orphaned {
                emit_event(
                    &app2,
                    serde_json::json!({ "kind": "queued_failed", "task_id": task2,
                        "id": id, "why": "a thread encerrou antes de enviar" }),
                );
            }
        }
    });

    Ok(())
}

/// Board title for a worker. A resumed session already HAS a name — the
/// words the user opened it with — and the instruction that reached it is
/// a terrible title, especially when dictated ("tinha um chat aberto de…").
/// Only a brand-new session falls back to the instruction.
/// A short name for a new chat, from the light model, or None to keep the
/// instruction's own head. Only for messages that read as sentences.
fn chat_title(config: &Config, instruction: &str) -> Option<String> {
    use hark_core::domain::title;
    if !title::needs_title(instruction) {
        return None;
    }
    let runner = ask_runner(config);
    let prompt = title::prompt(instruction);
    let request = hark_core::ports::TurnRequest {
        prompt: &prompt,
        images: &[],
        model: &config.models().light,
        system_prompt: "Você nomeia chats de trabalho. Responda só o JSON pedido.",
        schema: title::SCHEMA,
        effort: "low",
    };
    let turn = runner.ask(&request, &mut |_| {}).ok()?;
    record_live_spend(
        config,
        hark_core::domain::spend::SpendKind::Gate,
        &hark_core::domain::spend::SpendMeta { label: Some("título do chat"), outcome: Some("title"), ..Default::default() },
        &turn,
    );
    title::clean(&turn.raw)
}

fn worker_board_title(session_id: Option<&str>, instruction: &str) -> String {
    let from_session = session_id.filter(|s| !s.is_empty()).and_then(|id| {
        let config = Config::load();
        let store = SqliteStore::open(&config.data_dir().join("index.db")).ok()?;
        session_summary(&store, id).map(|s| session_label(&s))
    });
    from_session.unwrap_or_else(|| instruction.chars().take(60).collect())
}

fn update_registry_and_board(
    config: &Config,
    // Registry id of the backend that ran it ("claude" today).
    agent_id: &str,
    task_id: &str,
    workspace_root: &std::path::Path,
    session_id: Option<&str>,
    instruction: &str,
    status: WorkerStatus,
) {
    let mut gstate = state_file::load(&config.data_dir());
    gstate.workers.push(WorkerRecord {
        // The backend that actually ran it; the registry keys on this id.
        agent: agent_id.to_string(),
        task_id: task_id.to_string(),
        context: String::new(),
        workspace: workspace_root.display().to_string(),
        session_id: session_id.unwrap_or_default().to_string(),
        status,
        started_at: now_iso(),
        summary: instruction.chars().take(120).collect(),
        lineage: Vec::new(),
    });
    let _ = state_file::save(&config.data_dir(), &gstate);

    use hark_core::ports::SessionStore;
    if let Ok(mut store) = SqliteStore::open(&config.data_dir().join("index.db")) {
        if let Ok(current) = store.board() {
            let updates = [hark_core::domain::board::BoardUpdate {
                titulo: worker_board_title(session_id, instruction),
                status: hark_core::domain::board::TaskStatus::Doing,
                nota: Some(ui("worker conversacional ativo", "conversational worker running")),
                sessao: None,
            }];
            let merged = hark_core::domain::board::apply_updates(
                current,
                &updates,
                &now_iso(),
                Some(&workspace_root.display().to_string()),
                session_id,
            );
            let _ = store.save_board(&merged);
        }
    }
}

/// Brand-new chat (fresh Claude Code session) inside a project directory.
/// No plan/resume: the session id arrives via `SessionStarted` and is then
/// linked to the board task and registry.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
fn chat_start(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    project_path: String,
    instruction: String,
    mode: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    agent: Option<String>,
) -> Result<DispatchOut, String> {
    let config = Config::load();
    let root = std::path::PathBuf::from(hark_core::config::expand_home(&project_path));
    if !root.is_dir() {
        return Err(ui(&format!("diretório não existe: {}", root.display()), &format!("directory does not exist: {}", root.display())));
    }
    // "abre um chat gemini no hark": a named agent opens the chat when it
    // is usable here; refused by name otherwise, never a quiet fallback.
    let agent = match agent.filter(|a| !a.is_empty()) {
        Some(id) => usable_agent_named(&config, &id)
            .ok_or_else(|| ui(&format!("{id} não está pronto nesta máquina — instalado e ligado no catálogo?"), &format!("{id} is not ready on this machine — installed and enabled in the catalog?")))?,
        None => agent_for(&config, ""),
    };
    let task_id = format!("n-{}", Utc::now().format("%m%d%H%M%S"));
    // The chat's name: the light model writes a short one from the first
    // message when the message is a sentence (the first sixty characters
    // of "gerei um artefato hark://…" are not a name). A failed or empty
    // answer keeps the old rule; the cost lands in the ledger as a gate.
    let title = chat_title(&config, &instruction);
    if let Some(name) = &title {
        app.state::<PendingTitles>().0.lock().unwrap().insert(task_id.clone(), name.clone());
    }
    update_registry_and_board(
        &config,
        &agent,
        &task_id,
        &root,
        None,
        &title.clone().unwrap_or_else(|| instruction.clone()),
        WorkerStatus::Running,
    );

    // Mode precedence: spoken directive > window selector > config default.
    let mut directives = hark_core::domain::directives::parse(&instruction);
    directives.mode = directives
        .mode
        .or_else(|| mode.as_deref().and_then(hark_core::domain::directives::Mode::from_flag))
        .or_else(|| config.default_worker_mode());
    directives.model = directives.model.or(model.filter(|m| !m.is_empty()));
    directives.effort = directives.effort.or_else(|| {
        effort.as_deref().and_then(hark_core::domain::directives::Effort::from_flag)
    });
    let spawn = SessionSpec { agent, ..fresh_spawn(&config, root, String::new(), instruction, directives.clone()) };
    start_worker(&app, &live, &task_id, spawn).map_err(|e| e.to_string())?;
    Ok(DispatchOut::Started { task_id, directives })
}

/// Persist one live turn into the spend ledger. Failures never break the
/// flow: the ledger is bookkeeping, not the critical path.
fn record_live_spend(
    config: &Config,
    kind: hark_core::domain::spend::SpendKind,
    meta: &hark_core::domain::spend::SpendMeta,
    turn: &hark_plugin_claude::stream::TurnResult,
) {
    use hark_core::ports::SpendLedger;
    let rows = hark_core::domain::spend::rows_from_turn(&now_iso(), kind, meta, turn);
    if rows.is_empty() {
        return;
    }
    if let Ok(mut store) = SqliteStore::open(&config.data_dir().join("index.db")) {
        let _ = store.record_spend(&rows);
    }
}

fn update_worker_summary(config: &Config, task_id: &str, summary: &str) {
    let mut gstate = state_file::load(&config.data_dir());
    if let Some(record) = gstate.workers.iter_mut().find(|w| w.task_id == task_id) {
        record.summary = summary.chars().take(200).collect();
    }
    let _ = state_file::save(&config.data_dir(), &gstate);
}

/// Follow-up message into a live worker. If the message carries session
/// directives ("planeja isso", "usa o opus", "capricha"), the worker is
/// restarted on the SAME session with the new flags, so the conversation
/// continues with the requested mode/effort/model.
#[tauri::command(async)]
fn worker_send(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    task_id: String,
    text: String,
    images: Option<Vec<(String, String)>>,
    msg_id: Option<String>,
) -> Result<WorkerSendOut, String> {
    let handle = live
        .0
        .lock()
        .unwrap()
        .get(&task_id)
        .cloned()
        .ok_or_else(|| ui("worker não está mais ativo", "worker is no longer running"))?;

    let msg = hark_core::domain::outbox::Held {
        // The window names its own bubble: the id it pushed and the id in
        // the outbox have to be the SAME string, or "send now" would be
        // pointing at a message nobody can find.
        id: msg_id.unwrap_or_else(next_held_id),
        text,
        images: images.unwrap_or_default(),
    };
    let held_id = msg.id.clone();
    let offer = {
        let state = app.state::<Outboxes>();
        let mut map = state.0.lock().unwrap();
        map.entry(task_id.clone()).or_default().offer(msg)
    };
    match offer {
        hark_core::domain::outbox::Offer::Held => Ok(WorkerSendOut {
            directives: handle.spec.directives.clone(),
            queued: Some(held_id),
        }),
        hark_core::domain::outbox::Offer::SendNow(msg) => Ok(WorkerSendOut {
            directives: deliver(&app, &task_id, msg)?,
            queued: None,
        }),
    }
}

/// What the window needs back from a send: the directives now in force,
/// and — when the worker was busy — the name of the message it is holding,
/// so the chat can show that bubble as waiting and act on it later.
#[derive(serde::Serialize)]
pub(crate) struct WorkerSendOut {
    directives: hark_core::domain::directives::Directives,
    queued: Option<String>,
}

/// The one way a message reaches a worker, whether it was sent just now or
/// waited its turn in the outbox. Spoken directives are read HERE, at
/// delivery: "modo bypass" typed behind a running turn has to take effect
/// when it actually runs, not when it was typed.
fn deliver(
    app: &AppHandle,
    task_id: &str,
    msg: hark_core::domain::outbox::Held,
) -> Result<hark_core::domain::directives::Directives, String> {
    let live = app.state::<LiveWorkers>();
    let handle = live
        .0
        .lock()
        .unwrap()
        .get(task_id)
        .cloned()
        .ok_or_else(|| ui("worker não está mais ativo", "worker is no longer running"))?;

    let asked = hark_core::domain::directives::parse(&msg.text);
    let mut next = handle.spec.directives.clone();
    if asked.mode.is_some() {
        next.mode = asked.mode;
    }
    if asked.effort.is_some() {
        next.effort = asked.effort;
    }
    if asked.model.is_some() {
        next.model = asked.model.clone();
    }

    if next == handle.spec.directives {
        if let Some(rec) = &handle.recorder {
            rec.user(&msg.text);
        }
        handle.session.send_text(&as_delivered(&msg.text), &msg.images).map_err(|e| e.to_string())?;
        return Ok(next);
    }

    // Directive changed: only a fresh process can carry new CLI flags.
    emit_event(
        app,
        serde_json::json!({ "kind": "status",
            "text": ui(&format!("reabrindo a thread com {}", describe(&next)), &format!("reopening the thread with {}", describe(&next))) }),
    );
    handle.session.shutdown();
    // Limits carry over from the original spec (`..clone()`).
    let spec = SessionSpec {
        instruction: msg.text,
        directives: next.clone(),
        ..handle.spec.clone()
    };
    start_worker(app, &live, task_id, spec).map_err(|e| e.to_string())?;
    Ok(next)
}

/// The mother's persistent work chat: one task id, off the board, off the
/// worker registry. Its session id lives in the global state so the chat
/// survives app restarts.
const HARK_CHAT_TASK: &str = "hark-chat";

/// Tasks whose current turn the user just stopped.
///
/// An interrupted turn comes back from the CLI as `is_error: true` with
/// cost 0 (measured — docs/FINDINGS.md). Without this the window would
/// report the user's own stop as a failure and fail the card. Set by
/// `worker_interrupt`, taken by the turn that follows it.
#[derive(Default)]
pub(crate) struct Interrupting(pub(crate) Mutex<std::collections::HashSet<String>>);

/// The app's own log on disk (scrubbed as written): what a bug report
/// carries, and what a developer reads when a window "just died".
pub(crate) struct Diag(pub(crate) hark_core::adapters::diag_log::DiagLog);

/// Chats whose per-turn ceiling the user lifted ("continuar sem teto
/// neste chat"): task ids, for the life of the process. The config is
/// untouched — the next chat starts capped again.
#[derive(Default)]
pub(crate) struct LiftedCaps(pub(crate) Mutex<std::collections::HashSet<String>>);

/// Turns Hark cut for their ceiling, awaiting their result: task id →
/// (spent so far, the ceiling). The result reads it once and clears it.
#[derive(Default)]
pub(crate) struct CeilingHits(pub(crate) Mutex<HashMap<String, (f64, f64)>>);

/// Names the light model wrote for brand-new chats, waiting for the
/// session to have a file on disk: task id → title. The first turn's
/// result writes it into the session's history and clears it.
#[derive(Default)]
pub(crate) struct PendingTitles(pub(crate) Mutex<HashMap<String, String>>);

/// What each worker is holding: the turn it is running, and the messages
/// you typed while it ran (`domain::outbox`).
///
/// Writing to the CLI's stdin mid-turn also queues, but into a queue you
/// cannot see, reorder or empty. Holding them here is what lets the chat
/// show a message as WAITING, let you push one ahead of the running turn,
/// and let you take one back.
///
/// `batch_messages = true` only changes how the queue drains: everything
/// at once as a single turn, instead of one turn per message.
#[derive(Default)]
pub(crate) struct Outboxes(pub(crate) Mutex<HashMap<String, hark_core::domain::outbox::Outbox>>);

/// Held messages need a name the window can point at later.
static HELD_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
fn next_held_id() -> String {
    format!("held-{}", HELD_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

/// Tick/untick one step of a task's plan checklist.
#[tauri::command]
fn board_subtask_toggle(title: String, index: usize, done: bool) -> Result<(), String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let mut tasks = store.board().map_err(|e| e.to_string())?;
    let task = tasks
        .iter_mut()
        .find(|t| t.title == title)
        .ok_or_else(|| ui("task não está no quadro", "task is not on the board"))?;
    let sub = task.subtasks.get_mut(index).ok_or("passo fora do checklist")?;
    sub.done = done;
    task.updated_at = now_iso();
    store.save_board(&tasks).map_err(|e| e.to_string())
}

/// Per-worker eco-tool env vars from what the machine has + `[assist]`.
/// The ONE way to build a fresh worker spawn. Everything config-derived
/// (binary path, hard caps, eco envs) comes from here, so the four spawn
/// paths can never drift apart again; restarts derive from the original
/// spawn with `..clone()` and inherit the same pieces.
fn fresh_spawn(
    config: &Config,
    cwd: std::path::PathBuf,
    session_id: String,
    instruction: String,
    directives: hark_core::domain::directives::Directives,
) -> SessionSpec {
    SessionSpec {
        agent: agent_for(config, &session_id),
        // The project's own ceiling when configured — the cap follows the
        // workspace the worker actually runs in (FASE 8.6).
        limits: config.spawn_limits_for(&cwd),
        envs: with_project_pages(config, &cwd, worker_envs(config)),
        // Pages are written without a prompt, and the skill under the root
        // loads; nothing else of ~/.hark is granted.
        extra_dirs: vec![artifacts_root(config)],
        cwd,
        session_id,
        instruction,
        directives,
        fork: false,
    }
}

/// The lines a brief carries about a task's pages, across every space:
/// title and place only (the body rides only when the page is the scope).
fn task_pages_block(config: &Config, task: &str) -> String {
    let store = store_for(config);
    let Ok(spaces) = store.spaces() else {
        return String::new();
    };
    let mut out = String::new();
    for space in spaces {
        let Ok(tree) = hark_core::app::artifacts::load(&store, &space, &now_iso()) else {
            continue;
        };
        let pages: Vec<_> = hark_core::domain::artifact_links::linked_to_task(&tree, task)
            .into_iter()
            .map(|n| (n, tree.breadcrumb(&n.id)))
            .collect();
        let dir = store.folder(&space).map(|d| d.to_string_lossy().to_string()).unwrap_or_default();
        out.push_str(&hark_core::domain::artifact_links::pages_block(&pages, &space, &dir));
    }
    out
}

/// A brief with the task's pages after it, when it has any.
fn with_task_pages(config: &Config, task: &str, brief: String) -> String {
    let pages = task_pages_block(config, task);
    if pages.is_empty() {
        brief
    } else {
        format!("{brief}\n\n{pages}")
    }
}

pub(crate) fn worker_envs(config: &Config) -> Vec<(String, String)> {
    let settings = std::fs::read_to_string(hark_core::config::expand_home("~/.claude/settings.json"))
        .unwrap_or_default();
    let status = hark_plugin_claude::eco::detect(&settings);
    let mut envs = hark_plugin_claude::eco::eco_envs(
        status,
        config.assist.ponytail.as_deref(),
        config.assist.caveman.as_deref(),
        config.assist.tokensave.as_deref(),
    );
    // Where the agent files a page when asked for one (the artifacts
    // skill reads it): `<root>/<space>/<page>`.
    envs.push(("HARK_ARTIFACTS_DIR".into(), artifacts_root(config).to_string_lossy().to_string()));
    // The language the window speaks, for the notes a plugin writes into
    // the chat on its own (the untrusted-folder note).
    envs.push(("HARK_UI_LANGUAGE".into(), config.lang().pick("pt", "en").to_string()));
    envs
}

/// `~/.hark/artifacts`: every space is a folder under it.
/// A line the screen will show, in the interface language. The window
/// translates what it says itself; this is for what the shell says —
/// errors and status lines — so the English screen is English all the
/// way down.
fn ui(pt: &str, en: &str) -> String {
    Config::load().lang().pick(pt, en).to_string()
}

fn artifacts_root(config: &Config) -> std::path::PathBuf {
    config.data_dir().join("artifacts")
}

/// Hark's recipes and the person's (`<data dir>/recipes/*.md`), as one
/// list by command. Read from the disk each time: a file saved a second
/// ago is a command now.
fn recipes_for(config: &Config) -> (Vec<hark_core::domain::recipes::Recipe>, Vec<(String, String)>) {
    use hark_core::domain::{lang::Lang, recipes};
    let (mine, errors) = hark_core::adapters::recipes_fs::load(&config.data_dir().join("recipes"));
    (recipes::merge(recipes::builtin(config.lang() == Lang::En), mine), errors)
}

/// A message as the agent gets it: one that calls a recipe carries the
/// recipe's script (`domain::recipes::wire`). Applied where a message is
/// handed to an agent and nowhere before: titles, the outbox, spoken
/// directives and Hark's record all read what the person typed.
fn as_delivered(text: &str) -> String {
    hark_core::domain::recipes::wire(text, &recipes_for(&Config::load()).0)
}

#[derive(serde::Serialize)]
pub(crate) struct RecipesOut {
    recipes: Vec<hark_core::domain::recipes::Recipe>,
    /// Files in the folder that are not a recipe: (file, why).
    errors: Vec<(String, String)>,
    /// Where a person's recipes live.
    folder: String,
}

/// The commands that carry a script, for the composer's `/` list and the
/// form a recipe asks before it is sent.
#[tauri::command]
fn recipes_list() -> RecipesOut {
    let config = Config::load();
    let (recipes, errors) = recipes_for(&config);
    RecipesOut { recipes, errors, folder: config.data_dir().join("recipes").to_string_lossy().to_string() }
}

/// Every space, each where it lives: a project that has a `docs/hark`
/// of its own keeps its pages there, the rest in the machine's root
/// (`domain::pages_home`). Read from the disk each time: the folder
/// appearing in a pull, or by "move to the repository", is all it takes.
fn store_for(config: &Config) -> FsArtifacts {
    let projects: Vec<(String, std::path::PathBuf)> = load_projects(config)
        .into_iter()
        .map(|p| (p.name, std::path::PathBuf::from(hark_core::config::expand_home(&p.path))))
        .collect();
    FsArtifacts::with_projects(artifacts_root(config), &projects)
}

fn artifact_store() -> FsArtifacts {
    store_for(&Config::load())
}

/// The worker's environment, plus where the pages of the project it runs
/// in go when that project keeps them in itself: the skill reads
/// `HARK_PROJECT_PAGES_DIR` and writes there instead of the root.
fn with_project_pages(config: &Config, cwd: &std::path::Path, mut envs: Vec<(String, String)>) -> Vec<(String, String)> {
    let homes = store_for(config).homes();
    if let Some(home) = hark_core::domain::pages_home::home_of(&cwd.to_string_lossy(), &homes) {
        envs.push(("HARK_PROJECT_PAGES_DIR".into(), home.dir.clone()));
    }
    envs
}

/// The list of the day (domain::demands): the board, the titles whose
/// permission still waits for an answer, every page of every space, and
/// the person's requests. Local, zero tokens.
fn gather_demands(
    app: &AppHandle,
    config: &Config,
    store: &dyn hark_core::ports::SessionStore,
) -> Vec<hark_core::domain::demands::Demand> {
    let board = store.board().unwrap_or_default();
    let pending: std::collections::HashSet<String> =
        app.state::<Pending>().0.lock().unwrap().keys().cloned().collect();
    let waiting: Vec<String> = app
        .state::<PermLog>()
        .0
        .lock()
        .unwrap()
        .iter()
        .filter(|(id, _, _)| pending.contains(id))
        .map(|(_, title, _)| title.clone())
        .collect();
    let waiting_refs: Vec<&str> = waiting.iter().map(String::as_str).collect();
    let arts = artifact_store();
    let now = now_iso();
    let mut pages = Vec::new();
    for space in arts.spaces().unwrap_or_default() {
        if let Ok(tree) = hark_core::app::artifacts::load(&arts, &space, &now) {
            pages.extend(tree.nodes.into_iter().map(|n| (space.clone(), n)));
        }
    }
    let requests = store.requests().unwrap_or_default();
    let sessions = hark_core::app::ask::chats_of_the_day(store, &config.data_dir()).unwrap_or_default();
    let local = hark_core::chrono::Local::now().fixed_offset();
    hark_core::domain::demands::collect(&board, &waiting_refs, &pages, &requests, &sessions, local, config.lang())
}

/// One event behind the bell: worded, stored, announced to the windows.
/// The bell is the only interruption (decision 6, inicio-e-code).
fn notify(app: &AppHandle, event: hark_core::domain::notifications::Event) {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let Ok(mut store) = SqliteStore::open(&config.data_dir().join("index.db")) else { return };
    let mut event = event;
    // A chat's project is its board card's workspace: the colour it wears.
    if let hark_core::domain::notifications::Event::TurnEnded { task, project, .. }
    | hark_core::domain::notifications::Event::PermissionAsked { task, project, .. } = &mut event
    {
        if project.is_none() {
            *project = store.board().unwrap_or_default().into_iter().find(|t| t.title == *task).and_then(|t| t.workspace);
        }
    }
    let n = hark_core::domain::notifications::from_event(&event, &now_iso(), config.lang());
    let mut all = store.notifications().unwrap_or_default();
    all.push(n.clone());
    let _ = store.save_notifications(&all);
    emit_event(app, serde_json::json!({ "kind": "notification", "notification": n }));
}

#[derive(Serialize)]
struct NotificationsOut {
    /// What the panel shows: unread always, read for ten minutes.
    rows: Vec<hark_core::domain::notifications::Notification>,
    groups: Vec<hark_core::domain::notifications::Group>,
}

#[tauri::command]
fn notifications() -> Result<NotificationsOut, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let store = SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let all = store.notifications().map_err(|e| e.to_string())?;
    let rows: Vec<_> = hark_core::domain::notifications::visible(&all, &now_iso()).into_iter().cloned().collect();
    let groups = hark_core::domain::notifications::group(&rows);
    Ok(NotificationsOut { rows, groups })
}

/// "Ver anteriores": the rows older than `before` (ISO), newest first.
#[tauri::command]
fn notifications_history(before: Option<String>, n: Option<usize>) -> Result<Vec<hark_core::domain::notifications::Notification>, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let store = SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let mut all = store.notifications().map_err(|e| e.to_string())?;
    all.retain(|x| before.as_deref().is_none_or(|b| x.at.as_str() < b));
    all.sort_by(|a, b| b.at.cmp(&a.at));
    all.truncate(n.unwrap_or(30));
    Ok(all)
}

fn with_notifications(app: &AppHandle, f: impl FnOnce(&mut Vec<hark_core::domain::notifications::Notification>, &str)) -> Result<(), String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let mut store = SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let mut all = store.notifications().map_err(|e| e.to_string())?;
    f(&mut all, &now_iso());
    store.save_notifications(&all).map_err(|e| e.to_string())?;
    emit_event(app, serde_json::json!({ "kind": "notifications_changed" }));
    Ok(())
}

/// Seen in the panel: read.
#[tauri::command]
fn notifications_read(app: AppHandle, ids: Vec<String>) -> Result<(), String> {
    with_notifications(&app, |all, now| hark_core::domain::notifications::mark_read(all, &ids, now))
}

/// Opening a chat reads everything about it, on the spot.
#[tauri::command]
fn notifications_read_chat(app: AppHandle, title: String) -> Result<(), String> {
    with_notifications(&app, |all, now| hark_core::domain::notifications::mark_read_on_open(all, &title, now))
}

#[tauri::command]
fn notifications_read_all(app: AppHandle) -> Result<(), String> {
    with_notifications(&app, |all, now| {
        let ids: Vec<String> = all.iter().filter(|n| n.read_at.is_none()).map(|n| n.id.clone()).collect();
        hark_core::domain::notifications::mark_read(all, &ids, now)
    })
}

/// Criar › the folders the CLI worked in that are no project of Hark's
/// yet, biggest first. Only under `history = "all"`; folders that no
/// longer exist stay out.
#[tauri::command(async)]
fn cli_folders() -> Result<Vec<hark_core::domain::project::Folder>, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    if config.claude_history() != hark_core::config::HistoryMode::All {
        return Ok(Vec::new());
    }
    let mut store = SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    refresh_histories(&config, &mut store);
    let data_dir = config.data_dir().to_string_lossy().to_string();
    let all = store.sessions_since("0").map_err(|e| e.to_string())?;
    let sessions: Vec<(Option<&str>, Option<&str>)> = all
        .iter()
        .filter(|s| !hark_core::domain::owner::is_machinery_cwd(s.cwd.as_deref(), &data_dir))
        .map(|s| (s.cwd.as_deref(), s.last_ts.as_deref()))
        .collect();
    let projects = load_projects(&config);
    Ok(hark_core::domain::project::folders_outside(&sessions, &projects)
        .into_iter()
        .filter(|f| !f.path.is_empty() && std::path::Path::new(&f.path).is_dir())
        .collect())
}

/// "Foca no billing" / "volta": the words that move Hark's attention.
#[tauri::command]
fn attention_command(text: String) -> Option<hark_core::domain::attention::Attention> {
    hark_core::domain::attention::parse(&text)
}

#[tauri::command]
fn demands(app: AppHandle) -> Result<Vec<hark_core::domain::demands::Demand>, String> {
    let config = Config::load();
    let store = SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    Ok(gather_demands(&app, &config, &store))
}

/// "Me lembra de…" typed or spoken: a request when the sentence is one,
/// None otherwise (the caller then treats it as ordinary text).
#[tauri::command]
fn request_add(
    app: AppHandle,
    text: String,
    origin: Option<String>,
) -> Result<Option<hark_core::domain::demands::Request>, String> {
    use hark_core::domain::demands::{parse_request, Said};
    use hark_core::ports::SessionStore;
    let said = if origin.as_deref() == Some("voice") { Said::Voice } else { Said::Text };
    let now = hark_core::chrono::Local::now().fixed_offset();
    let Some(req) = parse_request(&text, now, said) else { return Ok(None) };
    let config = Config::load();
    let mut store = SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let mut all = store.requests().map_err(|e| e.to_string())?;
    all.push(req.clone());
    store.save_requests(&all).map_err(|e| e.to_string())?;
    emit_event(&app, serde_json::json!({ "kind": "demands_changed" }));
    Ok(Some(req))
}

/// A request done: it leaves the list and stays in the store with the time.
#[tauri::command]
fn request_done(app: AppHandle, id: String) -> Result<(), String> {
    use hark_core::ports::SessionStore;
    let id = id.strip_prefix("req:").unwrap_or(&id).to_string();
    let config = Config::load();
    let mut store = SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let mut all = store.requests().map_err(|e| e.to_string())?;
    for req in all.iter_mut().filter(|r| r.id == id) {
        req.done_at = Some(now_iso());
    }
    store.save_requests(&all).map_err(|e| e.to_string())?;
    emit_event(&app, serde_json::json!({ "kind": "demands_changed" }));
    Ok(())
}

#[derive(Serialize)]
struct ArtifactSpace {
    name: String,
    /// The registered project this space is named after, if any.
    project: Option<String>,
    pages: usize,
    /// Where its pages are on disk.
    folder: String,
    /// The pages live in the project itself (`docs/hark`), versioned
    /// with it; false = in the machine's root.
    in_project: bool,
    /// Pages of this space still in the machine's root while the space
    /// lives in its project (the folder came with a pull): invisible
    /// until moved over.
    left_behind: usize,
}

/// The spaces to show: every folder on disk, plus a space per registered
/// project and the personal one, so the tree has somewhere to file a
/// first page before any folder exists.
#[tauri::command]
fn artifacts_spaces() -> Result<Vec<ArtifactSpace>, String> {
    let config = Config::load();
    let store = artifact_store();
    let on_disk = store.spaces().map_err(|e| e.to_string())?;
    let homes = store.homes();
    let machine = FsArtifacts::new(artifacts_root(&config));
    let projects = load_projects(&config);
    let mut names: Vec<String> = projects.iter().map(|p| p.name.clone()).collect();
    names.push("pessoal".into());
    for s in on_disk {
        if !names.contains(&s) {
            names.push(s);
        }
    }
    Ok(names
        .into_iter()
        .map(|name| {
            let pages = store.list_pages(&name).map(|p| p.len()).unwrap_or(0);
            let project = projects.iter().find(|p| p.name == name).map(|p| p.path.clone());
            let folder = store.folder(&name).map(|d| d.to_string_lossy().to_string()).unwrap_or_default();
            let in_project = homes.iter().any(|h| h.space == name);
            let left_behind = if in_project { machine.list_pages(&name).map(|p| p.len()).unwrap_or(0) } else { 0 };
            ArtifactSpace { name, project, pages, folder, in_project, left_behind }
        })
        .collect())
}

/// The spaces whose pages live in their project, and where: the window
/// tells a page from a file by it (`lib/harkLink`).
#[tauri::command]
fn artifact_homes() -> Vec<hark_core::domain::pages_home::Home> {
    artifact_store().homes()
}

/// "Move to the repository": the space's pages and index go to its
/// project's `docs/hark`, which from then on is where they live. The
/// person asks for it, per project; nothing else writes that folder into
/// a repository. Returns how many pages moved.
#[tauri::command]
fn artifacts_move_to_project(space: String) -> Result<usize, String> {
    let config = Config::load();
    let project = load_projects(&config)
        .into_iter()
        .find(|p| p.name == space)
        .ok_or_else(|| ui("Este espaço não é de um projeto.", "This space is not a project's."))?;
    let dir = std::path::PathBuf::from(hark_core::config::expand_home(&project.path));
    hark_core::adapters::artifacts_fs::move_to_project(&artifacts_root(&config), &space, &dir).map_err(|e| e.to_string())
}

/// The tree of a space, reconciled with its files.
#[tauri::command]
fn artifacts_tree(space: String) -> Result<hark_core::domain::artifacts::Tree, String> {
    hark_core::app::artifacts::load(&artifact_store(), &space, &now_iso()).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct ArtifactPage {
    node: hark_core::domain::artifacts::Node,
    text: String,
    /// Absolute path, for the editor and the Finder.
    abs: String,
    breadcrumb: Vec<String>,
}

#[tauri::command]
fn artifact_read(space: String, id: String) -> Result<ArtifactPage, String> {
    let store = artifact_store();
    let tree = hark_core::app::artifacts::load(&store, &space, &now_iso()).map_err(|e| e.to_string())?;
    let node = tree.get(&id).cloned().ok_or_else(|| format!("{id}: not found"))?;
    let text = store.read_page(&space, &node.path).map_err(|e| e.to_string())?;
    let abs = store.absolute(&space, &node.path).map_err(|e| e.to_string())?.to_string_lossy().to_string();
    let breadcrumb = tree.breadcrumb(&id).into_iter().map(str::to_string).collect();
    Ok(ArtifactPage { node, text, abs, breadcrumb })
}

#[derive(Serialize)]
struct ArtifactCitesOut {
    /// The pages the text names, as "space › title".
    titles: Vec<String>,
    /// The attributed context block to travel inside the message.
    block: String,
}

/// Each page a text cites by title is a few thousand characters of context
/// at most: enough for a decision page, bounded for a long one.
const CITED_PAGE_CHARS: usize = 4_000;

/// "…como ficou no ADR 004": the cited pages ride inside the message,
/// attributed, zero tokens to find. None when nothing is named.
#[tauri::command]
fn artifact_cites(text: String) -> Result<Option<ArtifactCitesOut>, String> {
    use hark_core::domain::{artifact_links, scope};
    let config = Config::load();
    let store = store_for(&config);
    let mut titles = vec![];
    let mut blocks = vec![];
    for space in store.spaces().map_err(|e| e.to_string())? {
        let Ok(tree) = hark_core::app::artifacts::load(&store, &space, &now_iso()) else {
            continue;
        };
        let linked: Vec<String> = artifact_links::cited_links(&text).into_iter().filter(|(s, _)| *s == space).map(|(_, id)| id).collect();
        let mut ids = artifact_links::cites(&text, &tree);
        for id in linked {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        for id in ids {
            let Some(node) = tree.get(&id) else { continue };
            let Ok(body) = store.read_page(&space, &node.path) else { continue };
            // A json page travels as its summary (rows, notes, queries), never as json.
            let today = hark_core::chrono::Local::now().format("%Y-%m-%d").to_string();
            let body = hark_core::app::artifacts::page_excerpt(node.kind, &body, &today);
            let page = scope::Scope::Page { title: node.title.clone(), path: node.path.clone(), space: space.clone() };
            let crumbs = tree.breadcrumb(&id);
            blocks.push(scope::page_brief(&page, &crumbs, &body, CITED_PAGE_CHARS));
            titles.push(format!("{space} › {}", node.title));
        }
    }
    if titles.is_empty() {
        return Ok(None);
    }
    let block = format!("<contexto origem=\"páginas do Hark\">\n{}\n</contexto>", blocks.join("\n\n"));
    Ok(Some(ArtifactCitesOut { titles, block }))
}

/// A page out of a task's local brief: "share with yourself" — the task
/// becomes documentation in its project's space, tied to the chat that
/// produced it. Zero tokens.
#[tauri::command]
fn artifact_from_brief(session: String, title: String, space: String, task: Option<String>) -> Result<hark_core::domain::artifacts::Node, String> {
    let config = Config::load();
    let brief = local_brief(&config, &session).ok_or_else(|| ui("sem histórico local desta sessão", "no local history for this session"))?;
    let store = artifact_store();
    let page_title = format!("Resumo: {title}");
    let origin = hark_core::domain::artifacts::Origin { session_id: Some(session), task: task.or(Some(title.clone())) };
    let node = hark_core::app::artifacts::create(&store, &space, None, &page_title, hark_core::domain::artifacts::Kind::Doc, Some(origin), &now_iso())
        .map_err(|e| e.to_string())?;
    let text = format!("# {page_title}\n\n{brief}\n");
    hark_core::app::artifacts::write(&store, &space, &node.id, &text, &now_iso()).map_err(|e| e.to_string())?;
    Ok(node)
}

/// Where exports land: `~/.hark/exports`, shown in the Finder afterwards.
/// No save dialog: one known folder beats a plugin for a file you will
/// drag somewhere anyway.
#[tauri::command]
fn export_file(name: String, content: String) -> Result<String, String> {
    let ext = std::path::Path::new(&name).extension().and_then(|e| e.to_str()).unwrap_or("");
    if !matches!(ext, "md" | "html" | "txt") {
        return Err(format!("{name}: only .md, .html and .txt are exported"));
    }
    let stem = hark_core::domain::artifacts::slug(std::path::Path::new(&name).file_stem().and_then(|s| s.to_str()).unwrap_or("export"));
    let dir = Config::load().data_dir().join("exports");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{stem}.{ext}"));
    std::fs::write(&file, content).map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().to_string())
}

/// Which of the two programs a motion is filmed with this machine has:
/// a Chrome (or Chromium, or Edge) to draw the frames, an ffmpeg to make
/// the film. Hark brings neither; the window says which one is missing.
#[tauri::command]
fn motion_film_tools() -> serde_json::Value {
    let found = hark_core::adapters::film_tools::locate();
    serde_json::json!({ "chrome": found.chrome.is_some(), "ffmpeg": found.ffmpeg.is_some(), "os": std::env::consts::OS })
}

/// Set to end the film being made; one film at a time.
static FILM_STOP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static FILM_BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// A motion page as an MP4 in `~/.hark/exports`, beside the other
/// exports. The page is read from the disk here, never taken from the
/// window, and what the browser opens is the guarded file of
/// `domain::motion_film`, in a folder made for this film and removed
/// after it. Progress goes to the window as `hark-film` events
/// ({id, done, of}); "cancelled" is the answer to a film that was stopped.
#[tauri::command]
async fn motion_film(app: AppHandle, space: String, id: String) -> Result<String, String> {
    use hark_core::app::motion_film::{film, FilmError};
    use hark_core::domain::motion_film::{film_file, Refusal, MAX_FILM_SECONDS};
    use std::sync::atomic::Ordering;
    let store = artifact_store();
    let tree = hark_core::app::artifacts::load(&store, &space, &now_iso()).map_err(|e| e.to_string())?;
    let node = tree.get(&id).cloned().ok_or_else(|| format!("{id}: not found"))?;
    if node.kind != hark_core::domain::artifacts::Kind::Motion {
        return Err(ui("só um motion vira filme", "only a motion page becomes a film"));
    }
    let html = store.read_page(&space, &node.path).map_err(|e| e.to_string())?;
    let found = hark_core::adapters::film_tools::locate();
    let (Some(chrome), Some(ffmpeg)) = (found.chrome, found.ffmpeg) else {
        return Err(ui("falta o Chrome ou o ffmpeg nesta máquina", "Chrome or ffmpeg is missing on this machine"));
    };
    let dir = Config::load().data_dir().join("exports");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(film_file(&node.title));
    if FILM_BUSY.swap(true, Ordering::SeqCst) {
        return Err(ui("já tem um filme sendo feito", "a film is already being made"));
    }
    FILM_STOP.store(false, Ordering::SeqCst);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0);
    let work = std::env::temp_dir().join(format!("hark-film-{}-{nanos}", std::process::id()));
    let out = dest.clone();
    let made = tauri::async_runtime::spawn_blocking(move || {
        // A folder of this film alone: making it fails if it is already there.
        let mut make = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            make.mode(0o700);
        }
        make.create(&work).map_err(|e| FilmError::Failed(e.to_string()))?;
        let tools = hark_core::adapters::film_tools::Tools { chrome, ffmpeg };
        // A few browsers at once: each is several processes of its own.
        let workers = std::thread::available_parallelism().map(|n| n.get() / 3).unwrap_or(1).clamp(1, 3);
        let result = film(&tools, &html, &work, &out, workers, &FILM_STOP, &|done, of| {
            let _ = app.emit("hark-film", serde_json::json!({ "id": id, "done": done, "of": of }));
        });
        let _ = std::fs::remove_dir_all(&work);
        result
    })
    .await;
    FILM_BUSY.store(false, Ordering::SeqCst);
    match made.map_err(|e| e.to_string())? {
        Ok(_) => Ok(dest.to_string_lossy().to_string()),
        Err(FilmError::Cancelled) => Err("cancelled".into()),
        Err(FilmError::Refused(Refusal::NoScenes)) => Err(ui("esta página não tem cenas para filmar", "this page has no scenes to film")),
        Err(FilmError::Refused(Refusal::TooLong(seconds))) => Err(ui(
            &format!("o vídeo tem {seconds} s e um filme vai até {MAX_FILM_SECONDS} s"),
            &format!("the video is {seconds} s long and a film goes up to {MAX_FILM_SECONDS} s"),
        )),
        Err(FilmError::Failed(e)) => Err(e),
    }
}

/// Stop the film being made, if one is.
#[tauri::command]
fn motion_film_cancel() {
    FILM_STOP.store(true, std::sync::atomic::Ordering::SeqCst);
}

/// The file manager with the file selected. Only inside ~/.hark —
/// the artifacts and the exports — never an arbitrary path.
#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    let root = std::fs::canonicalize(Config::load().data_dir()).map_err(|e| e.to_string())?;
    let real = std::fs::canonicalize(&path).map_err(|e| format!("{path}: {e}"))?;
    if !real.starts_with(&root) {
        return Err(format!("refused: {} is outside ~/.hark", real.display()));
    }
    platform::reveal(&real)
}

/// A `hark://` link opened from anywhere: the chat of a session where it
/// lives (the board knows), or a page in the artifacts view. Unknown
/// links say so in the general chat instead of doing nothing.
fn follow_deep_link(app: &AppHandle, url: &str) {
    use hark_core::domain::deep_link::{parse, Target};
    use hark_core::ports::SessionStore;
    let Some(target) = parse(url) else {
        diag(app, &format!("deep link ignored: {url}"));
        return;
    };
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
    match target {
        Target::Chat { session } => {
            let config = Config::load();
            let task = SqliteStore::open(&config.data_dir().join("index.db"))
                .ok()
                .and_then(|s| s.board().ok())
                .unwrap_or_default()
                .into_iter()
                .find(|t| t.session_ids.contains(&session));
            match task {
                Some(t) => {
                    let projects = load_projects(&config);
                    let project = t.workspace.as_deref().and_then(|ws| {
                        projects.iter().find(|p| ws == p.path || ws.starts_with(&format!("{}/", p.path))).cloned()
                    });
                    match project {
                        Some(p) => {
                            let _ = open_task(app.clone(), p.name, p.path, Some(t.title), Some(session));
                        }
                        None => {
                            let _ = app.emit_to("main", "hark", serde_json::json!({ "kind": "focus_task", "title": t.title, "session_id": session }));
                        }
                    }
                }
                None => {
                    let _ = app.emit_to("main", "hark", serde_json::json!({ "kind": "deep_link_unknown", "url": url }));
                }
            }
        }
        Target::Page { space, id } => {
            let _ = app.emit_to("main", "hark", serde_json::json!({ "kind": "open_page", "space": space, "id": id }));
        }
    }
}

#[tauri::command]
fn artifact_write(space: String, id: String, text: String) -> Result<(), String> {
    hark_core::app::artifacts::write(&artifact_store(), &space, &id, &text, &now_iso()).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_create(
    space: String,
    parent: Option<String>,
    title: String,
    kind: hark_core::domain::artifacts::Kind,
    session_id: Option<String>,
    task: Option<String>,
) -> Result<hark_core::domain::artifacts::Node, String> {
    let origin = if session_id.is_some() || task.is_some() {
        Some(hark_core::domain::artifacts::Origin { session_id, task })
    } else {
        None
    };
    hark_core::app::artifacts::create(&artifact_store(), &space, parent.as_deref(), &title, kind, origin, &now_iso())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_move(space: String, id: String, parent: Option<String>, at: usize) -> Result<(), String> {
    hark_core::app::artifacts::move_to(&artifact_store(), &space, &id, parent.as_deref(), at).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_rename(space: String, id: String, title: String) -> Result<(), String> {
    hark_core::app::artifacts::rename(&artifact_store(), &space, &id, &title).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_strip_pager(space: String, id: String) -> Result<bool, String> {
    hark_core::app::artifacts::strip_pager(&artifact_store(), &space, &id).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_set_kind(space: String, id: String, kind: String) -> Result<(), String> {
    let kind = match kind.as_str() {
        "doc" => hark_core::domain::artifacts::Kind::Doc,
        "slides" => hark_core::domain::artifacts::Kind::Slides,
        "design" => hark_core::domain::artifacts::Kind::Design,
        "motion" => hark_core::domain::artifacts::Kind::Motion,
        "sheet" => hark_core::domain::artifacts::Kind::Sheet,
        "board" => hark_core::domain::artifacts::Kind::Board,
        "data" => hark_core::domain::artifacts::Kind::Data,
        other => return Err(format!("{other}: not a kind")),
    };
    hark_core::app::artifacts::set_kind(&artifact_store(), &space, &id, kind).map_err(|e| e.to_string())
}

/// The versions a page keeps, oldest first.
#[tauri::command]
fn artifact_versions(space: String, id: String) -> Result<Vec<hark_core::ports::PageVersion>, String> {
    hark_core::app::artifacts::versions(&artifact_store(), &space, &id).map_err(|e| e.to_string())
}

/// "aceitar": what the agent changed becomes the baseline.
#[tauri::command]
fn artifact_accept(space: String, id: String) -> Result<(), String> {
    hark_core::app::artifacts::accept(&artifact_store(), &space, &id, &now_iso()).map_err(|e| e.to_string())
}

/// "voltar para": the page goes back to a version; what is there is kept.
#[tauri::command]
fn artifact_restore(space: String, id: String, at: String) -> Result<(), String> {
    hark_core::app::artifacts::restore(&artifact_store(), &space, &id, &at, &now_iso()).map_err(|e| e.to_string())
}

/// A sheet page computed, with the agent's changes marked.
#[tauri::command]
fn sheet_view(space: String, id: String) -> Result<hark_core::app::artifacts::SheetView, String> {
    let today = hark_core::chrono::Local::now().format("%Y-%m-%d").to_string();
    hark_core::app::artifacts::sheet_view(&artifact_store(), &space, &id, &now_iso(), &today).map_err(|e| e.to_string())
}

/// The person typed into a cell of a sheet page.
#[tauri::command]
fn sheet_set_cell(space: String, id: String, tab: usize, row: usize, col: usize, typed: String) -> Result<(), String> {
    let at = hark_core::domain::sheet::CellRef { tab, row, col };
    hark_core::app::artifacts::sheet_set_cell(&artifact_store(), &space, &id, at, &typed, &now_iso()).map_err(|e| e.to_string())
}

/// The project folder a space's sources are read in: the registered
/// project of the same name, if any.
fn space_project(config: &Config, space: &str) -> Option<std::path::PathBuf> {
    load_projects(config)
        .into_iter()
        .find(|p| p.name == space)
        .map(|p| std::path::PathBuf::from(hark_core::config::expand_home(&p.path)))
}

/// A dashboard page computed from its cache; `run` is the person's
/// "atualizar agora" (the only time a command source runs).
#[tauri::command(async)]
fn dash_view(space: String, id: String, run: bool) -> Result<hark_core::app::artifacts::DashView, String> {
    let config = Config::load();
    let project = space_project(&config, &space);
    hark_core::app::artifacts::dash_view(
        &artifact_store(),
        &hark_core::adapters::dash_sources::LocalRunner,
        project.as_deref(),
        &space,
        &id,
        &now_iso(),
        run,
    )
    .map_err(|e| e.to_string())
}

/// "História dos dados": one short paragraph over the dashboard's panels
/// from the light model, when the person asks. The cost lands in the
/// ledger as a gate; nothing is written on its own.
#[tauri::command(async)]
fn dash_story(space: String, id: String) -> Result<String, String> {
    use hark_core::domain::dash;
    let config = Config::load();
    let project = space_project(&config, &space);
    let view = hark_core::app::artifacts::dash_view(
        &artifact_store(),
        &hark_core::adapters::dash_sources::LocalRunner,
        project.as_deref(),
        &space,
        &id,
        &now_iso(),
        false,
    )
    .map_err(|e| e.to_string())?;
    if let Some(e) = view.error {
        return Err(e);
    }
    let dash_doc = dash::parse(&view.raw).map_err(|e| e.to_string())?;
    let prompt = dash::story_prompt(&dash_doc, &view.panels);
    let runner = ask_runner(&config);
    let request = hark_core::ports::TurnRequest {
        prompt: &prompt,
        images: &[],
        model: &config.models().light,
        system_prompt: "Você escreve a história que os números de um painel contam, em um parágrafo. Responda só o JSON pedido.",
        schema: dash::STORY_SCHEMA,
        effort: "low",
    };
    let turn = runner.ask(&request, &mut |_| {}).map_err(|e| e.to_string())?;
    record_live_spend(
        &config,
        hark_core::domain::spend::SpendKind::Gate,
        &hark_core::domain::spend::SpendMeta { label: Some("história dos dados"), outcome: Some("story"), ..Default::default() },
        &turn,
    );
    dash::clean_story(&turn.raw).ok_or_else(|| ui("o modelo não escreveu a história", "the model wrote no story"))
}

/// The person certifies a query of a dashboard, or takes it back.
#[tauri::command]
fn dash_certify(space: String, id: String, query: String, on: bool) -> Result<(), String> {
    hark_core::app::artifacts::dash_certify(&artifact_store(), &space, &id, &query, on, &now_iso()).map_err(|e| e.to_string())
}

/// A whiteboard page laid out, with the agent's changes named.
#[tauri::command]
fn board_view(space: String, id: String) -> Result<hark_core::app::artifacts::BoardView, String> {
    hark_core::app::artifacts::board_view(&artifact_store(), &space, &id, &now_iso()).map_err(|e| e.to_string())
}

/// The person edited the board on the canvas (domain::whiteboard::Op).
#[tauri::command]
fn board_edit(space: String, id: String, op: hark_core::domain::whiteboard::Op) -> Result<(), String> {
    hark_core::app::artifacts::board_edit(&artifact_store(), &space, &id, op, &now_iso()).map_err(|e| e.to_string())
}

/// The person's edit on a sheet: one op, one accepted version.
#[tauri::command]
fn sheet_edit(space: String, id: String, op: hark_core::domain::sheet::Op) -> Result<(), String> {
    hark_core::app::artifacts::sheet_edit(&artifact_store(), &space, &id, op, &now_iso()).map_err(|e| e.to_string())
}

/// The person's edit on a dashboard: one op, one accepted version.
#[tauri::command]
fn dash_edit(space: String, id: String, op: hark_core::domain::dash::Op) -> Result<(), String> {
    hark_core::app::artifacts::dash_edit(&artifact_store(), &space, &id, op, &now_iso()).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_comments(space: String, id: String) -> Result<Vec<hark_core::domain::comments::Comment>, String> {
    hark_core::app::artifacts::comments_of(&artifact_store(), &space, &id).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_comment_add(space: String, id: String, text: String, anchor: hark_core::domain::comments::Anchor) -> Result<hark_core::domain::comments::Comment, String> {
    hark_core::app::artifacts::comment_add(&artifact_store(), &space, &id, &text, anchor, &now_iso()).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_comment_resolve(space: String, id: String, cid: String, on: bool) -> Result<(), String> {
    hark_core::app::artifacts::comment_resolve(&artifact_store(), &space, &id, &cid, on).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_comment_remove(space: String, id: String, cid: String) -> Result<(), String> {
    hark_core::app::artifacts::comment_remove(&artifact_store(), &space, &id, &cid).map_err(|e| e.to_string())
}

/// A `@hark` comment becomes a message: the text to send comes back and
/// the comment remembers the chat it went to.
#[tauri::command]
fn artifact_comment_send(space: String, id: String, cid: String, session_id: Option<String>, task: Option<String>) -> Result<String, String> {
    hark_core::app::artifacts::comment_send(&artifact_store(), &space, &id, &cid, session_id.as_deref(), task.as_deref(), &now_iso()).map_err(|e| e.to_string())
}

/// The selected notes as the text that goes to a chat.
#[tauri::command]
fn board_selection(space: String, id: String, ids: Vec<String>) -> Result<String, String> {
    hark_core::app::artifacts::board_selection(&artifact_store(), &space, &id, &ids).map_err(|e| e.to_string())
}

#[tauri::command]
fn artifact_remove(space: String, id: String) -> Result<Vec<String>, String> {
    hark_core::app::artifacts::remove(&artifact_store(), &space, &id).map_err(|e| e.to_string())
}

/// The ledger fingerprint of a spawn's eco set (feeds spend.outcome).
pub(crate) fn eco_fingerprint(envs: &[(String, String)]) -> String {
    let settings = std::fs::read_to_string(hark_core::config::expand_home("~/.claude/settings.json"))
        .unwrap_or_default();
    let status = hark_plugin_claude::eco::detect(&settings);
    hark_plugin_claude::eco::fingerprint(status, envs)
}

/// What eco tools this machine has and how workers run them.
#[tauri::command(async)]
fn eco_status() -> Result<serde_json::Value, String> {
    let config = Config::load();
    let settings = std::fs::read_to_string(hark_core::config::expand_home("~/.claude/settings.json"))
        .unwrap_or_default();
    let status = hark_plugin_claude::eco::detect(&settings);
    let envs = worker_envs(&config);
    Ok(serde_json::json!({
        "status": status,
        "envs": envs,
        "fingerprint": hark_plugin_claude::eco::fingerprint(status, &envs),
    }))
}

/// Is the Claude Code binary actually reachable? Returns the resolved path
/// alongside the verdict — the wizard and the plugin catalog both need it.
fn claude_detected(config: &Config) -> (bool, String) {
    hark_core::adapters::agent_detect::claude(config)
}

/// Which registry ids have their binary on this machine. Entries that run
/// `claude` keep its own resolution (config can point at an absolute path,
/// nvm shadows are skipped); everything else is a plain `which`.
fn agents_detected(config: &Config, entries: &[hark_core::domain::agents::AgentEntry]) -> Vec<String> {
    hark_core::adapters::agent_detect::detected(config, entries)
}

/// The agent catalog: every backend in the registry (built-ins plus the
/// user's own), which ones are actually on this machine, and which one
/// drives new chats. The capability sheet for the native plugin comes
/// straight from its own declaration, so it can never drift from code.
#[tauri::command(async)]
fn agent_plugins() -> Result<serde_json::Value, String> {
    use hark_core::domain::agents;
    let config = Config::load();
    let entries = agents::merge(&config.agents);
    let detected = agents_detected(&config, &entries);
    let selected = agents::default_agent(&entries, &detected, &config.agent.plugin);
    let (_, claude_bin) = claude_detected(&config);
    // Sheets learned in real sessions (remember_agent_sheet): the truth
    // about an ACP agent, where the default below is only a floor.
    let gstate = state_file::load(&config.data_dir());
    let sheets = gstate.agent_sheets;
    // What the ACP registry published the last time Hark looked. Detected
    // is not current: gemini 0.46 on this machine answered session/new
    // with a deprecation notice that only an update fixes.
    let registry = gstate.registry;

    // Every binary's `--version` is a process spawn, and node-based CLIs
    // take a second or two each to start: probed one after another they
    // held the catalog for several seconds. Probed at once, it waits for
    // the slowest only.
    let versions: Vec<serde_json::Value> = std::thread::scope(|scope| {
        let handles: Vec<_> = entries
            .iter()
            .map(|e| {
                let here = detected.contains(&e.id);
                let config = &config;
                let registry = registry.as_ref();
                scope.spawn(move || version_row(config, e, here, registry))
            })
            .collect();
        handles
            .into_iter()
            .map(|h| h.join().unwrap_or(serde_json::Value::Null))
            .collect()
    });

    let out: Vec<serde_json::Value> = entries
        .iter()
        .zip(versions)
        .map(|(e, version)| {
            let here = detected.contains(&e.id);
            serde_json::json!({
                "id": e.id,
                "name": e.name,
                "plugin": e.plugin,
                "cmd": e.cmd,
                "vendor": match e.id.as_str() {
                    "gemini" | "antigravity" => "Google",
                    "codex" => "OpenAI",
                    "deepseek" => "DeepSeek",
                    "kiro" => "AWS",
                    id if id.starts_with("claude") || e.plugin == "claude" => "Anthropic",
                    _ => "",
                },
                // "available" means Hark can drive it; whether it is
                // INSTALLED is `detected`, a different question.
                "status": "available",
                "detected": here,
                "enabled": e.enabled,
                "detail": if e.plugin == "claude" && e.cmd == "claude" && here { claude_bin.clone() } else { String::new() },
                "install": match e.id.as_str() {
                    "claude" => "curl -fsSL https://claude.ai/install.sh | bash",
                    "gemini" => "npm install -g @google/gemini-cli",
                    // The ACP org's packages; Zed's originals are deprecated.
                    "claude-acp" => "npm install -g @agentclientprotocol/claude-agent-acp",
                    "codex" => "npm install -g @agentclientprotocol/codex-acp",
                    // Distributed by the ACP registry as an archive, not a package.
                    "antigravity" => "curl -fsSL https://dl.google.com/agy-extensions/releases/macos/agy-acp-server-agy_acp_server_1.1.1-darwin-arm64.zip -o /tmp/agy-acp.zip && unzip -o /tmp/agy-acp.zip -d ~/.local/bin",
                    "deepseek" => "npm install -g @deepseek-ai/dsh",
                    "kiro" => "https://kiro.dev/docs/cli/  (kiro-cli)",
                    _ => "",
                },
                "selected": selected.as_deref() == Some(e.id.as_str()),
                "memory_file": e.memory_file,
                "login_hint": e.login_hint,
                "args": e.args,
                // Names only: the values are the user's secrets and stay in the file.
                "env_keys": e.env.keys().cloned().collect::<Vec<String>>(),
                // What this agent calls each tier (registry line, user
                // overrides merged). Empty = no table: the model pill says
                // so instead of offering claude's names to a codex.
                "models": e.models,
                "version": version,
                // The native plugin declares its sheet in code. An ACP
                // agent negotiates its own at every handshake; before one
                // has happened the catalog shows the pessimistic default
                // (permissions, nothing else) rather than a guess.
                "capabilities": if e.plugin == "claude" {
                    serde_json::to_value(hark_plugin_claude::capabilities()).unwrap_or(serde_json::Value::Null)
                } else {
                    serde_json::to_value(sheets.get(&e.id).cloned().unwrap_or_else(|| {
                        hark_plugin_acp::caps::negotiate(&serde_json::json!({}), e.memory_file.clone()).caps
                    }))
                    .unwrap_or(serde_json::Value::Null)
                },
            })
        })
        .collect();
    Ok(serde_json::Value::Array(out))
}

/// Installed against published, for one catalog row. The binary is asked
/// its `--version` only when it is here; the published number comes from
/// the last registry reading (none yet = unknown, never a guess).
fn version_row(
    config: &Config,
    entry: &hark_core::domain::agents::AgentEntry,
    detected: bool,
    registry: Option<&state_file::RegistrySnapshot>,
) -> serde_json::Value {
    use hark_core::adapters::registry_fetch;
    use hark_core::domain::registry;
    let installed = detected
        .then(|| {
            let bin = if entry.plugin == "claude" && entry.cmd == "claude" {
                config.claude_bin_resolved()
            } else {
                entry.cmd.clone()
            };
            registry_fetch::installed_version(&bin)
        })
        .flatten();
    let published = entry
        .registry
        .as_deref()
        .zip(registry)
        .and_then(|(id, snap)| snap.published.iter().find(|p| p.id == id));
    let current = published.map(|p| p.version.clone());
    let freshness = registry::freshness(installed.as_deref(), current.as_deref());
    serde_json::json!({
        "installed": installed,
        "current": current,
        "freshness": freshness,
        "update": published.and_then(registry::update_command),
        "checked_at": registry.map(|r| r.checked_at.clone()),
    })
}

/// Read the ACP registry now and remember what it published. The one
/// network call of the catalog, made on request (and by the panel when
/// its last reading is a day old), never on every open.
#[tauri::command(async)]
fn agent_registry_refresh() -> Result<serde_json::Value, String> {
    use hark_core::adapters::registry_fetch;
    let config = Config::load();
    let text = registry_fetch::fetch_registry(registry_fetch::REGISTRY_URL).map_err(|e| e.to_string())?;
    let published = hark_core::domain::registry::parse(&text, &registry_fetch::platform_key());
    if published.is_empty() {
        return Err(ui("registry.json veio vazio ou ilegível", "registry.json came back empty or unreadable"));
    }
    let mut gstate = state_file::load(&config.data_dir());
    gstate.registry = Some(state_file::RegistrySnapshot { checked_at: now_iso(), published });
    state_file::save(&config.data_dir(), &gstate).map_err(|e| e.to_string())?;
    agent_plugins()
}

/// Pick the agent plugin that drives new sessions. An unknown or unshipped
/// id is refused here, so the UI can never point the app at a backend that
/// cannot run.
#[tauri::command]
fn agent_plugin_select(id: String) -> Result<(), String> {
    use hark_core::domain::agents;
    let config = Config::load();
    let entries = agents::merge(&config.agents);
    let detected = agents_detected(&config, &entries);
    // Refused here, so the UI can never point the app at a backend that
    // is switched off, unknown, or simply not installed.
    let entry = agents::resolve(&entries, &id).ok_or_else(|| format!("agente desconhecido: {id}"))?;
    if !entry.enabled {
        return Err(ui(&format!("agente desligado na config: {id}"), &format!("agent disabled in the config: {id}")));
    }
    if !detected.contains(&id) {
        return Err(ui(&format!("{} não encontrado nesta máquina ({})", entry.name, entry.cmd), &format!("{} not found on this machine ({})", entry.name, entry.cmd)));
    }
    let path = hark_core::config::config_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let out = hark_core::config::patch_toml(&text, &serde_json::json!({ "agent.plugin": id }))
        .map_err(|e| e.to_string())?;
    std::fs::write(&path, out).map_err(|e| e.to_string())
}

/// Switch a registry entry on or off (`[agents.<id>] enabled`). Built-ins
/// that ship off — claude over ACP duplicates the native plugin's
/// subscription — used to be reachable only by editing the config file;
/// the catalog card is where the user is looking, so the switch lives
/// there. Off is an override like any other: the entry stays known,
/// detected or not, and comes back with one click.
#[tauri::command]
fn agent_plugin_enable(id: String, enabled: bool) -> Result<(), String> {
    use hark_core::domain::agents;
    let config = Config::load();
    let entries = agents::merge(&config.agents);
    agents::resolve(&entries, &id).ok_or_else(|| format!("agente desconhecido: {id}"))?;
    let path = hark_core::config::config_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let out = hark_core::config::patch_toml(
        &text,
        &serde_json::json!({ format!("agents.{id}.enabled"): enabled }),
    )
    .map_err(|e| e.to_string())?;
    std::fs::write(&path, out).map_err(|e| e.to_string())
}

/// What an ACP agent turned out to offer, kept for the catalog — which
/// never spawns anything and would otherwise show the pessimistic default
/// forever — and announced so open windows re-read it and the pills come
/// back on. The native plugin's sheet is static; nothing to remember.
fn remember_agent_sheet(app: &AppHandle, agent: &str, caps: hark_agent::Capabilities) {
    let config = Config::load();
    if agent_plugin(&config, agent) == "claude" {
        return;
    }
    let mut state = state_file::load(&config.data_dir());
    if state.agent_sheets.get(agent) == Some(&caps) {
        return;
    }
    state.agent_sheets.insert(agent.to_string(), caps);
    let _ = state_file::save(&config.data_dir(), &state);
    let _ = app.emit("hark-plugins", ());
}

/// An ACP agent priced a turn: its stored sheet learns `cost_reporting`
/// (nothing at initialize could say so) and the windows are told, so the
/// price slot stops calling a missing number "unsupported" for an agent
/// that does report one.
fn remember_agent_prices(app: &AppHandle, agent: &str) {
    let config = Config::load();
    if agent_plugin(&config, agent) == "claude" {
        return;
    }
    let mut state = state_file::load(&config.data_dir());
    let Some(sheet) = state.agent_sheets.get_mut(agent) else { return };
    if sheet.cost_reporting {
        return;
    }
    sheet.cost_reporting = true;
    let _ = state_file::save(&config.data_dir(), &state);
    let _ = app.emit("hark-plugins", ());
}

/// Which agent runs (or would run) a session: the owner of an existing
/// one, the selected default for a new one. The window asks before it
/// offers a control, so a pill for a directive the agent's plugin cannot
/// carry shows as unsupported instead of taking the click.
#[tauri::command]
fn agent_for_session(session_id: String) -> String {
    agent_for(&Config::load(), &session_id)
}

/// Everything the first-run wizard needs to decide what to show: which
/// pieces exist (config, whisper model, claude binary, history) and the
/// current values to pre-fill.
/// Whether this build can replace itself. On Linux only an AppImage can:
/// a .deb belongs to the package manager, and the updater would download
/// a build it cannot install.
#[tauri::command]
fn updates_in_app() -> bool {
    if cfg!(target_os = "linux") {
        std::env::var_os("APPIMAGE").is_some()
    } else {
        true
    }
}

#[tauri::command]
fn setup_status() -> Result<serde_json::Value, String> {
    let config = Config::load();
    let whisper = config.whisper_model_path();
    let (claude_ok, claude) = claude_detected(&config);
    // The wizard's gate is "SOME backend can drive Hark", not "claude is
    // here": a machine with only gemini or codex is a working machine.
    let agent_ok = {
        use hark_core::domain::agents;
        let entries = agents::merge(&config.agents);
        let detected = agents_detected(&config, &entries);
        agents::default_agent(&entries, &detected, &config.agent.plugin).is_some()
    };
    let state = hark_core::adapters::state_file::load(&config.data_dir());
    // "Recommended" depends on the machine, not on the catalog: without
    // Metal (Intel) the strong model transcribes at ~3x real time and the
    // mic feels frozen — there the fast model is the honest default.
    let recommended = hark_core::domain::speech_model::recommended_stt_model(
        std::env::consts::OS,
        std::env::consts::ARCH,
    );
    let models: Vec<serde_json::Value> = hark_core::adapters::model_fetch::whisper_models()
        .iter()
        .map(|m| {
            serde_json::json!({
                "key": m.key,
                "filename": m.filename,
                "size_label": m.size_label,
                "recommended": m.key == recommended,
            })
        })
        .collect();
    Ok(serde_json::json!({
        "onboarded": state.onboarded,
        "config_exists": hark_core::config::config_path().exists(),
        "whisper_ok": whisper.exists(),
        "whisper_path": whisper.display().to_string(),
        "claude_bin": claude,
        "claude_ok": claude_ok,
        "agent_ok": agent_ok,
        "projects_dir_ok": config.projects_dir.exists(),
        "models": models,
        // Non-null only when the recommendation is a downgrade the wizard
        // should justify ("no_metal_cpu" on Intel).
        "stt_reco_reason": hark_core::domain::speech_model::recommendation_reason(
            std::env::consts::OS,
            std::env::consts::ARCH,
        ),
        "language": config.language,
        "assistant_name": config.assistant_name,
        "hotkey": config.hotkey,
    }))
}

/// Download a whisper model in the background, streaming progress to the
/// window as `hark-setup` events ({key, pct, done, error}). On success the
/// config points at the downloaded file explicitly.
#[tauri::command]
fn setup_download_model(app: AppHandle, key: String) -> Result<(), String> {
    let model = hark_core::adapters::model_fetch::whisper_model(&key)
        .ok_or_else(|| format!("modelo desconhecido: {key}"))?;
    let config = Config::load();
    let dir = config.data_dir().join("models");
    std::thread::spawn(move || {
        let emit = |payload: serde_json::Value| {
            let _ = app.emit("hark-setup", payload);
        };
        let mut last = 255u8;
        let result = hark_core::adapters::model_fetch::download_model(model, &dir, |pct| {
            if pct != last {
                last = pct;
                emit(serde_json::json!({ "key": model.key, "pct": pct }));
            }
        });
        match result {
            Ok(path) => {
                // Point the config at the verified file so a non-default
                // choice (large-v3-turbo) is what the mic actually loads.
                let patch =
                    serde_json::json!({ "whisper_model": path.display().to_string() });
                let text =
                    std::fs::read_to_string(hark_core::config::config_path()).unwrap_or_default();
                if let Ok(out) = hark_core::config::patch_toml(&text, &patch) {
                    if let Some(parent) = hark_core::config::config_path().parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    let _ = std::fs::write(hark_core::config::config_path(), out);
                }
                // Warm whisper so the mic works right after the wizard.
                ensure_speech_loading();
                emit(serde_json::json!({ "key": model.key, "pct": 100, "done": true }));
            }
            Err(err) => {
                emit(serde_json::json!({ "key": model.key, "error": err.to_string() }));
            }
        }
    });
    Ok(())
}

/// The wizard finished (or was skipped): never auto-open it again.
#[tauri::command]
fn setup_mark_done() -> Result<(), String> {
    let config = Config::load();
    let data_dir = config.data_dir();
    let mut state = hark_core::adapters::state_file::load(&data_dir);
    state.onboarded = true;
    hark_core::adapters::state_file::save(&data_dir, &state).map_err(|e| e.to_string())
}

/// The soul file: <data_dir>/HARK.md, agent-neutral and canonical. Each
/// CLI auto-loads its own memory name (CLAUDE.md, GEMINI.md…), so those
/// exist as symlinks to the soul — one persona, one learning history,
/// whatever agent is talking. Created once from the template; after that
/// it belongs to the user and to the model's own edits — NEVER overwritten.
pub(crate) fn ensure_persona(config: &Config) {
    ensure_soul(config);
    ensure_artifact_skill(config);
}

/// The artifacts skill under the root (Hark's own file: rewritten when its
/// text moves) and the soul file's section about pages (appended once;
/// never rewritten, the user may have edited around it).
fn ensure_artifact_skill(config: &Config) {
    use hark_core::domain::artifact_skill;
    let root = artifacts_root(config);
    let skill = root.join(artifact_skill::SKILL_PATH);
    let want = artifact_skill::skill_md(&root.to_string_lossy());
    if std::fs::read_to_string(&skill).ok().as_deref() != Some(want.as_str()) {
        if let Some(parent) = skill.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(&skill, want);
    }
    let soul = config.data_dir().join("HARK.md");
    if let Ok(doc) = std::fs::read_to_string(&soul) {
        if let Some(next) = artifact_skill::with_section(&doc, &artifact_skill::persona_section(&root.to_string_lossy())) {
            let _ = std::fs::write(&soul, next);
        }
    }
}

fn ensure_soul(config: &Config) {
    // One soul, many mouths: HARK.md is canonical; each agent's memory
    // file (the name its CLI auto-loads — the registry's memory_file:
    // CLAUDE.md, GEMINI.md, AGENTS.md) is a symlink to it, so every
    // enabled backend shares the same persona and the same learnings.
    let dir = config.data_dir();
    let mut mouths: Vec<String> = hark_core::domain::agents::merge(&config.agents)
        .into_iter()
        .filter(|e| e.enabled)
        .filter_map(|e| e.memory_file)
        .collect();
    mouths.sort();
    mouths.dedup();
    let mouth_refs: Vec<&str> = mouths.iter().map(String::as_str).collect();
    hark_core::adapters::memory_files::ensure_soul_links(&dir, "HARK.md", &mouth_refs);
    let path = dir.join("HARK.md");
    if path.exists() {
        // One exception to "never overwritten": the lines that name the
        // assistant. The vox → hark rename moved the data dir and left
        // this file behind, so the soul kept saying "Você é Vox … no Vox"
        // and the assistant introduced itself by a product name that no
        // longer exists. Learnings are copied through untouched.
        if let Ok(doc) = std::fs::read_to_string(&path) {
            if let Some(fixed) =
                hark_core::domain::persona::retitle(&doc, &config.assistant_name)
            {
                let _ = std::fs::write(&path, fixed);
            }
        }
        return;
    }
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(
        &path,
        hark_core::domain::persona::template(&config.assistant_name, config.lang()),
    );
    // First boot: the canonical was just seeded; give the agents their links.
    hark_core::adapters::memory_files::ensure_soul_links(&dir, "HARK.md", &mouth_refs);
}

#[derive(Serialize)]
struct SavingsOut {
    avoided_gate_usd: f64,
    avoided_local_usd: f64,
    avoided_cache_usd: f64,
    total_usd: f64,
    methodology: Vec<String>,
}

/// The savings meter: ledger-derived inputs → domain::savings::compute.
/// Every number's formula travels in `methodology` — the UI shows it.
#[tauri::command(async)]
fn savings_summary(since: Option<String>) -> Result<SavingsOut, String> {
    use hark_core::domain::spend::SpendSource;
    use hark_core::ports::{SpendGroup, SpendLedger, SpendQuery};
    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let by = |group: SpendGroup| {
        store.spend_summary(&SpendQuery {
            since: since.clone(),
            group,
            source: SpendSource::Live,
            workspace: None,
        })
    };
    let kinds = by(SpendGroup::Kind).map_err(|e| e.to_string())?;
    let models = by(SpendGroup::Model).map_err(|e| e.to_string())?;
    let agg = |key: &str| kinds.iter().find(|a| a.key == key);

    // Gate interceptions: rows whose outcome marks a dispatch that never
    // became a worker turn (meta_hark — talk about hark, not work).
    let gate_blocked = store
        .spend_rows(since.as_deref().unwrap_or("0"), 1_000_000)
        .map_err(|e| e.to_string())?
        .iter()
        .filter(|r| {
            // "gate:meta_vox" is the same outcome recorded before the rename.
            matches!(r.outcome.as_deref(), Some("gate:meta_hark" | "gate:meta_vox"))
        })
        .count() as u64;

    let avg = |cost: f64, turns: u64| if turns > 0 { cost / turns as f64 } else { 0.0 };
    let worker = agg("worker");
    let ask = agg("ask");
    let (total_cost, total_in) = kinds.iter().fold((0.0, 0u64), |(c, t), a| {
        (c + a.cost_usd, t + a.usage.input + a.usage.cache_read + a.usage.cache_created)
    });
    let inputs = hark_core::domain::savings::SavingsInputs {
        gate_blocked,
        gate_cost_usd: agg("gate").map(|a| a.cost_usd).unwrap_or(0.0),
        avg_worker_turn_usd: worker.map(|a| avg(a.cost_usd, a.turns)).unwrap_or(0.0),
        local_answers: models.iter().find(|a| a.key == "local").map(|a| a.turns).unwrap_or(0),
        avg_ask_usd: ask.map(|a| avg(a.cost_usd, a.turns)).unwrap_or(0.0),
        cache_read_tokens: kinds.iter().map(|a| a.usage.cache_read).sum(),
        usd_per_input_token: if total_in > 0 { total_cost / total_in as f64 } else { 0.0 },
    };
    let report = hark_core::domain::savings::compute(&inputs);
    Ok(SavingsOut {
        avoided_gate_usd: report.avoided_gate_usd,
        avoided_local_usd: report.avoided_local_usd,
        avoided_cache_usd: report.avoided_cache_usd,
        total_usd: report.total_usd,
        methodology: report.methodology,
    })
}

/// Which surface a message to global hark belongs to: "lean" (bare one-shot
/// ask over the snapshot) or "work" (the persistent chat with full
/// settings + MCP). Pure domain passthrough, zero tokens.
#[tauri::command]
fn ask_lane(text: String) -> &'static str {
    match hark_core::domain::answer::lane(&text) {
        hark_core::domain::answer::AskLane::Lean => "lean",
        hark_core::domain::answer::AskLane::WorkChat => "work",
    }
}

#[derive(Serialize)]
struct HarkChatOut {
    task_id: String,
    /// True when this message continues a stored session (live or resumed).
    resumed: bool,
    /// The chat was busy and is holding this message (`worker_send`).
    queued: Option<String>,
}

/// Send a message to the mother's work chat. Reuses the live worker when
/// there is one (directive changes restart it, same as any worker);
/// otherwise spawns it in the DATA DIR (neutral cwd, full user settings —
/// MCP and tools work) resuming the stored session when it still exists.
#[tauri::command(async)]
fn hark_chat_send(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    text: String,
    images: Option<Vec<(String, String)>>,
    msg_id: Option<String>,
) -> Result<HarkChatOut, String> {
    let alive = live.0.lock().unwrap().contains_key(HARK_CHAT_TASK);
    if alive {
        let out = worker_send(app, live, HARK_CHAT_TASK.into(), text, images, msg_id)?;
        return Ok(HarkChatOut {
            task_id: HARK_CHAT_TASK.into(),
            resumed: true,
            queued: out.queued,
        });
    }

    let config = Config::load();
    let gstate = state_file::load(&config.data_dir());
    // The chat is resumed by the backend that opened it (a state file
    // from before this field reads as claude, which is what it was).
    let owner = gstate.hark_chat_agent.clone().unwrap_or_else(|| "claude".into());
    // Claude sessions live in files: resume only one whose log still
    // exists, else a stale id makes the spawn die silently. An ACP agent
    // keeps its own sessions; the id is trusted and session/load decides.
    // The index must have SEEN the chat's file before this lookup: a
    // fresh or stale index answered "no path" for a session that was
    // right there on disk, and every such miss opened a new session —
    // five files for one chat, its history split across them (12/11).
    let stored = gstate.hark_chat_session.clone();
    let session = gstate.hark_chat_session.filter(|id| {
        agent_plugin(&config, &owner) != "claude"
            || SqliteStore::open(&config.data_dir().join("index.db"))
                .ok()
                .and_then(|mut store| {
                    use hark_core::ports::SessionStore;
                    refresh_histories(&config, &mut store);
                    store.session_path(id).ok().flatten()
                })
                .is_some_and(|path| std::path::Path::new(&path).exists())
    });
    if stored.is_some() && session.is_none() {
        diag(&app, "hark chat: stored session has no file on disk, opening a new one");
    }

    ensure_persona(&config);
    let mut directives = hark_core::domain::directives::parse(&text);
    directives.mode = directives.mode.or_else(|| config.default_worker_mode());
    let resumed = session.is_some();
    let mut spawn = fresh_spawn(
        &config,
        config.data_dir(),
        session.unwrap_or_default(),
        text,
        directives,
    );
    if resumed {
        // The chat is off the worker registry, so `agent_for` cannot know
        // its owner: the state file does.
        spawn.agent = owner;
    }
    // The ceiling is PER TURN now and held by Hark, not by the CLI's
    // per-process budget that killed this chat at the $2 line mid-turn
    // (0.7.0). A runaway turn in the front door costs the same as one in
    // a dispatched worker, so the same ceiling applies: the turn is cut,
    // the card offers to lift it, the chat stays alive.
    spawn.limits = config.spawn_limits_for(&config.data_dir());
    start_worker(&app, &live, HARK_CHAT_TASK, spawn).map_err(|e| e.to_string())?;
    Ok(HarkChatOut {
        task_id: HARK_CHAT_TASK.into(),
        resumed,
        // The spawn IS this message's turn: nothing is holding it.
        queued: None,
    })
}

#[derive(Serialize)]
struct HarkChatStatus {
    alive: bool,
    session_id: Option<String>,
    /// Where Hark's own sessions live: a session with this cwd is the
    /// chat's, never a project chat.
    data_dir: String,
}

/// Is the mother's chat worker running, and which session backs it?
#[tauri::command]
fn hark_chat_status(live: State<'_, LiveWorkers>) -> HarkChatStatus {
    let config = Config::load();
    HarkChatStatus {
        alive: live.0.lock().unwrap().contains_key(HARK_CHAT_TASK),
        session_id: state_file::load(&config.data_dir()).hark_chat_session,
        data_dir: config.data_dir().display().to_string(),
    }
}

/// Heavy session → fresh one on the SAME task/board card, context rebuilt
/// LOCALLY (zero tokens): the old transcript becomes a brief that opens
/// the new session. Always behind a click.
#[tauri::command(async)]
fn worker_restart_light(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    task_id: String,
) -> Result<(), String> {
    let handle = live
        .0
        .lock()
        .unwrap()
        .get(&task_id)
        .cloned()
        .ok_or_else(|| ui("worker não está mais ativo", "worker is no longer running"))?;
    let config = Config::load();
    // The session actually backing this task now (registry beats spawn).
    let session = state_file::load(&config.data_dir())
        .workers
        .iter()
        .find(|w| w.task_id == task_id)
        .map(|w| w.session_id.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| handle.spec.session_id.clone());
    let brief = {
        use hark_core::ports::SessionStore;
        let store =
            SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
        let path = store
            .session_path(&session)
            .ok()
            .flatten()
            .ok_or_else(|| ui("sessão sem arquivo indexado", "session with no indexed file"))?;
        let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
        let entries = hark_core::domain::transcript::tail_entries(text.lines(), 400);
        hark_core::domain::transcript::brief(&entries, 1500)
    };
    let title = worker_board_title(Some(&session), &handle.spec.instruction);
    let brief = with_task_pages(&config, &title, brief);
    emit_event(
        &app,
        serde_json::json!({ "kind": "status",
            "text": ui(&format!("recomeçando \"{title}\" leve: sessão nova com resumo local"), &format!("restarting \"{title}\" light: a new session with a local brief")) }),
    );
    handle.session.shutdown();
    let spec = SessionSpec {
        session_id: String::new(),
        instruction: format!(
            "Contexto local da conversa anterior (resumo gerado sem custo):\n{brief}\n\nContinue o trabalho de onde paramos."
        ),
        ..handle.spec.clone()
    };
    start_worker_titled(&app, &live, &task_id, spec, Some(title)).map_err(|e| e.to_string())
}

/// The registry id an agent word names, when that agent is usable here
/// (enabled and detected) — `spoken_agent` over the words, or the id
/// itself. None when nothing usable was named.
fn usable_agent_named(config: &Config, words: &str) -> Option<String> {
    use hark_core::domain::agents;
    let entries = agents::merge(&config.agents);
    let detected = agents_detected(config, &entries);
    let id = agents::resolve(&entries, words.trim())
        .map(|e| e.id.clone())
        .or_else(|| agents::spoken_agent(words, &entries))?;
    agents::usable(&entries, &detected).iter().any(|e| e.id == id).then_some(id)
}

/// A LOCAL, zero-token brief of a session's transcript — claude's file or
/// Hark's record alike. None when nothing is on disk for it yet.
fn local_brief(config: &Config, session: &str) -> Option<String> {
    use hark_core::ports::SessionStore;
    let store = SqliteStore::open(&config.data_dir().join("index.db")).ok()?;
    let path = store.session_path(session).ok().flatten()?;
    let text = std::fs::read_to_string(&path).ok()?;
    let entries = hark_core::domain::transcript::tail_entries(text.lines(), 400);
    let brief = hark_core::domain::transcript::brief(&entries, 1500);
    (!brief.trim().is_empty()).then_some(brief)
}

/// "Troca esse chat pro gemini": the SAME task (card, title) moves to
/// another agent on a fresh session opened with a local brief of this one
/// (zero tokens — session formats do not cross agents, briefs do). The
/// registry keeps the lineage; SessionStarted fills the new id as for any
/// fresh session. Always behind a click or a spoken order.
#[tauri::command(async)]
fn worker_handoff(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    task_id: String,
    agent: String,
) -> Result<(), String> {
    use hark_core::domain::agents;
    if task_id == HARK_CHAT_TASK {
        return Err(ui("o chat geral segue o agente selecionado nas configurações", "the general chat follows the agent selected in the settings"));
    }
    let handle = live
        .0
        .lock()
        .unwrap()
        .get(&task_id)
        .cloned()
        .ok_or_else(|| ui("worker não está mais ativo", "worker is no longer running"))?;
    let config = Config::load();
    let entries = agents::merge(&config.agents);
    let target = agents::resolve(&entries, &agent)
        .cloned()
        .ok_or_else(|| format!("agente desconhecido: {agent}"))?;
    if usable_agent_named(&config, &target.id).is_none() {
        return Err(ui(&format!("{} não está pronto nesta máquina — instalado e ligado no catálogo?", target.name), &format!("{} is not ready on this machine — installed and enabled in the catalog?", target.name)));
    }
    if target.id == handle.spec.agent {
        return Err(ui(&format!("essa thread já roda no {}", target.name), &format!("this thread already runs on {}", target.name)));
    }
    let from = agents::resolve(&entries, &handle.spec.agent)
        .map(|e| e.name.clone())
        .unwrap_or_else(|| handle.spec.agent.clone());
    // The session actually backing this task now (registry beats spawn).
    let session = state_file::load(&config.data_dir())
        .workers
        .iter()
        .find(|w| w.task_id == task_id)
        .map(|w| w.session_id.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| handle.spec.session_id.clone());
    let title = worker_board_title(Some(&session), &handle.spec.instruction);
    let brief = local_brief(&config, &session).map(|b| with_task_pages(&config, &title, b));
    emit_event(
        &app,
        serde_json::json!({ "kind": "status", "task_id": task_id,
            "text": ui(
                &format!("passando \"{title}\" do {from} pro {}: sessão nova{}", target.name,
                    if brief.is_some() { " com resumo local" } else { ", sem histórico local desta sessão" }),
                &format!("handing \"{title}\" from {from} to {}: a new session{}", target.name,
                    if brief.is_some() { " with a local brief" } else { ", no local history of this session" })) }),
    );
    // The record moves first: where it has been, and who runs it now.
    let mut gstate = state_file::load(&config.data_dir());
    if let Some(pos) = gstate.workers.iter().position(|w| w.task_id == task_id) {
        let record = gstate.workers.remove(pos);
        gstate.workers.insert(pos, hark_core::domain::memory::hand_off(record, &target.id, &now_iso()));
        let _ = state_file::save(&config.data_dir(), &gstate);
    }
    handle.session.shutdown();
    let instruction = match brief {
        Some(brief) => format!(
            "Contexto local da conversa anterior (resumo gerado sem custo, vindo de outro agente):\n{brief}\n\nContinue o trabalho de onde paramos."
        ),
        None => format!("Você assume a tarefa \"{title}\" no lugar de outro agente; não há resumo local. Pergunte o que falta e continue."),
    };
    let spec = SessionSpec {
        agent: target.id.clone(),
        session_id: String::new(),
        instruction,
        fork: false,
        ..handle.spec.clone()
    };
    start_worker_titled(&app, &live, &task_id, spec, Some(title)).map_err(|e| e.to_string())
}

fn describe(d: &hark_core::domain::directives::Directives) -> String {
    [
        d.mode.map(|m| ui(&format!("modo {}", m.label()), &format!("mode {}", m.label()))),
        d.effort.map(|e| ui(&format!("esforço {}", e.as_flag()), &format!("effort {}", e.as_flag()))),
        d.model.clone(),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join(" · ")
}

/// Outcome of a mode switch: whether the process was actually reopened.
/// `restarted: false` means the flag is stored for the next spawn and the
/// window has to cover this turn's permissions itself.
#[derive(Serialize)]
struct SetModeOut {
    directives: hark_core::domain::directives::Directives,
    restarted: bool,
}

/// The one path every directive change takes. `change` edits a copy of the
/// live directives and says whether anything moved; `stalled` is what to
/// tell the user when a turn in flight owns the process.
///
/// A turn in flight is NEVER interrupted for a flag. Reopening under a
/// running tool call once destroyed a turn with seven calls in it: the
/// shutdown cut the transport mid-call, and the resume landed on a
/// transcript whose last entry was an unanswered tool_use, so the new
/// process died on arrival too.
fn switch_directives(
    app: &AppHandle,
    live: &State<'_, LiveWorkers>,
    task_id: &str,
    change: impl FnOnce(&mut hark_core::domain::directives::Directives) -> bool,
    stalled: impl FnOnce(&hark_core::domain::directives::Directives) -> String,
) -> Result<SetModeOut, String> {
    let handle = live
        .0
        .lock()
        .unwrap()
        .get(task_id)
        .cloned()
        .ok_or_else(|| ui("worker não está mais ativo", "worker is no longer running"))?;
    let mut next = handle.spec.directives.clone();
    if !change(&mut next) {
        return Ok(SetModeOut { directives: next, restarted: false });
    }
    // A backend with a live path (ACP: session/set_mode, config options)
    // takes the change on the running session — no reopen, no turn lost.
    // A knob it does not offer is said out loud; reopening would drop it
    // just the same.
    let before = &handle.spec.directives;
    let (wired, floor_note) = directives_for(&Config::load(), &handle.spec.agent, next.clone());
    if let Some(note) = floor_note {
        // Asked by name on a live chat: refused by name, not quietly downgraded.
        return Err(note);
    }
    match handle.session.set_directives(&wired) {
        Ok(hark_core::ports::LiveDirectives::Applied(applied)) => {
            let mut missing = Vec::new();
            if next.mode != before.mode && !applied.mode {
                missing.push("modo");
            }
            if next.model != before.model && !applied.model {
                missing.push("modelo");
            }
            if next.effort != before.effort && !applied.effort {
                missing.push("esforço");
            }
            if !missing.is_empty() {
                return Err(ui(&format!("o agente {} não oferece: {}", handle.spec.agent, missing.join(", ")), &format!("the agent {} does not offer: {}", handle.spec.agent, missing.join(", "))));
            }
            live.0.lock().unwrap().insert(
                task_id.to_string(),
                std::sync::Arc::new(WorkerHandle {
                    session: handle.session.clone(),
                    spec: SessionSpec { directives: next.clone(), ..handle.spec.clone() },
                    // Applied on the running session: the process has them.
                    flags: next.clone(),
                    generation: handle.generation,
                    recorder: handle.recorder.clone(),
                }),
            );
            emit_event(
                app,
                serde_json::json!({ "kind": "status", "text": ui(&format!("{} — aplicado na sessão, sem reabrir", describe(&next)), &format!("{} — applied to the session, no reopen", describe(&next))) }),
            );
            return Ok(SetModeOut { directives: next, restarted: false });
        }
        Ok(hark_core::ports::LiveDirectives::Unsupported) => {}
        Err(err) => return Err(err.to_string()),
    }
    let in_flight = app
        .state::<Outboxes>()
        .0
        .lock()
        .unwrap()
        .get(task_id)
        .is_some_and(|o| o.in_flight());
    if in_flight {
        // The pick is kept as the chat's intent even though the process
        // cannot take it now. Dropped, the next message answered with the
        // old directives and the pill fell back to them on its own; and a
        // reopen for any other reason would have lost the pick too.
        live.0.lock().unwrap().insert(
            task_id.to_string(),
            std::sync::Arc::new(WorkerHandle {
                session: handle.session.clone(),
                spec: SessionSpec { directives: next.clone(), ..handle.spec.clone() },
                flags: handle.flags.clone(),
                generation: handle.generation,
                recorder: handle.recorder.clone(),
            }),
        );
        emit_event(
            &app.clone(),
            serde_json::json!({ "kind": "status", "text": stalled(&next) }),
        );
        return Ok(SetModeOut { directives: next, restarted: false });
    }
    emit_event(
        app,
        serde_json::json!({ "kind": "status",
            "text": ui(&format!("reabrindo a thread com {}", describe(&next)), &format!("reopening the thread with {}", describe(&next))) }),
    );
    handle.session.shutdown();
    let spec = SessionSpec { directives: next.clone(), ..handle.spec.clone() };
    start_worker(app, live, task_id, spec).map_err(|e| e.to_string())?;
    Ok(SetModeOut { directives: next, restarted: true })
}

/// Switch a live worker's permission mode WITHOUT sending a message: the
/// UI selector. Flags are per-process, so this reopens the worker on the
/// same session (context re-cached, no text reaches the model).
#[tauri::command]
fn worker_set_mode(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    task_id: String,
    mode: String,
) -> Result<SetModeOut, String> {
    let Some(mode) = hark_core::domain::directives::Mode::from_flag(&mode) else {
        return Err(ui(&format!("modo desconhecido: {mode}"), &format!("unknown mode: {mode}")));
    };
    switch_directives(
        &app,
        &live,
        &task_id,
        |d| {
            let moved = d.mode != Some(mode);
            d.mode = Some(mode);
            moved
        },
        // Over a running turn the pick is stored as the chat's intent and
        // the process keeps its flags; until it reopens, the permission
        // event says the window may answer in its place.
        |d| format!("{} — sem reabrir a thread: o turno em voo continua", describe(d)),
    )
}

/// Switch the focused task's MODEL: same contract as the mode selector,
/// except the window cannot emulate a model change, so it simply waits.
#[tauri::command]
fn worker_set_model(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    task_id: String,
    model: String,
) -> Result<SetModeOut, String> {
    let target = (!model.is_empty()).then_some(model);
    switch_directives(
        &app,
        &live,
        &task_id,
        |d| {
            let moved = d.model != target;
            d.model = target;
            moved
        },
        |_| {
            "modelo trocado — vale na próxima abertura da thread (o turno em voo continua)"
                .to_string()
        },
    )
}

/// Switch the focused task's reasoning EFFORT. An empty string clears the
/// directive: no `--effort` at all, which is not the same as "low" — it
/// hands the choice back to the CLI's own default.
#[tauri::command]
fn worker_set_effort(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    task_id: String,
    effort: String,
) -> Result<SetModeOut, String> {
    let target = hark_core::domain::directives::Effort::from_flag(&effort);
    if target.is_none() && !effort.is_empty() {
        return Err(ui(&format!("esforço desconhecido: {effort}"), &format!("unknown effort: {effort}")));
    }
    switch_directives(
        &app,
        &live,
        &task_id,
        |d| {
            let moved = d.effort != target;
            d.effort = target;
            moved
        },
        |_| {
            "esforço trocado — vale na próxima abertura da thread (o turno em voo continua)"
                .to_string()
        },
    )
}

/// Stop the turn in flight and KEEP the conversation — what the stop
/// button next to a running turn means. Ending the session is a separate,
/// louder act (`worker_stop`).
///
/// Harmless with nothing running: the CLI answers success on an empty
/// queue.
#[tauri::command]
fn worker_interrupt(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    task_id: String,
) -> Result<(), String> {
    let handle = live
        .0
        .lock()
        .unwrap()
        .get(&task_id)
        .cloned()
        .ok_or_else(|| ui("worker não está mais ativo", "worker is no longer running"))?;
    // Marked BEFORE the write: the result can come back faster than this
    // function returns, and it is the result that reads the flag.
    app.state::<Interrupting>().0.lock().unwrap().insert(task_id.clone());
    if let Err(err) = handle.session.interrupt() {
        app.state::<Interrupting>().0.lock().unwrap().remove(&task_id);
        return Err(err.to_string());
    }
    Ok(())
}

/// "Continuar sem teto neste chat": the per-turn ceiling stops holding
/// this task's turns for the life of the process. The config is untouched.
#[tauri::command]
fn worker_lift_cap(app: AppHandle, task_id: String) -> Result<(), String> {
    app.state::<LiftedCaps>().0.lock().unwrap().insert(task_id);
    Ok(())
}

/// "Send this one now": the held message jumps to the front of the queue
/// and the running turn is cut. Cutting produces a result like any other
/// ending, and that result is what drains the queue — so the promoted
/// message goes out through the same path as every other message, with no
/// second turn racing it.
#[tauri::command]
fn worker_queued_now(
    app: AppHandle,
    live: State<'_, LiveWorkers>,
    task_id: String,
    id: String,
) -> Result<(), String> {
    let promoted = app
        .state::<Outboxes>()
        .0
        .lock()
        .unwrap()
        .get_mut(&task_id)
        .is_some_and(|o| o.promote(&id));
    if !promoted {
        return Err(ui("essa mensagem não está mais na fila", "that message is no longer queued"));
    }
    worker_interrupt(app, live, task_id)
}

/// Take a held message back before it ever runs.
#[tauri::command]
fn worker_queued_drop(app: AppHandle, task_id: String, id: String) -> Result<(), String> {
    let dropped = app
        .state::<Outboxes>()
        .0
        .lock()
        .unwrap()
        .get_mut(&task_id)
        .is_some_and(|o| o.discard(&id));
    if !dropped {
        return Err(ui("essa mensagem não está mais na fila", "that message is no longer queued"));
    }
    Ok(())
}

/// End the conversation: EOF + kill, board moves to waiting.
#[tauri::command]
fn worker_stop(live: State<'_, LiveWorkers>, task_id: String) -> Result<(), String> {
    let worker = live.0.lock().unwrap().remove(&task_id).ok_or_else(|| ui("worker não encontrado", "worker not found"))?;
    release_session(Some(worker.spec.session_id.as_str()), &task_id);
    worker.session.shutdown();
    let config = Config::load();
    let mut gstate = state_file::load(&config.data_dir());
    if let Some(record) = gstate.workers.iter_mut().find(|w| w.task_id == task_id) {
        record.status = WorkerStatus::Done;
    }
    let _ = state_file::save(&config.data_dir(), &gstate);
    Ok(())
}

#[tauri::command(async)]
fn dispatch_text(
    app: AppHandle,
    pending: State<'_, Pending>,
    instruction: String,
    session_id: Option<String>,
) -> Result<DispatchOut, String> {
    let config = Config::load();
    let planned = {
        let mut store =
            SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
        let live = ClaudeAgentsCli {
            claude_bin: config.claude_bin_resolved(),
        };
        let mut deps = build_deps(&config, &mut store, &live, &NoopRunner, None);
        plan(&mut deps, &instruction, session_id.as_deref()).map_err(|e| e.to_string())?
    };

    let planned = match planned {
        Plan::Ready(p) => p,
        Plan::NeedsChoice(candidates) => {
            return Ok(DispatchOut::Choice {
                candidates: candidates
                    .into_iter()
                    .map(|c| Candidate {
                        title: c
                            .title
                            .or(c.last_prompt)
                            .unwrap_or_else(|| c.session_id.clone()),
                        session_id: c.session_id,
                        last_ts: c.last_ts.unwrap_or_default(),
                    })
                    .collect(),
            })
        }
        Plan::TargetBusy(s) => {
            return Ok(DispatchOut::Busy {
                session_id: s.session_id,
            })
        }
        Plan::NoMatch => return Ok(DispatchOut::NoMatch),
    };

    let task_id = format!(
        "t-{}-{}",
        &planned.session.session_id[..6.min(planned.session.session_id.len())],
        Utc::now().format("%m%d%H%M%S")
    );
    emit_event(
        &app,
        serde_json::json!({ "kind": "status", "text": ui(&format!("{task_id}: retomando {} em {}", planned.session.session_id, planned.workspace_root.display()), &format!("{task_id}: resuming {} in {}", planned.session.session_id, planned.workspace_root.display())) }),
    );

    let brief = format!(
        "# Hark dispatch {task_id}\n\n- session: {}\n- workspace: {}\n\n## Instruction\n\n{instruction}\n",
        planned.session.session_id,
        planned.workspace_root.display()
    );
    let _ = memory_files::write_brief(&planned.workspace_root, &task_id, &brief);

    let mut gstate = state_file::load(&config.data_dir());
    gstate.workers.push(WorkerRecord {
        agent: agent_for(&config, &planned.session.session_id),
        task_id: task_id.clone(),
        context: String::new(),
        workspace: planned.workspace_root.display().to_string(),
        session_id: planned.session.session_id.clone(),
        status: WorkerStatus::Running,
        started_at: now_iso(),
        summary: instruction.chars().take(120).collect(),
        lineage: Vec::new(),
    });
    let _ = state_file::save(&config.data_dir(), &gstate);

    // The one-shot path honors the config default mode too.
    let one_shot_directives = {
        let mut d = hark_core::domain::directives::parse(&instruction);
        d.mode = d.mode.or_else(|| config.default_worker_mode());
        d
    };
    let spawn = fresh_spawn(
        &config,
        planned.workspace_root.clone(),
        planned.session.session_id.clone(),
        instruction.clone(),
        one_shot_directives,
    );
    let label = worker_board_title(Some(&planned.session.session_id), &instruction);
    // One-shot on the same backend seam as persistent workers: consume the
    // event stream inline, block on permission clicks, stop at the result.
    let mut ceiling: Option<(f64, f64)> = None;
    let result: anyhow::Result<hark_agent::TurnResult> = (|| {
        let backend = backend_for(&config, &spawn.agent);
        let (directives, floor_note) = directives_for(&config, &spawn.agent, spawn.directives.clone());
        if let Some(note) = floor_note {
            emit_event(&app, serde_json::json!({ "kind": "status", "task_id": task_id, "text": note }));
        }
        if let Some(note) = backend.spawn_note(&spawn) {
            emit_event(&app, serde_json::json!({ "kind": "status", "task_id": task_id, "text": note }));
        }
        let wired = SessionSpec { directives, instruction: as_delivered(&spawn.instruction), ..spawn.clone() };
        let (session, events) = backend.spawn(&wired)?;
        diag(&app, &format!("spawn one-shot agent={} task={} cwd={}", wired.agent, task_id, wired.cwd.display()));
        let mut outcome: Option<hark_agent::TurnResult> = None;
        for event in events.iter() {
            match event {
                ClaudeEvent::Spend(spend) => {
                    emit_event(
                        &app,
                        serde_json::json!({ "kind": "worker_spend", "task_id": task_id,
                            "label": label, "calls": spend.calls,
                            "usage": { "input": spend.usage.input, "output": spend.usage.output,
                                       "cache_read": spend.usage.cache_read,
                                       "cache_created": spend.usage.cache_created },
                            "cost_usd": spend.cost_usd }),
                    );
                    // Same ceiling as the chat's, held the same way.
                    let cap = spawn.limits.max_budget_usd.filter(|b| *b > 0.0);
                    if let (Some(cap), Some(spent)) = (cap, spend.cost_usd) {
                        if spent > cap && ceiling.is_none() {
                            ceiling = Some((spent, cap));
                            let _ = session.interrupt();
                        }
                    }
                }
                ClaudeEvent::ToolUse { name, input } => {
                    emit_event(
                        &app,
                        serde_json::json!({ "kind": "worker", "task_id": task_id, "name": name, "input": input }),
                    );
                }
                ClaudeEvent::PermissionRequest { request_id, tool_name, input } => {
                    // Surface in the UI and block this thread on the click.
                    let (tx, rx) = mpsc::channel();
                    pending.0.lock().unwrap().insert(request_id.clone(), tx);
                    app.state::<PermLog>().0.lock().unwrap().push((
                        request_id.clone(),
                        label.to_string(),
                        tool_name.clone(),
                    ));
                    let _ = app.emit(
                        "hark-permission",
                        serde_json::json!({
                            "request_id": request_id,
                            "task_id": task_id,
                            "label": label,
                            "tool_name": tool_name,
                            "input": input,
                        }),
                    );
                    let decision = rx
                        .recv_timeout(std::time::Duration::from_secs(300))
                        .unwrap_or(PermissionDecision::Deny);
                    let _ = session.respond_permission(&request_id, decision);
                }
                ClaudeEvent::Result(turn) => {
                    outcome = Some(turn);
                    break;
                }
                _ => {}
            }
        }
        session.shutdown();
        outcome.ok_or_else(|| {
            let (code, stderr) = session.exit_report();
            let status = code.map_or_else(|| "?".to_string(), |c| c.to_string());
            anyhow::anyhow!(hark_plugin_claude::health::exit_error("agent", &status, &stderr))
        })
    })();

    // Ledger before anything else: even failed turns burned tokens.
    if let Ok(turn) = &result {
        let workspace_str = planned.workspace_root.display().to_string();
        record_live_spend(
            &config,
            hark_core::domain::spend::SpendKind::Dispatch,
            &hark_core::domain::spend::SpendMeta {
                task_id: Some(&task_id),
                session_id: Some(&planned.session.session_id),
                workspace: Some(&workspace_str),
                ..Default::default()
            },
            turn,
        );
    }

    let (status, out) = match &result {
        Ok(turn) if !turn.is_error && ceiling.is_none() => (
            WorkerStatus::Done,
            DispatchOut::Done {
                task_id: task_id.clone(),
                summary: turn.raw.clone(),
                cost_usd: turn.cost_usd,
            },
        ),
        Ok(turn) => (
            WorkerStatus::Failed,
            DispatchOut::Failed {
                task_id: task_id.clone(),
                summary: match ceiling {
                    Some((spent, cap)) => format!(
                        "teto de US$ {cap:.2} por turno atingido — este turno já custa ≈US$ {spent:.2}"
                    ),
                    None => turn.raw.clone(),
                },
                cost_usd: turn.cost_usd,
            },
        ),
        Err(err) => (
            WorkerStatus::Failed,
            DispatchOut::Failed {
                task_id: task_id.clone(),
                summary: format!("{err:#}"),
                cost_usd: None,
            },
        ),
    };

    let mut gstate = state_file::load(&config.data_dir());
    if let Some(record) = gstate.workers.iter_mut().find(|w| w.task_id == task_id) {
        record.status = status;
        if let Ok(turn) = &result {
            record.summary = turn.raw.chars().take(200).collect();
        }
    }
    let _ = state_file::save(&config.data_dir(), &gstate);
    let _ = memory_files::append_state(
        &planned.workspace_root,
        &format!("- {} {task_id} [{:?}] {instruction}", now_iso(), status),
    );
    Ok(out)
}

#[derive(Serialize)]
struct SpendAggOut {
    key: String,
    cost_usd: f64,
    input: u64,
    output: u64,
    cache_read: u64,
    cache_created: u64,
    turns: u64,
    errors: u64,
}

impl From<hark_core::ports::SpendAgg> for SpendAggOut {
    fn from(a: hark_core::ports::SpendAgg) -> Self {
        Self {
            key: a.key,
            cost_usd: a.cost_usd,
            input: a.usage.input,
            output: a.usage.output,
            cache_read: a.usage.cache_read,
            cache_created: a.usage.cache_created,
            turns: a.turns,
            errors: a.errors,
        }
    }
}

fn spend_group(group: &str) -> hark_core::ports::SpendGroup {
    use hark_core::ports::SpendGroup;
    match group {
        "model" => SpendGroup::Model,
        "label" => SpendGroup::Label,
        "workspace" => SpendGroup::Workspace,
        "day" => SpendGroup::Day,
        "session" => SpendGroup::Session,
        "task" => SpendGroup::Task,
        _ => SpendGroup::Kind,
    }
}

/// Ledger aggregation for the UI. `source` keeps USD (live) and token
/// history (jsonl) apart — the invariant of the whole ledger.
#[tauri::command(async)]
fn spend_summary(
    since: Option<String>,
    group: String,
    source: String,
    workspace: Option<String>,
) -> Result<Vec<SpendAggOut>, String> {
    use hark_core::ports::{SpendLedger, SpendQuery};
    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let query = SpendQuery {
        since,
        group: spend_group(&group),
        source: if source == "jsonl" {
            hark_core::domain::spend::SpendSource::Jsonl
        } else {
            hark_core::domain::spend::SpendSource::Live
        },
        // The project window scopes every number to its own directory.
        workspace: workspace.map(|w| hark_core::config::expand_home(&w)),
    };
    Ok(store
        .spend_summary(&query)
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(SpendAggOut::from)
        .collect())
}

#[tauri::command(async)]
fn spend_top_sessions(since: String, limit: usize) -> Result<Vec<SpendAggOut>, String> {
    use hark_core::ports::{SessionStore, SpendLedger};
    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let mut aggs: Vec<SpendAggOut> = store
        .spend_top_sessions(&since, limit)
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(SpendAggOut::from)
        .collect();
    // Session ids mean nothing to a human: swap in the session title.
    for agg in &mut aggs {
        if let Ok(Some(path)) = store.session_path(&agg.key) {
            if let Ok(Some((summary, _, _))) = store.file_state(&path) {
                if let Some(title) = summary.title.or(summary.last_prompt) {
                    agg.key = friendly_session_name(&title);
                }
            }
        }
    }
    Ok(aggs)
}

/// Ask sessions are titled by their own prompt, which starts with the
/// snapshot header — useless on a list of expensive sessions. Everything
/// else keeps its real title, clipped.
fn friendly_session_name(title: &str) -> String {
    if let Some(rest) = title.strip_prefix("Contexto gerado em: ") {
        let when = rest.get(..16).unwrap_or(rest).replace('T', " ");
        return format!("pergunta ao hark · {when}");
    }
    title.chars().take(48).collect()
}

#[derive(Serialize)]
struct ContextWeight {
    /// input + cache_read + cache_created of the session's last live turn.
    last_total_tokens: u64,
    /// The same total split into its parts, so the UI can draw the window
    /// like the CLI does: reused cache, fresh cache, new prompt.
    cache_read: u64,
    cache_created: u64,
    input: u64,
    output: u64,
    context_window: Option<u64>,
    pct: Option<f64>,
}

/// How full a session's context window is, from its last live turn.
#[tauri::command(async)]
fn session_context_weight(session_id: String) -> Result<ContextWeight, String> {
    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let w = store
        .last_context_weight(&session_id)
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    Ok(ContextWeight {
        last_total_tokens: w.total,
        cache_read: w.cache_read,
        cache_created: w.cache_created,
        input: w.input,
        output: w.output,
        context_window: w.context_window,
        pct: w
            .context_window
            .filter(|c| *c > 0)
            .map(|c| (w.total as f64 / c as f64).min(1.0)),
    })
}

#[derive(Serialize)]
struct SessionStats {
    title: Option<String>,
    /// Session log size on disk: the weight a resume drags along.
    size_mb: f64,
    /// Lines in the log (rough message/event count).
    entries: usize,
    last_ts: Option<String>,
}

/// Cheap local stats for one session (drives the scope popover). The size
/// is the same signal the gate uses to warn about expensive resumes.
#[tauri::command(async)]
fn session_stats(session_id: String) -> Result<SessionStats, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let path = store
        .session_path(&session_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| ui("sessão não está no índice", "session is not in the index"))?;
    let (title, last_ts) = store
        .file_state(&path)
        .map_err(|e| e.to_string())?
        .map(|(s, _, _)| (s.title, s.last_ts))
        .unwrap_or_default();
    let size_mb = std::fs::metadata(&path)
        .map(|m| m.len() as f64 / 1_048_576.0)
        .unwrap_or(0.0);
    let entries = std::fs::read_to_string(&path)
        .map(|c| c.lines().count())
        .unwrap_or(0);
    Ok(SessionStats {
        title,
        size_mb,
        entries,
        last_ts,
    })
}

/// Sessions a human is holding at a terminal, ours or anyone's.
///
/// `claude agents --json` costs a subprocess, and every window asks the
/// same question while a takeover is on screen, so the answer is shared
/// for a beat. The listing is the whole signal: a session that ended
/// leaves it.
/// Sessions our workers released recently (domain::owner::Released).
fn released() -> &'static std::sync::Mutex<hark_core::domain::owner::Released> {
    static CELL: std::sync::OnceLock<std::sync::Mutex<hark_core::domain::owner::Released>> = std::sync::OnceLock::new();
    CELL.get_or_init(|| std::sync::Mutex::new(hark_core::domain::owner::Released::default()))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// A worker is gone: its session stays "ours" for the grace period. A
/// fresh chat's spec carries no id; the registry row has it.
fn release_session(from_spec: Option<&str>, task_id: &str) {
    let sid = from_spec
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| state_file::load(&Config::load().data_dir()).workers.iter().find(|w| w.task_id == task_id).map(|w| w.session_id.clone()))
        .filter(|s| !s.is_empty());
    if let Some(sid) = sid {
        released().lock().unwrap().release(&sid, now_ms());
    }
}

/// End the agent processes a previous run of Hark left behind. Runs once
/// at boot, when this run has spawned nothing yet.
fn reap_strays() {
    use hark_core::ports::LiveSessions;
    let config = Config::load();
    let gstate = state_file::load(&config.data_dir());
    let mut driven: Vec<String> =
        gstate.workers.iter().map(|w| w.session_id.clone()).filter(|s| !s.is_empty()).collect();
    driven.extend(gstate.hark_chat_session.iter().cloned());
    if driven.is_empty() {
        return;
    }
    let listing = hark_plugin_claude::live::ClaudeAgentsCli { claude_bin: config.claude_bin_resolved() }
        .list()
        .unwrap_or_default();
    for pid in hark_core::domain::owner::strays(&listing, &driven, platform::abandoned) {
        let outcome = platform::terminate(pid);
        hark_core::adapters::diag_log::DiagLog::open(&config.data_dir())
            .append(&format!("boot: stray agent pid {pid} from a previous run ended ({outcome:?})"));
    }
}

#[tauri::command(async)]
fn session_owners(
    live: State<'_, LiveWorkers>,
) -> Result<Vec<hark_core::domain::owner::Owner>, String> {
    use hark_core::ports::LiveSessions;
    type OwnersCache =
        std::sync::Mutex<Option<(std::time::Instant, Vec<hark_core::domain::owner::Owner>)>>;
    static CACHE: std::sync::OnceLock<OwnersCache> = std::sync::OnceLock::new();
    // One period of the front's poll (App.tsx, 3s): every window asking
    // within it gets the same listing, so a takeover on screen costs ONE
    // `claude agents` spawn per period, not one per window per tick. At
    // 1.2s against a 2.5s poll every single tick missed and spawned —
    // 0.4s of wall clock each, forever, on an idle app.
    const TTL: std::time::Duration = std::time::Duration::from_millis(3000);

    // Sessions Hark is driving itself are not takeovers. A spec carries
    // the id only when it resumed one: a fresh chat's id arrives later,
    // through SessionStarted, and lands in the registry — so the registry
    // and the general chat's own id count too. Without them a chat opened
    // in Hark itself read as "held at a terminal" the moment the CLI
    // listed its own worker (30/10: `claude agents` now calls every
    // session interactive, headless ones included).
    let ours: Vec<String> = {
        let handles = live.0.lock().unwrap();
        let mut ids: Vec<String> = handles.values().map(|h| h.spec.session_id.clone()).filter(|s| !s.is_empty()).collect();
        // Only the registry rows of workers alive NOW: a session Hark once
        // drove and let go is somebody else's to take over.
        let gstate = state_file::load(&Config::load().data_dir());
        ids.extend(
            gstate.workers.iter().filter(|w| handles.contains_key(&w.task_id)).map(|w| w.session_id.clone()).filter(|s| !s.is_empty()),
        );
        if handles.contains_key(HARK_CHAT_TASK) {
            ids.extend(gstate.hark_chat_session.iter().cloned());
        }
        // And the ones our workers let go seconds ago: the listing lags.
        ids.extend(released().lock().unwrap().still_ours(now_ms(), hark_core::domain::owner::GRACE_MS));
        ids
    };

    let cell = CACHE.get_or_init(|| std::sync::Mutex::new(None));
    let mut slot = cell.lock().unwrap();
    if let Some((at, owners)) = slot.as_ref() {
        if at.elapsed() < TTL {
            let cached = owners.clone();
            return Ok(cached
                .into_iter()
                .filter(|o| !ours.contains(&o.session_id))
                .collect());
        }
    }
    let config = Config::load();
    let listing = hark_plugin_claude::live::ClaudeAgentsCli {
        claude_bin: config.claude_bin_resolved(),
    }
    .list()
    .unwrap_or_default();
    let owners = hark_core::domain::owner::terminal_owners(&listing, &ours);
    *slot = Some((std::time::Instant::now(), owners.clone()));
    Ok(owners)
}

#[derive(Serialize)]
struct RepoChanges {
    root: String,
    changes: Vec<hark_core::domain::repo::FileChange>,
}

/// Every changed file of the repository a workspace belongs to: the diff
/// panel's list. Zero tokens, two `git` reads, no cache (it is opened on
/// purpose, and a stale list is worse than a 30 ms read).
#[tauri::command(async)]
fn repo_changes(workspace: String) -> Result<RepoChanges, String> {
    let (root, changes) = GitCli::changes(&workspace).ok_or("not a repository")?;
    Ok(RepoChanges { root, changes })
}

/// The unified diff of one changed file. The path is relative to the
/// root and must stay inside it: a climb is refused before git sees it.
#[tauri::command(async)]
fn repo_diff(workspace: String, path: String) -> Result<String, String> {
    if path.is_empty() || path.starts_with('/') || path.split('/').any(|seg| seg == "..") {
        return Err(format!("{path}: not a path inside the repository"));
    }
    let (root, changes) = GitCli::changes(&workspace).ok_or("not a repository")?;
    let untracked = changes.iter().any(|c| c.path == path && c.untracked);
    GitCli::diff_file(&root, &path, untracked).ok_or_else(|| format!("{path}: git could not diff it"))
}

// ---- the browser panel: a child webview over the rail (phase 10.7) ----
//
// A real page beside the chat, not an iframe: sites refuse frames, and a
// child webview has its own origin, cookies and history. It is a webview
// of the main window with no capability of its own, so the page never
// reaches a Tauri command; the front only moves it around and navigates
// it. Behind tauri's `unstable` feature (`Window::add_child`).

const BROWSER_LABEL: &str = "browser";

/// The marking that is on in the browser panel's page, by its token. A
/// page reaches nothing of Hark's, so the marks come back as an address
/// of Hark's own scheme the page tries to go to: the trip is cancelled
/// here, and what the address carries is read by a guard
/// (`domain::browser_marks`), only while this holds the token it names.
#[derive(Default)]
struct BrowserMarking(Mutex<Option<String>>);

/// A number for one turn of marking: nobody chose it and nothing of the
/// page's is in it.
fn mark_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let part = || std::collections::hash_map::RandomState::new().build_hasher().finish();
    format!("{:016x}{:016x}", part(), part())
}

/// The page is another page now, or none: its marker went with it.
fn browser_marking_off(app: &AppHandle) {
    if let Ok(mut held) = app.state::<BrowserMarking>().0.lock() {
        *held = None;
    }
}

/// On Linux Tauri packs a child webview into the window's vertical GTK
/// box, where it stacks under the app at full width and no bounds can
/// move it; and under Wayland no window can be placed by its client, so
/// a window of its own is no answer either. So the GTK tree is rearranged
/// once: the app's own webview and the page go into a `gtk::Overlay`,
/// the page on top, and from then on its margins are its position and
/// its size request its size, all in logical pixels like the DOM's.
#[cfg(target_os = "linux")]
fn gtk_place(wv: &tauri::Webview, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    wv.with_webview(move |pw| {
        use gtk::prelude::*;
        let page = pw.inner();
        let Some(parent) = page.parent() else { return };
        // Fresh from Tauri the page sits in the window's box, under the
        // overlay `gtk_overlay_setup` built at boot; it moves on top.
        if let Ok(vbox) = parent.downcast::<gtk::Box>() {
            let page_widget: gtk::Widget = page.clone().upcast();
            let Some(overlay) = vbox.children().into_iter().find_map(|c| c.downcast::<gtk::Overlay>().ok()) else {
                return;
            };
            vbox.remove(&page_widget);
            overlay.add_overlay(&page_widget);
            overlay.show_all();
        }
        page.set_halign(gtk::Align::Start);
        page.set_valign(gtk::Align::Start);
        page.set_margin_start(x.round().max(0.0) as i32);
        page.set_margin_top(y.round().max(0.0) as i32);
        page.set_size_request(w.max(1.0).round() as i32, h.max(1.0).round() as i32);
        page.show();
    })
    .map_err(|e| e.to_string())
}

/// At boot, before the app has painted a frame: its webview moves from
/// the window's vertical box into a `gtk::Overlay`, so a page can later
/// sit on top of it. Done now because moving a webview that has already
/// painted left the window on its last frame until the next input
/// event; a webview that has not painted yet has nothing to lose.
#[cfg(target_os = "linux")]
fn gtk_overlay_setup(main: &tauri::WebviewWindow) {
    let wv: &tauri::Webview = main.as_ref();
    let _ = wv.with_webview(|pw| {
        use gtk::prelude::*;
        let app_view = pw.inner();
        let Some(parent) = app_view.parent() else { return };
        let Ok(vbox) = parent.downcast::<gtk::Box>() else { return };
        let app_widget: gtk::Widget = app_view.clone().upcast();
        vbox.remove(&app_widget);
        let overlay = gtk::Overlay::new();
        overlay.add(&app_widget);
        vbox.pack_start(&overlay, true, true, 0);
        vbox.show_all();
    });
}

/// Put the page where the panel's body is, however this desktop does it.
fn browser_put(app: &AppHandle, wv: &tauri::Webview, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let _ = app;
        gtk_place(wv, x, y, w, h)
    }
    #[cfg(not(target_os = "linux"))]
    browser_place(app, wv, x, y, w, h)
}

fn browser_url(raw: &str) -> Result<tauri::Url, String> {
    let text = raw.trim();
    if text.is_empty() {
        return Err("empty url".into());
    }
    let with_scheme = if text.contains("://") { text.to_string() } else { format!("https://{text}") };
    let url = tauri::Url::parse(&with_scheme).map_err(|e| format!("{raw}: {e}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("{raw}: only http(s) pages open here"));
    }
    Ok(url)
}

#[cfg(not(target_os = "linux"))]
fn browser_rect(x: f64, y: f64, w: f64, h: f64) -> tauri::Rect {
    tauri::Rect {
        position: tauri::Position::Logical(tauri::LogicalPosition { x, y }),
        size: tauri::Size::Logical(tauri::LogicalSize { width: w.max(1.0), height: h.max(1.0) }),
    }
}

/// Put the webview where the panel's body is, then READ BACK where it
/// landed: the first build (29/10) sat a bar's height above the body on
/// macOS, and the exact cause (title-bar overlay, flipped frames) is not
/// visible from here. A small, consistent delta is compensated on the
/// spot; anything larger is only logged, so the diag tells the story.
#[cfg(not(target_os = "linux"))]
fn browser_place(app: &AppHandle, wv: &tauri::Webview, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let window = wv.window();
    let scale = window.scale_factor().unwrap_or(1.0);
    // The first real run put the page a bar's height ABOVE where the DOM
    // measured it, and reading the position back showed no delta: the
    // child is placed against the content area, which on macOS with the
    // overlay title bar is the window minus its title strip, while the
    // DOM (a full-size content view) measures from the window's top. The
    // strip's height is outer minus inner; it goes onto y when present.
    let pad = match (window.outer_size(), window.inner_size()) {
        (Ok(outer), Ok(inner)) if outer.height > inner.height => (outer.height - inner.height) as f64 / scale,
        _ => 0.0,
    };
    let y = y + pad;
    wv.set_bounds(browser_rect(x, y, w, h)).map_err(|e| e.to_string())?;
    if let Ok(pos) = wv.position() {
        let (gx, gy) = (pos.x as f64 / scale, pos.y as f64 / scale);
        let (dx, dy) = (gx - x, gy - y);
        if dx.abs() > 1.0 || dy.abs() > 1.0 {
            diag(app, &format!("browser bounds: asked ({x:.0},{y:.0} {w:.0}x{h:.0}) got ({gx:.0},{gy:.0}) scale {scale}"));
            if dx.abs() < 120.0 && dy.abs() < 120.0 {
                wv.set_bounds(browser_rect(x - dx, y - dy, w, h)).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// Open (or move and navigate) the browser webview at the given logical
/// bounds inside the main window.
#[tauri::command]
fn browser_open(app: AppHandle, url: String, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let url = browser_url(&url)?;
    if let Some(existing) = app.get_webview(BROWSER_LABEL) {
        browser_put(&app, &existing, x, y, w, h)?;
        browser_marking_off(&app);
        existing.navigate(url).map_err(|e| e.to_string())?;
        return existing.show().map_err(|e| e.to_string());
    }
    let main = app.get_webview_window("main").ok_or("no main window")?;
    let window: tauri::Window = main.as_ref().window();
    browser_marking_off(&app);
    let heard = app.clone();
    let builder = tauri::webview::WebviewBuilder::new(BROWSER_LABEL, tauri::WebviewUrl::External(url)).zoom_hotkeys_enabled(true).on_navigation(move |to| {
        use hark_core::domain::browser_marks;
        if to.scheme() != browser_marks::SCHEME {
            return true;
        }
        // Hark's own scheme is never a place to go. What the address
        // carries is the page's word: read by the guard, and only while
        // the person has marking on.
        let token = heard.state::<BrowserMarking>().0.lock().ok().and_then(|held| held.clone());
        if let Some(marks) = browser_marks::read(to.as_str(), token.as_deref()) {
            let _ = heard.emit("hark-browser-marks", serde_json::json!({ "marks": marks }));
        }
        false
    });
    let wv = window
        .add_child(builder, tauri::LogicalPosition { x, y }, tauri::LogicalSize { width: w.max(1.0), height: h.max(1.0) })
        .map_err(|e| e.to_string())?;
    {
        let window = wv.window();
        let sizes = match (window.outer_size(), window.inner_size()) {
            (Ok(o), Ok(i)) => format!("outer {}x{} inner {}x{}", o.width, o.height, i.width, i.height),
            _ => "sizes unknown".into(),
        };
        diag(&app, &format!("browser open: asked ({x:.0},{y:.0} {w:.0}x{h:.0}) window {sizes}"));
    }
    browser_put(&app, &wv, x, y, w, h)
}

#[tauri::command]
fn browser_bounds(app: AppHandle, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let Some(wv) = app.get_webview(BROWSER_LABEL) else { return Ok(()) };
    browser_put(&app, &wv, x, y, w, h)
}

#[tauri::command]
fn browser_navigate(app: AppHandle, url: String) -> Result<(), String> {
    let wv = app.get_webview(BROWSER_LABEL).ok_or("browser closed")?;
    browser_marking_off(&app);
    wv.navigate(browser_url(&url)?).map_err(|e| e.to_string())
}

/// Marking on or off in the page: on, Hark's marker is evaluated there
/// with a new token; off, the marker cleans up after itself and nothing
/// the page says is read any more. The script is Hark's own text and the
/// token is the only thing put into it.
#[tauri::command]
fn browser_mark(app: AppHandle, on: bool) -> Result<(), String> {
    use hark_core::domain::browser_marks;
    let wv = app.get_webview(BROWSER_LABEL).ok_or("browser closed")?;
    if !on {
        browser_marking_off(&app);
        return wv.eval(browser_marks::SCRIPT_OFF).map_err(|e| e.to_string());
    }
    let token = mark_token();
    let js = browser_marks::script(&token).ok_or("marking: no token")?;
    *app.state::<BrowserMarking>().0.lock().map_err(|e| e.to_string())? = Some(token);
    wv.eval(js).map_err(|e| e.to_string())
}

/// Whether this system can hand over a picture of the page. macOS only
/// for now: the window offers the picture where it can be taken.
#[tauri::command]
fn browser_can_shoot() -> bool {
    cfg!(target_os = "macos")
}

/// A picture of what the page shows now, marks and all, as png bytes for
/// the chat's field. Only pixels leave the page, and they pass the guard
/// (`domain::browser_shot`) before they reach the window: a png of a
/// sane size, or nothing.
#[tauri::command]
async fn browser_shot(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let wv = app.get_webview(BROWSER_LABEL).ok_or("browser closed")?;
    let (tx, rx) = std::sync::mpsc::channel::<Result<Vec<u8>, String>>();
    page_picture(&wv, tx)?;
    // The system answers on the main thread, later: wait for it off it.
    let png = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(8)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "the page did not hand over a picture".to_string())??;
    hark_core::domain::browser_shot::check(&png)?;
    Ok(tauri::ipc::Response::new(png))
}

/// Ask the system's webview for a picture of itself; the answer, png
/// bytes or why not, goes down the channel when the system has it.
#[cfg(target_os = "macos")]
fn page_picture(wv: &tauri::Webview, tx: std::sync::mpsc::Sender<Result<Vec<u8>, String>>) -> Result<(), String> {
    wv.with_webview(move |pw| {
        use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
        use objc2_foundation::{NSDictionary, NSError};
        use objc2_web_kit::WKWebView;
        let handle = pw.inner() as *const WKWebView;
        if handle.is_null() {
            let _ = tx.send(Err("the page has no view".into()));
            return;
        }
        // SAFETY: on macOS the platform webview's handle is the WKWebView
        // tauri made for this page, alive while this closure runs on the
        // main thread, where every call below has to be made.
        let view: &WKWebView = unsafe { &*handle };
        let done = block2::RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
            // SAFETY: the system hands over a valid image or null.
            let png = unsafe { image.as_ref() }
                .and_then(|image| image.TIFFRepresentation())
                .and_then(|tiff| NSBitmapImageRep::imageRepWithData(&tiff))
                // SAFETY: an empty properties dictionary asks for the defaults.
                .and_then(|rep| unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) })
                .map(|data| data.to_vec());
            let _ = tx.send(png.ok_or_else(|| "the page gave no picture".to_string()));
        });
        // SAFETY: no configuration means the visible part at its own size;
        // the block is kept by the system until it has been called.
        unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &done) };
    })
    .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
fn page_picture(_wv: &tauri::Webview, _tx: std::sync::mpsc::Sender<Result<Vec<u8>, String>>) -> Result<(), String> {
    Err("a picture of the page is taken on macOS only, for now".into())
}

/// Back, forward or reload: history lives in the page's webview.
#[tauri::command]
fn browser_history(app: AppHandle, action: String) -> Result<(), String> {
    let wv = app.get_webview(BROWSER_LABEL).ok_or("browser closed")?;
    browser_marking_off(&app);
    let js = match action.as_str() {
        "back" => "history.back()",
        "forward" => "history.forward()",
        "reload" => "location.reload()",
        other => return Err(format!("{other}: unknown action")),
    };
    wv.eval(js).map_err(|e| e.to_string())
}

/// The page's current address, for the bar.
#[tauri::command]
fn browser_url_now(app: AppHandle) -> Result<Option<String>, String> {
    Ok(app.get_webview(BROWSER_LABEL).and_then(|wv| wv.url().ok()).map(|u| u.to_string()))
}

/// The page's tab went behind another: the webview sits above the
/// window, so it is hidden, still loaded.
#[tauri::command]
fn browser_hide(app: AppHandle) -> Result<(), String> {
    let Some(wv) = app.get_webview(BROWSER_LABEL) else { return Ok(()) };
    wv.hide().map_err(|e| e.to_string())
}

/// The page's tab is on screen again: the same page, as it was.
#[tauri::command]
fn browser_show(app: AppHandle) -> Result<(), String> {
    let Some(wv) = app.get_webview(BROWSER_LABEL) else { return Ok(()) };
    wv.show().map_err(|e| e.to_string())
}

#[tauri::command]
fn browser_close(app: AppHandle) -> Result<(), String> {
    browser_marking_off(&app);
    let Some(wv) = app.get_webview(BROWSER_LABEL) else { return Ok(()) };
    wv.close().map_err(|e| e.to_string())
}

/// Git state for a set of task workspaces, in one call.
///
/// Zero tokens: three `git` reads per repository, cached for a couple of
/// seconds so a re-render never shells out again. Directories that are
/// not repositories (or that git cannot reach) are simply absent from
/// the map — the UI shows nothing rather than a wrong branch.
#[tauri::command(async)]
fn repo_states(
    paths: Vec<String>,
) -> Result<std::collections::HashMap<String, hark_core::domain::repo::RepoState>, String> {
    type StateCache = std::sync::Mutex<
        std::collections::HashMap<
            String,
            (std::time::Instant, Option<hark_core::domain::repo::RepoState>),
        >,
    >;
    static CACHE: std::sync::OnceLock<StateCache> = std::sync::OnceLock::new();
    const TTL: std::time::Duration = std::time::Duration::from_secs(3);

    let cell = CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    let mut out = std::collections::HashMap::new();
    // Distinct paths only: several tasks commonly share one workspace.
    let mut seen: Vec<String> = Vec::new();
    for path in paths {
        if path.is_empty() || seen.contains(&path) {
            continue;
        }
        seen.push(path.clone());
        let fresh = {
            let slot = cell.lock().unwrap();
            match slot.get(&path) {
                Some((at, state)) if at.elapsed() < TTL => Some(state.clone()),
                _ => None,
            }
        };
        let state = match fresh {
            Some(state) => state,
            None => {
                let read = GitCli::work_tree(&path);
                cell.lock()
                    .unwrap()
                    .insert(path.clone(), (std::time::Instant::now(), read.clone()));
                read
            }
        };
        if let Some(state) = state {
            out.insert(path, state);
        }
    }
    Ok(out)
}

#[derive(Serialize)]
pub(crate) struct CrossrefOut {
    pub(crate) title: String,
    #[allow(dead_code)]
    pub(crate) session_id: String,
    /// The attributed, closed context block to travel inside the message.
    pub(crate) block: String,
    pub(crate) lines: usize,
}

/// Does this sentence cite ANOTHER conversation? If so, resolve it in the
/// local index and pull the lines about the sentence's subject. Zero
/// tokens: grammar + index + log file, all on this machine (FASE 8.2).
#[tauri::command(async)]
fn crossref_context(utterance: String) -> Result<Option<CrossrefOut>, String> {
    crossref_lookup(utterance)
}

/// The same lookup for in-process callers (voice_execute), free of the
/// command macro's namespace.
pub(crate) fn crossref_lookup(utterance: String) -> Result<Option<CrossrefOut>, String> {
    use hark_core::domain::{crossref, funnel, matching};
    use hark_core::ports::SessionStore;
    let Some(reference) = crossref::detect(&utterance) else {
        return Ok(None);
    };
    let hits = session_hits(&reference.query, 8)?;
    let leads: Vec<funnel::SessionLead> = hits
        .into_iter()
        .map(|h| funnel::SessionLead {
            session_id: h.session_id,
            title: h.title,
            cwd: h.cwd,
            last_ts: h.last_ts,
            last_prompt: h.last_prompt,
        })
        .collect();
    // A citation feeds context, it does not execute anything — so unlike a
    // dispatch target, an ambiguous best-match is acceptable and visible.
    let hit = match funnel::rank_sessions(&reference.query, leads) {
        matching::Match::Hit(h) => h,
        matching::Match::Ambiguous(mut hs) if !hs.is_empty() => hs.remove(0),
        _ => return Ok(None),
    };
    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let Some(path) = store.session_path(&hit.session_id).map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let content = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let entries: Vec<_> = content
        .lines()
        .filter_map(hark_core::domain::transcript::parse_entry)
        .collect();
    // Terms come from the WHOLE instruction: the excerpt is about what the
    // user is doing, not about the citation wording.
    let terms = matching::significant(&utterance);
    let excerpt = crossref::excerpt_about(&entries, &terms, 800);
    if excerpt.is_empty() {
        return Ok(None);
    }
    let lines = excerpt.lines().count();
    Ok(Some(CrossrefOut {
        block: crossref::context_block(&hit.title, &excerpt),
        title: hit.title,
        session_id: hit.session_id,
        lines,
    }))
}

#[derive(Serialize)]
struct MirrorOut {
    entries: Vec<hark_core::domain::transcript::Entry>,
    /// Bytes consumed so far — pass it back to read only what is new.
    offset: u64,
}

/// Follow a session's log from a byte offset: the terminal takeover's
/// mirror. The log is append-only and `--resume` writes to the SAME file
/// (verified), so reading what grew is the whole mechanism. Zero tokens,
/// no process, works no matter who is writing.
#[tauri::command(async)]
fn transcript_since(session_id: String, offset: u64) -> Result<MirrorOut, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let path = store
        .session_path(&session_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| ui("sessão não está no índice", "session is not in the index"))?;
    // Never more than this in one read: a chat held at a terminal can be
    // a desktop session of hundreds of megabytes, and a mirror that
    // started from zero parsed all of it and froze the window (10/11).
    // Far behind, the mirror shows the newest turns and moves on.
    const MIRROR_MAX_BYTES: u64 = 8 << 20;
    const MIRROR_MAX_ENTRIES: usize = 400;
    let grew = hark_core::adapters::log_read::read_since(
        std::path::Path::new(&path),
        offset,
        MIRROR_MAX_BYTES,
    )
    .map_err(|e| e.to_string())?;
    Ok(MirrorOut {
        entries: hark_core::domain::transcript::tail_entries(grew.text.lines(), MIRROR_MAX_ENTRIES),
        offset: grew.next,
    })
}

#[derive(Serialize)]
struct TranscriptOut {
    /// The session's own title, as shown in Claude Code.
    session_title: Option<String>,
    entries: Vec<hark_core::domain::transcript::Entry>,
    /// Byte length of the log at read time: where a mirror starts from.
    offset: u64,
}

/// Read-only history of a past session, straight from its log file.
/// Costs nothing: no process spawned, no tokens.
#[tauri::command(async)]
fn read_transcript(session_id: String, limit: Option<usize>) -> Result<TranscriptOut, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    // "vanished:" is the one failure the window may recover from, by
    // taking another session of the same folder. Everything else (a
    // locked index, a bad line) is reported and the chat stays its own.
    let path = store
        .session_path(&session_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("vanished: {}", ui("sessão não está no índice (rode: hark index)", "session is not in the index (run: hark index)")))?;
    let (session_title, _, _) = store
        .file_state(&path)
        .map_err(|e| e.to_string())?
        .map(|(s, o, m)| (s.title, o, m))
        .unwrap_or_default();
    // The tail only: a desktop session can be hundreds of megabytes, and
    // the chat shows its last turns.
    let (entries, offset) =
        hark_core::adapters::log_read::read_tail(std::path::Path::new(&path), limit.unwrap_or(200))
            .map_err(|e| match e.kind() {
                std::io::ErrorKind::NotFound => format!("vanished: {e}"),
                _ => e.to_string(),
            })?;
    Ok(TranscriptOut { session_title, entries, offset })
}

/// Best session for a spoken/typed query, via the same topic search the
/// snapshot uses. Local and free.
#[tauri::command(async)]
fn find_session(query: String) -> Result<Option<serde_json::Value>, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    refresh_histories(&config, &mut store);
    let terms = hark_core::domain::dispatch::significant_terms(&query);
    let hits = store.search_sessions(&terms, 4).map_err(|e| e.to_string())?;
    let data_dir = config.data_dir().display().to_string();
    let hits: Vec<_> = hits
        .into_iter()
        .filter(|s| !hark_core::domain::owner::is_machinery_cwd(s.cwd.as_deref(), &data_dir))
        .collect();
    Ok(hits.first().map(|s| {
        // cwd travels too: it is how a board task with no workspace still
        // resolves to a project window.
        serde_json::json!({ "session_id": s.session_id, "title": s.title, "cwd": s.cwd })
    }))
}

/// One indexed session offered as a recovery candidate.
#[derive(Serialize, Clone)]
pub(crate) struct SessionHit {
    pub(crate) session_id: String,
    /// Never empty: real title, opening prompt, or the id itself.
    pub(crate) title: String,
    pub(crate) cwd: Option<String>,
    pub(crate) last_ts: Option<String>,
    pub(crate) last_prompt: Option<String>,
}

/// The indexed summary of one session (id → path → folded state).
pub(crate) fn session_summary(
    store: &SqliteStore,
    session_id: &str,
) -> Option<hark_core::domain::snapshot::SessionSummary> {
    use hark_core::ports::SessionStore;
    let path = store.session_path(session_id).ok().flatten()?;
    store.file_state(&path).ok().flatten().map(|(s, _, _)| s)
}

/// The name a human recognises this session by.
fn session_label(summary: &hark_core::domain::snapshot::SessionSummary) -> String {
    summary
        .title
        .as_deref()
        .or(summary.last_prompt.as_deref())
        .map(friendly_session_name)
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| summary.session_id.chars().take(8).collect())
}

/// Sessions matching a topic, straight from the local index. Recovering a
/// session someone remembers is a lookup, not an investigation: no agent,
/// no shell archaeology, zero tokens.
fn session_hits(query: &str, limit: usize) -> Result<Vec<SessionHit>, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    // The index only used to move when `ask` ran, so sessions opened since
    // the last question were invisible here. Incremental (mtime + byte
    // offset), so this is milliseconds when nothing changed.
    refresh_histories(&config, &mut store);
    let terms = hark_core::domain::dispatch::significant_terms(query);
    // Overfetch: Hark's own machinery sessions (cwd inside ~/.hark — ask
    // one-shots, the hark-chat worker) are filtered out below, and they
    // match aggressively whenever the query quotes a Hark answer.
    let hits = store
        .search_sessions(&terms, limit * 2)
        .map_err(|e| e.to_string())?;
    let data_dir = config.data_dir().display().to_string();
    Ok(hits
        .into_iter()
        .filter(|s| !hark_core::domain::owner::is_machinery_cwd(s.cwd.as_deref(), &data_dir))
        .take(limit)
        .map(|s| SessionHit {
            title: session_label(&s),
            session_id: s.session_id,
            cwd: s.cwd,
            last_ts: s.last_ts,
            last_prompt: s.last_prompt.map(|p| p.chars().take(120).collect()),
        })
        .collect())
}

/// Sessions where the words were SAID (fase 16): the full-text index of
/// the transcripts, every word in one message, one row per session with
/// the sentence that matched. What changed in the last minutes is read
/// first, inside a small budget. Zero tokens.
#[tauri::command(async)]
fn search_said(query: String, limit: Option<usize>) -> Result<Vec<SessionHit>, String> {
    use hark_core::domain::history_search as hs;
    use hark_core::ports::SessionStore;
    let limit = limit.unwrap_or(8);
    let terms = hs::terms_of(&query);
    if terms.is_empty() {
        return Ok(Vec::new());
    }
    let config = Config::load();
    let mut store = SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    refresh_histories(&config, &mut store);
    let _ = hark_core::adapters::message_index::catch_up(&mut store, Some(std::time::Duration::from_millis(250)));
    let own = config.data_dir().display().to_string();
    let hits = store
        .search_messages(&hs::fts_query(&terms, true), limit * 6, Some(&own))
        .map_err(|e| e.to_string())?;
    let mut seen = std::collections::HashSet::new();
    Ok(hits
        .into_iter()
        .filter(|h| seen.insert(h.session_id.clone()))
        .take(limit)
        .map(|h| SessionHit {
            title: h
                .title
                .as_deref()
                .map(friendly_session_name)
                .filter(|t| !t.trim().is_empty())
                .unwrap_or_else(|| h.session_id.chars().take(8).collect()),
            session_id: h.session_id,
            cwd: h.cwd,
            last_ts: Some(h.ts),
            last_prompt: Some(h.snippet.split_whitespace().collect::<Vec<_>>().join(" ")),
        })
        .collect())
}

/// Search sessions by topic on demand (the "recuperar sessão" picker).
#[tauri::command(async)]
fn session_candidates(query: String, limit: Option<usize>) -> Result<Vec<SessionHit>, String> {
    session_hits(&query, limit.unwrap_or(6))
}

/// Every Claude Code session of one project, newest first, straight from
/// the local index. This is what lets the sidebar show the full history —
/// the board stays the layer of intent on top of it. Zero tokens.
#[tauri::command(async)]
fn project_sessions(path: String) -> Result<Vec<SessionHit>, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    refresh_histories(&config, &mut store);
    let root = hark_core::config::expand_home(&path);
    let all = store.sessions_since("0").map_err(|e| e.to_string())?;
    Ok(all
        .into_iter()
        .filter(|s| {
            s.cwd
                .as_deref()
                .is_some_and(|c| c == root || c.starts_with(&format!("{root}/")))
        })
        .map(|s| SessionHit {
            title: session_label(&s),
            session_id: s.session_id,
            cwd: s.cwd,
            last_ts: s.last_ts,
            last_prompt: s.last_prompt.map(|p| p.chars().take(120).collect()),
        })
        .collect())
}

/// A chat from the history, as the window opens it: its title, its
/// folder, its id. Nothing is written to the board — a task is created
/// on request (05/11), opening a chat is not a request.
#[tauri::command]
fn chat_from_session(session_id: String) -> Result<serde_json::Value, String> {
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    refresh_histories(&config, &mut store);
    let summary = session_summary(&store, &session_id)
        .ok_or_else(|| format!("sessão {session_id} não está no índice"))?;
    Ok(serde_json::json!({
        "title": session_label(&summary),
        "workspace": summary.cwd,
        "session_id": session_id,
    }))
}

#[tauri::command]
fn board_move(title: String, status: hark_core::domain::board::TaskStatus) -> Result<(), String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let tasks = store.board().map_err(|e| e.to_string())?;
    let tasks = hark_core::domain::board::set_status(tasks, &title, status, &now_iso());
    store.save_board(&tasks).map_err(|e| e.to_string())
}

fn with_board<T>(
    f: impl FnOnce(&mut SqliteStore, Vec<hark_core::domain::board::Task>) -> anyhow::Result<T>,
) -> Result<T, String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let tasks = store.board().map_err(|e| e.to_string())?;
    f(&mut store, tasks).map_err(|e| e.to_string())
}

#[tauri::command]
fn board_rename(title: String, new_title: String) -> Result<(), String> {
    with_board(|store, tasks| {
        use hark_core::ports::SessionStore;
        let tasks = hark_core::domain::board::rename(tasks, &title, &new_title, &now_iso());
        store.save_board(&tasks)
    })
}

#[tauri::command]
fn board_pin(title: String) -> Result<(), String> {
    with_board(|store, tasks| {
        use hark_core::ports::SessionStore;
        let tasks = hark_core::domain::board::toggle_pin(tasks, &title);
        store.save_board(&tasks)
    })
}

#[derive(Serialize)]
struct GateOut {
    acao: hark_core::domain::gate::GateAction,
    confianca: f64,
    motivo: String,
    aviso: Option<String>,
    task_alvo: Option<String>,
    needs_confirmation: bool,
    cost_usd: Option<f64>,
}

/// One spoken sentence, classified into an action. Serialized flat so the
/// windows can switch on `kind` the way they already switch on plans.
#[derive(Serialize, Default)]
struct IntentOut {
    kind: String,
    project: Option<String>,
    session_id: Option<String>,
    session_title: Option<String>,
    instruction: Option<String>,
    question: Option<String>,
    options: Vec<IntentOption>,
    cost_usd: Option<f64>,
    /// The light model that classified: the chat row names it instead of "?".
    model: Option<String>,
}

#[derive(Serialize)]
struct IntentOption {
    session_id: String,
    title: String,
    project: Option<String>,
}

/// The fallback that used to be prose.
///
/// When the zero-token grammar does not recognise a sentence, this asks
/// the LIGHT model to place it — with a catalog of the projects and
/// sessions that actually exist, plus the last lines of the conversation.
/// It answers with an action or an honest question, never a paragraph.
/// Cheaper than being wrong: a misrouted sentence used to cost a full
/// ask (~$0.04) and accomplish nothing.
#[tauri::command(async)]
fn classify_utterance(
    app: AppHandle,
    utterance: String,
    recent: Vec<String>,
) -> Result<IntentOut, String> {
    use hark_core::domain::voice_intent as vi;
    use hark_core::ports::SessionStore;

    let config = Config::load();
    let data_dir = config.data_dir();
    let store = SqliteStore::open(&data_dir.join("index.db")).map_err(|e| e.to_string())?;

    // Only sessions Hark can actually resume are offered as targets.
    let since = (Utc::now() - hark_core::chrono::Duration::days(30)).to_rfc3339();
    let sessions: Vec<vi::CatalogSession> = store
        .sessions_since(&since)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|s| {
            s.title.clone().map(|title| vi::CatalogSession {
                id: s.session_id,
                title,
                // The folder name is how a person refers to the project.
                project: s.cwd.as_deref().map(hark_core::domain::project::derive_name),
            })
        })
        .take(hark_core::domain::voice_intent::MAX_SESSIONS)
        .collect();

    // The focus comes from the SAME ledger the spoken plan uses — "nesse
    // chat" has to mean the window the person actually worked in last,
    // not whatever the calling window happened to remember.
    let focus = app
        .state::<voice::ActiveContext>()
        .0
        .lock()
        .unwrap()
        .current()
        .cloned()
        .unwrap_or_default();

    let catalog = vi::IntentCatalog {
        projects: state_file::load(&data_dir)
            .projects
            .iter()
            .map(|p| p.name.clone())
            .collect(),
        sessions,
        focused_project: focus.project_name,
        focused_session: focus.session_id,
        recent_exchange: recent,
    };

    // The free gate: plain questions and small talk never pay the model.
    if !vi::should_classify(&utterance, &catalog) {
        return Ok(IntentOut {
            kind: "question".into(),
            ..Default::default()
        });
    }

    let runner = ask_runner(&config);
    let prompt = vi::build_prompt(&utterance, &catalog);
    let request = hark_core::ports::TurnRequest {
        prompt: &prompt,
        images: &[],
        model: &config.models().light,
        system_prompt: vi::INTENT_SYSTEM_PROMPT,
        schema: vi::INTENT_SCHEMA,
        effort: "low",
    };
    let turn = runner.ask(&request, &mut |_| {}).map_err(|e| e.to_string())?;
    let decision = serde_json::from_str::<vi::IntentDecision>(&turn.raw).unwrap_or_default();
    let plan = vi::resolve(&decision, &catalog, &utterance);

    record_live_spend(
        &config,
        hark_core::domain::spend::SpendKind::Gate,
        &hark_core::domain::spend::SpendMeta {
            label: Some("roteador de voz"),
            outcome: Some(&format!("intent:{}", decision.kind)),
            ..Default::default()
        },
        &turn,
    );

    let mut out = IntentOut {
        cost_usd: turn.cost_usd,
        model: Some(config.models().light.clone()),
        ..Default::default()
    };
    match plan {
        vi::SpokenPlan::OpenProject { project, instruction } => {
            out.kind = "open_project".into();
            out.project = Some(project);
            out.instruction = instruction;
        }
        vi::SpokenPlan::OpenSession { session_id, title, instruction } => {
            out.kind = "open_session".into();
            out.session_id = Some(session_id);
            out.session_title = Some(title);
            out.instruction = instruction;
        }
        vi::SpokenPlan::Dispatch { session_id, instruction } => {
            out.kind = "dispatch".into();
            out.session_id = session_id;
            out.instruction = Some(instruction);
        }
        vi::SpokenPlan::Clarify { question, options } => {
            out.kind = "clarify".into();
            out.question = Some(question);
            out.options = options
                .into_iter()
                .map(|o| IntentOption {
                    session_id: o.id,
                    title: o.title,
                    project: o.project,
                })
                .collect();
        }
        vi::SpokenPlan::Status { session_id } => {
            out.kind = "status".into();
            out.session_id = session_id;
        }
        vi::SpokenPlan::Question => out.kind = "question".into(),
    }
    Ok(out)
}

/// Pure passthrough to the follow-up grammar: what did the user's reply
/// to "terminei lá — quer que eu faça algo?" actually mean.
#[tauri::command]
fn interpret_followup(utterance: String, label: String) -> Result<serde_json::Value, String> {
    use hark_core::domain::followup::{interpret, FollowUp};
    Ok(match interpret(&utterance, &label) {
        FollowUp::GoThere => serde_json::json!({ "kind": "go" }),
        FollowUp::StayHere => serde_json::json!({ "kind": "stay" }),
        FollowUp::DoThere(instruction) => {
            serde_json::json!({ "kind": "do", "instruction": instruction })
        }
        FollowUp::Unrelated => serde_json::json!({ "kind": "unrelated" }),
    })
}


/// The user's config as the settings UI sees it: current values + where
/// the file lives. The file itself stays the source of truth.
#[tauri::command]
fn config_read() -> Result<serde_json::Value, String> {
    let config = Config::load();
    let path = hark_core::config::config_path();
    Ok(serde_json::json!({
        "values": hark_core::config::redacted_json(&config),
        "path": path.display().to_string(),
        "claude_bin_resolved": config.claude_bin_resolved(),
        "whisper_model_resolved": config.whisper_model_path().display().to_string(),
        "data_dir": config.data_dir().display().to_string(),
    }))
}

/// The mother thread's persistent record of ask turns: newest `n` global
/// journal entries as structured Q&A — local file read, zero tokens.
#[tauri::command]
fn journal_recent(n: Option<usize>) -> Vec<hark_core::domain::memory::JournalTurn> {
    let config = Config::load();
    hark_core::adapters::memory_files::read_journal(&config.data_dir(), n.unwrap_or(12))
}

/// Write a flat {key: value} patch into config.toml, preserving comments
/// and unknown keys (hark_core::config::patch_toml). Hot-applies what it
/// can: a changed hotkey re-registers immediately; every window hears
/// config_changed and re-reads (theme, mode default, ceilings).
#[tauri::command]
fn config_write(app: AppHandle, patch: serde_json::Value) -> Result<(), String> {
    let path = hark_core::config::config_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let old_hotkey = Config::load().hotkey;
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let out = hark_core::config::patch_toml(&text, &patch).map_err(|e| e.to_string())?;
    std::fs::write(&path, out).map_err(|e| e.to_string())?;

    // Menu label follows the UI language without a restart.
    if patch.get("ui_language").is_some() {
        #[cfg(target_os = "macos")]
        if let Ok(menu) = build_native_menu(&app) {
            let _ = app.set_menu(menu);
        }
    }
    if let Some(new_hotkey) = patch.get("hotkey").and_then(|v| v.as_str()) {
        if new_hotkey != old_hotkey {
            use tauri_plugin_global_shortcut::GlobalShortcutExt;
            let _ = app.global_shortcut().unregister(old_hotkey.as_str());
            app.global_shortcut()
                .register(new_hotkey)
                .map_err(|e| format!("atalho inválido: {e}"))?;
        }
    }
    let _ = app.emit("hark", serde_json::json!({ "kind": "config_changed" }));
    Ok(())
}

/// config.toml as text, for the editor inside Settings. A fresh install
/// has no file yet: that is empty text, not an error.
#[tauri::command]
fn config_raw_read() -> Result<serde_json::Value, String> {
    let path = hark_core::config::config_path();
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    Ok(serde_json::json!({ "text": text, "path": path.display().to_string() }))
}

/// Write config.toml whole, from the editor inside Settings — after
/// checking it would load. A file that does not parse comes back as
/// defaults, silently, which is the one thing an editor must never be able
/// to cause. Hot-applies like `config_write`: menu language, hotkey, and
/// every window (and the plugin catalog) re-reads.
#[tauri::command]
fn config_raw_write(app: AppHandle, text: String) -> Result<(), String> {
    hark_core::config::validate_toml(&text)?;
    let path = hark_core::config::config_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let before = Config::load();
    std::fs::write(&path, &text).map_err(|e| e.to_string())?;
    let after = Config::load();
    if before.ui_language != after.ui_language {
        #[cfg(target_os = "macos")]
        if let Ok(menu) = build_native_menu(&app) {
            let _ = app.set_menu(menu);
        }
    }
    if before.hotkey != after.hotkey {
        use tauri_plugin_global_shortcut::GlobalShortcutExt;
        let _ = app.global_shortcut().unregister(before.hotkey.as_str());
        app.global_shortcut()
            .register(after.hotkey.as_str())
            .map_err(|e| format!("atalho inválido: {e}"))?;
    }
    let _ = app.emit("hark", serde_json::json!({ "kind": "config_changed" }));
    let _ = app.emit("hark-plugins", ());
    Ok(())
}

/// Voices the desktop's speech engine offers, pt-* first (the answer voice).
#[tauri::command(async)]
fn tts_voices() -> Result<Vec<(String, String)>, String> {
    hark_core::adapters::os_tts_voices().map_err(|e| e.to_string())
}

/// Open a URL or local file with the OS (default browser/app) — NEVER
/// inside the webview: a click must not navigate the app away (that bug
/// turned a project window into the mother and lost the chat).
///
/// Links come from agent output, which a repository can steer, and
/// `open` runs whatever the target's type says. So only web URLs and
/// documents go out (domain::external), judged again after symlinks are
/// resolved: `notes.pdf` pointing at `payload.command` is a command.
/// What the machine knows about itself, for a bug report: build, OS,
/// agents and their versions, the config with secrets masked, and the
/// tail of the app log. Rendered and scrubbed by domain::report.
fn build_bundle(app: &AppHandle) -> hark_core::domain::report::Bundle {
    use hark_core::domain::agents;
    let config = Config::load();
    let os = std::process::Command::new("sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|v| format!("macOS {}", v.trim()))
        .unwrap_or_else(|| std::env::consts::OS.to_string());
    let entries = agents::merge(&config.agents);
    let detected = agents_detected(&config, &entries);
    // Every `--version` is a process spawn (node CLIs take a second each):
    // probed at once, the report waits for the slowest only.
    let agents: Vec<(String, Option<String>)> = std::thread::scope(|scope| {
        let handles: Vec<_> = entries
            .iter()
            .filter(|e| detected.contains(&e.id))
            .map(|e| {
                let bin = if e.plugin == "claude" && e.cmd == "claude" {
                    config.claude_bin_resolved()
                } else {
                    e.cmd.clone()
                };
                let id = e.id.clone();
                scope.spawn(move || (id, hark_core::adapters::registry_fetch::installed_version(&bin)))
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    // Scalars only: the tables (contexts, project budgets, agents' env)
    // name the user's own folders and keys, which are not the bug's.
    let masked = hark_core::config::redacted_json(&config);
    let mut config_lines: Vec<(String, String)> = Vec::new();
    if let Some(obj) = masked.as_object() {
        for (k, v) in obj {
            if !(v.is_object() || v.is_array()) {
                config_lines.push((k.clone(), v.to_string()));
            }
        }
        if let Some(agents_obj) = obj.get("agents").and_then(|a| a.as_object()) {
            for (id, entry) in agents_obj {
                let plugin = entry.get("plugin").and_then(|p| p.as_str()).unwrap_or("");
                let enabled = entry.get("enabled").and_then(|p| p.as_bool()).unwrap_or(true);
                let env_keys: Vec<&str> = entry
                    .get("env")
                    .and_then(|e| e.as_object())
                    .map(|m| m.keys().map(String::as_str).collect())
                    .unwrap_or_default();
                config_lines.push((format!("agents.{id}"), format!("plugin={plugin} enabled={enabled} env_keys={env_keys:?}")));
            }
        }
    }
    let log = app.try_state::<Diag>().map(|d| d.0.tail(200)).unwrap_or_default();
    hark_core::domain::report::Bundle {
        app_version: app.package_info().version.to_string(),
        os,
        arch: std::env::consts::ARCH.to_string(),
        agents,
        config: config_lines,
        log,
    }
}

/// The diagnostic block as the issue would show it, for the dialog's
/// "see what will be sent".
#[tauri::command(async)]
fn report_bundle(app: AppHandle) -> Result<serde_json::Value, String> {
    let bundle = build_bundle(&app);
    Ok(serde_json::json!({
        "markdown": hark_core::domain::report::render(&bundle),
        "version": bundle.app_version,
        "os": bundle.os,
        "arch": hark_core::domain::report::mac_label(&bundle.arch),
        "agents": hark_core::domain::report::agents_line(&bundle.agents),
        "log_lines": bundle.log.len(),
    }))
}

/// The GitHub "new issue" URL with the bug form prefilled. The person
/// opens it in their own browser, under their own account, and edits
/// before submitting. `logs` rides the URL when short enough; otherwise
/// it comes back for the clipboard.
#[tauri::command(async)]
fn report_issue_url(
    app: AppHandle,
    title: String,
    what: String,
    steps: String,
    include_logs: bool,
) -> Result<serde_json::Value, String> {
    use hark_core::domain::report::{agents_line, issue_url, render, IssueFields};
    let bundle = build_bundle(&app);
    let logs = include_logs.then(|| render(&bundle));
    let fields = IssueFields {
        title,
        what,
        steps,
        version: bundle.app_version.clone(),
        arch: bundle.arch.clone(),
        macos: bundle.os.trim_start_matches("macOS ").to_string(),
        agent: agents_line(&bundle.agents),
        logs: logs.clone(),
    };
    let (url, logs_in_url) = issue_url(&fields);
    diag(&app, &format!("report: issue url built ({} chars, logs_in_url={logs_in_url})", url.len()));
    Ok(serde_json::json!({ "url": url, "logs_in_url": logs_in_url, "logs": logs }))
}

/// The whole report as a file under the data dir, for people without
/// GitHub (or with a log too long for a URL): attach or send it by hand.
#[tauri::command(async)]
fn report_save(app: AppHandle, title: String, what: String, steps: String) -> Result<String, String> {
    use hark_core::domain::report::render;
    let bundle = build_bundle(&app);
    let dir = Config::load().data_dir().join("reports");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("hark-report-{}.md", Utc::now().format("%Y%m%d-%H%M%S")));
    let text = format!(
        "# {}

## What happened

{}

## Steps to reproduce

{}

## Diagnostics

{}",
        hark_core::domain::redact::redact(&title),
        hark_core::domain::redact::redact(&what),
        hark_core::domain::redact::redact(&steps),
        render(&bundle)
    );
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    // The file manager, with the file selected: the next step is to drag it.
    let _ = platform::reveal(&path);
    Ok(path.display().to_string())
}

/// Is `gh` here and logged in? Then an issue can be created without the
/// browser round trip — under the person's own account, as before.
#[tauri::command(async)]
fn report_gh_status() -> bool {
    std::process::Command::new("gh")
        .args(["auth", "status"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// `gh issue create` with the full body (logs included when asked): the
/// issue URL comes back, to open for editing.
#[tauri::command(async)]
fn report_gh_create(
    app: AppHandle,
    title: String,
    what: String,
    steps: String,
    include_logs: bool,
) -> Result<String, String> {
    use hark_core::domain::redact::redact;
    use hark_core::domain::report::{agents_line, mac_label, render, REPO};
    let bundle = build_bundle(&app);
    let mut body = format!(
        "### What happened

{}

### Steps to reproduce

{}

### Hark version

{}

### Mac

{}

### macOS version

{}

### Agent CLI and version

{}
",
        redact(&what),
        redact(&steps),
        bundle.app_version,
        mac_label(&bundle.arch),
        bundle.os.trim_start_matches("macOS "),
        agents_line(&bundle.agents)
    );
    if include_logs {
        body.push_str("
### Logs or screenshots

");
        body.push_str(&render(&bundle));
    }
    let dir = std::env::temp_dir();
    let file = dir.join(format!("hark-issue-{}.md", std::process::id()));
    std::fs::write(&file, body).map_err(|e| e.to_string())?;
    let out = std::process::Command::new("gh")
        .args(["issue", "create", "-R", REPO, "--label", "bug", "--title"])
        .arg(redact(&title))
        .arg("--body-file")
        .arg(&file)
        .output()
        .map_err(|e| format!("gh: {e}"))?;
    let _ = std::fs::remove_file(&file);
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("gh issue create: {}", err.trim().chars().take(300).collect::<String>()));
    }
    let url = String::from_utf8_lossy(&out.stdout).trim().lines().last().unwrap_or_default().to_string();
    diag(&app, &format!("report: issue created via gh ({url})"));
    Ok(url)
}

#[tauri::command]
fn open_external(target: String) -> Result<(), String> {
    use hark_core::domain::external::{allowed_file, classify, Opener};
    let arg = match classify(&target)? {
        Opener::Url(url) => url,
        Opener::File(path) => {
            let path = hark_core::config::expand_home(&path.to_string_lossy());
            let real = std::fs::canonicalize(&path).map_err(|e| format!("{path}: {e}"))?;
            let is_file = std::fs::metadata(&real).map(|m| m.is_file()).unwrap_or(false);
            if !is_file || !allowed_file(&real) {
                return Err(format!("refused: {} is not a document", real.display()));
            }
            real.to_string_lossy().into_owned()
        }
    };
    platform::open(&arg)
}

/// What this machine knows about a session before dispatching to it.
pub(crate) fn session_facts(session_id: &str) -> hark_core::domain::precheck::SessionFacts {
    let mut facts = hark_core::domain::precheck::SessionFacts::default();
    let config = Config::load();
    let Ok(store) = SqliteStore::open(&config.data_dir().join("index.db")) else {
        return facts;
    };
    use hark_core::ports::SessionStore;
    if let Ok(Some(path)) = store.session_path(session_id) {
        if let Ok(meta) = std::fs::metadata(&path) {
            facts.size_mb = meta.len() as f64 / 1_048_576.0;
        }
    }
    if let Ok(Some(w)) = store.last_context_weight(session_id) {
        facts.context_pct = w
            .context_window
            .filter(|window| *window > 0)
            .map(|window| w.total as f64 / window as f64);
    }
    facts
}

/// Local, deterministic dispatch warnings (size, context weight) with
/// their actions — zero tokens, numbers always true. This replaces the
/// gate's LLM-authored cost warnings.
#[tauri::command(async)]
fn dispatch_prechecks(
    session_id: String,
) -> Result<Vec<hark_core::domain::precheck::Warning>, String> {
    Ok(hark_core::domain::precheck::prechecks(
        &session_facts(&session_id),
        Config::load().lang(),
    ))
}

/// The pre-execution evaluator: one cheap haiku call that decides where a
/// message goes BEFORE anything expensive runs. Runs with zero tools.
#[tauri::command(async)]
fn evaluate(
    message: String,
    focused_task: Option<String>,
    focused_session: Option<String>,
) -> Result<GateOut, String> {
    use hark_core::domain::gate;
    use hark_core::ports::SessionStore;

    let config = Config::load();
    let store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;

    // Real session title only: mismatch detection is the gate's ONE job.
    // Cost/size warnings are LOCAL now (dispatch_prechecks) — feeding the
    // size into the prompt is how "3.8MB" turned into a hallucinated
    // "MCP caiu" aviso on the confirm modal.
    let mut session_title = None;
    if let Some(sid) = &focused_session {
        if let Ok(Some(path)) = store.session_path(sid) {
            if let Ok(Some((summary, _, _))) = store.file_state(&path) {
                session_title = summary.title;
            }
        }
    }
    let board_lines: Vec<String> = store
        .board()
        .unwrap_or_default()
        .iter()
        .map(|t| format!("- {} [{:?}]", t.title, t.status))
        .collect();

    let ledger_session = focused_session.clone();
    let ctx = gate::GateContext {
        focused_task,
        focused_session,
        focused_session_title: session_title,
        board_lines,
        live_workers: state_file::load(&config.data_dir())
            .workers
            .iter()
            .filter(|w| matches!(w.status, WorkerStatus::Running))
            .map(|w| w.summary.clone())
            .collect(),
    };

    // Same seam as the voice ask: the selected backend's one-shot runner —
    // the gate stopped owning a hand-rolled spawn of the CLI.
    let runner = ask_runner(&config);
    let prompt = gate::build_prompt(&message, &ctx);
    let request = hark_core::ports::TurnRequest {
        prompt: &prompt,
        images: &[],
        model: "haiku",
        system_prompt: gate::GATE_SYSTEM_PROMPT,
        schema: gate::GATE_SCHEMA,
        effort: "low",
    };
    let turn = runner.ask(&request, &mut |_| {}).map_err(|e| e.to_string())?;
    let decision_parse = serde_json::from_str::<hark_core::domain::gate::GateDecision>(&turn.raw);
    // Ledger with the verdict as outcome (feeds the savings counters);
    // a failed parse still cost a haiku turn.
    let outcome = match &decision_parse {
        Ok(d) => format!(
            "gate:{}",
            serde_json::to_string(&d.acao).unwrap_or_default().trim_matches('"')
        ),
        Err(_) => "gate:parse_error".into(),
    };
    record_live_spend(
        &config,
        hark_core::domain::spend::SpendKind::Gate,
        &hark_core::domain::spend::SpendMeta {
            label: Some("avaliador"),
            session_id: ledger_session.as_deref(),
            outcome: Some(&outcome),
            ..Default::default()
        },
        &turn,
    );
    let mut decision = match decision_parse {
        Ok(decision) => decision.sanitized(),
        // No structured answer at all — an agent without a schema mode
        // that did not write JSON. The safe reading is "ask the human":
        // a confirmation on the focused task, never a silent dispatch.
        Err(e) if turn.reply.is_none() && !turn.is_error => hark_core::domain::gate::GateDecision {
            acao: hark_core::domain::gate::GateAction::ContinuarTask,
            confianca: 0.0,
            motivo: format!("avaliador sem resposta estruturada ({e})"),
            aviso: None,
            task_alvo: None,
        },
        Err(e) => return Err(format!("gate parse: {e}")),
    };
    // An aviso citing tools/MCPs or carrying numbers is fabricated by
    // construction (the gate receives neither) — drop it BEFORE it can
    // force a confirmation.
    decision.aviso = hark_core::domain::gate::credible_aviso(decision.aviso.take());
    Ok(GateOut {
        needs_confirmation: decision.needs_confirmation(),
        acao: decision.acao,
        confianca: decision.confianca,
        motivo: decision.motivo,
        aviso: decision.aviso,
        task_alvo: decision.task_alvo,
        cost_usd: turn.cost_usd,
    })
}

/// Slash commands accepted by each workspace's sessions, as announced by
/// the CLI's init event (key "" = the most recent list seen anywhere).
#[derive(Default)]
struct SlashRegistry(Mutex<HashMap<String, Vec<String>>>);

/// Claude Code's built-ins, shown before any worker has run in this
/// workspace. They are CLAUDE's vocabulary: another agent announces its
/// own commands at session start (`available_commands_update`) and has
/// none to show before that — a palette offering /compact to an agent
/// that does not know it is a palette that lies.
const SLASH_FALLBACK: &[&str] =
    &["compact", "context", "usage", "model", "rename", "clear", "review", "init"];

#[tauri::command]
fn slash_commands(
    state: State<'_, SlashRegistry>,
    workspace: Option<String>,
) -> Result<Vec<String>, String> {
    let announced = {
        let map = state.inner().0.lock().unwrap();
        workspace.as_deref().and_then(|w| map.get(w)).or_else(|| map.get("")).cloned()
    };
    Ok(announced.unwrap_or_else(|| {
        let config = Config::load();
        if agent_plugin(&config, &selected_agent(&config)) == "claude" {
            SLASH_FALLBACK.iter().map(|s| s.to_string()).collect()
        } else {
            Vec::new()
        }
    }))
}

/// Local board command spoken by the user ("mostra o log da X"). Resolves the
/// task by term overlap and performs the action; no LLM, no tokens.
/// Unregistered directories a spoken sentence names, as absolute paths.
/// Roots: the parents of every registered project, plus ~/Projects.
fn disk_project_matches(config: &Config, text: &str) -> Vec<String> {
    let registered = load_projects(config);
    let mut roots: Vec<std::path::PathBuf> = registered
        .iter()
        .filter_map(|p| std::path::Path::new(&p.path).parent().map(|d| d.to_path_buf()))
        .collect();
    if let Some(home) = dirs_home() {
        roots.push(home.join("Projects"));
    }
    roots.sort();
    roots.dedup();
    let mut names: Vec<(String, String)> = Vec::new(); // (dir name, abs path)
    for root in roots {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        for e in entries.flatten() {
            let path = e.path();
            if !path.is_dir() {
                continue;
            }
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || registered.iter().any(|p| p.path == path.to_string_lossy()) {
                continue;
            }
            names.push((name, path.to_string_lossy().to_string()));
        }
    }
    let dirs: Vec<&str> = names.iter().map(|(n, _)| n.as_str()).collect();
    hark_core::domain::project::dirs_matching_speech(text, &dirs)
        .into_iter()
        .filter_map(|hit| names.iter().find(|(n, _)| *n == hit).map(|(_, p)| p.clone()))
        .take(4)
        .collect()
}

fn dirs_home() -> Option<std::path::PathBuf> {
    dirs::home_dir()
}

#[tauri::command]
fn task_command(
    text: String,
    focused: Option<String>,
) -> Result<Option<serde_json::Value>, String> {
    use hark_core::domain::task_command::TaskCommand;
    let Some(command) = hark_core::domain::task_command::parse(&text) else {
        // Fallback: "abre <nome>" without the word "projeto" ("ok, então
        // abra workspace fábrica"). Only fires when a REGISTERED project name
        // appears in the sentence — never guesses.
        let lower = text.to_lowercase();
        if ["abre", "abra", "abrir"].iter().any(|v| lower.contains(v)) {
            let config = Config::load();
            let projects = load_projects(&config);
            if let Some(hit) = hark_core::domain::project::find_spoken(&projects, &text) {
                return Ok(Some(serde_json::json!({
                    "kind": "open_project", "title": hit.name, "path": hit.path,
                    "instruction": null,
                })));
            }
            // The Intel 25/08 dead end: nothing registered matched, and the
            // answer was "cadastre o path na mão" — with the directory
            // sitting on disk. Look where projects actually live (the
            // parents of registered ones, ~/Projects as the default) and
            // OFFER what is there. One hit registers and opens; several
            // become a visible choice; zero falls through to the funnel.
            let matches = disk_project_matches(&config, &text);
            match matches.len() {
                0 => {}
                1 => {
                    let path = matches[0].clone();
                    return Ok(Some(match project_add(path) {
                        Ok(entry) => serde_json::json!({
                            "kind": "open_project", "title": entry.name,
                            "path": entry.path, "instruction": null,
                        }),
                        Err(message) => {
                            serde_json::json!({ "kind": "project_error", "title": message })
                        }
                    }));
                }
                _ => {
                    return Ok(Some(serde_json::json!({
                        "kind": "project_offer",
                        "query": text,
                        "candidates": matches,
                    })));
                }
            }
        }
        return Ok(None);
    };
    // Project/file commands resolve without the board.
    match &command {
        TaskCommand::OpenFile { query, project } => {
            return Ok(Some(serde_json::json!({
                "kind": "open_file", "query": query, "project": project,
            })));
        }
        TaskCommand::AddProject { path } => {
            return Ok(Some(match project_add(path.clone()) {
                Ok(entry) => serde_json::json!({
                    "kind": "project_added", "title": entry.name, "path": entry.path,
                }),
                Err(message) => serde_json::json!({
                    "kind": "project_error", "title": message,
                }),
            }));
        }
        TaskCommand::NewChat { project, instruction } => {
            let config = Config::load();
            let projects = load_projects(&config);
            // "abre um chat GEMINI no hark": an agent named in the sentence
            // (before any instruction) opens the chat there — when it is
            // usable here; otherwise the default agent, as ever.
            let head = instruction
                .as_deref()
                .and_then(|i| text.find(i))
                .map(|i| text[..i].to_string())
                .unwrap_or_else(|| text.clone());
            let agent = usable_agent_named(&config, &head);
            return Ok(Some(
                match hark_core::domain::project::find(&projects, project) {
                    Some(hit) => serde_json::json!({
                        "kind": "new_chat", "title": hit.name, "path": hit.path,
                        "instruction": instruction, "agent": agent,
                    }),
                    None => serde_json::json!({ "kind": "not_found", "query": project }),
                },
            ));
        }
        // "troca esse chat pro gemini": the thread in focus moves; the
        // window that owns it does the move (worker_handoff).
        TaskCommand::Handoff { target } => {
            use hark_core::domain::agents;
            let config = Config::load();
            let entries = agents::merge(&config.agents);
            let id = agents::resolve(&entries, &target.to_lowercase())
                .map(|e| e.id.clone())
                .or_else(|| agents::spoken_agent(target, &entries));
            return Ok(Some(match id {
                Some(id) => {
                    let name = agents::resolve(&entries, &id).map(|e| e.name.clone()).unwrap_or_else(|| id.clone());
                    if usable_agent_named(&config, &id).is_some() {
                        serde_json::json!({ "kind": "handoff", "agent": id, "name": name })
                    } else {
                        serde_json::json!({ "kind": "agent_error",
                            "title": format!("{name} não está pronto nesta máquina — instalado e ligado no catálogo?") })
                    }
                }
                None => serde_json::json!({ "kind": "agent_error",
                    "title": format!("não conheço o agente \"{target}\"") }),
            }));
        }
        TaskCommand::OpenProject { query, instruction } => {
            let config = Config::load();
            let projects = load_projects(&config);
            let hit = hark_core::domain::project::find(&projects, query)
                .or_else(|| hark_core::domain::project::find_spoken(&projects, query));
            return Ok(Some(match hit {
                Some(hit) => serde_json::json!({
                    "kind": "open_project", "title": hit.name, "path": hit.path,
                    "instruction": instruction,
                }),
                None => serde_json::json!({ "kind": "not_found", "query": query }),
            }));
        }
        TaskCommand::OpenHq { tab } => {
            return Ok(Some(serde_json::json!({ "kind": "open_hq", "tab": tab })));
        }
        // Both resolve on the window that owns the focused chat: compaction
        // is "/compact" sent to its session, mode goes to worker_set_mode.
        TaskCommand::Compact => {
            return Ok(Some(serde_json::json!({ "kind": "compact" })));
        }
        TaskCommand::SetMode { mode } => {
            return Ok(Some(serde_json::json!({ "kind": "set_mode", "mode": mode })));
        }
        // App-level settings live on the mother window.
        TaskCommand::OpenSettings => {
            return Ok(Some(serde_json::json!({ "kind": "open_settings" })));
        }
        TaskCommand::FindSession { query } => {
            // Every session on this machine is already indexed: recovering
            // one is a local lookup, never an agent digging through logs.
            let hits = session_hits(query, 6)?;
            return Ok(Some(serde_json::json!({
                "kind": "session_candidates", "query": query, "candidates": hits,
            })));
        }
        _ => {}
    }
    // Open/Switch are TARGETING: ambiguity becomes candidates on screen,
    // and a query with no board card falls back to the session index —
    // never a silent best-guess (the 19/08 incident class).
    if let TaskCommand::Open(q) | TaskCommand::Switch { query: q, .. } = &command {
        use hark_core::domain::matching::Match;
        let ranked =
            with_board(|_, tasks| Ok(hark_core::domain::board::find_ranked(&tasks, q)))?;
        return Ok(Some(match ranked {
            Match::Hit(task) => match &command {
                TaskCommand::Open(_) => serde_json::json!({
                    "kind": "open", "title": task.title,
                    "session_id": task.session_ids.last(),
                }),
                _ => {
                    let instruction = match &command {
                        TaskCommand::Switch { instruction, .. } => instruction.clone(),
                        _ => None,
                    };
                    serde_json::json!({
                        "kind": "switch", "title": task.title,
                        "session_id": task.session_ids.last(),
                        "note": task.note,
                        "instruction": instruction,
                    })
                }
            },
            Match::Ambiguous(tasks) => serde_json::json!({
                "kind": "task_candidates", "query": q,
                "candidates": tasks.iter().map(|t| serde_json::json!({
                    "title": t.title,
                    "session_id": t.session_ids.last(),
                    "workspace": t.workspace,
                })).collect::<Vec<_>>(),
            }),
            Match::None => {
                let hits = session_hits(q, 6)?;
                if hits.is_empty() {
                    serde_json::json!({ "kind": "not_found", "query": q })
                } else {
                    serde_json::json!({
                        "kind": "session_candidates", "query": q, "candidates": hits,
                    })
                }
            }
        }));
    }

    // Creating is the window's to do, with the chat it has on screen.
    if let TaskCommand::Create { title } = &command {
        return Ok(Some(serde_json::json!({ "kind": "create_task", "title": title })));
    }
    let query = match &command {
        TaskCommand::Pin(q) | TaskCommand::Archive(q) => q,
        // "fechamos essa task?" names nothing: it means the one on screen.
        TaskCommand::Done(q) => match q.as_deref().filter(|q| !q.is_empty()) {
            Some(q) => q,
            None => match focused.as_deref().filter(|f| !f.is_empty()) {
                Some(f) => f,
                None => {
                    return Ok(Some(serde_json::json!({
                        "kind": "not_found",
                        "query": "nenhuma task focada pra fechar",
                    })))
                }
            },
        },
        // "renomeia (esse chat) para X": the CHAT's name (05/11), never a
        // card's. The window resolves the session — the focused one when
        // the query is empty, a search otherwise — and calls chat_rename.
        TaskCommand::Rename { query, title } => {
            return Ok(Some(serde_json::json!({ "kind": "rename", "query": query, "title": title })));
        }
        TaskCommand::Open(_)
        | TaskCommand::Create { .. }
        | TaskCommand::Switch { .. }
        | TaskCommand::OpenFile { .. }
        | TaskCommand::AddProject { .. }
        | TaskCommand::NewChat { .. }
        | TaskCommand::OpenProject { .. }
        | TaskCommand::OpenHq { .. }
        | TaskCommand::FindSession { .. }
        | TaskCommand::Compact
        | TaskCommand::SetMode { .. }
        | TaskCommand::OpenSettings
        | TaskCommand::Handoff { .. } => {
            unreachable!("handled above")
        }
    };
    with_board(|store, tasks| {
        use hark_core::ports::SessionStore;
        let Some(task) = hark_core::domain::board::find(&tasks, query) else {
            return Ok(Some(serde_json::json!({ "kind": "not_found", "query": query })));
        };
        let title = task.title.clone();
        match &command {
            TaskCommand::Pin(_) => {
                let tasks = hark_core::domain::board::toggle_pin(tasks, &title);
                store.save_board(&tasks)?;
                Ok(Some(serde_json::json!({ "kind": "pinned", "title": title })))
            }
            TaskCommand::Done(_) => {
                let tasks = hark_core::domain::board::set_status(
                    tasks,
                    &title,
                    hark_core::domain::board::TaskStatus::Done,
                    &now_iso(),
                );
                store.save_board(&tasks)?;
                Ok(Some(serde_json::json!({ "kind": "done", "title": title })))
            }
            TaskCommand::Archive(_) => {
                let tasks = hark_core::domain::board::archive(tasks, &title);
                store.save_board(&tasks)?;
                Ok(Some(serde_json::json!({ "kind": "archived", "title": title })))
            }
            TaskCommand::Open(_)
            | TaskCommand::Switch { .. }
            | TaskCommand::OpenFile { .. }
            | TaskCommand::AddProject { .. }
            | TaskCommand::NewChat { .. }
            | TaskCommand::OpenProject { .. }
            | TaskCommand::OpenHq { .. }
            | TaskCommand::FindSession { .. }
            | TaskCommand::Compact
            | TaskCommand::SetMode { .. }
            | TaskCommand::OpenSettings
            | TaskCommand::Create { .. }
            | TaskCommand::Rename { .. }
            | TaskCommand::Handoff { .. } => unreachable!("handled above"),
        }
    })
}

/// A task created on request: by the command ("cria uma task X"), the
/// chat's own offer, or the board. Linked to the chat it was asked in;
/// a chat may carry several. Answers with the card as saved (the title
/// may have gained a "(2)").
#[tauri::command]
fn board_create(
    title: String,
    session_id: Option<String>,
    workspace: Option<String>,
) -> Result<hark_core::domain::board::Task, String> {
    with_board(|store, tasks| {
        use hark_core::ports::SessionStore;
        let (tasks, card) = hark_core::domain::board::create_task(
            tasks,
            title.trim(),
            &now_iso(),
            workspace.as_deref().filter(|w| !w.is_empty()),
            session_id.as_deref().filter(|s| !s.is_empty()),
        );
        store.save_board(&tasks)?;
        Ok(card)
    })
}

/// The Demandas line "N cards parados há semanas" cleared with one verb.
#[tauri::command]
fn board_archive_stale() -> Result<usize, String> {
    with_board(|store, tasks| {
        use hark_core::ports::SessionStore;
        let before = tasks.len();
        let kept = hark_core::domain::board::archive_stale(
            tasks,
            &now_iso(),
            hark_core::domain::demands::STALLED_MAX_DAYS,
        );
        store.save_board(&kept)?;
        Ok(before - kept.len())
    })
}

#[tauri::command]
fn board_archive(title: String) -> Result<(), String> {
    use hark_core::ports::SessionStore;
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    let tasks = store.board().map_err(|e| e.to_string())?;
    let tasks = hark_core::domain::board::archive(tasks, &title);
    store.save_board(&tasks).map_err(|e| e.to_string())
}

/// Open (or focus) the dedicated window of one project — the VSCode-style
/// "one project, one window" model. The main window stays the orchestrator.
///
/// With `task`, that task lands focused in the chat of the window (clicking
/// a card on the global board goes straight back to work). A window that
/// already exists gets an event; a fresh one carries it in the URL, since
/// its webview is not listening yet.
/// The window label of a project's detached window.
fn project_label(path: &str) -> String {
    format!(
        "proj-{}",
        path.chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect::<String>()
    )
    .chars()
    .take(60)
    .collect()
}

/// Where a task lands when something (voice, a card, a command) wants it
/// on screen: the main window, which holds every project, unless that
/// project has a DETACHED window open, which then keeps receiving its own
/// tasks. Opening a project window is a deliberate act ("destacar");
/// nothing here does it on the user's behalf.
#[tauri::command]
fn open_task(
    app: AppHandle,
    name: String,
    path: String,
    task: Option<String>,
    session: Option<String>,
) -> Result<(), String> {
    if app.get_webview_window(&project_label(&path)).is_some() {
        return open_project_window(app, name, path, task, session);
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
    let payload = match task {
        Some(title) => serde_json::json!({
            "kind": "focus_task",
            "title": title,
            "session_id": session,
            "project": { "name": name, "path": path },
        }),
        None => serde_json::json!({
            "kind": "focus_project",
            "project": { "name": name, "path": path },
        }),
    };
    let _ = app.emit_to("main", "hark", payload);
    Ok(())
}

#[tauri::command]
fn open_project_window(
    app: AppHandle,
    name: String,
    path: String,
    task: Option<String>,
    session: Option<String>,
) -> Result<(), String> {
    let label = project_label(&path);
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        if let Some(title) = task {
            let _ = app.emit_to(
                label.as_str(),
                "hark",
                serde_json::json!({
                    "kind": "focus_task",
                    "title": title,
                    "session_id": session,
                }),
            );
        }
        return Ok(());
    }
    let mut url = format!(
        "index.html?project={}&name={}",
        urlencoding::encode(&path),
        urlencoding::encode(&name)
    );
    if let Some(title) = &task {
        url.push_str(&format!("&task={}", urlencoding::encode(title)));
    }
    if let Some(session) = &session {
        url.push_str(&format!("&session={}", urlencoding::encode(session)));
    }
    let builder = tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App(url.into()))
        .title(format!("Hark — {name}"))
        .inner_size(1280.0, 820.0);
    // The traffic lights float OVER the page so the sidebar toggle can
    // sit beside them, the way every editor with a rail does it. The
    // title stays for the window menu and Mission Control, just not
    // painted across a strip of its own. Elsewhere the window keeps the
    // desktop's own decorations: the builder has no such knobs there.
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    // Off the Mac the window draws its own title strip (the front's
    // win-bar), as the main window does: no desktop decorations.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);
    builder
        // wry's native drop target swallows DOM dragover/drop; without this
        // the board's HTML5 card drag never lands (we take no file drops).
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn bridge_paths(config: &Config) -> hark_plugin_claude::bridge::BridgePaths {
    let home = std::path::PathBuf::from(hark_core::config::expand_home("~"));
    let paths = hark_plugin_claude::bridge::BridgePaths::new(&home, &config.data_dir());
    // Pre-split installs kept the wrapper in the data dir: adopt them into
    // ~/.claude (script + backup move, settings repointed). No-op after.
    hark_plugin_claude::bridge::adopt_legacy(&paths, &config.data_dir());
    paths
}

/// The subscription windows (5h / weekly / per-model), the only numbers the
/// CLI keeps to itself — they exist solely in the statusLine payload, so
/// this returns None until the user installs the bridge.
#[tauri::command(async)]
fn subscription_limits(live: State<'_, LiveLimits>) -> Result<Option<hark_plugin_claude::statusline::StatusLine>, String> {
    let config = Config::load();
    // 10 minutes: a status line renders on every turn, so anything older
    // means the user stopped working — showing it as current would lie.
    // The bridge file first (context and per-model windows too); else the
    // meter the Claude ACP adapter reported on the last live turn.
    Ok(hark_plugin_claude::bridge::read(&bridge_paths(&config), 600).or_else(|| {
        live.0
            .lock()
            .unwrap()
            .as_ref()
            .filter(|(at, _)| at.elapsed() < std::time::Duration::from_secs(600))
            .map(|(_, line)| line.clone())
    }))
}

/// The /usage card, local and zero tokens: this session's per-model
/// breakdown from the ledger, the machine's last 24h, and the
/// subscription windows (when the bridge is installed). Every number is
/// computed in domain::usage; this only fetches and assembles.
#[tauri::command(async)]
fn usage_report(session_id: Option<String>) -> Result<serde_json::Value, String> {
    use hark_core::domain::usage;
    use hark_core::ports::{SpendGroup, SpendLedger, SpendQuery};
    let config = Config::load();
    let mut store =
        SqliteStore::open(&config.data_dir().join("index.db")).map_err(|e| e.to_string())?;
    // The machine table reads jsonl-backfilled rows: bring them current
    // first (incremental by byte offset — milliseconds when quiet).
    refresh_histories(&config, &mut store);

    let session = session_id.and_then(|sid| {
        let rows = store.spend_rows_session(&sid).ok()?;
        // The context gauge answers "how full is THIS chat" even before
        // any live turn was ledgered (history-only sessions).
        let weight = store.last_context_weight(&sid).ok().flatten().unwrap_or_default();
        let pct = weight
            .context_window
            .filter(|c| *c > 0)
            .map(|c| (weight.total as f64 / c as f64).min(1.0));
        if rows.is_empty() && weight.total == 0 {
            return None;
        }
        let models = usage::breakdown(&rows);
        let cost: f64 = models.iter().map(|l| l.cost_usd).sum();
        let duration_ms: u64 = rows.iter().filter_map(|r| r.duration_ms).sum();
        Some(serde_json::json!({
            "models": models,
            "turns": rows.len(),
            "cost_usd": cost,
            "duration_ms": duration_ms,
            "cache_hit": usage::cache_hit(&models),
            "context": {
                "total": weight.total,
                "window": weight.context_window,
                "pct": pct,
            },
        }))
    });

    let day_iso = (Utc::now() - hark_core::chrono::Duration::hours(24)).to_rfc3339();
    let day = |group: SpendGroup| -> Vec<SpendAggOut> {
        store
            .spend_summary(&SpendQuery {
                since: Some(day_iso.clone()),
                group,
                source: hark_core::domain::spend::SpendSource::Live,
                workspace: None,
            })
            .unwrap_or_default()
            .into_iter()
            .map(SpendAggOut::from)
            .collect()
    };
    let kinds = day(SpendGroup::Kind);
    let mut labels = day(SpendGroup::Label);
    labels.retain(|a| a.cost_usd > 0.0);
    labels.truncate(5);
    let week_iso = (Utc::now() - hark_core::chrono::Duration::days(7)).to_rfc3339();
    let week_usd: f64 = store
        .spend_summary(&SpendQuery {
            since: Some(week_iso),
            group: SpendGroup::Kind,
            source: hark_core::domain::spend::SpendSource::Live,
            workspace: None,
        })
        .unwrap_or_default()
        .iter()
        .map(|a| a.cost_usd)
        .sum();

    // The whole MACHINE, exact: the jsonl index covers every agent session
    // on this box (terminal Claude Code included), tokens per model — the
    // official panel only approximates this.
    let machine_rows: Vec<_> = store
        .spend_rows(&day_iso, 20_000)
        .unwrap_or_default()
        .into_iter()
        .filter(|r| r.source == hark_core::domain::spend::SpendSource::Jsonl)
        .collect();
    let machine_models = usage::breakdown(&machine_rows);
    let mut machine_ws = store
        .spend_summary(&SpendQuery {
            since: Some(day_iso.clone()),
            group: SpendGroup::Workspace,
            source: hark_core::domain::spend::SpendSource::Jsonl,
            workspace: None,
        })
        .unwrap_or_default()
        .into_iter()
        .map(SpendAggOut::from)
        .collect::<Vec<_>>();
    machine_ws.sort_by(|a, b| {
        (b.input + b.output + b.cache_read).cmp(&(a.input + a.output + a.cache_read))
    });
    machine_ws.truncate(5);

    Ok(serde_json::json!({
        "session": session,
        "day": {
            "total_usd": kinds.iter().map(|a| a.cost_usd).sum::<f64>(),
            "week_usd": week_usd,
            "kinds": kinds,
            "top": labels,
        },
        "machine": {
            "models": machine_models,
            "turns": machine_rows.len(),
            "workspaces": machine_ws,
        },
        "limits": hark_plugin_claude::bridge::read(&bridge_paths(&config), 600),
    }))
}

#[tauri::command(async)]
fn statusline_bridge_status(
) -> Result<hark_plugin_claude::bridge::BridgeStatus, String> {
    let config = Config::load();
    Ok(hark_plugin_claude::bridge::status(&bridge_paths(
        &config,
    )))
}

/// Install the bridge. ONLY ever called from an explicit click: it edits
/// `~/.claude/settings.json` (after backing it up) and keeps whatever
/// status line was configured before running underneath.
#[tauri::command(async)]
fn statusline_bridge_install() -> Result<Option<String>, String> {
    let config = Config::load();
    hark_plugin_claude::bridge::install(&bridge_paths(&config))
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn statusline_bridge_uninstall() -> Result<(), String> {
    let config = Config::load();
    hark_plugin_claude::bridge::uninstall(&bridge_paths(&config))
        .map_err(|e| e.to_string())
}

/// Bring the mother window to the front, optionally switching its tab
/// (board/custos live THERE — global views; project windows only filter).
#[tauri::command]
fn focus_main(app: AppHandle, tab: Option<String>) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
    if let Some(tab) = tab {
        let _ = app.emit_to("main", "hark", serde_json::json!({ "kind": "main_tab", "tab": tab }));
    }
    Ok(())
}

/// Answer a pending permission request (live worker first, one-shot channel
/// as fallback).
#[tauri::command]
fn approve(
    app: AppHandle,
    pending: State<'_, Pending>,
    perms: State<'_, WorkerPermissions>,
    live: State<'_, LiveWorkers>,
    request_id: String,
    allow: bool,
) {
    let decision = if allow {
        PermissionDecision::Allow
    } else {
        PermissionDecision::Deny
    };
    // Every window shows this card: broadcast the outcome so they ALL
    // resolve, whoever answered (click, voice, the HUD).
    app.state::<PermLog>()
        .0
        .lock()
        .unwrap()
        .retain(|(id, _, _)| id != &request_id);
    let _ = app.emit(
        "hark",
        serde_json::json!({
            "kind": "permission_decided",
            "request_id": request_id,
            "allow": allow,
        }),
    );
    if let Some(task_id) = perms.0.lock().unwrap().remove(&request_id) {
        if let Some(worker) = live.0.lock().unwrap().get(&task_id) {
            let _ = worker.session.respond_permission(&request_id, decision);
        }
        return;
    }
    if let Some(tx) = pending.0.lock().unwrap().remove(&request_id) {
        let _ = tx.send(decision);
    }
}

/// Native macOS menu: the standard set plus "Settings…" (Cmd+,) under the
/// app's own submenu. Rebuilt on ui_language change (config_write) so the
/// label follows the UI language without a restart.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn build_native_menu(
    handle: &tauri::AppHandle,
) -> Result<tauri::menu::Menu<tauri::Wry>, tauri::Error> {
    use tauri::menu::{AboutMetadata, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let label = if Config::load().ui_language == "en" {
        "Settings…"
    } else {
        "Configurações…"
    };
    let settings = MenuItemBuilder::with_id("settings", label)
        .accelerator("Cmd+,")
        .build(handle)?;
    let report_label = if Config::load().ui_language == "en" {
        "Report a problem…"
    } else {
        "Reportar um problema…"
    };
    let report = MenuItemBuilder::with_id("report", report_label).build(handle)?;
    let app_menu = SubmenuBuilder::new(handle, "hark")
        .about(Some(AboutMetadata::default()))
        .separator()
        .item(&settings)
        .item(&report)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    // Clipboard/undo only work through these predefined items.
    let edit = SubmenuBuilder::new(handle, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let window = SubmenuBuilder::new(handle, "Window")
        .minimize()
        .separator()
        .close_window()
        .build()?;
    MenuBuilder::new(handle)
        .items(&[&app_menu, &edit, &window])
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Give the agent the environment the user actually has.
///
/// Started from the Dock, a macOS app is launched by launchd, not by a
/// shell: it gets `/usr/bin:/bin:/usr/sbin:/sbin` and nothing else. Every
/// process we spawn inherits that, so the agent CLI runs the user's own
/// hooks and MCP launchers with a PATH their shell has never produced —
/// and `node`, `rtk`, `gh`, `python` fail with "command not found" for
/// tools that plainly exist. It cost a whole session on a packaged build:
/// the hooks died, a Bash call stalled on its PreToolUse hook, and the
/// chat simply stopped answering. From `npm run tauri dev` it never
/// reproduces, because the terminal's PATH comes along for the ride.
///
/// Must run before anything spawns a thread: set_var is only sound while
/// we are still single-threaded.
fn ensure_agent_path() {
    use hark_core::domain::shell_path;
    let current = std::env::var("PATH").unwrap_or_default();
    // A shell started us; its PATH is already the user's real answer.
    if !shell_path::looks_minimal(&current) {
        return;
    }
    let login = hark_core::adapters::shell_env::login_path().unwrap_or_default();
    let extras = hark_core::adapters::shell_env::well_known_bins();
    let merged = shell_path::merge(&current, &login, &extras);
    if merged != current {
        eprintln!("hark: PATH de GUI reparado ({} entradas)", merged.split(':').count());
        std::env::set_var("PATH", merged);
    }
}

pub fn run() {
    ensure_agent_path();
    let builder = tauri::Builder::default();
    // Native macOS menu: the standard set plus "Settings…" (Cmd+,)
    // under the app's own submenu — it fronts the MOTHER window with
    // the settings modal open (machine config lives there). Elsewhere a
    // menu is a GTK bar painted inside the window: none.
    #[cfg(target_os = "macos")]
    let builder = builder.menu(build_native_menu);
    builder
        .on_menu_event(|app, event| {
            if event.id() == "settings" {
                let _ = focus_main(app.clone(), Some("settings".into()));
            }
            if event.id() == "report" {
                // The dialog opens in the window the person is looking at.
                let focused = app
                    .webview_windows()
                    .into_iter()
                    .find(|(_, w)| w.is_focused().unwrap_or(false))
                    .map(|(label, _)| label)
                    .unwrap_or_else(|| "main".to_string());
                let _ = app.emit_to(focused.as_str(), "hark", serde_json::json!({ "kind": "open_report" }));
            }
        })
        .manage(terminal::Terminals::default())
        .manage(BrowserMarking::default())
        .manage(shell::ShellRuns::default())
        .manage(voice::ActiveContext::default())
        .manage(SlashRegistry::default())
        .manage(Pending(Mutex::new(HashMap::new())))
        .manage(PermLog::default())
        .manage(Outboxes::default())
        .manage(Interrupting::default())
        .manage(LiftedCaps::default())
        .manage(CeilingHits::default())
        .manage(PendingTitles::default())
        .manage(MicLease::default())
        .manage(LiveWorkers(Mutex::new(HashMap::new())))
        .manage(LiveLimits::default())
        .manage(WorkerPermissions(Mutex::new(HashMap::new())))
        .setup(|app| {
            // Move data written under the old product name (vox) into the
            // hark dirs BEFORE anything reads config or touches the data dir.
            hark_core::config::migrate_legacy();
            #[cfg(target_os = "linux")]
            if let Some(main) = app.get_webview_window("main") {
                gtk_overlay_setup(&main);
            }
            // The full-text index of what was said catches up in the
            // background: the first boot after an upgrade reads every
            // session once (seconds), and no question should wait for it.
            // Agents a previous run left alive (Hark was killed under
            // them): ended now, before any chat is opened, or their
            // sessions read as held at a terminal and lock those chats.
            std::thread::spawn(reap_strays);
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(4));
                    let config = Config::load();
                    let Ok(mut store) = SqliteStore::open(&config.data_dir().join("index.db")) else { return };
                    refresh_histories(&config, &mut store);
                    let started = std::time::Instant::now();
                    match hark_core::adapters::message_index::catch_up(&mut store, None) {
                        Ok(n) if n > 0 => diag(&handle, &format!("message index: {n} messages read in {:?}", started.elapsed())),
                        Ok(_) => {}
                        Err(e) => diag(&handle, &format!("message index: {e:#}")),
                    }
                });
            }
            // The log opens before anything can fail: the first line of a
            // bug report is which build booted.
            app.manage(Diag(hark_core::adapters::diag_log::DiagLog::open(&Config::load().data_dir())));
            diag(app.handle(), &format!("hark {} start ({} {})", app.package_info().version, std::env::consts::OS, std::env::consts::ARCH));
            // The chat's soul file exists from the first boot (settings can
            // open it before the chat ever spawns).
            ensure_persona(&Config::load());
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        follow_deep_link(&handle, url.as_str());
                    }
                });
                // The link that launched the app, when one did.
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    let handle = app.handle().clone();
                    for url in urls {
                        follow_deep_link(&handle, url.as_str());
                    }
                }
            }
            // Warm whisper so the first mic use is instant. Fire and
            // forget: the mic path reports "loading" instead of waiting.
            ensure_speech_loading();
            // Register the global mic hotkey (config `hotkey`).
            {
                use tauri_plugin_global_shortcut::GlobalShortcutExt;
                let hotkey = Config::load().hotkey;
                if let Err(err) = app.handle().global_shortcut().register(hotkey.as_str()) {
                    eprintln!("hark: hotkey global '{hotkey}' não registrada: {err}");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updates_in_app,
            search_said,
            overview,
            use_context,
            journal_recent,
            route_text,
            speak,
            speak_stop,
            hear_once,
            hear_stop,
            hear_abort,
            ask_text,
            dispatch_text,
            worker_start,
            worker_send,
            worker_restart_light,
            worker_handoff,
            savings_summary,
            eco_status,
            setup_status,
            agent_plugins,
            agent_registry_refresh,
            agent_plugin_select,
            agent_plugin_enable,
            agent_for_session,
            setup_download_model,
            setup_mark_done,
            board_subtask_toggle,
            ask_lane,
            hark_chat_send,
            hark_chat_status,
            worker_set_mode,
            worker_set_model,
            worker_set_effort,
            worker_interrupt,
            worker_lift_cap,
            report_bundle,
            report_issue_url,
            report_save,
            report_gh_status,
            report_gh_create,
            worker_queued_now,
            worker_queued_drop,
            worker_stop,
            chat_start,
            project_add,
            folder_complete,
            project_remove,
            project_files,
            file_read,
            file_save,
            read_transcript,
            session_owners,
            repo_states,
            repo_changes,
            browser_open,
            browser_bounds,
            browser_navigate,
            browser_history,
            browser_url_now,
            browser_mark,
            browser_can_shoot,
            browser_shot,
            browser_hide,
            browser_show,
            browser_close,
            repo_diff,
            crossref_context,
            transcript_since,
            find_session,
            session_stats,
            spend_summary,
            spend_top_sessions,
            session_context_weight,
            task_command,
            slash_commands,
            interpret_verdict,
            dispatch_prechecks,
            classify_utterance,
            interpret_followup,
            config_read,
            config_write,
            config_raw_read,
            config_raw_write,
            tts_voices,
            open_external,
            evaluate,
            board_move,
            board_rename,
            chat_rename,
            board_pin,
            board_archive,
            voice::set_active_context,
            voice::plan_utterance,
            voice::voice_execute,
            voice::hud_show,
            voice::hud_hide,
            terminal::term_open,
            terminal::term_write,
            terminal::term_resize,
            terminal::term_close,
            shell::shell_run,
            shell::shell_stop,
            session_candidates,
            project_sessions,
            chat_from_session,
            board_create,
            board_archive_stale,
            open_project_window,
            open_task,
            artifacts_spaces,
            artifacts_tree,
            artifact_homes,
            recipes_list,
            artifacts_move_to_project,
            artifact_read,
            artifact_cites,
            artifact_from_brief,
            export_file,
            motion_film_tools,
            motion_film,
            motion_film_cancel,
            reveal_path,
            artifact_write,
            artifact_create,
            artifact_move,
            artifact_rename,
            artifact_set_kind,
            demands,
            notifications,
            notifications_history,
            notifications_read,
            notifications_read_chat,
            notifications_read_all,
            attention_command,
            cli_folders,
            request_add,
            request_done,
            artifact_strip_pager,
            artifact_remove,
            artifact_versions,
            artifact_accept,
            artifact_restore,
            sheet_view,
            sheet_set_cell,
            dash_view,
            dash_certify,
            dash_story,
            board_view,
            board_edit,
            sheet_edit,
            dash_edit,
            artifact_comments,
            artifact_comment_add,
            artifact_comment_resolve,
            artifact_comment_remove,
            artifact_comment_send,
            board_selection,
            focus_main,
            subscription_limits,
            usage_report,
            statusline_bridge_status,
            statusline_bridge_install,
            statusline_bridge_uninstall,
            approve
        ])
        // Self-update: check() hits the public releases repo's latest.json,
        // the minisign signature is verified against the pubkey baked into
        // tauri.conf.json, and process::relaunch is the "restart now" click.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // `hark://` links: a copied link reopens this Hark on that chat or
        // page. The scheme is registered by the bundle (Info.plist), so it
        // works from the installed app; `tauri dev` does not register it.
        .plugin(tauri_plugin_deep_link::init())
        // Global hotkey (default cmd+shift+space, config `hotkey`): from
        // ANY app, the voice button.
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        // Voice is global: the hotkey opens the floating HUD
                        // over whatever is on screen, never a specific window.
                        voice::show_hud(app);
                    }
                })
                .build(),
        )
        // The mother window commands everything: closing it closes the app
        // (project windows included). Closing a project window is local.
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(event, tauri::WindowEvent::CloseRequested { .. })
            {
                window.app_handle().exit(0);
            }
            // Focus ledger: the OS tells us which PROJECT window the user
            // is working in; the spoken word follows it. Mother/HUD focus
            // is a no-op inside the ledger, closing falls back.
            // The main window reports too now: it is where unaddressed
            // speech lands unless a detached project window is in front.
            let label = window.label().to_string();
            if label.starts_with("proj-") || label == "main" {
                let app = window.app_handle();
                let ctx = app.state::<voice::ActiveContext>();
                match event {
                    tauri::WindowEvent::Focused(true) => {
                        ctx.0.lock().unwrap().focused(&label);
                    }
                    tauri::WindowEvent::Destroyed => {
                        ctx.0.lock().unwrap().destroyed(&label);
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running hark")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                release_speech();
            }
        });
}
