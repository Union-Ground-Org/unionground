// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CASE_SEARCH_PEOPLE, loadCaseworkHistory, loadChapterCaseHistory } from "../src/lib/caseworkApi.js";
import { nameSearchPattern } from "../src/lib/nameSearchPattern.js";

const finds = (typed, name) => new RegExp(nameSearchPattern(typed), "iu").test(name);

// A small database: each table answers with the rows this person may read, and
// applies the filters the search sends.
function clientFor({ cases, people, peopleError = null }) {
  const reads = [];
  const from = (table) => {
    const read = { table, calls: [] };
    reads.push(read);
    let rows = table === "member_cases" ? cases : people;
    const query = {
      select: () => query, order: () => query,
      eq: (column, value) => { read.calls.push(["eq", column, value]); rows = rows.filter((row) => row[column] === value); return query; },
      in: (column, values) => { rows = rows.filter((row) => values.includes(row[column])); return query; },
      filter: (column, operator, pattern) => { expect(operator).toBe("imatch"); rows = rows.filter((row) => new RegExp(pattern, "iu").test(row[column])); return query; },
      limit: (count) => { rows = rows.slice(0, count); return query; },
      range: (start, end) => { read.total = rows.length; rows = rows.slice(start, end + 1); return query; },
      or: (text) => {
        read.or = text;
        // A closing parenthesis ends an unquoted PostgREST logic expression.
        const filter = /^reference\.ilike\.("%(?:[^"\\]|\\.)*%"|%[^),]*%),title\.ilike\.\1(?:,user_id\.in\.\(([^)]*)\))?$/u.exec(text);
        if (!filter) throw new Error("Invalid case search filter: " + text);
        const pattern = filter[1].startsWith('"') ? JSON.parse(filter[1]) : filter[1];
        // After PostgREST unquotes the value, ILIKE consumes a backslash before the next character.
        const term = pattern.slice(1, -1).replace(/\\(.)/gu, "$1").toLowerCase();
        const ids = (filter[2] || "").split(",");
        rows = rows.filter((row) => row.reference.toLowerCase().includes(term) || row.title.toLowerCase().includes(term) || ids.includes(row.user_id));
        return query;
      },
      then: (resolve, reject) => Promise.resolve(table === "member_profiles" && peopleError
        ? { data: null, error: peopleError } : { data: rows, error: null, count: read.total }).then(resolve, reject),
    };
    return query;
  };
  // A database without find_chapter_cases: the table answers (tests/chapter-case-search.test.js has the other).
  return { reads, from, rpc: async () => ({ data: null, error: { code: "PGRST202" } }), auth: { getUser: async () => ({ data: { user: { id: "steward" } }, error: null }) } };
}

const aCase = (id, user, extra = {}) => ({ id, user_id: user, reference: `G-${id}`, title: "Schedule", steward_user_id: "steward", chapter_id: "ch-1", is_restricted: false, status: "active", ...extra });
const adrian = { id: "p-adrian", full_name: "Adrián Peña" };
const rosa = { id: "p-rosa", full_name: "Rosa Diaz" };

describe("a typed name", () => {
  it.each([
    ["Adrian", "Adrián Peña"], ["ADRIÁN", "Adrian Pena"], ["pena", "Adrián Peña"], ["angel", "Ángel Núñez"],
    ["Conceicao", "Conceição Lima"], ["o'brien", "Mary O'Brien"], ["rosa  diaz", "Rosa Diaz"], [" Rosa ", "Rosa Diaz"],
  ])("%s finds %s", (typed, name) => expect(finds(typed, name)).toBe(true));
  it("takes every other sign for itself", () => {
    expect(finds("R.sa", "Rosa Diaz")).toBe(false);
    expect(finds("Smith (Jr.)", "Al Smith (Jr.)")).toBe(true);
    expect(finds("a|b", "Rosa Diaz")).toBe(false);
    expect(nameSearchPattern(null)).toBe("");
  });
});

