---
title: Seven kinds of page
description: Documents, decks, designs, motions, spreadsheets, whiteboards and dashboards, as plain files under ~/.hark/artifacts.
sidebar:
  order: 1
banner:
  content: "<b>Hark is in development.</b> Most testing so far was done with the Claude Code CLI on macOS. Running another agent or system? <a href=\"/docs/en/build/testing-other-agents-and-oss/\">Help us test it.</a>"
---

**Artifacts** is the documentation of this machine: pages you and the agents write, kept as a tree the way a wiki keeps them, one *space* per project plus a personal one. A page is a file under `~/.hark/artifacts/<space>/`; the tree is an `index.json` beside them, and a file dropped there by hand is adopted at the root on the next read. Nothing here costs tokens to browse.

**A project can keep its pages in its repository.** By default a space's pages are on this machine only. *Move to the repository*, on a project's space in Artifacts, takes its pages and their index to `docs/hark/` inside the project: versioned with the code, read by a colleague who clones it, shown by their Hark with nothing to configure, since the folder existing is the choice. Hark never writes that folder into a repository by itself; you ask, per project, and the commit is yours. What is the machine's stays on the machine: the edit history, a dashboard's cache, the comments. The personal space and what Hark's own chat writes stay in `~/.hark/artifacts`. Pages that arrive with a repository are read under the same rules as any other, and a sheet, a board or a dashboard edited by two people is a JSON merge conflict like any other.

## The kinds

| Kind | File | What it is |
|---|---|---|
| Document | `.md` | markdown, rendered as a reading column |
| Deck | `.html` | a run of slides on a 1280×720 stage, with Hark's pager, filmstrip, arrow keys and present mode |
| Design | `.html` | one or several artboards at their own size on a board walked like a map |
| Motion | `.html` | scenes on a 1280×720 stage, each with its seconds, played by Hark like a video |
| Spreadsheet | `.sheet.json` | tabs of cells with values and formulas, computed by Hark |
| Whiteboard | `.board.json` | notes, groups, arrows and a timeline; the agent writes no coordinates |
| Dashboard | `.dash.json` | panels over data on this machine: a csv, a sqlite file, a command |

An html page says what it is with `<meta name="hark-kind" content="slides">`; without the tag a run of `class="slide"` sections reads as a deck. HTML renders in an isolated frame: a document with scripts off, a deck or a design with its own scripts on, a motion with only Hark's player; either way the frame has no access to Hark.

## The tree, the gallery, the page

- **The tree column** lists every space and page. Click a page to read it, drag one onto another to move it under it, `+` on a row makes a child, `⋯` renames, changes the kind or removes (removing deletes the file and its children).
- **The home of a space** is a gallery: a tab per kind, tiles to create a page of each, and a card per page with a thumbnail drawn from the file itself.
- **A page** has one bar: its name on the left, its actions as icons on the right (comments, take to a chat, source, scripts, links, share). The name is a menu: where the page sits, its kind and last touch, its file, the chat it was born in and "show the file". **Links**, the panel beside the page, lists the origin chat, child pages and citations.

## A design, walked like a map

A drag moves the canvas (with the hand, or holding Space), a scroll moves it, and a pinch or ⌘ + scroll zooms at the pointer, from 5% to 400%. The corner has −, +, the zoom (a click fits everything on screen) and 1:1.

A design may hold several screens in one file. Each marked section, `<section data-artboard="Name">`, is an artboard at the design's size, or at its own with `data-size="390x844"`. Hark lays them side by side, each under its name; a click on a name opens that artboard alone, where it is edited and marked, with arrows to the next. The file still opens in any browser and versions as text.

## A motion, played like a video

A motion is one html page of scenes: each `<section data-scene="Name" data-duration="5">` shows for its seconds on the 1280×720 stage, and what moves inside it is the page's own css animation. The page brings no player and its scripts never run; the clock is Hark's.

Under the stage: play and pause (Space), back to the start, repeat, the time (`0:11 / 0:30`), "Scene 3 of 6" and a bar to drag. Under that, a strip with every scene, its name and its seconds; a click goes to the start of that scene, and a scene with an open comment has a dot.

**Download html** writes one file to `~/.hark/exports` that plays by itself in any browser, in a loop, a click to hold.

**Download MP4** writes a film of the page to the same folder: 1280×720, 24 frames a second, no sound. Hark makes it with programs your machine already has and brings neither: Chrome, Chromium or Edge draws the frames, headless and offline, and ffmpeg puts them together. When one is missing the button says which and how to get it (`brew install ffmpeg` on macOS, your distribution's package on Linux). While the film is made the button shows how far it is, with **Cancel** beside it; a 30 second motion takes about a minute, and a film goes up to ten minutes.

There is no sound and no timeline editor: to change a scene, comment on it or ask the agent.

## How agents write pages

Agents write pages through `HARK_ARTIFACTS_DIR`, set on every worker, and a skill Hark installs under that folder says which space to pick, how to name the file and what never to do. A `Write` into the folder is caught as the page's origin, so the tree knows which chat produced which page. A spreadsheet, a whiteboard or a dashboard is json the agent can write without spending a token on layout.

## Taking a page to a chat

"Take to…" on a page offers Hark, the chat it was born in, recent chats or a new one, and puts the page's link in that chat's field; dragging a page onto a chat in the sidebar does the same. A page also reaches a chat by being named in a message ("…as in ADR 004"), by its `hark://artifacts/<space>/<page>` link, or through the session bar's outputs.

## Sharing

The share button on a page (and on a chat) delivers something on this machine: a local link that reopens Hark right there, the page as markdown or as one html file in `~/.hark/exports`, the file in the Finder. Nothing leaves this machine; shared spaces are a later phase.
