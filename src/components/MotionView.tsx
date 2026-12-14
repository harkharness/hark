import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Film as FilmIcon, Pause, Play, Repeat, SkipBack, X } from "lucide-react";
import { t } from "../lib/i18n";
import { STAGE_H, STAGE_W, fitZoom, motionDocument } from "../lib/artifactView";
import { clock, sceneAt, scenes as readScenes, secondsLabel, totalSeconds } from "../lib/motion";
import { FILM_CANCELLED, filmNeeds, filmPercent, type FilmTools } from "../lib/motionFilm";

/** The page as an MP4, made by the shell with the machine's own programs. */
export type Film = {
  /** Which of the two programs (a Chrome, ffmpeg) this machine has. */
  tools: () => Promise<FilmTools>;
  /** Make the film, hearing how far it is; resolves to the file it was saved as. */
  make: (onProgress: (done: number, of: number) => void) => Promise<string>;
  /** Stop the film being made. */
  cancel: () => void;
};

/**
 * Hark's motion viewer: the 1280×720 stage scaled to the room, the
 * player under it (play, back to the start, repeat, the time, which
 * scene) and the strip of scenes, each with its name and its seconds.
 *
 * The page brings scenes and css; the frame runs Hark's player and
 * nothing of the page's (lib/artifactView, `motionDocument`). This side
 * only says what to do and hears where the video is: what the frame
 * says is read as numbers, and only from this page's own frame.
 */
