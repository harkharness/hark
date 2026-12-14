/**
 * A page while the agent is still writing it (Claude Code only).
 *
 * The shell sends what the file holds so far (`page_draft`), a few times
 * a second, once it knows the file is a page (domain::write_draft). Here
 * is what the window does with it, pure: which pages can be shown half
 * written, the drafts one chat holds, and the html cut where it reads
 * the same next time.
 *
 * A draft is something to look at. Nothing here saves it, and nothing
 * may: the page on disk, its versions and its baseline only move when
 * the agent's write really runs (`artifact_written`).
 */

export type PageDraft = {
  space: string;
  /** The page's file inside its space, as the tree names it. */
  path: string;
  /** All of the text so far, not the piece that came. */
  text: string;
  /** The text is whole; the write itself may still wait to be allowed. */
  done: boolean;
};

export type DraftKind = "html" | "markdown";

/** What a file can be shown as while it is written; null for a page
 *  that is data (a sheet, a board, a dashboard): half a json is nothing. */
export function draftKind(path: string): DraftKind | null {
  if (/\.html?$/i.test(path)) return "html";
  if (/\.md$/i.test(path)) return "markdown";
  return null;
}

/**
 * The html so far without what is still being written at its very end:
 * a tag that did not close, an entity that did not end. A browser reads
 * a half tag as nothing and a half entity as text, so both would show
 * and then change; without them the page only grows.
 */
export function settled(html: string): string {
  return html.replace(/<[a-zA-Z/!][^>]*$/, "").replace(/&#?[a-zA-Z0-9]{0,12}$/, (half) => (half === "&" ? half : ""));
}

/** The drafts of one chat, by page, the one written last at the end. */
export type Drafts = Record<string, PageDraft>;

/** No page being written: one object, so nothing renders for it. */
export const NONE: Drafts = {};

/** A turn writes one page at a time; a few subagents may write theirs. */
export const MAX_DRAFTS = 4;

const keyOf = (space: string, path: string) => `${space}/${path}`;

/** A draft came: it takes the place of the one before, as the newest. */
export function took(drafts: Drafts, draft: PageDraft): Drafts {
  if (!draftKind(draft.path)) return drafts;
  const key = keyOf(draft.space, draft.path);
  const { [key]: _was, ...rest } = drafts;
  const keys = Object.keys(rest);
  const kept = keys.length >= MAX_DRAFTS ? Object.fromEntries(keys.slice(keys.length - MAX_DRAFTS + 1).map((k) => [k, rest[k]])) : rest;
  return { ...kept, [key]: draft };
}

/** The page landed (or was given up): its draft goes. */
export function dropped(drafts: Drafts, space: string, path: string): Drafts {
  const key = keyOf(space, path);
  if (!(key in drafts)) return drafts;
  const { [key]: _gone, ...rest } = drafts;
  return rest;
}

/** The draft of this page, if it is being written. */
export function draftOf(drafts: Drafts | undefined, space: string, path: string): PageDraft | null {
  return drafts?.[keyOf(space, path)] ?? null;
}

/** The page being written now: what a tab that waits for one shows. */
export function latest(drafts: Drafts | undefined): PageDraft | null {
  const all = Object.values(drafts ?? {});
  return all[all.length - 1] ?? null;
}

/** How much was written, in whole kB: the sign that it moves while a
 *  page is still all style and nothing shows. */
export function sizeOf(text: string): number {
  return Math.max(1, Math.round(text.length / 1024));
}

/** How long a drawing of the page stands before the next one, in ms.
 *  Each drawing reads all of the text again, so a long page is drawn
 *  less often: it grows by a smaller part of itself each time anyway. */
export function calm(length: number): number {
  if (length < 20_000) return 450;
  if (length < 100_000) return 750;
  return 1200;
}
