import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PeopleWaitingPage } from "../src/features/intakeQueue/PeopleWaitingPage.jsx";
import { intakeQueueCatalogue } from "../src/lib/i18n/intakeQueue.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// Record 12704 (People waiting, items 8, 11 and 12): the
// panel repeated the About this page card's sentence, drew an empty 90-day box
// with a dashed baseline beside "No new requests", and showed Newer, Page 1
// and Older on an empty list.
const ID = (n) => `1a7a0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ROW = {
  id: ID(1), kind: "invite", email: "alex@example.org", name: "Alex Fixtureperson", topic: null, locale: "en",
  organizationName: "Example Workers Local 12", role: null, sizeBand: null, state: null, phone: null,
  note: null, campaignCode: null, status: "new", operatorNote: null, statusChangedAt: null,
  lastSubmittedAt: "2026-11-18T15:00:00Z", createdAt: "2026-11-17T23:30:00Z",
};
const QUIET = {
  today: "2026-11-18",
  counts: [],
  topics: [],
  updatePeople: 0,
  daily: [{ day: "2026-11-17", updates: 0, join: 0, invite: 0 }, { day: "2026-11-18", updates: 0, join: 0, invite: 0 }],
};
const BUSY = { ...QUIET, daily: [{ day: "2026-11-17", updates: 1, join: 0, invite: 2 }, { day: "2026-11-18", updates: 0, join: 0, invite: 0 }] };

function renderPage({ summary = QUIET, rows = [], hasMore = false } = {}) {
  const requestReview = vi.fn(async (action) => {
    if (action === "summary") return summary;
    if (action === "list") return { requests: rows, hasMore, cursorSubmittedAt: rows.at(-1)?.lastSubmittedAt ?? null, cursorId: rows.at(-1)?.id ?? null };
    throw new Error(`unexpected ${action}`);
  });
  return render(<LanguageProvider lang="en"><PeopleWaitingPage requestReview={requestReview} /></LanguageProvider>);
}

const en = (key) => intakeQueueCatalogue.en[`intakeQueue.${key}`];

it("draws only the sentence for a quiet 90 days, and the bars once a request arrived", async () => {
  const { container, unmount } = renderPage();
  expect(await screen.findByText(en("trendEmpty"))).toBeInTheDocument();
  expect(container.querySelector(".xus-intake-bars")).toBeNull();
  unmount();
  const busy = renderPage({ summary: BUSY });
  await waitFor(() => expect(busy.container.querySelector(".xus-intake-bars")).not.toBeNull());
});

it("shows no pager on an empty list or a single page, and shows it when another page exists", async () => {
  const { container, unmount } = renderPage();
  expect(await screen.findByText(en("empty"))).toBeInTheDocument();
  expect(container.querySelector(".xus-verifier-pages")).toBeNull();
  expect(screen.queryByRole("button", { name: en("older") })).toBeNull();
  unmount();
  const single = renderPage({ rows: [ROW] });
  expect(await single.findByText(ROW.name)).toBeInTheDocument();
  expect(single.container.querySelector(".xus-verifier-pages")).toBeNull();
  single.unmount();
  const more = renderPage({ rows: [ROW], hasMore: true });
  expect(await more.findByRole("button", { name: en("older") })).toBeEnabled();
  expect(more.getByText("Page 1")).toBeInTheDocument();
});

it("says what the page is for once, in the About card, not again in the panel", async () => {
  renderPage();
  await screen.findByText(en("empty"));
  expect(en("intro")).toBeUndefined();
  expect(intakeQueueCatalogue.es["intakeQueue.intro"]).toBeUndefined();
  expect(screen.queryByText(/Everyone who asked Union Ground/)).toBeNull();
});
