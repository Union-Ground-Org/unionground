// @vitest-environment node
// UX-UG-MEMBER-IMPORT-FILE-COLUMNS-AND-WORDS-20261224 (#15815): the
// commit empties a saved field for a cell sent blank and keeps it for a cell
// not sent. The website sends a member file's rows through importRows, so a
// blank cell never empties what is saved.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { importRows, matchImportColumns, parseMemberOperationsCsv } from "../src/features/memberOperations/csv.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("blank cells of a member file on a disposable database", () => {
  it("keeps every saved field for a blank cell, updates a filled one, and lets the Directory empty one", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const q = (sql, params) => db.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0].value;
    const org = randomUUID(), admin = randomUUID(), session = randomUUID(), ana = randomUUID(), ben = randomUUID();
    const chapter = `blank-cells-${org}`;
    try {
      await q("begin");
      await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Blank Cells Local')", [org]);
      await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9753)", [chapter, org]);
      for (const id of [admin, ana, ben]) {
        await q("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
        await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
        await q("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
      }
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, admin]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), admin]);
      await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, admin]);
      await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: admin, session_id: session, role: "authenticated", aal: "aal2" })]);
      const as = async (action) => { await q("set local role authenticated"); try { return await action(); } finally { await q("reset role").catch(() => {}); } };
      const commitRows = (mapping, rows) => as(async () => {
        const { id } = await one("select public.stage_member_operations_import('member','people.csv',$1,$2,$3) value", [mapping, JSON.stringify(rows), randomUUID()]);
        expect(await one("select public.validate_member_operations_import($1,$2) value", [id, randomUUID()])).toMatchObject({ validCount: rows.length, errorCount: 0 });
        expect(await one("select public.commit_member_operations_import($1,$2) value", [id, randomUUID()])).toMatchObject({ state: "committed", importedCount: rows.length });
      });
      const commitFile = (source) => {
        const { headers, rows } = parseMemberOperationsCsv(source);
        const mapping = matchImportColumns("member", headers, rows);
        expect(Object.values(mapping)).not.toContain("");
        return commitRows(mapping, importRows("member", rows, mapping));
      };
      const saved = (id) => one(`select to_jsonb(p) value from (select member_number, job_title, department, work_location, hire_date::text, membership_class, preferred_language, administrative_notes, version
        from public.organization_member_operational_profiles where organization_id=$1 and member_user_id=$2) p`, [org, id]);

      const heading = "Email,Cell phone,Member number,Job title,Department,Work location,Hire date,Membership class,Preferred language,Admin notes";
      await commitFile([heading,
        `${ana}@example.invalid,,1042,Case manager,Residential,Main office,2020-02-01,Full,Spanish,Prefers email`,
        `${ben}@example.invalid,,1043,Counselor,Outreach,North office,2021-03-01,Full,English,Works nights`].join("\n"));
      const before = { member_number: "1042", job_title: "Case manager", department: "Residential", work_location: "Main office", hire_date: "2020-02-01", membership_class: "Full", preferred_language: "es", administrative_notes: "Prefers email" };
      expect(await saved(ana)).toMatchObject(before);

      // The contact file of the finding: a phone for Ana, everything else blank; one new job title for Ben.
      await commitFile([heading, `${ana}@example.invalid,503-555-0100,,,, ,,,,`, `${ben}@example.invalid,,,Lead counselor,,,,,,`].join("\n"));
      expect(await saved(ana)).toMatchObject(before);
      expect(await one("select phone value from public.member_profile_details where user_id=$1", [ana])).toBe("503-555-0100");
      expect(await saved(ben)).toMatchObject({ job_title: "Lead counselor", department: "Outreach", work_location: "North office", preferred_language: "en", administrative_notes: "Works nights" });

      // Why the rows matter: the same blank cell, sent, empties the field.
      await commitRows({ email: "email", job_title: "job_title" }, [{ email: `${ben}@example.invalid`, job_title: "" }]);
      expect(await saved(ben)).toMatchObject({ job_title: null, department: "Outreach" });

      // The way the page names to empty a field on purpose: the Directory form.
      const { version } = await saved(ana);
      await as(() => q("select public.save_member_operational_profile($1,$2,$3,$4)", [ana, version, { memberNumber: "1042", jobTitle: "", department: "Residential", workLocation: "Main office", hireDate: "2020-02-01", membershipClass: "Full", preferredLanguage: "es", administrativeNotes: "Prefers email" }, randomUUID()]));
      expect(await saved(ana)).toMatchObject({ ...before, job_title: null });
    } finally {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });
});
