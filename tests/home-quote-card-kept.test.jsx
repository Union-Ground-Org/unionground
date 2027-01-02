// #15800: Home draws its cards first and the rearranging controls once their
// chunk arrives, and that step draws the board afresh. The learning quote card
// read its policy and its item again there, and was off the page until both
// were answered, so the cards below it jumped up and down again.
import { render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { TodayView } from "../src/views/TodayView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const chunk = vi.hoisted(() => { const gate = {}; gate.ready = new Promise((resolve) => { gate.release = resolve; }); return gate; });
vi.mock("../src/features/memberHome/HomeBoardInteractive.jsx", async (importOriginal) => {
  const actual = await importOriginal();
  await chunk.ready;
  return actual;
});

const quote = {
  id: "item-1", scope: "chapter", organization_id: "org", chapter_id: "north", kind: "quote", locale: "en", locale_state: "reviewed", audience: "all", status: "published",
  title: "Home quote", body: "Quote body.", attribution: "", source: "", rights_note: "Written by staff.", review_note: "Checked.", bullets: [], direction: "", topics: [], tone: "",
  learning_outcome: "", factual_claims: false, priority: 0, is_default: false, starts_at: new Date(Date.now() - 3_600_000).toISOString(), ends_at: null, revision: 2, provenance: {},
};
const answers = {
  get_learning_policy: { organizationId: "org", chapterId: "north", quotesEnabled: true, lessonsEnabled: true, homeHidden: false, canManage: false, isPlatformOwner: false, version: "1:0:0:false" },
  list_learning_content: { hasMore: false, items: [quote] },
};

it("keeps the quote card on the phone and the desktop Home, read once, when the controls arrive", async () => {
  // The chunk can be held once in a file, so both Homes wait for it together.
  const homes = [false, true].map((desktop) => {
    const rpc = vi.fn(async (name) => ({ data: answers[name] ?? null, error: null }));
    const { container } = render(<LanguageProvider lang="en">
      <TodayView data={fallbackData} desktop={desktop} onPlanAction={vi.fn()}
        learningContent={{ client: { rpc }, session: { user: { id: "me" } }, organizationId: "org", chapterId: "north", locale: "en" }} />
    </LanguageProvider>);
    return { container, rpc, gone: false };
  });
  for (const home of homes) {
    home.quote = await within(home.container).findByRole("heading", { name: "Home quote" });
    expect(home.container.querySelector(".home-board__controls")).toBeNull();
  }
  const watch = new MutationObserver(() => { for (const home of homes) home.gone ||= !home.quote.isConnected; });
  watch.observe(document.body, { childList: true, subtree: true });
  chunk.release();
  for (const home of homes) await waitFor(() => expect(home.container.querySelector(".home-board__controls")).not.toBeNull());
  watch.disconnect();
  for (const { quote: heading, gone, rpc } of homes) {
    expect(gone).toBe(false);
    expect(heading.isConnected).toBe(true);
    expect(rpc.mock.calls.map(([name]) => name).filter((name) => name.includes("learning"))).toEqual(["get_learning_policy", "list_learning_content"]);
  }
  expect(screen.getAllByRole("heading", { name: "Home quote" })).toHaveLength(2);
});