describe("the case search in the Issue work hub", () => {
  const searches = [
    ["a Steward", (client, options) => loadCaseworkHistory(client, options)],
    ["a Campaign lead", (client, options) => loadChapterCaseHistory(client, "ch-1", options)],
  ];
  it.each(searches)("finds a case by its member's name for %s", async (_, search) => {
    const client = clientFor({ cases: [aCase("1", adrian.id), aCase("2", rosa.id)], people: [adrian, rosa] });
    const result = await search(client, { search: "adrian" });
    expect(result.rows.map((row) => row.id)).toEqual(["1"]);
    expect(result).toMatchObject({ total: 1, moreNames: false });
  });

  it.each(searches)("still finds a reference and a title for %s", async (_, search) => {
    const client = clientFor({ cases: [aCase("1", adrian.id), aCase("2", rosa.id, { title: "Overtime" })], people: [adrian, rosa] });
    expect((await search(client, { search: "G-1" })).rows.map((row) => row.id)).toEqual(["1"]);
    expect((await search(client, { search: "overtime" })).rows.map((row) => row.id)).toEqual(["2"]);
  });

  it.each(searches)("keeps parentheses inside the search text for %s", async (_, search) => {
    const bob = { id: "p-bob", full_name: "Al (Bob) Reyes" };
    const client = clientFor({
      cases: [aCase("1", bob.id), aCase("2", rosa.id, { title: 'Al (Bob) "A" \\ West' }), aCase("3", rosa.id, { title: 'Other) "A"  West' })],
      people: [bob, rosa],
    });
    expect((await search(client, { search: "Al (Bob)" })).rows.map((row) => row.id)).toEqual(["1", "2"]);
    expect((await search(client, { search: ') "A" \\ West' })).rows.map((row) => row.id)).toEqual(["2"]);
  });

  it.each(searches)("distinguishes literal backslashes in scoped titles and references for %s", async (_, search) => {
    const cases = [
      aCase("4", rosa.id, { title: "North\\West" }),
      aCase("5", rosa.id, { title: "NorthWest" }),
      aCase("6", rosa.id, { reference: "North\\West" }),
      aCase("7", rosa.id, { reference: "NorthWest" }),
      aCase("8", rosa.id, { title: "North\\West", steward_user_id: "another", chapter_id: "ch-2" }),
    ];
    const client = clientFor({ cases, people: [rosa] });
    const ids = async (term) => (await search(client, { search: term })).rows.map((row) => row.id);
    expect(await ids("NorthWest")).toEqual(["5", "7"]);
    expect(await ids("north\\west")).toEqual(["4", "6"]);
  });

  it("never brings a case from outside the person's own list, whoever's name matches", async () => {
    const cases = [aCase("1", adrian.id, { steward_user_id: "another" }), aCase("2", adrian.id, { chapter_id: "ch-2" })];
    expect(await loadCaseworkHistory(clientFor({ cases: [cases[0]], people: [adrian] }), { search: "adrian" })).toMatchObject({ rows: [], total: 0, moreNames: false });
    expect(await loadChapterCaseHistory(clientFor({ cases: [cases[1]], people: [adrian] }), "ch-1", { search: "adrian" })).toMatchObject({ rows: [], total: 0, moreNames: false });
  });

  it("finds nothing by a name the list itself may not show", async () => {
    // The restricted case is readable; its member's profile is not.
    const client = clientFor({ cases: [aCase("1", adrian.id, { is_restricted: true })], people: [rosa] });
    expect((await loadCaseworkHistory(client, { search: "adrian" })).rows).toEqual([]);
    expect((await loadCaseworkHistory(client, { search: "G-1" })).rows[0].member).toBeNull();
  });

  it("keeps the other filters beside a name", async () => {
    const client = clientFor({ cases: [aCase("1", adrian.id), aCase("2", adrian.id, { status: "resolved" })], people: [adrian] });
    expect((await loadCaseworkHistory(client, { search: "adrian", status: "resolved" })).rows.map((row) => row.id)).toEqual(["2"]);
  });

  it("says so when more people match than one search looks up", async () => {
    const people = Array.from({ length: CASE_SEARCH_PEOPLE + 1 }, (_, index) => ({ id: `p-${index}`, full_name: `Maria ${index}` }));
    const client = clientFor({ cases: [aCase("1", "p-0")], people });
    const result = await loadCaseworkHistory(client, { search: "maria" });
    expect(result.moreNames).toBe(true);
    expect(client.reads.find((read) => read.or).or.match(/p-\d+/gu)).toHaveLength(CASE_SEARCH_PEOPLE);
  });

  it("fails when the names could not be read, instead of saying that nothing matches", async () => {
    const client = clientFor({ cases: [aCase("1", adrian.id)], people: [adrian], peopleError: { message: "timeout", code: "57014" } });
    await expect(loadCaseworkHistory(client, { search: "adrian" })).rejects.toThrow();
  });

  it("asks for no names when nothing was typed", async () => {
    const client = clientFor({ cases: [], people: [adrian] });
    await loadCaseworkHistory(client, { search: "" });
    expect(client.reads.map((read) => read.table)).toEqual(["member_cases"]);
  });
});

describe("the search box", () => {
  it.each([
    ["en", "Search worker's name, reference or title", /More than 100 people match this name/],
    ["es", "Buscar nombre del trabajador, referencia o título", /Más de 100 personas coinciden con este nombre/],
  ])("says that it takes a name, and when a name is too short (%s)", async (lang, label, notice) => {
    const api = {
      loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], drafts: [], patterns: [] }),
      loadCaseworkHistory: vi.fn(async ({ search }) => ({ rows: [], total: 0, page: 0, pageSize: 50, moreNames: search === "a" })),
    };
    render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="ch-1" api={api} onNotice={vi.fn()} /></LanguageProvider>);
    const box = await screen.findByLabelText(label);
    const list = within(document.getElementById("casework-hub-history"));
    await waitFor(() => expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(1));
    expect(list.queryByText(notice)).toBeNull();
    fireEvent.change(box, { target: { value: "a" } });
    fireEvent.submit(box.form);
    expect(await list.findByText(notice)).toHaveAttribute("role", "status");
    fireEvent.change(box, { target: { value: "adrian" } });
    fireEvent.submit(box.form);
    await waitFor(() => expect(list.queryByText(notice)).toBeNull());
  });
});
