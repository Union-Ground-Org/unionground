import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { MEMBER_ANNOUNCEMENT_LIMIT } from "../src/lib/memberHomeBootstrap.js";
import { memberDataInLanguage } from "../src/lib/memberApi.js";
import { announcementSearchTerm, loadMemberAnnouncements } from "../src/lib/memberAnnouncements.js";

// BUG-UG-WEB-ANNOUNCEMENTS-HISTORY-STOPS-AT-50-20261201 (#11219): the
// member boot carries only the newest MEMBER_ANNOUNCEMENT_LIMIT announcements.
// Messages pages further back on request and searches the whole history,
// through the same table read (columns, retracted filter, row-level security).

const iso = (day) => new Date(Date.UTC(2026, 0, 1) + day * 86400000).toISOString();
// A year of announcements, newest first: day 364 down to day 0.
const history = Array.from({ length: 120 }, (_, index) => {
  const day = 364 - index * 3;
  return { id: `b-${String(day).padStart(3, "0")}`, sender: "Campaign office", title: `Notice for day ${day}`, body: `Body ${day}`, published_at: iso(day), locale: "en", audience_scope: "chapter" };
});
history[100] = { ...history[100], title: "Contract vote turnout recap", body: "The older recap" };
history[90] = { ...history[90], sender: "issue committee" };
history[80] = { ...history[80], sender: "Union officers", title: "Officers election calendar" };
history[81] = { ...history[81], sender: "Chapter steward", title: "Steward meeting calendar" };
history[82] = { ...history[82], sender: "Regional rep · East County", title: "Regional survey closes" };
history[70] = { ...history[70], title: "Vote, turnout and results" };

// The supabase query builder the loader uses, answered from `rowsSource` like
// the table read: retracted rows are never returned, rows come back in
// published_at DESC, id DESC order, and the cursor, search and id filters apply.
// `hold` keeps every member_broadcasts answer pending until it is released.
function fakeClient({ fail = false, rowsSource = history, retracted = new Set(), hold = null } = {}) {
  const calls = [];
  const matchers = (expression) => expression.split(",").map((clause) => {
    const ilike = /^(title|body|sender)\.ilike\.\*(.+)\*$/u.exec(clause);
    if (ilike) return (row) => row[ilike[1]].toLowerCase().includes(ilike[2].toLowerCase());
    const eq = /^sender\.eq\.(.+)$/u.exec(clause);
    if (eq) return (row) => row.sender === eq[1];
    const starts = /^sender\.like\.(.+)\*$/u.exec(clause);
    if (starts) return (row) => row.sender.startsWith(starts[1]);
    return null;
  });
  const from = (tableName) => {
    const query = { tableName, filters: [] };
    const builder = {
      select: () => builder,
      is: (column, value) => { query.filters.push(["is", column, value]); return builder; },
      order: (column, options) => { query.filters.push(["order", column, options]); return builder; },
      or: (expression) => { query.filters.push(["or", expression]); return builder; },
      eq: (column, value) => { query.filters.push(["eq", column, value]); return builder; },
      lte: (column, value) => { query.filters.push(["lte", column, value]); return builder; },
      in: (column, values) => { query.filters.push(["in", column, values]); return builder; },
      limit: (n) => { query.limit = n; return builder; },
      then: (resolve, reject) => {
        calls.push(query);
        if (fail) return Promise.resolve({ data: null, error: { message: "offline" } }).then(resolve, reject);
        if (tableName === "member_broadcast_receipts") return Promise.resolve({ data: [{ broadcast_id: "b-067" }], error: null }).then(resolve, reject);
        let rows = rowsSource.filter((row) => !retracted.has(row.id));
        for (const [kind, column, value] of query.filters) {
          if (kind === "lte") rows = rows.filter((row) => row[column] <= value);
          if (kind === "in") rows = rows.filter((row) => value.includes(row[column]));
          if (kind !== "or") continue;
          const cursor = /^published_at\.lt\.([^,]+),and\(published_at\.eq\.([^,]+),id\.lt\.([^)]+)\)$/u.exec(column);
          if (cursor) {
            rows = rows.filter((row) => row.published_at < cursor[1] || (row.published_at === cursor[2] && row.id < cursor[3]));
            continue;
          }
          const tests = matchers(column);
          if (tests.every(Boolean)) rows = rows.filter((row) => tests.some((test) => test(row)));
          else throw new Error(`fake client cannot read or=${column}`);
        }
        const ordered = query.filters.some(([kind]) => kind === "order");
        if (ordered) rows = [...rows].sort((a, b) => (a.published_at === b.published_at ? (a.id < b.id ? 1 : -1) : a.published_at < b.published_at ? 1 : -1));
        const answer = { data: query.limit ? rows.slice(0, query.limit) : rows, error: null };
        return (hold ? hold.then(() => answer) : Promise.resolve(answer)).then(resolve, reject);
      },
    };
    return builder;
  };
  return { from, calls };
}

