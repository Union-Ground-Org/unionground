// @vitest-environment node
// REQ-UG-CASE-TYPES-ADMIN-EDITOR-20261218 (#14667): an organization
// administrator adds, renames, retires and restores the organization's own
// case types through one audited, MFA-gated server function scoped to their
// organization. Keys never change; a retired type stays on its cases.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const MIGRATION = "20261218194000_organization_case_types_admin_editor.sql";
const migration = readFileSync(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), "utf8");
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

describe("organization case types admin editor migration (offline)", () => {
  const code = migration.replace(/--[^\n]*/g, "");

  it("writes only the case type catalog and the configuration audit, and never a key", () => {
    const written = [...code.matchAll(/\b(?:insert\s+into|update|delete\s+from)\s+([a-z_]+\.[a-z_]+)/gi)].map(([, table]) => table.toLowerCase());
    expect([...new Set(written)].sort()).toEqual(["public.organization_case_types", "public.organization_configuration_audit"]);
    expect(code).not.toMatch(/delete\s+from/i);
    for (const set of code.matchAll(/update\s+public\.organization_case_types\s+t\s+set\s+([^\n]*?)\n/gi)) {
      expect(set[1]).not.toMatch(/type_key|organization_id/);
    }
  });

  it("takes the case graph lock first, then the session, MFA and administrator checks", () => {
    const body = code.match(/function public\.save_organization_case_type[\s\S]*?\$function\$;/)[0];
    const order = ["private.lock_case_graph(", "private.member_pin_require_full_session()", "private.mfa_satisfied()", "private.has_organization_role(org, array['admin'])"]
      .map((needle) => body.indexOf(needle));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(code).toMatch(/grant execute on function public\.save_organization_case_type\(text, text, text, text\) to authenticated;/);
    expect(code).not.toMatch(/grant [^;]*organization_case_types[^;]* to authenticated/i);
  });
});

