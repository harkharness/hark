// Typed wrappers around every Tauri command. Components never call
// `invoke` directly: this file is the single seam between the React UI
// and the Rust shell, so command names/payloads live in one place.

import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { demoInvoke, isDemo } from "./demo";

/** The seam itself: the Rust shell, or the demo's fixtures (`?demo=`). */
const invoke = <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> =>
  isDemo() ? demoInvoke<T>(cmd, args) : tauriInvoke<T>(cmd, args);
import type {
  DispatchOutcome,
  Directives,
  GateOut,
  Overview,
  Project,
  Reply,
  RepoState,
  TaskCommandResult,
  TranscriptEntry,
} from "../types";

/** Git state for a set of task workspaces, in one call. Cached in Rust
 *  for a few seconds, so asking on a render is cheap. */
/** Every changed file of the repository a workspace belongs to. */
export const repoChanges = (workspace: string) =>
  invoke<{ root: string; changes: import("../types").FileChange[] }>("repo_changes", { workspace });
/** The unified diff of one changed file (untracked = whole file as added). */
export const repoDiff = (workspace: string, path: string) => invoke<string>("repo_diff", { workspace, path });
// ---- the browser panel: a child webview the front only moves and steers ----
export const browserOpen = (url: string, x: number, y: number, w: number, h: number) =>
  invoke("browser_open", { url, x, y, w, h });
export const browserBounds = (x: number, y: number, w: number, h: number) => invoke("browser_bounds", { x, y, w, h });
export const browserNavigate = (url: string) => invoke("browser_navigate", { url });
export const browserHistory = (action: "back" | "forward" | "reload") => invoke("browser_history", { action });
export const browserUrlNow = () => invoke<string | null>("browser_url_now");
/** Marking on or off in the page: clicks mark elements, and the marks come back as the `hark-browser-marks` event. */
export const browserMark = (on: boolean) => invoke("browser_mark", { on });
/** Whether this system can take a picture of the browser panel's page. */
export const browserCanShoot = () => invoke<boolean>("browser_can_shoot");
/** A picture of the page as it shows now, marks and all: png bytes (lib/browserShot reads them). */
export const browserShot = () => invoke<ArrayBuffer>("browser_shot");
export const browserClose = () => invoke("browser_close");
/** Hide the page without unloading it (its tab is behind another), and
 *  bring it back as it was. */
export const browserHide = () => invoke("browser_hide");
export const browserShow = () => invoke("browser_show");
export const repoStates = (paths: string[]) =>
  invoke<Record<string, RepoState>>("repo_states", { paths });

export const overview = () => invoke<Overview>("overview");
export const useContext = (name: string) => invoke("use_context", { name });
export const routeText = (text: string) => invoke<string>("route_text", { text });
export const speak = (text: string) => invoke("speak", { text });
export const speakStop = () => invoke("speak_stop");
/** One mic, one owner: a busy mic rejects with "mic_busy:<owner>". */
export const hearOnce = (owner?: string, patience?: number) =>
  invoke<string>("hear_once", { owner: owner ?? null, patience: patience ?? null });
/** Esc while recording: cut the capture and transcribe what was said. */
export const hearStop = () => invoke("hear_stop");
/** Esc once the words no longer matter: kill the in-flight hear_once —
 *  capturing or transcribing — and reject it with "mic_aborted". */
export const hearAbort = () => invoke("hear_abort");

/** Spoken verdict on whatever is pending — the domain grammar decides. */
export type VerdictOut =
  | { kind: "confirm"; always: boolean }
  | { kind: "deny" }
  | { kind: "pick"; index: number }
  | { kind: "action"; id: string }
  | { kind: "instruction"; text: string }
  | { kind: "unknown" };
export const interpretVerdict = (
  utterance: string,
  options?: string[],
  actions?: [string, string[]][],
) =>
  invoke<VerdictOut>("interpret_verdict", {
    utterance,
    options: options ?? null,
    actions: actions ?? null,
  });

/** Ask with any pasted screenshots as ordered (media, base64) pairs. */
export const askText = (
  question: string,
  images: [string, string][] = [],
  project?: Project,
  /** Which of Início's conversations asks: its turns are its memory. */
  conversation?: string | null,
) =>
  invoke<Reply>("ask_text", {
    question,
    images: images.length > 0 ? images : null,
    conversation: conversation ?? null,
    projectName: project?.name ?? null,
    projectPath: project?.path ?? null,
  });

