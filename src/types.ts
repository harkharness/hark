export type Reply = {
  fala: string;
  detalhes: string;
  itens: string[];
  cost_usd?: number;
  model?: string;
};

export type Project = { name: string; path: string };

/** Artifacts: the documentation tree of a space (mirror of domain::artifacts). */
export type ArtifactKind = "doc" | "slides" | "design" | "motion" | "sheet" | "board" | "data";
/** Every kind, in the order the pickers show them. */
export const ARTIFACT_KINDS: ArtifactKind[] = ["doc", "slides", "design", "motion", "sheet", "board", "data"];

/** One item of the list of the day (domain::demands). */
export type Demand = {
  id: string;
  source: "board" | "agenda" | "artifact" | "request" | "session";
  /** The project path (board) or the artifact space: the colour it wears. */
  project: string | null;
  title: string;
  why: string;
  urgency: "needs_you" | "scheduled" | "working" | "stalled" | "review" | "reminder";
  link: string | null;
  at: string;
};

/** The words that move Hark's attention (domain::attention). */
export type Attention = { kind: "focus"; target: string } | { kind: "leave" };

/** One row behind the bell (domain::notifications). */
export type Notification = {
  id: string;
  kind: "turn_ended" | "permission_asked" | "artifact_ready" | "reminder" | "scheduled";
  target:
    | { kind: "chat"; title: string; session_id: string | null }
    | { kind: "page"; space: string; id: string }
    | { kind: "request"; id: string };
  project: string | null;
  text: string;
  at: string;
  read_at?: string | null;
  dismissed_at?: string | null;
};

/** A folder the agent CLI worked in that is no project of Hark's yet. */
export type CliFolder = { path: string; sessions: number; last_ts?: string | null };

/** "Me lembra de…", kept locally. */
export type DemandRequest = {
  id: string;
  text: string;
  said_at: string;
  due?: string | null;
  origin: "voice" | "text";
  done_at?: string | null;
};
export type ArtifactOrigin = { session_id?: string | null; task?: string | null };
export type ArtifactLink = { kind: string; session_id?: string | null; task?: string | null; node?: string | null };
export type ArtifactNode = {
  id: string;
  title: string;
  path: string;
  parent?: string | null;
  kind: ArtifactKind;
  origin?: ArtifactOrigin | null;
  links?: ArtifactLink[];
  updated_at: string;
};
export type ArtifactTree = { nodes: ArtifactNode[]; order: Record<string, string[]> };
export type ArtifactSpace = {
  name: string;
  project?: string | null;
  pages: number;
  /** Where its pages are on disk. */
  folder: string;
  /** The pages live in the project itself (`docs/hark`), versioned with
   *  it; false = on this machine only (domain::pages_home). */
  in_project: boolean;
  /** Pages still on this machine while the space lives in its project. */
  left_behind: number;
};
export type ArtifactPage = { node: ArtifactNode; text: string; abs: string; breadcrumb: string[] };
/** One kept version of a page (domain::page_history). */
export type PageVersion = { at: string; bytes: number };
/** A sheet cell as the viewer shows it (domain::sheet::Shown). */
export type SheetCell = { raw: string; text: string; formula: boolean; number?: number | null; error?: string | null };
export type SheetFormat = "money" | "pct" | "int" | "date" | "text";
export type SheetTab = { name: string; columns: string[]; cells: SheetCell[][]; formats?: (SheetFormat | null)[]; widths?: (number | null)[] };
export type CellRef = { tab: number; row: number; col: number };
/** The person's edit on a sheet (domain::sheet::Op). Rows and columns are data positions. */
export type SheetOp =
  | { op: "cell"; tab: number; row: number; col: number; typed: string }
  | { op: "insert_row"; tab: number; at: number }
  | { op: "remove_row"; tab: number; at: number }
  | { op: "insert_col"; tab: number; at: number }
  | { op: "remove_col"; tab: number; at: number }
  | { op: "move_col"; tab: number; from: number; to: number }
  | { op: "rename_tab"; tab: number; name: string }
  | { op: "add_tab"; name: string }
  | { op: "remove_tab"; tab: number }
  | { op: "set_format"; tab: number; col: number; format: SheetFormat | null }
  | { op: "set_width"; tab: number; col: number; width: number | null }
  /** A block written at once; `from` is where it was copied in this tab, `over` the size to cover (the block repeats). */
  | { op: "paste"; tab: number; row: number; col: number; cells: string[][]; from?: [number, number] | null; over?: [number, number] | null }
  | { op: "clear"; tab: number; row: number; col: number; rows: number; cols: number }
  | { op: "move_range"; tab: number; row: number; col: number; rows: number; cols: number; to_row: number; to_col: number };
