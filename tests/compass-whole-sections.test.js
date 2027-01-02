import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadMigrationSql, fnBody } from "./helpers/migration.js";
import { COMPASS_SOURCE_CHARS, classifiedCompassSource } from "../api/_lib/compassDocumentClassification.js";
import { buildGuideMessages } from "../api/_lib/compassPrompts.js";

// BUG-UNIONGROUND-MESH-CONTRACT-WHOLE-SECTIONS-20261210 (#13774), the Compass
// part: whole sources up to 1,800 characters, a part marked as a part, and a
// prompt that still fits the Compass model's 8,192-token window.
const sql = loadMigrationSql("compass_whole_sections");
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const ready = { version: "compass-document-v1", status: "ready", rule: "published-document" };
const source = (snippet, whole) => {
  const value = { source_id: "kb:synthetic-article", kind: "contract", title: "Article 16", ref: "Overtime", snippet, ...(whole === undefined ? {} : { snippet_whole: whole }) };
  value.document_classification = { ...ready, payload_sha256: sha([value.title, value.ref, value.snippet].join("\u001f")) };
  return value;
};

describe("the whole-section migration", () => {
  it("replaces only the three snippet lines and adds the snippet helper", () => {
    const kb = fnBody(sql, "public.search_member_kb");
    expect(kb).toContain("private.compass_section_snippet(a.compass_classification ->> 'text', 1800) as snippet");
    expect(kb).toContain("private.compass_section_snippet(l.description, 1800)");
    expect(kb).not.toMatch(/pg_catalog\.left\([^)]*, 320\)/);
    const hybrid = fnBody(sql, "public.search_member_kb_hybrid");
    expect(hybrid).toContain("case when pg_catalog.char_length(c.article_text) <= 1800 then c.article_text else c.chunk end as snippet");
    expect(hybrid).toContain("from public.search_member_kb(p_query, 6)");
    const source = fnBody(sql, "private.compass_classified_source");
    expect(source).toContain("if pg_catalog.strpos(whole, p_source ->> 'snippet') > 0 then");
    expect(source).toContain("'snippet_whole', snippet = whole");
    expect(source).not.toContain("400");
    // CREATE OR REPLACE resets a function's settings; the hybrid search keeps its iterative scan.
    expect(sql.replace(/\s+/g, " ")).toContain("alter function public.search_member_kb_hybrid(text, extensions.vector, integer) set hnsw.iterative_scan = 'relaxed_order'");
    expect(sql).toMatch(/^begin;$/m);
    expect(sql).toMatch(/^commit;\s*$/m);
    const helper = fnBody(sql, "private.compass_section_snippet");
    expect(helper).toContain("security invoker");
    expect(helper).not.toMatch(/security definer/i);
    // #13845 round 1: the cut keeps the opening and never follows the question.
    expect(helper).not.toMatch(/p_query|to_tsvector|strpos\(lowered/);
    expect(sql).not.toMatch(/compass_section_snippet\([^)]*p_query/);
    expect(sql).toContain("revoke all on function private.compass_section_snippet(text, integer) from public, anon;");
  });
});

describe("a signed document source", () => {
  it("accepts a whole article up to the source limit and refuses a longer one", () => {
    expect(COMPASS_SOURCE_CHARS).toBe(1800);
    expect(classifiedCompassSource(source("A".repeat(1800)))?.snippet).toHaveLength(1800);
    expect(classifiedCompassSource(source("A".repeat(1801)))).toBeNull();
  });
  it("counts characters as PostgreSQL does, so a character outside the Basic Multilingual Plane counts once (#13845 round 1)", () => {
    const exact = `${"A".repeat(1799)}😀`;
    expect(exact.length).toBe(1801);
    expect(classifiedCompassSource(source(exact))?.snippet).toBe(exact);
    expect(classifiedCompassSource(source(`${"A".repeat(1800)}😀`))).toBeNull();
    const mixed = `${"é".repeat(899)}${"😀".repeat(901)}`;
    expect([...mixed].length).toBe(1800);
    expect(classifiedCompassSource(source(mixed))?.snippet).toBe(mixed);
  });
  it("tells the model when only part of a document is shown", () => {
    const whole = buildGuideMessages("What can we ask for in a first contract?", {}, [], [source("An employee is paid the higher rate from the first day.", true)], "member");
    const part = buildGuideMessages("What can we ask for in a first contract?", {}, [], [source("An employee is paid the higher rate from the first day.", false)], "member");
    const text = (messages) => messages.map((message) => message.content).join("\n");
    expect(text(whole)).not.toContain("Only part of this document is shown here.");
    expect(text(part)).toContain("An employee is paid the higher rate from the first day. [Only part of this document is shown here.]");
  });
});

describe("the prompt", () => {
  it("still fits the Compass model's window with six whole sources and the longest history and question", () => {
    const article = "Overtime is paid at one and one half times the regular rate for hours worked beyond forty in a week. ".repeat(30).slice(0, COMPASS_SOURCE_CHARS);
    const sources = Array.from({ length: 6 }, () => ({ ...source(article.trim(), true) }));
    const messages = buildGuideMessages("What can we ask for in a first contract?", {}, [], sources, "member");
    const prompt = messages.map((message) => message.content).join("\n");
    for (let row = 1; row <= 6; row += 1) expect(prompt).toContain(`[S${row}] Article 16 (Overtime): ${article.trim()}`);
    // History is up to six member turns of at most 1,200 characters each, and
    // the question at most 1,200: count them at their limits.
    const characters = messages.reduce((total, message) => total + String(message.content).length, 0) + 6 * 1200 + 1200;
    // About 3.5 characters a token at the worst for this text, plus the 500-token reply, under 8,192 tokens.
    expect(characters / 3.5 + 500).toBeLessThan(8192);
  });
});
