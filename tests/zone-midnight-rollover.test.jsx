// #9446 W1: a cached mixed-zone projection changes its chosen deadline at
// the first candidate's midnight, without reloading the dashboard.
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { withNextDeadlines } from "../src/lib/caseNextDeadline.js";
import { CasesView } from "../src/views/CasesView.jsx";
import { WhatMattersNowCard } from "../src/features/memberHome/WhatMattersNowCard.jsx";
import { NextDeadlineCard } from "../src/features/memberHome/FernHome.jsx";
import { useZoneCalendarDay } from "../src/lib/useZoneCalendarDay.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";

const BEFORE = new Date("2026-11-25T09:59:30Z");
const MIDNIGHT = new Date("2026-11-25T10:00:00Z");
const STEP = { case_id: "case-k", id: "step-k", label: "Employer answer", due_at: "2026-11-26T09:00:00Z", status: "active", time_zone: "Pacific/Kiritimati" };

function cachedCase() {
  const [item] = withNextDeadlines([{ id: "case-k", deadline: "2026-11-26", time_zone: "America/New_York" }], [STEP], undefined, undefined, BEFORE);
  return JSON.parse(JSON.stringify({
    ...item, reference: "GR-42", title: "Overtime grievance", type: "Pay", articles: "", step: "Intake", status: "active",
    deadline: "Nov 26, 2026", deadlineValue: "2026-11-26", timeZone: item.time_zone, overdue: false, updates: [], files: [],
  }));
}

function mount(surface, item) {
  const data = { member: { id: "member-k", chapterId: "chapter-k" }, cases: [item], planItems: [], events: [],
    organizationConfiguration: { switches: { "features.home.what_matters_now": true } } };
  return render(<LanguageProvider lang="en">{surface === "cases" ? <CasesView data={data} />
    : surface === "priority" ? <WhatMattersNowCard data={data} />
      : <NextDeadlineCard cases={[item]} memberTimeZone="America/New_York" />}</LanguageProvider>);
}

function expectStep(surface) {
  if (surface === "countdown") {
    const card = within(screen.getByRole("region", { name: "Next deadline" }));
    expect(card.getByText(/GR-42.*Employer answer/)).toBeVisible();
    expect(card.getByText("Due today")).toBeVisible();
  } else {
    expect(screen.getByText(/Employer answer deadline today/)).toBeVisible();
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(BEFORE);
});
afterEach(() => { vi.useRealTimers(); });

describe.each(["cases"])("%s keeps cached mixed-zone deadlines current", (surface) => {
  it("redraws at Kiritimati midnight, before New York midnight or the next minute tick", () => {
    const item = cachedCase();
    expect(item.nextDeadline).toMatchObject({ kind: "case", timeZone: "America/New_York" });
    mount(surface, item);
    expect(screen.queryByText(/Employer answer/)).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(29_999); });
    expect(screen.queryByText(/Employer answer/)).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1); });
    expectStep(surface);
    // Rendering must not mutate the cached snapshot or its load-time choice.
    expect(item.nextDeadline.kind).toBe("case");
  });

  it.each(["focus", "visibilitychange"])("catches up after a sleeping tab on %s and schedules the following midnight", (event) => {
    mount(surface, cachedCase());
    vi.setSystemTime(new Date("2026-11-25T11:00:00Z"));
    if (event === "focus") fireEvent.focus(window);
    else fireEvent(document, new Event("visibilitychange"));
    expectStep(surface);
    act(() => { vi.advanceTimersByTime(23 * 60 * 60 * 1000); });
    if (surface === "countdown") {
      expect(within(screen.getByRole("region", { name: "Next deadline" })).getByText("Late")).toBeVisible();
    } else expect(screen.getByText(/Employer answer deadline passed 1 day ago/)).toBeVisible();
  });
});

it.each([false, true])("keeps the retained case layout current and its open/closed cases usable (desktop=%s)", (desktop) => {
  const item = { ...cachedCase(), step: "Step 2", stewardName: "Sam Okafor",
    updates: [{ id: "note-k", body: "Employer response requested", created_at: "2026-11-24T12:00:00Z" }] };
  const resolved = { ...item, id: "case-resolved", reference: "GR-41", title: "Resolved overtime case", status: "resolved" };
  // Proxy and Fern both use FernCaseCards. This explicitly exercises the
  // retained fallback layouts, which consume the same refreshed projection.
  render(<WorkspaceThemeContext.Provider value={null}><LanguageProvider lang="en">
    <CasesView data={{ cases: [item, resolved] }} desktop={desktop} />
  </LanguageProvider></WorkspaceThemeContext.Provider>);
  expect(screen.getByText(/Employer response requested/)).toBeVisible();
  expect(screen.queryByText(/Employer answer deadline today/)).not.toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(screen.getByText(/Employer answer deadline today/)).toBeVisible();

  function openAndClose(button, title, id) {
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: title });
    expect(dialog).toBeVisible();
    expect(new URLSearchParams(window.location.search).get("case")).toBe(id);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).has("case")).toBe(false);
  }
  openAndClose(screen.getByRole("button", { name: /Overtime grievance/ }), item.title, item.id);
  if (desktop) openAndClose(screen.getByRole("button", { name: /Latest.*Employer response requested/ }), item.title, item.id);
  openAndClose(screen.getByRole("button", { name: /GR-41.*Resolved overtime case/ }), resolved.title, resolved.id);
});

it("reschedules when shown zones change, ignores a hidden tab event, and removes its timer on unmount", () => {
  const { result, rerender, unmount } = renderHook(({ zones }) => useZoneCalendarDay(zones),
    { initialProps: { zones: ["America/New_York"] } });
  const initial = result.current.getTime();
  rerender({ zones: ["America/New_York", "Pacific/Kiritimati", "Pacific/Kiritimati"] });
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(result.current.getTime()).toBe(MIDNIGHT.getTime());
  vi.setSystemTime(new Date("2026-11-25T11:00:00Z"));
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  expect(result.current.getTime()).toBe(MIDNIGHT.getTime());
  visibility.mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  expect(result.current.getTime()).toBeGreaterThan(initial);
  expect(result.current.toISOString()).toBe("2026-11-25T11:00:00.000Z");
  visibility.mockRestore();
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  ["2026-03-08T05:00:00Z", 23],
  ["2026-11-01T04:00:00Z", 25],
])("waits for the actual next New York midnight from %s", (instant, hours) => {
  vi.setSystemTime(new Date(instant));
  const { result } = renderHook(() => useZoneCalendarDay(["America/New_York"]));
  act(() => { vi.advanceTimersByTime(hours * 60 * 60 * 1000 - 1); });
  expect(result.current.toISOString()).toBe(new Date(instant).toISOString());
  act(() => { vi.advanceTimersByTime(1); });
  expect(result.current.getTime()).toBe(Date.parse(instant) + hours * 60 * 60 * 1000);
});
