// @vitest-environment node
// REQ-UNIONGROUND-ADMIN-DEMO-MODE-HIDDEN-FICTIONAL-ORGANIZATION-20261206 (#12624):
// offline pins on the demo-mode migrations. The live proof is
// tests/demo-mode-db.test.js; the live catalog is scripts/db-contract.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fnBody, loadMigrationSql, migrationNames, stripComments } from "./helpers/migration.js";

const M1 = "20261208113000_demo_organization_boundary";
const M2 = "20261208113010_demo_act_as_and_audit";
const boundary = loadMigrationSql(M1);
const lifetime = loadMigrationSql("20261211231000_demo_act_as_session_lifetime");
const actAs = loadMigrationSql(M2);
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

// The predecessor may say "create function"; the re-emission says "create or replace".
const declared = (text) => text.replace(/^create (?:or replace )?function /, "create or replace function ");

function previous(stem, name) {
  return declared(stripComments(fnBody(loadMigrationSql(stem), name)));
}

describe("demo organization boundary migration", () => {
  it("runs each migration in one transaction, in order after the slots they were given", () => {
    for (const sql of [boundary, actAs, lifetime]) {
      expect(sql).toMatch(/^begin;$/m);
      expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    }
    const names = migrationNames();
    expect(names.indexOf(`${M2}.sql`)).toBe(names.indexOf(`${M1}.sql`) + 1);
    expect(actAs).toContain("demo act-as requires 20261208113000_demo_organization_boundary");
  });

  it("re-emits each changed reader with exactly one added line, behind its predecessor digest", () => {
    const sql = stripComments(boundary);
    const cases = [
      ["private.organization_clears_signup_boundary", "20261028080000_platform_organization_boundary",
        "    where o.id = p_organization_id and o.kind = 'union'\n",
        "      and not exists (select 1 from private.demo_organization d where d.organization_id = o.id)\n"],
      ["public.search_intake_pass_organizations", "20261120055812_intake_review_pass_invite_request",
        "      and pg_catalog.starts_with(pg_catalog.lower(o.name), prefix)\n",
        "      and not private.organization_is_demo(o.id)\n"],
      ["public.member_pin_signin_offered", "20261003040000_member_pin_signin",
        "    where o.status = 'active'\n",
        "      and not private.organization_is_demo(o.id)\n"],
    ];
    for (const [name, stem, anchor, added] of cases) {
      const before = previous(stem, name);
      expect(before, name).toContain(anchor);
      expect(declared(fnBody(sql, name)), name).toBe(before.replace(anchor, anchor + added));
      expect(boundary, name).toContain(`'${name}(`);
    }
  });

  it("keeps real accounts out and demo people in, in the database", () => {
    const membership = fnBody(boundary, "private.guard_demo_organization_membership");
    expect(membership).toContain("private.user_is_demo_persona(new.user_id) is distinct from private.organization_is_demo(v_organization)");
    expect(boundary).toMatch(/create trigger b05_demo_organization_membership before insert or update on public\.organization_memberships/);
    expect(boundary).toMatch(/create trigger b05_demo_organization_membership before insert or update on public\.member_chapter_memberships/);
    expect(boundary).toMatch(/create trigger b05_demo_persona_platform_operator before insert or update on private\.platform_operators/);
    const persona = fnBody(boundary, "private.guard_demo_persona");
    for (const needle of ["raw_app_meta_data ->> 'ug_demo_persona' = 'true'", "demo person belongs to another organization", "demo person cannot be a platform operator"]) {
      expect(persona).toContain(needle);
    }
    const designation = fnBody(boundary, "private.guard_demo_organization");
    for (const needle of ["o.is_fictional and o.kind = 'union'", "private.bot_production_marks", "demo organization must be empty when designated"]) {
      expect(designation).toContain(needle);
    }
    // The demo organization is not bot data: nothing here writes the bot ledger or the signup switch.
    expect(stripComments(boundary)).not.toMatch(/insert into private\.bot_production_marks|open_signup/);
  });

  it("suppresses every outbound delivery of the demo organization at creation", () => {
    const suppress = fnBody(boundary, "private.suppress_demo_outbound");
    expect(suppress).toContain("new.status := 'skipped'");
    expect(suppress).toContain("new.state := 'suppressed'");
    expect(suppress).toContain("new.status := 'blocked'");
    for (const table of ["member_notification_deliveries", "engagement_delivery_outbox", "integration_webhook_deliveries"]) {
      expect(boundary).toContain(`create trigger b01_suppress_demo_outbound before insert or update on public.${table}`);
    }
  });

  it("grants no API role anything on the new tables and only the service role the capability RPC", () => {
    for (const table of ["demo_organization", "demo_personas", "demo_mode_audit"]) {
      expect(boundary).toContain(`revoke all on table private.${table} from public, anon, authenticated, service_role;`);
      expect(boundary).toContain(`alter table private.${table} force row level security;`);
    }
    expect(actAs).toContain("revoke all on table private.demo_act_as_sessions from public, anon, authenticated, service_role;");
    expect(boundary.match(/^grant .*$/gm)).toEqual([
      "grant execute on function public.set_platform_operator_demo_mode(uuid, boolean, text, uuid) to service_role;",
    ]);
    expect(actAs.match(/^grant .*$/gm)).toEqual([
      "grant execute on function public.list_demo_personas() to authenticated;",
      "grant execute on function public.demo_act_as_authorize(text) to authenticated;",
      "grant execute on function public.demo_act_as_bind(uuid, uuid) to service_role;",
      "grant execute on function public.demo_act_as_end(uuid, text) to service_role;",
      "grant execute on function public.list_demo_audit(bigint, integer) to authenticated;",
      "grant execute on function public.demo_request_audit() to anon, authenticated, service_role;",
    ]);
  });
});

