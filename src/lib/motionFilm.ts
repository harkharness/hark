/**
 * A motion page as an MP4: the window's side of it. The film is made in
 * the shell (domain::motion_film), by the Chrome and the ffmpeg the
 * machine already has; Hark brings neither. Here: what to say when one
 * is missing, and how far a film is.
 */
import { t } from "./i18n";

/** What the shell found on this machine. */
export type FilmTools = { chrome: boolean; ffmpeg: boolean; os: string };

/** What the shell answers when a film was stopped by the person. */
export const FILM_CANCELLED = "cancelled";

/** How to get ffmpeg on this system, in a sentence. */
function howTo(os: unknown): string {
  if (os === "macos") return t("motion_film_how_mac");
  if (os === "linux") return t("motion_film_how_linux");
  return t("motion_film_how_other");
}

/** What is missing to make a film, said whole; null when nothing is.
 *  Only a plain `true` counts as a tool being there. */
export function filmNeeds(tools: FilmTools | null | undefined): string | null {
  const chrome = tools?.chrome === true;
  const ffmpeg = tools?.ffmpeg === true;
  if (chrome && ffmpeg) return null;
  if (!chrome && !ffmpeg) return t("motion_film_needs_both", { how: howTo(tools?.os) });
  if (!ffmpeg) return t("motion_film_needs_ffmpeg", { how: howTo(tools?.os) });
  return t("motion_film_needs_chrome");
}

/** How far a film is, as a whole percent. */
export function filmPercent(done: number, of: number): number {
  if (!Number.isFinite(done) || !Number.isFinite(of) || of <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((done / of) * 100)));
}

/** A `hark-film` event read by its shape: this page's, and numbers. */
export function filmProgress(payload: unknown, id: string): { done: number; of: number } | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { id?: unknown; done?: unknown; of?: unknown };
  if (p.id !== id || typeof p.done !== "number" || typeof p.of !== "number") return null;
  return { done: p.done, of: p.of };
}
