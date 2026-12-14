<div align="center">

<img src="docs/img/icon.png" width="88" alt="Hark">

# Hark

**The open-source cockpit for your coding agents.**

[Install](#install) · [Docs](https://harkharness.web.app/docs/en/) · [Contributing](CONTRIBUTING.md) · [harkharness.web.app](https://harkharness.web.app)

[![latest release](https://img.shields.io/github/v/release/harkharness/hark?label=release&color=7aa2f7)](https://github.com/harkharness/hark/releases/latest)
[![test](https://github.com/harkharness/hark/actions/workflows/test.yml/badge.svg)](https://github.com/harkharness/hark/actions/workflows/test.yml)
![platform](https://img.shields.io/badge/macOS_·_Linux-Apple_Silicon_·_Intel_·_arm64-8b96a8)
[![license](https://img.shields.io/badge/license-MIT_or_Apache--2.0-3dd68c)](#license)

</div>

Hark is a desktop app for the coding-agent CLIs you already pay for — Claude
Code natively; Gemini CLI, Codex and any Agent Client Protocol agent through
one plugin. One window holds every project. Each chat keeps a side panel in
tabs: a terminal, the project's files, a browser and the pages the agents
write. Those pages are documents, decks, designs, motions, spreadsheets,
whiteboards and dashboards you edit, comment on and send back; a board tracks
every task, each card a session; the cost of every chat stays in view. Ask
out loud and hear the answer when you want to, type when you don't.

Hark never calls a model API behind your back. It drives the agent CLIs you
already have installed and authenticated — Claude Code natively, and Gemini CLI,
Codex or any other agent that speaks the
[Agent Client Protocol](https://agentclientprotocol.com) through one plugin — so
every token draws from the subscription you already pay for. No API key, no
second bill, no telemetry, no account.

Hark is open source under MIT or Apache-2.0. This repository holds the source,
the documentation and every release.

## Install

```bash
curl -fsSL https://harkharness.web.app/install.sh | bash
```

That picks the right build for your machine and installs the `hark` CLI into
`~/.local/bin`. On macOS it drops `hark.app` into `/Applications` and clears
the quarantine bit — the app is not code-signed yet, so macOS would otherwise
refuse to open it. On Ubuntu, Debian and their relatives it installs the
`.deb` through `apt`, so the WebKit, GTK and Speech Dispatcher packages come
with it; on any other Linux it puts the AppImage in `~/.local/opt/hark` with a
launcher entry.

Prefer to click? Grab a package from
[the latest release](https://github.com/harkharness/hark/releases/latest):

| File | For |
|---|---|
| `hark-app-aarch64-apple-darwin.dmg` | macOS, Apple Silicon (M1 and newer) |
| `hark-app-x86_64-apple-darwin.dmg` | macOS, Intel |
| `hark-app-x86_64-unknown-linux-gnu.deb` | Ubuntu 22.04+, Debian 12+ and relatives, x86_64 |
| `hark-app-aarch64-unknown-linux-gnu.deb` | the same, on arm64 |
| `hark-app-<target>.AppImage` | any other Linux (needs FUSE 2: `libfuse2`) |
| `hark-cli-<target>.tar.gz` | the headless `hark` CLI on its own |

If you download the `.dmg` by hand, run `xattr -cr /Applications/hark.app` once
before opening it. A `.deb` installs with `sudo apt install ./hark-app-<target>.deb`.

**You need:** macOS 12+ or a Linux desktop (Ubuntu 22.04+ or equivalent, with
PipeWire or PulseAudio for the microphone), at least one supported agent CLI
installed and logged in — the [Claude Code CLI](https://code.claude.com) gets the richest experience;
[Gemini CLI](https://github.com/google-gemini/gemini-cli), Codex
(`@agentclientprotocol/codex-acp`) or any other ACP agent works through the ACP
plugin — and ~500MB of disk for the speech model. The first-run wizard checks
all of it, downloads the model and asks for the microphone once.

Windows is next. On Linux the voice speaks through Speech Dispatcher and the
speech model runs on the CPU; on Apple Silicon it runs on Metal.

### Build from source

You need the Xcode command line tools, Rust (stable; CI pins 1.98.0), Node 22
and npm.

```bash
git clone https://github.com/harkharness/hark && cd hark
npm install
npm run tauri dev                     # the desktop app, with hot reload
cargo build --release -p hark-cli     # the headless CLI
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers the rest: tests, the project layout
and how a release is cut.

## What it looks like

<img src="docs/img/home.png" width="820" alt="The home: every project in the sidebar, a greeting with the day's count, four ways in (resume the latest, speak some work, find a chat, open the board) and the composer">

**One window that is your assistant.** The home greets you with the day:
what to resume, what to say, where the board stands. Behind it, a
persistent chat backed by a long-lived Claude Code session with your full
settings — MCP servers and tools included. It has a name, a personality
file it maintains itself, and it speaks its answers. Cheap questions never
reach it: they are answered from the local index for zero tokens, or by a
bare one-shot ask that costs cents.

<img src="docs/img/task.png" width="820" alt="A chat with its side panel split in two: the transcript with a permission card, a design page in a tab with its three artboards side by side and the palette under them, and the project's files in the lower half">

**Chats that read like Claude Code.** Full session history in the sidebar,
markdown transcripts with folded tool calls and grouped command bursts,
deliverable file cards, a CSV-as-table viewer. Every privileged tool call
renders as an inline permission card you can answer by click, keyboard or
voice. Between the conversation and its panel sits the **session bar** —
environment, context, the MCP connectors the session opened, what it wrote,
the git changes (the diff of every file changed since the last commit, and
"commit the changes" that hands the ask to the chat), the commands it left
running in the background, and what it cost.

**One side panel per chat, in tabs.** A real PTY terminal, the files window
with its editor, a browser in a webview of its own, and every page the
agent wrote: each opens as a tab beside the chat, never instead of it. With
nothing open the panel is a launcher that lists what can open there. It
splits in two, one half above the other, to keep the files over a terminal
or a page over the browser. The tabs belong to the chat: come back to it and
its pages and its open file are still there. In the browser, **Mark** turns
clicks into numbered marks on the page's elements, and *Add to the chat*
puts them in the chat's field as text (the address, each element's name, its
words and the start of its html), with a picture of the page on macOS. You
write the request under it; nothing is sent by itself.

**Two keys, zero tokens.** `Cmd+P` opens the files window with its filter
ready; `Cmd+K` opens *Procurar*, one palette over everything the window
knows — chats, pages, projects, the Claude Code history, a few actions —
with a tab per kind, answered from the local index.

<img src="docs/img/artifacts.png" width="820" alt="The artifacts view: one tree per space on the left, the gallery of a space with a thumbnail per page drawn from the file itself">

**Artifacts: the documentation of this machine.** Pages you and the agents
write, kept as a tree the way a wiki keeps them: one space per project plus a
personal one. Seven kinds: a document (markdown), a deck, a design and a
motion (one HTML file, rendered in an isolated frame with Hark's own pager,
canvas or player), and three the agent writes as JSON and Hark computes — a
**spreadsheet** with formulas, a **whiteboard** of notes, groups, arrows and
a timeline, and a **dashboard** over data that lives on this machine. A
design is walked like a map, and one file can hold several screens: its
artboards sit side by side on the canvas, each under its name. A motion is
scenes on a stage, played like a video by Hark's own player (play, a bar to
drag, a strip of scenes); it moves with css only and downloads as one html
file that plays by itself, or as an MP4 made with the Chrome and the ffmpeg
the machine already has. The gallery shows each page as a thumbnail drawn
from its file. The agent writes a page through a skill Hark installs, the
tree adopts it and remembers which chat it was born in, and "take to…" on a
page carries it into any chat — Hark, the one it was born in, a recent one or
a new one. Plain files under `~/.hark/artifacts`; nothing costs tokens to
browse.

**Recipes: a page made in view.** A recipe is a command that carries its
own script. `/design`, `/slides`, `/doc`, `/sheet` and `/motion` come with
Hark, at the top of the `/` palette in any chat. What the request leaves
open is asked as a small form, a tab opens beside the chat, and the agent
writes the plan first and then one part per write, so the page grows in
front of you. With Claude Code the tab draws each write while it is still
being written, as a preview that saves nothing and runs nothing. The reply
ends with its next steps as buttons. Your own recipes are markdown files in
`~/.hark/recipes/`, one per command.

<img src="docs/img/sheet.png" width="820" alt="A spreadsheet page: a block of cells selected with its range and its sum in the bar, the cells the agent changed since the last accepted version marked in green, undo and accept, and the comments column beside it with one comment answered by hark">

**Edited by hand, reviewed by comment.** Every page is yours to edit in
place. A sheet is edited the way a sheet is: blocks of cells, the arrows, Tab
and Enter, copy and paste that trade with any other sheet, a corner that
fills, undo and redo. Notes, arrows and milestones of a board; the queries of
a dashboard; the words of a deck or a design, double-clicked in the frame; a
deck's slides added, duplicated, moved and removed from its thumbnails. What
the agent changed since you last accepted is marked, with undo and accept;
every edit of yours is a version the page keeps. A comment sits beside the
page, anchored to a cell or a block of them, a note, a slide, a scene, a
piece of the page (the button, the card, the heading) or a mark you drew over
it; write `@hark` in it and the comment becomes a request to the chat the
page was born in, answered when that chat writes the page again.

<img src="docs/img/board.png" width="820" alt="A kanban board where every card is a live agent session">

**A board where the cards are the sessions.** Demands live in columns; each card
carries the session that is doing the work, so "continue the webhook migration"
resumes the right conversation instead of starting a new one. Say it out loud
and Hark shows you the resolved target *before* anything runs.

<img src="docs/img/costs.png" width="700" alt="The costs panel: spend by kind, cache ratio and what was avoided">

**An honest ledger.** Every turn — including the failed ones — lands in a local
spend ledger. USD comes only from the CLI's own numbers, token counts come from
the session logs, and the two are never summed. The panel shows where the money
went, cache hit ratios and your subscription windows.

**A permission floor that does not move.** Commands that touch production —
`kubectl apply`, `terraform apply`, `helm`, force-push, destructive SQL, cloud
deletes, package publishes — are never auto-approved: standing rules are
ignored, the card turns red, and in bypass mode the infra CLIs are blocked
outright.

<sup>Screenshots of the real window in its demo mode (`?demo=`), over invented
projects, sessions and spend. Yours carry your own.</sup>

## Token efficiency by design

Measured against `claude` v2.1.x on a real codebase:

| Path | Cost / turn |
|---|---|
| Lean ask (no tools, no settings, pre-cooked snapshot) | ~$0.009 |
| Default `claude -p` (memory file + MCP + tools) | $0.23+ |
| Worker turn with tools executing | $0.33+ |
| Resumed worker turn (prompt cache warm) | ~$0.001 |
| Lean ask over the Claude ACP adapter (`claude-agent-acp`, haiku) | ~$0.002 |

The architecture assumes tokens are the scarce resource:

- **Three answer layers.** Deterministic questions — the board, running workers,
  today's spend — are answered locally for zero tokens. Phrasing-only questions
  get a light model with ~1k of context. Only real reasoning pays full price.
- **A gate before the expensive path.** A cheap evaluator checks a dispatch
  against its target before a worker burns dollars on the wrong session.
- **Local-first everything.** Session history lives in a SQLite index built
  incrementally from the CLI's own logs. Recalling a chat, searching sessions,
  opening files and reading transcripts never touch a model.
- **Hard ceilings.** Every turn runs under a dollar ceiling (default $5) held
  by Hark itself: it prices the turn's calls as the stream reports them and
  cuts the turn between calls past the ceiling, then says how much, and offers
  to lift it for that chat, restart light, or switch model. On every agent.
- **Model routing.** The tier is chosen from what you actually asked for, not
  from a global default — and said in each agent's own model names, so one
  window default drives a Claude chat and a Gemini chat alike.

## How it is built

Hexagonal (ports and adapters), with a functional core and an imperative shell:

```
crates/hark-core           all logic, no UI
  src/domain/              pure functions and immutable types, no I/O
  src/ports/               traits: Stt, Tts, AgentRunner, SessionStore, SpendLedger…
  src/adapters/            thin shells: sqlite, whisper, cpal, say, pty
crates/hark-agent          the plugin contract: an event vocabulary + a capability sheet
crates/hark-plugin-claude  the Claude Code backend
crates/hark-plugin-acp     every Agent Client Protocol backend
crates/hark-cli            headless driver: hark ask / dispatch / spend
src-tauri + src/           the desktop app (Tauri v2 + React)
```

Domain code is test-driven and runs without a microphone, a database or a
network. The voice pipeline is local: whisper.cpp (Metal) for speech to text,
the system `say` voice for text to speech.

## Documentation

The documentation for people lives on the site, in English, Portuguese
and Spanish, behind two doors:

| | |
|---|---|
| [Use Hark](https://harkharness.web.app/docs/en/) | install, first run, the agents, the window panel by panel, artifacts, the board, costs, voice, configuration, the CLI, troubleshooting, FAQ |
| [Build Hark](https://harkharness.web.app/docs/en/build/contributing/) | contributing, the project layout, the plugin contract, the frontend, testing other agents and OSs, translations, releases |

Those pages are the files under [`docs/site/`](docs/site) in this
repository, one tree per language, and a check on every push keeps the
three in step. The rest of `docs/` is written for agents and
maintainers: [the plugin contract in depth](docs/PLUGIN-CONTRACT.md),
[the visual grammar](docs/CHROME.md), and the measured
[findings](docs/FINDINGS.md) behind the architecture.

## Plugins, and where this is going

Hark is a cockpit, not an agent. The agent is a **plugin** behind a small
contract: an event vocabulary (assistant text, tool calls, permission requests,
turn results with cost) plus a capability sheet the UI degrades against. Two
plugins speak for every agent today:

- **Claude Code**, natively — the `claude` CLI with your full settings, MCP
  servers, memory file and session history on disk.
- **The ACP plugin** — any agent that speaks the Agent Client Protocol:
  Gemini CLI, Codex, Claude Code over ACP, DeepSeek, Kiro, Google Antigravity
  ship as registry lines, and any other ACP agent is one line of config away.

Settings → Plugins is the catalog: what is installed, what each plugin can do,
which build is on your machine against what the ACP registry publishes (with
the update command when yours is behind), and what each agent calls the model
tiers. The cockpit does not thin out when the agent changes: Hark keeps a
history for agents that leave none on disk, prices every turn an agent reports
and shows an honest dash where it does not, applies the same production floor
to every one of them, and hands a thread from one agent to another mid-task
("switch this chat to Gemini") with a local brief. What a plugin cannot do
stays on screen, disabled, with the reason — never hidden.

The contract lives in [`crates/hark-agent`](crates/hark-agent), so anyone can
write a backend for the agent CLI their company allows. That is the whole
thesis: the workflow belongs to the developer, the vendor is a plugin, and the
cost ledger is the one neutral ruler across all of them.

## Privacy

- Hark makes **one network call of its own**: an update check against this
  repository's releases (a plain GET, nothing identifying sent;
  `auto_update = false` turns it off). Updates install only when you click
  restart. Everything else runs through the agent CLI you chose, under your own
  account.
- The speech model runs **locally**; audio never leaves the machine.
- The local index and the spend ledger contain fragments of your prompts and
  session titles. They live in your user data directory and stay there.
- Artifact pages are plain files under `~/.hark/artifacts`, yours to copy,
  version or delete; the share menu only ever writes to this machine.
- No telemetry, no analytics, no account, nothing phones home.

## FAQ

**Does it use my subscription?** Yes — that is the point. Hark shells out to
the agent binaries you already authenticated — `claude`, `gemini`, `codex-acp`
and so on. It has no API key and cannot bill you separately.

**Do I need to change how I work?** No. Hark reads the sessions the CLI already
writes to disk, honours your existing settings, memory file, MCP servers and
skills, and hands the same sessions back. Close Hark and your terminal
workflow is exactly where you left it. Agents that keep no session file get one
written by Hark, so their chats are searchable and resumable inside Hark too.

**Is it free?** Yes. Hark is open source under MIT or Apache-2.0 and costs
nothing beyond the agent subscriptions you already have.

**Where do the pages the agent writes go?** Into the project's own
`docs/hark/` when you moved its pages to the repository, to be versioned
with it; otherwise into `~/.hark/artifacts/<space>/`,
as markdown, html or json files (`.sheet.json`, `.board.json`, `.dash.json`)
you can open with anything. Hark keeps an
`index.json` beside them for the tree order and the origin chat, and
reconciles it with the disk on every read: a file you drop there by hand
becomes a page, a file you delete leaves the tree.

## Contributing

Bug reports, agent registry lines, translations, docs and code are all welcome.
Start with [CONTRIBUTING.md](CONTRIBUTING.md); report vulnerabilities privately
as described in [SECURITY.md](SECURITY.md). Everyone taking part follows the
[code of conduct](CODE_OF_CONDUCT.md).

## Releases

Every tag builds macOS (Apple Silicon and Intel) and Linux (x86_64 and arm64)
and publishes to
[Releases](https://github.com/harkharness/hark/releases). Asset names carry no
version, so `releases/latest/download/<name>` links keep working forever.
Report a problem or ask for something in
[Issues](https://github.com/harkharness/hark/issues).

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT) at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted
for inclusion in Hark by you, as defined in the Apache-2.0 license, shall be
dual licensed as above, without any additional terms or conditions.

<sub>Hark is an independent project, not affiliated with or endorsed by
Anthropic, Google or OpenAI. Claude Code, Gemini CLI and Codex are trademarks
of their respective owners.</sub>
