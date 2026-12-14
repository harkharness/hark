# Security

## Reporting a vulnerability

Report privately through GitHub: **Security → Report a vulnerability** on this
repository. Please do not open a public issue. You will get a first answer
within a few days, and credit in the release notes if you want it.

Only the latest release is supported. Hark updates itself with signed updates,
so fixes ship as new releases.

## What a bug report contains

"Report a problem" never sends anything by itself: it opens a GitHub issue
form in your browser, under your account, for you to review. Diagnostics
ride along only when you tick the box, and they are scrubbed before you
see them: home directories, tokens, e-mails and URL credentials are
removed, agents' `env` values are masked, and the app log they come from
holds event kinds and error classes, not prompts, replies or tool outputs.
The issue is public; the dialog shows the exact text first. If you find
something in a report that should not have been there, tell us through the
vulnerability channel above.

## What Hark defends against

Hark drives agent CLIs on your machine with your permissions, so its threat
model starts from two facts:

- **Agent output is untrusted.** A repository can prompt-inject an agent into
  printing anything. Links in transcripts open only web URLs and documents,
  never executables, bundles or other schemes. Code blocks cannot close the
  fence they are shown in. "Insert in terminal" never runs what it inserts.
  Nothing an agent says is spoken as a command-line argument.
- **Repositories are untrusted until you trust them.** `claude -p` skips
  Claude Code's folder-trust dialog, so for Claude Code sessions Hark does not
  load a folder's own hooks, allow rules, env or MCP servers until you have
  trusted that folder in `claude` — and says so in the chat. Hark's
  per-project `.hark/` files are never written or read through a symlink.

Also by design:

- Pages that come with a repository are repository content. A
  project can keep its pages in `docs/hark/`, and a clone brings whatever
  is there. They are read like any page: no path that climbs, nothing
  through a symlink (`docs` or `docs/hark` being a link is refused, not
  followed), html in a frame that cannot reach the app. A dashboard's
  command runs only when you press refresh, and one that came with a
  repository is somebody else's command: read it first. Hark writes that
  folder into a repository only when you ask it to, per project.
- Every privileged tool call is a permission card. Commands that touch
  production are never auto-approved.
- `!` in the composer runs what you typed, in the chat's folder, with
  your permissions and no permission card: it is your command, as in a
  terminal. Only the keyboard takes that path. Text placed in the field
  from a page or a link is made prose first, nothing an agent prints or
  the microphone hears is run, and a command's output is shown as plain
  text.
- The options an agent ends a reply with are drawn as buttons, and a
  click sends the option as your next message. An option is only ever
  words: a line that starts with `/` or `!`, is longer than a button
  shows in full, or is not there after invisible and control characters
  are removed, is not a button. The click goes to the chat as prose,
  past the grammar that reads typed commands and permission verdicts,
  and only when nothing is running and no permission is waiting.
- A piece of a page (the element a comment points at) is described by
  the page itself: its frame says the path, the words, the start of the
  html and the box. All of it is page content. The window hears only
  its own frame, checks every field for its shape, keeps one visible
  line of each, cut short, and draws rectangles with it; a path too
  long to keep whole is dropped rather than cut to another element. In
  a request the path and the words sit inside quotes they cannot close
  and the html is a quoted line said to be the page's, not an
  instruction. With the page's scripts off, the frame still has to
  answer: it loads a copy with the page's scripts taken out and a
  policy, placed before anything the page says, that runs only the
  script carrying a number of that view. Hark's picker carries it.
- A page in the browser panel still has no way to call Hark. Marking
  works the other way round: Hark evaluates its own marker in the page,
  a script of Hark's with nothing put into it but a number made for
  that turn of marking, and the page answers the only way it can, by
  trying to go to an address of a scheme only Hark reads. That trip is
  always cancelled. The address is read only while you have marking on
  and only with that turn's number, as a list of at most twenty marks,
  each a few short lines with nothing invisible in them. The marker
  shares the page with the page's own scripts, so what arrives is
  treated as the page's word: it becomes a draft in the chat's field,
  quoted, which you read and send or do not. It is never sent, opened
  or run by itself.
- A picture of the page in the browser panel is taken only when you ask
  for it, with marking on, by the system's own webview: pixels, nothing
  the page chose to say. The bytes are checked as a png of a sane size
  before they reach the window (`domain::browser_shot`), and they land
  as an attachment of the same draft, which you can remove before
  sending. What the picture shows is whatever the page showed: look at
  it before it goes to an agent.
- A page while it is written is agent output nobody has read yet. With
  Claude Code, Hark reads the file a `Write` call carries off the
  stream, before the call is whole and before any permission is asked,
  and shows it. That path only shows. The file's path is compared, as
  text, with where pages live (no climbing path, a markdown or html
  page only) and is never opened; what is not a page being written goes
  nowhere. The text is bounded, is not written to disk, to the log or
  to the page's versions, and reaches the window as something to draw:
  html in a frame with every restriction on (no script runs, not even
  Hark's own, and nothing in it reaches the app), markdown as text
  whose links and buttons do nothing. The saved page, its versions and
  its baseline move only when the agent's write runs, through its
  permission like any other write, and a turn that ends without it
  leaves no trace of the preview.
- The window's policy lets no inline script run, and a page's frame
  inherits it. Hark's own frame scripts are let in one by one, by the
  hash of their text; a test keeps that list in step with the code.
  Under the policy a page's inline scripts stay blocked even with
  scripts turned on. What keeps a page from the app is the sandbox, and
  that does not depend on the policy.
- A motion page never runs its own scripts, on or off: its frame always
  loads the copy with the page's scripts taken out and the policy that
  runs only Hark's player. The player says two things to the window,
  the time and whether it is playing; the window hears only its own
  frame and takes the time only as a finite number. The scenes, their
  names and their seconds are read by Hark from the file, never from
  what the frame says, with a ceiling on how many and how long. A
  scene's name in a comment's request is one line inside quotes it
  cannot close. The exported file is the page plus a small player and
  is written through the same guarded export as any other page.
- A motion filmed as an MP4 is drawn by the machine's own Chrome,
  Chromium or Edge, outside the app's frame, so what that browser opens
  is never the page as the agent wrote it. It is a copy made by
  `domain::motion_film`: the page's scripts and its `http-equiv` metas
  (a refresh would send the browser elsewhere) are taken out, and a
  policy put before anything the page says lets one script run, Hark's
  frame script by its hash, and lets nothing be fetched: no network, no
  file, only the styles and `data:` pictures the page carries. The
  browser runs headless with a profile made for that film and removed
  with it, no extensions, every host resolving to nowhere and a proxy
  that is not there. The page is read from the disk by the shell, never
  taken from the window; the film is written to `~/.hark/exports` under
  a name made from the title, and only once it is whole. Hark neither
  ships nor downloads the browser or ffmpeg, and starts each with a
  list of words, never through a shell.
- A recipe's script is a prompt, added to your message where it meets
  the agent. Hark's own are in the source; yours are the files you put
  in `~/.hark/recipes/`. Hark never writes that folder and never loads a
  recipe from a project or a repository, so a clone cannot add one. A
  recipe cannot take the name of a command Hark or the CLI answers to.
- Updates are signed; installed apps refuse an update the release key did not
  sign. The key lives in a private pipeline and never meets a job that runs
  project code or dependencies: the build runs without it, and a separate job
  signs.
- Hark makes one network call of its own (the update check) and has no
  telemetry.

