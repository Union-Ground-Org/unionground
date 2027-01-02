// REQ-UNIONGROUND-HOME-CARDS-REARRANGE-FOR-EVERYONE-RETIRE-HOMEPAGE-CUSTOMIZE-20261208
// (#13183, area B): everyone rearranges their own Home cards on the website.
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { HomeBoard } from "../src/features/memberHome/HomeBoard.jsx";
import { useHomeLayout } from "../src/features/memberHome/useHomeLayout.js";
import {
  HOME_DEFAULT_ORDER, cleanHomeOrder, createHomeLayoutApi, dropHomeCard, keepAbsentHomeCards, moveHomeCard, orderHomeCards,
} from "../src/lib/homeLayout.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Home card order", () => {
  const defaults = ["overview", "week", "what-matters", "tasks", "feed"];

  it("follows the default order until the person saves one", () => {
    expect(orderHomeCards(["feed", "tasks", "overview"], null, defaults)).toEqual(["overview", "tasks", "feed"]);
    expect(orderHomeCards(["feed", "overview"], ["bad key"], defaults)).toEqual(["overview", "feed"]);
  });

  it("puts the person's order first and a card they have not placed after its default neighbour", () => {
    expect(orderHomeCards(["overview", "tasks", "feed"], ["feed", "overview", "tasks"], defaults))
      .toEqual(["feed", "overview", "tasks"]);
    // "week" is new to this person: it joins after "overview", its default neighbour.
    expect(orderHomeCards(["overview", "week", "tasks", "feed"], ["tasks", "overview", "feed"], defaults))
      .toEqual(["tasks", "overview", "week", "feed"]);
    // A saved card that is not on screen is skipped.
    expect(orderHomeCards(["overview", "feed"], ["tasks", "feed", "overview"], defaults)).toEqual(["feed", "overview"]);
  });

  it("moves a card one place, or by a drop, and never past an end", () => {
    const order = ["a", "b", "c"];
    expect(moveHomeCard(order, "a", 1)).toEqual(["b", "a", "c"]);
    expect(moveHomeCard(order, "a", -1)).toBe(order);
    expect(moveHomeCard(order, "c", 1)).toBe(order);
    expect(dropHomeCard(order, "c", "a")).toEqual(["c", "a", "b"]);
  });

  it("keeps a saved card that is off screen after the card it followed when another card moves", () => {
    // "tasks" is off screen; "feed" moved up past "overview".
    expect(keepAbsentHomeCards(["overview", "tasks", "feed"], ["feed", "overview"])).toEqual(["feed", "overview", "tasks"]);
    // An off-screen card that led the saved order stays first.
    expect(keepAbsentHomeCards(["tasks", "week", "overview", "feed"], ["feed", "overview"]))
      .toEqual(["tasks", "week", "feed", "overview"]);
    // Nothing saved yet, or nothing off screen: the order on screen is saved as it is.
    const order = ["feed", "overview"];
    expect(keepAbsentHomeCards(null, order)).toBe(order);
    expect(keepAbsentHomeCards(["overview", "feed"], order)).toEqual(order);
  });

  it("accepts only card keys, at most 40, no repeats", () => {
    expect(cleanHomeOrder(["today", "cases"])).toEqual(["today", "cases"]);
    expect(cleanHomeOrder(["today", "today"])).toBeNull();
    expect(cleanHomeOrder(Array.from({ length: 41 }, (_, i) => `card-${i}`))).toBeNull();
    expect(cleanHomeOrder("today")).toBeNull();
  });

  // The simple form's default puts the two reward figures after the first action.
  it("opens member Home with Your week and Tier progress after the first action, at both widths", () => {
    expect(HOME_DEFAULT_ORDER.desktop.slice(0, 10)).toEqual([
      "overview", "steward-deadline", "announcement", "ballots", "team", "deadline",
      "what-matters", "week-actions", "week", "tier",
    ]);
    expect(HOME_DEFAULT_ORDER.phone.slice(0, 9)).toEqual([
      "overview", "steward-deadline", "announcement", "ballots", "deadline", "team",
      "what-matters", "week", "tier",
    ]);
    for (const order of [HOME_DEFAULT_ORDER.desktop, HOME_DEFAULT_ORDER.phone]) {
      expect(new Set(order).size).toBe(order.length);
    }
  });

  it("keeps a person's saved order over the new default", () => {
    const present = ["overview", "announcement", "ballots", "team", "deadline", "what-matters", "week-actions", "week", "tier"];
    const saved = ["week", "tier", "overview", "announcement", "ballots", "team", "deadline", "what-matters", "week-actions"];
    expect(orderHomeCards(present, saved, HOME_DEFAULT_ORDER.desktop)).toEqual(saved);
    expect(orderHomeCards(present, null, HOME_DEFAULT_ORDER.desktop)).toEqual(present);
  });

  // Before December 11, 2026 the next deadline stood alone on its row in four columns,
  // so it takes the whole row there; in two columns it stays one column.
  it("gives member Home's next deadline the whole row in four columns only", () => {
    const today = readFileSync("src/views/TodayView.jsx", "utf8");
    expect(today).toContain('{ key: "deadline", size: "row", node: fernParts.deadline }');
    const css = readFileSync("src/features/memberHome/homeBoardGrid.css", "utf8");
    const block = (width) => css.slice(css.indexOf(`@container home-board (width > ${width}px)`)).split(/\n}\n/)[0];
    expect(block(900)).toMatch(/\.home-board__card\.home-board__card--row \{ grid-column: 1 \/ -1; \}/);
    expect(block(600)).not.toContain("--row");
    expect(css.split("@container")[0]).not.toContain("--row");
    render(<LanguageProvider lang="en"><HomeBoard cards={[{ key: "deadline", size: "row", node: <p>Next deadline</p> }]} defaultOrder={["deadline"]} /></LanguageProvider>);
    expect(screen.getByText("Next deadline").closest(".home-board__card")).toHaveClass("home-board__card--row");
  });

  it("keeps today's reading order by default: hero, week actions, then the side cards", () => {
    const desktop = HOME_DEFAULT_ORDER.desktop;
    expect(desktop[0]).toBe("overview");
    expect(desktop.indexOf("what-matters")).toBeLessThan(desktop.indexOf("week-actions"));
    for (const side of ["vote", "receipt", "nudges", "learning", "tasks", "coming-up"]) {
      expect(desktop.indexOf("week-actions"), side).toBeLessThan(desktop.indexOf(side));
    }
    // The next-deadline countdown (#13168) is in both defaults.
    expect(desktop).toContain("deadline");
    expect(HOME_DEFAULT_ORDER.phone).toContain("deadline");
  });

  it("reads and writes only the caller's own website order", async () => {
    const rpc = vi.fn(async (name, args) => ({ data: name === "set_my_home_layout_for_home" && args.p_order === null ? { order: null, customized: false }
      : { order: ["feed", "overview"], customized: true, offerSimpleForm: name === "open_my_home_layout" }, error: null }));
    const api = createHomeLayoutApi({ rpc });
    expect(await api.open()).toEqual({ order: ["feed", "overview"], customized: true, offerSimpleForm: true });
    await api.save(["feed", "overview"]);
    expect(await api.reset()).toEqual({ order: null, customized: false, offerSimpleForm: false });
    expect(rpc.mock.calls).toEqual([
      ["open_my_home_layout", { p_surface: "web" }],
      ["set_my_home_layout_for_home", { p_surface: "web", p_home: "member", p_order: ["feed", "overview"] }],
      ["set_my_home_layout_for_home", { p_surface: "web", p_home: "member", p_order: null }],
    ]);
    expect(createHomeLayoutApi(null)).toBeNull();
  });
});

