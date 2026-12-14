import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, Image as Picture, RotateCw, SquareMousePointer } from "lucide-react";
import * as ipc from "../lib/ipc";
import { listen } from "../lib/events";
import { marksFrom, marksText, type BrowserMark } from "../lib/browserMarks";
import { pictureUrl } from "../lib/browserShot";
import { t } from "../lib/i18n";

const LAST_URL_KEY = "hark.browser.url";
const DEFAULT_URL = "https://harkharness.web.app";

/**
 * The browser tab of the side panel: a real page beside the chat. The page
 * is a child webview of the window (its own origin, cookies and history;
 * no Tauri command reaches it); this component only owns the bar and keeps
 * the webview glued to the body's rectangle as the layout moves.
 *
 * The webview sits ABOVE the window, so a tab that is not on screen has
 * to say so: `hidden` hides the page (it stays loaded, where it was) and
 * showing it again loads nothing. Behind another tab from the start, it
 * opens no page at all until its turn comes.
 *
 * Marking (design/artefatos-de-perto, D5: as text first): with "Mark"
 * on, a click in the page marks an element instead of reaching the
 * page, and "Add to the chat" puts what is marked in the chat's field
 * as text: the address, each element's name, words and the start of its
 * html. The page still cannot call Hark: the shell runs Hark's marker in
 * it and reads what comes back through a guard (domain::browser_marks).
 */