const bootRows = history.slice(0, MEMBER_ANNOUNCEMENT_LIMIT).map((row) => ({
  id: row.id, sender: row.sender, title: row.title, body: row.body, publishedAt: row.published_at, locale: "en", audience: "chapter", unread: false,
}));
const data = { member: { id: "member-1" }, conversations: [], broadcasts: bootRows, product: { spaces: [] } };

function renderView({ alt = false, client = fakeClient(), lang = "en", viewData = data } = {}) {
  window.history.replaceState({}, "", "/m/messages?filter=announcement");
  render(<LanguageProvider lang={lang}><MessagesView alt={alt} desktop data={viewData} engagementClient={client} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} /></LanguageProvider>);
  return client;
}

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); window.localStorage.clear(); });

describe.each([false, true])("older announcements in Messages (alt=%s)", (alt) => {
  it("pages past the newest 50 until the whole history is shown", async () => {
    const client = renderView({ alt });
    expect(screen.queryByText("Notice for day 214")).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    // Older rows join the end of the paged list; the list's own search finds them.
    const search = () => screen.getAllByPlaceholderText("Search people & threads…")[0];
    fireEvent.change(search(), { target: { value: "day 214" } });
    expect(screen.getAllByText("Notice for day 214").length).toBeGreaterThan(0);
    fireEvent.change(search(), { target: { value: "" } });
    const page = client.calls.find((call) => call.tableName === "member_broadcasts");
    expect(page.filters).toContainEqual(["is", "retracted_at", null]);
    expect(page.filters).toContainEqual(["lte", "published_at", history[49].published_at]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    fireEvent.change(search(), { target: { value: "day 7" } });
    expect(screen.getAllByText("Notice for day 7").length).toBeGreaterThan(0);
    fireEvent.change(search(), { target: { value: "" } });
    expect(screen.getByText("That is every announcement you can see.")).toBeInTheDocument();
  });

  it("marks an older announcement read when it is opened", async () => {
    const onReadBroadcast = vi.fn();
    window.history.replaceState({}, "", "/m/messages?filter=announcement");
    render(<LanguageProvider lang="en"><MessagesView alt={alt} desktop data={data} engagementClient={fakeClient()} onReadConversation={vi.fn()} onReadBroadcast={onReadBroadcast} /></LanguageProvider>);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "day 214" } });
    const unreadBefore = screen.queryAllByLabelText("Unread").length;
    expect(unreadBefore).toBeGreaterThan(0);
    await act(async () => fireEvent.click(screen.getAllByText("Notice for day 214")[0]));
    expect(onReadBroadcast).toHaveBeenCalledWith("b-214");
    expect(screen.queryAllByLabelText("Unread").length).toBeLessThan(unreadBefore);
  });

  it("shows an older announcement as read when a search or card result opens it (#15238)", async () => {
    const onReadBroadcast = vi.fn();
    window.history.replaceState({}, "", "/m/messages?filter=announcement");
    const client = fakeClient();
    const view = (focus) => <LanguageProvider lang="en"><MessagesView alt={alt} desktop data={data} engagementClient={client} focus={focus} onReadConversation={vi.fn()} onReadBroadcast={onReadBroadcast} /></LanguageProvider>;
    const shown = render(view(null));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "day 214" } });
    const unreadBefore = screen.queryAllByLabelText("Unread").length;
    expect(unreadBefore).toBeGreaterThan(0);
    shown.rerender(view({ broadcastId: "b-214" }));
    await act(async () => {});
    expect(onReadBroadcast).toHaveBeenCalledExactlyOnceWith("b-214");
    expect(screen.queryAllByLabelText("Unread").length).toBeLessThan(unreadBefore);
  });

  it("finds an older announcement by searching the whole history", async () => {
    renderView({ alt });
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "turnout recap" } });
    expect(screen.queryByText("Contract vote turnout recap")).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Search all announcements" })));
    expect(screen.getAllByText("Contract vote turnout recap").length).toBeGreaterThan(0);
    expect(screen.getByText("1 announcement matches in your full history.")).toBeInTheDocument();
    // Opening the match marks it read here too.
    expect(screen.queryAllByLabelText("Unread").length).toBeGreaterThan(0);
    await act(async () => fireEvent.click(screen.getAllByText("Contract vote turnout recap")[0]));
    expect(screen.queryAllByLabelText("Unread")).toHaveLength(0);
  });

  // More matches than one page are not counted as the whole history.
  it("says only the newest matches are shown when the search has more", async () => {
    renderView({ alt });
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "Notice for day" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Search all announcements" })));
    expect(screen.getByText("The newest 50 matches are shown. Add words to narrow the search.")).toBeInTheDocument();
    expect(screen.queryByText("50 announcements match in your full history.")).toBeNull();
  });

  // The server search reads the sender, as the list does.
  it("finds an older announcement by its sender", async () => {
    renderView({ alt });
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "issue committee" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Search all announcements" })));
    expect(screen.getByText("1 announcement matches in your full history.")).toBeInTheDocument();
    expect(screen.getAllByText("Notice for day 94").length).toBeGreaterThan(0);
  });

  // The boot read orders by time alone, so rows that share the
  // oldest shown time can be on either side of it; none of them is skipped.
  it("pages past rows that share the oldest shown time", async () => {
    const tie = iso(100);
    const tied = Array.from({ length: 60 }, (_, index) => ({
      id: `t-${String(index).padStart(2, "0")}`, sender: "Campaign office", title: `Tie notice ${index}`, body: `Tie body ${index}`,
      published_at: index < 45 ? iso(200 - index) : tie, locale: "en", audience_scope: "chapter",
    }));
    // The boot kept 50 rows: the 45 newest and five of the fifteen that share the tie, not the lowest ids.
    const boot = [...tied.slice(0, 45), ...["t-59", "t-58", "t-46", "t-47", "t-48"].map((id) => tied.find((row) => row.id === id))]
      .map((row) => ({ id: row.id, sender: row.sender, title: row.title, body: row.body, publishedAt: row.published_at, locale: "en", audience: "chapter", unread: false }));
    renderView({ alt, client: fakeClient({ rowsSource: tied }), viewData: { ...data, broadcasts: boot } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    const search = screen.getAllByPlaceholderText("Search people & threads…")[0];
    for (const missing of [49, 52, 57]) {
      fireEvent.change(search, { target: { value: `Tie notice ${missing}` } });
      expect(screen.getAllByText(`Tie notice ${missing}`).length, `Tie notice ${missing}`).toBeGreaterThan(0);
    }
  });

  // A refresh after a retraction (or an audience change) rechecks cached
  // rows through the same table read and drops the ones it no longer returns.
  it("drops a cached older or searched row a refresh no longer returns", async () => {
    const retracted = new Set();
    const client = fakeClient({ retracted });
    const view = (viewData) => <LanguageProvider lang="en"><MessagesView alt={alt} desktop data={viewData} engagementClient={client} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} /></LanguageProvider>;
    window.history.replaceState({}, "", "/m/messages?filter=announcement");
    const { rerender } = render(view(data));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    const search = () => screen.getAllByPlaceholderText("Search people & threads…")[0];
    fireEvent.change(search(), { target: { value: "turnout recap" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Search all announcements" })));
    expect(screen.getAllByText("Contract vote turnout recap").length).toBeGreaterThan(0);
    retracted.add(history[100].id);
    retracted.add("b-214");
    await act(async () => rerender(view({ ...data, broadcasts: [...bootRows] })));
    expect(screen.queryByText("Contract vote turnout recap")).toBeNull();
    expect(screen.getByText("0 announcements match in your full history.")).toBeInTheDocument();
    fireEvent.change(search(), { target: { value: "day 214" } });
    expect(screen.queryByText("Notice for day 214")).toBeNull();
    fireEvent.change(search(), { target: { value: "day 211" } });
    expect(screen.getAllByText("Notice for day 211").length).toBeGreaterThan(0);
  });

  it("drops an older page that lands after a refresh began", async () => {
    let release;
    const hold = new Promise((resolve) => { release = resolve; });
    const client = fakeClient({ hold });
    const view = (viewData) => <LanguageProvider lang="en"><MessagesView alt={alt} desktop data={viewData} engagementClient={client} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} /></LanguageProvider>;
    window.history.replaceState({}, "", "/m/messages?filter=announcement");
    const { rerender } = render(view(data));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    await act(async () => rerender(view({ ...data, broadcasts: [...bootRows] })));
    await act(async () => { release(); await hold; });
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "day 214" } });
    expect(screen.queryByText("Notice for day 214")).toBeNull();
  });

  // #11676: the boot list carries both languages
  // (languageFields), so memberDataInLanguage builds a new broadcasts array on
  // every language switch and every unrelated update. That is not a refresh:
  // an older page still loading must land.
  it("keeps an older page that lands after a language switch or an unrelated update", async () => {
    let release;
    const hold = new Promise((resolve) => { release = resolve; });
    const client = fakeClient({ hold });
    const loaded = { ...data, broadcasts: bootRows.map((row) => ({ ...row, languageFields: { en: { sender: row.sender }, es: { sender: row.sender } } })) };
    const view = (lang, viewData) => <LanguageProvider lang={lang}><MessagesView alt={alt} desktop data={memberDataInLanguage(viewData, lang)} engagementClient={client} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} /></LanguageProvider>;
    window.history.replaceState({}, "", "/m/messages?filter=announcement");
    const { rerender } = render(view("en", loaded));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    await act(async () => rerender(view("es", loaded)));
    await act(async () => rerender(view("en", { ...loaded, conversations: [] })));
    await act(async () => { release(); await hold; });
    expect(client.calls.filter((call) => call.tableName === "member_broadcasts")).toHaveLength(1);
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "day 214" } });
    expect(screen.getAllByText("Notice for day 214").length).toBeGreaterThan(0);
  });

  // More than a page of equal times, plus an earlier row, pages to the end.
  it("pages through more than a page of equal times without stalling", async () => {
    const tie = iso(100);
    const rowsSource = [
      ...Array.from({ length: 45 }, (_, index) => ({ id: `n-${String(index).padStart(3, "0")}`, sender: "Campaign office", title: `Newer notice ${index}`, body: "Newer", published_at: iso(300 - index), locale: "en", audience_scope: "chapter" })),
      ...Array.from({ length: 120 }, (_, index) => ({ id: `t-${String(index).padStart(3, "0")}`, sender: "Campaign office", title: `Tie notice ${index}`, body: "Tied", published_at: tie, locale: "en", audience_scope: "chapter" })),
      { id: "e-000", sender: "Campaign office", title: "Earlier notice", body: "Earlier", published_at: iso(50), locale: "en", audience_scope: "chapter" },
    ];
    // The boot kept the 45 newest and five tied rows from the middle (its order is by time alone).
    const boot = [...rowsSource.slice(0, 45), ...rowsSource.filter((row) => ["t-050", "t-051", "t-052", "t-053", "t-054"].includes(row.id))]
      .map((row) => ({ id: row.id, sender: row.sender, title: row.title, body: row.body, publishedAt: row.published_at, locale: "en", audience: "chapter", unread: false }));
    renderView({ alt, client: fakeClient({ rowsSource }), viewData: { ...data, broadcasts: boot } });
    for (let page = 0; page < 3; page += 1) {
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    }
    expect(screen.getByText("That is every announcement you can see.")).toBeInTheDocument();
    const search = screen.getAllByPlaceholderText("Search people & threads…")[0];
    for (const title of ["Tie notice 119", "Tie notice 69", "Tie notice 0", "Earlier notice"]) {
      fireEvent.change(search, { target: { value: title } });
      expect(screen.getAllByText(title).length, title).toBeGreaterThan(0);
    }
  });

  // A query with nothing left after literal matching searches nothing, and
  // the count is of the matches the list itself shows.
  it("offers no whole-history search for punctuation alone, and counts what it shows", async () => {
    renderView({ alt });
    const search = screen.getAllByPlaceholderText("Search people & threads…")[0];
    fireEvent.change(search, { target: { value: "%," } });
    expect(screen.queryByRole("button", { name: "Search all announcements" })).toBeNull();
    fireEvent.change(search, { target: { value: "recap, turnout" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Search all announcements" })));
    // Rows share the words but none holds "recap, turnout"; the list shows none, and the count agrees.
    expect(screen.getByText("0 announcements match in your full history.")).toBeInTheDocument();
  });

  it.each([
    ["Dirigentes del sindicato", "Officers election calendar"],
    ["Miembro del comité de la campaña", "Steward meeting calendar"],
    ["Representante regional", "Regional survey closes"],
    ["Representante regional · East County", "Regional survey closes"],
  ])("finds an older notice by the translated system sender %s", async (sender, title) => {
    renderView({ alt, lang: "es" });
    fireEvent.change(screen.getAllByPlaceholderText("Buscar personas e hilos…")[0], { target: { value: sender.toLowerCase() } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Buscar en todos los comunicados" })));
    fireEvent.click(screen.getAllByText(title)[0]);
    expect(screen.getAllByText(sender, { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByText("1 comunicado coincide en todo tu historial.")).toBeInTheDocument();
  });

  // Whole-history search uses the list's own rule, punctuation
  // included, and the limit applies after that rule.
  it("finds an older notice by a phrase with punctuation", async () => {
    renderView({ alt });
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "vote, turnout" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Search all announcements" })));
    expect(screen.getAllByText("Vote, turnout and results").length).toBeGreaterThan(0);
    expect(screen.getByText("1 announcement matches in your full history.")).toBeInTheDocument();
  });

  it("never says the newest 0 matches are shown", async () => {
    const rowsSource = [
      ...history.slice(0, 50),
      ...Array.from({ length: 60 }, (_, index) => ({ id: `v-${String(index).padStart(3, "0")}`, sender: "Campaign office", title: `Vote turnout update ${index}`, body: "No comma here", published_at: iso(100 - index), locale: "en", audience_scope: "chapter" })),
    ];
    renderView({ alt, client: fakeClient({ rowsSource }) });
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "vote, turnout" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Search all announcements" })));
    expect(screen.queryByText(/The newest 0 matches/)).toBeNull();
    expect(screen.getByText("0 announcements match in your full history.")).toBeInTheDocument();
  });

  it("says how far it searched when the search stops before the history ends", async () => {
    const rowsSource = [
      ...history.slice(0, 50),
      ...Array.from({ length: 1100 }, (_, index) => ({ id: `c-${String(index).padStart(4, "0")}`, sender: "Campaign office", title: `Common word ${index}`, body: "Plain", published_at: new Date(Date.UTC(2025, 11, 31) - index * 60000).toISOString(), locale: "en", audience_scope: "chapter" })),
    ];
    renderView({ alt, client: fakeClient({ rowsSource }) });
    fireEvent.change(screen.getAllByPlaceholderText("Search people & threads…")[0], { target: { value: "common, word" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Search all announcements" })));
    expect(screen.getByText("Showing 0 matches from the newest 1000 announcements that share a word with your search. Add words to narrow the search.")).toBeInTheDocument();
  });

  // No history action starts while a refresh rechecks cached rows.
  it("starts no history read while a refresh rechecks cached rows", async () => {
    let release = () => {};
    let hold = null;
    const client = fakeClient();
    const held = { from: (table) => (hold && table === "member_broadcasts" ? fakeClient({ hold }).from(table) : client.from(table)), calls: client.calls };
    const view = (viewData) => <LanguageProvider lang="en"><MessagesView alt={alt} desktop data={viewData} engagementClient={held} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} /></LanguageProvider>;
    window.history.replaceState({}, "", "/m/messages?filter=announcement");
    const { rerender } = render(view(data));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    hold = new Promise((resolve) => { release = resolve; });
    await act(async () => rerender(view({ ...data, broadcasts: [...bootRows] })));
    const before = client.calls.length;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    expect(client.calls.length).toBe(before);
    hold = null;
    await act(async () => { release(); });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    expect(client.calls.length).toBeGreaterThan(before);
  });

  it("says so when the older page cannot be read", async () => {
    renderView({ alt, client: fakeClient({ fail: true }) });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show older announcements" })));
    expect(screen.getByRole("alert")).toHaveTextContent("Older announcements could not be loaded. Try again.");
  });
});

it("shows the controls in Spanish", () => {
  renderView({ lang: "es" });
  expect(screen.getByRole("button", { name: "Mostrar comunicados anteriores" })).toBeInTheDocument();
});

describe("the announcement history read", () => {
  it("carries read state and reports whether more remain", async () => {
    // The page starts at the oldest shown time (inclusive), so its first row is that boundary row.
    const page = await loadMemberAnnouncements(fakeClient(), { userId: "member-1", from: { publishedAt: history[50].published_at } });
    expect(page.items).toHaveLength(50);
    expect(page.items[0].id).toBe(history[50].id);
    // A later page starts strictly after the last row fetched.
    const next = await loadMemberAnnouncements(fakeClient(), { userId: "member-1", after: { publishedAt: page.items.at(-1).publishedAt, id: page.items.at(-1).id } });
    expect(next.items[0].id).toBe(history[100].id);
    expect(page.hasMore).toBe(true);
    expect(page.items.find((item) => item.id === "b-067")?.unread).toBe(false);
    expect(page.items.find((item) => item.id === "b-214")?.unread).toBe(true);
  });

  it("matches a member's search words literally", () => {
    expect(announcementSearchTerm("vote, (turnout) 100%*")).toBe("vote turnout 100");
    expect(announcementSearchTerm("turn_out")).toBe("turn out");
  });
});