const CARDS = [
  { key: "overview", size: "wide", node: <section aria-label="Overview card">Overview body</section> },
  { key: "tasks", node: <section aria-label="Tasks card">Tasks body</section> },
  { key: "feed", size: "wide", node: <section aria-label="Feed card">Feed body</section> },
];
const DEFAULTS = ["overview", "tasks", "feed"];

function Board({ api }) {
  const layout = useHomeLayout(api);
  return <HomeBoard cards={CARDS} defaultOrder={DEFAULTS} layout={layout} />;
}

function renderBoard(api = null, lang = "en") {
  return render(<LanguageProvider lang={lang}><Board api={api} /></LanguageProvider>);
}

const shown = () => [...document.querySelectorAll(".home-board > [data-home-card]")].map((node) => node.dataset.homeCard);

function fakeApi({ open = { order: null, customized: false, offerSimpleForm: false }, save = null } = {}) {
  return {
    open: vi.fn(async () => open),
    save: vi.fn(save ?? (async (order) => ({ order, customized: true, offerSimpleForm: false }))),
    reset: vi.fn(async () => ({ order: null, customized: false, offerSimpleForm: false })),
  };
}

describe("Home card board", () => {
  it.each([false, true])("keeps the newest move when an older Reset finishes (failure: %s)", async (fails) => {
    let finishReset, failReset;
    const reset = new Promise((resolve, reject) => { finishReset = resolve; failReset = reject; });
    const api = fakeApi({ open: { order: ["feed", "tasks", "overview"], customized: true } });
    api.reset.mockReturnValue(reset);
    renderBoard(api);
    await waitFor(() => expect(shown()).toEqual(["feed", "tasks", "overview"]));
    const resetButton = await screen.findByRole("button", { name: "Reset Home layout" });
    await act(async () => { fireEvent.click(resetButton); });
    await act(async () => { fireEvent.keyDown(screen.getByRole("button", { name: /^Move Updates/ }), { key: "ArrowDown" }); });
    expect(screen.getByText("Updates is now card 2 of 3.")).toBeInTheDocument();
    await act(async () => { if (fails) failReset(new Error("offline")); else finishReset({ order: null }); });
    expect(shown()).toEqual(["tasks", "feed", "overview"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Updates is now card 2 of 3.")).toBeInTheDocument();
  });

  it.each([false, true])("keeps the newest server order when an older save finishes (failure: %s)", async (fails) => {
    let finishSave, failSave;
    const first = new Promise((resolve, reject) => { finishSave = resolve; failSave = reject; });
    const api = fakeApi();
    api.save.mockReturnValueOnce(first).mockResolvedValueOnce({ order: ["week", "tasks", "feed", "overview"] });
    renderBoard(api);
    const handle = await screen.findByRole("button", { name: /^Move Overview/ });
    await act(async () => { fireEvent.keyDown(handle, { key: "ArrowDown" }); });
    await act(async () => { fireEvent.keyDown(screen.getByRole("button", { name: /^Move Overview/ }), { key: "ArrowDown" }); });
    await act(async () => { if (fails) failSave(new Error("offline")); else finishSave({ order: ["tasks", "overview", "feed"] }); });
    expect(shown()).toEqual(["tasks", "feed", "overview"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps an early move while the initial order is pending, then adopts hidden cards from the save reply", async () => {
    let finishOpen, finishSave;
    const opened = new Promise(resolve => { finishOpen = resolve; });
    const saved = new Promise(resolve => { finishSave = resolve; });
    const api = fakeApi();
    api.open.mockReturnValue(opened);
    api.save.mockReturnValue(saved);
    renderBoard(api);
    const handle = await screen.findByRole("button", { name: /^Move Overview/ });
    await act(async () => { fireEvent.keyDown(handle, { key: "ArrowDown" }); });
    expect(shown()).toEqual(["tasks", "overview", "feed"]);
    await act(async () => { finishOpen({ order: ["feed", "week", "overview", "tasks"], offerSimpleForm: true }); });
    expect(shown()).toEqual(["tasks", "overview", "feed"]);
    expect(screen.queryByText("Back to the simple form")).toBeNull();
    await act(async () => { finishSave({ order: ["week", "tasks", "overview", "feed"], customized: true }); });
    await act(async () => { fireEvent.keyDown(screen.getByRole("button", { name: /^Move Overview/ }), { key: "ArrowDown" }); });
    expect(api.save).toHaveBeenLastCalledWith(["week", "tasks", "feed", "overview"]);
  });

  it("sends only its own Home intent from independent browser clients", async () => {
    const read = { order: ["tasks", "vp-home-summary", "vp-home-invitations", "vp-home-pages"], customized: true };
    const rpc = vi.fn(async (name, params) => ({ data: name === "open_my_home_layout" ? read : {
      order: params.p_order === null ? ["vp-home-pages", "vp-home-summary", "vp-home-invitations"]
        : ["tasks", "vp-home-pages", "vp-home-summary", "vp-home-invitations"], customized: true,
    }, error: null }));
    const memberTab = createHomeLayoutApi({ rpc });
    const presidentTab = createHomeLayoutApi({ rpc }, "vp");
    await Promise.all([memberTab.open(), presidentTab.open()]);
    expect(await presidentTab.save(["vp-home-pages", "vp-home-summary"]))
      .toMatchObject({ order: ["vp-home-pages", "vp-home-summary", "vp-home-invitations"] });
    await memberTab.reset();
    expect(rpc.mock.calls.slice(2)).toEqual([
      ["set_my_home_layout_for_home", { p_surface: "web", p_home: "vp", p_order: ["vp-home-pages", "vp-home-summary"] }],
      ["set_my_home_layout_for_home", { p_surface: "web", p_home: "member", p_order: null }],
    ]);
  });

  it("moves a focused card with the arrow keys, saves it, and says where it went", async () => {
    const api = fakeApi();
    renderBoard(api);
    const handle = await screen.findByRole("button", { name: /^Move Overview, card 1 of 3/ });
    await act(async () => { fireEvent.keyDown(handle, { key: "ArrowDown" }); });
    expect(shown()).toEqual(["tasks", "overview", "feed"]);
    expect(api.save).toHaveBeenCalledWith(["tasks", "overview", "feed"]);
    expect(screen.getByText("Overview is now card 2 of 3.")).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Move Overview, card 2 of 3/ })));
  });

  // Tooling ledger 1628 (#13962): the first read of the saved
  // order answered after the person had moved cards and replaced their order
  // on screen, so the board snapped back though the saves were right.
  it("keeps the person's moves on screen when the saved order's first read answers after them", async () => {
    let answer;
    const api = fakeApi();
    api.open.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    renderBoard(api);
    // The board's interactive half loads lazily; alone, this case waits for it.
    const first = await screen.findByRole("button", { name: /^Move Overview, card 1 of 3/ }, { timeout: 5000 });
    await act(async () => { fireEvent.keyDown(first, { key: "ArrowDown" }); });
    await act(async () => { fireEvent.keyDown(screen.getByRole("button", { name: /^Move Overview, card 2 of 3/ }), { key: "ArrowDown" }); });
    expect(shown()).toEqual(["tasks", "feed", "overview"]);
    // The read now answers with the order saved before this visit.
    await act(async () => { answer({ order: ["feed", "tasks", "overview"], customized: true, offerSimpleForm: true }); });
    expect(shown()).toEqual(["tasks", "feed", "overview"]);
    expect(api.save).toHaveBeenLastCalledWith(["tasks", "feed", "overview"]);
    // The answer does not bring back the offer the moves already answered.
    expect(screen.queryByRole("button", { name: "Keep my layout" })).not.toBeInTheDocument();
  });

  it("offers Move up and Move down in each card's menu, so no move needs a drag", async () => {
    const api = fakeApi();
    renderBoard(api);
    fireEvent.click(await screen.findByRole("button", { name: "Options for My tasks" }));
    const menu = screen.getByRole("group", { name: "Options for My tasks" });
    expect(within(menu).getAllByRole("button").map((button) => button.textContent)).toEqual(["Move up", "Move down"]);
    await act(async () => { fireEvent.click(within(menu).getByRole("button", { name: "Move up" })); });
    expect(shown()).toEqual(["tasks", "overview", "feed"]);
    // The first card's menu has no Move up.
    fireEvent.click(screen.getByRole("button", { name: "Options for My tasks" }));
    expect(within(screen.getByRole("group", { name: "Options for My tasks" })).getAllByRole("button").map((b) => b.textContent))
      .toEqual(["Move down"]);
  });

  it("keeps the order on screen and says so when it cannot save, until it saves", async () => {
    let fail = true;
    const api = fakeApi({ save: async (order) => {
      if (fail) throw new Error("offline");
      return { order, customized: true, offerSimpleForm: false };
    } });
    renderBoard(api);
    const handle = await screen.findByRole("button", { name: /^Move Overview/ });
    await act(async () => { fireEvent.keyDown(handle, { key: "ArrowDown" }); });
    expect(await screen.findByRole("alert")).toHaveTextContent("Your card order is not saved yet");
    expect(shown()).toEqual(["tasks", "overview", "feed"]);
    fail = false;
    await act(async () => { fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" })); });
    expect(api.save).toHaveBeenLastCalledWith(["tasks", "overview", "feed"]);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("leaves the order alone for other keys and for a move past the top, and saves nothing", async () => {
    const api = fakeApi();
    renderBoard(api);
    const handle = await screen.findByRole("button", { name: /^Move Overview, card 1 of 3/ });
    await act(async () => { fireEvent.keyDown(handle, { key: "a" }); });
    await act(async () => { fireEvent.keyDown(handle, { key: "ArrowUp" }); });
    expect(shown()).toEqual(["overview", "tasks", "feed"]);
    expect(api.save).not.toHaveBeenCalled();
    expect(screen.queryByText(/is now card/)).toBeNull();
  });

  it("keeps the saved order and says so when Reset cannot reach the server, until it resets", async () => {
    const api = fakeApi({ open: { order: ["feed", "tasks", "overview"], customized: true, offerSimpleForm: false } });
    api.reset.mockRejectedValueOnce(new Error("offline"));
    renderBoard(api);
    await waitFor(() => expect(shown()).toEqual(["feed", "tasks", "overview"]));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Reset Home layout" })); });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Home could not go back to its default layout");
    expect(within(alert).getAllByRole("button").map((button) => button.textContent)).toEqual(["Try again"]);
    expect(shown()).toEqual(["feed", "tasks", "overview"]);
    await act(async () => { fireEvent.click(within(alert).getByRole("button", { name: "Try again" })); });
    expect(api.reset).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(shown()).toEqual(["overview", "tasks", "feed"]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("starts from the saved order, and Reset returns the default", async () => {
    const api = fakeApi({ open: { order: ["feed", "tasks", "overview"], customized: true, offerSimpleForm: false } });
    renderBoard(api);
    await waitFor(() => expect(shown()).toEqual(["feed", "tasks", "overview"]));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Reset Home layout" })); });
    expect(api.reset).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual(["overview", "tasks", "feed"]);
    expect(screen.getByText("Home is back to its default layout.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset Home layout" })).toBeNull();
  });

  it("offers Back to the simple form after a month away and changes nothing until answered", async () => {
    const saved = { order: ["feed", "tasks", "overview"], customized: true, offerSimpleForm: true };
    const keep = fakeApi({ open: saved });
    renderBoard(keep);
    expect(await screen.findByRole("heading", { name: "Welcome back. Want the simple form of Home?" })).toBeInTheDocument();
    expect(shown()).toEqual(["feed", "tasks", "overview"]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Keep my layout" })); });
    expect(keep.save).toHaveBeenCalledWith(["feed", "tasks", "overview"]);
    expect(keep.reset).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: /simple form/ })).toBeNull();
    cleanup();

    const simple = fakeApi({ open: saved });
    renderBoard(simple, "es");
    fireEvent.click(await screen.findByRole("button", { name: "Volver a la forma sencilla" }));
    await waitFor(() => expect(shown()).toEqual(["overview", "tasks", "feed"]));
    expect(simple.reset).toHaveBeenCalledTimes(1);
  });

  it("rearranges in the previews too, for the open page only", async () => {
    renderBoard(null);
    expect(shown()).toEqual(["overview", "tasks", "feed"]);
    const handle = await screen.findByRole("button", { name: /^Move Updates/ });
    await act(async () => { fireEvent.keyDown(handle, { key: "ArrowUp" }); });
    expect(shown()).toEqual(["overview", "feed", "tasks"]);
  });

  it("moves cards without animation under Reduce Motion", async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === "(prefers-reduced-motion: reduce)", media: query, addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false,
    });
    try {
      renderBoard(null);
      await screen.findByRole("button", { name: /^Move Overview/ });
      for (const card of document.querySelectorAll(".home-board > [data-home-card]")) expect(card.style.transition).toBe("");
    } finally {
      window.matchMedia = before;
    }
  });

  it("keeps the controls and their sheet out of the boot bundle and the eager sheet", () => {
    const shell = readFileSync("src/features/memberHome/HomeBoard.jsx", "utf8");
    expect(shell).toContain('lazy(() => import("./HomeBoardInteractive.jsx"))');
    expect(shell).not.toMatch(/@dnd-kit|homeBoard\.css/);
    const interactive = readFileSync("src/features/memberHome/HomeBoardInteractive.jsx", "utf8");
    expect(interactive).toContain('import "./homeBoard.css";');
    const eager = readFileSync("src/styles.css", "utf8");
    for (const lazyOnly of [".home-board__handle", ".home-board__menu", ".home-board__notice"]) expect(eager).not.toContain(lazyOnly);
    // No browser storage: the order lives on the server, or only in the open page.
    for (const file of ["src/lib/homeLayout.js", "src/features/memberHome/useHomeLayout.js"]) {
      expect(readFileSync(file, "utf8")).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    }
  });
});