export default function BrowserPanel({
  storageKey = "",
  hidden = false,
  onTalk,
}: {
  storageKey?: string;
  hidden?: boolean;
  /** What is marked goes to the field of the chat beside the page, with a picture of the page when asked. Absent where there is none. */
  onTalk?: (text: string, image?: string) => void;
}) {
  const urlKey = `${LAST_URL_KEY}.${storageKey}`;
  const bodyRef = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState(() => {
    try {
      return window.localStorage.getItem(urlKey) || window.localStorage.getItem(LAST_URL_KEY) || DEFAULT_URL;
    } catch {
      return DEFAULT_URL;
    }
  });
  const [draft, setDraft] = useState(url);
  const [error, setError] = useState<string | null>(null);
  const opened = useRef(false);
  /** A page was asked for: it is asked for once, whatever happens next. */
  const asked = useRef(false);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const urlRef = useRef(url);
  urlRef.current = url;
  // Marking: on or off, and what the page said is marked.
  const [marking, setMarking] = useState(false);
  const [marks, setMarks] = useState<BrowserMark[]>([]);
  const markingRef = useRef(false);
  markingRef.current = marking;
  // A picture of the page can ride with the marks, where the system takes one.
  const [canShoot, setCanShoot] = useState(false);
  const [picture, setPicture] = useState(false);
  const [shotFailed, setShotFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void Promise.resolve(ipc.browserCanShoot()).then((can) => alive && setCanShoot(can === true)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  /** What is marked goes to the chat's field; the picture is taken first, while the marks are still drawn. */
  const talk = () => {
    if (!onTalk) return;
    const text = marksText(url, marks);
    if (!picture || !canShoot) {
      onTalk(text);
      setMark(false);
      return;
    }
    void ipc
      .browserShot()
      .then((bytes) => pictureUrl(bytes))
      .catch(() => null)
      .then((image) => {
        if (!image) setShotFailed(true);
        // The words go either way: a picture that failed does not hold them back.
        onTalk(text, image ?? undefined);
        setMark(false);
      });
  };
  /** Another page has no marker and no marks. */
  const unmarked = () => {
    setMarking(false);
    setMarks([]);
  };
  const setMark = (on: boolean) => {
    if (on) setShotFailed(false);
    setMarking(on);
    setMarks([]);
    ipc.browserMark(on).catch((err) => {
      unmarked();
      if (on) setError(String(err));
    });
  };
  useEffect(() => {
    // Marks are heard only while marking is on here too.
    const un = listen<unknown>("hark-browser-marks", (e) => {
      if (markingRef.current) setMarks(marksFrom(e.payload));
    });
    return () => {
      void un.then((off) => off());
    };
  }, []);

  const rect = () => {
    const r = bodyRef.current?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  };

  // On screen: open the page the first time, show it again the others.
  // Behind another tab: hide it, loaded as it is.
  useEffect(() => {
    if (hidden) {
      if (opened.current) void ipc.browserHide().catch(() => {});
      return;
    }
    if (asked.current) {
      const r = rect();
      void ipc
        .browserShow()
        .then(() => (r ? ipc.browserBounds(r.x, r.y, r.w, r.h) : undefined))
        .catch(() => {});
      return;
    }
    asked.current = true;
    // One frame later: the bar has its height by then, so the body's
    // rectangle is the one the page should fill.
    window.requestAnimationFrame(() => {
      const r = rect();
      if (!r || !asked.current) return;
      ipc
        .browserOpen(url, r.x, r.y, r.w, r.h)
        .then(() => {
          opened.current = true;
          // It went behind another tab while the page was opening.
          if (hiddenRef.current) void ipc.browserHide().catch(() => {});
        })
        .catch((err) => setError(String(err)));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden]);

  // Follow the body as it moves, close on unmount: the webview lives
  // exactly as long as this tab.
  useEffect(() => {
    let last = "";
    const sync = () => {
      const now = rect();
      // Hidden, the body has no rectangle: nothing to follow.
      if (!now || !opened.current || hiddenRef.current) return;
      const key = `${now.x}:${now.y}:${now.w}:${now.h}`;
      if (key === last) return;
      last = key;
      void ipc.browserBounds(now.x, now.y, now.w, now.h).catch(() => {});
    };
    const ro = new ResizeObserver(sync);
    if (bodyRef.current) ro.observe(bodyRef.current);
    ro.observe(document.body);
    // Position changes without a size change (a sidebar folding) fire no
    // observer: a cheap tick covers them.
    const tick = window.setInterval(sync, 400);
    const bar = window.setInterval(() => {
      void ipc
        .browserUrlNow()
        .then((now) => {
          if (now && now !== urlRef.current) {
            // The page went somewhere else: its marker went with it.
            if (markingRef.current) {
              unmarked();
              void ipc.browserMark(false).catch(() => {});
            }
            setUrl(now);
            setDraft((d) => (document.activeElement?.classList.contains("browser-url") ? d : now));
            try {
              window.localStorage.setItem(urlKey, now);
            } catch {
              /* no storage */
            }
          }
        })
        .catch(() => {});
    }, 1000);
    return () => {
      asked.current = false;
      ro.disconnect();
      window.clearInterval(tick);
      window.clearInterval(bar);
      opened.current = false;
      void ipc.browserClose().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function go(target: string) {
    setError(null);
    unmarked();
    ipc
      .browserNavigate(target)
      .then(() => setUrl(target))
      .catch((err) => setError(String(err)));
  }

  return (
    <div className="browser-panel">
      <div className="browser-bar">
        <button className="frame-ctl" title={t("browser_back")} onClick={() => { unmarked(); void ipc.browserHistory("back").catch(() => {}); }}>
          <ArrowLeft size={13} />
        </button>
        <button className="frame-ctl" title={t("browser_forward")} onClick={() => { unmarked(); void ipc.browserHistory("forward").catch(() => {}); }}>
          <ArrowRight size={13} />
        </button>
        <button className="frame-ctl" title={t("browser_reload")} onClick={() => { unmarked(); void ipc.browserHistory("reload").catch(() => {}); }}>
          <RotateCw size={13} />
        </button>
        <input
          className="browser-url"
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") go(draft);
            if (e.key === "Escape") setDraft(url);
          }}
          onFocus={(e) => e.currentTarget.select()}
        />
        {onTalk && (
          <button className={`frame-ctl ${marking ? "on" : ""}`} aria-label={t("browser_mark")} aria-pressed={marking} title={`${t("browser_mark")} · ${t("browser_mark_hint")}`} onClick={() => setMark(!marking)}>
            <SquareMousePointer size={13} />
          </button>
        )}
        {onTalk && marking && marks.length > 0 && canShoot && (
          <button
            className={`frame-ctl ${picture ? "on" : ""}`}
            aria-label={t("browser_mark_picture")}
            aria-pressed={picture}
            title={`${t("browser_mark_picture")} · ${t("browser_mark_picture_hint")}`}
            onClick={() => setPicture(!picture)}
          >
            <Picture size={13} />
          </button>
        )}
        {onTalk && marking && marks.length > 0 && (
          <button className="browser-add" title={t("browser_mark_add_hint")} onClick={talk}>
            {t("browser_mark_add", { n: marks.length })}
          </button>
        )}
        <button className="frame-ctl" title={t("browser_external")} onClick={() => void ipc.openExternal(url).catch(() => {})}>
          <ExternalLink size={13} />
        </button>
      </div>
      {error && <div className="browser-error">{error}</div>}
      {marking && marks.length === 0 && <div className="browser-note">{t("browser_mark_on")}</div>}
      {shotFailed && <div className="browser-note warn" role="status">{t("browser_mark_picture_failed")}</div>}
      <div className="browser-body" ref={bodyRef}>
        <span className="dim">{t("browser_hint")}</span>
      </div>
    </div>
  );
}