export default function MotionView({
  title,
  html,
  nonce,
  marked = [],
  onScene,
  onExport,
  film,
}: {
  title: string;
  html: string;
  /** Lets Hark's player, and no other script, run in the frame. */
  nonce: string;
  /** The scenes that carry an open comment, by their place in the order. */
  marked?: number[];
  /** The scene on screen changed. */
  onScene?: (i: number, name: string) => void;
  /** "Download html": the page that plays by itself. Resolves to what to say after. */
  onExport?: () => Promise<string | void>;
  /** "Download MP4": absent where the shell cannot make one. */
  film?: Film;
}) {
  const all = useMemo(() => readScenes(html), [html]);
  const total = useMemo(() => totalSeconds(all), [all]);
  const doc = useMemo(() => motionDocument(html, nonce), [html, nonce]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  // The film: what the machine has, how far one is, and what was last said about it.
  const [tools, setTools] = useState<FilmTools | null>(null);
  const [filming, setFilming] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void film?.tools().then((found) => live && setTools(found)).catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [film != null]);
  const needs = film && tools ? filmNeeds(tools) : null;
  const makeFilm = () => {
    if (!film || filming != null) return;
    // A program is missing: say which, and how to get it, instead of starting.
    if (needs) return setNote(needs);
    setNote(null);
    setFilming(0);
    film
      .make((done, of) => setFilming(filmPercent(done, of)))
      .then((file) => setNote(t("motion_film_done", { file: file.split(/[\\/]/).pop() ?? file })))
      .catch((err) => setNote(String(err) === FILM_CANCELLED ? t("motion_film_cancelled") : String(err)))
      .finally(() => setFilming(null));
  };
  // Where the video was, for a page the agent rewrites under the viewer.
  const kept = useRef({ time: 0, loop: false });
  kept.current = { time, loop };
  /** The first load plays: a video held at zero is an empty stage. */
  const opened = useRef(false);
  const onLoad = () => {
    if (!opened.current) {
      opened.current = true;
      send({ do: "play" });
    } else if (kept.current.time > 0) {
      // A rewritten page loads at zero: put it back where it was, held.
      send({ do: "seek", t: kept.current.time });
    }
  };

  const send = (m: { do: "play" | "pause" | "seek" | "scene" | "state"; t?: number; n?: number; loop?: boolean }) =>
    frame.current?.contentWindow?.postMessage({ hark: "motion", loop: kept.current.loop, ...m }, "*");

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data as { hark?: unknown; t?: unknown; playing?: unknown } | null;
      if (!m || m.hark !== "motion" || typeof m.t !== "number" || !Number.isFinite(m.t)) return;
      setTime(Math.max(0, m.t));
      setPlaying(m.playing === true);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  // Space plays and pauses, as in any player; the frame does the same
  // when the focus is inside it. A field keeps its spaces, a button its press.
  const isPlaying = useRef(false);
  isPlaying.current = playing;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("input, textarea, select, button, a, [contenteditable], [role=button], [role=textbox]")) return;
      e.preventDefault();
      send({ do: isPlaying.current ? "pause" : "play" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const now = sceneAt(all, Math.min(time, total));
  const sceneName = all[now.i]?.name ?? "";
  useEffect(() => {
    if (all.length) onScene?.(now.i, sceneName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now.i, sceneName, all.length]);
  useEffect(() => {
    if (!said) return;
    const id = setTimeout(() => setSaid(null), 3000);
    return () => clearTimeout(id);
  }, [said]);

  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      setScale(fitZoom(r.width, r.height, STAGE_W, STAGE_H));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const toggleLoop = () => {
    const next = !loop;
    setLoop(next);
    send({ do: "state", loop: next });
  };

  return (
    <div className="art-deck motion-view">
      <div className="art-stage" ref={stage}>
        <div className="art-stage-box" style={{ width: STAGE_W, height: STAGE_H, transform: `translate(-50%, -50%) scale(${scale})` }}>
          <iframe
            ref={frame}
            className="art-stage-frame"
            title={title}
            sandbox="allow-scripts"
            srcDoc={doc}
            style={{ width: STAGE_W, height: STAGE_H }}
            onLoad={onLoad}
          />
        </div>
      </div>
      {all.length === 0 ? (
        <div className="art-deck-bar">
          <span className="dim">{t("motion_no_scenes")}</span>
        </div>
      ) : (
        <>
          <div className="art-deck-bar motion-bar">
            <button className="frame-ctl" title={playing ? t("motion_pause") : t("motion_play")} aria-label={playing ? t("motion_pause") : t("motion_play")} onClick={() => send({ do: playing ? "pause" : "play" })}>
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button className="frame-ctl" title={t("motion_restart")} aria-label={t("motion_restart")} onClick={() => send({ do: "seek", t: 0 })}>
              <SkipBack size={13} />
            </button>
            <button className={`frame-ctl ${loop ? "on" : ""}`} title={t("motion_loop_hint")} aria-label={t("motion_loop")} aria-pressed={loop} onClick={toggleLoop}>
              <Repeat size={13} />
            </button>
            <span className="mono motion-time">
              {clock(time)} / {clock(total)}
            </span>
            <span className="dim motion-where">{t("motion_scene_of", { n: now.i + 1, total: all.length })}</span>
            <input
              className="motion-seek"
              type="range"
              min={0}
              max={total}
              step={0.05}
              value={Math.min(time, total)}
              aria-label={t("motion_seek")}
              onChange={(e) => send({ do: "seek", t: Number(e.target.value) })}
            />
            {onExport && (
              <button className="pill-btn" title={t("motion_export_hint")} onClick={() => void onExport().then((msg) => msg && setSaid(msg)).catch((err) => setSaid(String(err)))}>
                <Download size={11} /> {said ?? t("motion_export")}
              </button>
            )}
            {film && (
              <button className={`pill-btn ${needs ? "warn" : ""}`} title={needs ?? t("motion_film_hint")} onClick={makeFilm}>
                <FilmIcon size={11} /> {filming != null ? t("motion_film_progress", { p: filming }) : t("motion_film")}
              </button>
            )}
            {film && filming != null && (
              <button className="pill-btn" onClick={() => film.cancel()}>
                <X size={11} /> {t("motion_film_cancel")}
              </button>
            )}
          </div>
          {note && (
            <div className="motion-note" role="status">
              <span>{note}</span>
              <button className="frame-ctl" title={t("win_close")} aria-label={t("win_close")} onClick={() => setNote(null)}>
                <X size={12} />
              </button>
            </div>
          )}
          <div className="motion-strip">
            {all.map((s, i) => {
              const name = s.name || String(i + 1);
              const done = i < now.i ? 1 : i === now.i ? Math.min(1, now.within / s.seconds) : 0;
              return (
                <button
                  key={i}
                  className={`motion-scene ${i === now.i ? "on" : ""} ${s.todo ? "todo" : ""}`}
                  title={t("motion_scene_hint", { n: i + 1, name, s: secondsLabel(s.seconds) })}
                  aria-current={i === now.i}
                  onClick={() => send({ do: "scene", n: i })}
                >
                  <span className="mono motion-scene-n">{i + 1}</span>
                  <span className="motion-scene-name">{name}</span>
                  {s.todo && <span className="dim motion-scene-todo">{t("motion_scene_todo")}</span>}
                  <span className="mono dim motion-scene-s">{secondsLabel(s.seconds)}</span>
                  {marked.includes(i) && <span className="motion-scene-cm" title={t("motion_scene_cm")} />}
                  <span className="motion-scene-fill" style={{ width: `${done * 100}%` }} />
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
