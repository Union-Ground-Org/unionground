import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdminView } from "../src/views/AdminView.jsx";
import { announcementSearchSenders, systemConversationTitle, systemTitleSearches } from "../src/features/messaging/systemLabels.js";
import { holdSearchStart, loadHoldSearchPage } from "../src/features/messaging/holdConversationSearch.js";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// #12331: Administrator → Organization audit → Preservation orders printed the
// server's own conversation titles in English for a Spanish reader. The server
// stores "Chapter steward" for a member's general steward thread and renames a
// held conversation whose member account was removed "Preserved conversation".
// Those two exact titles read in the reader's language; a steward's name or any
// other stored title stays as stored.
const hold = (conversationId, conversationTitle, memberName = "Renata Cole") => ({
  conversationId, conversationTitle, memberName, memberInitials: "RC", reasonCode: "litigation", placedAt: "2026-03-04T12:00:00.000Z",
});

function renderAdmin(lang, api) {
  render(
    <LanguageProvider lang={lang}>
      <AdminView data={{ member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"] } }} api={{
        loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.adminDesk))),
        loadAdministrativeEvidence: vi.fn().mockResolvedValue({ fieldNoteBlocks: [], packets: [], actions: [], history: [] }),
        ...api,
      }} onNotice={vi.fn()} />
    </LanguageProvider>,
  );
}

const storedAsTyped = ["Rosa Díaz", "Chapter steward ", "chapter steward", "Miembro del comité de la campaña", "Preserved conversation."];

