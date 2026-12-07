/**
 * Recipes, on the window's side: a command that carries its own script
 * (`/design`, `/slides`, `/doc`, `/sheet`, and the person's own). The
 * script itself never comes here: the shell adds it where the message is
 * handed to the agent (`domain::recipes` in the core). The window only
 * needs to know that a message calls a recipe, what the recipe still has
 * to ask before the agent spends anything, and how the answers are said.
 *
 * Pure. `recipeCall` reads a message the way the core's `call` does.
 */

export type RecipeQuestion = { label: string; options: string[] };

export type Recipe = {
  command: string;
  /** The kind of page it makes (`design`, `slides`, `doc`, `sheet`…), or empty. */
  kind: string;
  description: string;
  questions: RecipeQuestion[];
  parts: string | null;
  /** Hark's own, or a file in the person's recipes folder. */
  source: "builtin" | "user";
};

/** The recipe a typed message calls, and the request after the command. */
export function recipeCall(text: string, recipes: Recipe[]): { recipe: Recipe; request: string } | null {
  if (!text.startsWith("/")) return null;
  const rest = text.slice(1);
  const end = rest.search(/\s/);
  const name = end < 0 ? rest : rest.slice(0, end);
  const recipe = recipes.find((r) => r.command === name);
  return recipe ? { recipe, request: end < 0 ? "" : rest.slice(end).trim() } : null;
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * The questions the request leaves open. One is answered when the
 * request names one of its options, or has a line that starts with its
 * label and a colon (which is how the form's own answers are written:
 * what was asked once is not asked again).
 */
export function unanswered(recipe: Recipe, request: string): RecipeQuestion[] {
  const said = fold(request);
  const lines = said.split("\n").map((l) => l.trim());
  return recipe.questions.filter((q) => {
    const label = `${fold(q.label)}:`;
    return !lines.some((l) => l.startsWith(label)) && !q.options.some((o) => said.includes(fold(o)));
  });
}

/** The message with the form's answers under it, one readable line each. */
export function withAnswers(text: string, answers: [label: string, option: string][]): string {
  return [text.trimEnd(), ...answers.map(([label, option]) => `${label}: ${option}`)].join("\n");
}
