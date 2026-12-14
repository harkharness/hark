# Frontend architecture

React 18 + TypeScript + Vite, functional components only. The layout
mirrors the Rust side's philosophy: pure rendering at the edges, state and
side effects concentrated in one orchestrator.

```
src/
  main.tsx            entry point: the main window (every project), a
                      detached project window (?project=), or the HUD
  Hud.tsx             the floating voice HUD window: the face of one voice
                      round (useVoiceRound) when the main window is not
                      in front
  App.tsx             THE orchestrator: all state, all flows, the layout;
                      the same component is the main window and a
                      detached project window (`forcedProject`)
  types.ts            shared types (mirror of the Rust command payloads)
  styles.css          single stylesheet, CSS variables for the palette
  lib/
    ipc.ts            typed wrappers for every Tauri command (the ONLY
                      place `invoke` is called); the seam routes to the
                      demo's fixtures under `?demo=`
    events.ts         the ONLY place `listen`/`emit` come from: Tauri, or
                      the demo's local bus under `?demo=`
    demo.ts           demo mode: invented projects, chats, pages, spend
                      and a script per scene, for the screenshots
    format.ts         pure formatting helpers (model names, directive chips)
    scope.ts          the scope chip (all / project / chat / page), pure
    artifacts.ts      the documentation tree flattened for painting, pure
    outputs.ts        the files a thread produced, from its tool calls
    diff.ts           the diff panel's rules: seen per file, totals, paths
    search.ts         "Procurar": the index of everything, sections, kinds
    board.ts          the board's derived state (columns, idle, attention)
    export.ts         a chat as markdown, a page as one html file (share)
    voice.ts          a voice round's words: confirm speed, target label
    transcript.ts     whether a log line read back is one the thread shows
    settle.ts         keepIfSame: a poll that says nothing new returns the
                      old reference, so React does not render
    filesTree.ts      the files window's tree, open tabs and filter, pure
    highlight.ts      highlight.js core + grammars for the file viewer
  hooks/
    useHarkEvents.ts   the single subscription to backend events
    useVoiceRound.ts   one voice round (hear → plan → confirm → execute),
                       the HUD's state machine lifted so the composer runs
                       it in place; no rendering
  components/         pure presentation, state comes in via props
    Sidebar.tsx       chats grouped by project (+ add/remove projects)
    Transcript.tsx    the visible thread (markdown, tool calls, permissions)
    Composer.tsx      textarea, @file autocomplete, paste, y/n shortcuts
    WorkerChips.tsx   live worker chips row
    FileViewer.tsx    local file view/edit panel (zero tokens)
    FilesWindow.tsx   the files tab of the side panel: tree, tabs, editor
    FilesPanel.tsx    (FilesPanel/FilesEditor/FileTree are its parts)
    ShellTerminal.tsx the PTY terminal (xterm) and TerminalPane, its frame
    PanelStrip.tsx    the side panel's strip of tabs, its "+" and the
                      launcher an empty panel shows (lib/panelTabs.ts is
                      the model: one chat's tabs, pure). The panel splits
                      in two halves (`split` in the model: the tabs that
                      live below, the one shown there, the ratio); App
                      places each slot in a half by a class and never
                      moves it to another parent, so a shell keeps its
                      screen. `?demo=split` shows it.
    PanelFrame.tsx    a framed column with a title bar (the Links of the
                      artifacts view; the chat's panels are tabs now)
    TurnStatus.tsx    the clock under the composer while a turn runs
    Meter.tsx         the subscription rings and the ledger pill
    SearchPalette.tsx "Procurar" (Cmd+K): chats, pages, projects, history
                      and actions, with a tab per kind; lib/search.ts rules
    Board.tsx         kanban tab
    VoiceRound.tsx    the rows of a voice round (stages), shared by the
                      HUD window and the composer's voice strip
    SharePopover.tsx  share on a chat or a page: local rows, honest footer
    DiffPanel.tsx     the workspace diff: changed files, one open, seen ticks
    BrowserPanel.tsx  the browser's bar; the page is a child webview the
                      panel keeps glued to its body (browser_* commands).
                      Marking: the shell runs Hark's marker in the page
                      and reads the marks back through a guard
                      (domain::browser_marks, browser_mark.js beside it);
                      lib/browserMarks.ts makes them the chat's draft,
                      and lib/browserShot.ts reads the picture of the
                      page the shell hands over (domain::browser_shot)
    Artifacts.tsx     the documentation tree, a space's home, the open page
                      (html in a sandboxed frame) and the Links rail panel
    PageBar.tsx       a page's one-row bar (the name is a menu) and the
                      palette floating under it (tools, comments, Talk)
    CanvasView.tsx    a design's canvas: drag, scroll, pinch, artboards
                      side by side or one alone (lib/canvasView.ts is the
                      gestures as arithmetic, lib/artboards.ts finds the
                      marked sections; both pure)
    RecipeCard.tsx    a recipe's questions, answered before the agent
                      spends (lib/recipes.ts reads the call; the script
                      itself is added in Rust, domain::recipes)
    MakingPane.tsx    the tab a recipe opens before its page exists
                      (lib/panelTabs.ts `landed` turns it into the page,
                      lib/presence.ts says what the agent is doing,
                      lib/options.ts reads a reply's options: a guard)
    SheetView.tsx     the sheet's grid, edited as a sheet: the block,
                      the keys, the clipboard, the fill and move handles
                      and one's own undo (lib/sheetGrid.ts holds the
                      pure part; the edits themselves are ops of
                      domain::sheet, computed in Rust)
    MotionView.tsx    plays a motion page: the stage, the bar (play,
                      back to the start, repeat, the time, the seek) and
                      the strip of scenes. The clock runs in the frame
                      (MOTION_RUNTIME in lib/artifactView.ts) and the
                      view only draws what the frame reports; it hears
                      its own frame alone and reads the numbers as
                      numbers. lib/motion.ts is the pure half: the
                      scenes of a page, the timeline, the clock, and the
                      exported file with its own small player. "Download
                      MP4" only asks and listens: the film is made in
                      the shell (domain::motion_film is what the browser
                      and ffmpeg are told, app::motion_film the run,
                      adapters::film_tools the programs), from the page
                      on disk, and lib/motionFilm.ts says which program
                      is missing and reads the `hark-film` progress
    DraftPreview.tsx  a page while the agent is still writing it (the
                      `page_draft` event, Claude Code only): the text so
                      far under a bar that says it is not the page yet.
                      Html goes into two frames with an empty `sandbox`,
                      the new text loaded behind and brought to the
                      front when ready, so the frames stay and only the
                      document is replaced; markdown is drawn as text
                      whose links do nothing. Shown by MakingPane and,
                      over a page that is being written again, by
                      ArtifactPane (`useHeldDraft` keeps it until the
                      page is read again). lib/pageDraft.ts is the pure
                      part: which files show half written, the drafts a
                      chat holds, the html cut before a half tag. A
                      guard: it saves nothing and calls nothing
    PieceLayer.tsx    picks an element of an html page: asks the page's
                      frame what is under the pointer and where a
                      comment's piece is now (lib/piece.ts reads the
                      answers: a guard; the frame's side is PICK_RUNTIME
                      in lib/artifactView.ts)
    DeckStrip.tsx     a deck's thumbnails, and its slides changed by
                      hand: a menu per slide, a plus, a drag with a line
                      where it lands (lib/deckEdit.ts rewrites the file's
                      text, only the moved or copied section, and returns
                      null rather than guess; DeckViewer in Artifacts.tsx
                      writes it as one version)
    SessionPanel.tsx  the rail's session panel: environment, context,
                      outputs, costs
    Reader.tsx        read-only session history
    Modals.tsx        confirm/choice/resume/summary dialogs
    Markdown.tsx      react-markdown + remark-gfm + rehype-highlight
    ToolCall.tsx      per-tool payload rendering (Bash → shell block, …)
```

