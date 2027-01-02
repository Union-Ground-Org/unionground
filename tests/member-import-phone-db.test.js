// @vitest-environment node
// REQ-UG-MEMBER-IMPORT-CARRIES-PHONE-20261218 (#14662):
// the member import carries a phone with the member's sharing choice,
// under the rule a member's own phone follows; grievance import takes no phone
// and stays Admin-only.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("member import phones on a disposable database", () => {
  it("imports valid phones private by default, refuses invalid or conflicting rows with a reason, never replaces or reveals a member's phone, and shares only inside a member's one organization", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const q = (sql, params) => db.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0].value;
    const org = randomUUID(), admin = randomUUID(), session = randomUUID();
    const members = Array.from({ length: 7 }, () => randomUUID());
    const [privateMember, sharedMember, blankMember, savedMember, sameMember, steward, twoLocals] = members;
    const otherOrg = randomUUID();
    const chapter = `phone-import-${org}`;
    try {
      await q("begin");
      await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Phone Import Local')", [org]);
      await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9752)", [chapter, org]);
      for (const id of [admin, ...members]) {
        await q("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
        await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
        await q("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
      }
      // One member also belongs to a second local, whose admins were never given an imported phone.
      await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Second Local')", [otherOrg]);
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [otherOrg, twoLocals]);
      // Two members already saved their own phone, as they would on their profile.
      await q("insert into public.member_profile_details(user_id,phone,phone_visibility) values($1,'503-555-0199','admins'),($2,'503-555-0188','only_me')", [savedMember, sameMember]);
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, admin]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), admin]);
      await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, admin]);
      const claims = (sub) => q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub, session_id: session, role: "authenticated", aal: "aal2" })]);
      await claims(admin);
      const as = async (action) => {
        await q("savepoint caller");
        await q("set local role authenticated");
        try {
          const result = await action();
          await q("reset role");
          await q("release savepoint caller");
          return result;
        } catch (error) {
          await q("rollback to savepoint caller");
          await q("reset role");
          throw error;
        }
      };
      const mapping = { member_id: "member_id", phone: "phone", phone_sharing: "phone_sharing" };
      const stage = (rows, kind = "member", map = mapping) => one(
        "select public.stage_member_operations_import($1,'roster.csv',$2,$3,$4) value",
        [kind, map, JSON.stringify(rows), randomUUID()],
      );
      const validate = (id) => one("select public.validate_member_operations_import($1,$2) value", [id, randomUUID()]);
      const commit = (id) => one("select public.commit_member_operations_import($1,$2) value", [id, randomUUID()]);
      const details = (id) => one("select jsonb_build_object('phone',phone,'sharing',phone_visibility) value from public.member_profile_details where user_id=$1", [id]).catch(() => null);
      const rowErrors = (batch) => q("select row_number, validation_errors from public.organization_import_rows where batch_id=$1 order by row_number", [batch])
        .then(({ rows }) => Object.fromEntries(rows.map((row) => [row.row_number, row.validation_errors.map(({ field, code }) => `${field}:${code}`)])));

      // A batch with any refused phone or sharing choice imports nothing, and each refused row names its field and reason.
      // Nothing depends on a phone the member saved: a different or matching phone is not refused.
      const refused = await as(async () => {
        const { id } = await stage([
          { member_id: privateMember, phone: "(503) 555-0100", phone_sharing: "" },
          { member_id: sharedMember, phone: "call me", phone_sharing: "" },
          { member_id: blankMember, phone: "12345", phone_sharing: "" },
          { member_id: steward, phone: "1".repeat(41), phone_sharing: "" },
          { member_id: twoLocals, phone: "503 555 0101", phone_sharing: "everyone" },
          { member_id: savedMember, phone: "503-555-0100", phone_sharing: "shared" },
          { member_id: sameMember, phone: " 503-555-0188 ", phone_sharing: "shared" },
          // Two rows giving one member different phones, and two giving one member different sharing.
          { member_id: sharedMember, phone: "503-555-0110", phone_sharing: "" },
          { member_id: sharedMember, phone: "503-555-0111", phone_sharing: "" },
          { member_id: blankMember, phone: "503-555-0112", phone_sharing: "" },
          { member_id: blankMember, phone: "503-555-0112", phone_sharing: "shared" },
          // An exact repeat is not a conflict.
          { member_id: privateMember, phone: "(503) 555-0100", phone_sharing: "private" },
        ]);
        expect(await validate(id)).toMatchObject({ validCount: 4, errorCount: 8 });
        expect(await commit(id)).toMatchObject({ committed: false, reason: "revalidation_failed" });
        return id;
      });
      expect(await rowErrors(refused)).toEqual({
        1: [],
        2: ["phone:invalid_phone", "phone:duplicate_member_phone"],
        3: ["phone:invalid_phone", "phone:duplicate_member_phone"],
        4: ["phone:invalid_phone"],
        5: ["phone_sharing:invalid_phone_sharing"],
        6: [],
        7: [],
        8: ["phone:duplicate_member_phone"],
        9: ["phone:duplicate_member_phone"],
        10: ["phone:duplicate_member_phone"],
        11: ["phone:duplicate_member_phone"],
        12: [],
      });
      expect(await details(privateMember)).toBeNull();
      expect(await details(savedMember)).toEqual({ phone: "503-555-0199", sharing: "admins" });

      // The fixed file: valid phones import, private unless the row says shared; a blank phone imports nothing.
      const committed = await as(async () => {
        const { id } = await stage([
          { member_id: privateMember, phone: " (503) 555-0100 ", phone_sharing: "" },
          { member_id: sharedMember, phone: "+1 503.555.0101", phone_sharing: "Shared" },
          { member_id: blankMember, phone: "", phone_sharing: "shared" },
          { member_id: savedMember, phone: "503-555-0100", phone_sharing: "private" },
          { member_id: sameMember, phone: "503-555-0188", phone_sharing: "shared" },
          { member_id: steward, phone: "503-555-0102", phone_sharing: "private" },
          { member_id: twoLocals, phone: "503-555-0105", phone_sharing: "shared" },
        ]);
        expect(await validate(id)).toMatchObject({ validCount: 7, errorCount: 0 });
        return commit(id);
      });
      // The reply carries no count that would tell which members already had a phone.
      expect(committed).toEqual({ id: expect.any(String), state: "committed", importedCount: 7 });
      expect(await details(privateMember)).toEqual({ phone: "(503) 555-0100", sharing: "only_me" });
      expect(await details(sharedMember)).toEqual({ phone: "+1 503.555.0101", sharing: "admins" });
      expect(await details(steward)).toEqual({ phone: "503-555-0102", sharing: "only_me" });
      expect(await details(blankMember)).toBeNull();
      // A member's own saved phones and their choices stay, whatever the file said.
      expect(await details(savedMember)).toEqual({ phone: "503-555-0199", sharing: "admins" });
      expect(await details(sameMember)).toEqual({ phone: "503-555-0188", sharing: "only_me" });
      // A member of two locals keeps the imported phone private, so the other local's admins never see it.
      expect(await details(twoLocals)).toEqual({ phone: "503-555-0105", sharing: "only_me" });
      // The audit row keeps its allowlisted keys and never carries a phone.
      const audits = (await q("select metadata from public.organization_audit_events where organization_id=$1 and event_type='member_operations_import_committed'", [org])).rows.map((row) => row.metadata);
      expect(audits).toEqual([{ organizationId: org, batchId: committed.id, kind: "member", count: 7 }]);
      // #14875 line 4: check the values without the random ids, which may contain "555" by chance.
      expect(JSON.stringify(audits.map(({ organizationId, batchId, ...rest }) => rest))).not.toContain("555");

      // A member whose phone the import set can still change it and its sharing themselves.
      await claims(privateMember);
      await q("update auth.sessions set user_id=$1 where id=$2", [privateMember, session]);
      await as(() => q("select public.set_my_profile_details_v2($1)", [{ phone: "503-555-0177", phoneVisibility: "admins" }]));
      expect(await details(privateMember)).toEqual({ phone: "503-555-0177", sharing: "admins" });
      await q("update auth.sessions set user_id=$1 where id=$2", [admin, session]);
      await claims(admin);

      // Grievance import takes no phone column, and stays Admin-only.
      await expect(as(() => stage([{ member_email: "x@example.invalid", chapter_id: chapter, reference: "G-1", title: "T", phone: "503-555-0103" }], "grievance", {
        member_email: "member_email", chapter_id: "chapter_id", reference: "reference", title: "title", phone: "phone",
      }))).rejects.toMatchObject({ code: "22023" });
      await claims(steward);
      await q("update auth.sessions set user_id=$1 where id=$2", [steward, session]);
      await expect(as(() => stage([{ member_email: "x@example.invalid", chapter_id: chapter, reference: "G-2", title: "T" }], "grievance", {
        member_email: "member_email", chapter_id: "chapter_id", reference: "reference", title: "title",
      }))).rejects.toMatchObject({ code: "42501" });
      await expect(as(() => stage([{ member_id: steward, phone: "503-555-0104" }], "member", { member_id: "member_id", phone: "phone" })))
        .rejects.toMatchObject({ code: "42501" });
    } finally {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });
  // BUG-UG-MEMBER-IMPORT-PHONE-FOLLOWUPS-20261219 (#14868): a shared
  // SAMPLE demo member's phone row is refused when the file is checked, with
  // its own reason, instead of aborting the whole commit.
  it("refuses a shared demo member's phone row at validation and imports the rest", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const q = (sql, params) => db.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0].value;
    const org = randomUUID(), admin = randomUUID(), session = randomUUID(), demo = randomUUID(), member = randomUUID();
    const chapter = `phone-demo-${org}`;
    try {
      await q("begin");
      await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Demo Phone Local')", [org]);
      await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9753)", [chapter, org]);
      for (const [id, email] of [[admin, `${admin}@example.invalid`], [member, `${member}@example.invalid`], [demo, "darnell.foster@example.invalid"]]) {
        await q("insert into auth.users(id,email) values($1,$2)", [id, email]);
        await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
        await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
        await q("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
      }
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, admin]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), admin]);
      await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, admin]);
      await q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: admin, session_id: session, role: "authenticated", aal: "aal2" })]);
      expect(await one("select private.is_shared_demo_persona_user($1) value", [demo])).toBe(true);
      const mapping = { member_id: "member_id", phone: "phone", job_title: "job_title" };
      const stage = (rows) => one("select public.stage_member_operations_import('member','roster.csv',$1,$2,$3) value", [mapping, JSON.stringify(rows), randomUUID()]);
      const validate = (id) => one("select public.validate_member_operations_import($1,$2) value", [id, randomUUID()]);
      const commit = (id) => one("select public.commit_member_operations_import($1,$2) value", [id, randomUUID()]);
      await q("set local role authenticated");
      const refused = await stage([
        { member_id: member, phone: "503-555-0120", job_title: "Clerk" },
        { member_id: demo, phone: "503-555-0121", job_title: "Clerk" },
      ]);
      expect(await validate(refused.id)).toMatchObject({ validCount: 1, errorCount: 1 });
      expect(await commit(refused.id)).toMatchObject({ committed: false, reason: "revalidation_failed" });
      await q("reset role");
      expect((await q("select row_number, validation_errors from public.organization_import_rows where batch_id=$1 order by row_number", [refused.id])).rows
        .map((row) => [row.row_number, row.validation_errors.map(({ field, code }) => `${field}:${code}`)]))
        .toEqual([[1, []], [2, ["phone:shared_demo_member_phone"]]]);
      // The same demo member's other columns still import when the phone cell is cleared.
      await q("set local role authenticated");
      const fixed = await stage([
        { member_id: member, phone: "503-555-0120", job_title: "Clerk" },
        { member_id: demo, phone: "", job_title: "Clerk" },
      ]);
      expect(await validate(fixed.id)).toMatchObject({ validCount: 2, errorCount: 0 });
      expect(await commit(fixed.id)).toMatchObject({ state: "committed", importedCount: 2 });
      await q("reset role");
      expect(await one("select jsonb_build_object('phone',phone,'sharing',phone_visibility) value from public.member_profile_details where user_id=$1", [member]))
        .toEqual({ phone: "503-555-0120", sharing: "only_me" });
      expect((await q("select 1 from public.member_profile_details where user_id=$1", [demo])).rowCount).toBe(0);
    } finally {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  // BUG-UG-IMPORTED-SHARED-PHONE-REACHES-A-LATER-LOCAL-20261219
  // (#14875): a phone the import shared with its one local's admins goes back
  // to private when the member later becomes active in another local, unless
  // the member has written the phone or its sharing since.
  it("withdraws an import-shared phone when the member joins another local, and never changes a choice the member made", async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const q = (sql, params) => db.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0].value;
    const org = randomUUID(), otherOrg = randomUUID(), admin = randomUUID(), session = randomUUID();
    const members = Array.from({ length: 11 }, () => randomUUID());
    const [joins, chose, pending, worksite, deleted, stays, resaved, earlier, ownChoice, leaked, pronounsOnly] = members;
    const chapter = `phone-later-${org}`;
    try {
      await q("begin");
      await q("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional First Local'),($2::uuid,$2::text,'Fictional Later Local')", [org, otherOrg]);
      await q("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9753)", [chapter, org]);
      for (const id of [admin, ...members]) {
        await q("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
        await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
        await q("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
        await q("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
      }
      // One member once belonged to the later local; that membership is revoked.
      await q("insert into public.organization_memberships(organization_id,user_id,status,revoked_at) values($1,$2,'revoked',now())", [otherOrg, pending]);
      await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, admin]);
      await q("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), admin]);
      await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, admin]);
      const claims = (sub) => q("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub, session_id: session, role: "authenticated", aal: "aal2" })]);
      const as = async (action) => {
        await q("savepoint caller");
        await q("set local role authenticated");
        try {
          const result = await action();
          await q("reset role");
          await q("release savepoint caller");
          return result;
        } catch (error) {
          await q("rollback to savepoint caller");
          await q("reset role");
          throw error;
        }
      };
      const details = (id) => one("select jsonb_build_object('phone',phone,'sharing',phone_visibility) value from public.member_profile_details where user_id=$1", [id]).catch(() => null);
      const marked = (id) => one("select count(*)::int value from private.member_import_shared_phones where user_id=$1", [id]);

      await claims(admin);
      const committed = await as(async () => {
        const { id } = await one("select public.stage_member_operations_import('member','roster.csv',$1,$2,$3) value", [
          { member_id: "member_id", phone: "phone", phone_sharing: "phone_sharing" },
          JSON.stringify(members.map((member, index) => ({ member_id: member, phone: `503-555-02${10 + index}`, phone_sharing: "shared" }))),
          randomUUID(),
        ]);
        expect(await one("select public.validate_member_operations_import($1,$2) value", [id, randomUUID()])).toMatchObject({ validCount: 11, errorCount: 0 });
        return one("select public.commit_member_operations_import($1,$2) value", [id, randomUUID()]);
      });
      expect(committed).toMatchObject({ state: "committed", importedCount: 11 });
      for (const member of members) {
        expect((await details(member)).sharing).toBe("admins");
        expect(await marked(member)).toBe(1);
      }
      // No Data API role can read the marker, and it holds an md5 of the phone, never the phone.
      await expect(as(() => q("select * from private.member_import_shared_phones"))).rejects.toMatchObject({ code: "42501" });
      expect(await one("select phone_md5 = md5('503-555-0210') value from private.member_import_shared_phones where user_id=$1", [joins])).toBe(true);

      const saveAs = async (member, fields) => {
        await claims(member);
        await q("update auth.sessions set user_id=$1 where id=$2", [member, session]);
        await as(() => q("select public.set_my_profile_details_v2($1)", [fields]));
        await q("update auth.sessions set user_id=$1 where id=$2", [admin, session]);
        await claims(admin);
      };

      // Imports committed before the migration get their markers from the migration's backfill, which
      // credits the import only where the profile row is still as that commit wrote it, and withdraws
      // the sharing at once for a member already active in another organization.
      // ownChoice wrote their row after the import (as any member save does); leaked joined the
      // later local before the migration, while no marker existed to withdraw it.
      await q("delete from private.member_import_shared_phones where user_id = any($1::uuid[])", [[earlier, ownChoice, leaked, pronounsOnly]]);
      await q("update public.member_profile_details set updated_at = now() + interval '1 minute' where user_id=$1", [ownChoice]);
      // pronounsOnly saved only pronouns before the migration (the form sends the phone and sharing unchanged).
      // now() does not move inside this one test transaction, so the save's later time is set by hand.
      await saveAs(pronounsOnly, { phone: "503-555-0220", phoneVisibility: "admins", pronouns: "she/her" });
      await q("update public.member_profile_details set updated_at = now() + interval '2 minutes' where user_id=$1", [pronounsOnly]);
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [otherOrg, leaked]);
      expect(await details(leaked)).toEqual({ phone: "503-555-0219", sharing: "admins" });
      const migration = readFileSync("supabase/migrations/20261218236000_import_shared_phone_withdrawn_on_second_local.sql", "utf8");
      const backfill = migration.slice(migration.indexOf("insert into private.member_import_shared_phones (user_id, organization_id, phone_md5, shared_at)"), migration.indexOf("-- end of backfill"));
      await q(backfill);
      expect(await one("select jsonb_build_object('org',organization_id,'phone',phone_md5 = md5('503-555-0217')) value from private.member_import_shared_phones where user_id=$1", [earlier])).toEqual({ org, phone: true });
      expect(await marked(ownChoice)).toBe(0);
      expect(await details(ownChoice)).toEqual({ phone: "503-555-0218", sharing: "admins" });
      expect(await marked(leaked)).toBe(0);
      expect(await details(leaked)).toEqual({ phone: "503-555-0219", sharing: "only_me" });
      // Known gap, pinned (#14933 line 6, BUG-UG-PRE-MIGRATION-IMPORT-SHARED-PHONE-AFTER-PROFILE-SAVE-REACHES-LATER-LOCAL-20261220):
      // the save moved updated_at, and nothing on the database records whether a member's save changed the phone
      // or its sharing (member_profile_details keeps no history, no audit trigger watches it, and the learning
      // journal records only staff saves while a learning period runs). So the import is not credited, and when
      // this member joins the later local below, the phone stays shared. 20261218255000 adds no second pass.
      expect(await marked(pronounsOnly)).toBe(0);
      expect(await details(pronounsOnly)).toEqual({ phone: "503-555-0220", sharing: "admins" });
      // Members the backfill did not need to touch keep their markers.
      expect(await marked(stays)).toBe(1);

      // A profile save that leaves the phone and its sharing as they were (the form always sends both) is not a choice.
      await saveAs(resaved, { phone: "503-555-0216", phoneVisibility: "admins", pronouns: "they/them" });
      expect(await marked(resaved)).toBe(1);
      // A member who changes the phone or its sharing has made the choice their own.
      await saveAs(chose, { phone: "503-555-0299", phoneVisibility: "admins" });
      expect(await marked(chose)).toBe(0);

      // Another field written on the profile row does not count as the member's sharing choice.
      await q("update public.member_profile_details set worksite='North clinic' where user_id=$1", [worksite]);
      expect(await marked(worksite)).toBe(1);

      // Joining the later local, or becoming active there, withdraws the import's sharing.
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active'),($1,$3,'active'),($1,$4,'active'),($1,$5,'active'),($1,$6,'active'),($1,$7,'active')", [otherOrg, joins, chose, worksite, resaved, earlier, pronounsOnly]);
      expect(await details(joins)).toEqual({ phone: "503-555-0210", sharing: "only_me" });
      expect(await marked(joins)).toBe(0);
      expect(await details(worksite)).toEqual({ phone: "503-555-0213", sharing: "only_me" });
      expect(await details(resaved)).toEqual({ phone: "503-555-0216", sharing: "only_me" });
      expect(await details(earlier)).toEqual({ phone: "503-555-0217", sharing: "only_me" });
      // The known gap above: no marker, so nothing is withdrawn.
      expect(await details(pronounsOnly)).toEqual({ phone: "503-555-0220", sharing: "admins" });
      // The member's own choice stays.
      expect(await details(chose)).toEqual({ phone: "503-555-0299", sharing: "admins" });
      expect((await details(pending)).sharing).toBe("admins");
      await q("update public.organization_memberships set status='active', revoked_at=null where organization_id=$1 and user_id=$2", [otherOrg, pending]);
      expect(await details(pending)).toEqual({ phone: "503-555-0212", sharing: "only_me" });
      expect(await marked(pending)).toBe(0);

      // A change inside the importing local itself withdraws nothing.
      await q("update public.organization_memberships set status='active' where organization_id=$1 and user_id=$2", [org, stays]);
      expect(await details(stays)).toEqual({ phone: "503-555-0215", sharing: "admins" });
      expect(await marked(stays)).toBe(1);

      // Account deletion takes the marker with the member's profile row.
      await q("delete from auth.users where id=$1", [deleted]);
      expect(await marked(deleted)).toBe(0);
      expect(await details(deleted)).toBeNull();
    } finally {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });
});