export const workerStart = (
  instruction: string,
  sessionId: string | null,
  mode?: string,
  /** Fork: a NEW session seeded with sessionId's history (--fork-session)
   *  — parallel work while a terminal holds the original. */
  fork?: boolean,
  /** Window's model selector (spoken directives still win). */
  model?: string,
  /** Window's effort selector; "" or undefined means no --effort at all. */
  effort?: string,
) =>
  invoke<DispatchOutcome>("worker_start", {
    instruction,
    sessionId,
    mode: mode ?? null,
    model: model ?? null,
    effort: effort || null,
    fork: fork ?? null,
  });

/** `queued` names the message the worker parked because it was busy — the
 *  same id the window pushed, so the bubble and the queue entry are one
 *  thing. Absent means it went out immediately. */
export type WorkerSendOut = { directives: Directives; queued: string | null };

export const workerSend = (
  taskId: string,
  text: string,
  images: [string, string][] = [],
  msgId?: string,
) =>
  invoke<WorkerSendOut>("worker_send", {
    taskId,
    text,
    images: images.length > 0 ? images : null,
    msgId: msgId ?? null,
  });

/** Push a waiting message ahead of the running turn: it jumps the queue
 *  and the turn is cut so it can run now. */
export const workerQueuedNow = (taskId: string, id: string) =>
  invoke<void>("worker_queued_now", { taskId, id });

/** Take a waiting message back before it ever runs. */
export const workerQueuedDrop = (taskId: string, id: string) =>
  invoke<void>("worker_queued_drop", { taskId, id });

export const workerStop = (taskId: string) => invoke("worker_stop", { taskId });

/** Heavy session → fresh one on the same task, context rebuilt from a
 *  LOCAL brief (zero tokens). */
export const workerRestartLight = (taskId: string) =>
  invoke("worker_restart_light", { taskId });
/** Move a live task to another agent: fresh session there, opened with a
 *  local brief of this one (zero tokens); same card, lineage kept. */
export const workerHandoff = (taskId: string, agent: string) =>
  invoke("worker_handoff", { taskId, agent });

/** The savings meter: what the architecture avoided spending, with the
 *  formula of every counter in `methodology`. */
export type SavingsOut = {
  avoided_gate_usd: number;
  avoided_local_usd: number;
  avoided_cache_usd: number;
  total_usd: number;
  methodology: string[];
};
export const savingsSummary = (since: string | null) =>
  invoke<SavingsOut>("savings_summary", { since });

/** Community eco-tools on this machine and how workers run them. */
export type EcoOut = {
  status: { rtk: boolean; ponytail: boolean; caveman: boolean; tokensave: boolean };
  envs: [string, string][];
  fingerprint: string;
};
export const ecoStatus = () => invoke<EcoOut>("eco_status");

/** Tick/untick one step of a task's plan checklist. */
export const boardSubtaskToggle = (title: string, index: number, done: boolean) =>
  invoke("board_subtask_toggle", { title, index, done });

/** Which surface a message to global hark belongs to (zero tokens). */
export const askLane = (text: string) => invoke<"lean" | "work">("ask_lane", { text });

/** One spoken sentence placed by the light model, with the local catalog
 *  in the prompt. The fallback that used to be a prose answer. */
export type SpokenIntent = {
  kind: "open_project" | "open_session" | "dispatch" | "status" | "question" | "clarify";
  project?: string | null;
  session_id?: string | null;
  session_title?: string | null;
  instruction?: string | null;
  question?: string | null;
  options: { session_id: string; title: string; project?: string | null }[];
  /** The light model that classified; the chat row names it. */
  model?: string | null;
  cost_usd?: number | null;
};
export const classifyUtterance = (utterance: string, recent: string[]) =>
  invoke<SpokenIntent>("classify_utterance", { utterance, recent });

/** What a reply to "terminei lá — quer que eu faça algo?" meant. */
export const interpretFollowup = (utterance: string, label: string) =>
  invoke<{ kind: "go" | "stay" | "do" | "unrelated"; instruction?: string }>(
    "interpret_followup",
    { utterance, label },
  );

/** Send to the mother's persistent work chat (full settings + MCP);
 *  spawns/resumes the chat worker as needed. Events arrive with
 *  task_id "hark-chat". */
