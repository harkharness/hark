---
title: Recipes and pages made in view
description: A command that carries its own script: questions answered before any spend, the page made skeleton first beside the chat, the next steps as buttons.
sidebar:
  order: 4
banner:
  content: "<b>Hark is in development.</b> Most testing so far was done with the Claude Code CLI on macOS. Running another agent or system? <a href=\"/docs/en/build/testing-other-agents-and-oss/\">Help us test it.</a>"
---

A **recipe** is a command that carries its own script. `/design`, `/slides`, `/doc`, `/sheet` and `/motion` come with Hark and sit at the top of the `/` palette in any chat. A recipe makes one page, and you watch it being made.

## What happens when you call one

Type `/design the onboarding of the first endpoint` in a chat. Before the agent spends anything:

- **The questions.** A recipe may ask (a size, a fidelity, a format). What your request already says is not asked; the rest shows as a small form in the chat. Answer what you want and press *Start*: the answers go under your request, one line each. A question left blank is one the agent decides.
- **The tab.** A tab opens beside the chat with the command's name, and says what the agent is doing. When the first file lands, that tab becomes the page.

Then the agent works in the open:

- **The skeleton first.** The first write is the plan: every artboard, slide, section or tab in place, marked *to do*.
- **One part per write.** Each write fills one part and takes its mark away, so the page grows in front of you.
- **What it is doing.** A chip over the page says *planning*, *writing*, *saving*. Those are the turn's own events, never a guess from a timer.

A recipe does not ask before it starts. What it had to decide, it says at the end.

## The page while it is written

With **Claude Code**, the page shows before the write even runs. As the agent writes the file, the tab draws the text so far a few times a second, under a bar that says *Being written*, then *Written, not saved yet* while the write waits to run or to be allowed.

- **It is a preview.** Nothing is saved from it. The page on disk and its versions only move when the write runs. A turn that fails or is stopped takes the preview away and leaves the page as it was.
- **A page that already exists stays one click away.** *Show the saved page* puts the saved one back on screen while the agent writes over it; *Back to the preview* returns.
- **Nothing in it runs.** The scripts of an html page do not run in the preview, and its links and buttons do nothing. A design shows as plain html until it lands, then on its canvas.
- **Text and html only.** A sheet, a board or a dashboard is data: half of one is nothing, so it shows whole when the write lands. The same goes for a change the agent makes piece by piece instead of writing the file whole.

Other agents do not say what they are writing until it is written. With them the page shows when each write lands, skeleton first, as described above.

## The report, and options as buttons

The reply ends with a short report: what was made, what is invented (data, names, numbers) and what was not checked. Under it, the next steps are **buttons**. A click sends that option as your next message; you can always type something else instead. Options under an older reply stay visible and do nothing.

A button is only ever words: an agent cannot offer one that runs a command or answers a permission.

## Pages open beside the chat

Any page a chat's agent writes gets a tab beside that chat, recipe or not. It does not take the screen from a terminal or a file you are using, and it does not open a panel you closed.

## Your own recipes

A recipe is a markdown file in `~/.hark/recipes/`, one per command. Yours have the same weight as Hark's, and one of the same name replaces Hark's.

```markdown
---
command: weekly
kind: doc
description: The week's note for the team
parts: sections
questions:
  - Audience: [The team, The directors]
---
Read the board and the last week's commits. One section per project:
what shipped, what is in flight, what is at risk.
```

| Key | What it is |
|---|---|
| `command` | the name after the `/`: lowercase letters, digits and `-`, up to 32 |
| `kind` | the kind of page it makes (`doc`, `slides`, `design`, `sheet`), for the tab's icon |
| `description` | one line, shown in the palette |
| `parts` | what the page is made of (`sections`, `slides`), used in the skeleton rule |
| `questions` | up to six, each `- Label: [option, option]` with two to six options |

The keys can be written in Portuguese too (`comando`, `tipo`, `descrição`, `partes`, `perguntas`). The text under the front matter is the script: what the agent should do, in your words. Hark adds the rules every recipe follows (one page, the skeleton first, one part per write, the report and its options).

A name Hark or the CLI already answers to (`modo`, `rename`, `board`, `usage`, `compact`, `clear`) is refused. A file that is not a recipe is named in the chat with the reason, and the others load. Recipes are read when the window opens and when it comes back to the front.

The script reaches the agent as instructions, with your permissions: read a recipe you did not write before you use it. Hark loads recipes only from that folder, never from a project.
