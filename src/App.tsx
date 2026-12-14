import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepIfSame } from "./lib/settle";
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelHandle,
} from "react-resizable-panels";
import { Copy, Download, ExternalLink, FileText, List, Maximize2, Minimize2, PanelLeft, PanelRight, Share2, SquareTerminal, Volume2, VolumeX, Wallet } from "lucide-react";
import { colourIndex, projColour, projectsInView, scopeOf } from "./lib/scope";
import { ANY_TOOL, chatMode, windowAllows } from "./lib/mode";
import { bangCommand, markTold, shellBlock, untold } from "./lib/bang";
import { BAR_WIDTH, barFits, barMode, readPinned, settleBar, toggleBar, writePinned, type BarState } from "./lib/sessionBar";
import VoiceOrb, { type OrbMode } from "./components/VoiceOrb";
import { lang, setLang, setSpeechLang, st, t } from "./lib/i18n";
import { conversationsOfToday, dayOf, days as journalDays, notificationLine } from "./lib/inicio";
import Artifacts, { ArtifactLinks, ArtifactPane, type ArtSel } from "./components/Artifacts";
import type { Destination } from "./lib/takeTo";
import Board, { type CardAsk } from "./components/Board";
import SharePopover, { type ShareRow } from "./components/SharePopover";
import VoiceRound from "./components/VoiceRound";
import { useVoiceRound } from "./hooks/useVoiceRound";
import BrowserPanel from "./components/BrowserPanel";
import { transcriptMarkdown } from "./lib/export";
import Composer from "./components/Composer";
import { toImagePair, type Attachment } from "./lib/composerText";
import { FileTabs } from "./components/FilesEditor";
import FilesWindow, { TreeToggle } from "./components/FilesWindow";
import { useFilesTree } from "./hooks/useFilesTree";
import Modals, { type Pending } from "./components/Modals";
import ReportDialog from "./components/ReportDialog";
import ModeSelect from "./components/ModeSelect";
import UsagePopover from "./components/UsagePopover";
import ModelSelect from "./components/ModelSelect";
import PanelFrame from "./components/PanelFrame";
import SearchPalette from "./components/SearchPalette";
import Reader from "./components/Reader";
import SessionPanel from "./components/SessionPanel";
import { collectOutputs, withPages } from "./lib/outputs";
import Sidebar, { type Door } from "./components/Sidebar";
import CreateChat from "./components/CreateChat";
import Demands from "./components/Demands";
import Mirror from "./components/Mirror";
import Notifications from "./components/Notifications";
import InicioBrief from "./components/InicioBrief";
import InicioGlance from "./components/InicioGlance";
import { Bell } from "lucide-react";
import { condense } from "./lib/mirror";
import { recoverSession as replacementFor, sessionVanished } from "./lib/recovery";
import { artifactFile, type PagesHome, harkTarget, pageId } from "./lib/harkLink";
import { chatFolder, draftThread, harkOwnedSession, inicioThread, newConversationId, rekeyMessages, rekeyRecord } from "./lib/threads";
import TerminalPane, { TerminalResume } from "./components/TerminalPane";
import { disposeShell } from "./components/ShellTerminal";
import PanelStrip, { PanelLauncher, type LaunchItem, type StripTab } from "./components/PanelStrip";
import { BOARD, BROWSER, EMPTY as NO_PANEL, FILES, activate, closeTab, fromOldRail, fromStored, joinTab, landed, makingTab, moveTab, openTab, pageTab, retarget, setRatio, shellTab, splitTab, togglePanel, toggleSplit, toStored, type Panel as SidePanel, type PanelTab } from "./lib/panelTabs";
import { recipeCall, unanswered, withAnswers, type Recipe } from "./lib/recipes";
import { optionWords, replyOptions } from "./lib/options";
import { presence, type Presence } from "./lib/presence";
import MakingPane from "./components/MakingPane";
import { NONE as NO_DRAFTS, dropped, latest, took, type Drafts, type PageDraft } from "./lib/pageDraft";
import Transcript from "./components/Transcript";
import EmptyProject from "./components/EmptyProject";
import WorkerChips from "./components/WorkerChips";
import TurnStatus, { type TurnState } from "./components/TurnStatus";
import { useWorkerDefaults } from "./hooks/useWorkerDefaults";
import { useAgentCatalog } from "./hooks/useAgentCatalog";
import { bypassFloorFor, modelPillFor, terminalResumeFor, unsupported } from "./lib/support";
import { useHarkEvents } from "./hooks/useHarkEvents";
import { useRepoStates } from "./hooks/useRepoStates";
import RepoRuler from "./components/RepoRuler";
import TaskNudge from "./components/TaskNudge";
import { offerTask } from "./lib/taskNudge";
import { ContextRing } from "./components/Meter";
import { agentError, askReplyMsg, firstSentence, isAuthError } from "./lib/format";
import Settings, { type Section as SettingsSection } from "./components/Settings";
import Onboarding from "./components/Onboarding";
import { checkForUpdate, restartIntoUpdate } from "./lib/updater";
import { OS } from "./lib/platform";
import WindowControls from "./components/WindowControls";
import { isDemo } from "./lib/demo";
import * as ipc from "./lib/ipc";
import { alreadyShown } from "./lib/transcript";
import { staleTurns } from "./lib/turns";
import { terminalPayload } from "./lib/terminalPayload";
import type {
  BoardTask,
  Directives,
  LiveWorker,
  Msg,
  OpenFile,
  Overview,
  Project,
  SessionHit,
  SessionOwner,
  TranscriptEntry,
  ArtifactPage,
  ArtifactTree,
  McpServer,
  BgTask,
} from "./types";
import { ARTIFACT_KINDS, type ArtifactKind } from "./types";

/** The names the side panel's tabs are asked for by (the stacked rail's,
 *  kept so every caller reads the same): `artefatos` is the links column
 *  of the artifacts view, the rest are tabs of the chat's panel. */
type RailItem = "terminal" | "arquivos" | "board" | "artefatos" | "browser";

