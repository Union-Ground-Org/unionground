// REQ-UG-HOME-CARDS-REARRANGE-FOR-EVERYONE-RETIRE-HOMEPAGE-CUSTOMIZE-20261208
// (#13183, slice B3): the coordinator's and the admin's Home on the website's
// rail is the desk overview, and its cards move as member Home's do. The
// default is the order each overview has always had; only the person's own
// saved order changes it, and it keeps the other Homes' cards.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { STAFF_HOME_ORDER, createHomeLayoutApi, homeOwnsKey, keepAbsentHomeCards } from "../src/lib/homeLayout.js";
import { AdminView } from "../src/views/AdminView.jsx";
import { AdvisorView } from "../src/views/AdvisorView.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { VpView } from "../src/views/VpView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

function server(initial = null) {
  let order = initial;
  const rpc = vi.fn(async (name, args) => {
    if (name === "set_my_home_layout_for_home") {
      const others = (order ?? []).filter(key => !homeOwnsKey(args.p_home, key));
      const own = (order ?? []).filter(key => homeOwnsKey(args.p_home, key));
      const next = args.p_order === null ? [] : keepAbsentHomeCards(own, args.p_order);
      if (next.length > 40) return { data: null, error: { message: "bound" } };
      order = [...others.slice(Math.max(0, others.length - (40 - next.length))), ...next];
      if (!order.length) order = null;
    }
    return { data: { order, customized: Boolean(order), offerSimpleForm: Boolean(order) }, error: null };
  });
  return { rpc, saved: () => order };
}

const shownCards = (container) => [...container.querySelectorAll(".home-board > [data-home-card]")]
  .filter((node) => node.querySelector(".home-board__host:not(:empty)"))
  .map((node) => node.dataset.homeCard);

function showAdmin(homeLayoutApi) {
  window.history.replaceState({}, "", "/m/admin");
  const api = { loadDesk: vi.fn().mockResolvedValue(structuredClone(fallbackData.adminDesk)) };
  return render(<LanguageProvider lang="en">
    <WorkspacePages view="admin" hat="admin" location={window.location.href} navigate={vi.fn()}>
      <AdminView data={{ member: { initials: "TA", chapterId: "chapter-a" } }} api={api} onNotice={vi.fn()} homeLayoutApi={homeLayoutApi} />
    </WorkspacePages>
  </LanguageProvider>);
}

function showCoordinator(homeLayoutApi) {
  window.history.replaceState({}, "", "/m/coordinator");
  const api = { loadDesk: vi.fn().mockResolvedValue(structuredClone(fallbackData.coordinatorDesk)), loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })) };
  return render(<LanguageProvider lang="en">
    <WorkspacePages view="coordinator" hat="coordinator" location={window.location.href} navigate={vi.fn()}>
      <CoordinatorView data={{ member: { initials: "TH" } }} api={api} onNotice={vi.fn()} homeLayoutApi={homeLayoutApi} />
    </WorkspacePages>
  </LanguageProvider>);
}

