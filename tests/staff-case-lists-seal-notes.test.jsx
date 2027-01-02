// Found December 24, 2026: the Campaign lead's Timeline tab showed the
// text of every note of every loaded case, and nothing was written to the
// member's Access history, which promises that only a summary goes unrecorded.
// No staff case list may show a note's text before the case has its entry.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const MARKED = "MARKED-NOTE the worker told me about a diagnosis";
const actor = { userId: "coordinator-1", chapterId: "chapter-1", role: "coordinator", mfaSatisfied: true };
const marked = (item, index) => ({
  ...item, subjectUserId: `member-${index}`,
  updates: [{ id: `note-${index}`, body: `${MARKED} ${index}`, createdAtValue: "2026-06-18T15:00:00Z", createdAt: "Jun 18" }], updatesTotal: 1,
});

function coordinatorDesk(lang, recordAccess, change = (cases) => cases) {
  const desk = structuredClone(fallbackData.coordinatorDesk);
  desk.cases = change(desk.cases.map(marked));
  const api = { loadDesk: vi.fn().mockResolvedValue(desk), loadCases: vi.fn().mockResolvedValue({ cases: desk.cases, nextCursor: null }), recordAccess };
  render(<LanguageProvider lang={lang}><CoordinatorView data={{ member: { initials: "TH" } }} api={api} accessActor={actor} onNotice={vi.fn()} /></LanguageProvider>);
  return desk.cases.filter((item) => item.status === "active");
}
const tab = (lang, view) => screen.findByRole("button", { name: new RegExp(`^${catalogue[lang][`coordinator.view${view}`]}`) });

describe.each(["en", "es"])("the Campaign lead's issue lists in %s", (lang) => {
  const sealed = catalogue[lang]["coordinator.timelineNoteSealed"];
  const openTimeline = async () => {
    fireEvent.click(await tab(lang, "Timeline"));
    return within(await screen.findByRole("region", { name: catalogue[lang]["coordinator.practicalTimelineTitle"] }));
  };

  it("show no note's text on any tab and say so in its place", async () => {
    expect(sealed).toBeTruthy();
    const cases = coordinatorDesk(lang, vi.fn());
    for (const view of ["Queue", "Outreach"]) {
      fireEvent.click(await tab(lang, view));
      expect(document.body).not.toHaveTextContent("MARKED-NOTE");
    }
    const timeline = await openTimeline();
    expect(document.body).not.toHaveTextContent("MARKED-NOTE");
    const rows = timeline.getAllByRole("button", { name: new RegExp(sealed.replace(/[()]/g, "\\$&")) });
    expect(rows).toHaveLength(cases.length);
    expect(rows[0]).toHaveTextContent(/2026/);
    for (const { memberName, reference } of cases) expect(rows.some((row) => row.textContent.includes(`${memberName} · ${reference}`))).toBe(true);
  });

  it("show the text of the picked case alone, and only once its entry was written", async () => {
    let write;
    const recordAccess = vi.fn(() => new Promise((resolve) => { write = resolve; }));
    const cases = coordinatorDesk(lang, recordAccess);
    const timeline = await openTimeline();
    const row = timeline.getAllByRole("button").find((node) => node.textContent.includes(sealed) && node.textContent.includes(cases[0].reference));
    fireEvent.click(row);
    expect(recordAccess).toHaveBeenCalledExactlyOnceWith(actor, { subjectUserId: cases[0].subjectUserId, action: "viewed_case", entityType: "case", entityId: cases[0].id });
    expect(document.body).not.toHaveTextContent("MARKED-NOTE");
    write({ ok: true });
    await waitFor(() => expect(row).toHaveTextContent(cases[0].updates[0].body));
    expect(timeline.getAllByText(/MARKED-NOTE/)).toHaveLength(1);
    expect(timeline.getAllByText(sealed)).toHaveLength(cases.length - 1);
  });

  it.each([["is refused", async () => ({ ok: false })], ["fails", async () => { throw new Error("offline"); }]])("stay sealed when the entry %s", async (_label, answer) => {
    const recordAccess = vi.fn(answer);
    coordinatorDesk(lang, recordAccess);
    const timeline = await openTimeline();
    fireEvent.click(timeline.getAllByRole("button").find((node) => node.textContent.includes(sealed)));
    await waitFor(() => expect(recordAccess).toHaveBeenCalledOnce());
    await recordAccess.mock.results[0].value.catch(() => {});
    await waitFor(() => expect(timeline.getAllByText(sealed).length).toBeGreaterThan(0));
    expect(document.body).not.toHaveTextContent("MARKED-NOTE");
  });
});

it("keeps the Steward's caseload free of note texts", async () => {
  const [item] = fallbackData.cases;
  const row = marked({ ...item, caseType: item.type, memberName: "Fictional worker", memberInitials: "FM", deadline: item.deadlineValue }, 0);
  render(<LanguageProvider lang="en"><StewardView data={{ member: { initials: "SO" } }} accessActor={actor} api={{ recordAccess: vi.fn(), loadDesk: async () => ({
    caseload: [row], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [],
    kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 },
  }) }} /></LanguageProvider>);
  await screen.findByText("Fictional worker");
  expect(document.body).not.toHaveTextContent("MARKED-NOTE");
});