describe("demo act-as and audit migration", () => {
  it("lets only a demo_mode operator on this aal2 session act, and only as an actable demo person", () => {
    const operator = fnBody(actAs, "private.demo_mode_operator");
    for (const needle of ["private.mfa_satisfied()", "private.has_second_factor", "'demo_mode' = any (o.capabilities)",
      "s.id::text = (select auth.jwt() ->> 'session_id')", "s.aal = 'aal2'", "b.invalid_before", "private.member_mfa_recovery_locks",
      "not private.user_is_demo_persona((select auth.uid()))"]) {
      expect(operator).toContain(needle);
    }
    const actable = fnBody(actAs, "private.demo_persona_actable");
    for (const needle of ["p.pickable", "o.is_fictional", "ug_demo_persona", "m.organization_id <> d.organization_id",
      "private.platform_operators po"]) {
      expect(actable).toContain(needle);
    }
    const authorize = fnBody(actAs, "public.demo_act_as_authorize");
    expect(authorize.indexOf("private.demo_mode_operator()")).toBeLessThan(authorize.indexOf("from private.demo_personas"));
    expect(authorize).toContain("interval '60 seconds'");
    // Every refusal reads the same, so a caller cannot tell which people exist.
    expect(authorize.match(/raise exception '([^']+)'/g)).toEqual([
      "raise exception 'demo mode unavailable'", "raise exception 'demo mode unavailable'", "raise exception 'demo mode rate limited'",
    ]);
  });

  it("binds and ends only from the service role", () => {
    for (const name of ["public.demo_act_as_bind", "public.demo_act_as_end"]) {
      expect(fnBody(actAs, name), name).toContain("auth.jwt() ->> 'role'), '') <> 'service_role'");
    }
    expect(fnBody(actAs, "public.demo_act_as_bind")).toContain("a.user_id = v_row.persona_user_id");
    expect(fnBody(actAs, "public.demo_act_as_end")).toContain("delete from auth.sessions where id = v_row.persona_session_id and user_id = v_row.persona_user_id");
  });

  it("returns from the audit hook at its first statement unless the token names the demo marker", () => {
    const hook = fnBody(actAs, "public.demo_request_audit");
    const firstStatement = hook.slice(hook.indexOf("begin")).split("\n").find((line) => /^\s+if /.test(line));
    expect(firstStatement.trim()).toBe(
      "if pg_catalog.strpos(coalesce(pg_catalog.current_setting('request.jwt.claims', true), ''), 'ug_demo_persona') = 0 then");
    expect(hook).toContain("(v_claims -> 'app_metadata' ->> 'ug_demo_persona') is distinct from 'true'");
    expect(hook).toContain("raise exception 'demo mode session ended'");
    expect(hook).toContain("if v_method in ('GET', 'HEAD') or pg_catalog.current_setting('transaction_read_only') = 'on' then");
    expect(hook).toContain("o.revoked_at is null and 'demo_mode' = any (o.capabilities)");
    expect(actAs).toContain("alter role authenticator set pgrst.db_pre_request = 'public.demo_request_audit';");
    expect(actAs).toContain("alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';");
    const authenticator = contract.roleSettings.find((entry) => entry.role === "authenticator");
    expect(authenticator.settings).toContain("pgrst.db_pre_request=public.demo_request_audit");
    expect(contract.mfaCoverage.exempt.demo_request_audit).toMatch(/pre-request hook/);
  });

  it("keeps the same API and checks the saved admin session, never the caller's, after authorization", () => {
    expect(stripComments(lifetime)).not.toMatch(/^grant /im);
    expect(lifetime).toContain("revoke all on function private.demo_admin_session_deadline(uuid, uuid) from public, anon, authenticated, service_role;");
    const admin = fnBody(lifetime, "private.demo_admin_session_deadline");
    expect(admin).not.toMatch(/auth\.(?:uid|jwt)\(/);
    expect(admin).toContain("private.verified_key_session(u.id, s.id)");
    const bind = fnBody(lifetime, "public.demo_act_as_bind");
    expect(bind).toContain("private.demo_admin_session_deadline(v_row.admin_user_id, v_row.admin_session_id)");
    const hook = fnBody(lifetime, "public.demo_request_audit");
    expect(hook).toContain("private.demo_admin_session_deadline(s.admin_user_id, s.admin_session_id)");
    // Keep the ordinary-request fast path and the audit payload unchanged.
    const original = fnBody(actAs, "public.demo_request_audit");
    const fastPath = (sql) => declared(stripComments(sql)).split("select s.* into v_act")[0].trimEnd();
    expect(fastPath(hook)).toBe(fastPath(original));
    expect(hook.slice(hook.indexOf("  if v_act.id"))).toBe(original.slice(original.indexOf("  if v_act.id")));
  });

  it("pins every new function in the database contract", () => {
    const sigs = new Set(contract.functions.map((entry) => entry.sig.replace(/\(.*$/, "")));
    for (const sql of [boundary, actAs, lifetime]) {
      for (const [, name] of sql.matchAll(/^create function ([a-z_]+\.[a-z_]+)\(/gm)) expect(sigs.has(name), name).toBe(true);
    }
  });
});
