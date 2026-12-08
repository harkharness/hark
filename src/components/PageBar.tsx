import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Code2, FolderOpen, Hand, Link2, MessageSquare, MessageSquarePlus, MousePointer2, Pencil, Share2, SquareMousePointer, ShieldCheck, ShieldOff, Square, Type } from "lucide-react";
import { KIND_ICON } from "./kindIcon";
import { t } from "../lib/i18n";
import type { ArtifactNode } from "../types";
import type { CanvasTool } from "./CanvasView";

const TOOLS: Record<CanvasTool, { icon: typeof Hand; label: () => string; hint: () => string }> = {
  select: { icon: MousePointer2, label: () => t("tool_select"), hint: () => t("tool_select_hint") },
  hand: { icon: Hand, label: () => t("tool_hand"), hint: () => t("tool_hand_hint") },
  piece: { icon: SquareMousePointer, label: () => t("tool_piece"), hint: () => t("tool_piece_hint") },
  pen: { icon: Pencil, label: () => t("mk_pen"), hint: () => t("mk_pen_hint") },
  rect: { icon: Square, label: () => t("mk_rect"), hint: () => t("mk_rect_hint") },
  text: { icon: Type, label: () => t("mk_text"), hint: () => t("mk_text_hint") },
};

/**
 * The palette floating over a page that is a picture (a design, a deck,
 * an html document): what the pointer does there, the comments, and
 * "Talk", which takes the page and what is marked on it to the chat
 * beside it. The marks are notes for the agent, never edits of the page
 * (design/artefatos-de-perto, decision D3).
 */
export function Palette({
  tool,
  tools,
  onTool,
  commenting,
  openComments,
  onComments,
  onTalk,
}: {
  tool: CanvasTool;
  /** The tools this kind of page has: only a canvas has a hand. */
  tools: CanvasTool[];
  onTool: (t: CanvasTool) => void;
  commenting: boolean;
  openComments: number;
  onComments: () => void;
  /** Absent where there is no chat beside the page. */
  onTalk?: () => void;
}) {
  return (
    <div className="palette" role="toolbar">
      {tools.map((k) => {
        const { icon: Icon, label, hint } = TOOLS[k];
        return (
          <button key={k} className={`palette-btn ${tool === k ? "on" : ""}`} aria-label={label()} aria-pressed={tool === k} title={`${label()} · ${hint()}`} onClick={() => onTool(k)}>
            <Icon size={14} />
          </button>
        );
      })}
      <span className="palette-sep" />
      <button className={`palette-btn ${commenting ? "open" : ""}`} aria-label={t("tool_comments")} aria-pressed={commenting} title={t("cm_btn_hint")} onClick={onComments}>
        <MessageSquare size={14} />
        {openComments > 0 && <span className="palette-count">{openComments}</span>}
      </button>
      {onTalk && (
        <button className="palette-talk" title={t("tool_talk_hint")} onClick={onTalk}>
          {t("tool_talk")}
        </button>
      )}
    </div>
  );
}

/**
 * The bar of a page: one row. The name, with what the page is and where
 * it came from behind it, and the actions as icons. It used to be three
 * rows before the content (a trail, a row of labelled pills, a line of
 * metadata with a hint), under the frame's own title: beside a chat that
 * was most of what one saw of a page.
 */
export default function PageBar({
  node,
  space,
  crumbs,
  colour,
  abs,
  compact = false,
  html,
  source,
  scripts,
  commenting,
  openComments,
  linksOn = false,
  status,
  hint,
  about,
  canSource = true,
  onSource,
  onScripts,
  onComments,
  onTake,
  onShare,
  onLinks,
  onOpenTask,
  onReveal,
  takeSlot,
  shareSlot,
}: {
  node: ArtifactNode;
  space: string;
  /** The pages above this one, outermost first. */
  crumbs: string[];
  colour?: string;
  abs: string;
  /** Beside a chat: no links column. */
  compact?: boolean;
  html: boolean;
  source: boolean;
  scripts: boolean;
  commenting: boolean;
  openComments: number;
  linksOn?: boolean;
  /** What just happened to the page ("saved"), said for a moment. */
  status?: string | null;
  /** How this kind of page is edited, for the menu. */
  hint?: string;
  /** Its kind and when it was last edited, as one line. */
  about?: string;
  canSource?: boolean;
  onSource: () => void;
  onScripts: () => void;
  onComments: () => void;
  onTake: () => void;
  onShare: () => void;
  onLinks?: () => void;
  onOpenTask: (title: string, sessionId?: string) => void;
  onReveal: () => void;
  /** The popovers the take and share buttons open, when open. */
  takeSlot?: ReactNode;
  shareSlot?: ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    const onPress = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPress);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPress);
    };
  }, [menu]);
  const Icon = KIND_ICON[node.kind];
  const pick = (run: () => void) => () => {
    setMenu(false);
    run();
  };
  const where = [space, ...crumbs].join(" › ");
  return (
    <div className="art-bar">
      <span className="art-bar-title" ref={menuRef}>
        <button className="art-bar-name" title={t("bar_menu")} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
          <Icon size={13} className={`art-kind ${node.kind}`} />
          <b>{node.title}</b>
          <ChevronDown size={11} />
        </button>
        {menu && (
          <div className="art-bar-menu" role="menu">
            <div className="art-bar-facts">
              <div>
                <span className="art-dot" style={colour ? { background: colour } : undefined} /> {where}
              </div>
              {about && <div>{about}</div>}
              <div className="mono">{node.path}</div>
              {hint && <div>{hint}</div>}
            </div>
            {node.origin?.task && (
              <button role="menuitem" className="art-bar-row" onClick={pick(() => onOpenTask(node.origin!.task!, node.origin?.session_id ?? undefined))}>
                <MessageSquare size={13} />
                <span>
                  {t("bar_open_origin")} <span className="dim">· {node.origin.task}</span>
                </span>
              </button>
            )}
            <button role="menuitem" className="art-bar-row" title={abs} onClick={pick(onReveal)}>
              <FolderOpen size={13} /> <span>{t("bar_reveal")}</span>
            </button>
          </div>
        )}
      </span>
      {status && <span className="art-bar-status">{status}</span>}
      <span className="art-bar-actions">
        <button className={`frame-ctl ${commenting ? "on" : ""}`} title={t("cm_btn_hint")} onClick={onComments}>
          <MessageSquare size={13} />
          {openComments > 0 && <span className="cm-count">{openComments}</span>}
        </button>
        <span className="share-anchor">
          <button className="frame-ctl" title={t("art_take_to_hint")} onClick={onTake}>
            <MessageSquarePlus size={13} />
          </button>
          {takeSlot}
        </span>
        {canSource && (
          <button className={`frame-ctl ${source ? "on" : ""}`} title={t("art_source_hint")} onClick={onSource}>
            <Code2 size={13} />
          </button>
        )}
        {html && !source && (
          <button className={`frame-ctl ${scripts ? "warn" : ""}`} title={t("art_scripts_hint")} onClick={onScripts}>
            {scripts ? <ShieldOff size={13} /> : <ShieldCheck size={13} />}
          </button>
        )}
        {!compact && onLinks && (
          <button className={`frame-ctl ${linksOn ? "on" : ""}`} title={t("art_links_hint")} onClick={onLinks}>
            <Link2 size={13} />
          </button>
        )}
        <span className="share-anchor">
          <button className="frame-ctl" title={t("share_title")} onClick={onShare}>
            <Share2 size={13} />
          </button>
          {shareSlot}
        </span>
      </span>
    </div>
  );
}
