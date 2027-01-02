// REQ-UG-HOME-CARDS-REARRANGE-FOR-EVERYONE-RETIRE-HOMEPAGE-CUSTOMIZE-20261208
// (#13183, slice B2): everyone, in every role, rearranges their own Home. On
// the website's rail a steward's Home is the desk overview, so its cards move
// as member Home's do, and each Home keeps only its own cards in the person's
// one website order.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { STEWARD_HOME_ORDER, createHomeLayoutApi, homeOwnsKey, keepAbsentHomeCards } from "../src/lib/homeLayout.js";
import { StewardView } from "../src/views/StewardView.jsx";
import { StaffHomeBoard } from "../src/features/memberHome/StaffHomeBoard.jsx";
import { useEffect } from "react";

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

// A server double that keeps one website order, as public.set_my_home_layout does.
function server(initial = null, { failOpen = false } = {}) {
  let order = initial;
  const rpc = vi.fn(async (name, args) => {
    if (name === "open_my_home_layout") {
      if (failOpen) return { data: null, error: { message: "offline" } };
      return { data: { order, customized: Boolean(order), offerSimpleForm: Boolean(order) }, error: null };
    }
    if (name === "set_my_home_layout_for_home") {
      const others = (order ?? []).filter(key => !homeOwnsKey(args.p_home, key));
      const own = (order ?? []).filter(key => homeOwnsKey(args.p_home, key));
      const next = args.p_order === null ? [] : keepAbsentHomeCards(own, args.p_order);
      if (next.length > 40) return { data: null, error: { message: "bound" } };
      order = [...others.slice(Math.max(0, others.length - (40 - next.length))), ...next];
      if (!order.length) order = null;
    }
    return { data: { order, customized: Boolean(order), offerSimpleForm: false }, error: null };
  });
  return { rpc, saved: () => order };
}

