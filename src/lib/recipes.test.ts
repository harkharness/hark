import { describe, expect, it } from "vitest";
import { recipeCall, unanswered, withAnswers, type Recipe } from "./recipes";

const design: Recipe = {
  command: "design",
  kind: "design",
  description: "Uma tela ou um fluxo, desenhado em pranchas",
  parts: "pranchas",
  source: "builtin",
  questions: [
    { label: "Tamanho", options: ["Desktop 1440x900", "Celular 390x844", "Os dois"] },
    { label: "Fidelidade", options: ["Rascunho em cinza", "Visual acabado"] },
  ],
};
const brief: Recipe = { command: "brief", kind: "doc", description: "", parts: null, source: "user", questions: [] };
const all = [design, brief];

describe("a message that calls a recipe", () => {
  it("starts with the command, and the rest is the request", () => {
    expect(recipeCall("/design tela de cobrança", all)).toEqual({ recipe: design, request: "tela de cobrança" });
    expect(recipeCall("/design", all)).toEqual({ recipe: design, request: "" });
    expect(recipeCall("/brief\nsobre o billing", all)?.request).toBe("sobre o billing");
  });

  it("is nothing else: another command, a longer word, a slash in the middle", () => {
    for (const text of ["/compact", "/designer x", "veja /design x", "design x", "", "/"]) {
      expect(recipeCall(text, all)).toBeNull();
    }
  });
});

describe("what a recipe still has to ask", () => {
  it("is every question the request did not answer", () => {
    expect(unanswered(design, "tela de cobrança").map((q) => q.label)).toEqual(["Tamanho", "Fidelidade"]);
  });

  it("leaves out a question whose option the request already names", () => {
    expect(unanswered(design, "tela de cobrança, rascunho em cinza").map((q) => q.label)).toEqual(["Tamanho"]);
  });

  it("leaves out a question answered by its label, whatever the answer", () => {
    expect(unanswered(design, "tela de cobrança\nTamanho: tablet\nFidelidade: Visual acabado")).toEqual([]);
  });

  it("is nothing for a recipe that asks nothing", () => {
    expect(unanswered(brief, "qualquer coisa")).toEqual([]);
  });
});

describe("the answers of the form", () => {
  it("ride under the request as lines the person can read", () => {
    const text = withAnswers("/design tela de cobrança", [
      ["Tamanho", "Os dois"],
      ["Fidelidade", "Visual acabado"],
    ]);
    expect(text).toBe("/design tela de cobrança\nTamanho: Os dois\nFidelidade: Visual acabado");
    // And the form has nothing left to ask about them.
    expect(unanswered(design, recipeCall(text, all)!.request)).toEqual([]);
  });

  it("a question left open is not sent, and is not asked twice", () => {
    const text = withAnswers("/design tela de cobrança", [["Tamanho", "Os dois"]]);
    expect(text).toBe("/design tela de cobrança\nTamanho: Os dois");
  });
});
