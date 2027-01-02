// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("roster hire dates on a disposable database", () => {
  it("keeps recorded dates on blank and unmapped cells and rejects invalid batches without partial writes", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const q = (sql, params) => db.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0].value;
    const org = randomUUID(), admin = randomUUID(), newMember = randomUUID(), session = randomUUID();
    const chapter = `roster-${org}`;
    try {
      await q("begin");
      await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Roster Local')", [org]);
      await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9751)", [chapter, org]);
      for (const id of [admin, newMember]) {
        await q("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
        await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
        await q("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
      }
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, admin]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), admin]);
      await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, admin]);
      await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: admin, session_id: session, role: "authenticated", aal: "aal2" })]);
      const asAdmin = async (action) => {
        await q("set local role authenticated");
        const result = await action();
        await q("reset role");
        return result;
      };
      const stage = (rows, mappedDate) => one("select public.stage_member_operations_import('member','roster.csv',$1,$2,$3) value", [
        { member_id: "member_id", job_title: "job_title", ...(mappedDate ? { hire_date: "hire_date" } : {}) },
        JSON.stringify(rows), randomUUID(),
      ]);
      const validate = (id) => one("select public.validate_member_operations_import($1,$2) value", [id, randomUUID()]);
      const commit = (id) => one("select public.commit_member_operations_import($1,$2) value", [id, randomUUID()]);
      const profile = (id) => one("select jsonb_build_object('date',hire_date::text,'jobTitle',job_title) value from public.organization_member_operational_profiles where organization_id=$1 and member_user_id=$2", [org, id]);
      async function importRows(rows, mappedDate = true) {
        await asAdmin(async () => {
          const { id } = await stage(rows, mappedDate);
          expect(await validate(id)).toMatchObject({ validCount: rows.length, errorCount: 0 });
          expect(await commit(id)).toMatchObject({ state: "committed", importedCount: rows.length });
        });
      }

      const recorded = "2020-02-29";
      await importRows([{ member_id: admin, hire_date: recorded, job_title: "Inspector" }]);
      expect(await profile(admin)).toEqual({ date: recorded, jobTitle: "Inspector" });

      await importRows([
        { member_id: admin, hire_date: "", job_title: "Senior inspector" },
        { member_id: newMember, hire_date: "", job_title: "Trainee" },
      ]);
      expect(await profile(admin)).toEqual({ date: recorded, jobTitle: "Senior inspector" });
      expect(await profile(newMember)).toEqual({ date: null, jobTitle: "Trainee" });

      // The form strips unmapped columns before sending normalized rows.
      await importRows([{ member_id: admin, job_title: "Lead inspector" }], false);
      expect(await profile(admin)).toEqual({ date: recorded, jobTitle: "Lead inspector" });

      const invalidBatch = await asAdmin(async () => {
        const { id } = await stage([
          { member_id: admin, hire_date: "2021-01-01", job_title: "Do not update" },
          { member_id: newMember, hire_date: "2026-02-30", job_title: "Do not update" },
        ], true);
        expect(await validate(id)).toMatchObject({ validCount: 1, errorCount: 1 });
        expect(await commit(id)).toMatchObject({ committed: false, reason: "revalidation_failed" });
        return id;
      });
      expect(await one("select validation_errors value from public.organization_import_rows where batch_id=$1 and row_number=2", [invalidBatch]))
        .toMatchObject([{ field: "hire_date", code: "ambiguous_or_invalid_date" }]);
      expect(await profile(admin)).toEqual({ date: recorded, jobTitle: "Lead inspector" });
      expect(await profile(newMember)).toEqual({ date: null, jobTitle: "Trainee" });

      await importRows([{ member_id: admin, hire_date: "2021-01-01", job_title: "Lead inspector" }]);
      expect(await profile(admin)).toEqual({ date: "2021-01-01", jobTitle: "Lead inspector" });
    } finally {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });
});
