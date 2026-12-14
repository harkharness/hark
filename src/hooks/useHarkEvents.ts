// The single subscription point for backend events. Workers stream rich
// events ("hark") and permission requests ("hark-permission"); this hook
// translates them into transcript messages and worker-chip state.

import { useRef, useEffect } from "react";
import { createTurnSpeech } from "../lib/turnSpeech";
import { listen } from "../lib/events";
import * as ipc from "../lib/ipc";
import { st, t } from "../lib/i18n";
import { costLabel, isAuthError } from "../lib/format";
import type { LiveWorker, Msg, PermissionAsk, HarkEvent } from "../types";

type Handlers = {
  labelFor: (taskId: string) => string;
  push: (m: Msg) => void;
  setMessages: React.Dispatch<React.SetStateAction<Msg[]>>;
  setLiveWorkers: React.Dispatch<React.SetStateAction<Record<string, LiveWorker>>>;
  onWorkerExit: (taskId: string, reason?: string | null) => void;
  onSessionStarted: (taskId: string, sessionId: string, mcpServers?: import("../types").McpServer[]) => void;
  /** A command left running in the background, and its end. */
  onBackgroundStarted?: (taskId: string, description: string, command: string) => void;
  onBackgroundDone?: (taskId: string, status: string, summary: string) => void;
  /** A chat was named (here or in another window): re-read the rows. */
  onChatRenamed?: (sessionId: string, title: string) => void;
  /** Raw per-thread feed (the task's own "terminal"). */
  pushRaw: (label: string, line: string) => void;
  /** Window-accumulated spend, per thread label. */
  addCost: (label: string, usd: number) => void;
  /** TTS started/stopped (drives the voice orb). */
  onSpeaking: (on: boolean) => void;
  /** What the ONE microphone is doing, whoever asked for it. The mic
   *  button and the orb live in these windows but the capture runs in the
   *  HUD, so without this they never lit up at all. */
  onMicPhase?: (phase: "capturing" | "transcribing" | "idle") => void;
  /** What a running turn is doing right now, from real stream events:
   *  prose arriving, a tool starting, a tool finishing. The thread comes
   *  first — the status belongs to one chat, and several can run. */
  onTurnActivity?: (
    thread: string,
    phase: "thinking" | "writing" | "calling" | "tool",
    detail?: string,
    chars?: number,
  ) => void;
  /** The running turn's estimated spend moved (dollars null = unpriced). */
  onTurnSpend?: (thread: string, usd: number | null) => void;
  /** Subscription window signal from the newest turn. */
  onRateLimit: (state: import("../types").RateLimitState) => void;
  /** Global hotkey pressed (mother window only receives this). */
  onHotkeyMic?: () => void;
  /** Another window asked the mother to show a tab (board/custos). */
  onMainTab?: (tab: string) => void;
  /** The native menu asked for the bug report dialog. */
  onOpenReport?: () => void;
  /** The global board asked this project window to open a task's chat. */
  onFocusTask?: (title: string, sessionId?: string | null) => void;
  /** A project is put on screen with no task: a fresh chat there. */
  onFocusProject?: (project: import("../types").Project) => void;
  /** An agent wrote an artifact page: whoever shows the tree re-reads it. */
  onArtifactWritten?: (space: string, id: string, taskId?: string | null, path?: string | null) => void;
  /** A page is being written: its text so far, to show and nothing else. */
  onPageDraft?: (taskId: string, draft: import("../lib/pageDraft").PageDraft) => void;
  /** A request was added or done: the list of the day changed. */
  onDemandsChanged?: () => void;
  /** "Foca no billing" / "volta" spoken: the main window moves the focus. */
  onAttention?: (attention: import("../types").Attention) => void;
  /** Whether a finished turn may be said aloud right now (domain::notifications::may_speak). */
  maySpeak?: (label: string) => boolean;
  /** A new row behind the bell; and the bell's list changed (read marks). */
  onNotification?: (n: import("../types").Notification) => void;
  onNotificationsChanged?: () => void;
  /** A `hark://` link asked for a page. */
  onOpenPage?: (space: string, id: string) => void;
  /** A `hark://chat` link the board could not place. */
  onDeepLinkUnknown?: (url: string) => void;
  /** The hotkey while this window is in front: the composer listens. */
  onHudListen?: () => void;
  /** The voice HUD executed something (the mother records the feed). */
  onVoiceAction?: (utterance: string, target?: string | null, status?: string) => void;
  /** A spoken turn echoed into the mother's unified thread. */
  onChatEcho?: (
    question: string,
    reply:
      | { fala: string; detalhes?: string; itens?: string[]; cost_usd?: number; model?: string }
      | undefined,
    work: boolean,
  ) => void;
  /** Spoken "sempre pode" — record the standing allow rule. */
  onAllowRule?: (label: string, tool: string) => void;
  /** A held message changed state: `undefined` means it finally went out
   *  and the bubble goes back to being an ordinary message. */
  onQueued?: (msgId: string, queued?: { state: "waiting" | "failed"; why?: string }) => void;
  /** A worker finished a turn (the mother updates its feed row and, for
   *  the hark chat, its session cost/context header). */
  onWorkerTurn?: (
    label: string,
    isError: boolean,
    taskId?: string,
    contextPct?: number | null,
    costUsd?: number,
    sessionId?: string | null,
    errorCode?: string | null,
    model?: string | null,
    /** Registry id of the agent that produced the turn. */
    agent?: string | null,
  ) => void;
  /**
   * Whether THIS window announces events out loud (turn done, permission
   * asked). Exactly one window may announce — the mother — otherwise every
   * open window speaks the same news and the voice stutters in chorus.
   */
  announce?: boolean;
  /** Override WHAT a finished turn says (the hark chat speaks its actual
   *  reply, not "task done"). Return null/undefined for the default. */
  turnSpeech?: (
    taskId: string,
    text: string,
    isError: boolean,
    label: string,
  ) => string | null | undefined;
  /** Chats whose turn is spoken the moment it ends: a conversation with
   *  Hark itself. Every other chat's news waits for the chat to go quiet
   *  (`lib/turnSpeech`), so parallel agents landing are one sentence. */
  speaksAtOnce?: (taskId: string) => boolean;
  /**
   * Standing "sempre permitir" rules: return true to auto-approve this
   * ask without interrupting anyone (the card lands already decided).
   */
  autoAllow?: (ask: PermissionAsk) => boolean;
  speakRef: React.RefObject<boolean>;
  refresh: () => void;
};