See `docs/CHROME.md` for the visual grammar — tokens, elevation,
dividers, panel headers, the overlay title bar, and the cascade traps
that made several of them look like design decisions when they were not.

## Rules

1. **Components never call `invoke`.** Everything goes through `lib/ipc.ts`,
   so command names/payloads have one home. (Exceptions: none. Composer and
   SearchPalette import ipc for file/page search, which is still ipc.)
2. **State lives in App.** Components receive data + callbacks. If a
   component needs its own transient UI state (open menu, draft text),
   that's fine — anything another component reads must live in App.
3. **Threads are keyed by task LABEL** (`Msg.task`), not task_id, because
   the transcript survives worker restarts and the label is stable. The
   worker's label and the chat's title can differ (a chat titled after
   its first prompt), so a turn's end also clears the clock of every chat
   on that session, found by session id. A line read back from the
   session file (the mirror, a catch-up) goes through `push(msg,
   {replay: true})`, which drops it when the thread already shows it
   (`lib/transcript.ts`): the live events and the file describe the same
   turn, and it must appear once.
4. **Backend events arrive only via `useHarkEvents`.** New event kinds get a
   branch there and a variant in `types.ts` (`HarkEvent`). `listen` and
   `emit` are imported from `lib/events.ts`, never from the Tauri API.