/** A sheet page computed, with the agent's changes marked (app::artifacts::SheetView). */
/** A dashboard's table (domain::dash::Table). */
export type DataTable = { columns: string[]; rows: unknown[][] };
export type DashSource = { id: string; kind: "sqlite" | "csv" | "json" | "command"; path?: string | null; command?: string | null };
export type DashQuery = {
  id: string;
  source: string;
  sql?: string | null;
  columns: string[];
  limit?: number | null;
  certified: boolean;
  changed: boolean;
  preview?: DataTable | null;
  error?: string | null;
};
export type DashChart = "number" | "bar" | "line" | "table";
type PanelFields = { title: string; query: string; chart: DashChart; x?: string | null; y?: string | null; value?: string | null; previous?: string | null };
type QueryFields = { id: string; source: string; sql?: string | null; columns: string[]; limit?: number | null };
type SourceFields = { id: string; kind: DashSource["kind"]; path?: string | null; command?: string | null };
/** The person's edit on a dashboard (domain::dash::Op). */
export type DashOp =
  | ({ op: "certify"; id: string; on: boolean })
  | ({ op: "query" } & QueryFields)
  | ({ op: "add_query" } & QueryFields)
  | { op: "remove_query"; id: string }
  | ({ op: "panel"; index: number } & PanelFields)
  | ({ op: "add_panel" } & PanelFields)
  | { op: "move_panel"; from: number; to: number }
  | { op: "remove_panel"; index: number }
  | ({ op: "source" } & SourceFields)
  | ({ op: "add_source" } & SourceFields)
  | { op: "remove_source"; id: string }
  | { op: "refresh"; refresh: "manual" | "hourly" | "daily" };
export type DashPanel = {
  title: string;
  query: string;
  chart: "number" | "bar" | "line" | "table";
  certified: boolean;
  x?: string | null;
  y?: string | null;
  value?: string | null;
  previous?: string | null;
  error?: string | null;
  number?: number | null;
  delta?: number | null;
  labels?: string[];
  values?: number[];
  table?: DataTable | null;
};
/** A dashboard page as the viewer shows it (app::artifacts::DashView). */
export type DashView = {
  title?: string | null;
  refresh: "manual" | "hourly" | "daily";
  sources: DashSource[];
  queries: DashQuery[];
  panels: DashPanel[];
  cache_at?: string | null;
  stale: boolean;
  changed: string[];
  versions: number;
  error?: string | null;
  raw: string;
};
/** A whiteboard (domain::whiteboard). */
export type BoardNote = { id: string; text: string; x?: number | null; y?: number | null; color?: string | null; owner?: string | null; date?: string | null; group?: string | null };
export type BoardGroup = { id: string; title: string; x?: number | null; y?: number | null; w?: number | null; h?: number | null };
export type BoardMilestone = { date: string; title: string; owner?: string | null };
/** One MCP server of a session, as the backend reported it at start. */
export type McpServer = { name: string; status: string };
/** A command the agent left running in the background (the session bar lists it). */
export type BgTask = { id: string; description: string; command: string; startedAt: number; status?: string | null; summary?: string | null; doneAt?: number | null };
/** A comment on a page and what it points at (domain::comments). */
export type CommentAnchor =
  | { kind: "page" }
  /** A cell of a sheet, or a block of them when rows and cols say how far it goes. */
  | { kind: "cell"; tab: number; row: number; col: number; tab_name?: string | null; rows?: number | null; cols?: number | null }
  | { kind: "note"; id: string }
  | { kind: "panel"; index: number; title?: string | null }
  | { kind: "slide"; n: number }
  /** A scene of a motion page: its place in the order, and the name the page gives it. */
  | { kind: "scene"; n: number; name?: string | null }
  | { kind: "quote"; text: string }
  /** A mark drawn over an html page: a rectangle, a stroke (points) or a point (w = h = 0), in page pixels. */
  | { kind: "region"; x: number; y: number; w: number; h: number; slide?: number | null; board?: string | null; points?: [number, number][] | null; over?: string | null }
  /** A piece of an html page, picked on the page: the labels on the way to it, its words, the start of its html, and where it was. */
  | { kind: "element"; path: string[]; text?: string | null; html?: string | null; x: number; y: number; w: number; h: number; slide?: number | null; board?: string | null };
