// @vitest-environment node
//
// PERF-UNIONGROUND-CHAPTER-CASE-SEARCH-COUNTS-EVERY-CASE-20261224 (list #15869):
// the Casework hub's search of one chapter. The answers for every kind of
// reader are compared in large-chapter-reads-db.test.js; here are the file and
// what the website sends and does with the answer.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { loadChapterCaseHistory } from "../src/lib/caseworkApi.js";
import { findMigrationName, loadMigrationSql } from "./helpers/migration.js";

const NAME = "chapter_case_search_asks_the_access_rule_once";
const sql = loadMigrationSql(NAME);
const undo = readFileSync(new URL(`../supabase/rollback/${findMigrationName(NAME)}`, import.meta.url), "utf8");

describe("the file", () => {
  it("adds one function that signed-in people may call, and locks or changes nothing else", () => {
    expect(sourceTransactionProblem(sql)).toBeNull();
    expect(sql.match(/^create function /gmu)).toHaveLength(1);
    expect(sql).not.toMatch(/^\s*(?:create or replace|create (?:unique )?index|create policy|alter|drop|insert|update|delete|lock)\b/imu);
    const signature = "public.find_chapter_cases(text, text, uuid[], text, text, text, boolean, integer)";
    expect(sql).toContain(`revoke all on function ${signature} from public, anon, authenticated, service_role;\ngrant execute on function ${signature} to authenticated;`);
    expect(sql.match(/^grant /gmu)).toHaveLength(1);
    expect(undo.match(/^drop function /gmu)).toHaveLength(1);
    expect(undo).toContain(`drop function ${signature};`);
  });

  // The function does not pass through the row policies of the table, so it asks what they ask. The file
  // refuses to run when one more limits reading, or when one of the four says something else.
  it("asks what every row policy on the cases asks, and names all four with their words", () => {
    const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
    const mfa = contract.policyCoverage.restrictiveOnEveryRlsTable;
    const words = [...contract.policies.filter(({ table, cmd }) => table === "member_cases" && ["r", "*"].includes(cmd)), mfa]
      .map(({ name, cmd, permissive, roles, qual }) => `'${name} ${cmd} ${permissive ? "permissive" : "restrictive"} {${roles}} ${qual}'`).sort();
    expect(words).toHaveLength(4);
    expect([.../is distinct from array\[([\s\S]*?)\] then/u.exec(sql)[1].matchAll(/'[^']*'/gu)].map(([one]) => one)).toEqual(words);
    for (const asked of ["private.mfa_satisfied() is not true", "private.member_pin_session_restricted() is not false", "private.case_reads_for_caller(array(select id from cases))", "where reading.readable"]) expect(sql).toContain(asked);
  });

  // A filter that ran before the access rule, on a pattern of the caller's, failed only when a
  // hidden title held the text. So nothing typed meets a case before the rule, and nothing typed is a pattern.
  it("compares nothing with a case before the access rule, and takes no pattern", () => {
    const body = /\$function\$([\s\S]*?)\$function\$/u.exec(sql)[1];
    const [before, after] = body.split("where reading.readable");
    expect(before.slice(before.indexOf("with issues"))).not.toMatch(/p_(?!chapter\b)\w+|_like/u);
    expect(after).toMatch(/from readable c\s+where \(p_status is null/u);
    expect(after.match(/ilike \w+/gu)).toEqual(["ilike step_like", "ilike text_like", "ilike text_like"]);
    for (const [name, typed] of [["text_like", "p_text"], ["step_like", "p_step"]]) {
      expect(body).toContain(`${name} text := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(${typed}, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%';`);
    }
    expect(body.match(/as materialized \(/gu)).toHaveLength(3);
  });

  it("answers with ids and a count, never with a word of an issue", () => {
    const body = /\$function\$([\s\S]*?)\$function\$/u.exec(sql)[1];
    const answers = [...body.matchAll(/jsonb_build_object\(([^;]*)/gu)].map((match) => match[1]).join(" ");
    expect(answers).toContain("'total'");
    expect(answers).toContain("'ids'");
    expect(answers).not.toMatch(/\btitle\b|\breference\b|\bstep\b|full_name|\buser_id\b/u);
  });
});

const row = (id, user = "p-1") => ({ id, user_id: user, reference: `G-${id}`, title: "Schedule" });
function client({ found, cases = [], people = [{ id: "p-1", full_name: "Rosa Diaz", initials: "RD" }] }) {
  const reads = [];
  return {
    reads,
    rpc: vi.fn(async () => found),
    from: (table) => {
      const read = { table, calls: [] };
      reads.push(read);
      const answer = table === "member_cases" ? cases : people;
      const query = new Proxy({}, { get: (_, key) => (key === "then"
        ? (resolve) => Promise.resolve({ data: answer, error: null, count: answer.length }).then(resolve)
        : (...args) => { read.calls.push([key, ...args]); return query; }) });
      return query;
    },
  };
}
const unknown = { data: null, error: { code: "PGRST202", message: "not found" }, status: 404 };

describe("the website's search of one campaign", () => {
  it("sends every filter once and shows the rows in the database's order with its exact count", async () => {
    const db = client({ found: { data: { total: 731, ids: ["b", "a"] }, error: null }, cases: [row("a"), row("b")] });
    const result = await loadChapterCaseHistory(db, "ch-1", { search: " \"North\\West\" 50%_, 'late'\\ ", status: "resolved", caseType: "Pay", step: "Step 1", restricted: "standard", page: 2 });
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("find_chapter_cases", {
      p_chapter: "ch-1", p_text: "\"North\\West\" 50%_, 'late'\\", p_people: ["p-1"], p_status: "resolved", p_case_type: "Pay", p_step: "Step 1", p_restricted: false, p_page: 2,
    });
    expect(result).toMatchObject({ total: 731, page: 2, pageSize: 50, moreNames: false });
    expect(result.rows.map((item) => [item.id, item.member.full_name])).toEqual([["b", "Rosa Diaz"], ["a", "Rosa Diaz"]]);
    const rows = db.reads.find((read) => read.table === "member_cases");
    expect(rows.calls).toContainEqual(["in", "id", ["b", "a"]]);
    expect(rows.calls.some(([, , options]) => options?.count)).toBe(false);
  });

  it("asks for everything without a filter, and reads no row when nothing is found", async () => {
    const db = client({ found: { data: { total: 0, ids: [] }, error: null } });
    expect(await loadChapterCaseHistory(db, "ch-1", { status: "all", restricted: "all", search: "  ", step: " " })).toEqual({ rows: [], total: 0, page: 0, pageSize: 50, moreNames: false });
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("find_chapter_cases", {
      p_chapter: "ch-1", p_text: null, p_people: null, p_status: null, p_case_type: null, p_step: null, p_restricted: null, p_page: 0,
    });
    expect(db.reads).toEqual([]);
  });

  it("leaves out a row the table no longer gives, and keeps the count the database gave", async () => {
    const db = client({ found: { data: { total: 2, ids: ["gone", "a"] }, error: null }, cases: [row("a")] });
    const result = await loadChapterCaseHistory(db, "ch-1");
    expect(result.rows.map((item) => item.id)).toEqual(["a"]);
    expect(result.total).toBe(2);
  });

  // Three of 52 closed cases are reopened while somebody stands on the second page.
  it("answers with the last page there is when the list became shorter than the page asked for, and asks only once more", async () => {
    const db = client({ found: null, cases: [row("a")] });
    db.rpc.mockResolvedValueOnce({ data: { total: 149, ids: [] }, error: null }).mockResolvedValueOnce({ data: { total: 149, ids: ["a"] }, error: null });
    expect(await loadChapterCaseHistory(db, "ch-1", { search: "G", page: 4 })).toMatchObject({ rows: [{ id: "a" }], total: 149, page: 2 });
    expect(db.rpc.mock.calls.map(([, sent]) => [sent.p_page, sent.p_text])).toEqual([[4, "G"], [2, "G"]]);
    for (const [total, page] of [[0, 3], [49, 0]]) {
      db.rpc.mockClear().mockResolvedValue({ data: { total, ids: [] }, error: null });
      expect(await loadChapterCaseHistory(db, "ch-1", { page })).toMatchObject({ rows: [], total, page });
      expect(db.rpc).toHaveBeenCalledTimes(1);
    }
  });

  it("says that it failed when the second question fails", async () => {
    const db = client({ found: { data: null, error: { code: "57014", message: "timeout" }, status: 500 } });
    db.rpc.mockResolvedValueOnce({ data: { total: 49, ids: [] }, error: null });
    await expect(loadChapterCaseHistory(db, "ch-1", { page: 1 })).rejects.toThrow();
  });

  // The website is on the site before the database has the function.
  it("reads the table as before while the database does not know the function", async () => {
    const db = client({ found: unknown, cases: [row("a")] });
    expect(await loadChapterCaseHistory(db, "ch-1", { status: "resolved", search: "G-a", restricted: "restricted" })).toMatchObject({ rows: [{ id: "a" }], total: 1 });
    // The names are looked up once for both ways, and the table read uses them.
    expect(db.reads.filter((read) => read.calls.some(([, , how]) => how === "imatch"))).toHaveLength(1);
    const { calls } = db.reads.findLast((read) => read.table === "member_cases");
    expect(calls).toContainEqual(["or", expect.stringContaining("user_id.in.(p-1)")]);
    expect(calls).toContainEqual(["eq", "chapter_id", "ch-1"]);
    expect(calls).toContainEqual(["eq", "status", "resolved"]);
    expect(calls).toContainEqual(["eq", "is_restricted", true]);
    expect(calls).toContainEqual(["select", expect.any(String), { count: "exact" }]);
    expect(calls).toContainEqual(["range", 0, 49]);
  });

  it.each([["a refusal", { data: null, error: { code: "42501", message: "chapter required" }, status: 403 }],
    ["a read that ran out of time", { data: null, error: { code: "57014", message: "timeout" }, status: 500 }],
    ["an answer it cannot read", { data: { ids: "a" }, error: null }]])("says that it failed after %s and does not start the slow read", async (_what, found) => {
    const db = client({ found, cases: [row("a")] });
    await expect(loadChapterCaseHistory(db, "ch-1")).rejects.toThrow();
    expect(db.reads).toEqual([]);
  });
});