5. **Panels**: `react-resizable-panels` v2 (`PanelGroup/Panel/
   PanelResizeHandle`), layout persisted via `autoSaveId`. Sidebar
   collapses with Cmd+B; Cmd+P opens the files window with its filter
   focused; Cmd+K opens "Procurar".
6. **Zero-token features** (file viewer, quick open, board actions, task
   commands) must never spawn a `claude` process. If a feature costs money
   it goes through the gate/router flows in App.
7. **The window runs under a CSP** (`src-tauri/tauri.conf.json`): scripts
   only from the bundle, styles inline allowed (the components set them),
   images from the bundle, `data:`/`blob:` and https, connections to the
   Tauri IPC and the Vite dev server only. Anything that needs more must
   earn its directive there, not relax the policy. Artifact HTML renders
   in an `<iframe sandbox>` that inherits this policy and adds no origin.
   Inheriting it means no inline script runs in a page's frame, Hark's
   included, so `script-src` names each of Hark's frame scripts (the
   deck's pager, the in-place editor, the wheel, the piece picker, the
   motion player) by
   the hash of its text. `lib/frameCsp.test.ts` fails when one of them
   changes and prints the list the policy needs. `tauri dev` loads the
   window from Vite with no policy at all: a frame script that works
   there proves nothing about a release, the test does.

## Demo mode: the real window, invented data

`npm run dev`, then `http://localhost:1420/?demo=<scene>` in any browser:
every Tauri command is answered from `lib/demo.ts` and every event comes
from the scene's script, so the window runs with no backend at all. The
scenes are `home` (Hark's chat with a voice round over the composer),
`inicio` (the same day with no chat yet: Hoje opens with the brief),
`task` (a chat with a permission card and the rail), `page` (a design in
a tab beside the chat), `recipe` (a chat with nothing pending: type
`/design …`, then `harkDemo.play()` in the console plays the agent's
side, skeleton first, the page showing while it is written), `board`, `docs` (a page open in the artifacts
view) and `costs`. The README's and
the site's screenshots are taken here, at 1440×900 and 2× — nothing on
them is a real project, session or name. `demo.test.ts` fails when a
command the seam knows has no answer, so a new command lands in the demo
the day it lands in `ipc.ts`.

## Adding a Tauri command

1. Implement in `src-tauri/src/lib.rs`, register in `invoke_handler`.
2. Add a typed wrapper in `src/lib/ipc.ts`.
3. Add/extend payload types in `src/types.ts` (keep field names snake_case
   as serialized by serde).

## Rendering cost: polls and the transcript

Measured 13/09 with the app idle and unfocused: WebContent CPU jumping
`0.0 → 14.7 → 0.1 → 13.6` in a 2.5s cycle, and a long thread freezing for
seconds on hover. Two causes, both structural:

1. **A poll that says nothing new must not wake React.** `setOwners(list)`
   with a fresh array from IPC is a state change every tick, and App is
   the root of the window — the whole tree re-rendered every 2.5s. Every
   poll sets state through `keepIfSame` (`lib/settle.ts`), which returns
   the OLD reference when the payload is structurally equal, so React
   bails out. A new poll follows the same rule, no exceptions.
2. **The transcript re-renders rows, not the thread.** Each row is a
   `memo` component keyed on the message's identity (`push` appends;
   `setMessages(old.map(...))` keeps untouched messages `===`), and
   `Markdown` is `memo` too — a parse plus a highlight per message per
   render was the cost. App hands the transcript inline lambdas and plain
   function declarations (a new identity per render), so Transcript wraps
   them in `useLatest` before they reach a row. `Transcript.test.tsx`
   pins both: a parent re-render with the same thread runs zero markdown;
   appending a reply renders exactly one.

The Rust side of the same bug: `session_owners` cached the `claude agents
--json` listing for 1.2s against a 2.5s poll, so every tick missed and
spawned a process (0.4s of wall clock each). The TTL now equals one poll
period, and the poll is 3s.
