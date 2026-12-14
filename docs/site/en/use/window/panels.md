---
title: Panels beside a chat
description: The terminal, the files window, the browser, the artifact pane and a detached window.
sidebar:
  order: 2
banner:
  content: "<b>Hark is in development.</b> Most testing so far was done with the Claude Code CLI on macOS. Running another agent or system? <a href=\"/docs/en/build/testing-other-agents-and-oss/\">Help us test it.</a>"
---

Each chat has one side panel, a strip of tabs to the right of the chat and its session bar, as in the Claude Code app. A page, a shell, the files, the browser: each opens as a tab, and the one on screen has the panel's whole height. Several pages stay open side by side, and every shell is a tab of its own. One button at the top of the chat shows and hides the panel (`⌘.`); with nothing open the panel is a launcher that lists what can open there, each with its shortcut (`⌘J` a terminal, `⇧⌘F` the files, `⇧⌘B` the browser), and the `+` of the strip is the same list as a menu. A tab closes on its `×` or the middle button and drags to another place; the arrows at the right make the panel take the window. The tabs belong to the chat they were opened in: come back to a chat and its pages and its open file are there, and another chat has its own. A shell is a process, so it is not reopened by itself.

The panel also splits in two, one half above the other, to see two things at once: the files over a terminal, a page over the browser. The button at the right of the strip sends the tab on screen to the lower half and, split, joins the panel again; a right click on a tab sends that one below or brings it back up. There is still one strip: a tab that lives below wears a line under its name, each half lights the tab it shows, and a click on a tab brings it to the screen in its own half. The line between the halves drags, and each chat remembers its split with its tabs. Closing the last tab of a half joins the panel.

## The chat

Transcripts in real markdown: headings, tables, code with syntax highlighting, tool calls folded, bursts of shell commands grouped. Deliverables surface as file cards; CSVs open as tables. Every privileged tool call renders as an inline [permission card](/docs/en/use/window/permissions/).

## The terminal

A real PTY terminal, with a tab per shell. A code block in a reply offers "run in terminal" and "insert in terminal" (without running).

## The files window

The project tree on the left, tabs for open files, an editor with save (`Cmd+S`). A path in a reply opens there, at its line. `Cmd+P` opens it with the filter ready.

## The browser

A real page beside the chat, in a webview of its own: its own origin, cookies and history, and no way to reach Hark. The bar is Hark's (back, forward, reload, the address, mark, open outside); the page is whatever you point it at. One page per window, remembered per chat.

**Mark** turns clicks into marks. With it on, a click in the page marks an element, numbered, instead of following a link or pressing a button; another click unmarks it. **Add to the chat** puts what is marked in the chat's field as text: the address, then each element's name, its words and the start of its html. You write the request under it and send it; nothing is sent by itself. On macOS the picture button beside it takes along a picture of the page as it is, marks and all, in the same draft. Going to another page ends the marking.

## The artifact pane

A page the agent wrote, clicked in the session bar's outputs or through its `hark://` link in a reply, opens beside the chat, never instead of it: the page alone, with its source, comment and "take to" controls. The pane's expand button opens the full [artifacts view](/docs/en/use/artifacts/kinds/) with a "back to chat" button; each chat remembers the page its pane showed.

## A window of its own

A chat can be detached into a window of its own (the ↗ button in the title bar). A detached window keeps receiving its project's tasks, spoken or clicked, until it is closed, and shows the board filtered to that project.