export const harkChatSend = (
  text: string,
  images: [string, string][] = [],
  msgId?: string,
) =>
  invoke<{ task_id: string; resumed: boolean; queued: string | null }>("hark_chat_send", {
    text,
    images: images.length > 0 ? images : null,
    msgId: msgId ?? null,
  });

export const harkChatStatus = () =>
  invoke<{ alive: boolean; session_id: string | null; data_dir: string }>("hark_chat_status");

/** Brand-new Claude Code session inside a project directory. */
export const chatStart = (
  projectPath: string,
  instruction: string,
  mode?: string,
  model?: string,
  effort?: string,
  /** Registry id to open the chat on ("abre um chat gemini…"); default when absent. */
  agent?: string,
) =>
  invoke<DispatchOutcome>("chat_start", {
    projectPath,
    instruction,
    mode: mode ?? null,
    model: model ?? null,
    effort: effort || null,
    agent: agent ?? null,
  });

/** Sessions a human is holding at a terminal (ours or any other app). */
export const sessionOwners = () =>
  invoke<import("../types").SessionOwner[]>("session_owners");

/** Follow a session's log from a byte offset — the terminal mirror. */
export const transcriptSince = (sessionId: string, offset: number) =>
  invoke<{ entries: import("../types").TranscriptEntry[]; offset: number }>(
    "transcript_since",
    { sessionId, offset },
  );

/** The /usage card: session breakdown + machine 24h + limits. Local. */
export const usageReport = (sessionId?: string) =>
  invoke<import("../types").UsageReport>("usage_report", { sessionId: sessionId ?? null });

/** Newest ask turns from the global journal — restores the mother thread. */
export const journalRecent = (n?: number) =>
  invoke<import("../types").JournalTurn[]>("journal_recent", { n: n ?? null });

/** A sentence citing another chat: the local excerpt to travel with it. */
export const crossrefContext = (utterance: string) =>
  invoke<{ title: string; session_id: string; block: string; lines: number } | null>(
    "crossref_context",
    { utterance },
  );

export const readTranscript = (sessionId: string, limit?: number) =>
  invoke<{ session_title: string | null; entries: TranscriptEntry[]; offset: number }>("read_transcript", {
    sessionId,
    limit,
  });

/** Sessions matching a topic, from the local index — zero tokens, no agent. */
export const sessionCandidates = (query: string, limit?: number) =>
  invoke<import("../types").SessionHit[]>("session_candidates", {
    query,
    limit: limit ?? null,
  });

/** Every Claude Code session of one project (local index, zero tokens). */
export const projectSessions = (path: string) =>
  invoke<import("../types").SessionHit[]>("project_sessions", { path });

/** A chat from the history, as the window opens it: title, folder, id.
 *  Nothing lands on the board — a task is created on request. */
export const chatFromSession = (sessionId: string) =>
  invoke<{ title: string; workspace?: string | null; session_id: string }>(
    "chat_from_session",
    { sessionId },
  );

/** A task created on request, linked to the chat it was asked in. */
export const boardCreate = (title: string, sessionId?: string | null, workspace?: string | null) =>
  invoke<import("../types").BoardTask>("board_create", { title, sessionId: sessionId ?? null, workspace: workspace ?? null });

/** Archive every doing card forgotten for weeks; answers how many went. */
export const boardArchiveStale = () => invoke<number>("board_archive_stale");

/** Sessions where the words were SAID, by the person or the agent: the
 *  full-text index of the transcripts, one row per session, the sentence
 *  as `last_prompt`. Local, zero tokens. */
export const searchSaid = (query: string, limit = 8) =>
  invoke<import("../types").SessionHit[]>("search_said", { query, limit });
export const findSession = (query: string) =>
  invoke<{ session_id: string; title?: string; cwd?: string | null } | null>("find_session", {
    query,
  });

/** Ledger aggregation. USD lives in source="live"; token history in
 * source="jsonl". Never sum across sources. */
export const spendSummary = (
  since: string | null,
  group: "kind" | "model" | "label" | "workspace" | "day" | "session" | "task",
  source: "live" | "jsonl",
  /** Project root: scopes every number to that directory and below. */
  workspace?: string | null,
) =>
  invoke<import("../types").SpendAgg[]>("spend_summary", {
    since,
    group,
    source,
    workspace: workspace ?? null,
  });

/** Subscription windows (5h/weekly). null until the bridge is installed. */
export const subscriptionLimits = () =>
  invoke<import("../types").StatusLine | null>("subscription_limits");

