// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import marker from "../../crates/hark-core/src/domain/browser_mark.js?raw";

/**
 * The marker Hark evaluates in a page of the browser panel
 * (domain::browser_marks injects it). It runs in somebody else's page:
 * here, in a page made for the test. `send` stands for the trip to a
 * `hark-mark:` address that the shell cancels and reads.
 */
const install = (send: (address: string) => void) => (0, eval)(marker)("tok", send) as void;
const off = () => (window as unknown as { __harkMarkOff?: () => void }).__harkMarkOff?.();
/** The marks in the last address the marker went to. */
const said = (send: ReturnType<typeof vi.fn>) => {
  const address = send.mock.calls[send.mock.calls.length - 1][0] as string;
  expect(address.startsWith("hark-mark://marks?t=tok&d=")).toBe(true);
  return JSON.parse(decodeURIComponent(address.slice("hark-mark://marks?t=tok&d=".length))) as { p: string[]; t: string; h: string }[];
};

beforeEach(() => {
  document.body.innerHTML = `
    <header><nav><a href="/a">Home</a><a href="/pricing" class="nav-link">Pricing</a></nav></header>
    <main>
      <section id="checkout"><h1>Checkout</h1>
        <div><div><div><div><div><div><span class="deep">Deep</span></div></div></div></div></div></div>
        <button id="pay" class="btn primary" data-x="1">Pay   now</button>
        <div data-part="Summary card"><b>Total</b></div>
      </section>
    </main>`;
});
afterEach(() => {
  off();
  document.body.innerHTML = "";
});

describe("the marker a page of the browser panel runs", () => {
  it("says marking is on, with nothing marked yet", () => {
    const send = vi.fn();
    install(send);
    expect(send).toHaveBeenCalledWith("hark-mark://marks?t=tok&d=%5B%5D");
  });

  it("marks what is clicked, keeps the click from the page, and unmarks on another click", () => {
    const send = vi.fn();
    const pageHeard = vi.fn();
    const pay = document.getElementById("pay")!;
    pay.addEventListener("click", pageHeard);
    install(send);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    pay.dispatchEvent(click);
    expect(pageHeard).not.toHaveBeenCalled();
    expect(click.defaultPrevented).toBe(true);
    expect(said(send)).toEqual([{ p: ["#pay"], t: "Pay now", h: '<button id="pay" class="btn primary" data-x="1">' }]);
    document.querySelector(".nav-link")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(said(send).map((m) => m.t)).toEqual(["Pay now", "Pricing"]);
    pay.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(said(send).map((m) => m.t)).toEqual(["Pricing"]);
  });

  it("names an element by the nearest id or name, then the tag and its order, a few steps at most", () => {
    const send = vi.fn();
    install(send);
    const mark = (sel: string) => {
      document.querySelector(sel)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      const all = said(send);
      return all[all.length - 1].p;
    };
    expect(mark(".nav-link")).toEqual(["header[1]", "nav[1]", "a[2]"]);
    expect(mark("h1")).toEqual(["#checkout", "h1[1]"]);
    expect(mark("[data-part] b")).toEqual(["Summary card", "b[1]"]);
    // Deep under the id: the innermost steps, the element itself always there.
    const deep = mark(".deep");
    expect(deep).toHaveLength(5);
    expect(deep[deep.length - 1]).toBe("span[1]");
  });

  it("draws over the page without becoming part of what is marked", () => {
    const send = vi.fn();
    install(send);
    const layer = document.querySelector("[data-hark-mark]")!;
    expect(layer).toBeTruthy();
    document.getElementById("pay")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(layer.textContent).toContain("1");
    // Its own layer is never a mark.
    layer.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(said(send)).toHaveLength(1);
  });

  it("stops at twenty marks", () => {
    const send = vi.fn();
    document.body.innerHTML = Array.from({ length: 30 }, (_, i) => `<p>line ${i}</p>`).join("");
    install(send);
    document.querySelectorAll("p").forEach((p) => p.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(said(send)).toHaveLength(20);
  });

  it("leaves the page as it was when marking is turned off", () => {
    const send = vi.fn();
    const pageHeard = vi.fn();
    const pay = document.getElementById("pay")!;
    pay.addEventListener("click", pageHeard);
    install(send);
    pay.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    off();
    expect(document.querySelector("[data-hark-mark]")).toBeNull();
    const calls = send.mock.calls.length;
    pay.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(pageHeard).toHaveBeenCalledTimes(1);
    expect(send.mock.calls.length).toBe(calls);
    // Turned on again over itself: one layer, a clean list.
    install(send);
    install(send);
    expect(document.querySelectorAll("[data-hark-mark]")).toHaveLength(1);
    expect(said(send)).toEqual([]);
  });
});
