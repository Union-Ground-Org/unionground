// @vitest-environment jsdom
// #13168: a steward's Home counts down to the next step deadline on the cases
// they handle, from the steward desk's own caseload read, and says so when
// that read fails.
import { readFileSync } from "node:fs";
import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { NextDeadlineCard } from "../src/features/memberHome/FernHome.jsx";
import { useStewardDeadlineCases } from "../src/features/memberHome/useStewardDeadlineCases.js";
import { loadStewardDesk } from "../src/lib/memberApi.js";

const handled = { id: "case-9", reference: "GR-31", status: "active", step: "Step 2",
  nextDeadline: { kind: "step", label: "Step 2 reply", dueOn: "2026-12-04", missed: false, timeZone: "America/New_York" } };

afterEach(() => { vi.useRealTimers(); });

describe("the steward's next deadline", () => {
  it("reads the desk's caseload only, keeps active cases, and reads again for a new scope", async () => {
    const loadDesk = vi.fn().mockResolvedValue({ caseload: [handled, { ...handled, id: "case-10", status: "resolved" }] });
    const { result, rerender } = renderHook(({ scope }) => useStewardDeadlineCases(loadDesk, true, scope), { initialProps: { scope: "u:o:0" } });
    await waitFor(() => expect(result.current).toEqual({ cases: [handled], unavailable: false }));
    expect(loadDesk).toHaveBeenCalledWith({ caseloadOnly: true });
    rerender({ scope: "u:o:1" });
    await waitFor(() => expect(loadDesk).toHaveBeenCalledTimes(2));
  });

  it("reads nothing off the steward hat, and says unavailable when the read fails", async () => {
    const idle = vi.fn();
    const { result: off } = renderHook(() => useStewardDeadlineCases(idle, false, "u:o:0"));
    expect(off.current).toBeNull();
    expect(idle).not.toHaveBeenCalled();
    const failing = vi.fn().mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useStewardDeadlineCases(failing, true, "u:o:0"));
    await waitFor(() => expect(result.current).toEqual({ cases: [], unavailable: true }));
  });

  // Tooling ledger 1320: the desk resolves a failed caseload read with
  // caseloadUnavailable, which is unavailable, never "no deadlines".
  it("says unavailable when the desk could not read the caseload", async () => {
    const loadDesk = vi.fn().mockResolvedValue({ caseload: [], caseloadUnavailable: true });
    const { result } = renderHook(() => useStewardDeadlineCases(loadDesk, true, "u:o"));
    await waitFor(() => expect(result.current).toEqual({ cases: [], unavailable: true }));
  });

  // Ledger 1570: a failed step-deadline read is unavailable too, never a
  // countdown to each case's own date.
  it("says unavailable when the desk could not read the step deadlines", async () => {
    const loadDesk = vi.fn().mockResolvedValue({ caseload: [handled], caseClocksUnavailable: true });
    const { result } = renderHook(() => useStewardDeadlineCases(loadDesk, true, "u:o"));
    await waitFor(() => expect(result.current).toEqual({ cases: [], unavailable: true }));
  });

  // Tooling ledger 1320: a new attempt (a Home arrival, a Try again) reads
  // again in the same scope and keeps the last countdown while it does.
  it("reads again for a new attempt and keeps the last countdown on screen meanwhile", async () => {
    let answer;
    const loadDesk = vi.fn()
      .mockResolvedValueOnce({ caseload: [handled] })
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const { result, rerender } = renderHook(({ attempt }) => useStewardDeadlineCases(loadDesk, true, "u:o", attempt), { initialProps: { attempt: "0:1" } });
    await waitFor(() => expect(result.current).toEqual({ cases: [handled], unavailable: false }));
    rerender({ attempt: "0:2" });
    await waitFor(() => expect(loadDesk).toHaveBeenCalledTimes(2));
    expect(result.current).toEqual({ cases: [handled], unavailable: false });
    answer({ caseload: [] });
    await waitFor(() => expect(result.current).toEqual({ cases: [], unavailable: false }));
  });

  // Ledger 1570, #13812: through the desk's real read, two
  // step-deadline batches (101 active cases), batch one read and batch two
  // failed. Home says it could not load rather than counting down.
  it("says unavailable on Home when one of the desk's step-deadline batches failed", async () => {
    const active = Array.from({ length: 101 }, (_, i) => ({ id: `case-${i}`, user_id: "member-b", status: "active", deadline: "2026-12-30", updated_at: "2026-10-13T12:00:00Z" }));
    let caseReads = 0;
    let clockReads = 0;
    const answers = {
      member_cases: () => (caseReads++ === 0 ? { data: active, error: null } : { data: [], error: null }),
      casework_deadlines: () => (clockReads++ === 0
        ? { data: [{ case_id: "case-0", id: "step-1", label: "Step 2 reply", due_at: "2026-12-11T22:00:00Z", status: "active", time_zone: "America/New_York" }], error: null }
        : { data: null, error: { code: "57014", message: "statement timeout" } }),
    };
    const client = {
      auth: { getSession: async () => ({ data: { session: { user: { id: "steward-a" } } } }) },
      rpc: vi.fn(() => Promise.resolve({ data: [], error: null })),
      from: vi.fn((name) => {
        const chain = new Proxy({}, { get: (_, key) => key === "then"
          ? (...args) => Promise.resolve(answers[name]?.() ?? { data: [], error: null }).then(...args) : () => chain });
        return chain;
      }),
    };
    const loadDesk = (options) => loadStewardDesk(client, options);
    const { result } = renderHook(() => useStewardDeadlineCases(loadDesk, true, "u:o"));
    await waitFor(() => expect(result.current).toEqual({ cases: [], unavailable: true }));
    expect(clockReads).toBe(2);
  });

  it("is read again on each arrival at Home, in App", () => {
    const source = readFileSync("src/App.jsx", "utf8");
    // Ledger 1575: only a move to Home from another view counts, never the
    // page's first view, so a page opening on Home reads the caseload once.
    expect(source).toContain("const lastHomeView = useRef(view);");
    expect(source).toContain('if (view === "today" && lastHomeView.current !== "today") setHomeArrival((count) => count + 1);');
    expect(source).toContain('`${session?.user?.id ?? "demo"}:${currentOrganizationId ?? ""}`, `${homeReadAttempt}:${homeArrival}`);');
  });

  it("counts down to the step on a handled case and opens it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T17:00:00Z"));
    const onOpenCase = vi.fn();
    render(<LanguageProvider lang="en"><NextDeadlineCard cases={[handled]} unavailable={false} onOpenCase={onOpenCase} /></LanguageProvider>);
    const card = within(screen.getByRole("region", { name: "Next deadline" }));
    expect(card.getByText(/GR-31/)).toBeVisible();
    expect(card.getByText("3", { selector: ".sr-only" })).toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Open issue" }));
    expect(onOpenCase).toHaveBeenCalledWith("case-9");
  });
});