export type PageComment = {
  id: string;
  at: string;
  text: string;
  anchor: CommentAnchor;
  resolved: boolean;
  sent?: { at: string; session_id?: string | null; task?: string | null } | null;
  answered_at?: string | null;
};
export type BoardLink = { from: string; to: string; label?: string | null };
export type Whiteboard = { title?: string | null; groups: BoardGroup[]; notes: BoardNote[]; timeline?: BoardMilestone[]; links?: BoardLink[] };
export type BoardOp =
  | { op: "move"; id: string; x: number; y: number }
  | { op: "text"; id: string; text: string }
  | { op: "add"; text: string; x: number; y: number; group?: string | null; color?: string | null }
  | { op: "remove"; id: string }
  | { op: "color"; id: string; color: string }
  | { op: "group"; id: string; group: string | null }
  | { op: "move_group"; id: string; x: number; y: number }
  | { op: "add_group"; title: string; x: number; y: number }
  | { op: "remove_group"; id: string }
  | { op: "group_title"; id: string; title: string }
  | { op: "resize_group"; id: string; w: number; h: number }
  | { op: "link"; from: string; to: string; label?: string | null }
  | { op: "unlink"; from: string; to: string }
  | { op: "link_label"; from: string; to: string; label?: string | null }
  | { op: "add_milestone"; date: string; title: string; owner?: string | null }
  | { op: "edit_milestone"; index: number; date: string; title: string; owner?: string | null }
  | { op: "remove_milestone"; index: number };
export type BoardView = { board: Whiteboard; changed: string[]; versions: number; error?: string | null; raw: string };
export type SheetView = {
  computed: { title?: string | null; tabs: SheetTab[] };
  changed: CellRef[];
  versions: number;
  error?: string | null;
  raw: string;
};

/** Where a message lands: the scope chip of the window. Mirrors the Rust
 *  `domain::scope::Scope`. "all" = nothing selected; "project" = a project
 *  but no chat; "chat" = a session; "page" = an artifact page. */
export type Scope =
  | { kind: "all" }
  | { kind: "project"; project: Project }
  | { kind: "chat"; title: string; sessionId?: string; project?: Project }
  | { kind: "page"; title: string; path: string; space: string };

export type TurnUsage = {
  input: number;
  output: number;
  cache_read: number;
  cache_created: number;
};

