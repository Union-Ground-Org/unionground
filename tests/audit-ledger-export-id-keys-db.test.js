// @vitest-environment node
// UX-UNIONGROUND-AUDIT-EXPORT-WITHHOLDS-ID-ONLY-EVENT-KEYS-20261220 (#15170):
// the audit ledger export shows audit-event keys that hold only ids, counts,
// dates, flags or fixed codes, and keeps withholding the eight that can hold
// typed text or contact data. The live
// behaviour is proven in tests/admin-audit-ledger-export-db.test.js.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findMigrationName, fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const STEM = "audit_ledger_export_shows_id_only_event_keys";
const STAMP = "20261218296000";
const WITHHELD = ["accountEmail", "reason", "resolution", "evidenceReference", "article", "category", "library", "host"];
const squash = (text) => text.replace(/\s+/g, " ").trim();
const allowed = (sql) => [...squash(stripComments(fnBody(sql, "public.export_organization_audit_ledger")))
  .match(/array\[([^\]]*)\]::text\[\] as keys/)[1].matchAll(/'([a-zA-Z]+)'/g)].map((m) => m[1]);

describe("the audit ledger export's detail keys (#15170)", () => {
  const raw = loadMigrationSql(STEM);
  const sql = squash(stripComments(raw));

  it("is one bounded transaction at its stamp that guards its predecessor", () => {
    expect(findMigrationName(STEM)).toBe(`${STAMP}_${STEM}.sql`);
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
    expect(sql).toContain("raise exception 'unreviewed predecessor: public.export_organization_audit_ledger'");
    expect(sql).toContain("private.account_lifecycle_referential_action_trigger_issues()");
  });

  it("adds the id-only and fixed-code event keys and still withholds the free-text and contact keys", () => {
    const before = allowed(loadMigrationSql("20261218288000_admin_audit_ledger_csv_export"));
    const after = allowed(raw);
    expect(after).toEqual(expect.arrayContaining(before));
    expect(after).toEqual(expect.arrayContaining(["questionId", "replyId", "targetKind", "provider", "failureClass", "requestedBy", "caseId", "taskId"]));
    for (const key of WITHHELD) expect(after, key).not.toContain(key);
    expect(new Set(after).size).toBe(after.length);
    // Every shown event key is one the audit events table admits.
    const events = readFileSync("supabase/migrations/20261030201100_two_step_and_session_controls.sql", "utf8");
    const eventKeys = [...events.slice(events.indexOf("add constraint organization_audit_events_metadata_keys")).split("] = '{}'::jsonb")[0].matchAll(/'([a-zA-Z]+)'/g)].map((m) => m[1]);
    for (const key of after.filter((k) => !before.includes(k))) expect(eventKeys, key).toContain(key);
  });

  it("changes nothing else in the export", () => {
    const strip = (text) => squash(stripComments(fnBody(text, "public.export_organization_audit_ledger")))
      .replace(/array\[[^\]]*\]::text\[\] as keys/, "array[...]::text[] as keys")
      .replace(/^create (or replace )?function/i, "create function")
      .replace(/^CREATE OR REPLACE FUNCTION/, "create function");
    const before = strip(loadMigrationSql("20261218288000_admin_audit_ledger_csv_export"));
    const after = strip(raw);
    expect(after.slice(after.indexOf("$function$"))).toBe(before.slice(before.indexOf("$function$")));
  });
});
