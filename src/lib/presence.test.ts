import { describe, expect, it } from "vitest";
import { presence } from "./presence";

describe("presence", () => {
  it("is nothing when no turn runs", () => {
    expect(presence(undefined, false)).toBeNull();
  });

  it("is planning before the page exists, thinking after", () => {
    expect(presence({ kind: "thinking" }, false)).toBe("planning");
    expect(presence({ kind: "thinking" }, true)).toBe("thinking");
  });

  it("is writing while a tool call is being written", () => {
    expect(presence({ kind: "calling" }, false)).toBe("writing");
    expect(presence({ kind: "calling" }, true)).toBe("writing");
  });

  it("is saving while a tool that writes a file runs, working for any other", () => {
    expect(presence({ kind: "tool", name: "Write" }, true)).toBe("saving");
    expect(presence({ kind: "tool", name: "Edit" }, true)).toBe("saving");
    expect(presence({ kind: "tool", name: "MultiEdit" }, true)).toBe("saving");
    expect(presence({ kind: "tool", name: "Bash" }, true)).toBe("working");
    expect(presence({ kind: "tool", name: "Read" }, false)).toBe("working");
  });

  it("is reporting while the agent says what it did", () => {
    expect(presence({ kind: "writing" }, true)).toBe("reporting");
  });

  it("is waiting when the turn waits on something else", () => {
    expect(presence({ kind: "waiting", label: "na fila" }, true)).toBe("waiting");
  });
});