const ts = () => new Date().toTimeString().slice(0, 8);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function useHarkEvents(h: Handlers) {
  // One per window, across re-subscriptions: what is held must survive
  // the effect below running again.
  const speech = useRef<ReturnType<typeof createTurnSpeech> | null>(null);
  if (!speech.current) speech.current = createTurnSpeech((text) => void ipc.speak(text).catch(() => {}));
  const held = speech.current;
  useEffect(() => {
    const un1 = listen<HarkEvent>("hark", (e) => {
      const ev = e.payload;
      // The chat is at work again: whatever it was about to say is old.
      if (ev.kind === "assistant_text" || ev.kind === "worker" || ev.kind === "tool_result" || ev.kind === "phase") {
        held.activity(ev.task_id);
      }
      if (ev.kind === "assistant_text") {
        h.onTurnActivity?.(h.labelFor(ev.task_id), "writing", undefined, ev.text.length);
        h.push({ who: "hark", text: ev.text, task: h.labelFor(ev.task_id) });
        h.pushRaw(h.labelFor(ev.task_id), `${ts()} ${clip(ev.text, 400)}`);
      } else if (ev.kind === "worker") {
        h.onTurnActivity?.(h.labelFor(ev.task_id), "tool", ev.name);
        h.push({ who: "tool", name: ev.name, input: ev.input, task: h.labelFor(ev.task_id) });
        h.pushRaw(h.labelFor(ev.task_id), `${ts()} ⚙ ${ev.name} ${clip(ev.input, 400)}`);
      } else if (ev.kind === "tool_result") {
        // The tool answered; the model is thinking about it again.
        h.onTurnActivity?.(h.labelFor(ev.task_id), "thinking");
        h.push({
          who: "output",
          content: ev.content,
          error: ev.is_error,
          task: h.labelFor(ev.task_id),
        });
        h.pushRaw(
          h.labelFor(ev.task_id),
          `${ts()} ${ev.is_error ? "✗" : "✓"} ${clip(ev.content, 400)}`,
        );
      } else if (ev.kind === "worker_turn") {
        const label = h.labelFor(ev.task_id);
        // An auth failure ships its own remedy as a runnable block: the
        // ▶ on the fence opens the terminal pane and runs it (26/08 —
        // prose telling the user what to type helped nobody).
        const fence = "```";
        const authFail =
          ev.error_code === "agent_auth" || (ev.is_error && isAuthError(ev.text));
        // The remedy is the AGENT's: the registry's login hint rides on
        // the event (gemini → `gemini`, kiro → `kiro-cli login`); claude's
        // is the historical default.
        const loginFix = ev.login_hint ?? "claude /login";
        // A failure is never silent: a budget stop has no text of its own
        // (the window used to show nothing and only say "falhou"), so it
        // says which ceiling stopped it and where that lives. A turn Hark
        // cut itself gets a card with the numbers and the ways on.
        const ceilingCut =
          ev.error_code === "budget" && ev.spent_usd != null && ev.budget_usd != null;
        const turnText = ceilingCut
          ? ""
          : authFail
            ? `${ev.text}\n\n${t("auth_fix")}\n\n${fence}bash\n${loginFix}\n${fence}`
            : ev.error_code === "budget"
              ? t("budget_hit", { usd: ev.budget_usd != null ? ` ($${ev.budget_usd})` : "" })
              : ev.is_error && !ev.text.trim()
                ? t("turn_failed_silent")
                : ev.text;
        if (ceilingCut) {
          h.push({
            who: "ceiling",
            taskId: ev.task_id,
            spent: ev.spent_usd!,
            cap: ev.budget_usd!,
            task: label,
          });
        }
        h.pushRaw(
          label,
          `${ts()} ── turno ${ev.is_error ? "FALHOU " : ""}${ev.model ?? ""} ${costLabel(ev.cost_usd)}`,
        );
        // The CLI reports an interrupted turn as an error (measured —
        // docs/FINDINGS.md). The shell already strips is_error for it;
        // this says out loud that the turn ended because it was asked to,
        // so a half-finished answer does not read as a crash.
        if (ev.stopped) {
          h.push({ who: "sys", text: "⏹ parado — a conversa continua", task: label });
        }
        if (ev.cost_usd) h.addCost(label, ev.cost_usd);
        // The final assistant_text often equals the result: don't show twice.
        h.setMessages((old) => {
          // A compaction turn was already folded away on arrival; matching
          // it here too keeps the summary from being pasted a second time.
          const lastHark = [...old]
            .reverse()
            .find((m) => (m.who === "hark" || m.who === "compact") && m.task === label);
          if (lastHark && "text" in lastHark && lastHark.text === turnText) {
            if (lastHark.who === "compact") return old;
            return old.map((m) =>
              m === lastHark
                ? { ...m, cost: ev.cost_usd, model: ev.model, agent: ev.agent, usage: ev.usage }
                : m,
            );
          }
          // A turn with no prose (tools only, or stopped before a word):
          // an empty bubble says nothing, so none is added.
          if (!turnText.trim()) return old;
          return [
            ...old,
            {
              who: "hark",
              text: turnText,
              cost: ev.cost_usd,
              model: ev.model,
              agent: ev.agent,
              usage: ev.usage,
              task: label,
            },
          ];
        });
        h.setLiveWorkers((old) =>
          old[ev.task_id]
            ? {
                ...old,
                [ev.task_id]: {
                  ...old[ev.task_id],
                  status: "turn_done",
                  context_pct: ev.context_pct ?? old[ev.task_id].context_pct,
                  context_window: ev.context_window ?? old[ev.task_id].context_window,
                  model: ev.model ?? old[ev.task_id].model,
                  agent: ev.agent ?? old[ev.task_id].agent,
                },
              }
            : old,
        );
        h.onWorkerTurn?.(
          ev.label ?? label,
          ev.is_error,
          ev.task_id,
          ev.context_pct,
          ev.cost_usd,
          ev.session_id,
          authFail ? "agent_auth" : ev.error_code,
          ev.model,
          ev.agent,
        );
        if (h.announce && h.speakRef.current && (h.maySpeak?.(ev.label ?? label) ?? true)) {
          const spoken = ev.label ?? label;
          const custom = h.turnSpeech?.(ev.task_id, ev.text, ev.is_error, spoken);
          const words =
            custom ??
            (ev.is_error ? st("sp_turn_failed", { t: spoken }) : st("sp_turn_done", { t: spoken }));
          if (h.speaksAtOnce?.(ev.task_id)) ipc.speak(words).catch(() => {});
          else held.turnDone(ev.task_id, words);
        }
        h.refresh();
      } else if (ev.kind === "worker_spend") {
        h.onTurnSpend?.(h.labelFor(ev.task_id), ev.cost_usd ?? null);
      } else if (ev.kind === "phase") {
        // "requesting" and "thinking" are both waiting as far as the user
        // is concerned; the status line escalates its wording by elapsed.
        h.onTurnActivity?.(
          h.labelFor(ev.task_id),
          ev.phase === "writing" || ev.phase === "calling" ? ev.phase : "thinking",
        );
      } else if (ev.kind === "worker_exit") {
        // The reason travels with the event now; "encerrado" alone left
        // the user staring at a dead chat with nothing to act on.
        const why =
          ev.reason ??
          (ev.exit_code != null && ev.exit_code !== 0 ? `exit ${ev.exit_code}` : null);
        h.push({
          who: "sys",
          text: t("sys_worker_exit", { t: h.labelFor(ev.task_id), why: why ? ` — ${why}` : "" }),
          task: h.labelFor(ev.task_id),
        });
        h.onWorkerExit(ev.task_id, ev.reason);
        h.refresh();
      } else if (ev.kind === "session_started") {
        h.onSessionStarted(ev.task_id, ev.session_id, ev.mcp_servers ?? []);
        h.refresh();
      } else if (ev.kind === "background_started") {
        held.backgroundStarted(ev.task_id);
        h.onBackgroundStarted?.(ev.task_id, ev.description, ev.command);
      } else if (ev.kind === "background_done") {
        held.backgroundDone(ev.task_id);
        h.onBackgroundDone?.(ev.task_id, ev.status, ev.summary);
      } else if (ev.kind === "chat_renamed") {
        h.onChatRenamed?.(ev.session_id, ev.title);
        h.refresh();
      } else if (ev.kind === "speaking") {
        h.onSpeaking(ev.on);
      } else if (ev.kind === "mic") {
        // The words-so-far ride the same event; the phase did not change.
        if (ev.phase !== "partial") h.onMicPhase?.(ev.phase);
      } else if (ev.kind === "hotkey_mic") {
        h.onHotkeyMic?.();
      } else if (ev.kind === "open_report") {
        h.onOpenReport?.();
      } else if (ev.kind === "main_tab") {
        h.onMainTab?.(ev.tab);
      } else if (ev.kind === "focus_task") {
        h.onFocusTask?.(ev.title, ev.session_id);
      } else if (ev.kind === "focus_project") {
        h.onFocusProject?.(ev.project);
      } else if (ev.kind === "artifact_written") {
        h.onArtifactWritten?.(ev.space, ev.id, ev.task_id, ev.path);
      } else if (ev.kind === "page_draft") {
        h.onPageDraft?.(ev.task_id, { space: ev.space, path: ev.path, text: ev.text, done: ev.done });
      } else if (ev.kind === "demands_changed") {
        h.onDemandsChanged?.();
      } else if (ev.kind === "notification") {
        h.onNotification?.(ev.notification);
      } else if (ev.kind === "attention") {
        h.onAttention?.(ev.attention);
      } else if (ev.kind === "notifications_changed") {
        h.onNotificationsChanged?.();
      } else if (ev.kind === "open_page") {
        h.onOpenPage?.(ev.space, ev.id);
      } else if (ev.kind === "deep_link_unknown") {
        h.onDeepLinkUnknown?.(ev.url);
      } else if (ev.kind === "hud_listen") {
        h.onHudListen?.();
      } else if (ev.kind === "voice_action") {
        h.onVoiceAction?.(ev.utterance, ev.target, ev.status);
        h.refresh();
      } else if (ev.kind === "chat_echo") {
        h.onChatEcho?.(ev.question, ev.reply, ev.work);
      } else if (ev.kind === "allow_rule") {
        h.onAllowRule?.(ev.label, ev.tool);
      } else if (ev.kind === "permission_decided") {
        // Someone answered (click, keys, voice, the HUD): every window's
        // copy of the card resolves — no stale "aguardando" anywhere.
        h.setMessages((old) =>
          old.map((m) =>
            m.who === "permission" && m.requestId === ev.request_id && !m.decision
              ? { ...m, decision: ev.allow ? "allow" : "deny" }
              : m,
          ),
        );
      } else if (ev.kind === "config_changed") {
        // Settings saved somewhere: theme/mode/ceilings re-read via refresh.
        h.refresh();
      } else if (ev.kind === "rate_limit") {
        h.onRateLimit({
          status: ev.status,
          resets_at: ev.resets_at,
          limit_kind: ev.limit_kind,
        });
      } else if (ev.kind === "queued_sent") {
        h.onQueued?.(ev.id, undefined);
      } else if (ev.kind === "queued_failed") {
        h.onQueued?.(ev.id, { state: "failed", why: ev.why });
      } else if (ev.kind === "status") {
        h.push({ who: "sys", text: ev.text });
      }
    });

    // Permission requests land INLINE in the thread, never as a blocking
    // modal: other workers must keep streaming while one waits.
    const un2 = listen<PermissionAsk>("hark-permission", (e) => {
      const ask = e.payload;
      const thread = h.labelFor(ask.task_id);
      // A standing "sempre permitir" rule answers on the spot: the card
      // shows up already decided and nobody is interrupted. NEVER for a
      // production-gated ask — that one always reaches a human.
      if (!ask.prod_risk && h.autoAllow?.(ask)) {
        h.push({
          who: "permission",
          requestId: ask.request_id,
          tool: ask.tool_name,
          input: ask.input,
          decision: "allow",
          auto: true,
          task: thread,
        });
        h.pushRaw(thread, `${ts()} 🔐 ${ask.tool_name} auto-permitido (regra da task)`);
        ipc.approve(ask.request_id, true).catch(() => {});
        return;
      }
      h.push({
        who: "permission",
        requestId: ask.request_id,
        tool: ask.tool_name,
        input: ask.input,
        prodRisk: ask.prod_risk,
        label: ask.label,
        task: thread,
      });
      h.pushRaw(thread, `${ts()} 🔐 ${ask.tool_name} aguardando decisão`);
      h.setLiveWorkers((old) =>
        old[ask.task_id]
          ? { ...old, [ask.task_id]: { ...old[ask.task_id], status: "awaiting" } }
          : old,
      );
      if (h.announce && h.speakRef.current)
        ipc.speak(
          ask.label
            ? st("sp_perm_ask", { tool: ask.tool_name, t: ask.label })
            : st("sp_perm_ask_bare", { tool: ask.tool_name }),
        ).catch(() => {});
    });

    return () => {
      un1.then((f) => f());
      un2.then((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