export type HarkEvent =
  | { kind: "tool"; name: string; input: string }
  | { kind: "worker"; task_id: string; name: string; input: string }
  | { kind: "assistant_text"; task_id: string; text: string }
  | { kind: "tool_result"; task_id: string; content: string; is_error: boolean }
  | {
      kind: "worker_turn";
      task_id: string;
      /** Human name of the task (session title), for announcements. */
      label?: string;
      /** The session this turn wrote to — the butler offer's target. */
      session_id?: string | null;
      /** Registry id of the backend that ran the turn ("claude", "gemini"). */
      agent?: string;
      /** How one logs in to THAT agent — the auth card's runnable fix. */
      login_hint?: string | null;
      text: string;
      cost_usd?: number;
      model?: string;
      is_error: boolean;
      /** The user stopped this turn; the CLI's own error flag is not one. */
      stopped?: boolean;
      /** Failure class of an error turn ("agent_auth"): fatal — never
       *  auto-resent, and the window offers the remedy. */
      error_code?: string | null;
      /** The ceiling a "budget" stop hit, when one was configured. */
      budget_usd?: number | null;
      /** What the turn had spent when Hark cut it for that ceiling. */
      spent_usd?: number | null;
      usage?: TurnUsage;
      context_pct?: number | null;
      /** The window the model said it had — lets the reading be checked. */
      context_window?: number | null;
    }
  /** The native menu's "Report a problem…": open the dialog here. */
  | { kind: "open_report" }
  | {
      /** The running turn's spend so far, as the backend estimates it
       *  from the calls it has seen; the turn's result is the truth. */
      kind: "worker_spend";
      task_id: string;
      label?: string;
      calls: number;
      usage: TurnUsage;
      /** Null when a model in the turn has no known price. */
      cost_usd?: number | null;
    }
  | {
      kind: "rate_limit";
      status: "allowed" | "allowed_warning" | "rejected";
      resets_at?: number | null;
      limit_kind?: string | null;
    }
  /** What a worker is doing while it is quiet, straight from the CLI's
   *  own status line and its partial-message deltas. */
  | { kind: "phase"; task_id: string; phase: "requesting" | "thinking" | "writing" | "calling" }
  | { kind: "worker_exit"; task_id: string; exit_code?: number | null; reason?: string | null }
  | { kind: "session_started"; task_id: string; session_id: string; mcp_servers?: McpServer[] }
  /** A chat got a name — in its own history, so every window re-reads. */
  | { kind: "chat_renamed"; session_id: string; title: string }
  | { kind: "speaking"; on: boolean }
  /** What hear_once is doing right now. The promise alone can't say: on
   *  CPU the transcription grinds long after the capture ended, and a UI
   *  stuck on "listening" the whole way read as frozen. */
  | { kind: "mic"; phase: "capturing" | "transcribing" | "idle"; owner: string }
  /** The words so far, while they are still being said. */
  | { kind: "mic"; phase: "partial"; owner: string; text: string }
  | { kind: "hotkey_mic" }
  | { kind: "main_tab"; tab: string }
  | { kind: "focus_task"; title: string; session_id?: string | null; project?: Project }
  | { kind: "focus_project"; project: Project }
  /** An agent wrote a page under ~/.hark/artifacts: the tree re-reads. */
  | { kind: "artifact_written"; space: string; id: string; task_id?: string | null; path?: string | null }
  /** A page while the agent writes it (Claude Code only): all of its
   *  text so far. Something to show, never something saved. */
  | { kind: "page_draft"; task_id: string; space: string; path: string; text: string; done: boolean }
  | { kind: "demands_changed" }
  | { kind: "notification"; notification: Notification }
  | { kind: "attention"; attention: Attention }
  | { kind: "notifications_changed" }
  /** A `hark://artifacts/…` link: that page, in the artifacts view. */
  | { kind: "background_started"; task_id: string; description: string; command: string }
  | { kind: "background_done"; task_id: string; status: string; summary: string }
  | { kind: "open_page"; space: string; id: string }
  /** A `hark://chat/…` link whose session the board does not know. */
  | { kind: "deep_link_unknown"; url: string }
  | { kind: "hud_listen" }
  /** A permission was decided somewhere: every window resolves its card. */
  | { kind: "permission_decided"; request_id: string; allow: boolean }
  /** config.toml changed via the settings UI: re-read what you show. */
  | { kind: "config_changed" }
  | { kind: "voice_action"; utterance: string; target?: string | null; status?: string }
  /** Spoken "sempre pode": the owning window records the standing rule. */
  | { kind: "allow_rule"; label: string; tool: string }
  /** A spoken turn handled by the HUD, echoed into the mother's thread:
   *  the question always; the reply too when the lean ask answered it. */
  | {
      kind: "chat_echo";
      question: string;
      reply?: { fala: string; detalhes?: string; itens?: string[]; cost_usd?: number; model?: string };
      work: boolean;
    }
  /** A message the outbox was holding just went out as its own turn. */
  | { kind: "queued_sent"; task_id: string; id: string }
  /** ...or never will: the thread died holding it, or delivery failed. */
  | { kind: "queued_failed"; task_id: string; id: string; why?: string }
  | { kind: "status"; text: string }
  | { kind: "error"; text: string };

export type PermissionAsk = {
  request_id: string;
  task_id: string;
  /** Human name of the task asking. */
  label?: string;
  tool_name: string;
  input: string;
  /** Set when the command touches production (domain::prodgate): the ask
   *  must reach a human — no standing rule may answer it. */
  prod_risk?: string | null;
  /** A relaxed mode was picked over a running turn: the process still
   *  asks with its old flags, and the window answers in its place. */
  mode_relaxed?: boolean;
};