export const statuslineBridgeStatus = () =>
  invoke<import("../types").BridgeStatus>("statusline_bridge_status");
/** Edits ~/.claude/settings.json (with a backup) — click only. */
export const statuslineBridgeInstall = () =>
  invoke<string | null>("statusline_bridge_install");
export const statuslineBridgeUninstall = () => invoke("statusline_bridge_uninstall");

export const spendTopSessions = (since: string, limit: number) =>
  invoke<import("../types").SpendAgg[]>("spend_top_sessions", { since, limit });

export const sessionContextWeight = (sessionId: string) =>
  invoke<import("../types").ContextWeight>("session_context_weight", { sessionId });

/** Local, zero-token stats of one session (size = resume weight). */
export const sessionStats = (sessionId: string) =>
  invoke<{ title: string | null; size_mb: number; entries: number; last_ts: string | null }>(
    "session_stats",
    { sessionId },
  );

/** Local spoken commands. `focused` names the task the window has open,
 *  so "renomeia esse chat para X" knows what "esse" is. */
export const taskCommand = (text: string, focused?: string) =>
  invoke<TaskCommandResult | null>("task_command", { text, focused: focused ?? null });

export const evaluate = (message: string, focusedTask: string, focusedSession: string) =>
  invoke<GateOut>("evaluate", { message, focusedTask, focusedSession });

/** Slash commands the workspace's sessions accept (from the CLI's init). */
export const slashCommands = (workspace?: string) =>
  invoke<string[]>("slash_commands", { workspace: workspace ?? null });

/** The recipes this machine has: Hark's own and the files in the
 *  person's folder, with the files that could not be read as one. */
export type RecipesOut = { recipes: import("./recipes").Recipe[]; errors: [file: string, why: string][]; folder: string };
export const recipes = () => invoke<RecipesOut>("recipes_list");

/** The list of the day, ordered by the backend. */
export const demands = () => invoke<import("../types").Demand[]>("demands");
/** "Me lembra de…": the request when the sentence is one, else null. */
export const requestAdd = (text: string, origin: "voice" | "text" = "text") =>
  invoke<import("../types").DemandRequest | null>("request_add", { text, origin });
export const requestDone = (id: string) => invoke<void>("request_done", { id });
/** Folders the CLI worked in that are no project yet (Criar › importar). */
export const cliFolders = () => invoke<import("../types").CliFolder[]>("cli_folders");
/** The bell: what the panel shows (unread always, read for ten minutes). */
export const notifications = () =>
  invoke<{ rows: import("../types").Notification[]; groups: unknown[] }>("notifications");
export const notificationsHistory = (before?: string, n = 30) =>
  invoke<import("../types").Notification[]>("notifications_history", { before: before ?? null, n });
export const notificationsRead = (ids: string[]) => invoke<void>("notifications_read", { ids });
export const notificationsReadChat = (title: string) => invoke<void>("notifications_read_chat", { title });
export const notificationsReadAll = () => invoke<void>("notifications_read_all");
/** "Foca no billing" / "volta": the words that move Hark's attention, or null. */
export const attention = (text: string) => invoke<import("../types").Attention | null>("attention_command", { text });

export const boardMove = (title: string, status: string) =>
  invoke("board_move", { title, status });
export const boardRename = (title: string, newTitle: string) =>
  invoke("board_rename", { title, newTitle });
/** Name a chat: written into the session's own history (the CLI reads
 *  it too). Answers the name as saved. */
export const chatRename = (sessionId: string, title: string) =>
  invoke<string>("chat_rename", { sessionId, title });
export const boardPin = (title: string) => invoke("board_pin", { title });
export const boardArchive = (title: string) => invoke("board_archive", { title });

export const approve = (requestId: string, allow: boolean) =>
  invoke("approve", { requestId, allow });

export const projectAdd = (path: string) => invoke<Project>("project_add", { path });
/** The folders the "add a project" field offers for what was typed so far. */
export const folderComplete = (typed: string) =>
  invoke<import("./folderPick").Completion>("folder_complete", { typed });
export const projectRemove = (key: string) => invoke("project_remove", { key });

/** How a "!command" ended (mirror of the backend's `shell::ShellOut`). */
export type ShellOut = {
  output: string;
  /** Bytes left out of the middle of the output. */
  omitted: number;
  /** Null when a signal ended it. */
  code: number | null;
  timed_out: boolean;
  /** The folder it ran in. */
  cwd: string;
};
/** Run what was typed after "!" in the composer, in the chat's folder,
 *  and wait for it. `id` is what `shellStop` ends it by. */