live("organization case types admin editor on an owned disposable database (#14667)", () => {
  let db;
  const f = { org: randomUUID(), other: randomUUID(), people: {} };
  f.chapter = `casetypes-${f.org}`;
  f.otherChapter = `casetypes-${f.other}`;

  async function as(name, aal = "aal2") {
    const person = f.people[name];
    await db.query("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: person.id, session_id: person.session, role: "authenticated", aal })]);
    await db.query("set local role authenticated");
  }
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  async function attempt(name, sql, args = [], aal = "aal2") {
    await db.query("savepoint attempt");
    try {
      await as(name, aal);
      const value = (await db.query(sql, args)).rows[0]?.v;
      await owner();
      await db.query("release savepoint attempt");
      return { code: "", value };
    } catch (error) {
      await db.query("rollback to savepoint attempt");
      await owner();
      return { code: error.code, message: error.message };
    }
  }
  const save = (name, action, key, en = null, es = null, aal = "aal2") =>
    attempt(name, "select public.save_organization_case_type($1,$2,$3,$4) v", [action, key, en, es], aal);
  const row = async (org, key) => (await db.query(
    "select type_key, label_en, label_es, active from public.organization_case_types where organization_id=$1 and type_key=$2", [org, key])).rows[0] ?? null;
  const audit = async (org) => (await db.query(
    "select action, item_key, previous_value, new_value, actor_user_id from public.organization_configuration_audit where organization_id=$1 and item_key like 'case_types.%' order by created_at", [org])).rows;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "organization-case-types-admin-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    for (const [org, chapter, label] of [[f.org, f.chapter, "Case Types Local"], [f.other, f.otherChapter, "Case Types Neighbour"]]) {
      await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,$2)", [org, `Fictional ${label}`]);
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Case Types Main',$1,$2,9993)", [chapter, org]);
    }
    for (const [name, org, chapter] of [["member", f.org, f.chapter], ["admin", f.org, f.chapter], ["neighbourAdmin", f.other, f.otherChapter]]) {
      const id = randomUUID(), session = randomUUID();
      f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, `Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
    }
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [f.org, f.people.admin.id]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [f.other, f.people.neighbourAdmin.id]);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await owner(); await db.query("rollback to savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("adds a type with its stable key and both labels, audited, and lists it back", async () => {
    const added = await save("admin", "add", "  Workload  ", " Workload ", " Carga de trabajo ");
    expect(added.code).toBe("");
    expect(added.value.caseType).toEqual({ type_key: "Workload", label_en: "Workload", label_es: "Carga de trabajo", active: true });
    expect(added.value.changed).toBe(true);
    expect(added.value.caseTypes).toContainEqual({ type_key: "Workload", label_en: "Workload", label_es: "Carga de trabajo", active: true });
    expect(await row(f.org, "Workload")).toEqual({ type_key: "Workload", label_en: "Workload", label_es: "Carga de trabajo", active: true });
    expect(await row(f.other, "Workload")).toBeNull();
    expect(await audit(f.org)).toEqual([{ action: "setting_updated", item_key: "case_types.add", previous_value: null,
      new_value: { key: "Workload", labelEn: "Workload", labelEs: "Carga de trabajo", active: true }, actor_user_id: f.people.admin.id }]);
  });

  it("renames both labels and keeps the key; an exact retry changes nothing and adds no audit row", async () => {
    const renamed = await save("admin", "relabel", "Pay", "Pay and wages", "Salario y pagos");
    expect(renamed.code).toBe("");
    expect(await row(f.org, "Pay")).toEqual({ type_key: "Pay", label_en: "Pay and wages", label_es: "Salario y pagos", active: true });
    const retry = await save("admin", "relabel", "Pay", "Pay and wages", "Salario y pagos");
    expect(retry.value.changed).toBe(false);
    const rows = await audit(f.org);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "label_updated", item_key: "case_types.relabel",
      previous_value: { key: "Pay", labelEn: "Pay", labelEs: "Salario", active: true },
      new_value: { key: "Pay", labelEn: "Pay and wages", labelEs: "Salario y pagos", active: true } });
  });

  it("retires a type without touching its labels, keeps it listed, refuses it at intake, and restores it", async () => {
    expect((await save("admin", "retire", "Telework")).code).toBe("");
    expect(await row(f.org, "Telework")).toEqual({ type_key: "Telework", label_en: "Telework", label_es: "Teletrabajo", active: false });
    const intake = await attempt("member", "select public.create_member_case('Retired type',null,'Telework','') v");
    expect(intake).toMatchObject({ code: "22023", message: "invalid case type" });
    const listed = await attempt("member", "select pg_catalog.jsonb_agg(type_key order by type_key) v from public.organization_case_types where type_key='Telework'");
    expect(listed.value).toEqual(["Telework"]);
    expect((await save("admin", "restore", "Telework")).code).toBe("");
    expect((await row(f.org, "Telework")).active).toBe(true);
    expect((await audit(f.org)).map((entry) => entry.item_key)).toEqual(["case_types.retire", "case_types.restore"]);
  });

  it("refuses a duplicate key, retired and letter case included, and keeps the existing type as it was", async () => {
    expect(await save("admin", "add", "Pay", "Wages", "Salarios")).toMatchObject({ code: "23505", message: "a case type with this key already exists" });
    expect(await save("admin", "add", "pay", "Wages", "Salarios")).toMatchObject({ code: "23505" });
    expect((await save("admin", "retire", "Safety")).code).toBe("");
    expect(await save("admin", "add", "Safety", "Health and safety", "Salud y seguridad")).toMatchObject({ code: "23505" });
    expect(await row(f.org, "Pay")).toEqual({ type_key: "Pay", label_en: "Pay", label_es: "Salario", active: true });
  });

  it("refuses a caller from another organization, who cannot reach this organization's types", async () => {
    expect((await save("neighbourAdmin", "add", "Neighbour only", "Neighbour only", "Solo vecinos")).code).toBe("");
    expect(await row(f.org, "Neighbour only")).toBeNull();
    expect((await save("neighbourAdmin", "relabel", "Pay", "Changed", "Cambiado")).code).toBe("");
    expect(await row(f.org, "Pay")).toEqual({ type_key: "Pay", label_en: "Pay", label_es: "Salario", active: true });
    expect(await row(f.other, "Pay")).toMatchObject({ label_en: "Changed" });
    expect(await audit(f.org)).toEqual([]);
  });

  it("refuses a member who is not an administrator and an administrator without MFA, and writes nothing", async () => {
    expect(await save("member", "add", "Workload", "Workload", "Carga de trabajo")).toMatchObject({ code: "42501", message: "organization administrator required" });
    expect(await save("admin", "add", "Workload", "Workload", "Carga de trabajo", "aal1")).toMatchObject({ code: "42501" });
    expect(await row(f.org, "Workload")).toBeNull();
    expect(await audit(f.org)).toEqual([]);
  });

  it("names the cause of a refused save: missing labels, an unknown type or action, and the last active type", async () => {
    expect(await save("admin", "add", "Workload", "Workload", "  ")).toMatchObject({ code: "22023", message: "English and Spanish labels are required (100 characters max)" });
    expect(await save("admin", "add", "", "Workload", "Carga")).toMatchObject({ code: "22023", message: "case type key is required (100 characters max)" });
    expect(await save("admin", "relabel", "Missing", "Missing", "Falta")).toMatchObject({ code: "P0002", message: "case type not found" });
    expect(await save("admin", "delete", "Pay")).toMatchObject({ code: "22023", message: "unknown case type action" });
    await db.query("update public.organization_case_types set active = false where organization_id=$1 and type_key <> 'Other'", [f.org]);
    expect(await save("admin", "retire", "Other")).toMatchObject({ code: "23514", message: "at least one case type must stay active" });
    expect((await row(f.org, "Other")).active).toBe(true);
  });

  it("gives no client a direct write, so a key can never be changed from outside the function", async () => {
    const changed = await attempt("admin", "update public.organization_case_types set type_key='Renamed' where type_key='Pay' returning type_key v");
    expect(changed.code).toBe("42501");
    expect(await row(f.org, "Pay")).not.toBeNull();
  });
});
