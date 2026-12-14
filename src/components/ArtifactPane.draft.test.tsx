// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { t } from "../lib/i18n";
import { took, type Drafts } from "../lib/pageDraft";

const tree = {
  nodes: [
    { id: "adr-004", title: "ADR 004: one window", path: "decisions/adr-004.md", parent: null, kind: "doc", origin: null, links: [], updated_at: "2026-11-10T10:00:00Z" },
    { id: "home", title: "Home", path: "home.html", parent: null, kind: "doc", origin: null, links: [], updated_at: "2026-11-10T10:00:00Z" },
  ],
  order: {},
};
const saved: Record<string, string> = { "adr-004": "# ADR 004: one window\n\nThe saved text.", home: "<h1>Saved home</h1>" };

// Every call the pane makes, by name: reads answer, anything else is
// only recorded, so a write would show.
const ipc = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("../lib/ipc", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const answers: Record<string, (...args: string[]) => unknown> = {
    artifactsTree: () => tree,
    artifactsSpaces: () => [{ name: "tulipa", project: "/p/tulipa", pages: 2 }],
    artifactRead: (_space, id) => {
      const node = tree.nodes.find((n) => n.id === id)!;
      return { node, text: saved[id], abs: `/Users/ana/.hark/artifacts/tulipa/${node.path}`, breadcrumb: [] };
    },
    artifactComments: () => [],
    fileRead: () => ({ content: saved["adr-004"], truncated: false }),
  };
  return Object.fromEntries(
    Object.keys(real).map((name) => [
      name,
      (...args: string[]) => {
        ipc.calls.push(name);
        return Promise.resolve(answers[name]?.(...args));
      },
    ]),
  );
});

import { ArtifactPane } from "./Artifacts";
import MakingPane from "./MakingPane";

beforeEach(() => {
  ipc.calls.length = 0;
});
afterEach(cleanup);

const base = {
  onSel: () => {},
  colourOf: () => undefined,
  onOpenTask: () => {},
  onTakeTo: () => {},
  onSendTo: () => {},
  recentChats: [],
};
const drafts = (path: string, text: string, done = false): Drafts => took({}, { space: "tulipa", path, text, done });
/** What changes a page: nothing of the kind may be called for a draft. */
const CHANGES = /write|save|create|delete|remove|move|rename|restore|revert|accept|send|open|run|spawn|terminal/i;

describe("a page tab while the agent writes that page again", () => {
  it("shows the text so far over the page, marked as being written", async () => {
    const { container, getByRole } = render(<ArtifactPane sel={{ space: "tulipa", id: "home" }} tick={0} drafts={drafts("home.html", "<h1>New home</h1><p>half")} {...base} />);
    await waitFor(() => expect(container.querySelector(".draft")).toBeTruthy());
    expect(getByRole("status").textContent).toBe(t("draft_writing"));
    const frame = container.querySelector(".draft iframe.front")!;
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("<h1>New home</h1>");
  });

  it("leaves the saved page as it was: nothing is written for a draft", async () => {
    const { container } = render(<ArtifactPane sel={{ space: "tulipa", id: "home" }} tick={0} drafts={drafts("home.html", "<h1>New home</h1>", true)} {...base} />);
    await waitFor(() => expect(container.querySelector(".draft")).toBeTruthy());
    // The saved page is still the one in the pane, under the preview.
    const page = container.querySelector("iframe.art-frame")!;
    expect(page.getAttribute("srcdoc")).toContain("<h1>Saved home</h1>");
    expect(page.getAttribute("srcdoc")).not.toContain("New home");
    expect(ipc.calls.filter((name) => CHANGES.test(name))).toEqual([]);
  });

  it("another page being written is not this tab's business", async () => {
    const { container, getByText } = render(<ArtifactPane sel={{ space: "tulipa", id: "adr-004" }} tick={0} drafts={drafts("home.html", "<h1>New home</h1>")} {...base} />);
    await waitFor(() => expect(getByText("ADR 004: one window", { selector: "b" })).toBeTruthy());
    expect(container.querySelector(".draft")).toBeNull();
  });

  it("the same file in another space is another page", async () => {
    const other = took({}, { space: "outra", path: "home.html", text: "<h1>Other</h1>", done: false });
    const { container } = render(<ArtifactPane sel={{ space: "tulipa", id: "home" }} tick={0} drafts={other} {...base} />);
    await waitFor(() => expect(container.querySelector("iframe.art-frame")).toBeTruthy());
    expect(container.querySelector(".draft")).toBeNull();
  });

  it("gives way to the page once the write landed and the page was read again", async () => {
    const { container, rerender } = render(<ArtifactPane sel={{ space: "tulipa", id: "home" }} tick={0} drafts={drafts("home.html", "<h1>New home</h1>", true)} {...base} />);
    await waitFor(() => expect(container.querySelector(".draft")).toBeTruthy());
    saved.home = "<h1>New home</h1>";
    rerender(<ArtifactPane sel={{ space: "tulipa", id: "home" }} tick={1} drafts={{}} {...base} />);
    await waitFor(() => expect(container.querySelector(".draft")).toBeNull());
    expect(container.querySelector("iframe.art-frame")!.getAttribute("srcdoc")).toContain("<h1>New home</h1>");
    saved.home = "<h1>Saved home</h1>";
  });
});

describe("the tab that waits for a page", () => {
  const making = { command: "doc", pageKind: "doc", request: "the week's note", doing: "Writing…" };

  it("shows the page as it is written, when the agent says it", () => {
    const { container, queryByText } = render(<MakingPane {...making} draft={{ space: "tulipa", path: "semana.md", text: "# Semana\n\nSegunda", done: false }} />);
    expect(container.querySelector(".draft h1")?.textContent).toBe("Semana");
    expect(queryByText(t("making_hint"))).toBeNull();
    expect(ipc.calls.filter((name) => CHANGES.test(name))).toEqual([]);
  });

  it("waits as before with an agent that says nothing until the page is there", () => {
    const { container, getByText } = render(<MakingPane {...making} />);
    expect(container.querySelector(".draft")).toBeNull();
    expect(getByText(t("making_hint"))).toBeTruthy();
  });
});