describe("the admin's Home on the rail", () => {
  it("keeps the overview's own order by default, the numbers first and the section list last", async () => {
    const view = showAdmin(null);
    await screen.findByRole("heading", { name: "Needs your attention" });
    await waitFor(() => expect(view.container.querySelector(".home-board__handle")).not.toBeNull());
    const cards = shownCards(view.container);
    expect(cards[0]).toBe("admin-home-summary");
    expect(cards.at(-1)).toBe("admin-home-pages");
    expect(cards).toEqual(STAFF_HOME_ORDER.admin.filter((key) => cards.includes(key)));
    expect(cards).toEqual(expect.arrayContaining(["admin-home-summary", "admin-home-attention", "admin-home-pages"]));
  });

  it("draws the admin's saved order, saves a move beside member Home's cards, and resets only its own", async () => {
    const db = server(["tasks", "admin-home-pages", "admin-home-attention", "admin-home-summary"]);
    const view = showAdmin(createHomeLayoutApi(db, "admin"));
    await screen.findByRole("heading", { name: "Needs your attention" });
    await waitFor(() => expect(shownCards(view.container).slice(0, 2)).toEqual(["admin-home-pages", "admin-home-attention"]));
    const options = await screen.findByRole("button", { name: "Options for Needs your attention" });
    fireEvent.click(options);
    fireEvent.click(within(options.parentElement).getByRole("button", { name: "Move up" }));
    await waitFor(() => expect(db.saved().slice(0, 3)).toEqual(["tasks", "admin-home-attention", "admin-home-pages"]));
    expect(screen.getByRole("button", { name: /^Move Needs your attention, card 1 of \d+\./ })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Reset Home layout" }));
    await waitFor(() => expect(db.saved()).toEqual(["tasks"]));
    await waitFor(() => expect(shownCards(view.container)[0]).toBe("admin-home-summary"));
  });
});

describe("the coordinator's Home on the rail", () => {
  it("keeps the overview's own order by default: the numbers, then the rest as before", async () => {
    const view = showCoordinator(null);
    await waitFor(() => expect(shownCards(view.container)).toContain("coordinator-home-pages"));
    const cards = shownCards(view.container);
    expect(cards[0]).toBe("coordinator-home-summary");
    expect(cards).toEqual(STAFF_HOME_ORDER.coordinator.filter((key) => cards.includes(key)));
  });

  it("moves a card with the arrow keys and saves the coordinator's order only", async () => {
    const db = server(["overview", "steward-home-hint"]);
    const view = showCoordinator(createHomeLayoutApi(db, "coordinator"));
    await waitFor(() => expect(shownCards(view.container)).toContain("coordinator-home-pages"));
    const handle = await screen.findByRole("button", { name: /^Move Desk summary, card 1 of \d+\./ });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    await waitFor(() => expect(db.saved()?.slice(0, 2)).toEqual(["overview", "steward-home-hint"]));
    expect(db.saved().slice(2).every((key) => key.startsWith("coordinator-home-"))).toBe(true);
    expect(db.saved().indexOf("coordinator-home-summary")).toBe(3);
  });
});

// Slice B4: the advisor's and the President's Home.
function showAdvisor(homeLayoutApi, loadSettlementSummary) {
  window.history.replaceState({}, "", "/m/advisor");
  const api = { loadDesk: vi.fn().mockResolvedValue(structuredClone(fallbackData.advisorDesk)), loadSettlementSummary };
  return render(<LanguageProvider lang="en">
    <WorkspacePages view="advisor" hat="advisor" location={window.location.href} navigate={vi.fn()}>
      <AdvisorView data={{ member: { initials: "CL", chapterId: chapter.id }, roles: [] }} api={api} homeLayoutApi={homeLayoutApi} />
    </WorkspacePages>
  </LanguageProvider>);
}

const chapter = { id: "tv-alder-falls", name: "Alder Falls Residential", grantsAccess: false };
const invitation = { id: "i-1", fullName: "Invitee One", normalizedEmail: "one@example.test", chapterId: chapter.id, chapterName: chapter.name, status: "pending", expiresLabel: "Nov 30 · 9:00 PM", acceptedLabel: "" };

function showPresident(path, homeLayoutApi, load = vi.fn().mockResolvedValue({ chapter, chapters: [chapter], items: [invitation] }), loadSettlementSummary) {
  window.history.replaceState({}, "", path);
  const api = { loadDesk: vi.fn().mockResolvedValue(structuredClone(fallbackData.advisorDesk)), loadSettlementSummary };
  const invitationApi = { load, sendingUnavailable: true };
  return render(<LanguageProvider lang="en">
    <WorkspacePages view="vp" hat="vp" location={window.location.href} navigate={vi.fn()}>
      <VpView data={{ member: { initials: "TM", chapterId: chapter.id }, roles: [] }} api={api} invitationApi={invitationApi} homeLayoutApi={homeLayoutApi} />
    </WorkspacePages>
  </LanguageProvider>);
}

// The name is what a screen reader hears on a card's Move and Remove controls.
it.each(["en", "es"])("names every staff Home card in %s", (lang) => {
  const keys = [...new Set(Object.values(STAFF_HOME_ORDER).flat())].map((key) => `homeBoard.card.${key.replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase())}`);
  expect(keys).toContain("homeBoard.card.advisorHomeLocal");
  expect(keys.filter((key) => !catalogue[lang][key])).toEqual([]);
});

describe("the advisor's Home on the rail", () => {
  it("keeps the overview's own order by default and draws the advisor's saved order", async () => {
    const totals = vi.fn().mockResolvedValue([]);
    const plain = showAdvisor(null, totals);
    // #14661: "Your local" shows only for an organization-wide Advisor with a live client.
    await waitFor(() => expect(shownCards(plain.container)).toEqual(STAFF_HOME_ORDER.advisor.filter((key) => !["advisor-home-local", "advisor-home-settlements"].includes(key))));
    plain.unmount();
    const db = server(["tasks", "advisor-home-pages", "advisor-home-summary"]);
    const saved = showAdvisor(createHomeLayoutApi(db, "advisor"));
    await waitFor(() => expect(shownCards(saved.container)).toEqual(["advisor-home-pages", "advisor-home-summary"]));
    const handle = await screen.findByRole("button", { name: /^Move Desk pages, card 1 of 2\./ });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    await waitFor(() => expect(db.saved()).toEqual(["tasks", "advisor-home-summary", "advisor-home-pages"]));
  });
});

describe("the President's Home on the rail", () => {
  it("keeps the numbers and the desk pages before invitations by default", async () => {
    const totals = vi.fn().mockResolvedValue([]);
    const view = showPresident("/m/vp", null, undefined, totals);
    await waitFor(() => expect(shownCards(view.container)).toEqual(STAFF_HOME_ORDER.vp.filter((key) => key !== "vp-home-settlements")));
    // The card shows its loading line first; the list arrives with the read.
    await waitFor(() => expect(view.container.querySelector('[data-home-card="vp-home-invitations"]')).toHaveTextContent("Invitee One"));
    await screen.findByRole("button", { name: /^Move Invitations, card 3 of 3\./ });
  });

  it("still shows the invitations on their own page, outside any Home board", async () => {
    const view = showPresident("/m/vp/invitations", null);
    await screen.findAllByText("Invitee One");
    expect(view.container.querySelector(".home-board")).toBeNull();
  });

  // #13910: while the invitations read waits, when it lists no
  // chapter the President may invite into, and when it is refused, the card
  // shows nothing but a screen reader's empty status line, so it takes no
  // place, no handle and no count.
  it.each([
    ["waiting for its read", () => new Promise(() => {})],
    ["with no chapter to invite into", () => Promise.resolve({ chapter: null, chapters: [], items: [] })],
    ["refused", () => Promise.reject(Object.assign(new Error("denied"), { code: "42501" }))],
  ])("leaves the invitations out while %s", async (_state, load) => {
    const view = showPresident("/m/vp", null, vi.fn(load));
    await screen.findByRole("button", { name: /^Move Desk pages, card 2 of 2\./ });
    expect(shownCards(view.container)).toEqual(["vp-home-summary", "vp-home-pages"]);
    expect(view.container.querySelector('[data-home-card="vp-home-invitations"]')).toBeNull();
    expect(screen.queryByRole("button", { name: /^Move Invitations/ })).toBeNull();
  });

  // Tooling ledger 1611 (#13929): a move made before the saved
  // order's first read returns was saved from the default order alone, so the
  // hidden invitations lost their saved place. The write now merges with the
  // saved order it reads first.
  it("keeps the invitations' saved place when another card moves before the saved order has loaded", async () => {
    const db = server(["tasks", "vp-home-invitations", "vp-home-summary", "vp-home-pages"]);
    const answer = db.rpc.getMockImplementation();
    let openRead;
    const held = new Promise((resolve) => { openRead = resolve; });
    db.rpc.mockImplementation(async (name, args) => {
      if (name === "open_my_home_layout" && openRead) { await held; openRead = null; }
      return answer(name, args);
    });
    const view = showPresident("/m/vp", createHomeLayoutApi(db, "vp"), vi.fn(() => new Promise(() => {})));
    await waitFor(() => expect(shownCards(view.container)).toEqual(["vp-home-summary", "vp-home-pages"]));
    fireEvent.keyDown(await screen.findByRole("button", { name: /^Move Desk summary, card 1 of 2\./ }), { key: "ArrowDown" });
    openRead();
    await waitFor(() => expect(db.rpc).toHaveBeenCalledWith("set_my_home_layout_for_home", expect.anything()));
    await waitFor(() => expect(db.saved()).toEqual(["tasks", "vp-home-invitations", "vp-home-pages", "vp-home-summary"]));
  });

  // #13921: a move made while the invitations are left out
  // saved only the two cards on screen, so the invitations lost their saved
  // place and came back at their default one.
  it("keeps the invitations' saved place when another card moves while they load", async () => {
    let answer;
    const load = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const db = server(["tasks", "vp-home-invitations", "vp-home-pages", "vp-home-summary"]);
    const view = showPresident("/m/vp", createHomeLayoutApi(db, "vp"), load);
    await waitFor(() => expect(shownCards(view.container)).toEqual(["vp-home-pages", "vp-home-summary"]));
    fireEvent.keyDown(await screen.findByRole("button", { name: /^Move Desk pages, card 1 of 2\./ }), { key: "ArrowDown" });
    await waitFor(() => expect(db.saved()).toEqual(["tasks", "vp-home-invitations", "vp-home-summary", "vp-home-pages"]));
    await screen.findByRole("button", { name: /^Move Desk pages, card 2 of 2\./ });
    answer({ chapter, chapters: [chapter], items: [invitation] });
    await waitFor(() => expect(shownCards(view.container)).toEqual(["vp-home-invitations", "vp-home-summary", "vp-home-pages"]));
  });
});
