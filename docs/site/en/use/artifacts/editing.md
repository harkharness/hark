---
title: Editing by hand
description: Every page is yours to change in place; what the agent changed is marked until you accept it.
sidebar:
  order: 2
banner:
  content: "<b>Hark is in development.</b> Most testing so far was done with the Claude Code CLI on macOS. Running another agent or system? <a href=\"/docs/en/build/testing-other-agents-and-oss/\">Help us test it.</a>"
---

Every page is the person's to edit, and every edit of yours is a version the page accepts on the spot: your own edits are never something to review.

## Versions and marked changes

A page keeps the versions you saw: the first opening takes the baseline, "accept" takes the current text, going back keeps the current one first. Thirty live hidden beside the page (`.history/`). What an agent changed since you last accepted is marked (green cells in a sheet), with *accept* and *undo all* above.

## A spreadsheet

Hark's own grid: tabs, a formula bar, the values computed here with a small engine (`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNTIF`, `SUMIF`, `IF`, `ROUND`, `TODAY`, and their Portuguese names), zero tokens. An error the engine cannot resolve is named in the cell (`#NOME?`, `#CICLO!`, `#DIV/0!`). It is edited the way a sheet is: a click selects a cell, a drag or Shift stretches the block, the arrows, Tab and Enter walk the grid, typing starts the edit (F2 edits what is there, a double click too) and Delete empties the block; the bar names the block and adds up its numbers. Copy, cut and paste trade text with any other sheet. Inside this one a copied formula moves its references (a `$` pins a part, as in `$B$2`), a cut block takes along whatever pointed at it, and one cell pasted over a block fills it. The square at the block's lower corner fills down or to the right; the dot at its upper corner drags the block somewhere else. ⌘Z undoes your own last edit and ⇧⌘Z redoes it, and each edit is still a version of the page. A comment can point at a block as well as at a cell. A column's letter opens its menu (insert, remove, a format: money, percent, integer, date, text); dragging the letter moves the column, its edge resizes it; a row number inserts or removes rows; a tab renames on a double click. Formulas follow their cells when rows and columns move; a removed cell leaves `#REF!`. The open tab copies as csv with values.

## A whiteboard

Notes on a canvas, groups around them and a timeline. Drag a note (into a group joins it), double-click to edit, add notes and groups, change colours. A selected note offers "link": the next click names the target and an arrow is drawn (click it to label or remove it). A group renames on a double click and its corner resizes it; the timeline opens a small form to add, edit or remove a milestone. A lasso on the background selects notes, and "ask about the selection" takes them to a chat as text.

## A dashboard

Panels over data on this machine: a csv or json file of the project, a sqlite file (read-only, SELECT only) or a command of the project that prints csv or json. The numbers are cached beside the page with the instant they were taken; "refresh now" runs every source, and that is the only time a command runs. A query you **certify** is yours: the agent uses it and never rewrites it. "Sources and queries" shows each query with its preview and lets you edit it in place, add and remove queries and sources. A pencil on a panel opens its form (title, query, chart, columns), with move and remove; the cadence is a select in the header. "Data story" asks the light model for one paragraph over the panels, which becomes a child page or goes to a chat after you read it.

## A deck's slides

With scripts on, the thumbnails under a deck change the deck itself. Each thumbnail has a menu (its button, or a right click): new slide after, duplicate, move earlier, move later, remove. The plus at the end of the strip, and the one in the bar, adds a slide after the one on screen. Dragging a thumbnail moves the slide, and a line shows where it will land. A new slide is a blank section dressed like its neighbour, with a title to replace; a copy gets ids of its own. Each change touches only that slide in the file and is one version of the page, and a deck always keeps one slide. When the file does not hold the same slides the screen shows (slides that are not `<section>`s, or one inside another), the thumbnails only navigate: edit the source then. A comment anchored to a slide keeps its number: after a move it points at the slide that now has that number.

## Words edited in place

With scripts on, a double click on a text in a deck, a design or an html document makes it editable right there (Esc cancels; Enter closes a heading). Hark places the change in the file by the element's old text, and refuses rather than guess when that text is not in the file exactly once. A markdown document edits with the source on the left and the rendered page on the right.