export type Msg =
  | {
      who: "user";
      text: string;
      images?: string[];
      task?: string;
      ts?: number;
      /** Shared with the backend's outbox, so a bubble on screen and a
       *  message waiting in the queue are the same thing. */
      msgId?: string;
      /** Typed while the agent was still working, so it has not run yet:
       *  "waiting" can be pushed ahead of the running turn or taken back,
       *  "failed" is a message the thread died holding. */
      queued?: { state: "waiting" | "failed"; why?: string };
    }
  | { who: "usage"; report: UsageReport; task?: string; ts?: number }
  | {
      who: "hark";
      text: string;
      detalhes?: string;
      itens?: string[];
      cost?: number;
      model?: string;
      /** Registry id of the agent that answered; the footer signs and
       *  explains a missing price with it. */
      agent?: string;
      usage?: TurnUsage;
      task?: string;
      /** Epoch ms, stamped by push() — feeds the hover "há N min". */
      ts?: number;
    }
  | { who: "tool"; name: string; input: string; task?: string }
  | { who: "output"; content: string; error: boolean; task?: string }
  /** A command the person ran from the composer with "!": theirs, not
   *  the agent's, so it is neither a tool row nor a permission. */
  | {
      who: "shell";
      id: string;
      command: string;
      /** The folder it ran in. */
      cwd?: string;
      running: boolean;
      output?: string;
      /** Bytes left out of the middle of the output. */
      omitted?: number;
      /** Null when a signal ended it. */
      code?: number | null;
      /** Ran past its time and was ended. */
      timedOut?: boolean;
      /** The person ended it. */
      stopped?: boolean;
      /** It never started (no shell, no folder). */
      error?: string;
      /** Already rode in a message to the agent: not sent twice. */
      told?: boolean;
      task?: string;
    }
  | {
      who: "permission";
      requestId: string;
      tool: string;
      input: string;
      decision?: "allow" | "deny";
      /** Decided by a standing "sempre permitir" rule, not a click. */
      auto?: boolean;
      /** Production-gate reason: card turns red, "always" disappears. */
      prodRisk?: string | null;
      /** Human name of the asker (assistant/session title) for the card. */
      label?: string;
      /** The worker died before anyone answered: the buttons would talk to
       *  a process that no longer exists. */
      expired?: boolean;
      task?: string;
    }
  /** A recipe's questions, asked before the agent spends anything: the
   *  command as typed, and what it still leaves open (lib/recipes). */
  | { who: "recipe"; id: string; command: string; text: string; description: string; questions: import("./lib/recipes").RecipeQuestion[]; task?: string }
  /** The CLI's compaction summary: history, not conversation — folded. */
  | { who: "compact"; text: string; task?: string }
  /** Hark cut a turn at the per-turn ceiling: the numbers, and the ways
   *  on from here. `lifted` once the user chose to go on without one. */
  | { who: "ceiling"; taskId: string; spent: number; cap: number; lifted?: boolean; task?: string }
  | {
      who: "sys";
      text: string;
      task?: string;
      /** A chat this line points at ("ir para o chat"): a voice dispatch
       *  narrated in the general thread. */
      goto?: { title: string; sessionId?: string };
    };

export type Directives = {
  mode?: "manual" | "acceptEdits" | "plan" | "auto" | "bypass";
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  model?: string;
};

export type LiveWorker = {
  label: string;
  status: "running" | "turn_done" | "awaiting";
  directives: Directives;
  /** How full the session's context window is (0..1), from the last turn. */
  context_pct?: number | null;
  /** The window the model reported for that turn. */
  context_window?: number | null;
  /** Model that produced the last turn (the pill shows the truth). */
  model?: string | null;
  /** Registry id of the agent running it ("claude", "gemini", …). */
  agent?: string | null;
};

export type DispatchOutcome =
  | { status: "started"; task_id: string; directives: Directives }
  | { status: "done"; task_id: string; summary: string; cost_usd?: number }
  | { status: "failed"; task_id: string; summary: string; cost_usd?: number }
  | { status: "choice"; candidates: { session_id: string; title: string; last_ts: string }[] }
  | { status: "busy"; session_id: string }
  | { status: "no_match" };

/** A session held by a human at a terminal — nobody else may write it. */
export type SessionOwner = {
  session_id: string;
  /** The CLI's own name for the session ("workspace-fabrica-c7"). */
  name: string;
  cwd: string;
  pid?: number | null;
  started_at?: number | null;
};

/** One remembered ask turn from the global journal (mother restore). */
export type JournalTurn = {
  ts: string;
  question: string;
  fala: string;
  body: string;
  /** Which of Início's conversations; absent = the day's own thread. */
  conv?: string | null;
};

