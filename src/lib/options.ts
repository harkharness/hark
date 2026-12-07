/**
 * The choices an agent ends a reply with, drawn as buttons. A recipe's
 * script asks for them in a fenced block at the very end of the report:
 *
 *     ```hark-options
 *     Fazer em EN e ES
 *     Ajustar antes
 *     ```
 *
 * A click sends the option to that chat as the person's next message.
 * That makes this a place where an agent's text becomes an action, so it
 * is a guard (SECURITY.md): an option is only ever words. Not a command
 * (`/…` would be the CLI's or a recipe, `!…` would be a shell command),
 * not longer than a button shows in full, with nothing invisible in it,
 * so that what the person reads is exactly what is sent. Whoever sends
 * it must also send it as prose, past the grammar that reads typed
 * commands and verdicts (App's `onOption`).
 *
 * Pure: the reply in, its text and its options out.
 */

export const MAX_OPTIONS = 4;
export const MAX_OPTION_CHARS = 80;

/** The block, only as the last thing in the reply. */
const BLOCK = /(?:^|\n)```hark-options[ \t]*\n([\s\S]*?)\n?```[ \t]*\s*$/;

/** The block opened and not closed yet: the reply is still streaming. */
const OPEN = /(?:^|\n)```hark-options[ \t]*(\n[\s\S]*)?$/;

/** Control characters, and the format characters that hide or reorder text. */
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/g;

/** One line as an option: the words a button may show and send, or null. */
export function optionWords(line: string): string | null {
  const text = line
    .replace(UNSEEN, "")
    .trim()
    .replace(/^(?:[-*•]|\d+[.)])\s+/, "")
    .trim();
  if (!text || text.length > MAX_OPTION_CHARS) return null;
  if (text.startsWith("/") || text.startsWith("!")) return null;
  return text;
}

/**
 * The reply without its options block, and the options. A block that
 * does not leave at least two choices is not one: the reply comes back
 * whole, block and all, exactly as the agent wrote it.
 */
export function replyOptions(text: string): { body: string; options: string[] } {
  const hit = BLOCK.exec(text);
  if (!hit) {
    // Half a block is neither options nor something to read: it is left
    // out until it closes, so the reply does not flash a code fence.
    const open = OPEN.exec(text);
    return open && !(open[1] ?? "").includes("```") ? { body: text.slice(0, open.index).trimEnd(), options: [] } : { body: text, options: [] };
  }
  const options: string[] = [];
  for (const line of hit[1].split("\n")) {
    const o = optionWords(line);
    if (o && !options.includes(o)) options.push(o);
  }
  if (options.length < 2) return { body: text, options: [] };
  return { body: text.slice(0, hit.index).trimEnd(), options: options.slice(0, MAX_OPTIONS) };
}