export const shellRun = (id: string, command: string, cwd?: string) =>
  invoke<ShellOut>("shell_run", { id, command, cwd });
export const shellStop = (id: string) => invoke("shell_stop", { id });

/** Open (or focus) a project's own window — the VSCode model. */
/** Put a task (or a project) on screen: the main window, unless the
 *  project has a detached window open. Never opens a window by itself. */
export const openTask = (name: string, path: string, task?: string, session?: string) =>
  invoke("open_task", { name, path, task: task ?? null, session: session ?? null });

/** DETACH: open (or focus) a project's own window. With `task`, that
 *  task's chat is the landing screen. A deliberate act, never implied. */
export const openProjectWindow = (
  name: string,
  path: string,
  task?: string,
  session?: string,
) =>
  invoke("open_project_window", {
    name,
    path,
    task: task ?? null,
    session: session ?? null,
  });

/** Bring the mother window to the front, optionally on a specific tab
 * (board/custos are global and live there). */
export const focusMain = (tab?: "board" | "custos" | "settings") =>
  invoke("focus_main", { tab: tab ?? null });

/** Fuzzy file search inside one project (relative paths). */
export const projectFiles = (path: string, query: string, limit?: number) =>
  invoke<string[]>("project_files", { path, query, limit });

export const fileRead = (path: string) =>
  invoke<{ content: string; truncated: boolean }>("file_read", { path });
export const fileSave = (path: string, content: string) =>
  invoke("file_save", { path, content });

/* ---- real terminals (PTY per tab) ---- */
export const termOpen = (id: string, cwd?: string, cols?: number, rows?: number) =>
  invoke("term_open", { id, cwd: cwd ?? null, cols: cols ?? null, rows: rows ?? null });
export const termWrite = (id: string, data: string) => invoke("term_write", { id, data });
export const termResize = (id: string, cols: number, rows: number) =>
  invoke("term_resize", { id, cols, rows });
export const termClose = (id: string) => invoke("term_close", { id });

/** Switch a live worker's permission mode (restarts it, sends no text). */
export const workerSetMode = (taskId: string, mode: string) =>
  invoke<{ directives: Directives; restarted: boolean }>("worker_set_mode", { taskId, mode });
export const workerSetModel = (taskId: string, model: string) =>
  invoke<{ directives: Directives; restarted: boolean }>("worker_set_model", { taskId, model });
/** Stop the turn in flight; the session stays and answers the next message. */
export const workerInterrupt = (taskId: string) => invoke<void>("worker_interrupt", { taskId });
/** "Continuar sem teto neste chat": the per-turn ceiling stops holding this
 *  task's turns for the life of the process; the config is untouched. */
export const workerLiftCap = (taskId: string) => invoke<void>("worker_lift_cap", { taskId });

/** The bug report's diagnostics, as the issue would show them. */
export type ReportBundle = {
  markdown: string;
  version: string;
  os: string;
  arch: string;
  agents: string;
  log_lines: number;
};
export const reportBundle = () => invoke<ReportBundle>("report_bundle");
/** The GitHub issue form, prefilled. `logs` comes back when it did not
 *  fit the URL, for the clipboard. */
export const reportIssueUrl = (title: string, what: string, steps: string, includeLogs: boolean) =>
  invoke<{ url: string; logs_in_url: boolean; logs: string | null }>("report_issue_url", {
    title,
    what,
    steps,
    includeLogs,
  });
export const reportSave = (title: string, what: string, steps: string) =>
  invoke<string>("report_save", { title, what, steps });
export const reportGhStatus = () => invoke<boolean>("report_gh_status");
export const reportGhCreate = (title: string, what: string, steps: string, includeLogs: boolean) =>
  invoke<string>("report_gh_create", { title, what, steps, includeLogs });
/** Reasoning effort; "" clears the directive (back to the CLI's default). */
export const workerSetEffort = (taskId: string, effort: string) =>
  invoke<{ directives: Directives; restarted: boolean }>("worker_set_effort", { taskId, effort });

/* ---- global voice (HUD) ---- */
export const planUtterance = (text: string) =>
  invoke<import("../types").VoicePlan>("plan_utterance", { text });