export type TranscriptEntry = {
  ts: string;
  role: "user" | "assistant" | "tool_use" | "tool_result" | "compaction";
  text: string;
  tool?: string;
  is_error: boolean;
};

/** Git state of the repository a task works in (zero tokens, from `git`). */
export type RepoState = {
  /** Repository ROOT — often an ancestor of the task's own workspace. */
  root: string;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** Files changed but not committed: staged, unstaged and untracked. */
  dirty: number;
  added: number;
  removed: number;
};

/** One file of a working tree's diff against HEAD (mirror of domain::repo::FileChange). */
export type FileChange = { path: string; added: number; removed: number; untracked: boolean; binary: boolean };

export type BoardTask = {
  title: string;
  status: "backlog" | "doing" | "waiting" | "done";
  /** The approved plan as a checklist (user-toggled). */
  subtasks?: { text: string; done: boolean }[];
  note?: string;
  updated_at: string;
  session_ids: string[];
  pinned: boolean;
  workspace?: string | null;
};

export type GateOut = {
  acao: "meta_hark" | "continuar_task" | "trocar_task" | "nova_task" | "pergunta";
  confianca: number;
  motivo: string;
  aviso?: string;
  task_alvo?: string;
  needs_confirmation: boolean;
  cost_usd?: number;
};

export type TaskCommandResult =
  | { kind: "open"; title: string; session_id?: string }
  | {
      kind: "switch";
      title: string;
      session_id?: string;
      note?: string;
      instruction?: string;
    }
  | { kind: "renamed"; title: string }
  | { kind: "pinned"; title: string }
  | { kind: "archived"; title: string }
  | { kind: "done"; title: string }
  | { kind: "open_file"; query: string; project?: string | null }
  | { kind: "project_added"; title: string; path: string }
  | { kind: "project_error"; title: string }
  /** "cria uma task X": the window creates it in the chat on screen. */
  | { kind: "create_task"; title: string }
  | { kind: "new_chat"; title: string; path: string; instruction?: string | null; agent?: string | null }
  | { kind: "open_project"; title: string; path: string; instruction?: string | null }
  /** "troca esse chat pro gemini": the focused thread moves to `agent`. */
  | { kind: "handoff"; agent: string; name: string }
  | { kind: "agent_error"; title: string }
  | { kind: "open_hq"; tab: "board" | "custos" }
  | { kind: "session_candidates"; query: string; candidates: SessionHit[] }
  /** Board tasks too close to call: the user picks, never a silent guess. */
  /** Spoken project not registered, but directories on disk match: offer
   *  them — registering is one pick away, never a dead end. */
  | { kind: "project_offer"; query: string; candidates: string[] }
  | {
      kind: "task_candidates";
      query: string;
      candidates: { title: string; session_id?: string | null; workspace?: string | null }[];
    }
  | { kind: "not_found"; query: string }
  /** "renomeia (esse chat | <query>) para X": the window resolves the
   *  session (focused when the query is empty) and names the chat. */
  | { kind: "rename"; query: string; title: string }
  /** "compacta o contexto": deliver "/compact" to the focused session. */
  | { kind: "compact" }
  /** "muda o modo pra X": switch the focused worker's permission mode. */
  | { kind: "set_mode"; mode: string }
  /** "abre as configurações": the settings modal on the mother window. */
  | { kind: "open_settings" };

/** One indexed session offered when recovering work by topic. */
export type SessionHit = {
  session_id: string;
  /** Never empty: real title, opening prompt, or the id. */
  title: string;
  cwd?: string | null;
  last_ts?: string | null;
  last_prompt?: string | null;
};

export type Overview = {
  contexts: string[];
  active: string;
  workers: {
    task_id: string;
    status: string;
    workspace: string;
    summary: string;
    session_id: string;
  }[];
  board: BoardTask[];
  projects: Project[];
  /** Code color scheme from config.toml ("hark" | "dracula" | custom). */
  theme: string;
  /** Config default permission mode for new workers ("" = CLI default). */
  default_mode: string;
  default_model: string;
  default_effort: string;
  /** UI language ("pt" | "en") — separate from the spoken one. */
  ui_language: string;
  /** SPOKEN language (STT/TTS) — drives the speech dictionary. */
  language: string;
  /** The assistant's own name (chat header, feed, announcements). */
  assistant_name: string;
  /** The human's first name (from $USER), for the greeting. */
  user_name: string;
  /** Tasks with a turn in flight right now, and their sessions. */
  in_flight: { task_id: string; session_id: string }[];
};

