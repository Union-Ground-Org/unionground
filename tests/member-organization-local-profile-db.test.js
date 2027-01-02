// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

async function member(db, org, chapter = null) {
  const user = randomUUID();
  const session = randomUUID();
  await db.query("insert into auth.users(id,email) values($1,$2)", [user, `${user}@example.invalid`]);
  await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
  if (org) await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, user]);
  if (chapter) {
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user, chapter]);
  }
  await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
  return { sub: user, session_id: session, role: "authenticated", aal: "aal2" };
}

live("member organization local profile", () => {
  it("exposes only the active caller's office and term, including an organization admin without a chapter", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const query = async () => (await db.query("select public.get_member_organization_local_profile() as profile")).rows[0].profile;
    const scope = async claims => {
      await db.query("reset role");
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
      await db.query("set local role authenticated");
    };
    try {
      await db.query("begin");
      const org = randomUUID(), other = randomUUID(), empty = randomUUID();
      await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Office One'),($2::uuid,$2::text,'Office Two'),($3::uuid,$3::text,'Office Empty')", [org, other, empty]);
      const chapter = `office-${org}`;
      const otherChapter = `office-${other}`;
      await db.query("insert into public.chapters(id,slug,name,organization_id,order_index) values($1,$1,$1,$2,9900),($3,$3,$3,$4,9901)", [chapter, org, otherChapter, other]);
      await db.query("insert into private.organization_local_profiles(organization_id,office_address,phone,office_hours,contract_starts_on,contract_ends_on,employer,board_schedule) values($1,'12 Example Street','+1 617 555 0123','09:00–15:00','2026-07-01','2027-06-30','Admin employer','Admin board notes'),($2,'77 Other Street',null,null,null,null,null,null),($3,null,null,null,null,null,'Internal only','Internal only')", [org, other, empty]);
      const alice = await member(db, org, chapter);
      const bob = await member(db, other, otherChapter);
      const admin = await member(db, empty);
      const outsider = await member(db);
      await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [empty, admin.sub]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), admin.sub]);
      const acl = (await db.query("select has_function_privilege('anon','public.get_member_organization_local_profile()','execute') as anonymous, has_function_privilege('service_role','public.get_member_organization_local_profile()','execute') as service, has_table_privilege('authenticated','private.organization_local_profiles','select') as direct")).rows[0];
      expect(acl).toEqual({ anonymous: false, service: false, direct: false });

      await scope(alice);
      expect(await query()).toEqual({
        organizationId: org, officeAddress: "12 Example Street", officePhone: "+1 617 555 0123",
        officeHours: "09:00–15:00", contractStartsOn: "2026-07-01", contractEndsOn: "2027-06-30",
      });
      await scope(bob);
      expect(await query()).toMatchObject({ organizationId: other, officeAddress: "77 Other Street" });
      await scope(admin);
      expect(await query()).toBeNull();
      await db.query("reset role");
      await db.query("update private.organization_local_profiles set office_hours='11:00–13:00' where organization_id=$1", [empty]);
      await scope(admin);
      expect(await query()).toMatchObject({ organizationId: empty, officeHours: "11:00–13:00" });

      for (const claims of [outsider, { ...alice, session_id: randomUUID() }]) {
        await scope(claims);
        await db.query("savepoint denied");
        await expect(query()).rejects.toMatchObject({ code: "42501" });
        await db.query("rollback to savepoint denied");
      }
    } finally {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });
});