export const voiceExecute = (
  plan: {
    instruction: string;
    session_id?: string | null;
    workspace?: string | null;
    project_name?: string | null;
    task_title?: string | null;
    new_task: boolean;
  },
  /** "compacta antes": /compact runs as its own turn, then the message. */
  compactFirst = false,
) =>
  invoke("voice_execute", {
    instruction: plan.instruction,
    sessionId: plan.session_id ?? null,
    workspace: plan.workspace ?? null,
    projectName: plan.project_name ?? null,
    taskTitle: plan.task_title ?? null,
    newTask: plan.new_task,
    compactFirst,
  });

/** Local dispatch warnings for a session (size, context) — zero tokens. */
export const dispatchPrechecks = (sessionId: string) =>
  invoke<import("../types").DispatchWarning[]>("dispatch_prechecks", { sessionId });

/** The user's config.toml as the settings UI sees it. */
export type ConfigSnapshot = {
  values: {
    claude_bin: string;
    model: string;
    projects_dir: string;
    language: string;
    ui_language: string;
    voice: string;
    whisper_model: string;
    stt?: string;
    theme: string;
    prompt_budget_chars: number;
    hotkey: string;
    worker_budget_usd: number;
    worker_max_turns: number;
    worker_mode: string;
    worker_model: string;
    worker_effort: string;
    assistant_name: string;
    auto_update: boolean;
    models: { light?: string | null; standard?: string | null; heavy?: string | null; max?: string | null };
  };
  path: string;
  claude_bin_resolved: string;
  whisper_model_resolved: string;
  data_dir: string;
};
export const configRead = () => invoke<ConfigSnapshot>("config_read");
/** Surgical patch into config.toml (comments survive); hot-applies. */
export const configWrite = (patch: Record<string, string | number | boolean>) =>
  invoke("config_write", { patch });
/** config.toml as text, for the editor inside Settings. */
export const configRawRead = () => invoke<{ text: string; path: string }>("config_raw_read");
/** Write config.toml whole; the backend validates it before writing. */
export const configRawWrite = (text: string) => invoke("config_raw_write", { text });
export const ttsVoices = () => invoke<[string, string][]>("tts_voices");

/** Open a URL/file with the OS (default browser/app) — never in-webview. */
export const openExternal = (target: string) => invoke("open_external", { target });
export const setActiveContext = (ctx: {
  project_path?: string | null;
  project_name?: string | null;
  task_title?: string | null;
  session_id?: string | null;
}) => invoke("set_active_context", { ctx });
export const hudHide = () => invoke("hud_hide");
/** Open the global voice HUD — every mic button funnels here now. */
export const hudShow = () => invoke("hud_show");

// --- first-run wizard -------------------------------------------------
export type SetupStatus = {
  onboarded: boolean;
  config_exists: boolean;
  whisper_ok: boolean;
  whisper_path: string;
  claude_bin: string;
  claude_ok: boolean;
  /** Some enabled, detected backend can drive Hark — claude or any ACP agent. */
  agent_ok: boolean;
  projects_dir_ok: boolean;
  models: { key: string; filename: string; size_label: string; recommended: boolean }[];
  /** Why the recommended model is the small one, when it is ("no_metal_cpu"). */
  stt_reco_reason: string | null;
  language: string;
  assistant_name: string;
  hotkey: string;
};
export const setupStatus = () => invoke<SetupStatus>("setup_status");
/** False when the OS's package manager owns this install (a Linux .deb). */
export const updatesInApp = () => invoke<boolean>("updates_in_app");
/** Background download; progress arrives as `hark-setup` events. */
export const setupDownloadModel = (key: string) =>
  invoke("setup_download_model", { key });
export const setupMarkDone = () => invoke("setup_mark_done");

