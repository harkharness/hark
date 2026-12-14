---
title: Comments and @hark
description: A comment beside the page, anchored to a cell, a note, a slide, a scene or a mark; @hark turns it into a request.
sidebar:
  order: 3
banner:
  content: "<b>Hark is in development.</b> Most testing so far was done with the Claude Code CLI on macOS. Running another agent or system? <a href=\"/docs/en/build/testing-other-agents-and-oss/\">Help us test it.</a>"
---

"Comment" opens a column beside the page. Whatever is selected is the anchor (a cell, a note, a panel, a passage you selected in a document or a deck; else the whole page), and the comment is kept beside the page in `<page>.comments.json`, never inside it.

On a motion the anchor is the scene on screen, as in "scene 3 «The product»": stop where it bothers you and comment. The pen, the rectangle, the text and the piece are off on a motion.

## @hark

A comment that names `@hark` is a request. "Send to hark" checks itself, the chat the page was born in is the default (any recent chat, Hark's chat or a new one can be picked), and the request goes as a message naming the page's link, the anchor and your words. When that chat writes the page, the comment reads "answered by hark" and the page shows the agent's version with accept and undo, as always. Plain comments stay yours and never enter a chat.

## The palette

A palette floats under a deck, a design or an html document: select, the hand (designs only), the piece, pen, rectangle, text, the comments, and **Talk**. Pen, rectangle and text draw a mark and open the comments column: the mark is the anchor, in page pixels, on the slide or the artboard it sits on, with the words under it named. Marks are notes for the agent and never change the page. Open marks stay drawn over the page, numbered like their comments.

## A piece of the page

The **piece** tool comments on an element instead of a place: the button, the card, the heading. The page shows what is under the pointer, a click picks it, and a second click on the same piece climbs to the one around it. The anchor is the piece's name, as in "the piece «Checkout › Pay button», reading «Pay now»": the names the page gives its parts with `data-part` (Hark asks agents to name them), and the tag and its order where it gives none.

A request about a piece goes with the start of its html, quoted, so the agent finds it in the file. When the page changes, the comment follows its piece; a piece that is gone stays marked where it was, dashed. The tool works with the page's scripts off: only Hark's picker runs in the frame then, never the page's own scripts.

**Talk** puts the page's link, and what is marked on it, in the field of the chat beside the page; in the full artifacts view it asks which chat.
