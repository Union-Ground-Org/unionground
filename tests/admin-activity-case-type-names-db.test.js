// @vitest-environment node
// UX-UNIONGROUND-CASE-TYPES-EDITOR-HISTORY-AND-HELD-KEY-WORDING-20261219 (#14800):
// Recent admin activity (public.get_admin_audit) names each case type change:
// the case type rows carry the type's key and English and Spanish names (the
// old names too for a rename), and a rename is listed. Two fictional
// organizations; every row is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, stripComments } from "./helpers/migration.js";

const MIGRATION = "20261218235000_admin_activity_names_case_type_changes.sql";
const sql = readFileSync(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), "utf8");
const previous = readFileSync(new URL("../supabase/migrations/20261113131000_admin_activity_lists_organization_role_grants.sql", import.meta.url), "utf8");

describe("Recent admin activity names case type changes (static)", () => {
  const body = stripComments(fnBody(sql, "public.get_admin_audit(p_limit integer default 50)"));
  const before = stripComments(fnBody(previous, "public.get_admin_audit(p_limit integer default 50)"));

  it("is one guarded transaction that redefines only the reader, from the reviewed predecessor", () => {
    expect(sql.trimStart().startsWith("-- UX-UNIONGROUND-CASE-TYPES-EDITOR-HISTORY-AND-HELD-KEY-WORDING-20261219")).toBe(true);
    expect(sql).toContain("'public.get_admin_audit(integer)'::regprocedure) is distinct from 'eedd230a27a8859a26a74867bdb94017'");
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    const code = stripComments(sql);
    expect(code.match(/create or replace function/gi)).toHaveLength(1);
    expect(code).not.toMatch(/create (table|policy)|alter table|drop |grant |revoke |insert |update |delete /i);
  });

  it("changes only the configuration arm: names for case type rows, and renames listed", () => {
    expect(body).toContain("'caseType', pg_catalog.jsonb_build_object(");
    expect(body).toContain("c.item_key in ('case_types.add', 'case_types.relabel', 'case_types.retire', 'case_types.restore')");
    expect(body).toContain("or (c.action = 'label_updated' and c.item_key = 'case_types.relabel')");
    // Everything outside the configuration arm is byte-for-byte the predecessor.
    const arm = (text) => text.replace(/select c\.id,[\s\S]*?c\.item_key = 'case_types\.relabel'\)\)|select c\.id,[\s\S]*?c\.action in \('setting_updated', 'setting_reset'\)/u, "ARM")
      .replace(/\n\s*(?=\n)/gu, "");
    expect(arm(body)).toBe(arm(before));
    for (const guard of ["private.member_has_chapter_role(private.current_member_chapter(), array['admin'])", "c.organization_id = audit_org", "m.organization_id = audit_org", "limit cap"]) {
      expect(body).toContain(guard);
    }
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("Recent admin activity names case type changes on a disposable database (#14800)", () => {
  let client;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "admin-activity-case-type-names-proof" });
    await client.connect();
    await client.query("set statement_timeout = '30s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function as(userId, session, statement, args = []) {
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session })]);
    await client.query("set local role authenticated");
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, code: error.code, message: error.message };
    } finally {
      await client.query("reset role");
      await client.query("select set_config('request.jwt.claims','',true)");
    }
  }

  it("names added, renamed, retired and restored case types for the caller's organization only, and keeps setting rows value-free", async () => {
    await client.query("begin");
    try {
      const orgs = { a: randomUUID(), b: randomUUID() };
      const chapters = { a: `r14800-${orgs.a}`, b: `r14800-${orgs.b}` };
      await client.query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,'Fictional Larkspur Workers'), ($2::uuid,$2::text,'Fictional Copperline Transit')", [orgs.a, orgs.b]);
      await client.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values ($1,'Main',$1,'proof',$2,9983), ($3,'Depot',$3,'proof',$4,9984)", [chapters.a, orgs.a, chapters.b, orgs.b]);
      async function admin(name, side) {
        const id = randomUUID();
        const session = randomUUID();
        await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
        await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapters[side], name]);
        await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
        await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
        await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [orgs[side], id]);
        await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapters[side]]);
        await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'admin')", [orgs[side], id]);
        await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'admin',$2)", [id, chapters[side]]);
        await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'admin',$2)", [id, chapters[side]]);
        return { id, session };
      }
      const a = await admin("Callum Proof", "a");
      const b = await admin("Foreign Proof", "b");
      const save = (who, action, key, en = null, es = null) => as(who.id, who.session, "select public.save_organization_case_type($1,$2,$3,$4) as v", [action, key, en, es]);
      for (const [action, key, en, es] of [["add", "Workload", "Workload", "Carga de trabajo"], ["relabel", "Workload", "Workload and hours", "Carga y horas"],
        ["retire", "Workload"], ["restore", "Workload"]]) {
        const saved = await save(a, action, key, en, es);
        expect(saved.ok, saved.message).toBe(true);
      }
      expect((await save(b, "add", "Foreign type", "Foreign type", "Tipo ajeno")).ok).toBe(true);
      await client.query(
        "insert into public.organization_configuration_audit(organization_id,actor_user_id,action,item_key,previous_value,new_value) values ($1,$2,'setting_updated','limits.casework.deadline_red_days','5'::jsonb,'3'::jsonb)",
        [orgs.a, a.id],
      );

      const feed = await as(a.id, a.session, "select public.get_admin_audit(50) as v");
      expect(feed.ok, feed.message).toBe(true);
      const typeRows = feed.value.filter((row) => String(row.detail?.item ?? "").startsWith("case_types."))
        .map((row) => ({ action: row.action, item: row.detail.item, caseType: row.detail.caseType, actor: row.actorName }));
      expect(typeRows).toEqual(expect.arrayContaining([
        { action: "organization_setting_updated", item: "case_types.add", actor: "Callum Proof",
          caseType: { key: "Workload", labelEn: "Workload", labelEs: "Carga de trabajo", fromLabelEn: null, fromLabelEs: null } },
        { action: "organization_setting_updated", item: "case_types.relabel", actor: "Callum Proof",
          caseType: { key: "Workload", labelEn: "Workload and hours", labelEs: "Carga y horas", fromLabelEn: "Workload", fromLabelEs: "Carga de trabajo" } },
        { action: "organization_setting_updated", item: "case_types.retire", actor: "Callum Proof",
          caseType: { key: "Workload", labelEn: "Workload and hours", labelEs: "Carga y horas", fromLabelEn: null, fromLabelEs: null } },
        { action: "organization_setting_updated", item: "case_types.restore", actor: "Callum Proof",
          caseType: { key: "Workload", labelEn: "Workload and hours", labelEs: "Carga y horas", fromLabelEn: null, fromLabelEs: null } },
      ]));
      expect(typeRows).toHaveLength(4);
      expect(JSON.stringify(feed.value)).not.toContain("Foreign type");
      const setting = feed.value.find((row) => row.detail?.item === "limits.casework.deadline_red_days");
      expect(Object.keys(setting.detail).sort()).toEqual(["item", "label"]);
    } finally {
      await client.query("rollback");
    }
  });
});