describe("Preservation orders system conversation titles", () => {
  it("shows the two server titles in Spanish and keeps every other title as stored", async () => {
    const rows = [
      hold("conv-steward", "Chapter steward"),
      hold("conv-removed", "Preserved conversation", ""),
      ...storedAsTyped.map((title, index) => hold(`conv-typed-${index}`, title, `Worker ${index}`)),
    ];
    renderAdmin("es", { listLegalHolds: vi.fn().mockResolvedValue(rows) });
    const card = await waitFor(() => {
      const found = document.querySelector("#admin-legal-holds");
      expect(within(found).getByText("Renata Cole")).toBeInTheDocument();
      return found;
    });
    const titleOf = (name) => within(card).getByText(name).closest(".xus-row").querySelectorAll(".xus-meta")[0].textContent;
    expect(titleOf("Renata Cole")).toBe("Conversación: Miembro del comité de la campaña");
    const removed = [...card.querySelectorAll(".xus-row")].find((row) => row.textContent.includes("Conversación preservada") && !row.textContent.includes("Renata"));
    expect(removed.querySelectorAll(".xus-meta")[0].textContent).toBe("Conversación: Conversación preservada");
    storedAsTyped.forEach((title, index) => expect(titleOf(`Worker ${index}`)).toBe(`Conversación: ${title}`));
    expect(card.textContent).not.toContain("inbox.");
  });

  it("keeps the English titles for an English reader", async () => {
    renderAdmin("en", { listLegalHolds: vi.fn().mockResolvedValue([hold("conv-steward", "Chapter steward"), hold("conv-removed", "Preserved conversation", "")]) });
    const card = await waitFor(() => {
      const found = document.querySelector("#admin-legal-holds");
      expect(within(found).getByText("Renata Cole")).toBeInTheDocument();
      return found;
    });
    // #12777 (U01-R2-9): the title line says it is the conversation.
    expect(within(card).getByText("Conversation: Campaign committee member")).toBeInTheDocument();
    expect(within(card).getByText("Conversation: Preserved conversation")).toBeInTheDocument();
    expect(within(card).getAllByText("Preserved conversation")).toHaveLength(1);
  });

  it("names the steward thread in the reader's language in the conversation search", async () => {
    renderAdmin("es", {
      listLegalHolds: vi.fn().mockResolvedValue([]),
      loadHoldConversations: vi.fn().mockResolvedValue({ rows: [
        { id: "conv-1", memberName: "Renata Cole", title: "Chapter steward" },
        { id: "conv-2", memberName: "Ana Ruiz", title: "Rosa Díaz" },
      ], nextCursor: null }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Buscar conversaciones" }));
    const row = (name) => screen.getByText(name).closest(".xus-row");
    await waitFor(() => expect(row("Renata Cole")).toHaveTextContent("Miembro del comité de la campaña"));
    expect(row("Ana Ruiz")).toHaveTextContent("Rosa Díaz");
  });

  it.each([
    ["es", "comité", "dirigentes"],
    ["en", "committee", "officers"],
  ])("finds stored notice senders from their labels in %s", (lang, steward, officers) => {
    const t = (key) => translate(lang, key);
    expect(announcementSearchSenders(steward, t)).toEqual(["Chapter steward"]);
    expect(announcementSearchSenders(officers, t)).toEqual(["Union officers"]);
    expect(announcementSearchSenders("", t)).toEqual([]);
    expect(announcementSearchSenders("zzz", t)).toEqual([]);
  });

  it("maps only the exact stored strings", () => {
    const t = (key) => `T:${key}`;
    expect(systemConversationTitle("Chapter steward", t)).toBe("T:inbox.chapterSteward");
    expect(systemConversationTitle("Preserved conversation", t)).toBe("T:admin.legalHoldUnnamed");
    for (const title of [...storedAsTyped, "", null, undefined, "constructor", "__proto__", "toString"]) {
      expect(systemConversationTitle(title, t)).toBe(title);
    }
  });

  // #12391: the server searches stored titles, so the page also
  // searches the stored system title whose translated label was typed.
  // The fake pages like list_legal_hold_conversations: 25 rows from an offset.
  function searchApi(byQuery, { failing = [] } = {}) {
    return vi.fn(async ({ search, cursor }) => {
      if (failing.includes(search)) throw new Error("search failed");
      const all = byQuery[search] ?? [];
      const offset = cursor ?? 0;
      return { rows: all.slice(offset, offset + 25), nextCursor: offset + 25 < all.length ? offset + 25 : null };
    });
  }
  const people = (prefix, count, title = "Chapter steward") => Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, memberName: `${prefix}-${index}`, title }));
  const shownNames = () => [...document.querySelectorAll("#admin-legal-holds .xus-row strong")].map((node) => node.textContent);

  async function search(lang, typed, loadHoldConversations) {
    renderAdmin(lang, { listLegalHolds: vi.fn().mockResolvedValue([]), loadHoldConversations });
    const field = await screen.findByLabelText(lang === "es" ? "Buscar una conversación" : "Find a conversation", { selector: "input" });
    fireEvent.change(field, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Buscar conversaciones" : "Search conversations" }));
  }

  // Every page of the current search, in order, by pressing "Next".
  async function walkPages(lang, loadHoldConversations) {
    const pages = [];
    await waitFor(() => expect(loadHoldConversations).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: lang === "es" ? "Buscar conversaciones" : "Search conversations" })).not.toHaveAttribute("aria-busy", "true"));
    for (;;) {
      await waitFor(() => expect(shownNames().length + document.querySelectorAll("#admin-legal-holds [role='alert']").length).toBeGreaterThan(0));
      pages.push(shownNames());
      const next = screen.queryByRole("button", { name: lang === "es" ? "Siguientes conversaciones" : "Next conversations" });
      if (!next) return pages;
      const before = loadHoldConversations.mock.calls.length;
      fireEvent.click(next);
      await waitFor(() => expect(loadHoldConversations.mock.calls.length).toBeGreaterThan(before));
      await waitFor(() => expect(shownNames()).not.toEqual(pages.at(-1)));
    }
  }

  it.each([
    ["Comité", "Chapter steward", "Miembro del comité de la campaña"],
    ["campana", "Chapter steward", "Miembro del comité de la campaña"],
    ["preservada", "Preserved conversation", "Conversación preservada"],
  ])("finds the system title when a Spanish admin types %s", async (typed, stored, shown) => {
    const loadHoldConversations = searchApi({
      [typed]: [{ id: "named", memberName: "Comité Ruiz", title: "Rosa Díaz" }],
      [stored]: [{ id: "system", memberName: "Renata Cole", title: stored }],
    });
    await search("es", typed, loadHoldConversations);
    await waitFor(() => expect(screen.getByText("Renata Cole").closest(".xus-row")).toHaveTextContent(shown));
    expect(loadHoldConversations.mock.calls.map(([options]) => options.search)).toEqual([typed, stored]);
    expect(shownNames()).toEqual(["Comité Ruiz", "Renata Cole"]);
  });

  it("shows a conversation found by both searches once across every page, and skips none (#12403 read, P3-a)", async () => {
    const typedRows = people("t", 30);
    typedRows[28] = { id: "shared", memberName: "Shared Comité", title: "Chapter steward" };
    const storedRows = [{ id: "shared", memberName: "Shared Comité", title: "Chapter steward" }, ...people("s", 4)];
    const loadHoldConversations = searchApi({ Comité: typedRows, "Chapter steward": storedRows });
    await search("es", "Comité", loadHoldConversations);
    const pages = await walkPages("es", loadHoldConversations);
    const all = pages.flat();
    expect(all.filter((name) => name === "Shared Comité")).toHaveLength(1);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(34);
  });

  it("keeps 25 rows a page in the server's order, the typed search first (#12403 read, P3-b)", async () => {
    const typedRows = people("t", 27);
    const storedRows = people("s", 30);
    const loadHoldConversations = searchApi({ Comité: typedRows, "Chapter steward": storedRows });
    await search("es", "Comité", loadHoldConversations);
    const pages = await walkPages("es", loadHoldConversations);
    expect(pages.map((page) => page.length)).toEqual([25, 25, 7]);
    expect(pages.flat()).toEqual([...typedRows, ...storedRows].map((row) => row.memberName));
    expect(loadHoldConversations.mock.calls.map(([options]) => options)).toEqual([
      { search: "Comité", cursor: null },
      { search: "Comité", cursor: 25 },
      { search: "Chapter steward", cursor: null },
      { search: "Chapter steward", cursor: 23 },
    ]);
  });

  // #12406: overlapping searches left an empty page, or a short
  // one, while rows were still to come.
  it.each([
    ["never shows an empty page while rows remain", 25, 5, [25, 5]],
    ["holds 25 rows a page when 25 remain", 30, 30, [25, 25, 10]],
  ])("%s when the searches overlap", async (_name, typedCount, extraCount, sizes) => {
    const typedRows = people("t", typedCount);
    const storedRows = [...typedRows, ...people("s", extraCount)];
    const loadHoldConversations = searchApi({ Comité: typedRows, "Chapter steward": storedRows });
    await search("es", "Comité", loadHoldConversations);
    const pages = await walkPages("es", loadHoldConversations);
    expect(pages.map((page) => page.length)).toEqual(sizes);
    expect(pages.flat()).toEqual(storedRows.map((row) => row.memberName));
  });

  // LEDGER-1061 (the #12406 and #12410 reads): a later page with nothing new.
  const holdNote = () => document.querySelector("#admin-legal-holds [aria-live='polite'].xus-note")?.textContent ?? null;
  const nextButton = () => screen.queryByRole("button", { name: "Siguientes conversaciones" });

  it("keeps the last rows and says there are no more when the next page only repeats them", async () => {
    const typedRows = people("t", 25);
    const loadHoldConversations = searchApi({ Comité: typedRows, "Chapter steward": typedRows });
    await search("es", "Comité", loadHoldConversations);
    await waitFor(() => expect(shownNames()).toHaveLength(25));
    fireEvent.click(nextButton());
    await waitFor(() => expect(holdNote()).toBe("No hay más conversaciones que coincidan."));
    expect(shownNames()).toEqual(typedRows.map((row) => row.memberName));
    expect(nextButton()).toBeNull();
    expect(screen.queryByText("No hay coincidencias para esta búsqueda o filtro.")).toBeNull();
  });

  it("sends at most four requests for one Next and keeps Next when the page found only repeats", async () => {
    const typedRows = people("t", 100);
    const storedRows = [...typedRows, ...people("s", 3)];
    const loadHoldConversations = searchApi({ Comité: typedRows, "Chapter steward": storedRows });
    await search("es", "Comité", loadHoldConversations);
    for (let page = 1; page < 4; page += 1) {
      await waitFor(() => expect(shownNames()[0]).toBe(`t-${(page - 1) * 25}`));
      fireEvent.click(nextButton());
    }
    await waitFor(() => expect(shownNames()[0]).toBe("t-75"));
    const before = loadHoldConversations.mock.calls.length;
    fireEvent.click(nextButton());
    await waitFor(() => expect(holdNote()).toBe("Estos resultados ya aparecieron. Usa Siguientes conversaciones para seguir buscando."));
    expect(loadHoldConversations.mock.calls.length - before).toBe(4);
    expect(shownNames()).toEqual([]);
    fireEvent.click(nextButton());
    await waitFor(() => expect(shownNames()).toEqual(["s-0", "s-1", "s-2"]));
    expect(holdNote()).toBeNull();
    expect(nextButton()).toBeNull();
  });

  it.each(["o", "de", "DÉ"])("sends one search for the short query %j (#12403 read, P3-c)", async (typed) => {
    const loadHoldConversations = searchApi({});
    await search("es", typed, loadHoldConversations);
    await waitFor(() => expect(loadHoldConversations).toHaveBeenCalledTimes(1));
    expect(loadHoldConversations).toHaveBeenCalledWith({ search: typed, cursor: null });
  });

  it("keeps the rows that loaded beside the error when the other search fails (#12403 read, P3-d)", async () => {
    const loadHoldConversations = searchApi({ Comité: people("t", 2) }, { failing: ["Chapter steward"] });
    await search("es", "Comité", loadHoldConversations);
    await waitFor(() => expect(within(document.querySelector("#admin-legal-holds")).getByRole("alert")).toBeInTheDocument());
    expect(shownNames()).toEqual(["t-0", "t-1"]);
    // "Next" retries the failed search from where it stopped, without repeats.
    loadHoldConversations.mockImplementation(searchApi({ Comité: people("t", 2), "Chapter steward": [people("t", 1)[0], ...people("s", 1)] }));
    fireEvent.click(screen.getByRole("button", { name: "Siguientes conversaciones" }));
    await waitFor(() => expect(shownNames()).toEqual(["s-0"]));
    expect(loadHoldConversations).toHaveBeenLastCalledWith({ search: "Chapter steward", cursor: null });
    expect(within(document.querySelector("#admin-legal-holds")).queryByRole("alert")).toBeNull();
  });

  it("shows the error alone when the only search fails, and offers no Next", async () => {
    const loadHoldConversations = searchApi({}, { failing: ["Rosa"] });
    await search("es", "Rosa", loadHoldConversations);
    await waitFor(() => expect(within(document.querySelector("#admin-legal-holds")).getByRole("alert")).toBeInTheDocument());
    expect(shownNames()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Siguientes conversaciones" })).toBeNull();
  });

  it("sends one search when the stored title already holds the typed text", async () => {
    const loadHoldConversations = searchApi({});
    await search("es", "PRESERV", loadHoldConversations);
    await waitFor(() => expect(loadHoldConversations).toHaveBeenCalledTimes(1));
    expect(loadHoldConversations).toHaveBeenCalledWith({ search: "PRESERV", cursor: null });
  });

  it("pages an English search exactly as before: one search, 25 rows a page", async () => {
    const rows = people("e", 60, "Scheduling");
    const loadHoldConversations = searchApi({ steward: rows });
    await search("en", "steward", loadHoldConversations);
    const pages = await walkPages("en", loadHoldConversations);
    expect(pages.map((page) => page.length)).toEqual([25, 25, 10]);
    expect(loadHoldConversations.mock.calls.map(([options]) => options)).toEqual([
      { search: "steward", cursor: null }, { search: "steward", cursor: 25 }, { search: "steward", cursor: 50 },
    ]);
  });

  it("names a stored system title only for text its translated label holds", () => {
    const es = (key) => ({ "inbox.chapterSteward": "Miembro del comité de la campaña", "admin.legalHoldUnnamed": "Conversación preservada" })[key];
    const en = (key) => ({ "inbox.chapterSteward": "Chapter steward", "admin.legalHoldUnnamed": "Preserved conversation" })[key];
    expect(systemTitleSearches("comité", es)).toEqual(["Chapter steward"]);
    expect(systemTitleSearches(" Conversación ", es)).toEqual(["Preserved conversation"]);
    expect(systemTitleSearches("del", es)).toEqual(["Chapter steward"]);
    expect(systemTitleSearches("de", es)).toEqual([]);
    expect(systemTitleSearches(" o ", es)).toEqual([]);
    expect(systemTitleSearches("Chapter", es)).toEqual([]);
    expect(systemTitleSearches("Rosa", es)).toEqual([]);
    expect(systemTitleSearches("", es)).toEqual([]);
    for (const typed of ["chapter", "steward", "preserved", "Rosa"]) expect(systemTitleSearches(typed, en)).toEqual([]);
    const renamed = (key) => ({ "inbox.chapterSteward": "Section steward", "admin.legalHoldUnnamed": "Preserved conversation" })[key];
    expect(systemTitleSearches("section", renamed)).toEqual(["Chapter steward"]);
  });

  it("stops a page that cannot fill, and keeps a later page's place when a call fails", async () => {
    const t = (key) => ({ "inbox.chapterSteward": "Miembro del comité de la campaña", "admin.legalHoldUnnamed": "Conversación preservada" })[key];
    expect(holdSearchStart("  comité ", t)).toEqual({ searches: ["comité", "Chapter steward"], index: 0, offset: 0, shown: [] });
    // An answer that is not a list ends the page on the server's cursor; one that
    // repeats rows already shown never loops past the call limit.
    const odd = vi.fn(async () => ({ rows: null, nextCursor: 25 }));
    expect(await loadHoldSearchPage(odd, holdSearchStart("Rosa", t)))
      .toEqual({ rows: [], nextCursor: { searches: ["Rosa"], index: 0, offset: 25, shown: [] }, failed: false });
    expect(odd).toHaveBeenCalledTimes(1);
    const repeats = vi.fn(async () => ({ rows: [{ id: "a" }, { id: "b" }], nextCursor: null }));
    const filled = await loadHoldSearchPage(repeats, { searches: ["x", "y", "z", "w", "v", "u", "t"], index: 0, offset: 0, shown: [] });
    expect(filled.rows.map((row) => row.id)).toEqual(["a", "b"]);
    // LEDGER-1061: at most four calls a click; the page keeps its place for "Next".
    expect(repeats).toHaveBeenCalledTimes(4);
    expect(filled.nextCursor).toEqual({ searches: ["x", "y", "z", "w", "v", "u", "t"], index: 4, offset: 0, shown: ["a", "b"] });
    // A server that answers only rows already shown while claiming more stops at the call limit.
    const endless = vi.fn(async ({ cursor }) => ({ rows: [{ id: "a" }], nextCursor: (cursor ?? 0) + 25 }));
    const stopped = await loadHoldSearchPage(endless, { searches: ["x"], index: 0, offset: 0, shown: ["a"] });
    expect(stopped.rows).toEqual([]);
    expect(endless).toHaveBeenCalledTimes(4);
    expect(stopped.nextCursor).toEqual({ searches: ["x"], index: 0, offset: 100, shown: ["a"] });
    // A later page that fails before loading anything keeps its place for "Next".
    const failing = vi.fn(async () => { throw new Error("down"); });
    const later = { searches: ["Rosa", "Chapter steward"], index: 1, offset: 0, shown: ["a"] };
    expect(await loadHoldSearchPage(failing, later)).toEqual({ rows: [], nextCursor: later, failed: true });
  });
});

