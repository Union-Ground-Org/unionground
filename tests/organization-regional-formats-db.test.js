// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("organization regional formats on a disposable database", () => {
  it("preserves defaults, scopes admin writes, and counts the chosen workweek", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const one = async (sql, args) => (await db.query(sql, args)).rows[0].v;
    const org = randomUUID(), other = randomUUID(), admin = randomUUID(), session = randomUUID();
    try {
      await db.query("begin");
      await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Local'),($2::uuid,$2::text,'Fictional Other Local')", [org, other]);
      const chapter = `regional-${org}`;
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9750)", [chapter, org]);
      const deadline = () => one("select private.casework_add_business_days('2026-11-20T12:00:00Z',5,$1,'UTC')::text v", [org]);
      expect(await deadline()).toBe("2026-11-27 23:59:59+00");
      await db.query("insert into auth.users(id,email) values($1,$2)", [admin, `${admin}@example.invalid`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, admin]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), admin]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, admin]);
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: admin, session_id: session, role: "authenticated", aal: "aal2" })]);
      await db.query("set local role authenticated");
      expect(await one("select public.get_member_organization_configuration() v")).toMatchObject({ organizationId: null });
      await db.query("reset role");
      await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, admin]);
      await db.query("set local role authenticated");
      expect(await one("select public.get_member_organization_configuration() v")).toMatchObject({
        organizationId: org, regionalFormats: { country: "US", dateOrder: "MDY", clock: "h12" },
      });
      await db.query("reset role");
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [admin, chapter]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [admin, chapter]);
      await db.query("set local role authenticated");
      const read = (id) => one("select public.get_organization_regional_formats($1) v", [id]);
      const save = (id) => one("select public.set_organization_regional_formats($1,'GB','DMY','h23',7,array[5,6]) v", [id]);
      expect(await read(org)).toEqual({ country: "US", dateOrder: "MDY", clock: "h12", weekStart: 1, weekendDays: [6,7] });
      await db.query("savepoint foreign_org");
      await expect(save(other)).rejects.toMatchObject({ code: "42501" });
      await db.query("rollback to savepoint foreign_org");
      expect(await save(org)).toEqual({ country: "GB", dateOrder: "DMY", clock: "h23", weekStart: 7, weekendDays: [5, 6] });
      const stage = (date) => one("select public.stage_member_operations_import('member','roster.csv',$1,$2,$3) v", [
        { member_id: "member_id", hire_date: "hire_date" }, JSON.stringify([{ member_id: admin, hire_date: date }]), randomUUID(),
      ]);
      const validate = (id) => one("select public.validate_member_operations_import($1,$2) v", [id, randomUUID()]);
      const ambiguous = await stage("05.06.2026");
      expect(await validate(ambiguous.id)).toMatchObject({ errorCount: 1 });
      const accepted = await stage("13.05.2026");
      expect(await validate(accepted.id)).toMatchObject({ errorCount: 0 });
      expect(await one("select public.commit_member_operations_import($1,$2) v", [accepted.id, randomUUID()]))
        .toMatchObject({ state: "committed", importedCount: 1 });
      const whitespace = await stage("   ");
      expect(await validate(whitespace.id)).toMatchObject({ errorCount: 1 });
      expect(await one("select public.commit_member_operations_import($1,$2) v", [whitespace.id, randomUUID()]))
        .toMatchObject({ committed: false, reason: "revalidation_failed" });
      await db.query("reset role");
      expect(await deadline()).toBe("2026-11-26 23:59:59+00");
      expect(await one("select regional_date_order v from public.organization_import_batches where id=$1", [accepted.id])).toBe("DMY");
      expect(await one("select hire_date::text v from public.organization_member_operational_profiles where organization_id=$1 and member_user_id=$2", [org, admin]))
        .toBe("2026-05-13");
      expect(await one("select validation_errors v from public.organization_import_rows where batch_id=$1 and row_number=1", [ambiguous.id]))
        .toMatchObject([{ field: "hire_date", code: "ambiguous_or_invalid_date" }]);
      expect(await one("select count(*)::int v from public.organization_configuration_audit where organization_id=$1 and item_key='regional_formats'", [org])).toBe(1);
    } finally {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("refuses ambiguous and impossible input and parses ISO and an unambiguous day-first hire date", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    try {
      const parse = async (value) => (await db.query("select private.regional_import_date($1,'DMY')::text v", [value])).rows[0].v;
      expect(await parse("05/06/2026")).toBeNull();
      expect(await parse("05.06.2026")).toBeNull();
      expect(await parse("2026-02-30")).toBeNull();
      expect(await parse("13/05/2026")).toBe("2026-05-13");
      expect(await parse("2026-06-05")).toBe("2026-06-05");
    } finally {
      await db.end();
    }
  });
});