// --- agent plugins (the backend catalog) ------------------------------
export type AgentCapabilities = {
  resume: boolean;
  permissions: boolean;
  structured_output: boolean;
  cost_reporting: boolean;
  history: boolean;
  live_list: boolean;
  slash_commands: boolean;
  memory_file: string | null;
  shell_tools: string[];
  fork: boolean;
  /** Each directive pill works for this agent: a CLI flag, or an ACP
   *  mode / config option the agent offered at session/new. */
  directive_mode: boolean;
  directive_model: boolean;
  directive_effort: boolean;
};
export type AgentPlugin = {
  id: string;
  name: string;
  /** Which plugin speaks to it: "claude" (native) or "acp". */
  plugin: string;
  /** Binary Hark looks for and spawns. */
  cmd: string;
  vendor: string;
  status: "available" | "planned";
  /** The binary is on this machine. */
  detected: boolean;
  /** The user left this backend switched on in config. */
  enabled: boolean;
  detail: string;
  install: string;
  selected: boolean;
  memory_file: string | null;
  login_hint: string | null;
  /** Extra args the registry entry passes to the binary. */
  args: string[];
  /** NAMES of the env vars set on this agent's processes — never the values. */
  env_keys: string[];
  /** What this agent calls each tier (light/standard/heavy/max) — the
   *  registry line with the user's overrides merged. Empty = no table:
   *  the model pill says so rather than offering claude's names. */
  models: Record<string, string>;
  /** Installed against what the ACP registry publishes. */
  version: AgentVersion;
  /** Only the native plugin declares one today; ACP negotiates at
   *  handshake, so its sheet is null until the runtime lands. */
  capabilities: AgentCapabilities | null;
};
export type AgentVersion = {
  /** From `<cmd> --version`, when the binary is here and answers. */
  installed: string | null;
  /** From the last registry reading, when the agent is listed there. */
  current: string | null;
  freshness:
    | { state: "unknown" }
    | { state: "current" }
    | { state: "behind"; installed: string; current: string };
  /** The one line that brings the package to `current` (npm); null for archives. */
  update: string | null;
  /** When Hark last read the registry; null = never. */
  checked_at: string | null;
};
export const agentPlugins = () => invoke<AgentPlugin[]>("agent_plugins");
/** Read the ACP registry now; answers the refreshed catalog. */
export const agentRegistryRefresh = () => invoke<AgentPlugin[]>("agent_registry_refresh");
export const agentPluginSelect = (id: string) => invoke("agent_plugin_select", { id });
/** `[agents.<id>] enabled` — the catalog's on/off switch, persisted in config. */
export const agentPluginEnable = (id: string, enabled: boolean) =>
  invoke("agent_plugin_enable", { id, enabled });
/** The agent that runs (or would run) a session — "" for a new chat. */
export const agentForSession = (sessionId: string) =>
  invoke<string>("agent_for_session", { sessionId });

// ---- artifacts: the documentation tree, local, zero tokens ----
export const artifactsSpaces = () => invoke<import("../types").ArtifactSpace[]>("artifacts_spaces");
/** The spaces whose pages live in their project (`docs/hark`), and where. */
export const artifactHomes = () => invoke<import("./harkLink").PagesHome[]>("artifact_homes");
/** "Move to the repository": the space's pages and index go to its
 *  project's `docs/hark`. Resolves to how many pages moved. */
export const artifactsMoveToProject = (space: string) => invoke<number>("artifacts_move_to_project", { space });
export const artifactsTree = (space: string) => invoke<import("../types").ArtifactTree>("artifacts_tree", { space });
export const artifactRead = (space: string, id: string) =>
  invoke<import("../types").ArtifactPage>("artifact_read", { space, id });
/** The pages a text cites by title, as a context block (null = none). */
export const artifactCites = (text: string) =>
  invoke<{ titles: string[]; block: string } | null>("artifact_cites", { text });
/** A page out of the task's local brief, in the given space (zero tokens). */
export const artifactFromBrief = (session: string, title: string, space: string, task?: string) =>
  invoke<import("../types").ArtifactNode>("artifact_from_brief", { session, title, space, task: task ?? null });
/** Writes `~/.hark/exports/<slug>.<ext>` and returns its absolute path. */
export const exportFile = (name: string, content: string) => invoke<string>("export_file", { name, content });
/** Which of the programs a motion is filmed with (a Chrome, ffmpeg) this machine has. */
export const motionFilmTools = () => invoke<import("./motionFilm").FilmTools>("motion_film_tools");
/** A motion page as an MP4 in the exports folder: resolves to the file. How far it is comes as `hark-film` events. */
export const motionFilm = (space: string, id: string) => invoke<string>("motion_film", { space, id });
export const motionFilmCancel = () => invoke("motion_film_cancel");
/** The Finder with the file selected (inside ~/.hark only). */
export const revealPath = (path: string) => invoke("reveal_path", { path });
export const artifactWrite = (space: string, id: string, text: string) =>
  invoke("artifact_write", { space, id, text });
