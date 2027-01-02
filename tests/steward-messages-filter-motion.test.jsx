// UX-UG-AUDIT-WEB-MOTION-TRANSITIONS-HOVER-20261207 (#12831), steward
// messages area, finding U04-84 (Union green, steward hat): switching the
// messages filter to "Awaiting reply" replaced the list and its count in one
// frame with no press on the chip. Now the old rows dim while the new filter
// loads, the new rows fade in when page one arrives, and the chip presses.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StewardView } from "../src/views/StewardView.jsx";

const thread = (id, memberName, awaitingReply) => ({ id, memberName, memberInitials: memberName.slice(0, 2).toUpperCase(), preview: "Latest note", updatedAt: "2026-08-05T12:00:00Z", awaitingReply });

const desk = {
  caseload: [], caseloadUnavailable: false, caseloadTruncated: false, caseUpdatesUnavailable: false,
  queue: [], queueCursor: null, queueTotal: 0,
  threads: [thread("t1", "Devon Pratt", true), thread("t2", "Renata Cole", false)], threadsCursor: null, threadsTotal: 2,
  broadcasts: [], broadcastsCursor: null, broadcastsTotal: 0,
  formsInbox: [], formsCursor: null, formsTotal: 0, formTemplateVersions: [],
  kpis: { openRequests: 0, membersCovered: 12, awaitingReply: 1, broadcasts30d: 0 },
};

const emptyPage = { rows: [], nextCursor: null, total: 0 };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function renderDesk(loadThreads) {
  const api = {
    loadDesk: vi.fn().mockResolvedValue(desk),
    triage: vi.fn(), reply: vi.fn(), publish: vi.fn(), retract: vi.fn(),
    startFormReview: vi.fn(), approveForm: vi.fn(), returnForm: vi.fn(), approveAndOpenCase: vi.fn(), scan: vi.fn(),
    loadRequests: vi.fn().mockResolvedValue(emptyPage),
    loadThreads,
    loadForms: vi.fn().mockResolvedValue(emptyPage),
    loadBroadcasts: vi.fn().mockResolvedValue(emptyPage),
    loadThreadMessages: vi.fn().mockResolvedValue({ messages: [], earlierCursor: null, total: 0 }),
  };
  render(<StewardView data={{ member: { initials: "SO" }, events: [] }} api={api} onNotice={() => {}} />);
}

const messages = () => document.getElementById("steward-messages");

describe("steward messages: filter switch motion", () => {
  it("dims the old rows while the new filter loads, then restarts the row fade on each settled page one", async () => {
    const pending = deferred();
    const loadThreads = vi.fn(() => pending.promise);
    renderDesk(loadThreads);
    await screen.findByRole("button", { name: /Devon Pratt/ });
    // The seeded first page is still: no fade, not busy.
    expect(messages()).not.toHaveAttribute("data-rows-swap");
    expect(messages()).not.toHaveAttribute("aria-busy");

    fireEvent.click(within(messages()).getByRole("button", { name: "Awaiting reply" }));
    expect(within(messages()).getByRole("button", { name: "Awaiting reply" })).toHaveAttribute("aria-pressed", "true");
    expect(messages()).toHaveAttribute("aria-busy", "true");
    expect(messages()).not.toHaveAttribute("data-rows-swap");
    await act(async () => { pending.resolve({ rows: [thread("t1", "Devon Pratt", true)], nextCursor: null, total: 1 }); });
    expect(messages()).not.toHaveAttribute("aria-busy");
    expect(messages()).toHaveAttribute("data-rows-swap", "a");

    // Back on the default filter the desk's own first page is adopted at
    // once, with no read: it still fades in.
    fireEvent.click(within(messages()).getByRole("button", { name: "All" }));
    expect(messages()).not.toHaveAttribute("aria-busy");
    expect(messages()).toHaveAttribute("data-rows-swap", "b");
    expect(within(messages()).getByRole("button", { name: /Renata Cole/ })).toBeInTheDocument();
  });

  it("keeps the last fade when page one fails, so the failure is not drawn arriving", async () => {
    const pending = deferred();
    renderDesk(vi.fn(() => pending.promise));
    await screen.findByRole("button", { name: /Devon Pratt/ });
    fireEvent.click(within(messages()).getByRole("button", { name: "Awaiting reply" }));
    await act(async () => { pending.reject(new Error("offline")); });
    expect(messages()).not.toHaveAttribute("aria-busy");
    expect(messages()).not.toHaveAttribute("data-rows-swap");
  });

  it("styles the dim, the fade behind no-preference and the press with its Reduce Motion reset", () => {
    const css = readFileSync("src/views/stewardQueueMotion.css", "utf8");
    expect(css).toMatch(/\.cwk-panel\[aria-busy="true"\] > \.cwk-row \{ opacity: \.6; \}/);
    const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(motion).toMatch(/\[data-rows-swap="a"\] > \.cwk-row \{ animation-name: steward-rows-swap-a; \}/);
    expect(motion).toMatch(/\[data-rows-swap="b"\] > \.cwk-row \{ animation-name: steward-rows-swap-b; \}/);
    expect(css).toMatch(/\.cwk-toolbar > \.cwk-btn\[aria-pressed\]:active \{ transform: scale\(\.96\); \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n {2}\.cwk-toolbar > \.cwk-btn\[aria-pressed\]:active \{ transform: none; \}/);
    expect(readFileSync("src/views/StewardView.jsx", "utf8")).toContain('import "./stewardQueueMotion.css";');
  });
});