describe("one website order shared by every Home", () => {
  it("tells member Home's cards from each staff Home's", () => {
    expect(homeOwnsKey("member", "steward")).toBe(true);
    expect(homeOwnsKey("member", "steward-deadline")).toBe(true);
    expect(homeOwnsKey("member", "steward-home-summary")).toBe(false);
    expect(homeOwnsKey("steward", "steward-home-summary")).toBe(true);
    expect(homeOwnsKey("steward", "steward-deadline")).toBe(false);
    expect(homeOwnsKey("steward", "admin-home-summary")).toBe(false);
  });

  it("reads only its own cards and offers the simple form only on member Home", async () => {
    const db = server(["tasks", "overview", "steward-home-pages", "steward-home-summary"]);
    expect(await createHomeLayoutApi(db, "steward").open())
      .toEqual({ order: ["steward-home-pages", "steward-home-summary"], customized: true, offerSimpleForm: false });
    expect(await createHomeLayoutApi(db).open()).toEqual({ order: ["tasks", "overview"], customized: true, offerSimpleForm: true });
    // A Home with none of its own cards saved is on its default.
    expect(await createHomeLayoutApi(server(["tasks"]), "steward").open()).toEqual({ order: null, customized: false, offerSimpleForm: false });
  });

  it("saves one Home's order and keeps the other Homes' cards", async () => {
    const db = server(["tasks", "overview"]);
    const steward = createHomeLayoutApi(db, "steward");
    await steward.open();
    await steward.save(["steward-home-pages", "steward-home-summary"]);
    expect(db.saved()).toEqual(["tasks", "overview", "steward-home-pages", "steward-home-summary"]);
    const member = createHomeLayoutApi(db);
    await member.open();
    expect(await member.save(["overview", "tasks"])).toEqual({ order: ["overview", "tasks"], customized: true, offerSimpleForm: false });
    expect(db.saved()).toEqual(["steward-home-pages", "steward-home-summary", "overview", "tasks"]);
  });

  it("reads the whole order first when a save comes before any read", async () => {
    const db = server(["tasks", "overview"]);
    await createHomeLayoutApi(db, "steward").save(["steward-home-summary"]);
    expect(db.rpc.mock.calls.map(([name]) => name)).toEqual(["open_my_home_layout", "set_my_home_layout_for_home"]);
    expect(db.saved()).toEqual(["tasks", "overview", "steward-home-summary"]);
  });

  it("resets one Home and leaves the others as they are", async () => {
    const db = server(["tasks", "overview", "steward-home-pages", "steward-home-summary"]);
    const steward = createHomeLayoutApi(db, "steward");
    await steward.open();
    expect(await steward.reset()).toEqual({ order: null, customized: false, offerSimpleForm: false });
    expect(db.saved()).toEqual(["tasks", "overview"]);
    // The last Home with its own order clears the row.
    const member = createHomeLayoutApi(db);
    await member.open();
    await member.reset();
    expect(db.rpc.mock.calls.at(-1)).toEqual(["set_my_home_layout_for_home", { p_surface: "web", p_home: "member", p_order: null }]);
    expect(db.saved()).toBeNull();
  });

  // #13892: two Homes open on one page share one copy of the
  // whole order, so neither puts back the other's older cards.
  it("keeps every Home's newest cards when two Homes on one page save and reset in turn", async () => {
    const db = server(["tasks", "overview"]);
    const member = createHomeLayoutApi(db);
    const steward = createHomeLayoutApi(db, "steward");
    await Promise.all([member.open(), steward.open()]);
    await steward.save(["steward-home-pages", "steward-home-summary"]);
    await member.save(["overview", "tasks"]);
    expect(db.saved()).toEqual(["steward-home-pages", "steward-home-summary", "overview", "tasks"]);
    await member.reset();
    expect(db.saved()).toEqual(["steward-home-pages", "steward-home-summary"]);
    await member.save(["tasks", "overview"]);
    await steward.save(["steward-home-summary", "steward-home-pages"]);
    expect(db.saved()).toEqual(["tasks", "overview", "steward-home-summary", "steward-home-pages"]);
  });

  it("writes one at a time, each from the order the last one left", async () => {
    const db = server(["tasks"]);
    const member = createHomeLayoutApi(db);
    const steward = createHomeLayoutApi(db, "steward");
    await Promise.all([steward.save(["steward-home-summary"]), member.save(["overview", "tasks"]), steward.save(["steward-home-pages", "steward-home-summary"])]);
    expect(db.saved()).toEqual(["overview", "tasks", "steward-home-pages", "steward-home-summary"]);
    expect(db.rpc.mock.calls.filter(([name]) => name === "open_my_home_layout")).toHaveLength(1);
  });

  // #13896: a write the server applied but whose reply was lost
  // must not let the other Home's next write start from the copy before it.
  it("reads the whole order again after a write whose reply was lost, and refuses to write blind", async () => {
    const db = server(["tasks"]);
    const applied = db.rpc.getMockImplementation();
    let dropReply = false;
    let failRead = false;
    db.rpc.mockImplementation(async (name, args) => {
      if (failRead && name === "open_my_home_layout") return { data: null, error: { message: "offline" } };
      const reply = await applied(name, args);
      if (dropReply && name === "set_my_home_layout_for_home") { dropReply = false; return { data: null, error: { message: "reply lost" } }; }
      return reply;
    });
    const member = createHomeLayoutApi(db);
    const steward = createHomeLayoutApi(db, "steward");
    await Promise.all([member.open(), steward.open()]);
    dropReply = true;
    await expect(steward.save(["steward-home-pages", "steward-home-summary"])).rejects.toBeTruthy();
    expect(db.saved()).toEqual(["tasks", "steward-home-pages", "steward-home-summary"]);
    await member.save(["overview", "tasks"]);
    expect(db.saved()).toEqual(["steward-home-pages", "steward-home-summary", "overview", "tasks"]);
    // When the order cannot be read again, nothing is written over it.
    dropReply = true;
    await expect(member.save(["tasks", "overview"])).rejects.toBeTruthy();
    failRead = true;
    const before = db.saved();
    await expect(steward.reset()).rejects.toBeTruthy();
    expect(db.saved()).toEqual(before);
  });

  it("stays within the server's 40 cards: the other Homes' oldest cards give way, never this Home's", async () => {
    const others = Array.from({ length: 39 }, (_, index) => `card-${index}`);
    const db = server(others);
    const steward = createHomeLayoutApi(db, "steward");
    await steward.open();
    await steward.save([...STEWARD_HOME_ORDER]);
    expect(db.saved()).toHaveLength(40);
    expect(db.saved().slice(-4)).toEqual([...STEWARD_HOME_ORDER]);
    expect(db.saved().slice(0, 36)).toEqual(others.slice(3));
  });
});

