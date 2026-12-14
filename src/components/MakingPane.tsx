import { FileText } from "lucide-react";
import { t } from "../lib/i18n";
import { KIND_ICON } from "./kindIcon";
import { ARTIFACT_KINDS, type ArtifactKind } from "../types";
import DraftPreview from "./DraftPreview";
import { withBaseStyle } from "./Artifacts";
import type { PageDraft } from "../lib/pageDraft";

/**
 * The tab a recipe opens the moment it is called, before any page
 * exists. The agent takes a while to write the first file, and the side
 * of the window used to stay as it was until then: nothing said that a
 * page was coming, or where it would show up.
 *
 * It says what was asked and what the agent is doing (the turn's real
 * phase). With an agent that says what it is writing (Claude Code), the
 * page shows here as it is written, marked as not saved yet. When the
 * first write lands, this tab becomes the page (lib/panelTabs `landed`).
 * If the turn ends with no page, it says so instead of waiting forever.
 */
export default function MakingPane({
  command,
  pageKind,
  request,
  doing,
  draft = null,
}: {
  /** The page being written now, when the agent says it. */
  draft?: PageDraft | null;
  command: string;
  pageKind: string;
  request: string;
  /** What the agent is doing now; null when no turn runs. */
  doing: string | null;
}) {
  const Icon = (ARTIFACT_KINDS as readonly string[]).includes(pageKind) ? KIND_ICON[pageKind as ArtifactKind] : FileText;
  if (draft) {
    return (
      <div className="making drafting">
        <DraftPreview draft={draft} prepare={withBaseStyle} />
      </div>
    );
  }
  return (
    <div className="making">
      <div className="making-card">
        <div className="making-head">
          <Icon size={15} className={`art-kind ${pageKind}`} />
          <b>/{command}</b>
        </div>
        {request && <p className="making-request">{request}</p>}
        {doing ? (
          <div className="making-doing" role="status" aria-live="polite">
            <span className="making-dot" aria-hidden="true" />
            <span className="making-label">{doing}</span>
          </div>
        ) : (
          <div className="making-idle">{t("making_idle")}</div>
        )}
        {/* The shape of what is coming: a plan with its parts still empty. */}
        <ul className={`making-parts ${doing ? "live" : ""}`} aria-hidden="true">
          <li />
          <li />
          <li />
        </ul>
        {doing && <div className="making-hint">{t("making_hint")}</div>}
      </div>
    </div>
  );
}