/** One aggregated bucket of the persistent spend ledger. */
export type SpendAgg = {
  key: string;
  /** Sum over the turns that carry a price — a floor when `priced_turns < turns`. */
  cost_usd: number;
  /** How many of `turns` reported USD at all. */
  priced_turns: number;
  input: number;
  output: number;
  cache_read: number;
  cache_created: number;
  turns: number;
  errors: number;
};

export type ContextWeight = {
  last_total_tokens: number;
  /** The total split into the parts that occupy the window. */
  cache_read: number;
  cache_created: number;
  input: number;
  output: number;
  context_window: number | null;
  pct: number | null;
};

/** One subscription usage window (5h, weekly, per-model weekly). */
export type LimitWindow = {
  key: string;
  /** 0..1 */
  used: number;
  resets_at?: string | null;
};

/** Last statusLine payload — the only source of subscription percentages. */
/** One model's line in the /usage breakdown (domain::usage::ModelLine). */
export type UsageModelLine = {
  model: string;
  input: number;
  output: number;
  cache_read: number;
  cache_created: number;
  cost_usd: number;
  turns: number;
};

export type UsageAgg = {
  key: string;
  cost_usd: number;
  input: number;
  output: number;
  cache_read: number;
  cache_created: number;
  turns: number;
  errors: number;
};

/** The /usage card: session breakdown + machine 24h + subscription. */
export type UsageReport = {
  session: {
    models: UsageModelLine[];
    turns: number;
    cost_usd: number;
    duration_ms: number;
    cache_hit: number | null;
    context: { total: number; window: number | null; pct: number | null };
  } | null;
  day: { total_usd: number; week_usd: number; kinds: UsageAgg[]; top: UsageAgg[] };
  /** Every agent session on this box, from the jsonl index — exact tokens. */
  machine: { models: UsageModelLine[]; turns: number; workspaces: UsageAgg[] };
  limits: StatusLine | null;
};

export type StatusLine = {
  context_used: number | null;
  context_tokens: number | null;
  context_window: number | null;
  model: string | null;
  session_id: string | null;
  limits: LimitWindow[];
};

export type BridgeStatus = {
  installed: boolean;
  age_secs: number | null;
  payload_path: string;
};

export type RateLimitState = {
  status: "allowed" | "allowed_warning" | "rejected";
  resets_at?: number | null;
  limit_kind?: string | null;
};

/** A file open in the local viewer. */
export type OpenFile = {
  /** Absolute path (what the backend reads/saves). */
  abs: string;
  /** 1-based line to scroll to, when the path carried one ("foo.rs:38"). */
  line?: number;
  /** Path relative to the project root (what the UI shows). */
  rel: string;
  project: Project;
  /** The chat this tab belongs to (phase 10.8: each chat keeps its own). */
  thread?: string;
};

/** A local, deterministic dispatch warning with its offered actions. */
export type DispatchWarning = {
  kind: "big_history" | "full_context";
  text: string;
  actions: ("compact_first" | "proceed")[];
};

/** One possible destination offered on the HUD. */
export type VoiceCandidate = {
  title: string;
  session_id?: string | null;
  workspace?: string | null;
  project_name?: string | null;
};

/** Where a spoken utterance will land (shown on the HUD before running). */
export type VoicePlan =
  | { kind: "command"; command: TaskCommandResult }
  | {
      kind: "work";
      instruction: string;
      task_title?: string | null;
      session_id?: string | null;
      workspace?: string | null;
      project_name?: string | null;
      new_task: boolean;
      /** "high" = silence confirms (chat on screen / unique address);
       *  "low" = search-resolved: an explicit verdict is required. */
      confidence: "high" | "low";
      /** Local precheck texts: any warning downgrades to explicit verdict
       *  and offers "compacta antes" / "segue". */
      warnings: string[];
    }
  | { kind: "candidates"; instruction: string; options: VoiceCandidate[] }
  | { kind: "question"; question: string }
  | { kind: "no_target"; instruction: string }
  /** "Foca no billing" / "volta": the main window enters or leaves the focus. */
  | { kind: "attention"; attention: Attention }
  /** A clean yes/no while a permission card waits anywhere. */
  | {
      kind: "permission_answer";
      request_id: string;
      label: string;
      tool: string;
      allow: boolean;
      always: boolean;
    };
