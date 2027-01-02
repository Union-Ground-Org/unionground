// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseFunctions } from "../scripts/account-case-graph-inventory.mjs";

const sql = readFileSync(new URL("../supabase/migrations/20261203094230_connected_send_scoped_receipts.sql", import.meta.url), "utf8");
const functions = parseFunctions(sql, "candidate");
const source = name => functions.find(fn => fn.name === name)?.source;

describe("round-1 collision repair keeps operation keys out of the raw row-id namespace", () => {
  it("registers the new Auth-owned mapping and checks lifecycle closure after the trigger review", () => {
    expect(sql).toMatch(/insert into private\.account_lifecycle_manifest\s*\(schema_name,\s*table_name,\s*user_column,\s*delete_disposition,\s*export_disposition,\s*export_inventory_basis,\s*exclusion_reason,\s*note\)\s*values\s*\('private',\s*'scoped_operation_keys',\s*'actor_user_id',\s*'cascade',\s*'excluded_with_reason',\s*'auth_user_fk',\s*'[^']+',\s*'[^']+'\)/);
    const assertion = sql.indexOf("do $assert_scoped_operation_keys_lifecycle$");
    expect(assertion).toBeGreaterThan(sql.indexOf("insert into private.account_lifecycle_trigger_review"));
    expect(assertion).toBeLessThan(sql.lastIndexOf("commit;"));
    for (const invariant of ["referential_action_trigger_issues", "unmanaged_restrictive_fks", "unmanaged_export_fks"]) {
      expect(sql.slice(assertion)).toContain(`private.account_lifecycle_${invariant}()`);
    }
  });
  it("an alert receipt and the steward request have separate identities", () => {
    const alert = source("public.alert_member_emergency_steward");
    expect(alert).toContain("private.scoped_operation_key(");
    expect(alert).not.toContain("md5('emergency-steward-alert:");
    expect(alert).toContain("values (steward_request_id, caller, null)");
    expect(alert).toContain("'emergency-steward-request'");
    expect(alert).not.toContain("where request.id = p_idempotency_key");
  });
  it("supplied mentorship operation keys resolve through scope-qualified mapping", () => {
    const pair = source("public.create_member_mentorship_pair");
    expect(pair).toContain("private.scoped_operation_key(");
    expect(pair).not.toContain("md5('mentorship-pair:");
    expect(sql).toContain("primary key (namespace, scope_key, request_key)");
    expect(sql).toContain("storage_key uuid not null default extensions.gen_random_uuid() unique");
  });
  it("sweeps the same raw-versus-derived alias across all retained producers", () => {
    for (const fn of functions) {
      expect(fn.source, fn.name).not.toMatch(/md5\('(?:cw-send|organization-self-create|catalog-placement|coordination-record|coordination-transition|catalog-vouch|chapter-handshake|chapter-partner-invitation|mentorship|hr-contact|onboarding-step|analytics-layout|emergency-steward-alert|accommodation-event|coalition-vote):/);
    }
  });
  it("leaves Main template identity and member_forms revision/trigger behavior untouched", () => {
    expect(functions.some(fn => /form_template|form_points|award_member_points|_form_as_case|approve_form|submit_form|return_form|get_form_filing_payload|list_shared_member_drafts/.test(fn.name))).toBe(false);
    expect(sql).not.toMatch(/alter table public\.(?:member_forms|form_templates)|update public\.member_forms|disable trigger/i);
  });
});
