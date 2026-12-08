import { describe, expect, it } from "vitest";
import conf from "../../src-tauri/tauri.conf.json";
import { frameScripts } from "./artifactView";

/**
 * A page's frame is a srcdoc: it inherits the window's policy
 * (src-tauri/tauri.conf.json), and that policy lets no inline script
 * run. Hark's own frame scripts (the deck's pager, the in-place editor,
 * the piece picker) are let in one by one, by the hash of their text.
 * Change one of them and this test says which hash the policy needs.
 */
describe("the window's policy and Hark's frame scripts", () => {
  const policy: string = conf.app.security.csp["script-src"];
  const hashOf = async (body: string) => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)));
    return `'sha256-${btoa(String.fromCharCode(...digest))}'`;
  };

  it("lets each of Hark's frame scripts run, by its hash", async () => {
    const hashes = await Promise.all(frameScripts().map(hashOf));
    expect(hashes.length).toBeGreaterThanOrEqual(4);
    expect(policy.split(/\s+/).filter((s) => s.startsWith("'sha256-")).sort(), `script-src should be: 'self' ${hashes.join(" ")}`).toEqual([...hashes].sort());
  });
  it("lets nothing else inline run: a page's own scripts stay out", () => {
    expect(policy).not.toContain("unsafe-inline");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy.split(/\s+/)[0]).toBe("'self'");
  });
});
