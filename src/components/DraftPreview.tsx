import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Markdown from "./Markdown";
import { t } from "../lib/i18n";
import { calm, draftKind, settled, sizeOf, type PageDraft } from "../lib/pageDraft";

/** A small page is drawn again at most this often, however fast it is
 *  written; a long one less often (lib/pageDraft `calm`). */
export const CALM_MS = calm(0);
/** A frame that never says it loaded is shown anyway after this long. */
const LOAD_MS = 1500;
/** The draft of a page that landed stays until the page is read again. */
const HOLD_MS = 1500;

/**
 * A page while the agent is still writing it: the text so far, drawn the
 * way the page will be, under a label that says it is not the page yet.
 *
 * The text is the agent's, unfinished and unread by anyone. It gets what
 * a saved page gets and no more: html goes into a frame with an empty
 * `sandbox` (no script runs, no form goes anywhere, nothing reaches the
 * app), markdown is drawn as text whose links do nothing here. This
 * component saves nothing and calls nothing (SECURITY.md).
 */
export default function DraftPreview({
  draft,
  prepare,
  onSaved,
  saved = false,
}: {
  draft: PageDraft;
  /** The page's own dressing of an html document (its base style). */
  prepare?: (html: string) => string;
  /** There is a saved page under this one: the label offers it. */
  onSaved?: () => void;
  /** The saved page is on screen now: only the label is drawn. */
  saved?: boolean;
}) {
  const kind = draftKind(draft.path);
  if (!kind) return null;
  return (
    <div className={`draft ${saved ? "peeking" : ""}`}>
      <div className="draft-bar">
        {!draft.done && <span className="making-dot" aria-hidden="true" />}
        <span className="draft-label" role="status" aria-live="polite">
          {t(draft.done ? "draft_written" : "draft_writing")}
        </span>
        <span className="draft-size">{t("draft_size", { n: sizeOf(draft.text) })}</span>
        {onSaved && (
          <button type="button" className="draft-peek" onClick={onSaved}>
            {t(saved ? "draft_show_preview" : "draft_show_saved")}
          </button>
        )}
      </div>
      {!saved &&
        (kind === "html" ? (
          <DraftFrames html={(prepare ?? ((h: string) => h))(settled(draft.text))} />
        ) : (
          <DraftText text={draft.text} />
        ))}
    </div>
  );
}

/**
 * The html, in two frames one over the other. The new text is loaded in
 * the one behind and they change places when it is ready, so the page
 * never blinks white between two drawings. Both frames stay: only their
 * document is replaced.
 */
function DraftFrames({ html }: { html: string }) {
  const [docs, setDocs] = useState<[string, string]>([html, ""]);
  const [front, setFront] = useState<0 | 1>(0);
  const want = useRef(html);
  const shown = useRef(html);
  const loading = useRef(false);
  const lastAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const giveUp = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frontRef = useRef<0 | 1>(0);

  const swap = () => {
    if (!loading.current) return;
    loading.current = false;
    if (giveUp.current) clearTimeout(giveUp.current);
    frontRef.current = frontRef.current === 0 ? 1 : 0;
    setFront(frontRef.current);
    schedule();
  };

  const load = () => {
    timer.current = null;
    if (loading.current || want.current === shown.current) return;
    const back = frontRef.current === 0 ? 1 : 0;
    const next = want.current;
    shown.current = next;
    lastAt.current = Date.now();
    loading.current = true;
    setDocs((d) => (back === 0 ? [next, d[1]] : [d[0], next]));
    giveUp.current = setTimeout(swap, LOAD_MS);
  };

  const schedule = () => {
    if (loading.current || timer.current || want.current === shown.current) return;
    timer.current = setTimeout(load, Math.max(0, calm(want.current.length) - (Date.now() - lastAt.current)));
  };

  useEffect(() => {
    want.current = html;
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (giveUp.current) clearTimeout(giveUp.current);
    },
    [],
  );

  return (
    <div className="draft-frames">
      {([0, 1] as const).map((i) => (
        <iframe
          key={i}
          className={`draft-frame ${i === front ? "front" : "back"}`}
          title={t("draft_frame")}
          // Empty on purpose: nothing the agent wrote runs before it is a
          // page, and nothing in it reaches the app.
          sandbox=""
          srcDoc={docs[i]}
          aria-hidden={i === front ? undefined : true}
          tabIndex={i === front ? undefined : -1}
          onLoad={() => {
            if (i !== frontRef.current) swap();
          }}
        />
      ))}
    </div>
  );
}

/** Markdown, drawn as text that follows its own end while the reader has
 *  not gone back up to read. */
function DraftText({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [drawn, setDrawn] = useState(text);
  const lastAt = useRef(0);

  // A parse and a highlight per drawing: paced like the frames are.
  useEffect(() => {
    const wait = Math.max(0, calm(text.length) / 3 - (Date.now() - lastAt.current));
    const id = setTimeout(() => {
      lastAt.current = Date.now();
      setDrawn(text);
    }, wait);
    return () => clearTimeout(id);
  }, [text]);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [drawn]);

  return (
    <div
      ref={box}
      className="draft-text"
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
      // To look at, not to use: a link in a page nobody has read yet
      // opens nothing.
      onClickCapture={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Markdown>{drawn}</Markdown>
    </div>
  );
}

/**
 * The draft a page tab shows. While the page is written it is the draft
 * itself; when the draft goes (the write landed, or was given up) the
 * last one stays until the page is read again, so the old page does not
 * flash back between the preview and the new one.
 */
export function useHeldDraft(draft: PageDraft | null, page: unknown): PageDraft | null {
  const [held, setHeld] = useState<{ draft: PageDraft; page: unknown } | null>(null);
  const last = useRef<PageDraft | null>(null);
  useLayoutEffect(() => {
    if (draft) {
      last.current = draft;
      setHeld(null);
      return;
    }
    if (!last.current) return;
    setHeld({ draft: last.current, page });
    last.current = null;
    const id = setTimeout(() => setHeld(null), HOLD_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  if (draft) return draft;
  return held && held.page === page ? held.draft : null;
}