function showOverview(homeLayoutApi) {
  window.history.replaceState({}, "", "/m/steward");
  const kpis = { openRequests: 29, membersCovered: 680, awaitingReply: 8, broadcasts30d: 0 };
  const loadDesk = vi.fn().mockResolvedValue({ kpis, queue: [], caseload: [], threads: [], broadcasts: [], formsInbox: [] });
  return render(<WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
    <LanguageProvider lang="en">
      <WorkspacePages view="steward" hat="steward" location="/m/steward" navigate={vi.fn()} menu={false}>
        <StewardView data={{ member: { id: "fixture-steward" } }} api={{ loadDesk }} onNotice={vi.fn()} onOpenTasks={vi.fn()} homeLayoutApi={homeLayoutApi} />
      </WorkspacePages>
    </LanguageProvider>
  </WorkspaceThemeContext.Provider>);
}

const shownCards = (container) => [...container.querySelectorAll(".home-board > [data-home-card]")].map((node) => node.dataset.homeCard);

describe("the steward's Home on the rail", () => {
  it("draws the desk overview as Home cards in the steward's saved order and saves a move", async () => {
    const db = server(["tasks", "steward-home-pages", "steward-home-summary"]);
    const view = showOverview(createHomeLayoutApi(db, "steward"));
    await screen.findByText("Open requests");
    // No learning content here, so the hint draws nothing and takes no card.
    await waitFor(() => expect(shownCards(view.container)).toEqual(["steward-home-pages", "steward-home-summary"]));
    const options = await screen.findByRole("button", { name: "Options for Desk summary" });
    fireEvent.click(options);
    fireEvent.click(within(options.parentElement).getByRole("button", { name: "Move up" }));
    await waitFor(() => expect(db.saved()).toEqual(["tasks", "steward-home-summary", "steward-home-pages"]));
    expect(shownCards(view.container).slice(0, 2)).toEqual(["steward-home-summary", "steward-home-pages"]);
    expect(screen.getByText("Desk summary is now card 1 of 2.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Desk summary, card 1 of 2. Drag it, or press the arrow keys." })).toHaveFocus();
  });

  it("keeps today's reading order by default and moves cards with the arrow keys", async () => {
    const view = showOverview(null);
    await screen.findByText("Open requests");
    await waitFor(() => expect(shownCards(view.container)).toEqual(["steward-home-summary", "steward-home-pages"]));
    const handle = await screen.findByRole("button", { name: "Move Desk summary, card 1 of 2. Drag it, or press the arrow keys." });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    await waitFor(() => expect(shownCards(view.container)).toEqual(["steward-home-pages", "steward-home-summary"]));
    fireEvent.click(screen.getByRole("button", { name: "Reset Home layout" }));
    await waitFor(() => expect(shownCards(view.container)).toEqual(["steward-home-summary", "steward-home-pages"]));
  });

  it("shows the desk's figures when the saved order cannot be read", async () => {
    const view = showOverview(createHomeLayoutApi(server(null, { failOpen: true }), "steward"));
    await screen.findByText("Open requests");
    expect(shownCards(view.container)[0]).toBe("steward-home-summary");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a staff Home card's content stays mounted", () => {
  // Desk cards read on mount (#9840); the step from the plain board to the
  // rearranging one, and every move, must not mount them again.
  it("mounts each card once across the board's own step and a move", async () => {
    const mounts = { summary: 0, pages: 0 };
    function Probe({ name }) {
      useEffect(() => { mounts[name] += 1; }, [name]);
      return <p>{name} card</p>;
    }
    const view = render(<LanguageProvider lang="en">
      <StaffHomeBoard home="steward" api={null} cards={[
        { key: "steward-home-summary", size: "wide", node: <Probe name="summary" /> },
        { key: "steward-home-pages", size: "wide", node: <Probe name="pages" /> },
      ]} />
    </LanguageProvider>);
    const handle = await screen.findByRole("button", { name: "Move Desk summary, card 1 of 2. Drag it, or press the arrow keys." });
    expect(screen.getByText("summary card")).toBeVisible();
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    await waitFor(() => expect(shownCards(view.container)).toEqual(["steward-home-pages", "steward-home-summary"]));
    expect(view.container.querySelector('[data-home-card="steward-home-summary"]')).toHaveTextContent("summary card");
    expect(screen.getByRole("button", { name: "Move Desk summary, card 2 of 2. Drag it, or press the arrow keys." })).toHaveFocus();
    expect(mounts).toEqual({ summary: 1, pages: 1 });
  });
});
