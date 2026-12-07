import { useState } from "react";
import { ScrollText, X } from "lucide-react";
import { t } from "../lib/i18n";
import type { Msg } from "../types";

/**
 * What a recipe asks before it starts. The questions are the recipe's
 * own (its front matter) and are answered here, on this machine: the
 * agent gets the answers with the request, in one message, instead of
 * spending a turn to ask them.
 *
 * Nothing is required. A question left blank is one the agent decides,
 * which is what the recipe's script tells it to do.
 */
export default function RecipeCard({
  m,
  onStart,
  onDrop,
}: {
  m: Extract<Msg, { who: "recipe" }>;
  onStart: (id: string, answers: [string, string][]) => void;
  onDrop: (id: string) => void;
}) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  // What was asked, without the command the head already shows.
  const request = m.text.replace(/^\/\S+\s*/, "").trim();
  const answers = m.questions.flatMap((q): [string, string][] => (picked[q.label] ? [[q.label, picked[q.label]]] : []));
  return (
    <div className="recipe-card">
      <div className="recipe-head">
        <ScrollText size={13} />
        <b className="recipe-cmd">/{m.command}</b>
        <span className="recipe-desc">{m.description}</span>
        <button className="recipe-x" title={t("recipe_cancel")} onClick={() => onDrop(m.id)}>
          <X size={12} />
        </button>
      </div>
      {request && <div className="recipe-request">{request}</div>}
      {m.questions.map((q) => (
        <div className="recipe-q" key={q.label}>
          <span className="recipe-label">{q.label}</span>
          <div className="recipe-opts" role="radiogroup" aria-label={q.label}>
            {q.options.map((o) => (
              <button
                key={o}
                role="radio"
                aria-checked={picked[q.label] === o}
                className={picked[q.label] === o ? "on" : ""}
                // A second click takes the answer back: blank is a valid answer.
                onClick={() => setPicked((old) => ({ ...old, [q.label]: old[q.label] === o ? "" : o }))}
              >
                {o}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="recipe-foot">
        <span className="recipe-hint">{t("recipe_hint")}</span>
        <button className="recipe-go" onClick={() => onStart(m.id, answers)}>
          {t("recipe_start")}
        </button>
      </div>
    </div>
  );
}