export default function App({
  forcedProject,
  initialTask,
}: {
  forcedProject?: Project;
  /** Task to open on mount (a card click on the mother's global board). */
  initialTask?: { title: string; sessionId?: string };
}) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  // Mode/model/effort defaults for this window — seeded from config and
  // written back on every pick. Shared with the mother's chat.
  const defaults = useWorkerDefaults(overview ?? null);
  // "abre um chat gemini no hark" with no first task yet: the agent waits
  // with the draft until the first message opens the chat.
  const draftAgent = useRef<string | undefined>(undefined);
  const modeDefault = defaults.mode;
  const modelDefault = defaults.model;
  const effortDefault = defaults.effort;
  // Every Claude Code session of this project (index), newest first.
  const [chats, setChats] = useState<SessionHit[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  // Key for the window's general chat, which has no task title.
  const GENERAL = "";
  /** The persistent general chat's task id on the Rust side. Its events
   *  land in the GENERAL thread of the main window. */
  const HARK_CHAT = "hark-chat";
  /** No forced project = the main window: every project, the general chat
   *  backed by the persistent worker, board/costs/settings as views. */
  const isMain = !forcedProject;
  type View = "chat" | "board" | "ajustes" | "artefatos" | "criar" | "demandas";
  const [view, setView] = useState<View>("chat");
  // The artifacts view: the space and page on screen, the page's data
  // (for the composer's scope and the rail) and a tick that re-reads the
  // tree when an agent writes a page.
  const [artSel, setArtSel] = useState<ArtSel | null>(null);
  const [artPage, setArtPage] = useState<ArtifactPage | null>(null);
  const [artTree, setArtTree] = useState<ArtifactTree | null>(null);
  const [artTick, setArtTick] = useState(0);
  const [artCount, setArtCount] = useState(0);
  const onArtPage = useCallback((page: ArtifactPage | null, tree: ArtifactTree | null) => {
    setArtPage(page);
    setArtTree(tree);
  }, []);
  useEffect(() => {
    if (!isMain) return;
    ipc
      .artifactsSpaces()
      .then((spaces) => setArtCount(spaces.reduce((a, s) => a + s.pages, 0)))
      .catch(() => {});
  }, [isMain, artTick, overview]);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("geral");
  /** Settings on a given section (costs is one of them). */
  const openSettings = (section: SettingsSection = "geral") => {
    setSettingsSection(section);
    setView("ajustes");
  };
  const [setup, setSetup] = useState<ipc.SetupStatus | null>(null);
  const [updateReady, setUpdateReady] = useState<string | null>(null);
  /** The last typed message in flight on the general chat, for the one
   *  resend after a worker crash. */
  const chatInFlightRef = useRef<{ text: string; retried: boolean } | null>(null);
  /** A finished chat elsewhere offers "faz algo lá": the NEXT sentence
   *  may answer it. */
  const followUpRef = useRef<{ label: string; sessionId: string } | null>(null);
  // What each running turn is doing, keyed by thread — the status line
  // belongs to ONE chat, not to the window. A single global one showed
  // "1m 35s · quase terminando de pensar…" above every chat you opened,
  // and the first worker to finish wiped the clock of every other.
  const [turns, setTurns] = useState<Record<string, TurnState>>({});
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const [recording, setRecording] = useState(false);
  /** Sidebar rows pulsing after a voice dispatch landed on them. */
  const [pulsing, setPulsing] = useState<string[]>([]);
  /** Sessions with a worker on them, by task id: the history rows of the
   *  sidebar show the dot by session, since a chat needs no card. */
  const [liveSessions, setLiveSessions] = useState<Record<string, string>>({});
  /** Bumped when a session starts or a turn lands: the sidebar's chats
   *  come from the index, which just gained a line. */
  const [chatsNonce, setChatsNonce] = useState(0);
  /** Capture ended, whisper still grinding — seconds of it without Metal. */
  const [transcribing, setTranscribing] = useState(false);
  // The global Esc handler must see the live value (no stale closure).
  const recordingRef = useRef(false);
  const escOnTranscribe = useRef(0);
  const transcribingRef = useRef(false);
  const [pending, setPending] = useState<Pending>(null);
  // Read-only thread being viewed (board tab), never executes anything.
  /** Threads whose log has no more history above what is loaded. */
  const [historyDone, setHistoryDone] = useState<Record<string, boolean>>({});
  /** Sessions a human is holding at a terminal — ours or any other app's.
   *  While one is held, Hark reads its log and writes nothing. */
  const [owners, setOwners] = useState<SessionOwner[]>([]);
  /** Where each thread's mirror has read up to, in bytes of its log. */
  const mirror = useRef<Map<string, number>>(new Map());
  /** Armed by the held banner: the next message forks the held session
   *  into a NEW one and works there — the owner's transcript untouched. */
  const [forkDraft, setForkDraft] = useState<{ title: string; sessionId: string } | null>(null);
  /** Tasks auto-compacted on this climb of the context window. */
  const autoCompacted = useRef<Set<string>>(new Set());
  // Sessions whose heavy-session warning was answered "go ahead": the
  // user said no to compacting, and a compaction they refused is not
  // for the window to run anyway (25/09).
  const declinedCompact = useRef<Set<string>>(new Set());
  /** The login nudge fired already — expired OAuth fails every call, and
   *  one typed `claude` is help; five are harassment. */
  const loginNudged = useRef(false);
  const [reading, setReading] = useState<{
    sessionId: string;
    title: string;
    resume?: { title: string; note?: string };
  } | null>(null);
  // Task selected on the sidebar: messages continue it directly unless
  // the message explicitly names another one or is a question.
  const [focusedTask, setFocusedTask] = useState<{
    title: string;
    sessionId: string;
    note?: string;
    /** The folder the chat was opened in, when the opener knew it. */
    workspace?: string;
  } | null>(null);
  // The session bar's connectors and background tasks, per worker.
  const [connectors, setConnectors] = useState<Record<string, McpServer[]>>({});
  const [bgTasks, setBgTasks] = useState<Record<string, BgTask[]>>({});
  /** The thread on screen, as the key of everything a chat keeps for
   *  itself: its rail panel, its shells, its file tabs, its page. The
   *  general chat is the empty key. */
  // A "+" click on a project: the NEXT message opens a fresh session there.
  // Until then the draft is a page of its own (lib/threads.ts): it used
  // to borrow the general thread, and showed Hark's conversation with a
  // "novo chat em…" line stacked under it for every click.
  const [draftChat, setDraftChat] = useState<Project | null>(null);
  const draftChatRef = useRef(draftChat);
  draftChatRef.current = draftChat;
  // Which of Início's conversations is on screen: null is the day's own
  // thread (Hoje). Each has its page and its memory (fase 16): Início
  // used to be one thread a day, with no way to start over.
  const [inicioConv, setInicioConv] = useState<string | null>(null);
  const inicioConvRef = useRef(inicioConv);
  inicioConvRef.current = inicioConv;
  const threadKey =
    focusedTask?.title ?? (draftChat ? draftThread(draftChat.path) : inicioConv ? inicioThread(inicioConv) : GENERAL);
  // Hark's own chat, across restarts: the journal (local, zero tokens). Today
  // is the thread; the days before are rows in the Início sidebar, and one
  // of them can be on screen instead of today.
  const [journal, setJournal] = useState<import("./types").JournalTurn[]>([]);
  // The list of the day (Início › Demandas), ordered by the backend; "depois"
  // sinks a row to the end for this window's life.
  const [demands, setDemands] = useState<import("./types").Demand[]>([]);
  const demandsRef = useRef<import("./types").Demand[]>([]);
  demandsRef.current = demands;
  // Foco (inicio-e-code, decision 2): Início pinned to one chat. The chat
  // is focused as usual (composer, rail, events), but the screen stays
  // Início with a condensed mirror of it; "volta" or "pausa" releases.
  // The bell (inicio-e-code, decision 6): rows behind it, the panel open
  // or not, and the history already pulled in.
  const [notifRows, setNotifRows] = useState<import("./types").Notification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifHistory, setNotifHistory] = useState<import("./types").Notification[]>([]);
  const reloadNotifs = useCallback(() => {
    ipc.notifications().then((o) => setNotifRows(o.rows)).catch(() => {});
  }, []);
  const [inicioFocus, setInicioFocus] = useState<{ title: string; sessionId: string; since: number } | null>(null);
  const inicioFocusRef = useRef<{ title: string; sessionId: string; since: number } | null>(null);
  inicioFocusRef.current = inicioFocus;
  const [later, setLater] = useState<string[]>([]);
  const reloadDemands = useCallback(() => {
    ipc.demands().then(setDemands).catch(() => {});
  }, []);
  const demandsOrdered = useMemo(
    () => [...demands.filter((d) => !later.includes(d.id)), ...demands.filter((d) => later.includes(d.id))],
    [demands, later],
  );
  const [dayShown, setDayShown] = useState<string | null>(null);
  // Criar › the folders the CLI worked in that are no project yet.
  const [cliFolders, setCliFolders] = useState<import("./types").CliFolder[]>([]);
  useEffect(() => {
    if (view !== "criar") return;
    ipc.cliFolders().then(setCliFolders).catch(() => setCliFolders([]));
  }, [view]);
  const reloadJournal = useCallback(() => {
    ipc.journalRecent(400).then(setJournal).catch(() => {});
  }, []);
  // The two doors of the main window (docs/CHROME.md): Início is Hark's one
  // chat; Code is projects › chats. Remembered per machine.
  const [door, setDoor] = useState<Door>(() => {
    try {
      return localStorage.getItem("hark.door") === "code" ? "code" : "inicio";
    } catch {
      return "inicio";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("hark.door", door);
    } catch {
      /* private window: the door is not remembered */
    }
  }, [door]);
  // A task on screen belongs to Code: voice, a deep link or the palette
  // opening one brings that door along.
  useEffect(() => {
    if ((focusedTask || draftChat) && !inicioFocusRef.current) setDoor("code");
  }, [focusedTask, draftChat]);
  const [liveWorkers, setLiveWorkers] = useState<Record<string, LiveWorker>>({});
  const [focused, setFocused] = useState<string | null>(null);
  // Which agent answers the focused task: the owner of its session, or the
  // selected default for a chat that has no session yet. Asked of the
  // driver on focus change, corrected by the turn stream once the worker
  // speaks. Every control that needs a capability asks the sheet first,
  // so a feature this plugin lacks shows as disabled-with-a-reason.
  const { catalog, selected: selectedAgent } = useAgentCatalog();
  // The turn handler below is a stable callback: it reads the catalog
  // through a ref so a chat that opened before the sheet arrived still
  // sees the sheet when its context fills up.
  const catalogRef = useRef(catalog);
  useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);
  const [agentBySession, setAgentBySession] = useState<Record<string, string>>({});
  const focusedSession = focusedTask?.sessionId ?? "";
  useEffect(() => {
    let live = true;
    ipc
      .agentForSession(focusedSession)
      .then((id) => {
        if (!live) return;
        setAgentBySession((old) => (old[focusedSession] === id ? old : { ...old, [focusedSession]: id }));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [focusedSession]);
  const focusedAgent =
    (focused ? liveWorkers[focused]?.agent ?? undefined : undefined) ??
    agentBySession[focusedSession] ??
    selectedAgent;
  const modeOff = unsupported(catalog, focusedAgent, "directive_mode", t("cap_mode"));
  const modelOff = unsupported(catalog, focusedAgent, "directive_model", t("cap_model"));
  // What THIS chat's agent calls each tier; the pill speaks tiers, the
  // driver translates. An ACP agent with no table gets the pill disabled
  // with the config knob as the reason, never claude's names.
  const modelPill = modelPillFor(catalog, focusedAgent, defaults.tiers);
  const effortOff = unsupported(catalog, focusedAgent, "directive_effort", t("cap_effort"));
  const forkOff = unsupported(catalog, focusedAgent, "fork", t("held_fork"));
  const ringOff = unsupported(catalog, focusedAgent, "cost_reporting", t("cap_context"));
  const [speak, setSpeak] = useState(true);
  // "Arquivos" window: up to 5 tabs, LRU-evicted, dirty tabs protected.
  const [openFiles, setOpenFiles] = useState<OpenFile[]>([]);
  // The active tab is remembered per chat; every tab stays mounted so a
  // draft in another chat's file survives the switch.
  const [activeByThread, setActiveByThread] = useState<Record<string, number>>({});
  const activeFile = activeByThread[threadKey] ?? 0;
  const setActiveFile = (next: number | ((a: number) => number)) =>
    setActiveByThread((m) => ({ ...m, [threadKey]: typeof next === "function" ? next(m[threadKey] ?? 0) : next }));
  /** This chat's tabs, with their index in the window's list. */
  const threadFiles = openFiles.map((f, i) => ({ f, i })).filter(({ f }) => (f.thread ?? GENERAL) === threadKey);
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(new Set());
  const lastFocus = useRef(new Map<string, number>());
  // ...and its tree column (project trees + filter), open or folded.
  const [filesInitialProject, setFilesInitialProject] = useState<string | undefined>();
  const filesTree = useFilesTree();
  /** Typed window taking the whole work area (menu stays). */
  /** The side panel taking the whole work area (the menu stays). */
  const [panelWide, setPanelWide] = useState(false);
  /** Text handed to the composer from outside (a page to talk about). */
  const [composerPrefill, setComposerPrefill] = useState<{ text: string; nonce: number; images?: { dataUrl: string }[] } | undefined>();
  /** Cmd+P: bumped so the files window focuses its filter. */
  const [filesFocusKey, setFilesFocusKey] = useState(0);
  /** The history palette (Cmd+K, or the magnifier in the sidebar head). */
  const [chatPalette, setChatPalette] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  // Standing "sempre permitir" rules: task label → tools auto-approved.
  // Window-scoped by design: closing the window forgets every rule.
  const allowAlways = useRef<Map<string, Set<string>>>(new Map());
  /** How much of a chat comes back when you open it. Twelve entries — and
   *  a tool call plus its result are two — meant four real messages: a
   *  reopened chat showed almost nothing of the work it contained. Reading
   *  the log is local and free; only the DOM pays. */
  const HISTORY_TAIL = 150;
  /** How much further back one click reaches. */
  const HISTORY_PAGE = 200;
  /** What each thread has loaded so far, and where its window starts. */
  const history = useRef<Map<string, { count: number; firstKey: string }>>(new Map());

  // Mode chosen on the selector for NEW tasks (null = config default).

  /** Window's model choice ("" = auto/router); focused live tasks switch
   *  the process, otherwise it seeds new chats born here. */


  // Per-thread raw worker feed (the task's "terminal") and window spend.
  /** The worker's raw event lines. Its only reader was the terminal's
   *  feed tab, which is gone (the transcript already shows tool calls),
   *  so nothing accumulates here — the events hook still reports and the
   *  sink stays for a future log viewer, if one is ever wanted. */
  const [costs, setCosts] = useState<Record<string, number>>({});
  /**
   * THE SIDE PANEL (lib/panelTabs): one strip of tabs beside the chat for
   * pages, shells, the files, the browser and the board, as in the Claude
   * Code app. It replaced the rail of stacked panels, where each one had
   * a frame and they shared the height. Each chat keeps its own tabs:
   * come back to a chat and its pages and its file are there. A shell is
   * a process, not a view, so it is never reopened blind.
   */
  const PANEL_KEY = "hark.panel.v1";
  const [panelByThread, setPanelByThread] = useState<Record<string, SidePanel>>(() => {
    const read = (key: string): Record<string, unknown> => {
      try {
        const raw = window.localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    };
    const out: Record<string, SidePanel> = {};
    let stored = false;
    try {
      stored = window.localStorage.getItem(PANEL_KEY) != null;
    } catch {
      /* private window */
    }
    if (stored) {
      for (const [k, v] of Object.entries(read(PANEL_KEY))) {
        const panel = fromStored(v);
        if (panel.tabs.length) out[k] = panel;
      }
      return out;
    }
    // First run after the stacked rail: what each chat had open comes
    // over as tabs, with the one page its pane showed.
    const rails = read("hark.rail.v2");
    const pages = read("hark.page.v1") as Record<string, { space: string; id: string } | undefined>;
    for (const [k, list] of Object.entries(rails)) {
      const panel = fromOldRail(Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [], pages[k]);
      if (panel.tabs.length) out[k] = panel;
    }
    return out;
  });
  useEffect(() => {
    try {
      const keep = Object.fromEntries(
        Object.entries(panelByThread)
          .map(([k, panel]) => [k, toStored(panel)] as const)
          .filter(([, stored]) => stored.tabs.length > 0),
      );
      window.localStorage.setItem(PANEL_KEY, JSON.stringify(keep));
    } catch {
      /* private window */
    }
  }, [panelByThread]);
  const panel = panelByThread[threadKey] ?? NO_PANEL;
  const setPanel = (change: (p: SidePanel) => SidePanel) =>
    setPanelByThread((m) => ({ ...m, [threadKey]: change(m[threadKey] ?? NO_PANEL) }));
  /** The divider of a split panel while it is dragged: the share of the
   *  height the upper half has under the pointer. Written to the chat's
   *  panel on release, so a drag is one change and not a hundred. */
  const [splitDrag, setSplitDrag] = useState<number | null>(null);
  const sideBodyRef = useRef<HTMLDivElement>(null);
  /** Pages the agent wrote in the turn that is running, by chat: those
   *  are the ones that say what it is doing (lib/presence). */
  const [madeNow, setMadeNow] = useState<Record<string, string[]>>({});
  // Pages being written right now, per thread: shown, never saved.
  const [draftsByThread, setDraftsByThread] = useState<Record<string, Drafts>>({});
  /** The recipes of this machine, Hark's and the person's folder: read at
   *  start and when the window comes back (a file edited meanwhile). */
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  useEffect(() => {
    let told = "";
    const load = () =>
      ipc
        .recipes()
        .then((out) => {
          setRecipes(out.recipes);
          // A file that is not a recipe is said once, not at every focus.
          const bad = out.errors.map(([f, e]) => `${f}: ${e}`).join("\n");
          if (bad && bad !== told) for (const [f, e] of out.errors) push({ who: "sys", text: t("sys_recipe_bad", { f, e }), task: currentThread() ?? undefined });
          told = bad;
        })
        .catch(() => {});
    void load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** The full view was opened from a chat's pane: it has a way back. */
  const [artReturn, setArtReturn] = useState(false);
  /** The cost pill's popover: the subscription windows, not the session bar. */
  const [usageOpen, setUsageOpen] = useState(false);
  // The artifacts view has its own side panel (the page's links); the
  // board and the settings have none. Only a chat has the rail.
  const [artLinksOn, setArtLinksOn] = useState(false);
  // A new thread on screen starts beside the chat: taking the window was
  // the previous chat's.
  useEffect(() => setPanelWide(false), [threadKey]);

  // Real shell tabs (PTY ids). Owned here so hiding the pane keeps them.
  const [shells, setShells] = useState<string[]>([]);
  /** Which chat opened each shell: the panel shows the chat's own. */
  const [shellThread, setShellThread] = useState<Record<string, string>>({});
  const threadShells = shells.filter((id) => shellThread[id] === threadKey);
  /** The shell on screen, or the one looked at last: where a command
   *  sent from the chat lands. */
  const termTab = (() => {
    for (const id of panel.recent) {
      const tab = panel.tabs.find((x) => x.id === id);
      if (tab?.kind === "terminal" && threadShells.includes(tab.shell)) return tab.shell;
    }
    return threadShells[0] ?? "";
  })();
  const setTermTab = (shell: string) => setPanel((p) => activate({ ...p, shown: true }, shellTab(shell).id));
  const shellSeq = useRef(1);
  // Mirrors the sidebar panel's collapsed state (topbar toggle icon).
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [rateLimit, setRateLimit] = useState<import("./types").RateLimitState | null>(null);
  /** Timestamp of the last Esc, for the double-Esc worker abort. */

  const workersRef = useRef(liveWorkers);
  workersRef.current = liveWorkers;
  const liveSessionsRef = useRef(liveSessions);
  liveSessionsRef.current = liveSessions;
  const focusedTaskRef = useRef(focusedTask);
  focusedTaskRef.current = focusedTask;
  const overviewRef = useRef(overview);
  overviewRef.current = overview;
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  // stopWorker is declared below (hoisted); the ref keeps the Esc handler fresh.
  const stopWorkerRef = useRef<(taskId: string) => void>(() => {});
  stopWorkerRef.current = stopWorker;
  const interruptRef = useRef<(taskId: string) => void>(() => {});
  interruptRef.current = interruptWorker;
  // Same trick for the board→chat jump (mount effect and event listener).
  const openTaskRef = useRef<(title: string, sessionId?: string, note?: string) => void>(
    () => {},
  );
  openTaskRef.current = openTaskByTitle;
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const sidebarRef = useRef<ImperativePanelHandle>(null);
  // Tasks whose history was already injected once (avoid re-loading on refocus).
  const loadedTasks = useRef(new Set<string>());

  /** The thread on screen right now — the label of the focused worker, or
   *  of the focused task, or null for the window's general chat. */
  const currentThread = useCallback((): string | null => {
    const live = focusedRef.current;
    if (live) return workersRef.current[live]?.label ?? live;
    if (focusedTaskRef.current) return focusedTaskRef.current.title;
    if (draftChatRef.current) return draftThread(draftChatRef.current.path);
    return inicioConvRef.current ? inicioThread(inicioConvRef.current) : null;
  }, []);
  /** Threads whose next agent turn IS a compaction (we sent "/compact").
   *  The summary is pages long and the CLI writes it as ordinary prose. */
  const compacting = useRef<Set<string>>(new Set());
  /** The CLI's own opening line for a compaction, in case one arrives
   *  without us having asked (a session that compacted itself). */
  const COMPACTION_HEAD = /^This session is being continued from a previous conversation/;
  /** An auth failure anywhere: open the terminal with `claude` typed so
   *  /login is one Enter away. Detection is the health code (agent_auth),
   *  never a re-parse of wording here. */
  function nudgeLogin(err: unknown) {
    if (!isAuthError(err) || loginNudged.current) return;
    loginNudged.current = true;
    // The remedy as a message: a runnable block — its ▶ opens the
    // terminal pane beside and executes (user-asked shape, 26/08).
    const fence = "```";
    push({ who: "hark", text: `${t("auth_fix")}\n\n${fence}bash\nclaude /login\n${fence}` });
  }
  const nudgeRef = useRef(nudgeLogin);
  nudgeRef.current = nudgeLogin;
  const runInTerminalRef = useRef<(cmd: string, execute: boolean) => void>(() => {});

  const push = useCallback(
    (m: Msg, opts?: { replay?: boolean }) => {
      // ONCE: asCompaction consumes the "we asked for it" flag, so calling
      // it a second time would see a compaction as ordinary prose.
      const folded = asCompaction(m);
      // A compaction makes every context reading obsolete. The turn that
      // DID the compacting carries the whole pre-compaction prompt — the
      // largest the session ever was — so leaving it on the ring shows a
      // session at its fullest at the exact moment it got emptied. The
      // new size is unknown until the next turn reports one, and showing
      // nothing is the honest version of not knowing.
      if (folded.who === "compact") {
        setLedgerCtx(null);
        const thread = m.task ?? currentThread() ?? "";
        setLiveWorkers((old) => {
          const id = Object.keys(old).find((k) => old[k].label === thread);
          return id ? { ...old, [id]: { ...old[id], context_pct: null } } : old;
        });
      }
      return setMessages((old) => {
        // A line read back from the session file that the live events
        // already showed: same thread, same role, same text — not twice.
        if (opts?.replay && alreadyShown(old, folded)) return old;
        return [
        ...old,
        {
          ...folded,
          // An untagged message belongs to the general chat, so with a task
          // focused it is pushed straight out of view. Whatever is added
          // while a chat is open belongs to that chat unless the caller
          // named another thread.
          ...(m.task == null ? { task: currentThread() ?? undefined } : {}),
          ...((m.who === "user" || m.who === "hark") && m.ts == null
            ? { ts: Date.now() }
            : {}),
        },
      ];
      });
    },
    [currentThread],
  );
  /** The bubble and the backend's outbox entry share an id, so a message
   *  can say on screen that it has not run yet. `undefined` clears it:
   *  the queue let it go and it is an ordinary message again. */
  const markQueued = useCallback(
    (msgId: string, queued?: { state: "waiting" | "failed"; why?: string }) => {
      setMessages((old) =>
        old.map((m) => (m.who === "user" && m.msgId === msgId ? { ...m, queued } : m)),
      );
    },
    [],
  );

  /** Send to a live worker. Busy workers park the message instead of
   *  queueing it invisibly on stdin — the bubble shows it waiting, and
   *  `held` is how we learn that happened. */
  const sendQueued = useCallback(
    async (
      taskId: string,
      text: string,
      msgId: string,
      images: [string, string][] = [],
    ) => {
      const out = await ipc.workerSend(taskId, text, images, msgId);
      if (out.queued) markQueued(msgId, { state: "waiting" });
      setLiveWorkers((old) =>
        old[taskId] ? { ...old, [taskId]: { ...old[taskId], directives: out.directives } } : old,
      );
    },
    [markQueued],
  );

  /** The worker holding a message is the one whose label the bubble
   *  carries; an untagged bubble belongs to the thread in view. */
  const workerFor = useCallback(
    (taskLabel?: string) => {
      const want = taskLabel ?? currentThread();
      return Object.entries(liveWorkers).find(([, w]) => w.label === want)?.[0];
    },
    [liveWorkers, currentThread],
  );

  const queuedNow = useCallback(
    (msgId: string, taskLabel?: string) => {
      const taskId = workerFor(taskLabel);
      if (!taskId) return;
      ipc.workerQueuedNow(taskId, msgId).catch((err) => {
        push({ who: "sys", text: t("sys_queue_err", { e: agentError(err) }) });
      });
    },
    [workerFor, push],
  );

  const queuedDrop = useCallback(
    (msgId: string, taskLabel?: string) => {
      const taskId = workerFor(taskLabel);
      if (!taskId) return;
      ipc
        .workerQueuedDrop(taskId, msgId)
        // It never ran and never will: the bubble goes with it.
        .then(() =>
          setMessages((old) =>
            old.filter((m) => !(m.who === "user" && m.msgId === msgId)),
          ),
        )
        .catch((err) => push({ who: "sys", text: t("sys_queue_err", { e: agentError(err) }) }));
    },
    [workerFor, push],
  );

  /** Turn an agent reply that is really a compaction summary into the
   *  folded kind. Live, the only tell is that we asked for it; a session
   *  that compacted itself is caught by the CLI's fixed opening line. */
  const asCompaction = useCallback((m: Msg): Msg => {
    if (m.who !== "hark") return m;
    const thread = m.task ?? currentThread() ?? "";
    const asked = compacting.current.delete(thread);
    const isSummary = COMPACTION_HEAD.test(m.text);
    if (!asked && !isSummary) return m;
    // We asked and what came back is not a summary: the agent declined.
    // Folded as a "compaction" it became a bare English sentence sitting
    // where a summary should be ("Not enough messages to compact."), which
    // reads like the compaction happened and produced that. It is a
    // refusal, and it says so as one.
    if (asked && !isSummary && m.text.trim().length < 200) {
      return { who: "sys", text: t("sys_compact_fail", { e: m.text.trim() }), task: m.task };
    }
    return { who: "compact", text: m.text, task: m.task };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Thread key for worker events: the task LABEL, stable and readable. */
  const labelFor = useCallback(
    (taskId: string) => (taskId === HARK_CHAT ? GENERAL : (workersRef.current[taskId]?.label ?? taskId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const refresh = useCallback(() => {
    reloadDemands();
    reloadNotifs();
    ipc
      .overview()
      .then((o) => {
        // Language first: setOverview re-renders with t() already right.
        setLang(o.ui_language);
        setSpeechLang(o.language);
        setOverview(o);
        // Code-surface theme (chat blocks, editor, terminal) via CSS vars.
        document.documentElement.dataset.theme = o.theme;
        // A clock with no turn behind it ends here, whatever event was
        // missed: the backend's list of turns in flight is the truth.
        const ft = focusedTaskRef.current;
        const sessionOf = (key: string): string | null => {
          if (ft && ft.title === key) return ft.sessionId ?? null;
          const task = o.board.find((b) => b.title === key);
          return task?.session_ids.find((s) => (o.in_flight ?? []).some((w) => w.session_id === s)) ?? task?.session_ids[0] ?? null;
        };
        const stale = staleTurns(turnsRef.current, o.in_flight ?? [], sessionOf, GENERAL);
        if (stale.length) {
          setTurns((old) => {
            const next = { ...old };
            for (const k of stale) delete next[k];
            return next;
          });
        }
      })
      .catch(() => {});
    // Full Claude Code history of this project (local index): the sidebar
    // shows every chat, not only the ones the board already knows.
    if (forcedProject) {
      ipc.projectSessions(forcedProject.path).then(setChats).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // While a clock runs, ask the backend every few seconds whether the
  // turn is still there: the reconcile in refresh ends the ones that are not.
  const turnsOpen = Object.keys(turns).length > 0;
  useEffect(() => {
    if (!turnsOpen) return;
    const id = window.setInterval(refresh, 5000);
    return () => window.clearInterval(id);
  }, [turnsOpen, refresh]);
  // The main window lists every project's history: one query per
  // registered project, merged. Refreshed with the project list.
  const projectPaths = (overview?.projects ?? []).map((p) => p.path).join("\n");
  useEffect(() => {
    if (!isMain || !projectPaths) return;
    let alive = true;
    Promise.all(projectPaths.split("\n").map((path) => ipc.projectSessions(path).catch(() => [] as SessionHit[])))
      .then((lists) => {
        if (alive) setChats(lists.flat());
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPaths, chatsNonce]);

  // Main window only: the first-run gate, the update poll and the general
  // chat's stored record (the mother's three boot duties).
  useEffect(() => {
    if (!isMain) return;
    ipc
      .setupStatus()
      .then((st) => {
        // Any usable backend counts: a machine with only gemini or codex
        // must not be sent to a wizard asking for claude.
        if (!st.onboarded && (!st.config_exists || !st.whisper_ok || !st.agent_ok)) setSetup(st);
      })
      .catch(() => {});
    let alive = true;
    const poll = async () => {
      const cfg = await ipc.configRead().catch(() => null);
      if (!cfg?.values.auto_update) return;
      const up = await checkForUpdate();
      if (alive && up.kind === "ready") setUpdateReady(up.version);
    };
    void poll();
    const id = setInterval(poll, 6 * 60 * 60 * 1000);
    // Hark's chat is CONTINUOUS across restarts: today's journal turns
    // repaint the thread. Local, zero tokens. The days before are rows in
    // the sidebar (journalDays), not part of today.
    void (async () => {
      const journal = await ipc.journalRecent(400).catch(() => [] as import("./types").JournalTurn[]);
      if (!alive) return;
      setJournal(journal);
      const today = new Date().toDateString();
      const hist: (Msg & { ts?: number })[] = [];
      for (const turn of journal) {
        const at = new Date(turn.ts);
        if (Number.isNaN(at.getTime()) || at.toDateString() !== today) continue;
        const ts = at.getTime();
        // A turn of one of today's conversations goes back to its page.
        const task = turn.conv ? inicioThread(turn.conv) : undefined;
        hist.push({ who: "user", text: turn.question, ts, task });
        hist.push({ who: "hark", text: turn.fala, detalhes: turn.body || undefined, ts, task });
      }
      if (hist.length) setMessages((old) => [...hist.slice(-80), ...old]);
    })();
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const say = useCallback((text: string) => {
    if (speakRef.current) ipc.speak(text).catch(() => {});
  }, []);
  const pushRaw = useCallback((_label: string, _line: string) => {}, []);
  const addCost = useCallback((label: string, usd: number) => {
    setCosts((old) => ({ ...old, [label]: (old[label] ?? 0) + usd }));
  }, []);

  useEffect(refresh, [refresh]);

  // Who is holding a session right now. One question, asked on a timer,
  // answered from the CLI's own listing — so a terminal opened OUTSIDE
  // Hark (iTerm, tmux, another machine's app) counts exactly the same.
  useEffect(() => {
    let alive = true;
    const tick = () =>
      ipc
        .sessionOwners()
        .then((list) => {
          // Same answer → same reference → no render (lib/settle.ts).
          if (alive) setOwners(keepIfSame(list));
        })
        .catch(() => {});
    tick();
    // One period of the Rust side's cache (session_owners): every window
    // asking within it shares ONE `claude agents` spawn.
    const id = setInterval(tick, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  /** The terminal session holding the chat on screen, if any. */
  const heldBy = focusedTask
    ? owners.find((o) => o.session_id === focusedTask.sessionId)
    : undefined;
  const heldByRef = useRef(heldBy);
  const previouslyHeld = heldByRef.current;
  heldByRef.current = heldBy;

  // Mirror: while the terminal owns the session, follow its log. The file
  // is append-only and `--resume` writes to the SAME one, so reading what
  // grew IS the mirror — no process, no tokens, no cooperation needed from
  // whoever is typing over there.
  useEffect(() => {
    const task = focusedTask;
    if (!task || !heldBy) return;
    let alive = true;
    const tick = () => {
      // Until the chat has loaded its history there is no offset to
      // follow from; reading "from zero" on a held desktop session meant
      // its whole log (10/11). The next tick finds the offset set.
      const at = mirror.current.get(task.title);
      if (at == null) return;
      ipc
        .transcriptSince(task.sessionId, at)
        .then((out) => {
          if (!alive) return;
          mirror.current.set(task.title, out.offset);
          for (const e of out.entries) {
            const msg = entryToMsg(e, task.title);
            if (msg) push(msg, { replay: true });
          }
        })
        .catch(() => {});
    };
    const id = setInterval(tick, 1500);
    tick();
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedTask?.title, focusedTask?.sessionId, heldBy?.pid]);

  // The boundary, said out loud in the thread: the wheel changing hands is
  // the one thing that must never be silent.
  useEffect(() => {
    const title = focusedTask?.title;
    if (!title) return;
    if (heldBy && !previouslyHeld) {
      push({ who: "sys", text: t("sys_wheel_to_terminal", { name: heldBy.name }), task: title });
    }
    if (!heldBy && previouslyHeld) {
      // One last read: the final turns land before the chat unlocks.
      const at = mirror.current.get(title);
      if (at == null) return;
      ipc
        .transcriptSince(previouslyHeld.session_id, at)
        .then((out) => {
          mirror.current.set(title, out.offset);
          for (const e of out.entries) {
            const msg = entryToMsg(e, title);
            if (msg) push(msg, { replay: true });
          }
          push({
            who: "sys",
            text: t("sys_wheel_back_n", { n: out.entries.length }),
            task: title,
          });
        })
        .catch(() => push({ who: "sys", text: t("sys_wheel_back"), task: title }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldBy?.session_id, heldBy?.pid]);

  // This window was opened by a card click: the chat of that task is the
  // landing screen, history already loaded, ready to keep working.
  useEffect(() => {
    if (initialTask) openTaskRef.current(initialTask.title, initialTask.sessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tell the voice layer what this window is looking at: an unaddressed
  // spoken sentence lands HERE while this window is the focused one.
  useEffect(() => {
    const report = () =>
      ipc
        .setActiveContext({
          project_path: forcedProject?.path ?? null,
          project_name: forcedProject?.name ?? null,
          task_title: focusedTask?.title ?? null,
          session_id: focusedTask?.sessionId || null,
        })
        .catch(() => {});
    report();
    window.addEventListener("focus", report);
    return () => window.removeEventListener("focus", report);
  }, [focusedTask, forcedProject]);

  // "Reportar um problema": the sidebar's bug button and the native menu
  // both land here.
  const [reportOpen, setReportOpen] = useState(false);

  useHarkEvents({
    labelFor,
    push,
    setMessages,
    setLiveWorkers,
    pushRaw,
    addCost,
    // The turn landed: that chat's clock stops, and only that one. The
    // event's own label and the worker registry's can disagree (a renamed
    // card), so both keys are cleared.
    onWorkerTurn: useCallback(
      (
        label: string,
        _err: boolean,
        taskId?: string,
        contextPct?: number | null,
        _cost?: number,
        session?: string | null,
        errorCode?: string | null,
        _model?: string | null,
        agent?: string | null,
      ) => {
        endTurn(label, taskId);
        setChatsNonce((n) => n + 1);
        // The return moment of a focus: the chat on Início's composer
        // finished its turn. Say so where the person is, and what waits.
        if (inicioFocusRef.current?.title === label) {
          push({ who: "sys", text: t("sys_focus_turn_done", { t: label }), goto: { title: label, sessionId: session ?? undefined } });
          const waiting = demandsRef.current.filter((d) => d.title !== label).slice(0, 3).map((d) => d.title);
          if (waiting.length) push({ who: "sys", text: t("sys_focus_waiting", { list: waiting.join(" · ") }) });
        }
        // The clock on screen is keyed by the chat's title, the event by
        // the worker's label, and the two can differ (a chat titled later
        // than its first prompt): the session says which chats are done.
        // Their mirror moves to the end of the file too, so a later
        // catch-up does not read this turn back.
        if (session) {
          const ft = focusedTaskRef.current;
          const titles = new Set<string>();
          if (ft?.sessionId === session) titles.add(ft.title);
          for (const tk of overviewRef.current?.board ?? []) {
            if (tk.session_ids.includes(session)) titles.add(tk.title);
          }
          for (const title of titles) {
            endTurn(title);
            ipc
              .transcriptSince(session, mirror.current.get(title) ?? 0)
              .then((out) => mirror.current.set(title, out.offset))
              .catch(() => {});
          }
        }
        // Auth death is fatal and identical on retry: the remedy is the
        // terminal, so open it with `claude` typed (once per window).
        if (errorCode === "agent_auth") nudgeRef.current("agent_auth:turn");
        if (taskId === HARK_CHAT) {
          // The reply landed (or failed as an answer): nothing in flight.
          chatInFlightRef.current = null;
          return;
        }
        // A chat finished elsewhere: the next sentence in the general chat
        // may answer the offer. Failures announce but never offer.
        if (isMain && !_err && session) followUpRef.current = { label, sessionId: session };
        // FASE 8.6: act on context pressure instead of only warning. At
        // 85% the next turns degrade and a forced summary is coming
        // anyway; compacting NOW is the cheap version of that. Once per
        // climb — the flag re-arms when the window drops back.
        // Never on a reading past 100%: that is a window we were told
        // wrong, not a full one, and a 1M-token compaction is the most
        // expensive turn there is (30491% set one off, 25/09). Never
        // either on a session whose user already said no to it.
        const refused = !!session && declinedCompact.current.has(session);
        if (taskId && contextPct != null && contextPct <= 1 && !refused) {
          if (contextPct >= 0.85 && !autoCompacted.current.has(taskId)) {
            autoCompacted.current.add(taskId);
            // "/compact" is claude's; an ACP agent has it only when it
            // announced it. Sent elsewhere it is a paid, useless turn.
            const pct = Math.round(contextPct * 100);
            void (async () => {
              const sheet = agent ? catalogRef.current[agent] : undefined;
              if (sheet && sheet.plugin !== "claude") {
                const cmds = await ipc.slashCommands(forcedProject?.path).catch(() => [] as string[]);
                if (!cmds.some((c) => c.replace(/^\//, "") === "compact")) {
                  push({ who: "sys", text: t("no_compact_here", { name: sheet.name }), task: label });
                  return;
                }
              }
              compacting.current.add(label);
              push({ who: "sys", text: t("sys_auto_compact", { pct }), task: label });
              beginTurn(label);
              ipc.workerSend(taskId, "/compact", []).catch(() => endTurn(label));
            })();
          } else if (contextPct < 0.7) {
            autoCompacted.current.delete(taskId);
          }
        }
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [],
    ),
    onSpeaking: setSpeaking,
    onMicPhase: useCallback((phase: "capturing" | "transcribing" | "idle") => {
      const live = phase === "capturing";
      recordingRef.current = live;
      transcribingRef.current = phase === "transcribing";
      setRecording(live);
      setTranscribing(phase === "transcribing");
    }, []),
    // Real events drive the status; nothing here is inferred from timers.
    // Each event names the thread it belongs to, so a busy worker never
    // moves the clock of the chat you are reading.
    onTurnActivity: useCallback(
      (
        thread: string,
        phase: "thinking" | "writing" | "calling" | "tool",
        detail?: string,
        chars?: number,
      ) =>
        setTurns((old) => {
          // A turn this window did not start — dispatched by voice, or by
          // another window — still deserves a status the moment it speaks.
          // Its clock counts from the first event seen HERE; no earlier
          // timestamp exists on this side.
          const running = old[thread] ?? {
            startedAt: Date.now(),
            phase: { kind: "thinking" as const },
            chars: 0,
          };
          return {
            ...old,
            [thread]: {
              ...running,
              phase:
                phase === "tool" ? { kind: "tool", name: detail ?? "tool" } : { kind: phase },
              chars: running.chars + (chars ?? 0),
            },
          };
        }),
      [],
    ),
    // The meter ticking under the status line: what this turn has cost so
    // far, as the backend prices its calls. Null dollars = unpriced.
    onTurnSpend: useCallback(
      (thread: string, usd: number | null) =>
        setTurns((old) => {
          const running = old[thread] ?? {
            startedAt: Date.now(),
            phase: { kind: "thinking" as const },
            chars: 0,
          };
          return { ...old, [thread]: { ...running, usd } };
        }),
      [],
    ),
    onRateLimit: setRateLimit,
    onOpenReport: useCallback(() => setReportOpen(true), []),
    // The main window is the one that SPEAKS; project windows stay quiet.
    announce: isMain,
    // Other windows and the HUD redirect here for the global views.
    onMainTab: useCallback((tab: string) => {
      if (tab === "board") setView("board");
      if (tab === "custos") openSettings("custos");
      if (tab === "settings") openSettings();
    }, []),
    // The general chat speaks its ACTUAL reply (first sentence), at once.
    // Another chat says what it did, named, once it has gone quiet: a
    // fixed "I am done there, want something?" per turn said nothing, and
    // said it once for every agent that came back.
    turnSpeech: useCallback((taskId: string, text: string, isError: boolean, label: string) => {
      if (!isMain || isError) return undefined;
      // The options a reply ends with are buttons, not something to say.
      const said = firstSentence(replyOptions(text).body);
      if (taskId === HARK_CHAT) return said || undefined;
      return said ? st("sp_fu_summary", { t: label, s: said }) : undefined;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
    speaksAtOnce: useCallback((taskId: string) => taskId === HARK_CHAT, []),
    // Spoken turns handled by the HUD land in the general thread too.
    onChatEcho: useCallback(
      (
        question: string,
        reply: { fala: string; detalhes?: string; itens?: string[]; cost_usd?: number; model?: string } | undefined,
        work: boolean,
      ) => {
        if (!isMain) return;
        push({ who: "user", text: question });
        if (work) chatInFlightRef.current = { text: question, retried: false };
        if (reply) push({ who: "hark", ...askReplyMsg(reply) });
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [],
    ),
    // The voice feed of the mother, as one quiet line in the general thread.
    onVoiceAction: useCallback((utterance: string, target?: string | null, status?: string) => {
      if (!isMain) return;
      // The narration carries a way back to the chat the work landed in,
      // and that chat's row pulses for a beat: voice never switched the
      // scope, so the eye has to be told where it went.
      push({
        who: "sys",
        text: `${t("hud_voice_line")} “${utterance}” → ${target ?? "?"}${status ? ` · ${status}` : ""}`,
        goto: target ? { title: target } : undefined,
      });
      if (target) {
        setPulsing((p) => [...p.filter((x) => x !== target), target]);
        window.setTimeout(() => setPulsing((p) => p.filter((x) => x !== target)), 4000);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
    autoAllow: useCallback(
      (ask: import("./types").PermissionAsk) => {
        const label = workersRef.current[ask.task_id]?.label ?? ask.label ?? ask.task_id;
        // A standing rule of this chat, or a relaxed mode picked over a
        // running turn (flagged by the backend on the ask). The production
        // gate overrides both.
        return windowAllows(ask, allowAlways.current.get(label));
      },
      [],
    ),
    // Spoken "sempre pode" (HUD) reaches THIS window's standing rules too.
    onAllowRule: useCallback((label: string, tool: string) => {
      const set = allowAlways.current.get(label) ?? new Set<string>();
      set.add(tool);
      allowAlways.current.set(label, set);
    }, []),
    onQueued: markQueued,
    speakRef,
    refresh,
    onWorkerExit: useCallback((taskId: string, reason?: string | null) => {
      endTurn(null, taskId);
      setLiveSessions((old) => {
        const { [taskId]: _gone, ...rest } = old;
        return rest;
      });
      setChatsNonce((n) => n + 1);
      if (taskId === HARK_CHAT) {
        // One retry, announced: hark_chat_send respawns the worker on the
        // same session, so the conversation's memory survives the crash.
        // An unauthenticated death would die again: no resend.
        const inflight = chatInFlightRef.current;
        if (inflight && !inflight.retried && !(reason ?? "").includes("agent_auth")) {
          chatInFlightRef.current = { ...inflight, retried: true };
          push({ who: "sys", text: t("chat_crash_resend", { why: reason ? ` (${reason})` : "" }) });
          ipc.harkChatSend(inflight.text).catch((err) => push({ who: "sys", text: t("sys_chat_err", { e: String(err) }) }));
        } else {
          chatInFlightRef.current = null;
        }
        return;
      }
      // Its open asks can never be answered now: approving would reach a
      // process that is gone. They say so instead of offering buttons.
      const label = labelFor(taskId);
      setMessages((old) =>
        old.map((m) =>
          m.who === "permission" && !m.decision && !m.expired && m.task === label
            ? { ...m, expired: true }
            : m,
        ),
      );
      setLiveWorkers((old) => {
        const next = { ...old };
        delete next[taskId];
        return next;
      });
      setFocused((f) => (f === taskId ? null : f));
    }, []),
    onFocusTask: useCallback((title: string, sessionId?: string | null) => {
      setView("chat");
      openTaskRef.current(title, sessionId ?? undefined);
    }, []),
    onFocusProject: useCallback((project: Project) => {
      setView("chat");
      startDraftRef.current(project);
    }, []),
    onPageDraft: useCallback((taskId: string, draft: PageDraft) => {
      const thread = labelFor(taskId);
      setDraftsByThread((m) => {
        const was = m[thread] ?? NO_DRAFTS;
        const next = took(was, draft);
        return next === was ? m : { ...m, [thread]: next };
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
    onArtifactWritten: useCallback((space: string, id: string, taskId?: string | null, path?: string | null) => {
      setArtTick((n) => n + 1);
      if (!taskId) return;
      // Made in view: the page a chat's agent writes gets a tab beside
      // that chat, and takes the place of the tab a recipe opened for it.
      const thread = labelFor(taskId);
      // The page is there: its preview gives way to it.
      setDraftsByThread((m) => {
        const was = m[thread];
        if (!was) return m;
        const next = path ? dropped(was, space, path) : NO_DRAFTS;
        return next === was ? m : { ...m, [thread]: next };
      });
      const tab = pageTab(space, id);
      setPanelByThread((m) => {
        const was = m[thread] ?? NO_PANEL;
        const next = landed(was, tab);
        return next === was ? m : { ...m, [thread]: next };
      });
      setMadeNow((m) => (m[thread]?.includes(tab.id) ? m : { ...m, [thread]: [...(m[thread] ?? []), tab.id] }));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
    onDemandsChanged: reloadDemands,
    onNotificationsChanged: reloadNotifs,
    // Spoken "foca no billing" / "volta": the main window moves the focus.
    onAttention: useCallback((att: import("./types").Attention) => {
      if (!isMain) return;
      if (att.kind === "leave") {
        leaveFocus();
        return;
      }
      const target = resolveFocusTarget(att.target);
      if (target) void enterFocus(target);
      else push({ who: "sys", text: t("sys_focus_not_found") });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
    // domain::notifications::may_speak, on this side of the bridge: never
    // with the window in front; behind it, a focus is not interrupted
    // unless it is the chat in focus that ended.
    maySpeak: useCallback((label: string) => {
      const focus = inicioFocusRef.current;
      return !document.hasFocus() && (!focus || focus.title === label);
    }, []),
    // A new row behind the bell: the list refreshes, and Hoje gets the
    // same line (the chat in focus already said so in its own words).
    onNotification: useCallback((n: import("./types").Notification) => {
      reloadNotifs();
      if (!isMain) return;
      const line = notificationLine(n, {
        conversation: inicioConvRef.current,
        focusTitle: inicioFocusRef.current?.title,
      });
      if (line) push({ who: "sys", ...line });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
    onOpenPage: useCallback((space: string, id: string) => {
      setView("artefatos");
      setArtSel({ space, id });
    }, []),
    onDeepLinkUnknown: useCallback((url: string) => {
      push({ who: "sys", text: t("share_link_unknown", { url }) });
    }, []),
    // The hotkey with this window in front: the composer listens, no HUD.
    onHudListen: useCallback(() => voiceStartRef.current(), []),
    onSessionStarted: useCallback((taskId: string, sessionId: string, mcpServers?: McpServer[]) => {
      if (mcpServers) setConnectors((old) => ({ ...old, [taskId]: mcpServers }));
      // A fresh chat finally has a session: link the focused task to it.
      const label = workersRef.current[taskId]?.label;
      setFocusedTask((old) =>
        old && old.title === label ? { ...old, sessionId } : old,
      );
      setLiveSessions((old) => ({ ...old, [taskId]: sessionId }));
      setChatsNonce((n) => n + 1);
    }, []),
    onChatRenamed: useCallback((sessionId: string, title: string) => {
      // The worker of that session keeps streaming under the label it was
      // spawned with: move its thread to the name every row now shows.
      const taskId = Object.entries(liveSessionsRef.current).find(([, s]) => s === sessionId)?.[0];
      const label = taskId ? workersRef.current[taskId]?.label : undefined;
      if (label && label !== title) rekeyThreadRef.current(label, title);
      setChatsNonce((n) => n + 1);
    }, []),
    onBackgroundStarted: useCallback((taskId: string, description: string, command: string) => {
      setBgTasks((old) => ({ ...old, [taskId]: [...(old[taskId] ?? []), { id: `${taskId}:${Date.now()}`, description, command, startedAt: Date.now() }] }));
    }, []),
    onBackgroundDone: useCallback((taskId: string, status: string, summary: string) => {
      // The notification names the command in quotes; the oldest running
      // one with that description is the one that finished.
      setBgTasks((old) => {
        const list = old[taskId] ?? [];
        const quoted = summary.match(/"([^"]+)"/)?.[1];
        const i = list.findIndex((b) => !b.doneAt && (!quoted || b.description === quoted));
        if (i < 0) return old;
        const next = list.slice();
        next[i] = { ...next[i], status, summary, doneAt: Date.now() };
        return { ...old, [taskId]: next };
      });
    }, []),
  });

  // Global shortcuts: Cmd+P quick-open, Cmd+B sidebar collapse,
  // Esc cuts the voice, double-Esc aborts the focused worker.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Cmd+P is the files window with its filter ready, the way Claude
      // Code's app does it; Cmd+K is "Procurar" over everything.
      if ((e.metaKey || e.ctrlKey) && e.key === "p") {
        e.preventDefault();
        filesTree.set(true);
        ensureRailRef.current("arquivos");
        setFilesFocusKey((n) => n + 1);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setChatPalette((q) => !q);
      }
      // The side panel's keys, the ones the Claude Code app uses.
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const which = mod && !e.shiftKey && key === "." ? "toggle" : mod && !e.shiftKey && key === "j" ? "terminal" : mod && e.shiftKey && key === "f" ? "files" : mod && e.shiftKey && key === "b" ? "browser" : null;
      if (which) {
        e.preventDefault();
        panelKeyRef.current(which);
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === "b") {
        e.preventDefault();
        const panel = sidebarRef.current;
        if (panel) panel.isCollapsed() ? panel.expand() : panel.collapse();
      }
      // App settings live on the mother: Cmd+, from here redirects.
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        if (isMain) openSettings();
        else ipc.focusMain("settings").catch(() => {});
      }
      // Permission pending and not typing anywhere: y / n / a decide it
      // from wherever the focus is — no mouse trip required.
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        !!target?.isContentEditable;
      if (!typing && !e.metaKey && !e.ctrlKey && pendingPermRef.current?.who === "permission") {
        if (e.key === "y" || e.key === "n" || e.key === "a") {
          e.preventDefault();
          answerPermissionRef.current(
            pendingPermRef.current.requestId,
            e.key !== "n",
            e.key === "a",
          );
          return;
        }
      }
      // Dispatch confirm open: Enter fires it, Esc cancels — from
      // anywhere (the textarea handles its own keys).
      if (!typing && pendingRef.current?.kind === "confirm-dispatch") {
        if (e.key === "Enter") {
          e.preventDefault();
          confirmDispatchRef.current();
          return;
        }
        if (e.key === "Escape") {
          setPending(null);
          return;
        }
      }
      if (e.key === "Escape") {
        // Recording? Esc means "parei de falar": cut the capture and let
        // the transcription of what was said proceed. Nothing else.
        if (recordingRef.current) {
          ipc.hearStop().catch(() => {});
          return;
        }
        // Already transcribing? One Esc must not throw the words away:
        // it is the key that SENDS a moment earlier, and the capture may
        // have ended by itself in between (23/11). A second one, soon
        // after, kills the turn.
        if (transcribingRef.current) {
          const now = Date.now();
          if (now - escOnTranscribe.current <= 4000) ipc.hearAbort().catch(() => {});
          escOnTranscribe.current = now;
          return;
        }
        ipc.speakStop().catch(() => {});
        // Esc stops the TURN and keeps the conversation, which is what a
        // stop key means next to running work. Ending the session is a
        // louder, separate act — it does not belong on a keystroke people
        // press to dismiss things.
        const target = focusedRef.current;
        if (target) interruptRef.current(target);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A project window sees ONLY its project: sidebar, board, scope.
  const allProjects = overview?.projects ?? [];
  const projects = forcedProject
    ? allProjects.filter((p) => p.path === forcedProject.path).length > 0
      ? allProjects.filter((p) => p.path === forcedProject.path)
      : [forcedProject]
    : allProjects;
  const inForced = (workspace?: string | null) =>
    !!workspace &&
    !!forcedProject &&
    (workspace === forcedProject.path || workspace.startsWith(`${forcedProject.path}/`));
  const board = (overview?.board ?? []).filter((t) => !forcedProject || inForced(t.workspace));
  /** The board as the sidebar and the search order it: a task's time is
   *  the last message of its session when the local index knows a later
   *  one. The card's own `updated_at` only moves when the card moves, so
   *  a chat kept alive in a terminal or in Claude Code's app sat under
   *  cards nobody touched for weeks (30/10). */
  const touchedBoard = board.map((task) => {
    const latest = chats
      .filter((c) => c.last_ts && task.session_ids.includes(c.session_id))
      .map((c) => c.last_ts as string)
      .sort()
      .at(-1);
    return latest && latest > task.updated_at ? { ...task, updated_at: latest } : task;
  });

  /** Project a board task lives in (by workspace prefix). */
  /** The project a folder belongs to: itself, or one it sits inside. */
  const projectAt = useCallback(
    (ws?: string | null): Project | undefined =>
      ws ? projects.find((p) => ws === p.path || ws.startsWith(`${p.path}/`)) : undefined,
    [projects],
  );
  const projectOf = useCallback((task?: BoardTask) => projectAt(task?.workspace), [projectAt]);

  /** The folder the chat on screen works in: terminal, files, repository. */
  const focusedFolder = chatFolder(focusedTask, {
    worker: focused ? overview?.workers.find((w) => w.task_id === focused) : undefined,
    board,
    sessions: chats,
  });
  const focusedProject = projectAt(focusedFolder);

  /** Project scoping @mentions / file commands right now. */
  const activeProject = forcedProject ?? draftChat ?? focusedProject;

  /** Where a message lands, as ONE value: the chip on the composer and the
   *  breadcrumb over the chat print it. It is derived from the three
   *  states above for now; it replaces them in the single-window cut. */
  const scope = scopeOf({
    forcedProject,
    draftChat,
    focusedTask,
    taskProject: focusedProject,
  });
  // The session bar is the chat's: a column between the conversation and
  // the chat's panels, never one of them (lib/sessionBar). Where no chat
  // is open it has no place, and where the chat's column runs short it
  // hides by itself; its button then shows it over the page.
  const [chatRoom, setChatRoom] = useState(0);
  const chatRowWatch = useRef<ResizeObserver | null>(null);
  const chatRowRef = useCallback((el: HTMLDivElement | null) => {
    chatRowWatch.current?.disconnect();
    chatRowWatch.current = null;
    if (!el) return;
    setChatRoom(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    chatRowWatch.current = new ResizeObserver(() => setChatRoom(el.clientWidth));
    chatRowWatch.current.observe(el);
  }, []);
  const [bar, setBar] = useState<BarState>(() => ({ pinned: readPinned(), peek: false }));
  const barRoom = scope.kind !== "all" && barFits(chatRoom);
  useEffect(() => setBar((b) => settleBar(b, barRoom)), [barRoom, threadKey]);
  const barShown = view === "chat" && !panelWide ? barMode(bar, barRoom) : "hidden";
  const toggleSessionBar = () =>
    setBar((b) => {
      const next = toggleBar(b, barRoom);
      if (next.pinned !== b.pinned) writePinned(next.pinned);
      return next;
    });
  // Over the page it is a look, not a place: a press anywhere else, or
  // Esc, puts it away. Its own button is left to do its own toggling.
  useEffect(() => {
    if (barShown !== "over") return;
    const away = () => setBar((b) => settleBar(b, false));
    const onPress = (e: MouseEvent) => {
      const at = e.target as Element | null;
      if (!at?.closest?.(".session-bar, [data-session-toggle]")) away();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") away();
    };
    document.addEventListener("mousedown", onPress);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPress);
      document.removeEventListener("keydown", onKey);
    };
  }, [barShown]);

  // The files panel belongs to a chat. Landing where no chat is open, it
  // steps out unless this place has tabs of its own; opened by hand
  // there, it stays, empty.
  const filesHere = threadFiles.length;
  useEffect(() => {
    if (scope.kind === "all" && filesHere === 0) setPanel((p) => closeTab(p, FILES.id));
    // Only on arriving: a panel opened by hand afterwards is left alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadKey, scope.kind]);

  /** Colour by REGISTRY order, not by this window's filtered list, so a
   *  project is the same colour in every window and in the mother. */
  const colourOf = useCallback((path?: string) => projColour(colourIndex(path, allProjects)), [allProjects]);
  const scopeColour = colourOf(scope.kind === "chat" ? scope.project?.path : scope.kind === "project" ? scope.project.path : undefined);

  // Git state for the work on screen: the focused task's repository (its
  // workspace is often a subdirectory — the Rust side resolves the root)
  // plus this window's project as the fallback.
  const focusedWorkspace = focusedFolder || activeProject?.path || "";
  // One repository, one readout. Tasks in a project overwhelmingly share
  // the SAME working tree, so a per-row chip repeated the identical number
  // down the whole sidebar — noise, not news. The ruler says it once.
  const repoStates = useRepoStates(focusedWorkspace ? [focusedWorkspace] : []);
  const focusedRepo = repoStates[focusedWorkspace];

  const directivesFor = useCallback(
    (taskLabel?: string): Directives | undefined =>
      taskLabel
        ? Object.values(workersRef.current).find((w) => w.label === taskLabel)?.directives
        : undefined,
    [],
  );

  async function runAsk(question: string, images: Attachment[], noProject = false) {
    setBusy(t("busy_asking"));
    const thread = currentThread() ?? GENERAL;
    beginTurn();
    try {
      // The focused project scopes the snapshot: clicking a chat or
      // starting one IS the context selection (no manual picker). The
      // general chat of the main window asks with no project at all.
      const reply = await ipc.askText(
        question,
        images.map(toImagePair),
        noProject ? undefined : activeProject,
        // Início's conversation: its own turns are what the answer remembers.
        noProject ? inicioConvRef.current : null,
      );
      push({ who: "hark", ...askReplyMsg(reply) });
      if (reply.cost_usd) addCost("hark (perguntas)", reply.cost_usd);
      say(reply.fala);
    } catch (err) {
      nudgeRef.current(err);
      push({ who: "sys", text: t("sys_error", { e: agentError(err) }) });
    } finally {
      endTurn(thread);
      setBusy(null);
      refresh();
      reloadJournal();
    }
  }

  /** Register a started worker in the UI and focus its thread. */
  function adoptWorker(taskId: string, label: string, directives: Directives, sessionId: string, workspace?: string) {
    // The dispatch's clock was started before this task had a name.
    rekeyTurn(currentThread() ?? GENERAL, label);
    setLiveWorkers((old) => ({ ...old, [taskId]: { label, status: "running", directives } }));
    setFocused(taskId);
    setFocusedTask((old) => (old?.title === label ? old : { title: label, sessionId, workspace }));
    loadedTasks.current.add(label);
    // Nothing is announced here. The focus moving is real, but the
    // composer's placeholder already names the task every message will
    // go to, and it keeps saying so — a one-off line under the message
    // repeated what the input field says permanently.
  }

  /**
   * `alreadyShown` is for the composer: what was typed is sitting right
   * above as the user's own message, and echoing it back as a system line
   * said the same sentence twice. Every other caller (voice, the confirm
   * modal, the candidate picker) dispatches text the thread has NOT shown,
   * and there the echo is the only record of what was sent.
   */
  async function runDispatch(instruction: string, sessionId?: string, alreadyShown = false, label?: string) {
    setBusy(t("busy_dispatching"));
    const from = currentThread() ?? GENERAL;
    if (!alreadyShown) {
      push({ who: "sys", text: t("sys_dispatch", { i: instruction }) });
    }
    // Spawning a worker takes seconds before the first event: the clock
    // starts with the dispatch, not with the agent's first word.
    beginTurn(from);
    // Only a live worker keeps the clock: every other outcome ends here,
    // and a clock nobody stops ticks forever.
    let live = false;
    try {
      const out = await ipc.workerStart(
        instruction,
        sessionId ?? null,
        modeDefault ?? undefined,
        undefined,
        modelDefault || undefined,
        effortDefault || undefined,
      );
      if (out.status === "started") {
        // The caller's title first (a request sent to a chat by title lands
        // before the focus state catches up), then the focused chat's.
        const named =
          label ?? (focusedTask && sessionId === focusedTask.sessionId ? focusedTask.title : instruction.split(/\s+/).slice(0, 5).join(" "));
        adoptWorker(out.task_id, named, out.directives, sessionId ?? "");
        live = true;
      } else if (out.status === "done") {
        push({ who: "hark", text: out.summary, cost: out.cost_usd });
        say(st("sp_task_done"));
      } else if (out.status === "failed") {
        push({ who: "sys", text: t("sys_worker_failed", { e: out.summary }) });
        say(st("sp_task_failed"));
      } else if (out.status === "choice") {
        setPending({ kind: "choice", instruction, candidates: out.candidates });
      } else if (out.status === "busy") {
        push({
          who: "sys",
          text: t("sys_session_held", { s: out.session_id }),
        });
        say(st("sp_target_held"));
      } else {
        push({ who: "sys", text: t("sys_no_session_match") });
        say(st("sp_no_session_for_that"));
      }
    } catch (err) {
      nudgeRef.current(err);
      push({ who: "sys", text: t("sys_error", { e: agentError(err) }) });
    } finally {
      if (!live) endTurn(from);
      setBusy(null);
      refresh();
    }
  }

  /** First message of a "+" draft: opens a brand-new session in the project. */
  async function runNewChat(project: Project, instruction: string, agent?: string) {
    setBusy(t("busy_new_session"));
    const from = draftThread(project.path);
    // On screen at once, in the draft's page: the spawn takes seconds
    // and the message used to appear only after it.
    push({ who: "user", text: instruction, task: from });
    beginTurn(from);
    let live = false;
    try {
      const out = await ipc.chatStart(
        project.path,
        // Commands run on the draft's page ride with the message that
        // opens the chat; its name is still made of the typed words.
        withShell(instruction, from),
        modeDefault ?? undefined,
        modelDefault || undefined,
        effortDefault || undefined,
        agent,
      );
      if (out.status === "started") {
        const label = instruction.split(/\s+/).slice(0, 5).join(" ");
        // The draft's page becomes the chat's: its message goes along,
        // and so does what was open beside it (a recipe's tab).
        setMessages((old) => rekeyMessages(old, from, label));
        setPanelByThread((old) => rekeyRecord(old, from, label));
        setMadeNow((old) => rekeyRecord(old, from, label));
        // The project goes with the chat: its card on the board has a
        // written title by now, and a lookup by this label would miss it.
        adoptWorker(out.task_id, label, out.directives, "", project.path);
        draftChatRef.current = null;
        setDraftChat(null);
        live = true;
      } else {
        push({ who: "sys", text: t("sys_not_opened", { e: JSON.stringify(out) }), task: from });
      }
    } catch (err) {
      nudgeRef.current(err);
      push({ who: "sys", text: t("sys_error", { e: agentError(err) }), task: from });
    } finally {
      // A failed start keeps the draft: the error is on its page, and
      // the next message tries again in the same project.
      if (!live) endTurn(from);
      setBusy(null);
      refresh();
    }
  }

  /**
   * Open a file as an editor tab (max 5). Eviction is LRU by last focus
   * and NEVER touches a tab with unsaved edits.
   */
  function openFile(raw: OpenFile) {
    const file: OpenFile = { ...raw, thread: threadKey };
    ensureRail("arquivos");
    lastFocus.current.set(file.abs, Date.now());
    setOpenFiles((old) => {
      const own = (f: OpenFile) => (f.thread ?? GENERAL) === threadKey;
      const existing = old.findIndex((f) => f.abs === file.abs && own(f));
      if (existing >= 0) {
        setActiveFile(existing);
        // Same file, new line: the tab is reused and jumps.
        return file.line && old[existing].line !== file.line
          ? old.map((f, i) => (i === existing ? { ...f, line: file.line } : f))
          : old;
      }
      if (old.filter(own).length < 5) {
        setActiveFile(old.length);
        return [...old, file];
      }
      const evictable = old
        .map((f, i) => ({ f, i }))
        .filter(({ f }) => own(f) && !dirtyPaths.has(f.abs))
        .sort(
          (a, b) =>
            (lastFocus.current.get(a.f.abs) ?? 0) - (lastFocus.current.get(b.f.abs) ?? 0),
        );
      const victim = evictable[0];
      if (!victim) {
        push({
          who: "sys",
          text: t("sys_tabs_unsaved"),
        });
        return old;
      }
      const next = [...old];
      next[victim.i] = file;
      setActiveFile(victim.i);
      return next;
    });
  }

  function closeFileTab(index: number) {
    setOpenFiles((old) => {
      const closing = old[index];
      if (closing) {
        lastFocus.current.delete(closing.abs);
        setDirtyPaths((d) => {
          const next = new Set(d);
          next.delete(closing.abs);
          return next;
        });
      }
      const next = old.filter((_, i) => i !== index);
      setActiveFile((a) => Math.max(0, a > index ? a - 1 : Math.min(a, next.length - 1)));
      return next;
    });
  }

  const onFileDirty = useCallback((abs: string, isDirty: boolean) => {
    setDirtyPaths((old) => {
      if (old.has(abs) === isDirty) return old;
      const next = new Set(old);
      if (isDirty) next.add(abs);
      else next.delete(abs);
      return next;
    });
  }, []);

  /** Formats the editor can't render — the OS opens these. */
  const OS_ONLY = /\.(html?|pdf|png|jpe?g|gif|svg|webp)$/i;

  /**
   * The single router for every clicked path (markdown links, tool call
   * chips): resolves relative paths against the project, sends browser
   * formats to the OS, everything else to the local editor — including
   * files outside registered projects (e.g. ~/.claude/plans) via a
   * synthetic root, so a proposed plan opens as rendered markdown.
   */
  function openAbsolutePath(raw: string) {
    let path = raw.trim();
    if (/^https?:/i.test(path)) {
      ipc.openExternal(path).catch(() => {});
      return;
    }
    // A `hark://` link in a reply is a page or a chat, never a file: it
    // used to fall through to the file panel as "<project>/<link>".
    const target = harkTarget(path);
    if (target?.kind === "page") {
      openPage(target.space, target.id);
      return;
    }
    if (target?.kind === "chat") {
      setView("chat");
      void recoverSession({ session_id: target.session, title: target.session.slice(0, 8) });
      return;
    }
    // "src/lib.rs:38" is how every tool prints a location: the number
    // travels to the viewer, which scrolls there.
    const at = /:(\d+)(?::\d+)?$/.exec(path);
    const line = at ? Number(at[1]) : undefined;
    if (at) path = path.slice(0, at.index);
    if (!path.startsWith("/") && !path.startsWith("~")) {
      // A relative path is relative to where the AGENT runs, which is the
      // task's workspace — often a repository inside the project, not the
      // project root. The registered project is the fallback.
      const base =
        board.find((t) => t.title === focusedTask?.title)?.workspace || activeProject?.path;
      if (!base) {
        push({ who: "sys", text: `${path}: caminho relativo sem projeto ativo` });
        return;
      }
      path = `${base}/${path.replace(/^\.\//, "")}`;
    }
    // A file where pages live (the project's own docs/hark, or under
    // ~/.hark/artifacts) is a page: it opens in the artifacts
    // view, not in the editor nor in the OS browser (an .html page is
    // still a page). The index is asked for the id, since a page renamed
    // on disk keeps the id it was born with.
    const art = artifactFile(path, pagesHomes);
    if (art) {
      void ipc
        .artifactsTree(art.space)
        .then((tree) => openPage(art.space, pageId(art.file, tree.nodes)))
        .catch(() => openPage(art.space, pageId(art.file, [])));
      return;
    }
    if (OS_ONLY.test(path)) {
      ipc.openExternal(path).catch(() => {});
      return;
    }
    // Compare in ~-form so "~/Projects/x" and "/Users/me/Projects/x" meet.
    const norm = (p: string) => p.replace(/^\/Users\/[^/]+\//, "~/");
    const np = norm(path);
    const project = projects.find(
      (p) => np === norm(p.path) || np.startsWith(`${norm(p.path)}/`),
    );
    if (project) {
      openFile({ abs: path, rel: np.slice(norm(project.path).length + 1), project, line });
      return;
    }
    const parts = path.split("/");
    openFile({
      abs: path,
      rel: parts[parts.length - 1] ?? path,
      project: { name: parts[parts.length - 2] ?? "", path: parts.slice(0, -1).join("/") },
      line,
    });
  }

  /** Resolve a spoken/typed file query to a real file and open the viewer. */
  async function openFileByQuery(query: string, projectName?: string | null) {
    const named = projectName
      ? projects.find((p) => p.name.toLowerCase().includes(projectName.toLowerCase()))
      : undefined;
    const scope = named ? [named] : activeProject ? [activeProject] : projects;
    for (const project of scope) {
      const hits = await ipc.projectFiles(project.path, query, 1).catch(() => []);
      if (hits.length > 0) {
        openFile({ abs: `${project.path}/${hits[0]}`, rel: hits[0], project });
        say(st("sp_opening_file", { f: hits[0].split("/").pop() ?? "" }));
        return;
      }
    }
    push({ who: "sys", text: t("sys_no_file_match", { q: query }) });
    say(st("sp_no_file"));
  }

  /** "hark, quanto gastei hoje?" — a vocative at the front is how you talk
   *  to hark from inside a chat. It takes a comma (or an interjection)
   *  precisely because this project is NAMED hark: "hark precisa de um fix
   *  no composer" is a message about the code, not a summons. "vox" still
   *  answers — the product was renamed, the habit was not. */
  const TO_HARK = /^(?:(?:ei|oi|opa|olha)\s+(?:hark|vox)\b[\s,:.!?]*|(?:hark|vox)\s*[,:]\s*)/i;

  /** "/modo <palavra>" → CLI --permission-mode flag. */
  const MODE_WORDS: Record<string, string> = {
    manual: "manual",
    "edições": "acceptEdits",
    edicoes: "acceptEdits",
    plano: "plan",
    plan: "plan",
    auto: "auto",
    "automático": "auto",
    automatico: "auto",
    ignorar: "bypassPermissions",
    bypass: "bypassPermissions",
  };

  /** Deliver a "/comando" verbatim to the focused chat's session, skipping
   *  the evaluator (typed slash = explicit intent, nothing to gate). */
  async function sendSlash(text: string) {
    // The reply to "/compact" is the summary itself: mark the thread so it
    // arrives folded instead of pasted into the conversation.
    if (/^\/compact\b/.test(text)) {
      const thread = focused ? labelFor(focused) : focusedTask?.title;
      if (thread) compacting.current.add(thread);
    }
    if (focused) {
      push({ who: "user", text, task: labelFor(focused) });
      // "/compact" is a turn like any other: it thinks, it costs, it takes
      // a minute. It showed no clock because this path never started one.
      beginTurn(labelFor(focused));
      await ipc.workerSend(focused, text, []).catch((err) => {
        endTurn(labelFor(focused));
        nudgeRef.current(err);
          push({ who: "sys", text: t("sys_worker_err", { e: agentError(err) }) });
      });
      return;
    }
    if (focusedTask) {
      await sendToFocusedTaskWith(focusedTask.title, focusedTask.sessionId, text);
      return;
    }
    push({ who: "sys", text: t("sys_slash_needs_chat") });
  }

  /**
   * A recipe was called ("/design a tela de faturas"). Hark's part is the
   * part that costs nothing: ask what the recipe leaves open, open the
   * tab the page will land in, and hand the message to the chat as typed.
   * The script is added by the shell, where the message meets the agent
   * (domain::recipes), so the thread and the title keep the typed words.
   */
  async function runRecipe(text: string, recipe: Recipe, request: string, asked = false) {
    if (!focused && !focusedTask && !draftChat) {
      push({ who: "sys", text: t("sys_recipe_needs_chat", { c: recipe.command }) });
      return;
    }
    const open = asked ? [] : unanswered(recipe, request);
    if (open.length > 0) {
      push({ who: "recipe", id: crypto.randomUUID(), command: recipe.command, text, description: recipe.description, questions: open, task: currentThread() ?? undefined });
      return;
    }
    setPanel((p) => openTab(p, makingTab(recipe.command, recipe.kind, request)));
    if (draftChat && !focused && !focusedTask) {
      await runNewChat(draftChat, text, draftAgent.current);
      draftAgent.current = undefined;
      return;
    }
    await sendSlash(text);
  }

  /** The form's "Começar": the answers go under the request, one line
   *  each, and the recipe runs without asking again. */
  function recipeStart(id: string, answers: [string, string][]) {
    const card = messages.find((m) => m.who === "recipe" && m.id === id);
    if (!card || card.who !== "recipe") return;
    setMessages((old) => old.filter((m) => !(m.who === "recipe" && m.id === id)));
    const text = withAnswers(card.text, answers);
    const call = recipeCall(text, recipes);
    if (call) void runRecipe(text, call.recipe, call.request, true);
  }

  /**
   * An option the agent offered, clicked. It goes to the chat that
   * offered it as the person's next message, and only as prose: never
   * through `submit`, whose grammar reads typed text as a command ("/…",
   * "!…"), as the verdict on a pending permission, or as a local command.
   * An agent must not be able to write a button that does any of that
   * (SECURITY.md). The words are checked again here, at the sink.
   */
  async function sendOption(text: string, taskLabel?: string) {
    const words = optionWords(text);
    if (!words || words !== text) return;
    if (busy || pendingPermission?.who === "permission") return;
    if (focused) {
      const label = labelFor(focused);
      if (taskLabel !== label || turns[label]) return;
      const msgId = crypto.randomUUID();
      push({ who: "user", text: words, task: label, msgId });
      beginTurn(label);
      await sendQueued(focused, words, msgId).catch((err) => {
        endTurn(label);
        nudgeRef.current(err);
        push({ who: "sys", text: t("sys_worker_err", { e: agentError(err) }) });
      });
      return;
    }
    if (focusedTask && taskLabel === focusedTask.title && !turns[focusedTask.title]) {
      await sendToFocusedTaskWith(focusedTask.title, focusedTask.sessionId, words);
    }
  }

  /**
   * "!comando": the person's own shell command, run in the chat's folder
   * with the output on the page, as Claude Code does. Hark runs it, not
   * the agent: no turn, no tokens, no permission card. Reached only from
   * `submit`, which only the composer calls with typed text.
   */
  async function runShell(command: string) {
    const id = crypto.randomUUID();
    const cwd = focusedFolder ?? activeProject?.path;
    const settle = (end: Partial<Extract<Msg, { who: "shell" }>>) =>
      setMessages((old) => old.map((m) => (m.who === "shell" && m.id === id ? { ...m, ...end, running: false } : m)));
    push({ who: "shell", id, command, cwd, running: true });
    try {
      const out = await ipc.shellRun(id, command, cwd);
      settle({ output: out.output, omitted: out.omitted, code: out.code, timedOut: out.timed_out, cwd: out.cwd });
    } catch (err) {
      settle({ error: err instanceof Error ? err.message : String(err) });
    }
  }

  function stopShell(id: string) {
    // Marked before the process answers: its end reads as a stop, not
    // as a command that died.
    setMessages((old) => old.map((m) => (m.who === "shell" && m.id === id ? { ...m, stopped: true } : m)));
    ipc.shellStop(id).catch(() => {});
  }

  /** The message with the commands run in this chat since the agent last
   *  heard from it: in a terminal it would have seen them go by. */
  function withShell(text: string, thread?: string): string {
    const runs = untold(messages, thread);
    if (runs.length === 0) return text;
    const ids = runs.map((m) => m.id);
    setMessages((old) => markTold(old, ids));
    return `${text}\n\n${shellBlock(runs)}`;
  }

  async function submit(text: string, images: Attachment[]) {
    if (!text.trim()) return;
    // Before everything: a command is not a message, so it waits for no
    // turn, answers no permission and goes through no router.
    const command = bangCommand(text);
    if (command) {
      void runShell(command);
      return;
    }
    if (busy) return;

    // A permission waiting + a clean typed verdict = the answer. ONE
    // grammar decides (domain::verdict) — "sempre pode" records the
    // standing rule, "assim que der" is NOT a yes.
    if (pendingPermission?.who === "permission") {
      const verdict = await ipc.interpretVerdict(text).catch(() => null);
      if (verdict?.kind === "confirm") {
        push({ who: "user", text, task: pendingPermission.task });
        await answerPermission(pendingPermission.requestId, true, verdict.always);
        say(verdict.always ? st("sp_allowed_always") : st("sp_allowed"));
        return;
      }
      if (verdict?.kind === "deny") {
        push({ who: "user", text, task: pendingPermission.task });
        await answerPermission(pendingPermission.requestId, false);
        say(st("sp_denied"));
        return;
      }
    }

    // The words that move Hark's attention, on Início only: "foca no
    // billing" pins the composer to that chat; "volta" releases it.
    if (isMain && door === "inicio" && !text.startsWith("/")) {
      const att = await ipc.attention(text).catch(() => null);
      if (att?.kind === "leave" && inicioFocus) {
        push({ who: "user", text });
        leaveFocus();
        return;
      }
      if (att?.kind === "focus") {
        push({ who: "user", text });
        const target = resolveFocusTarget(att.target);
        if (target) await enterFocus(target);
        else push({ who: "sys", text: t("sys_focus_not_found") });
        return;
      }
    }

    let fromSlash = false;
    // "/" = explicit command: NEVER the evaluator/gate. Hark-native ones
    // run here; anything else is delivered verbatim to the focused session
    // (the CLI expands its own slash commands — /compact, customs, plugins).
    if (text.startsWith("/")) {
      const [name = "", ...restWords] = text.slice(1).trim().split(/\s+/);
      const args = restWords.join(" ");
      if (name === "modo") {
        const flag = MODE_WORDS[args.toLowerCase()];
        push({ who: "user", text });
        if (flag) selectMode(flag);
        else push({ who: "sys", text: t("sys_modes_list") });
        return;
      }
      if (name === "board") {
        railHas("board") ? removeRail("board") : ensureRail("board");
        return;
      }
      if (name === "usage") {
        // Local /usage: ledger + statusline bridge, zero tokens — the
        // card lands in the focused thread like the CLI draws its own.
        const report = await ipc
          .usageReport(focusedTask?.sessionId ?? undefined)
          .catch(() => null);
        if (report) push({ who: "usage", report, task: focused ? labelFor(focused) : focusedTask?.title });
        else push({ who: "sys", text: t("sys_usage_unavailable") });
        return;
      }
      // A recipe: its questions and its tab are Hark's, its script rides
      // with the message. Never a name Hark or the CLI already answers to.
      const made = recipeCall(text, recipes);
      if (made) {
        await runRecipe(text, made.recipe, made.request);
        return;
      }
      if (name === "rename" && args) {
        // Reuse the spoken path: "renomeia para X" renames the focused chat.
        text = `renomeia para ${args}`;
        fromSlash = true;
      } else {
        await sendSlash(text);
        return;
      }
    }

    // Calling hark by name is the ONE exit from an open chat. Everything
    // else typed into a chat belongs to that chat: you chose the target by
    // opening it. The rule used to be "anything shaped like a question goes
    // to hark", and a real message — "temos muitas coisas para commitar, vc
    // pode verificar e organizar em commits semânticos?" — left the thread
    // because of its final "?": it vanished from the chat on screen and was
    // answered by the global ask, which has no shell and could only offer
    // to dispatch the work back.
    const aside = TO_HARK.exec(text);
    if (aside) text = text.slice(aside[0].length).trim() || text;
    const toHark = !!aside;
    const inChat = !!(focusedTask || draftChat || forkDraft);

    // Local commands ("abre o arquivo X", "vai pra task Y", "novo chat no
    // projeto Z"): zero tokens, resolved on this machine — but only from
    // the general chat, by name, or by a slash. Inside a chat the grammar
    // used to run on every message and "pode renomear para home.md",
    // meant for the agent and its file, renamed the chat instead (30/10).
    const cmd = !inChat || toHark || fromSlash ? await ipc.taskCommand(text, focusedTask?.title).catch(() => null) : null;
    if (cmd) {
      push({ who: "user", text });
      if (cmd.kind === "open" && cmd.session_id) {
        setReading({ sessionId: cmd.session_id, title: cmd.title });
        say(st("sp_opening", { t: cmd.title }));
      } else if (cmd.kind === "switch") {
        let session = cmd.session_id;
        if (!session) {
          const hit = await ipc.findSession(cmd.title).catch(() => null);
          session = hit?.session_id;
        }
        if (!session) {
          push({ who: "sys", text: t("sys_no_session_for", { t: cmd.title }) });
          say(st("sp_no_task_session"));
          return;
        }
        await focusTask(cmd.title, session, cmd.note);
        say(st("sp_on_task", { t: cmd.title }));
        if (cmd.instruction) {
          await sendToFocusedTaskWith(cmd.title, session, cmd.instruction);
        }
      } else if (cmd.kind === "open_file") {
        await openFileByQuery(cmd.query, cmd.project);
      } else if (cmd.kind === "project_added") {
        push({ who: "sys", text: t("sys_project_added", { name: cmd.title, path: cmd.path }) });
        say(st("sp_project_added", { t: cmd.title }));
        refresh();
        // "abre um novo projeto": registering IS half the intent — the
        // window is the other half.
        await ipc.openTask(cmd.title, cmd.path).catch(() => {});
      } else if (cmd.kind === "create_task") {
        await createTaskHere(cmd.title);
      } else if (cmd.kind === "project_error") {
        push({ who: "sys", text: cmd.title });
        say(st("sp_project_add_fail"));
      } else if (cmd.kind === "new_chat") {
        if (cmd.instruction) {
          await runNewChat({ name: cmd.title, path: cmd.path }, cmd.instruction, cmd.agent ?? undefined);
        } else {
          draftAgent.current = cmd.agent ?? undefined;
          startDraftChat({ name: cmd.title, path: cmd.path });
          say(st("sp_new_chat_first", { t: cmd.title }));
        }
      } else if (cmd.kind === "handoff") {
        // The focused LIVE thread moves; nothing else could.
        if (focused && liveWorkers[focused]) {
          push({ who: "sys", text: st("sp_handoff_go", { a: cmd.name }), task: labelFor(focused) });
          await ipc.workerHandoff(focused, cmd.agent).catch((err) => push({ who: "sys", text: t("sys_handoff_err", { e: String(err) }) }));
        } else {
          say(st("sp_handoff_needs_thread"));
        }
      } else if (cmd.kind === "agent_error") {
        push({ who: "sys", text: cmd.title });
        say(cmd.title);
      } else if (cmd.kind === "open_project") {
        await ipc.openTask(cmd.title, cmd.path).catch((err) =>
          push({ who: "sys", text: t("sys_window_err", { e: String(err) }) }),
        );
        if (cmd.instruction) {
          await ipc.chatStart(cmd.path, cmd.instruction).catch((err) =>
            push({ who: "sys", text: t("sys_chat_open_err", { e: String(err) }) }),
          );
          say(st("sp_opening_and_work", { t: cmd.title }));
        } else {
          say(st("sp_opening_project", { t: cmd.title }));
        }
      } else if (cmd.kind === "open_hq") {
        if (cmd.tab === "board") {
          ensureRail("board");
          say(st("sp_board_screen"));
        } else {
          // Costs are a section of the settings, in the main window.
          if (isMain) openSettings("custos");
          else await ipc.focusMain("custos").catch(() => {});
          say(st(isMain ? "sp_costs_screen" : "sp_costs_main"));
        }
      } else if (cmd.kind === "session_candidates") {
        // Recovering a session is a local lookup: the index already knows
        // every session on this machine. No agent, no digging, no tokens.
        if (cmd.candidates.length === 0) {
          push({ who: "sys", text: t("sys_no_session_about", { q: cmd.query }) });
          say(st("sp_no_session_about"));
        } else if (cmd.candidates.length === 1) {
          await recoverSession(cmd.candidates[0]);
        } else {
          setPending({ kind: "pick-session", query: cmd.query, candidates: cmd.candidates });
          say(`Achei ${cmd.candidates.length} sessões. Qual delas?`);
        }
      } else if (cmd.kind === "task_candidates") {
        // Too close to call: options on screen, never a silent guess.
        setPending({ kind: "pick-task", query: cmd.query, candidates: cmd.candidates });
        say(st("sp_found_tasks", { n: cmd.candidates.length }));
      } else if (cmd.kind === "open_settings") {
        // App settings live in the main window.
        if (isMain) openSettings();
        else await ipc.focusMain("settings").catch(() => {});
        say(st(isMain ? "sp_settings_screen" : "sp_settings_main"));
      } else if (cmd.kind === "compact") {
        // Spoken "compacta o contexto": /compact on the focused session.
        await sendSlash("/compact");
        say(st("sp_compacting"));
      } else if (cmd.kind === "set_mode") {
        selectMode(cmd.mode);
        say(st("sp_mode_changed"));
      } else if (cmd.kind === "project_offer") {
        setPending({ kind: "project-offer", query: cmd.query, candidates: cmd.candidates });
        say(st("sp_found_dirs", { n: cmd.candidates.length }));
      } else if (cmd.kind === "done") {
        // Closing the task you are in, from the chat. Before this the
        // words went to the agent as work: "fechamos essa task?" spent
        // real money asking a torn-down cluster whether it was gone.
        push({ who: "sys", text: t("sys_task_done", { t: cmd.title }), task: cmd.title });
        say(st("sp_task_done"));
        refresh();
      } else if (cmd.kind === "rename") {
        // The chat's name (05/11): into the session's own history, so the
        // CLI's resume list and every window read the same one.
        let session = cmd.query ? null : focusedTask?.sessionId || null;
        if (cmd.query) {
          const hit = await ipc.findSession(cmd.query).catch(() => null);
          session = hit?.session_id ?? null;
        }
        if (!session) {
          push({ who: "sys", text: cmd.query ? t("sys_nothing_matches", { q: cmd.query }) : t("sys_rename_no_chat") });
          say(st("sp_not_on_board"));
          return;
        }
        await renameChat(session, cmd.title);
      } else if (cmd.kind === "not_found") {
        push({ who: "sys", text: t("sys_nothing_matches", { q: cmd.query }) });
        say(st("sp_not_on_board"));
      } else {
        push({ who: "sys", text: `${cmd.kind}: ${cmd.title}` });
        refresh();
      }
      return;
    }

    // A fork draft armed by the held banner: this message starts a NEW
    // session seeded with the held one's history and works there.
    if (forkDraft && !toHark) {
      const draft = forkDraft;
      setForkDraft(null);
      push({ who: "user", text, task: draft.title });
      beginTurn(`${draft.title} (fork)`);
      const out = await ipc
        .workerStart(
          text,
          draft.sessionId,
          modeDefault ?? undefined,
          true,
          modelDefault || undefined,
          effortDefault || undefined,
        )
        .catch((err) => {
          nudgeRef.current(err);
          push({ who: "sys", text: t("sys_fork_err", { e: agentError(err) }) });
          return null;
        });
      if (out?.status === "started") {
        adoptWorker(out.task_id, `${draft.title} (fork)`, out.directives, "");
      } else {
        endTurn(`${draft.title} (fork)`);
        if (out) push({ who: "sys", text: t("sys_fork_not_opened", { e: JSON.stringify(out) }) });
      }
      return;
    }

    // A pending "+" draft: this message opens the new session.
    if (draftChat && !toHark) {
      await runNewChat(draftChat, text, draftAgent.current);
      draftAgent.current = undefined;
      return;
    }

    if (focused && !toHark) {
      const msgId = crypto.randomUUID();
      push({
        who: "user",
        text,
        images: images.map((i) => i.dataUrl),
        task: focused && labelFor(focused),
        msgId,
      });
      beginTurn();
      text = await withCrossref(text, labelFor(focused));
      await sendQueued(focused, text, msgId, images.map(toImagePair)).catch((err) => {
        endTurn(labelFor(focused));
        nudgeRef.current(err);
        push({ who: "sys", text: t("sys_worker_err", { e: agentError(err) }) });
      });
      return;
    }
    if (focusedTask && !toHark) {
      // Echo FIRST. Everything below can take a round trip, and a chat
      // that swallows what you typed until the backend answers reads as
      // broken — you cannot even tell whether Enter registered.
      const typedId = crypto.randomUUID();
      push({
        who: "user",
        text,
        images: images.map((i) => i.dataUrl),
        task: focusedTask.title,
        msgId: typedId,
      });
      // NO evaluator here any more. Its job is catching a dispatch that
      // landed in the wrong session — which only exists when the target
      // was INFERRED. Typing into a chat you opened is not a guess: you
      // picked it. Running it here cost real money per message (one turn
      // billed $0.14), delayed every send behind "avaliando…", and read
      // a pasted ArgoCD error as a "meta-complaint about the rename MCP",
      // hijacking the message into the global ask.
      //
      // Worse, its mismatch rule fired on a legitimate, PERMANENT state:
      // a board card the user renamed never matches the session's own
      // auto-generated title, so it would have nagged — and charged —
      // on every message forever.
      //
      // The local prechecks stay: their numbers come from this machine,
      // they cannot hallucinate, and they cost nothing.
      // A genuinely heavy session is worth stopping for — compacting
      // before an expensive turn is the cheap version of what happens
      // anyway. What was NOT worth stopping for was the old shape: the
      // message reprinted in a textarea under "Despachar tarefa?", asking
      // someone to confirm words they had just typed. `typed` drops the
      // textarea and leaves the only open question, which is the
      // warning's: compact first, or send as is.
      const warnings = await ipc.dispatchPrechecks(focusedTask.sessionId).catch(() => []);
      if (warnings.length > 0) {
        setPending({
          kind: "confirm-dispatch",
          instruction: text,
          sessionId: focusedTask.sessionId,
          warnings,
          typed: true,
        });
        return;
      }
      await sendToFocusedTaskWith(
        focusedTask.title,
        focusedTask.sessionId,
        text,
        images,
        false,
        typedId,
      );
      return;
    }
    if (isMain) {
      await submitGeneral(text, images);
      return;
    }
    const route = await ipc.routeText(text);
    if (route === "dispatch") {
      push({ who: "user", text });
      setPending({ kind: "confirm-dispatch", instruction: text });
      return;
    }
    push({ who: "user", text, images: images.map((i) => i.dataUrl) });
    runAsk(text, images);
  }

  /**
   * The general chat of the main window, scope "all projects". Order:
   * the pending butler offer; action verbs are PLANNED against every
   * project (board, index) and confirmed, never guessed; work with no
   * target goes to the persistent chat (full settings + MCP); a sentence
   * the grammar cannot place is placed by the light classifier before
   * the cheap bare ask answers the wrong thing.
   */
  async function submitGeneral(text: string, images: Attachment[]) {
    const offer = followUpRef.current;
    if (offer) {
      followUpRef.current = null;
      const fu = await ipc.interpretFollowup(text, offer.label).catch(() => null);
      if (fu?.kind === "go") {
        push({ who: "user", text });
        say(st("sp_fu_going", { t: offer.label }));
        openTaskByTitle(offer.label, offer.sessionId);
        return;
      }
      if (fu?.kind === "do" && fu.instruction) {
        push({ who: "user", text });
        await ipc
          .voiceExecute({ instruction: fu.instruction, session_id: offer.sessionId, new_task: false })
          .catch((err) => push({ who: "sys", text: t("sys_dispatch_err", { e: String(err) }) }));
        say(st("sp_fu_doing", { t: offer.label }));
        return;
      }
      if (fu?.kind === "stay") {
        push({ who: "user", text });
        say(st("sp_fu_stay"));
        return;
      }
    }
    // "Me lembra de…": a request, kept locally, never a model call.
    const request = await ipc.requestAdd(text, "text").catch(() => null);
    if (request) {
      push({ who: "user", text });
      const when = request.due ? t("sys_request_when", { when: new Date(request.due).toLocaleString(lang() === "pt" ? "pt-BR" : "en-US", { weekday: "short", hour: "2-digit", minute: "2-digit" }) }) : "";
      push({ who: "sys", text: t("sys_request_noted", { text: request.text, when }) });
      return;
    }
    const route = await ipc.routeText(text).catch(() => "ask");
    const msgId = crypto.randomUUID();
    push({ who: "user", text, images: images.map((i) => i.dataUrl), msgId });
    if (route === "dispatch") {
      const plan = await ipc.planUtterance(text).catch(() => null);
      if (plan?.kind === "work") {
        // Same modal as a typed dispatch in a project window; the session
        // the funnel found rides along so the worker resumes it.
        setPending({ kind: "confirm-dispatch", instruction: plan.instruction ?? text, sessionId: plan.session_id ?? undefined, typed: true });
        return;
      }
      if (plan?.kind === "candidates") {
        setPending({
          kind: "pick-session",
          query: text,
          candidates: plan.options.map((o) => ({ session_id: o.session_id ?? "", title: o.title, cwd: o.workspace })),
        });
        say(st("sp_found_dests", { n: plan.options.length }));
        return;
      }
      if (await tryIntent(text)) return;
      push({ who: "sys", text: t("no_target_hint") });
      say(st("sp_no_target"));
      return;
    }
    // Início is Hark itself, not a CLI session (decision 1, 04/11): work
    // without a target is placed against the catalog by the light model;
    // what is not work is answered from the local index, the light model
    // or the full ask — never by a long-lived worker of its own.
    if (await tryIntent(text)) return;
    runAsk(text, images, true);
  }

  /**
   * The light model PLACES a sentence against the real catalog of
   * projects and sessions, then the window acts. Returns true when it did.
   */
  async function tryIntent(text: string): Promise<boolean> {
    // The exchange the router reads is the one on screen: this
    // conversation's, or the day's own thread.
    const here = inicioConvRef.current ? inicioThread(inicioConvRef.current) : null;
    const recent = messages
      .filter((m) => (("task" in m && m.task) || null) === here)
      .slice(-6)
      .map((m) => `${m.who}: ${("text" in m ? m.text : "").slice(0, 200)}`);
    const intent = await ipc.classifyUtterance(text, recent).catch(() => null);
    if (!intent || intent.kind === "question") return false;
    if (intent.kind === "clarify" && intent.options.length > 0) {
      setPending({
        kind: "pick-session",
        query: text,
        candidates: intent.options.map((o) => ({ session_id: o.session_id, title: o.title, cwd: o.project ?? undefined })),
      });
      const question = intent.question ?? st("sp_found_dests", { n: intent.options.length });
      push({ who: "hark", text: question, cost: intent.cost_usd ?? undefined, model: intent.model ?? undefined });
      say(question);
      return true;
    }
    if (intent.kind === "status") {
      const workers = overview?.workers ?? [];
      const running = workers.filter((w) => w.status === "running");
      const line = (() => {
        if (intent.session_id) {
          const w = workers.find((x) => x.session_id === intent.session_id);
          return w
            ? st("sp_status_one", { t: w.summary, s: w.status === "running" ? st("sp_status_running") : st("sp_status_done") })
            : st("sp_status_none");
        }
        if (running.length === 0) return st("sp_status_none");
        if (running.length === 1) return st("sp_status_one", { t: running[0].summary, s: st("sp_status_running") });
        return st("sp_status_many", { n: running.length, list: running.map((w) => w.summary).slice(0, 3).join("; ") });
      })();
      push({ who: "hark", text: line, cost: intent.cost_usd ?? undefined, model: intent.model ?? undefined });
      say(line);
      return true;
    }
    if (intent.kind === "open_project" && intent.project) {
      const project = allProjects.find((p) => p.name.toLowerCase() === intent.project!.toLowerCase());
      if (!project) return false;
      if (intent.instruction) {
        try {
          await ipc.chatStart(project.path, intent.instruction);
          say(st("sp_opening_and_work", { t: project.name }));
        } catch (err) {
          push({ who: "sys", text: t("sys_chat_open_err", { e: String(err) }) });
        }
      } else {
        startDraftChat(project);
        say(st("sp_opening_project", { t: project.name }));
      }
      return true;
    }
    if (intent.kind === "open_session" && intent.session_id) {
      await recoverSession({ session_id: intent.session_id, title: intent.session_title ?? text });
      if (intent.instruction) {
        await ipc
          .voiceExecute({ instruction: intent.instruction, session_id: intent.session_id, new_task: false })
          .catch((err) => push({ who: "sys", text: t("sys_dispatch_err", { e: String(err) }) }));
      }
      return true;
    }
    if (intent.kind === "dispatch" && intent.instruction && intent.session_id) {
      await ipc
        .voiceExecute({ instruction: intent.instruction, session_id: intent.session_id, new_task: false })
        .catch((err) => push({ who: "sys", text: t("sys_dispatch_err", { e: String(err) }) }));
      say(st("sp_confirm_to", { target: intent.session_title ?? st("sp_focused_session") }));
      return true;
    }
    return false;
  }

  /** Model the pill answers for: the focused task's directive, else the
   *  window default. What it SHOWS prefers the last turn's real model. */
  const currentModel =
    (focused ? liveWorkers[focused]?.directives.model : undefined) ?? modelDefault;
  const liveModel = focused ? liveWorkers[focused]?.model : undefined;

  // THE authoritative context reading: the CLI's own, teed by the
  // statusLine bridge. Everything below it is inference from billing
  // tokens, which was wrong in five different ways before this was
  // noticed — it read 232% for a session the CLI itself called 10%,
  // because the window it divides by is only ever a guess. The bridge is
  // opt-in, so the inference stays as the fallback, but it is no longer
  // the plan.
  const [truth, setTruth] = useState<import("./types").StatusLine | null>(null);
  useEffect(() => {
    const read = () => {
      ipc
        .subscriptionLimits()
        .then((v) => setTruth(keepIfSame(v)))
        .catch(() => {});
    };
    read();
    const id = window.setInterval(read, 15_000);
    return () => window.clearInterval(id);
  }, []);

  // The ring used to appear only once a live worker had finished a turn
  // in THIS window. Reopening a heavy chat, it was simply absent — and
  // then a warning quoted a context percentage the user had no way of
  // seeing anywhere. The ledger knows it: read the focused session's last
  // turn and show that until a live turn overwrites it.
  const [ledgerCtx, setLedgerCtx] = useState<
    { pct: number; window?: number | null; tokens: number } | null
  >(null);
  useEffect(() => {
    const session = focusedTask?.sessionId;
    if (!session) {
      setLedgerCtx(null);
      return;
    }
    ipc
      .sessionContextWeight(session)
      .then((w) => {
        const window = w.context_window ?? 0;
        setLedgerCtx(
          window > 0 && w.last_total_tokens > 0
            ? { pct: w.last_total_tokens / window, window, tokens: w.last_total_tokens }
            : null,
        );
      })
      .catch(() => setLedgerCtx(null));
  }, [focusedTask?.sessionId, liveWorkers[focused ?? ""]?.context_pct]);

  /** What the ring shows, best source first: the CLI's own reading for
   *  THIS session, then the live turn, then the ledger. */
  const shownContext =
    (truth?.context_used != null &&
    truth.session_id &&
    focusedTask?.sessionId === truth.session_id
      ? {
          pct: truth.context_used,
          window: truth.context_window,
          tokens: truth.context_tokens ?? 0,
        }
      : null) ??
    (focused && liveWorkers[focused]?.context_pct != null
      ? {
          pct: liveWorkers[focused]!.context_pct!,
          window: liveWorkers[focused]!.context_window,
          // The prompt behind the ratio, so the ring can fall back to a
          // fact when the ratio itself cannot be trusted.
          tokens: Math.round(
            liveWorkers[focused]!.context_pct! * (liveWorkers[focused]!.context_window ?? 0),
          ),
        }
      : null) ?? ledgerCtx;


  /** The task the composer's controls act on: the focused worker, or
   *  Hark's own chat in Início when it runs (12/11: "Opus" picked in Hoje
   *  only changed the window default, silently). */
  const controlTarget = () => focused ?? (!focusedTask && liveWorkers[HARK_CHAT] ? HARK_CHAT : null);

  function selectModel(model: string) {
    const taskId = controlTarget();
    if (taskId && liveWorkers[taskId]) {
      ipc
        .workerSetModel(taskId, model)
        .then((out) => {
          setLiveWorkers((old) =>
            old[taskId] ? { ...old, [taskId]: { ...old[taskId], directives: out.directives } } : old,
          );
        })
        .catch((err) => push({ who: "sys", text: t("sys_model_err", { e: String(err) }), task: labelFor(taskId) }));
      return;
    }
    defaults.setModelDefault(model);
  }

  /** Effort the pill shows: the focused live task's, else this window's. */
  const currentEffort =
    (focused ? liveWorkers[focused]?.directives.effort : undefined) ?? effortDefault;

  /** Same contract as the model pill: a live task reopens on the same
   *  session, nothing focused sets the window default. "" clears the
   *  directive instead of picking a level. */
  function selectEffort(effort: string) {
    const taskId = controlTarget();
    if (taskId && liveWorkers[taskId]) {
      ipc
        .workerSetEffort(taskId, effort)
        .then((out) => {
          setLiveWorkers((old) =>
            old[taskId] ? { ...old, [taskId]: { ...old[taskId], directives: out.directives } } : old,
          );
        })
        .catch((err) => push({ who: "sys", text: t("sys_effort_err", { e: String(err) }), task: labelFor(taskId) }));
      return;
    }
    defaults.setEffortDefault(effort);
  }

  /** Mode the pill shows: the focused live task's own (manual when it was
   *  started without one), else the window/config default. */
  const currentMode = chatMode(focused ? liveWorkers[focused]?.directives : undefined, defaults.modeInForce);

  /** Modes that mean "stop asking me": relaxing one mid-turn is answered
   *  by the window itself, since the process keeps its flags until it
   *  reopens. Restrictive modes only ever wait for the reopen. */
  const RELAXED = new Set(["auto", "bypassPermissions"]);

  /**
   * Selector change: a focused live worker switches mode (process restart
   * on the same session — flags are per-process, no text is sent). Either
   * way the pick becomes the default for the chats opened next.
   *
   * A turn in flight is never interrupted for it. Switching to "auto"
   * mid-turn used to shut the process down under a running tool call and
   * take the whole turn — seven tool calls — with it.
   */
  function selectMode(flag: string) {
    const taskId = controlTarget();
    if (taskId && liveWorkers[taskId]) {
      const label = labelFor(taskId);
      // The pick is also what the next chats are born with: a mode chosen
      // in a chat and forgotten by the next one read as the pill lying.
      defaults.setModeDefault(flag);
      ipc
        .workerSetMode(taskId, flag)
        .then((out) => {
          setLiveWorkers((old) =>
            old[taskId] ? { ...old, [taskId]: { ...old[taskId], directives: out.directives } } : old,
          );
          if (out.restarted) {
            allowAlways.current.get(label)?.delete(ANY_TOOL);
            return;
          }
          // The turn keeps running with the old flags, and it stays that
          // way: forcing a restart when the turn lands would re-cache the
          // whole context for nothing. The window answering in the CLI's
          // place is free, and identical from where the user sits.
          const rules = allowAlways.current.get(label) ?? new Set<string>();
          if (RELAXED.has(flag)) rules.add(ANY_TOOL);
          else rules.delete(ANY_TOOL);
          allowAlways.current.set(label, rules);
          if (RELAXED.has(flag)) {
            const answered = approveOpenAsks(label);
            push({
              who: "sys",
              text:
                `modo ${flag}: as permissões desta task passam sem perguntar` +
                (answered ? ` (${answered} liberada${answered > 1 ? "s" : ""})` : "") +
                " — produção continua pedindo confirmação",
              task: label,
            });
          } else {
            push({
              who: "sys",
              text: t("sys_mode_next_open", { m: flag }),
              task: label,
            });
          }
        })
        .catch((err) => push({ who: "sys", text: t("sys_mode_err", { e: String(err) }) }));
      return;
    }
    defaults.setModeDefault(flag);
    push({ who: "sys", text: t("sys_mode_default", { m: flag }) });
  }

  /** Answer every permission still open in a thread. Returns how many. */
  function approveOpenAsks(label: string): number {
    const open = messages.filter(
      (m) => m.who === "permission" && !m.decision && m.task === label && !m.prodRisk,
    );
    for (const ask of open) {
      if (ask.who === "permission") void answerPermission(ask.requestId, true);
    }
    return open.length;
  }

  const tabOf = (id: Exclude<RailItem, "artefatos" | "terminal">): PanelTab => (id === "arquivos" ? FILES : id === "browser" ? BROWSER : BOARD);
  const railHas = (id: RailItem) =>
    id === "artefatos" ? artLinksOn : id === "terminal" ? panel.tabs.some((x) => x.kind === "terminal") : panel.tabs.some((x) => x.id === tabOf(id).id);

  // The task's share popover: link, resume command, transcript, brief as
  // a page. Every row is local; the footer says so.
  const [shareOpen, setShareOpen] = useState(false);
  const shareRows: ShareRow[] = (() => {
    if (!focusedTask?.sessionId) return [];
    const session = focusedTask.sessionId;
    const title = focusedTask.title;
    const rows: ShareRow[] = [
      {
        icon: <Copy size={13} />,
        label: t("share_copy_link"),
        hint: `hark://chat/${session.slice(0, 8)}…`,
        run: () => navigator.clipboard.writeText(`hark://chat/${encodeURIComponent(session)}`).then(() => t("share_link_copied")),
      },
    ];
    if (!terminalResumeFor(catalog, focusedAgent)) {
      rows.push({
        icon: <SquareTerminal size={13} />,
        label: t("share_copy_resume"),
        hint: `claude --resume ${session.slice(0, 8)}…`,
        run: () => navigator.clipboard.writeText(`claude --resume ${session}`).then(() => t("share_copied")),
      });
    }
    rows.push({
      icon: <Download size={13} />,
      label: t("share_export_transcript"),
      hint: t("share_export_transcript_hint"),
      run: async () => {
        const out = await ipc.readTranscript(session, 5000);
        const abs = await ipc.exportFile(`${title}.md`, transcriptMarkdown(out.session_title ?? title, out.entries));
        await ipc.revealPath(abs).catch(() => {});
        return t("share_exported");
      },
    });
    const space = scope.kind === "chat" && scope.project ? scope.project.name : "pessoal";
    rows.push({
      icon: <FileText size={13} />,
      label: t("share_save_brief"),
      hint: t("share_save_brief_hint", { space }),
      run: async () => {
        const node = await ipc.artifactFromBrief(session, title, space, title);
        setArtTick((n) => n + 1);
        push({ who: "sys", text: t("share_brief_saved", { t: node.title, space }), task: title });
        return t("share_brief_saved_short");
      },
    });
    return rows;
  })();

  /** The permission each task is waiting on right now: the board's cards
   *  answer it in place. One per task — the newest open one. */
  const askingByTask: Record<string, CardAsk> = {};
  for (const m of messages) {
    if (m.who === "permission" && !m.decision && !m.expired && m.task) {
      askingByTask[m.task] = { requestId: m.requestId, tool: m.tool, prodRisk: m.prodRisk };
    }
  }
  const liveTitles = Object.values(liveWorkers).map((w) => w.label);
  /** The project the scope points at, for the board's filter. */
  const scopeProject = scope.kind === "chat" ? scope.project ?? null : scope.kind === "project" ? scope.project : null;

  /** Open a tab of the side panel, or go to it when it is there. */
  const ensureRailRef = useRef((_id: RailItem) => {});
  function ensureRail(id: RailItem) {
    if (id === "artefatos") {
      setArtLinksOn(true);
      return;
    }
    // The terminal opens on a REAL shell: the one this chat already has,
    // or a new one.
    if (id === "terminal") {
      if (threadShells.length === 0) addShell();
      else setTermTab(termTab);
      return;
    }
    setPanel((p) => openTab(p, tabOf(id)));
  }

  ensureRailRef.current = ensureRail;

  /** A page, clicked from a chat, opens beside it; from anywhere else, in
   *  the full view. The chat is never left for a page (fase 14.4). */
  function openPage(space: string, id: string) {
    if (view === "chat") {
      // Its own tab: a second page no longer takes the place of the first.
      setPanel((p) => openTab(p, pageTab(space, id)));
      return;
    }
    setView("artefatos");
    setArtSel({ space, id });
  }
  /** The pane's expand: the full view, with "voltar ao chat". */
  function expandPage(sel: { space: string; id: string }) {
    setArtSel(sel);
    setArtReturn(true);
    setView("artefatos");
  }
  useEffect(() => {
    if (view !== "artefatos") setArtReturn(false);
  }, [view]);

  function removeRail(id: RailItem) {
    if (id === "artefatos") setArtLinksOn(false);
    else if (id === "terminal") threadShells.forEach(closeShellTab);
    else setPanel((p) => closeTab(p, tabOf(id).id));
  }

  /** Close a tab of the side panel, and what lives under it: a shell's
   *  process, this chat's open files. */
  function closePanelTab(id: string) {
    const tab = panel.tabs.find((x) => x.id === id);
    if (!tab) return;
    if (tab.kind === "terminal") {
      closeShellTab(tab.shell);
      return;
    }
    if (tab.kind === "files") {
      // Closing the files closes THIS chat's files; the others keep theirs.
      setOpenFiles((old) => old.filter((f) => (f.thread ?? GENERAL) !== threadKey));
      setDirtyPaths((d) => new Set([...d].filter((abs) => !threadFiles.some((x) => x.f.abs === abs))));
    }
    setPanel((p) => closeTab(p, id));
  }
  function closeShellTab(shell: string) {
    disposeShell(shell);
    closeShell(shell);
  }

  /** What the launcher and the "+" open. A shell is always a new one;
   *  the files, the browser and the board are one each. */
  function launch(id: string) {
    if (id === "terminal") addShell();
    else if (id === "files") {
      filesTree.set(true);
      ensureRail("arquivos");
    } else if (id === "browser") ensureRail("browser");
    else if (id === "board") ensureRail("board");
  }
  /** The panel's keys: a shell (the one there, or a new one), the files
   *  with the filter ready, the browser, and the panel itself. */
  const panelKeyRef = useRef((_which: "terminal" | "files" | "browser" | "toggle") => {});
  panelKeyRef.current = (which) => {
    if (view !== "chat") return;
    if (which === "toggle") setPanel(togglePanel);
    else if (which === "terminal") ensureRail("terminal");
    else if (which === "browser") ensureRail("browser");
    else {
      filesTree.set(true);
      ensureRail("arquivos");
      setFilesFocusKey((n) => n + 1);
    }
  };

  function addShell(): string {
    const id = `sh-${shellSeq.current++}-${Date.now() % 1e6}`;
    setShells((old) => [...old, id]);
    setShellThread((m) => ({ ...m, [id]: threadKey }));
    setPanel((p) => openTab(p, shellTab(id)));
    return id;
  }

  function closeShell(id: string) {
    setShells((old) => old.filter((s) => s !== id));
    // Its tab goes with it, in the chat that opened it: a shell can end
    // by itself (exit) while another chat is on screen.
    const owner = shellThread[id] ?? threadKey;
    setPanelByThread((m) => (m[owner] ? { ...m, [owner]: closeTab(m[owner], shellTab(id).id) } : m));
  }

  /**
   * The ▶ / >_ buttons on command blocks in the chat: open the Terminal
   * window and drop the command into a real shell — running it (execute)
   * or just leaving it typed for the user to review and hit Enter.
   */
  /** A turn starts: its clock and phase start with it. Defaults to the
   *  thread on screen; voice and follow-ups name another one. */
  function beginTurn(thread: string | null = currentThread()) {
    const key = thread ?? GENERAL;
    setTurns((old) => ({
      ...old,
      [key]: { startedAt: Date.now(), phase: { kind: "thinking" }, chars: 0 },
    }));
  }

  /** Same turn, new thread: a dispatch from the general chat creates the
   *  task it runs in, so the clock moves over keeping its start time. */
  /**
   * One key per chat. A chat's label changes under it: the light model
   * names it after the first reply, the index shows that name, and the
   * person reopens it by it, while the worker's events still carry the
   * label it was spawned with. Everything keyed by the old label moves to
   * the new one, so what was typed and what the agent answers meet on
   * the same screen (12/11: the second message "vanished").
   */
  function rekeyThread(from: string, to: string) {
    if (!from || from === to) return;
    setMessages((old) => rekeyMessages(old, from, to));
    rekeyTurn(from, to);
    setLiveWorkers((old) => {
      const hit = Object.entries(old).find(([, w]) => w.label === from);
      return hit ? { ...old, [hit[0]]: { ...hit[1], label: to } } : old;
    });
    if (loadedTasks.current.has(from)) {
      loadedTasks.current.delete(from);
      loadedTasks.current.add(to);
    }
    const at = mirror.current.get(from);
    if (at != null && !mirror.current.has(to)) mirror.current.set(to, at);
    mirror.current.delete(from);
    const h = history.current.get(from);
    if (h && !history.current.has(to)) history.current.set(to, h);
    history.current.delete(from);
    if (compacting.current.has(from)) {
      compacting.current.delete(from);
      compacting.current.add(to);
    }
    // "Always allow" was said to the chat, not to the name it had then.
    const rules = allowAlways.current.get(from);
    if (rules) {
      allowAlways.current.set(to, new Set([...(allowAlways.current.get(to) ?? []), ...rules]));
      allowAlways.current.delete(from);
    }
    setHistoryDone((old) => rekeyRecord(old, from, to));
    setPanelByThread((old) => rekeyRecord(old, from, to));
    setMadeNow((old) => rekeyRecord(old, from, to));
    setFocusedTask((old) => (old && old.title === from ? { ...old, title: to } : old));
  }
  const rekeyThreadRef = useRef(rekeyThread);
  rekeyThreadRef.current = rekeyThread;

  function rekeyTurn(from: string, to: string) {
    if (from === to) return;
    setTurns((old) => {
      const running = old[from];
      if (!running || old[to]) return old;
      const next = { ...old };
      delete next[from];
      next[to] = running;
      return next;
    });
  }

  /** A turn ended: drop its clock. Called with whatever names it — the
   *  event's label, the worker's registered label, or both. */
  function endTurn(label: string | null, taskId?: string) {
    const keys = [label, taskId ? labelFor(taskId) : null].filter(
      (k): k is string => k != null,
    );
    if (keys.length === 0) return;
    // What it wrote is no longer being written.
    setMadeNow((old) => (keys.some((k) => k in old) ? Object.fromEntries(Object.entries(old).filter(([k]) => !keys.includes(k))) : old));
    // And what it was still writing never became a page: the preview goes.
    setDraftsByThread((old) => (keys.some((k) => k in old) ? Object.fromEntries(Object.entries(old).filter(([k]) => !keys.includes(k))) : old));
    setTurns((old) => {
      const next = { ...old };
      let hit = false;
      for (const k of keys) {
        if (k in next) {
          delete next[k];
          hit = true;
        }
      }
      return hit ? next : old;
    });
  }

  /**
   * Put the focused chat's resume command on a shell prompt — and stop
   * there. No Enter: the line is editable, and until it runs nothing is
   * held, so there is no state to unwind if you change your mind. What
   * locks the chat is the session EXISTING, which Hark detects; this
   * button is convenience, never the source of truth.
   */
  function pasteResume() {
    const session = focusedTask?.sessionId;
    if (!session) return;
    runInTerminal(`claude --resume ${session}`, false);
  }

  runInTerminalRef.current = runInTerminal;
  function runInTerminal(cmd: string, execute: boolean) {
    const existing = threadShells.includes(termTab) ? termTab : threadShells[0];
    const target = existing ?? addShell();
    if (existing) setTermTab(existing);
    const payload = terminalPayload(cmd, execute);
    // A fresh shell needs a beat to spawn and print its prompt — and a
    // swallowed write is a phantom click, so failure retries once and
    // then says so instead of pretending.
    const write = (attempt: number) => {
      ipc.termWrite(target, payload).catch((err) => {
        if (attempt === 0) setTimeout(() => write(1), 600);
        else push({ who: "sys", text: t("sys_terminal_err", { e: String(err) }) });
      });
    };
    setTimeout(() => write(0), existing ? 120 : 700);
  }

  /** Cut the turn in flight; the conversation stays open. */
  function interruptWorker(taskId: string) {
    // The clock stops the moment stop is pressed: if a turn really runs,
    // its (stopped) result lands anyway; if none does, nothing else would
    // ever stop the clock.
    endTurn(currentThread(), taskId);
    if (!liveWorkers[taskId]) return;
    ipc
      .workerInterrupt(taskId)
      .catch((err) => push({ who: "sys", text: t("sys_stop_err", { e: String(err) }), task: labelFor(taskId) }));
  }

  async function stopWorker(taskId: string) {
    await ipc.workerStop(taskId).catch(() => {});
    setLiveWorkers((old) => {
      const next = { ...old };
      delete next[taskId];
      return next;
    });
    if (focused === taskId) setFocused(null);
    refresh();
  }

  /** ONE voice surface: every mic button opens the global HUD. It knows
   *  this window is focused (the ledger) — speech lands here anyway, and
   *  the confirm chip + candidates come along for free. */
  // The voice round in the composer (phase 10.6): the same ear the HUD
  // has, drawn over the text while the main window is in front. A
  // detached project window still floats the HUD — it has no general
  // chat to narrate into.
  // Conversation mode (23/11): once Hark has answered, the microphone
  // opens again by itself. The switch is on the voice strip.
  const [voiceLoop, setVoiceLoop] = useState(() => {
    try {
      return localStorage.getItem("hark.voice.loop") !== "0";
    } catch {
      return true;
    }
  });
  const toggleVoiceLoop = () =>
    setVoiceLoop((on) => {
      try {
        localStorage.setItem("hark.voice.loop", on ? "0" : "1");
      } catch {
        /* private window: not remembered */
      }
      return !on;
    });
  const voice = useVoiceRound({
    owner: "main",
    onHide: () => {},
    keys: true,
    loop: voiceLoop,
    conversation: () => inicioConvRef.current,
  });
  const voiceStartRef = useRef(voice.start);
  voiceStartRef.current = voice.start;

  async function onMic() {
    if (heldBy) {
      push({
        who: "sys",
        text: t("sys_voice_held", { name: heldBy.name }),
        task: focusedTask?.title,
      });
      say(st("sp_held_fork"));
      return;
    }
    if (isMain) {
      voice.start();
      return;
    }
    await ipc.hudShow().catch((err) => push({ who: "sys", text: t("sys_voice_err", { e: String(err) }) }));
  }

  /**
   * Answer an inline permission card and mark it decided in place.
   * `always` records a standing rule: this tool, this task, no more asks
   * (window-scoped — it dies with the window, never touches settings).
   */
  async function answerPermission(requestId: string, allow: boolean, always = false) {
    const card = messages.find((m) => m.who === "permission" && m.requestId === requestId);
    if (always && allow && card?.who === "permission") {
      const key = card.task ?? "";
      const set = allowAlways.current.get(key) ?? new Set<string>();
      set.add(card.tool);
      allowAlways.current.set(key, set);
      push({
        who: "sys",
        text: t("sys_allow_always", { tool: card.tool }),
        task: card.task,
      });
    }
    setMessages((old) =>
      old.map((m) =>
        m.who === "permission" && m.requestId === requestId
          ? { ...m, decision: allow ? "allow" : "deny" }
          : m,
      ),
    );
    setLiveWorkers((old) => {
      const entry = Object.entries(old).find(([, w]) => w.status === "awaiting");
      return entry ? { ...old, [entry[0]]: { ...entry[1], status: "running" } } : old;
    });
    await ipc.approve(requestId, allow).catch(() => {});
  }

  /** Newest permission still waiting for a decision. */
  const pendingPermission = [...messages]
    .reverse()
    .find((m) => m.who === "permission" && !m.decision);
  const pendingPermRef = useRef<typeof pendingPermission>(undefined);
  pendingPermRef.current = pendingPermission;
  const answerPermissionRef = useRef(answerPermission);
  answerPermissionRef.current = answerPermission;
  const startDraftRef = useRef(startDraftChat);
  startDraftRef.current = startDraftChat;
  const pendingRef = useRef<Pending>(null);
  pendingRef.current = pending;

  /** Confirm the open dispatch modal (Enter, voice, or the button). */
  function confirmPendingDispatch() {
    const p = pendingRef.current;
    if (p?.kind !== "confirm-dispatch") return;
    setPending(null);
    // Confirming past a "compact first" offer is the answer to it.
    if (p.sessionId && (p.warnings ?? []).some((w) => w.actions.includes("compact_first"))) {
      declinedCompact.current.add(p.sessionId);
    }
    if (focusedTask) reactivateIfDone(focusedTask.title);
    runDispatch(p.instruction, p.sessionId);
  }
  const confirmDispatchRef = useRef(confirmPendingDispatch);
  confirmDispatchRef.current = confirmPendingDispatch;

  /** "compactar antes": /compact runs as its own turn, the message queues
   *  right behind it — the heavy-session warning's remedy, one click/word. */
  async function dispatchCompactFirst(instruction: string, sessionId?: string) {
    push({ who: "sys", text: t("sys_compacting_first") });
    // TWO turns run from here — the compaction and then the message —
    // and this was the last path with no clock at all: the remedy the
    // heavy-session warning offers looked exactly like a dead window.
    const thread = currentThread() ?? GENERAL;
    beginTurn(thread);
    compacting.current.add(thread);
    const liveEntry =
      focusedTask && sessionId === focusedTask.sessionId
        ? Object.entries(liveWorkers).find(([, w]) => w.label === focusedTask.title)
        : undefined;
    if (liveEntry) {
      await ipc.workerSend(liveEntry[0], "/compact", []).catch(() => {});
      await ipc.workerSend(liveEntry[0], instruction, []).catch((err) => {
        endTurn(thread);
        nudgeRef.current(err);
          push({ who: "sys", text: t("sys_worker_err", { e: agentError(err) }) });
      });
      return;
    }
    // Dead session: the resume opens on "/compact" (a resume inherits the
    // session's title — the card is never named "/compact"), then the
    // real work queues on the fresh worker's stdin.
    const out = await ipc
      .workerStart("/compact", sessionId ?? null, modeDefault ?? undefined)
      .catch(() => null);
    if (out?.status === "started") {
      const label =
        focusedTask && sessionId === focusedTask.sessionId
          ? focusedTask.title
          : instruction.split(/\s+/).slice(0, 5).join(" ");
      adoptWorker(out.task_id, label, out.directives, sessionId ?? "");
      await ipc.workerSend(out.task_id, instruction, []).catch((err) => {
        endTurn(label);
        nudgeRef.current(err);
          push({ who: "sys", text: t("sys_worker_err", { e: agentError(err) }) });
      });
      return;
    }
    push({ who: "sys", text: t("sys_compact_skipped") });
    runDispatch(instruction, sessionId);
  }
  const compactFirstRef = useRef(dispatchCompactFirst);
  compactFirstRef.current = dispatchCompactFirst;

  // Voice-answerable modals (FASE 6): the app SPEAKS what it needs and
  // hears the verdict — "sim", "não", "a segunda", or a full rephrase
  // that REPLACES the message. Buttons and keys stay alive throughout.
  useEffect(() => {
    const p = pending;
    if (
      !p ||
      (p.kind !== "confirm-dispatch" &&
        p.kind !== "pick-session" &&
        p.kind !== "pick-task" &&
        p.kind !== "choice")
    ) {
      return;
    }
    let dead = false;
    let capturing = false;
    (async () => {
      const labels =
        p.kind === "confirm-dispatch"
          ? []
          : p.candidates.map((c) => ("title" in c && c.title ? c.title : ""));
      const announce =
        p.kind === "confirm-dispatch"
          ? p.sessionId && focusedTask
            ? st("sp_shown_confirm", { t: focusedTask.title })
            : st("sp_shown_confirm_bare")
          : st("sp_found_options", { n: labels.length });
      // HARD RULE: never arm the mic while speaking — whisper would
      // transcribe our own voice (speak resolves when `say` exits).
      await ipc.speak(announce).catch(() => {});
      if (dead) return;
      await new Promise((r) => setTimeout(r, 150));
      for (let round = 0; round < 4 && !dead; round++) {
        let heard = "";
        try {
          capturing = true;
          heard = (await ipc.hearOnce("modal")).trim();
        } catch {
          return; // mic busy (HUD took it) or absent: keys/click remain
        } finally {
          capturing = false;
        }
        if (dead || !heard) return;
        // Warning actions ("compacta antes") are part of the grammar
        // whenever the modal shows them.
        const hasCompact =
          p.kind === "confirm-dispatch" &&
          (pendingRef.current?.kind === "confirm-dispatch"
            ? (pendingRef.current.warnings ?? []).some((w) =>
                w.actions.includes("compact_first"),
              )
            : false);
        const actions: [string, string[]][] = hasCompact
          ? [["compact_first", ["compacta antes", "compactar antes", "compacta primeiro"]]]
          : [];
        const verdict = await ipc.interpretVerdict(heard, labels, actions).catch(() => null);
        const cur = pendingRef.current;
        if (!verdict || dead || !cur || cur.kind !== p.kind) return;
        if (verdict.kind === "unknown") continue;
        if (verdict.kind === "action" && verdict.id === "compact_first") {
          if (cur.kind === "confirm-dispatch") {
            const { instruction, sessionId } = cur;
            setPending(null);
            say(st("sp_compact_first"));
            compactFirstRef.current(instruction, sessionId);
          }
          return;
        }
        if (verdict.kind === "deny") {
          setPending(null);
          say(st("sp_cancelled"));
          return;
        }
        if (cur.kind === "confirm-dispatch") {
          if (verdict.kind === "confirm") {
            push({ who: "user", text: heard });
            confirmDispatchRef.current();
            say(st("sp_dispatching"));
            return;
          }
          if (verdict.kind === "instruction") {
            // The user rephrased (STT got words wrong): swap the message
            // and ask again — the textarea shows the new text.
            setPending({ ...cur, instruction: verdict.text });
            await ipc.speak(st("sp_swapped_confirm")).catch(() => {});
            continue;
          }
        } else if (verdict.kind === "pick") {
          if (cur.kind === "pick-session") {
            const hit = cur.candidates[verdict.index];
            if (!hit) continue;
            setPending(null);
            recoverSession(hit);
            return;
          }
          if (cur.kind === "pick-task") {
            const cand = cur.candidates[verdict.index];
            if (!cand) continue;
            setPending(null);
            openTaskByTitle(cand.title, cand.session_id ?? undefined);
            return;
          }
          if (cur.kind === "choice") {
            const cand = cur.candidates[verdict.index];
            if (!cand) continue;
            setPending(null);
            runDispatch(cur.instruction, cand.session_id);
            return;
          }
        }
      }
    })();
    return () => {
      dead = true;
      // Abort only OUR orphan turn — never one the HUD owns. Abort, not
      // stop: nobody reads this transcription, and on CPU it would hold
      // the mic lease for many seconds after the modal died.
      if (capturing) ipc.hearAbort().catch(() => {});
    };
    // Re-arm on modal KIND changes only: edits to the same modal (voice
    // rephrase, typing in the textarea) must not restart the announce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.kind]);

  /** A finished task that receives work again comes back to "doing". */
  async function reactivateIfDone(title: string) {
    const task = (overview?.board ?? []).find((t) => t.title === title);
    if (task?.status === "done") {
      await ipc.boardMove(title, "doing").catch(() => {});
      push({ who: "sys", text: t("sys_task_reopened", { t: title }), task: title });
      refresh();
    }
  }

  /**
   * Focus a task INSIDE the chat: pull the tail of its real history into
   * the transcript (free, straight from the log file).
   */
  /** "há 6 min" from an epoch-ms timestamp; blank when unreported. */
  function sinceLabel(startedAt?: number | null): string {
    if (!startedAt) return "";
    const mins = Math.max(0, Math.round((Date.now() - startedAt) / 60000));
    if (mins < 1) return "agora";
    if (mins < 60) return `há ${mins} min`;
    return `há ${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, "0")}`;
  }

  /** A log entry as a chat message. The two loaders share it so a paged
   *  page looks exactly like the first one. */
  function entryToMsg(e: TranscriptEntry, title: string): Msg | null {
    // The log's OWN time, not the moment we read the file. Without it
    // push() stamps now, and a thread reopened after a week came back as
    // a wall of "agora" — every message claiming to have just happened.
    const ts = Date.parse(e.ts) || undefined;
    if (e.role === "user") return { who: "user", text: e.text, task: title, ts };
    if (e.role === "assistant") return { who: "hark", text: e.text, task: title, ts };
    if (e.role === "tool_use")
      return { who: "tool", name: e.tool ?? "tool", input: e.text, task: title };
    if (e.role === "tool_result")
      return { who: "output", content: e.text, error: e.is_error, task: title };
    if (e.role === "compaction") return { who: "compact", text: e.text, task: title };
    return null;
  }

  /** Identity of a log entry, for finding where the loaded window starts
   *  again in a longer read (the file may have grown meanwhile). */
  const entryKey = (e: TranscriptEntry) => `${e.ts}|${e.role}|${e.text.slice(0, 80)}`;

  /**
   * Older history, on demand: re-read a longer tail and splice in only
   * what is new, ABOVE the thread's first message. Live messages of other
   * threads sit elsewhere in the array and never move.
   */
  async function loadOlderHistory() {
    const task = focusedTask;
    const state = task ? history.current.get(task.title) : undefined;
    if (!task || !state || historyDone[task.title]) return;
    const want = state.count + HISTORY_PAGE;
    let out: { entries: TranscriptEntry[] };
    try {
      out = await ipc.readTranscript(task.sessionId, want);
    } catch (err) {
      push({ who: "sys", text: t("sys_history_err", { e: String(err) }), task: task.title });
      return;
    }
    const at = out.entries.findIndex((e) => entryKey(e) === state.firstKey);
    const older = at > 0 ? out.entries.slice(0, at) : [];
    if (older.length === 0) {
      setHistoryDone((old) => ({ ...old, [task.title]: true }));
      push({ who: "sys", text: t("sys_history_start"), task: task.title });
      return;
    }
    const msgs = older.map((e) => entryToMsg(e, task.title)).filter(Boolean) as Msg[];
    setMessages((old) => {
      const first = old.findIndex((m) => (m.task ?? null) === task.title);
      return first < 0 ? [...msgs, ...old] : [...old.slice(0, first), ...msgs, ...old.slice(first)];
    });
    history.current.set(task.title, {
      count: out.entries.length,
      firstKey: entryKey(out.entries[0]),
    });
    if (out.entries.length < want) {
      setHistoryDone((old) => ({ ...old, [task.title]: true }));
    }
  }

  async function focusTask(title: string, sessionId: string, note?: string) {
    // Opening a chat reads what the bell held about it, on the spot.
    if (notifRows.some((n) => !n.read_at && n.target.kind === "chat" && n.target.title === title)) {
      ipc.notificationsReadChat(title).then(reloadNotifs).catch(() => {});
    }
    // Opening a chat IS leaving the board or the settings: from the board
    // view a sidebar click used to only move the scope pill (30/10).
    setView("chat");
    setDraftChat(null);
    // A worker already running this session under another name (the one
    // it was spawned with, before the index renamed the chat): its
    // thread becomes this one, so its replies land here.
    const running = Object.entries(liveWorkers).find(([id, w]) => liveSessions[id] === sessionId && w.label !== title);
    if (running) rekeyThread(running[1].label, title);
    setFocusedTask({ title, sessionId, note });
    if (loadedTasks.current.has(title)) {
      // Built once already — but the session may have moved on since, in a
      // terminal or in another window. Catch up on whatever the log grew.
      const at = mirror.current.get(title);
      if (at != null) {
        ipc
          .transcriptSince(sessionId, at)
          .then((out) => {
            mirror.current.set(title, out.offset);
            for (const e of out.entries) {
              const msg = entryToMsg(e, title);
              if (msg) push(msg, { replay: true });
            }
          })
          .catch(() => {});
      }
      return;
    }
    loadedTasks.current.add(title);
    try {
      const out = await ipc.readTranscript(sessionId, HISTORY_TAIL).catch(async (err) => {
        // Linked session vanished from disk: fall back to the best topic
        // match IN THE SAME FOLDER instead of a dead end. Any other
        // failure (a locked index, 10/11) is reported as it is: a topic
        // match once swapped this chat for a 237 MB desktop session held
        // at a terminal, which froze the window and locked the composer.
        if (!sessionVanished(err)) throw err;
        const workspace = board.find((t) => t.title === title)?.workspace;
        const hit = replacementFor(err, { title, sessionId, workspace }, await ipc.findSession(title).catch(() => null));
        if (!hit) throw err;
        setFocusedTask({ title, sessionId: hit.session_id, note });
        push({
          who: "sys",
          text: t("sys_session_replaced", { t: hit.title ?? hit.session_id.slice(0, 8) }),
          task: title,
        });
        return ipc.readTranscript(hit.session_id, HISTORY_TAIL);
      });
      // Results used to be dropped, so a reopened chat lost every ✓/✗ and
      // read differently from the same chat live.
      for (const e of out.entries) {
        const msg = entryToMsg(e, title);
        if (msg) push(msg);
      }
      mirror.current.set(title, out.offset);
      if (out.entries[0]) {
        history.current.set(title, {
          count: out.entries.length,
          firstKey: entryKey(out.entries[0]),
        });
        if (out.entries.length < HISTORY_TAIL) {
          setHistoryDone((old) => ({ ...old, [title]: true }));
        }
      }
      push({
        who: "sys",
        text: t("sys_context_loaded", { t: out.session_title ?? title }),
        task: title,
      });
    } catch (err) {
      const e = (err instanceof Error ? err.message : String(err)).replace(/^vanished:\s*/, "");
      push({ who: "sys", text: t("sys_history_read_err", { e }), task: title });
    }
  }

  /** "…o que decidimos no chat do X": pull the cited chat's lines from the
   *  local log and ride them inside the message — visible, attributed,
   *  zero tokens. Returns the message to actually send. */
  async function withCrossref(text: string, thread?: string): Promise<string> {
    const [ref, pages] = await Promise.all([
      ipc.crossrefContext(text).catch(() => null),
      ipc.artifactCites(text).catch(() => null),
    ]);
    let out = withShell(text, thread);
    if (ref) {
      push({
        who: "sys",
        text: t("sys_crossref_pulled", { n: ref.lines, t: ref.title }),
        task: thread,
      });
      out = `${out}\n\n${ref.block}`;
    }
    // A page named by its title rides along too: a decision page is the
    // context the instruction assumes.
    if (pages) {
      push({ who: "sys", text: t("art_cited", { n: pages.titles.length, t: pages.titles.join(", ") }), task: thread });
      out = `${out}\n\n${pages.block}`;
    }
    return out;
  }

  /** Send a message into a task: live worker if any, else a fresh resume. */
  async function sendToFocusedTaskWith(
    title: string,
    sessionId: string,
    text: string,
    images: Attachment[] = [],
    /** The submit path echoes before it starts, so it opts out here. */
    echo = true,
    /** ...and hands over the id of the bubble it already pushed, so a
     *  parked message still finds its own bubble. */
    msgId = crypto.randomUUID(),
  ) {
    // Slash commands, spoken follow-ups and compact-then-send all land
    // here. "/compact" showed no clock at all because only the two typed
    // paths above started one.
    beginTurn(title);
    await reactivateIfDone(title);
    const liveEntry = Object.entries(liveWorkers).find(([, w]) => w.label === title);
    if (echo)
      push({ who: "user", text, images: images.map((i) => i.dataUrl), task: title, msgId });
    text = await withCrossref(text, title);
    if (liveEntry) {
      await sendQueued(liveEntry[0], text, msgId, images.map(toImagePair)).catch((err) => {
        endTurn(title);
        nudgeRef.current(err);
        push({ who: "sys", text: t("sys_worker_err", { e: agentError(err) }) });
      });
      return;
    }
    await runDispatch(text, sessionId, true, title);
  }

  /** "Foca no billing": the board title the words point at. An empty
   *  target is the first board demand on screen. */
  function resolveFocusTarget(target: string): string | null {
    const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (!target.trim()) return demandsRef.current.find((d) => d.source === "board")?.title ?? null;
    const words = norm(target).split(/\s+/).filter((w) => w.length > 2);
    const hit = board.find((tk) => norm(tk.title).includes(norm(target)))
      ?? board.find((tk) => words.length > 0 && words.every((w) => norm(tk.title).includes(w)));
    return hit?.title ?? null;
  }

  /** Pin Início to a chat: focus it as usual, keep the door on Início. */
  async function enterFocus(title: string) {
    const task = board.find((tk) => tk.title === title);
    let session = task?.session_ids.at(-1);
    if (!session) session = (await ipc.findSession(title).catch(() => null))?.session_id;
    if (!session) {
      push({ who: "sys", text: t("sys_no_session_for", { t: title }) });
      return;
    }
    const focus = { title, sessionId: session, since: Date.now() };
    inicioFocusRef.current = focus;
    setInicioFocus(focus);
    setDayShown(null);
    await focusTask(title, session);
    setDoor("inicio");
    push({ who: "sys", text: t("sys_focus_on", { t: title }) });
  }

  function leaveFocus() {
    if (!inicioFocusRef.current) return;
    inicioFocusRef.current = null;
    setInicioFocus(null);
    leaveChat();
    setView("chat");
    push({ who: "sys", text: t("sys_focus_left") });
  }

  function startDraftChat(project: Project) {
    setView("chat");
    leaveChat();
    draftChatRef.current = project;
    setDraftChat(project);
  }

  /** Back to Hark's own chat, scope "all projects": whatever was being
   *  drafted is dropped. Leaving used to keep the draft, so the chip
   *  stayed on the project of the last "+" and the next message typed
   *  in Início opened a session there instead of reaching Hark. */
  function goInicio(conversation?: string | null) {
    if (inicioFocusRef.current) leaveFocus();
    draftChatRef.current = null;
    setDraftChat(null);
    leaveChat();
    setDayShown(null);
    // The door keeps whichever conversation was on; Hoje and the rows of
    // the sidebar say which one they want.
    if (conversation !== undefined) {
      inicioConvRef.current = conversation;
      setInicioConv(conversation);
    }
    setView("chat");
    setDoor("inicio");
  }

  /** The chip's picker: all projects is Início; a project is a new chat
   *  there, drafted until its first message. */
  function pickScope(project: Project | null) {
    if (project) startDraftChat(project);
    else goInicio();
  }

  /**
   * Open a task's chat: resolve its session (board link first, then best
   * topic match) and focus it. The single door used by the sidebar, the
   * board cards and the global board of the mother window.
   */
  /** A task created on request — the command, the chat's own offer —
   *  linked to the chat on screen, in its folder. A chat may carry
   *  several; the card comes back with the title the board really has. */
  async function createTaskHere(title: string) {
    const workspace =
      board.find((t) => t.title === focusedTask?.title)?.workspace || activeProject?.path || null;
    try {
      const card = await ipc.boardCreate(title, focusedTask?.sessionId || null, workspace);
      push({ who: "sys", text: t("sys_task_created", { t: card.title }), task: focusedTask?.title });
      refresh();
    } catch (err) {
      push({ who: "sys", text: t("sys_task_create_err", { e: String(err) }), task: focusedTask?.title });
    }
  }

  /** The offer of a task for the chat on screen: after some turns of
   *  yours, when no card has this session, until you say not now. */
  const [nudgeDismissed, setNudgeDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("hark.nudge.dismissed") ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const nudgeOffered = (() => {
    const session = focusedTask?.sessionId;
    if (!session) return false;
    const hasTask = board.some((t) => t.session_ids.includes(session));
    const userTurns = messages.filter((m) => m.who === "user" && m.task === focusedTask?.title).length;
    return offerTask(userTurns, hasTask, nudgeDismissed.includes(session));
  })();
  const dismissNudge = () => {
    const session = focusedTask?.sessionId;
    if (!session) return;
    setNudgeDismissed((old) => {
      const next = old.includes(session) ? old : [...old, session];
      try {
        localStorage.setItem("hark.nudge.dismissed", JSON.stringify(next));
      } catch {
        /* private window */
      }
      return next;
    });
  };

  /** The forgotten-cards line, cleared: the board and the list reload. */
  const archiveStale = () => {
    void ipc
      .boardArchiveStale()
      .then(() => {
        refresh();
        reloadDemands();
      })
      .catch(() => {});
  };

  /** "ir" on a demand: a page opens in Artefatos, a chat of the day is
   *  recovered where it lives, the forgotten-cards line opens the board,
   *  a card opens its chat. */
  function goToDemand(d: import("./types").Demand) {
    const page = d.link ? harkTarget(d.link) : null;
    if (page?.kind === "page") {
      setView("artefatos");
      setArtSel({ space: page.space, id: page.id });
      return;
    }
    const chat = d.link?.match(/^hark:\/\/chat\/(.+)$/);
    if (chat) {
      setView("chat");
      void recoverSession({ session_id: decodeURIComponent(chat[1]), title: d.title, cwd: d.project });
      return;
    }
    if (d.link === "hark://board") {
      setView("board");
      return;
    }
    if (d.source === "board") {
      setView("chat");
      void openTaskByTitle(d.title);
    }
  }

  async function openTaskByTitle(title: string, sessionId?: string, note?: string) {
    setReading(null);
    let session = sessionId;
    if (!session) {
      const hit = await ipc.findSession(title).catch(() => null);
      session = hit?.session_id ?? undefined;
    }
    if (!session) {
      push({ who: "sys", text: t("sys_no_session_for", { t: title }) });
      return;
    }
    // A card born in Hark's own chat points at Hark's session.
    const status = await ipc.harkChatStatus().catch(() => null);
    if (status?.session_id && session === status.session_id) {
      await openHarkSession(null);
      return;
    }
    await focusTask(title, session, note);
  }

  /** Sidebar click: open the task. Always — clicking the chat you are
   *  already in never takes you somewhere else, but it does bring the
   *  chat back on screen when a view (board, settings) is covering it. */
  const openTaskFromSidebar = (t: BoardTask) => {
    if (focusedTask?.title === t.title) {
      setView("chat");
      return Promise.resolve();
    }
    return openTaskByTitle(t.title, t.session_ids.at(-1), t.note);
  };

  /** Back to the window's general chat with hark (the sidebar's own row).
   *  Refs first: state arrives a render later and push() reads the refs. */
  function leaveChat() {
    setForkDraft(null);
    focusedRef.current = null;
    focusedTaskRef.current = null;
    setFocusedTask(null);
    setFocused(null);
  }

  /**
   * Recover an existing session: its chat opens with the history loaded,
   * named after the SESSION (not after the sentence that found it). No
   * card is created — a task is created on request (05/11). Sessions
   * living in another project open there.
   */
  /** Name a chat; the backend's `chat_renamed` event re-reads the rows. */
  async function renameChat(sessionId: string, title: string) {
    try {
      const saved = await ipc.chatRename(sessionId, title);
      push({ who: "sys", text: t("sys_chat_renamed", { t: saved }), task: focusedTask?.sessionId === sessionId ? focusedTask.title : undefined });
      say(st("sp_renamed", { t: saved }));
    } catch (err) {
      push({ who: "sys", text: t("sys_chat_rename_err", { e: String(err) }) });
    }
  }

  /** A session of Hark's own chat opens where it lives: Início. Today's
   *  is Hoje; an earlier one is its day in the journal. Never a project
   *  chat, never a second worker on it. */
  async function openHarkSession(lastTs?: string | null) {
    leaveFocus();
    leaveChat();
    setDoor("inicio");
    setView("chat");
    const day = lastTs ? dayOf(lastTs) : null;
    setDayShown(day && day !== dayOf(new Date().toISOString()) ? day : null);
    push({ who: "sys", text: t("sys_hark_session_home") });
  }

  async function recoverSession(hit: SessionHit) {
    const status = await ipc.harkChatStatus().catch(() => null);
    if (harkOwnedSession(hit, status?.data_dir, status?.session_id)) {
      await openHarkSession(hit.last_ts);
      return;
    }
    let task: { title: string; workspace?: string | null };
    try {
      task = await ipc.chatFromSession(hit.session_id);
    } catch (err) {
      push({ who: "sys", text: t("sys_session_register_err", { e: String(err) }) });
      return;
    }
    if (harkOwnedSession({ session_id: hit.session_id, cwd: task.workspace }, status?.data_dir, status?.session_id)) {
      await openHarkSession(hit.last_ts);
      return;
    }
    const ws = task.workspace;
    const elsewhere =
      ws && forcedProject && ws !== forcedProject.path && !ws.startsWith(`${forcedProject.path}/`);
    if (elsewhere) {
      const owner = allProjects.find((p) => ws === p.path || ws.startsWith(`${p.path}/`));
      if (owner) {
        await ipc
          .openTask(owner.name, owner.path, task.title, hit.session_id)
          .catch((err) => push({ who: "sys", text: t("sys_window_err", { e: String(err) }) }));
        push({ who: "sys", text: t("sys_elsewhere", { t: task.title, p: owner.name }) });
        say(st("sp_elsewhere", { p: owner.name }));
        refresh();
        return;
      }
    }
    await openTaskByTitle(task.title, hit.session_id);
    refresh();
    say(st("sp_resuming", { t: task.title }));
  }

  // Memoised: a fresh filter() every render is O(n) for nothing and hands
  // the transcript a new array, re-running its scroll effect each time.
  const focusedTitle = focusedTask?.title ?? null;
  /** What this thread produced: the session panel's "Saídas". */
  const rawOutputs = useMemo(() => collectOutputs(messages, focusedTitle), [messages, focusedTitle]);
  // The indexes of the spaces the outputs and the pane name: the bar shows
  // a page by its title and kind, the pane's head too. Re-read when an
  // agent writes a page (artTick). Zero tokens.
  const [artTrees, setArtTrees] = useState<Record<string, ArtifactTree>>({});
  // Where each project keeps its pages, for telling a page from a file:
  // a project with a `docs/hark` of its own keeps them there. Re-read
  // when a page is written and when the project list changes.
  const [pagesHomes, setPagesHomes] = useState<PagesHome[]>([]);
  const projectsKey = allProjects.map((p) => p.path).join("\n");
  useEffect(() => {
    ipc.artifactHomes().then(setPagesHomes).catch(() => setPagesHomes([]));
  }, [artTick, projectsKey]);
  const panelPages = panel.tabs.flatMap((x) => (x.kind === "page" ? [x.space] : []));
  const panelPagesKey = panelPages.join("\n");
  const wantedSpaces = useMemo(() => {
    const set = new Set<string>();
    for (const o of rawOutputs) {
      const art = artifactFile(o.path, pagesHomes);
      if (art) set.add(art.space);
    }
    for (const space of panelPages) set.add(space);
    return [...set].sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawOutputs, panelPagesKey, pagesHomes]);
  const wantedKey = wantedSpaces.join("\n");
  useEffect(() => {
    if (!wantedSpaces.length) return;
    let live = true;
    void Promise.all(wantedSpaces.map((sp) => ipc.artifactsTree(sp).then((tr) => [sp, tr] as const).catch(() => null))).then((pairs) => {
      if (!live) return;
      setArtTrees((m) => {
        const next = { ...m };
        for (const p of pairs) if (p) next[p[0]] = p[1];
        return next;
      });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey, artTick]);
  const threadOutputs = useMemo(() => withPages(rawOutputs, artTrees, pagesHomes), [rawOutputs, artTrees, pagesHomes]);
  const visibleMessages = useMemo(
    () => {
      // A past day of Hark's chat, read back from the journal: the thread
      // of today stays as it is underneath.
      if (dayShown && !focusedTitle) {
        return journal.flatMap((turn): Msg[] => {
          if (dayOf(turn.ts) !== dayShown) return [];
          const ts = new Date(turn.ts).getTime();
          return [
            { who: "user", text: turn.question, ts },
            { who: "hark", text: turn.fala, detalhes: turn.body || undefined, ts },
          ];
        });
      }
      // In focus the screen is still Início: the chat's own messages go
      // to the mirror, the general thread stays here.
      const shown = inicioFocus
        ? null
        : (focusedTitle ?? (draftChat ? draftThread(draftChat.path) : inicioConv ? inicioThread(inicioConv) : null));
      return messages.filter((m) => {
        // The general thread is the empty label: the persistent general
        // chat's events arrive tagged with it, typed asks with none.
        const thread = "task" in m && m.task ? m.task : null;
        return thread === shown;
      });
    },
    [messages, focusedTitle, dayShown, journal, inicioFocus, draftChat, inicioConv],
  );
  const mirrorLines = useMemo(
    () => (inicioFocus ? condense(messages.filter((m) => "task" in m && m.task === inicioFocus.title)) : []),
    [messages, inicioFocus],
  );
  const pastDays = useMemo(() => journalDays(journal, new Date(), lang()), [journal]);
  /** Today's conversations with Hark. One just begun has no turn in the
   *  journal yet: it is listed by its opening line until the answer lands. */
  const todayConvs = useMemo(() => {
    const listed = conversationsOfToday(journal, new Date());
    if (!inicioConv || listed.some((c) => c.id === inicioConv)) return listed;
    const key = inicioThread(inicioConv);
    const first = messages.find((m) => m.who === "user" && "task" in m && m.task === key);
    return [
      { id: inicioConv, title: first && "text" in first ? first.text : t("side_new_conv"), count: 0, at: Date.now() },
      ...listed,
    ];
  }, [journal, inicioConv, messages]);
  /** The chats "levar para…" offers: the board, newest first, done ones out. */
  const recentChats = useMemo(
    () =>
      [...board]
        .filter((tk) => tk.status !== "done")
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .map((tk) => ({ title: tk.title, sessionId: tk.session_ids.at(-1) })),
    [board],
  );
  // What the bell shows: the unread, minus the chat on screen.
  const unreadNotifs = useMemo(
    () => notifRows.filter((n) => !n.read_at && !(n.target.kind === "chat" && n.target.title === focusedTask?.title)),
    [notifRows, focusedTask?.title],
  );
  const unreadSessionIds = useMemo(
    () => [...new Set(unreadNotifs.flatMap((n) => (n.target.kind === "chat" && n.target.session_id ? [n.target.session_id] : [])))],
    [unreadNotifs],
  );
  const unreadTitles = useMemo(
    () => [...new Set(unreadNotifs.flatMap((n) => (n.target.kind === "chat" ? [n.target.title] : [])))],
    [unreadNotifs],
  );
  const notifColourOf = (key: string) => colourOf(key.startsWith("/") ? key : allProjects.find((p) => p.name === key)?.path);
  const goToNotif = (n: import("./types").Notification) => {
    setNotifOpen(false);
    if (n.target.kind === "chat") {
      inicioFocusRef.current = null;
      setInicioFocus(null);
      setView("chat");
      void openTaskByTitle(n.target.title, n.target.session_id ?? undefined);
    } else if (n.target.kind === "page") {
      setView("artefatos");
      setArtSel({ space: n.target.space, id: n.target.id });
    }
  };

  // Typed windows, shared by the tiled layout and the expanded mode.
  /** Drag-to-reorder wiring for a rail panel's header. */
  /** The session panel: environment, context, outputs, costs of the
   *  thread on screen (or of the window, in the "all projects" scope). */
  const sessionBar = () => (
      <SessionPanel
        scope={scope}
        projectsCount={allProjects.length}
        taskTitle={focusedTask?.title}
        sessionId={focusedTask?.sessionId || undefined}
        workspace={activeProject?.path}
        repo={focusedRepo}
        agentName={focusedAgent ? (catalog[focusedAgent]?.name ?? focusedAgent) : undefined}
        mode={currentMode ?? undefined}
        model={liveModel ?? currentModel ?? undefined}
        effort={currentEffort || undefined}
        context={shownContext}
        turnUsd={turns[focusedTask?.title ?? GENERAL]?.usd ?? null}
        costs={costs}
        outputs={threadOutputs}
        onOpenPath={openAbsolutePath}
        changes={{ workspace: focusedWorkspace || undefined, tick: threadOutputs.reduce((n, o) => n + o.touches, 0) }}
        onCommit={() => setComposerPrefill({ text: t("sp_commit_text"), nonce: Date.now() })}
        connectors={focused ? connectors[focused] : undefined}
        background={focused ? bgTasks[focused] : undefined}
        onPlugins={() => openSettings("plugins")}
        onDetail={() => {
          void ipc
            .usageReport(focusedTask?.sessionId ?? undefined)
            .then((report) =>
              push({ who: "usage", report, task: focused ? labelFor(focused) : focusedTask?.title }),
            )
            .catch(() => {});
        }}
      />
  );
  /** The links of the artifact page on screen: what it is, where it came
   *  from, what it ties to. */
  const frameArtefatos = () => (
    <PanelFrame
      title={t("frame_artifacts")}
      expanded={false}
      onClose={() => removeRail("artefatos")}
    >
      <ArtifactLinks
        page={view === "artefatos" ? artPage : null}
        tree={artTree}
        onOpen={(id) => artSel && setArtSel({ space: artSel.space, id })}
        onOpenTask={(title, sessionId) => {
          setView("chat");
          void openTaskByTitle(title, sessionId);
        }}
      />
    </PanelFrame>
  );
  /** A @hark comment: the request is sent, not typed. To a chat that
   *  exists it goes straight; Hark's chat and a new chat get it in the
   *  field, to send. */
  async function sendPageTo(dest: Destination, text: string) {
    if (dest.kind === "origin" || dest.kind === "chat") {
      const session = dest.sessionId ?? (await ipc.findSession(dest.title).catch(() => null))?.session_id;
      if (session) {
        await openTaskByTitle(dest.title, session);
        await sendToFocusedTaskWith(dest.title, session, text);
        return;
      }
    }
    if (dest.kind === "hark") {
      leaveFocus();
      leaveChat();
      setDoor("inicio");
      setView("chat");
    } else if (dest.kind === "new") {
      const project = allProjects.find((p) => p.name === dest.project) ?? activeProject ?? allProjects[0];
      if (project) startDraftChat(project);
      else setView("chat");
    }
    setComposerPrefill({ text, nonce: Date.now() });
  }
  /** "Levar para…": the link goes in the chosen chat's field; the message
   *  carries the page (artifact_cites). Decision 5: the person picks the
   *  chat, never a silent default. */
  function takePageTo(page: ArtifactPage, space: string, dest: Destination, extra?: string) {
    const link = `hark://artifacts/${encodeURIComponent(space)}/${encodeURIComponent(page.node.id)}`;
    if (dest.kind === "hark") {
      leaveFocus();
      leaveChat();
      setDoor("inicio");
      setView("chat");
    } else if (dest.kind === "origin" || dest.kind === "chat") {
      void openTaskByTitle(dest.title, dest.sessionId);
    } else {
      const project = allProjects.find((p) => p.name === dest.project) ?? activeProject ?? allProjects[0];
      if (project) startDraftChat(project);
      else setView("chat");
    }
    // A board's selection rides as text before the link: only the excerpt
    // enters the chat, the page stays a reference.
    setComposerPrefill({ text: extra ? `${extra}\n${link} ` : `${link} `, nonce: Date.now() });
  }
  /** The tabs as the strip draws them: a page by its title and kind from
   *  the index, a shell by its number in this chat. */
  const stripTabs: StripTab[] = panel.tabs.map((x) => {
    if (x.kind === "page") {
      const node = artTrees[x.space]?.nodes.find((n) => n.id === x.page);
      return { id: x.id, kind: x.kind, title: node?.title ?? x.page, pageKind: node?.kind };
    }
    if (x.kind === "terminal") return { id: x.id, kind: x.kind, title: t("panel_terminal_n", { n: threadShells.indexOf(x.shell) + 1 }) };
    if (x.kind === "making") return { id: x.id, kind: x.kind, title: `/${x.command}`, pageKind: (ARTIFACT_KINDS as readonly string[]).includes(x.pageKind) ? (x.pageKind as ArtifactKind) : undefined };
    if (x.kind === "files") return { id: x.id, kind: x.kind, title: t("panel_files"), dirty: threadFiles.some((f) => dirtyPaths.has(f.f.abs)) };
    return { id: x.id, kind: x.kind, title: x.kind === "browser" ? t("panel_browser") : t("panel_board") };
  });
  const launchItems: LaunchItem[] = [
    { id: "terminal", label: t("panel_terminal"), shortcut: "⌘J", state: threadShells.length ? t("panel_shells_n", { n: threadShells.length }) : undefined },
    { id: "files", label: t("panel_files"), shortcut: "⇧⌘F", state: railHas("arquivos") ? t("panel_open") : undefined },
    { id: "browser", label: t("panel_browser"), shortcut: "⇧⌘B", state: railHas("browser") ? t("panel_open") : undefined },
    // The main window has the board as a view of its own.
    ...(isMain ? [] : [{ id: "board", label: t("panel_board"), state: railHas("board") ? t("panel_open") : undefined }]),
  ];
  const activeTab = panel.tabs.find((x) => x.id === panel.active) ?? null;
  /** The tab the lower half shows, when the panel is split in two. */
  const lowerTab = panel.split ? (panel.tabs.find((x) => x.id === panel.split?.active) ?? null) : null;
  /** A slot's place: the upper half, the lower one, or kept but unseen. */
  const slotOf = (is: (x: PanelTab) => boolean): { className: string; style?: React.CSSProperties } =>
    activeTab && is(activeTab) ? { className: "sidepanel-slot" } : lowerTab && is(lowerTab) ? { className: "sidepanel-slot low" } : { className: "sidepanel-slot", style: { display: "none" } };
  const upShell = activeTab?.kind === "terminal" ? activeTab.shell : null;
  const lowShell = lowerTab?.kind === "terminal" ? lowerTab.shell : null;
  const browserOnScreen = activeTab?.kind === "browser" || lowerTab?.kind === "browser";
  const splitRatio = splitDrag ?? panel.split?.ratio ?? 0.5;
  /** The divider follows the pointer; the halves keep the size on release. */
  const dragDivider = (e: React.PointerEvent<HTMLDivElement>) => {
    const body = sideBodyRef.current?.getBoundingClientRect();
    if (!body || body.height <= 0) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture?.(e.pointerId);
    const at = (y: number) => Math.min(0.8, Math.max(0.2, (y - body.top) / body.height));
    let now = at(e.clientY);
    setSplitDrag(now);
    const onMove = (ev: PointerEvent) => {
      now = at(ev.clientY);
      setSplitDrag(now);
    };
    const onUp = () => {
      bar.removeEventListener("pointermove", onMove);
      bar.removeEventListener("pointerup", onUp);
      bar.removeEventListener("pointercancel", onUp);
      setSplitDrag(null);
      setPanel((p) => setRatio(p, now));
    };
    bar.addEventListener("pointermove", onMove);
    bar.addEventListener("pointerup", onUp);
    bar.addEventListener("pointercancel", onUp);
  };
  // What the agent is doing to the page on screen: said over a page it
  // wrote this turn, and in the tab of one it has not written yet.
  const PRESENCE: Record<Presence, Parameters<typeof t>[0]> = { planning: "presence_planning", thinking: "presence_thinking", writing: "presence_writing", saving: "presence_saving", working: "presence_working", reporting: "presence_reporting", waiting: "presence_waiting" };
  const doingTo = (isLanded: boolean) => {
    const now = presence(turns[threadKey]?.phase, isLanded);
    return now ? t(PRESENCE[now]) : null;
  };
  const pageDoing = (tab: PanelTab) => (tab.kind === "page" && madeNow[threadKey]?.includes(tab.id) ? doingTo(true) : null);
  /**
   * The side panel: the strip, and under it the tab on screen. What must
   * not lose its state stays mounted while its tab exists, only hidden:
   * a shell keeps its screen, the files their unsaved drafts, the browser
   * its page. A page and the board are drawn again when their turn comes.
   *
   * Split in two, the body shows two tabs, one above the other, with a
   * divider that drags. The slots stay where they are in the tree and are
   * only placed in a half by a class: moving one to another parent would
   * mount it again, and a shell would lose its screen for it.
   */
  const sidePanel = () => (
    <div className="sidepanel">
      <PanelStrip
        tabs={stripTabs}
        active={panel.active}
        items={launchItems}
        onActivate={(id) => setPanel((p) => activate(p, id))}
        onClose={closePanelTab}
        onMove={(id, to) => setPanel((p) => moveTab(p, id, to))}
        lower={panel.split?.tabs}
        lowerActive={panel.split?.active}
        onToggleSplit={() => setPanel(toggleSplit)}
        onSplit={(id) => setPanel((p) => splitTab(p, id))}
        onJoin={(id) => setPanel((p) => joinTab(p, id))}
        onLaunch={launch}
        onHide={() => {
          setPanelWide(false);
          setPanel(togglePanel);
        }}
        actions={
          <>
            {activeTab?.kind === "terminal" && focusedTask?.sessionId && (
              <TerminalResume onResumeSession={pasteResume} spent={!!heldBy} disabled={terminalResumeFor(catalog, focusedAgent)} />
            )}
            {activeTab && (
              <button
                className="frame-ctl"
                title={panelWide ? t("panel_restore") : activeTab.kind === "page" ? t("frame_full") : t("panel_expand")}
                onClick={() =>
                  // A page has a full view of its own: the artifacts, with a way back.
                  activeTab.kind === "page" && !panelWide ? expandPage({ space: activeTab.space, id: activeTab.page }) : setPanelWide((w) => !w)
                }
              >
                {panelWide ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
            )}
          </>
        }
      />
      <div
        ref={sideBodyRef}
        className={`sidepanel-body ${panel.split ? "split" : ""} ${splitDrag != null ? "dragging" : ""}`}
        style={panel.split ? ({ "--split": splitRatio } as React.CSSProperties) : undefined}
      >
        {!activeTab && <PanelLauncher items={launchItems} onLaunch={launch} />}
        {threadShells.length > 0 && (
          // A shell in each half: the one pane spans both and places them.
          <div {...(upShell && lowShell ? { className: "sidepanel-slot both" } : slotOf((x) => x.kind === "terminal"))}>
            <TerminalPane
              shells={threadShells}
              active={upShell ?? lowShell ?? termTab}
              lower={upShell && lowShell ? lowShell : undefined}
              cwd={focusedFolder ?? activeProject?.path}
              onAddShell={addShell}
              onCloseShell={closeShell}
              onActivate={setTermTab}
            />
          </div>
        )}
        {railHas("arquivos") && (
          <div {...slotOf((x) => x.kind === "files")}>
            {/* The files' own bar: the tree toggle and the open files. */}
            <div className="sidepanel-bar">
              <TreeToggle open={filesTree.open} onToggle={filesTree.toggle} />
              <div className="frame-tabs">
                <FileTabs
                  files={threadFiles.map((x) => x.f)}
                  active={threadFiles.findIndex((x) => x.i === activeFile)}
                  dirty={dirtyPaths}
                  onActivate={(j) => {
                    const hit = threadFiles[j];
                    if (!hit) return;
                    setActiveFile(hit.i);
                    lastFocus.current.set(hit.f.abs, Date.now());
                  }}
                  onCloseTab={(j) => {
                    const hit = threadFiles[j];
                    if (hit) closeFileTab(hit.i);
                  }}
                />
              </div>
            </div>
            <FilesWindow
              projects={projectsInView(projects, scope)}
              files={openFiles}
              active={threadFiles.some((x) => x.i === activeFile) ? activeFile : -1}
              initialProject={filesInitialProject}
              treeOpen={filesTree.open}
              onOpen={openFile}
              onDirty={onFileDirty}
              onWidth={filesTree.onWidth}
              focusKey={filesFocusKey}
            />
          </div>
        )}
        {railHas("browser") && (
          <div {...slotOf((x) => x.kind === "browser")}>
            {/* The page is a native view over the window: it steps aside
                while the divider is dragged, and comes back in its half. */}
            <BrowserPanel key={threadKey} storageKey={threadKey} hidden={!browserOnScreen || splitDrag != null} onTalk={(text, image) => setComposerPrefill({ text, nonce: Date.now(), images: image ? [{ dataUrl: image }] : undefined })} />
          </div>
        )}
        {(activeTab?.kind === "board" || lowerTab?.kind === "board") && (
          <div {...slotOf((x) => x.kind === "board")}>
            <Board
              tasks={board}
              projects={isMain ? allProjects : undefined}
              colourOf={colourOf}
              filter={isMain ? scopeProject : undefined}
              liveTitles={liveTitles}
              asking={askingByTask}
              costs={costs}
              onAnswerPermission={(id, allow) => void answerPermission(id, allow)}
              onMove={(title, status) => ipc.boardMove(title, status).then(refresh).catch(() => {})}
              onOpen={openTaskFromSidebar}
              onSubtask={(title, index, done) => ipc.boardSubtaskToggle(title, index, done).then(refresh).catch(() => {})}
            />
          </div>
        )}
        {[activeTab, lowerTab].map(
          (tab) =>
            tab?.kind === "making" && (
              <div key={tab.id} {...slotOf((x) => x.id === tab.id)}>
                <MakingPane command={tab.command} pageKind={tab.pageKind} request={tab.request} doing={doingTo(false)} draft={latest(draftsByThread[threadKey])} />
              </div>
            ),
        )}
        {/* A page in each half: two panes, each keyed by its tab, so one
            that changes half is not read again. */}
        {[activeTab, lowerTab].map(
          (tab) =>
            tab?.kind === "page" && (
              <div key={tab.id} {...slotOf((x) => x.id === tab.id)}>
                {pageDoing(tab) && (
                  <div className="page-presence" role="status" aria-live="polite">
                    <span className="making-dot" aria-hidden="true" />
                    {pageDoing(tab)}
                  </div>
                )}
                <ArtifactPane
                  key={tab.id}
                  sel={{ space: tab.space, id: tab.page }}
                  // A page named inside the page: this tab becomes it.
                  onSel={(next) => setPanel((p) => retarget(p, tab.id, pageTab(next.space, next.id)))}
                  tick={artTick}
                  drafts={draftsByThread[threadKey]}
                  colourOf={colourOf}
                  onOpenTask={(title, sessionId) => void openTaskByTitle(title, sessionId)}
                  onTakeTo={takePageTo}
                  onSendTo={sendPageTo}
                  // The chat beside the page is the one on screen (decision D4).
                  onTalk={(text) => setComposerPrefill({ text, nonce: Date.now() })}
                  recentChats={recentChats}
                />
              </div>
            ),
        )}
        {panel.split && (
          <div
            className="sidepanel-divider"
            role="separator"
            aria-orientation="horizontal"
            aria-valuemin={20}
            aria-valuemax={80}
            aria-valuenow={Math.round(splitRatio * 100)}
            tabIndex={0}
            title={t("panel_divider")}
            onPointerDown={dragDivider}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              setPanel((p) => setRatio(p, (p.split?.ratio ?? 0.5) + (e.key === "ArrowUp" ? -0.05 : 0.05)));
            }}
          />
        )}
      </div>
    </div>
  );

  const placeholder = inicioFocus
    ? t("composer_focus", { name: inicioFocus.title })
    : forkDraft
    ? t("composer_fork", { name: forkDraft.title })
    : heldBy
      ? t("composer_held")
      : draftChat
    ? t("composer_draft", { name: draftChat.name })
    : focused
      ? t("composer_worker", { name: labelFor(focused) })
      : focusedTask
        ? t("composer_task", { name: focusedTask.title })
        : t("composer_idle");

  /** Window controls docked on the composer row — no topbar, no wasted strip. */
  const trailingControls = (
    <>
      {rateLimit && rateLimit.status !== "allowed" && (
        <span
          className={`scope ratelimit ${rateLimit.status}`}
          title={`janela ${rateLimit.limit_kind ?? "?"} · status ${rateLimit.status}`}
        >
          ⏳ {rateLimit.status === "allowed_warning" ? "quase no limite" : "limite atingido"}
        </span>
      )}
      <button
        className={`scope ${speak ? "on" : ""}`}
        title={speak ? t("speak_on") : t("speak_off")}
        onClick={() => setSpeak((s) => !s)}
      >
        {speak ? <Volume2 size={13} /> : <VolumeX size={13} />}
      </button>
      <span
        className="composer-orb"
        title={
          busy ??
          (recording ? "ouvindo…" : transcribing ? "transcrevendo…" : "pronto")
        }
      >
        <VoiceOrb
          mode={
            (recording
              ? "listening"
              : speaking
                ? "speaking"
                : transcribing || busy
                  ? "busy"
                  : "idle") as OrbMode
          }
        />
      </span>
    </>
  );

  return (
    <div className={`app ${sidebarOpen ? "" : "side-closed"}`}>
      {OS !== "mac" && !isDemo() && <WindowControls />}
      {/* The title bar is an Overlay: the chat header and the sidebar's top
          slot drag the window (docs/CHROME.md — a full-width strip here
          covered the rail's headers and killed their ×); the toggle sits
          beside the traffic lights. */}
      <button
        className={`side-toggle-float ${sidebarOpen ? "" : "closed"}`}
        title={sidebarOpen ? t("side_hide") : t("side_show")}
        onClick={() => {
          const panel = sidebarRef.current;
          if (panel) panel.isCollapsed() ? panel.expand() : panel.collapse();
        }}
      >
        <PanelLeft size={14} />
      </button>
      {setup && <Onboarding status={setup} onClose={() => setSetup(null)} />}
      {updateReady && (
        <button
          className="update-pill"
          title={t("up_restart")}
          onClick={() => restartIntoUpdate().catch(() => setUpdateReady(null))}
        >
          {t("up_ready", { v: updateReady })} · {t("up_restart")}
        </button>
      )}

      {panelWide && view === "chat" && panel.shown ? (
        <div className="workarea expanded-area">{sidePanel()}</div>
      ) : (
        <PanelGroup direction="horizontal" autoSaveId="hark-code" className="workarea">
          <Panel
            ref={sidebarRef}
            collapsible
            defaultSize={18}
            minSize={10}
            maxSize={34}
            className="pane"
            onCollapse={() => setSidebarOpen(false)}
            onExpand={() => setSidebarOpen(true)}
          >
            <Sidebar
              projects={projects}
              colourOf={colourOf}
              tasks={touchedBoard}
              // A history row steps aside only for a card THIS window
              // lists: a session whose card lives in another project used
              // to drop out of both lists (25/09).
              chats={chats}
              unreadSessionIds={unreadSessionIds}
              activeTitle={focusedTask?.title}
              activeSessionId={focusedTask?.sessionId || undefined}
              liveTitles={Object.values(liveWorkers).map((w) => w.label)}
              liveSessionIds={Object.keys(liveWorkers).flatMap((id) => (liveSessions[id] ? [liveSessions[id]] : []))}
              pulsing={pulsing}
              onOpen={openTaskFromSidebar}
              onOpenChat={recoverSession}
              onRenameChat={(chat, title) => void renameChat(chat.session_id, title)}
              workspaceName={forcedProject?.name}
              onSearchChats={() => setChatPalette(true)}
              door={isMain ? door : "code"}
              onDoor={isMain ? (d) => {
                if (d === "inicio") {
                  goInicio();
                  return;
                }
                setDoor(d);
                if (inicioFocusRef.current) {
                  // Code shows the focused chat whole; the focus is Início's.
                  inicioFocusRef.current = null;
                  setInicioFocus(null);
                }
              } : undefined}
              onCreate={isMain ? () => {
                leaveChat();
                draftChatRef.current = null;
                setDraftChat(null);
                setView("criar");
              } : () => projects[0] && startDraftChat(projects[0])}
              onOpenGeneral={() => goInicio(null)}
              conversations={isMain ? todayConvs : []}
              conversationShown={!focusedTask && !draftChat && !dayShown && view === "chat" ? inicioConv : null}
              onOpenConversation={(id) => goInicio(id)}
              onNewConversation={isMain ? () => goInicio(newConversationId()) : undefined}
              generalActive={!focusedTask && !draftChat && !dayShown && !inicioConv && view === "chat"}
              onMoreChats={(p) => {
                setPaletteQuery(p.name);
                setChatPalette(true);
              }}
              onDropLink={(target, link) => {
                void openTaskByTitle(target.title, target.session_id);
                setComposerPrefill({ text: `${link} `, nonce: Date.now() });
              }}
              unreadTitles={unreadTitles}
              notifCount={unreadNotifs.length}
              onOpenNotifs={isMain ? () => setNotifOpen((o) => !o) : undefined}
              demandsCount={demands.length}
              demandsOpen={isMain && view === "demandas"}
              onOpenDemands={isMain ? () => {
                leaveChat();
                setView((v) => (v === "demandas" ? "chat" : "demandas"));
              } : undefined}
              days={pastDays}
              dayShown={dayShown}
              onOpenDay={(d) => {
                leaveChat();
                setView("chat");
                setDayShown(d.date);
              }}
              artifactsOpen={isMain && view === "artefatos"}
              artifactsCount={artCount}
              onToggleArtifacts={isMain ? () => setView((v) => (v === "artefatos" ? "chat" : "artefatos")) : undefined}
              onOpenSettings={isMain ? () => (view === "ajustes" ? setView("chat") : openSettings()) : undefined}
              settingsOpen={view === "ajustes"}
              boardOpen={isMain ? view === "board" : railHas("board")}
              onToggleBoard={() =>
                isMain
                  ? setView((v) => (v === "board" ? "chat" : "board"))
                  : railHas("board")
                    ? removeRail("board")
                    : ensureRail("board")
              }
              onRename={(t, newTitle) =>
                ipc.boardRename(t.title, newTitle).then(refresh)
              }
              onPin={(t) => ipc.boardPin(t.title).then(refresh)}
              onArchive={(t) => ipc.boardArchive(t.title).then(refresh)}
              onResume={(t) =>
                setPending({
                  kind: "resume-task",
                  title: t.title,
                  sessionId: t.session_ids.at(-1),
                  instruction: `Continua a tarefa: ${t.title}.${t.note ? ` Contexto: ${t.note}.` : ""}`,
                })
              }
              onNewChat={startDraftChat}
              onReport={() => setReportOpen(true)}
              onAddProject={(path) =>
                ipc
                  .projectAdd(path)
                  .then((p) => {
                    push({ who: "sys", text: t("sys_project_added", { name: p.name, path: p.path }) });
                    refresh();
                  })
                  .catch((err) => push({ who: "sys", text: t("sys_project_err", { e: String(err) }) }))
              }
              onRemoveProject={(p) =>
                ipc.projectRemove(p.path).then(() => {
                  push({ who: "sys", text: t("sys_project_removed", { name: p.name }) });
                  refresh();
                })
              }
              onOpenFiles={(p) => {
                // The folder icon asks for the tree: open it even in the rail.
                setFilesInitialProject(p.path);
                filesTree.set(true);
                ensureRail("arquivos");
              }}
            />
          </Panel>
          <PanelResizeHandle className="rhandle" />
          <Panel minSize={30} className="pane">
            <div className="chatrow" ref={chatRowRef}>
            <div className="maincol" style={scopeColour ? ({ "--proj": scopeColour } as React.CSSProperties) : undefined}>
              {/* The main window's global views take the column whole:
                  the board of every project, the ledger, the settings. */}
              {isMain && view === "board" ? (
                <div className="view-wide">
                  <Board
                    tasks={board}
                    projects={allProjects}
                    colourOf={colourOf}
                    filter={scopeProject}
                    onFilter={(p) => {
                      // The pill IS the scope: the composer's chip follows it.
                      leaveChat();
                      setDraftChat(p);
                    }}
                    liveTitles={liveTitles}
                    asking={askingByTask}
                    costs={costs}
                    onAnswerPermission={(id, allow) => void answerPermission(id, allow)}
                    onMove={(title, status) => ipc.boardMove(title, status).then(refresh).catch(() => {})}
                    onOpen={(task) => {
                      setView("chat");
                      openTaskFromSidebar(task);
                    }}
                    onSubtask={(title, index, done) => ipc.boardSubtaskToggle(title, index, done).then(refresh).catch(() => {})}
                  />
                </div>
              ) : isMain && view === "ajustes" ? (
                <div className="view-wide">
                  <Settings initialSection={settingsSection} />
                </div>
              ) : isMain && view === "demandas" ? (
                <div className="view-wide">
                  <div className="chat-title-head" data-tauri-drag-region>
                    <span className="chat-title" data-tauri-drag-region>{t("demands_title")}</span>
                  </div>
                  <Demands
                    demands={demandsOrdered}
                    // A board demand carries the project path; an artifact
                    // one carries its space, which is the project's name.
                    colourOf={(key) => colourOf(key.startsWith("/") ? key : allProjects.find((p) => p.name === key)?.path)}
                    onGo={goToDemand}
                    onDone={(d) => ipc.requestDone(d.id).then(reloadDemands).catch(() => {})}
                    onArchiveStale={archiveStale}
                    onFocus={(d) => void enterFocus(d.title)}
                    onLater={(d) => setLater((old) => (old.includes(d.id) ? old : [...old, d.id]))}
                  />
                </div>
              ) : isMain && view === "criar" ? (
                <div className="view-wide">
                  <div className="chat-title-head" data-tauri-drag-region>
                    <span className="chat-title" data-tauri-drag-region>{t("create_title")}</span>
                  </div>
                  <CreateChat
                    projects={projects}
                    colourOf={colourOf}
                    folders={cliFolders}
                    onPick={startDraftChat}
                    onAddProject={(path) =>
                      ipc
                        .projectAdd(path)
                        .then((p) => {
                          push({ who: "sys", text: t("sys_project_added", { name: p.name, path: p.path }) });
                          refresh();
                          startDraftChat(p);
                        })
                        .catch((err) => push({ who: "sys", text: t("sys_project_err", { e: String(err) }) }))
                    }
                    onImport={() => {
                      setView("chat");
                      setChatPalette(true);
                    }}
                  />
                </div>
              ) : (
              <>
              {/* The thread says what it is: a slim title over the prose,
                  like the Claude Code app — controls stay on the composer. */}
              {!reading && view !== "artefatos" && (
                <div className="chat-title-head" data-tauri-drag-region>
                  {/* A past day of Hark's chat, read back: the title says which. */}
                  {!focusedTask && dayShown && (
                    <span className="chat-title" data-tauri-drag-region>
                      {pastDays.find((d) => d.date === dayShown)?.label ?? dayShown}
                    </span>
                  )}
                  {inicioFocus && (
                    <>
                      <span className="focus-chip" data-tauri-drag-region title={`${t("focus_chip")} ${inicioFocus.title}`}>
                        <span className="proj-dot" />
                        <span className="focus-chip-text">
                          {scope.kind === "chat" && scope.project ? `${scope.project.name} › ` : ""}{inicioFocus.title}
                        </span>
                      </span>
                      <button className="pill-btn" onClick={leaveFocus}>{t("focus_pause")}</button>
                      <button
                        className="pill-btn"
                        onClick={() => {
                          inicioFocusRef.current = null;
                          setInicioFocus(null);
                          setDoor("code");
                        }}
                      >
                        {t("focus_open_full")}
                      </button>
                    </>
                  )}
                  {focusedTask && !inicioFocus && (
                    <>
                      {/* Tauri drags only when the mousedown lands ON an
                          element carrying the attribute: the children that
                          cover the header must carry it too, or the title
                          bar cannot move the window. */}
                      {/* The project before the chat, in its colour: the
                          boundary the sidebar and the composer chip share. */}
                      {scope.kind === "chat" && scope.project && (
                        <>
                          <span className="proj-dot" data-tauri-drag-region />
                          <span className="crumb" data-tauri-drag-region>
                            {scope.project.name} ›
                          </span>
                        </>
                      )}
                      <span className="chat-title" data-tauri-drag-region>
                        {focusedTask.title}
                      </span>
                      <span className="chat-turns" data-tauri-drag-region>
                        {t("n_turns_of", {
                          n: visibleMessages.filter((m) => m.who === "user").length,
                        })}
                      </span>
                    </>
                  )}
                  <span className="chat-head-gap" data-tauri-drag-region />
                  {isMain && (
                    <span className="bell-anchor">
                      <button
                        className={`bell-btn ${notifOpen ? "on" : ""}`}
                        title={t("bell_hint")}
                        aria-label={t("bell_hint")}
                        onClick={() => setNotifOpen((o) => !o)}
                      >
                        <Bell size={14} />
                        {unreadNotifs.length > 0 && <span className="bell-badge">{unreadNotifs.length}</span>}
                      </button>
                      {notifOpen && (
                        <Notifications
                          rows={[...notifRows, ...notifHistory.filter((h) => !notifRows.some((r) => r.id === h.id))]}
                          colourOf={notifColourOf}
                          onGo={goToNotif}
                          onFocus={(n) => {
                            setNotifOpen(false);
                            if (n.target.kind === "chat") void enterFocus(n.target.title);
                          }}
                          onReadAll={() => ipc.notificationsReadAll().then(reloadNotifs).catch(() => {})}
                          onHistory={() => {
                            const oldest = [...notifRows, ...notifHistory].map((n) => n.at).sort()[0];
                            ipc.notificationsHistory(oldest).then((more) => setNotifHistory((old) => [...old, ...more])).catch(() => {});
                          }}
                          onSeen={(ids) => ipc.notificationsRead(ids).then(reloadNotifs).catch(() => {})}
                        />
                      )}
                    </span>
                  )}
                  {/* This bar owns the thread's STATE and its WINDOWS; the
                      composer row owns the message and the voice. The cost
                      used to be a pill here AND a wallet button down there —
                      same number, two places. It is one control now: the
                      number opens the breakdown. */}
                  <span className="usage-anchor">
                  <button
                    className={`chat-spend ${usageOpen ? "on" : ""}`}
                    title={t("usage_pill_title")}
                    onClick={() => setUsageOpen((o) => !o)}
                  >
                    ${(costs[focusedTask?.title ?? ""] ?? 0).toFixed(2)}
                    {/* The context rides in the same pill; the click opens
                        the session panel in the rail, where both facts
                        about this thread live with its outputs. Always
                        present while a chat is focused: vanishing read as
                        "nothing to worry about", not "not measured". */}
                    {focusedTask && (
                      <ContextRing
                        used={shownContext?.pct ?? null}
                        window={shownContext?.window}
                        tokens={shownContext?.tokens}
                        model={liveModel ?? currentModel ?? undefined}
                        unsupported={ringOff}
                      />
                    )}
                  </button>
                  {usageOpen && (
                    <UsagePopover
                      onAll={() => {
                        setUsageOpen(false);
                        openSettings("custos");
                      }}
                      onClose={() => setUsageOpen(false)}
                    />
                  )}
                  </span>
                  {focusedTask?.sessionId && (
                    <span className="share-anchor">
                      <button
                        className={`chat-head-btn ${shareOpen ? "on" : ""}`}
                        title={t("share_title")}
                        onClick={() => setShareOpen((o) => !o)}
                      >
                        <Share2 size={13} />
                      </button>
                      {shareOpen && <SharePopover title={focusedTask.title} rows={shareRows} onClose={() => setShareOpen(false)} />}
                    </span>
                  )}
                  {isMain && scope.kind === "chat" && scope.project && (
                    <button
                      className="chat-head-btn"
                      title={t("detach_window")}
                      onClick={() => {
                        const p = scope.project!;
                        void ipc
                          .openProjectWindow(p.name, p.path, scope.title, scope.sessionId)
                          .catch((err) => push({ who: "sys", text: t("sys_window_err", { e: String(err) }) }));
                      }}
                    >
                      <ExternalLink size={13} />
                    </button>
                  )}
                  {/* The rail's doors, one icon each: one panel shows at a
                      time, the lit icon says which. The session panel's
                      door used to be the cost pill; that pill now opens
                      the usage popover, so the panel gets a door of its
                      own, like Claude Code's right sidebar. */}
                  <button
                    className={`chat-head-btn ${barShown !== "hidden" ? "on" : ""}`}
                    title={barShown !== "hidden" ? t("session_hide") : t("session_btn")}
                    aria-pressed={barShown !== "hidden"}
                    data-session-toggle
                    onClick={toggleSessionBar}
                  >
                    <List size={13} />
                  </button>
                  {/* One door for everything that opens beside the chat:
                      what to open is in the panel's launcher and its "+". */}
                  <button
                    className={`chat-head-btn ${panel.shown ? "on" : ""}`}
                    title={`${panel.shown ? t("panel_hide") : t("panel_show")} · ⌘.`}
                    aria-pressed={panel.shown}
                    onClick={() => setPanel(togglePanel)}
                  >
                    <PanelRight size={13} />
                  </button>
                </div>
              )}
              {isMain && view === "artefatos" ? (
                <Artifacts
                  sel={artSel}
                  onSel={setArtSel}
                  colourOf={colourOf}
                  tick={artTick}
                  onPage={onArtPage}
                  onOpenTask={(title, sessionId) => {
                    setView("chat");
                    void openTaskByTitle(title, sessionId);
                  }}
                  linksOn={artLinksOn}
                  onToggleLinks={() => setArtLinksOn((v) => !v)}
                  recentChats={recentChats}
                  onSendTo={sendPageTo}
                  onTakeTo={takePageTo}
                  onBack={artReturn ? () => setView("chat") : undefined}
                />
              ) : reading ? (
                <Reader
                  sessionId={reading.sessionId}
                  title={reading.title}
                  onClose={() => setReading(null)}
                  onResume={
                    reading.resume &&
                    (() => {
                      const { title, note } = reading.resume!;
                      setReading(null);
                      setPending({
                        kind: "resume-task",
                        title,
                        sessionId: reading.sessionId,
                        instruction: `Continua a tarefa: ${title}.${note ? ` Contexto: ${note}.` : ""}`,
                      });
                    })
                  }
                />
              ) : visibleMessages.length === 0 && isMain && door === "inicio" && !inicioFocus && !dayShown ? (
                // Hoje with no chat yet: the day opens with the brief, not
                // with an invitation to start something (04/11).
                <InicioBrief userName={overview?.user_name ?? ""} demands={demandsOrdered} />
              ) : visibleMessages.length === 0 ? (
                <EmptyProject
                  project={activeProject}
                  board={board}
                  onResume={openTaskFromSidebar}
                  onSpeak={onMic}
                  onSearch={() => sidebarRef.current?.expand()}
                  onBoard={() => ensureRail("board")}
                />
              ) : (
                <>
                <Transcript
                  messages={visibleMessages}
                  catalog={catalog}
                  directivesFor={directivesFor}
                  onAnswerPermission={answerPermission}
                  onOpenPath={openAbsolutePath}
                  onGoto={(title, sessionId) => {
                    setView("chat");
                    void openTaskByTitle(title, sessionId);
                  }}
                  onRunCommand={runInTerminal}
                  onStopShell={stopShell}
                  shellToAgent={!!(focused || focusedTask || draftChat)}
                  optionsOn={!busy && !!(focused || focusedTask) && !turns[threadKey] && pendingPermission?.who !== "permission"}
                  onOption={(text, task) => void sendOption(text, task)}
                  onRecipeStart={recipeStart}
                  onRecipeDrop={(id) => setMessages((old) => old.filter((m) => !(m.who === "recipe" && m.id === id)))}
                  onLoadOlder={
                    focusedTask &&
                    history.current.has(focusedTask.title) &&
                    !historyDone[focusedTask.title]
                      ? loadOlderHistory
                      : undefined
                  }
                  onQueuedNow={queuedNow}
                  onQueuedDrop={queuedDrop}
                  onLiftCap={(taskId) =>
                    ipc
                      .workerLiftCap(taskId)
                      .then(() =>
                        setMessages((old) =>
                          old.map((m) =>
                            m.who === "ceiling" && m.taskId === taskId ? { ...m, lifted: true } : m,
                          ),
                        ),
                      )
                      .catch((err) => push({ who: "sys", text: t("sys_cap_err", { e: String(err) }) }))
                  }
                  onRestartLight={(taskId) =>
                    ipc
                      .workerRestartLight(taskId)
                      .catch((err) => push({ who: "sys", text: t("sys_light_restart_err", { e: String(err) }) }))
                  }
                />
                {inicioFocus && (
                  <Mirror
                    lines={mirrorLines}
                    writing={!!turns[inicioFocus.title]}
                    onOpenFull={() => {
                      inicioFocusRef.current = null;
                      setInicioFocus(null);
                      setDoor("code");
                    }}
                  />
                )}
                </>
              )}
              {/* The artifacts view is documentation: no composer, no turn
                  status, no held banner — those are the chat's. */}
              {view !== "artefatos" && (
              <>
              {turns[focusedTask?.title ?? GENERAL] && (
                <TurnStatus state={turns[focusedTask?.title ?? GENERAL]} />
              )}
              {heldBy && (
                <div className="held">
                  <div className="held-head">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <rect x="3" y="11" width="18" height="11" rx="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                    <div>
                      <b>{t("held_title")}</b>
                      <div className="held-why">
                        {t("held_why", {
                          name: heldBy.name,
                          pid: String(heldBy.pid ?? "?"),
                          since: sinceLabel(heldBy.started_at),
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="held-actions">
                    <button
                      onClick={() => {
                        ensureRail("terminal");
                      }}
                    >
                      {t("held_goto")}
                    </button>
                    <button
                      disabled={!!forkOff}
                      title={forkOff}
                      onClick={() => {
                        setForkDraft({ title: focusedTask?.title ?? "", sessionId: heldBy.session_id });
                        push({ who: "sys", text: t("fork_armed"), task: focusedTask?.title });
                      }}
                    >
                      {t("held_fork")}
                    </button>
                  </div>
                </div>
              )}
              <Composer
                disabled={!!busy || (!!heldBy && !forkDraft)}
                recording={recording}
                placeholder={placeholder}
                projects={projects}
                activeProject={activeProject}
                scope={scope}
                scopeColour={scopeColour}
                onPickScope={isMain ? pickScope : undefined}
                colourOf={colourOf}
                pendingPermissionId={
                  pendingPermission?.who === "permission" ? pendingPermission.requestId : undefined
                }
                onSubmit={submit}
                recipes={recipes}
                shellDir={focusedFolder ?? activeProject?.path}
                onMic={onMic}
                running={!!turns[focusedTask?.title ?? GENERAL]}
                onStop={focused ? () => interruptWorker(focused) : undefined}
                onAnswerPermission={answerPermission}
                trailing={trailingControls}
                banner={
                  focusedRepo || nudgeOffered ? (
                    <>
                      {focusedRepo ? <RepoRuler state={focusedRepo} /> : null}
                      {nudgeOffered ? (
                        <TaskNudge onRegister={() => void createTaskHere(focusedTask?.title ?? "")} onLater={dismissNudge} />
                      ) : null}
                    </>
                  ) : undefined
                }
                prefill={composerPrefill}
                voice={
                  isMain && voice.active ? (
                    <VoiceRound
                      stage={voice.stage}
                      onPick={voice.pick}
                      onTyped={voice.typed}
                      onEscape={voice.escape}
                      loop={voiceLoop}
                      onToggleLoop={toggleVoiceLoop}
                    />
                  ) : undefined
                }
              >
                <ModeSelect
                  value={currentMode}
                  appliesTo={focused ? labelFor(focused) : undefined}
                  windowDefault={defaults.modeInForce}
                  disabled={modeOff}
                  bypassOff={bypassFloorFor(catalog, focusedAgent)}
                  onSelect={selectMode}
                />
                <ModelSelect
                  value={currentModel ?? ""}
                  liveModel={liveModel}
                  tiers={modelPill.tiers}
                  global={defaults.tiers}
                  appliesTo={focused ? labelFor(focused) : undefined}
                  windowDefault={modelDefault}
                  disabled={modelOff ?? modelPill.disabled}
                  onSelect={selectModel}
                  effort={currentEffort ?? ""}
                  onSelectEffort={selectEffort}
                  effortOff={effortOff}
                />
                <WorkerChips
                  liveWorkers={liveWorkers}
                  focused={focused}
                  onToggleFocus={(taskId) => {
                    if (focused === taskId) {
                      leaveChat();
                    } else {
                      setFocused(taskId);
                      const session = overview?.workers.find(
                        (x) => x.task_id === taskId,
                      )?.session_id;
                      const label = labelFor(taskId);
                      setFocusedTask({ title: label, sessionId: session ?? "" });
                      loadedTasks.current.add(label);
                    }
                  }}
                  onStop={stopWorker}
                  onRestartLight={(taskId) =>
                    ipc
                      .workerRestartLight(taskId)
                      .catch((err) => push({ who: "sys", text: t("sys_light_restart_err", { e: String(err) }) }))
                  }
                />
              </Composer>
              {visibleMessages.length === 0 && isMain && door === "inicio" && !inicioFocus && !dayShown && (
                // The glance of the day sits under the composer: the hints
                // and three boxes (need you · to review · stalled).
                <InicioGlance
                  demands={demandsOrdered}
                  colourOf={(key) => colourOf(key.startsWith("/") ? key : allProjects.find((p) => p.name === key)?.path)}
                  onGo={goToDemand}
                  onAll={() => setView("demandas")}
                  onArtifacts={() => setView("artefatos")}
                  onBoard={() => setView("board")}
                  onAsk={(text) => setComposerPrefill({ text, nonce: Date.now() })}
                />
              )}
              </>
              )}
              </>
              )}
            </div>
            {barShown !== "hidden" && (
              <aside className={`session-bar ${barShown}`} style={{ width: BAR_WIDTH }} aria-label={t("frame_session")}>
                {sessionBar()}
              </aside>
            )}
            </div>
          </Panel>
          {(view === "chat" ? panel.shown : view === "artefatos" && artLinksOn) && (
            <>
              <PanelResizeHandle className="rhandle" />
              <Panel defaultSize={42} minSize={20} className="pane">
                {view === "chat" ? sidePanel() : <div className="rail"><div className="rail-slot">{frameArtefatos()}</div></div>}
              </Panel>
            </>
          )}
        </PanelGroup>
      )}

      {chatPalette && (
        <SearchPalette
          tasks={touchedBoard}
          chats={chats}
          projects={allProjects}
          attention={new Set(Object.keys(askingByTask))}
          onOpenTask={openTaskFromSidebar}
          onOpenChat={(chat) => void recoverSession(chat)}
          onOpenProject={startDraftChat}
          onOpenPage={(space, id) => {
            setView("artefatos");
            setArtSel({ space, id });
          }}
          onAction={(id) => {
            if (id === "new-chat") {
              if (activeProject) startDraftChat(activeProject);
              else if (allProjects[0]) startDraftChat(allProjects[0]);
            } else if (id === "board") setView("board");
            else if (id === "artifacts") setView("artefatos");
            else openSettings();
          }}
          initialQuery={paletteQuery}
          onClose={() => {
            setChatPalette(false);
            setPaletteQuery("");
          }}
        />
      )}


      <ReportDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        onNote={(text) => push({ who: "sys", text })}
      />
      <Modals
        pending={pending}
        setPending={setPending}
        focusedTaskTitle={focusedTask?.title}
        onDispatch={(instruction, sessionId, taskTitle) => {
          setReading(null);
          const title = taskTitle ?? focusedTask?.title;
          if (title) reactivateIfDone(title);
          runDispatch(instruction, sessionId);
        }}
        onPickSession={recoverSession}
        onPickTask={(title, sessionId) => openTaskByTitle(title, sessionId)}
        onPickProject={async (path) => {
          const entry = await ipc.projectAdd(path).catch(() => null);
          if (!entry) {
            push({ who: "sys", text: t("sys_project_register_fail", { path }) });
            return;
          }
          push({ who: "sys", text: t("sys_project_added", { name: entry.name, path: entry.path }) });
          say(st("sp_project_added", { t: entry.name }));
          refresh();
          await ipc.openTask(entry.name, entry.path).catch(() => {});
        }}
        onCompactFirst={dispatchCompactFirst}
      />
    </div>
  );
}
