/**
 * What the agent is doing to a page, right now, said over the page.
 *
 * A page being made used to be a silent pane: the chat's status line
 * said "thinking" for two minutes and then a finished file appeared.
 * This reads the same real events the status line does (the turn's
 * phase) from the page's side: planning before it exists, writing while
 * the tool call that carries it arrives, saving while the tool runs.
 *
 * Pure: the turn's phase and whether the page has landed, in; which of a
 * few fixed things to say, out. Never a guess from a timer.
 */
import type { TurnPhase } from "../components/TurnStatus";

export type Presence = "planning" | "thinking" | "writing" | "saving" | "working" | "reporting" | "waiting";

/** Tools that put a file on disk, by the names the agents give them. */
const WRITES = /^(write|edit|multi_?edit|notebook_?edit|create|str_replace|apply_patch)/i;

export function presence(phase: TurnPhase | undefined, landed: boolean): Presence | null {
  if (!phase) return null;
  switch (phase.kind) {
    case "thinking":
      return landed ? "thinking" : "planning";
    case "calling":
      return "writing";
    case "tool":
      return WRITES.test(phase.name) ? "saving" : "working";
    case "writing":
      return "reporting";
    default:
      return "waiting";
  }
}