export const artifactCreate = (
  space: string,
  parent: string | null,
  title: string,
  kind: import("../types").ArtifactKind,
  origin?: { sessionId?: string; task?: string },
) =>
  invoke<import("../types").ArtifactNode>("artifact_create", {
    space,
    parent,
    title,
    kind,
    sessionId: origin?.sessionId ?? null,
    task: origin?.task ?? null,
  });
export const artifactMove = (space: string, id: string, parent: string | null, at: number) =>
  invoke("artifact_move", { space, id, parent, at });
export const artifactRename = (space: string, id: string, title: string) =>
  invoke("artifact_rename", { space, id, title });
export const artifactRemove = (space: string, id: string) => invoke<string[]>("artifact_remove", { space, id });
/** A deck's own pager (script, arrows, counter) out of its file. */
export const artifactStripPager = (space: string, id: string) => invoke<boolean>("artifact_strip_pager", { space, id });
/** What a page is, said by the person: document, deck or design. */
export const artifactSetKind = (space: string, id: string, kind: import("../types").ArtifactKind) =>
  invoke("artifact_set_kind", { space, id, kind });
/** The versions a page keeps, oldest first. */
export const artifactVersions = (space: string, id: string) =>
  invoke<import("../types").PageVersion[]>("artifact_versions", { space, id });
/** "aceitar": the agent's changes become the baseline; the marks clear. */
export const artifactAccept = (space: string, id: string) => invoke("artifact_accept", { space, id });
/** "voltar para": the page goes back to a version (what is there is kept). */
export const artifactRestore = (space: string, id: string, at: string) => invoke("artifact_restore", { space, id, at });
/** A sheet page computed by Hark, zero tokens, with the changed cells. */
export const sheetView = (space: string, id: string) => invoke<import("../types").SheetView>("sheet_view", { space, id });
export const sheetSetCell = (space: string, id: string, at: import("../types").CellRef, typed: string) =>
  invoke("sheet_set_cell", { space, id, tab: at.tab, row: at.row, col: at.col, typed });
/** The person's structural edit on a sheet (rows, columns, tabs, formats): one version. */
export const sheetEdit = (space: string, id: string, op: import("../types").SheetOp) => invoke("sheet_edit", { space, id, op });
/** The person's edit on a dashboard (queries, panels, sources, cadence): one version. */
export const dashEdit = (space: string, id: string, op: import("../types").DashOp) => invoke("dash_edit", { space, id, op });
/** A dashboard page from its cache; `run` = "atualizar agora" (commands run only then). */
export const dashView = (space: string, id: string, run = false) =>
  invoke<import("../types").DashView>("dash_view", { space, id, run });
/** A whiteboard page laid out, with the agent's changes named. */
export const boardView = (space: string, id: string) => invoke<import("../types").BoardView>("board_view", { space, id });
export const boardEdit = (space: string, id: string, op: import("../types").BoardOp) => invoke("board_edit", { space, id, op });
/** A page's comments (fase 14.3), oldest first; kept beside the page. */
export const artifactComments = (space: string, id: string) => invoke<import("../types").PageComment[]>("artifact_comments", { space, id });
export const artifactCommentAdd = (space: string, id: string, text: string, anchor: import("../types").CommentAnchor) =>
  invoke<import("../types").PageComment>("artifact_comment_add", { space, id, text, anchor });
export const artifactCommentResolve = (space: string, id: string, cid: string, on: boolean) => invoke("artifact_comment_resolve", { space, id, cid, on });
export const artifactCommentRemove = (space: string, id: string, cid: string) => invoke("artifact_comment_remove", { space, id, cid });
/** A @hark comment as the message to send; the comment remembers the chat. */
export const artifactCommentSend = (space: string, id: string, cid: string, sessionId?: string | null, task?: string | null) =>
  invoke<string>("artifact_comment_send", { space, id, cid, sessionId: sessionId ?? null, task: task ?? null });
/** The selected notes as the text that goes to a chat. */
export const boardSelection = (space: string, id: string, ids: string[]) => invoke<string>("board_selection", { space, id, ids });
/** One paragraph over the panels from the light model (a few cents, when asked). */
export const dashStory = (space: string, id: string) => invoke<string>("dash_story", { space, id });
/** The person certifies a query, or takes the mark back. */
export const dashCertify = (space: string, id: string, query: string, on: boolean) =>
  invoke("dash_certify", { space, id, query, on });
