// @vitest-environment node
// #14682: exercise the installed role predicates and RPCs as real callers.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";

it("keeps acting officer authority and its scope in one migration", () => {
  expect(sourceTransactionProblem(loadMigrationSql("acting_officers"))).toBeNull();
});

it.skipIf(!process.env.SUPABASE_DB_URL)(
  "limits acting officers to their source grant and term, retaining both officers’ identities",
  async () => {
    const db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect();
    const q = (sql, args) => db.query(sql, args);
    const actor = randomUUID(),
      target = randomUUID(),
      peer = randomUUID(),
      org = randomUUID(),
      session = randomUUID();
    const sessions = new Map();
    const north = "north-" + org, south = "south-" + org;
    async function rpc(sql, values, id = actor) {
      await q("savepoint step");
      try {
        await q("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: id, role: "authenticated", session_id: sessions.get(id), aal: "aal2" }),
        ]);
        await q("set local role authenticated");
        return (await q("select to_jsonb(public." + sql + ") as v", values)).rows[0].v;
      } catch (e) {
        await q("rollback to savepoint step");
        throw e;
      } finally {
        await q("reset role");
        await q("select set_config('request.jwt.claims','',true)");
        await q("release savepoint step");
      }
    }
    try {
      await q("begin");
      await q("insert into public.organizations(id,slug,name) values($1,$2,'Local proof')", [org, "proof-" + org]);
      await q(
        "insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'North',$1,$3,89901),($2,'South',$2,$3,89902)",
        [north, south, org],
      );
      for (const id of [actor, target, peer]) {
        await q("insert into auth.users(id,email) values($1,$2)", [id, id + "@example.invalid"]);
        await q("update public.member_profiles set chapter_id=$2,full_name='Avery Tamarack' where id=$1", [
          id,
          north,
        ]);
        await q("insert into public.organization_memberships(organization_id,user_id) values($1,$2)", [org, id]);
        await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [id, north]);
        await q(
          "insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())",
          [randomUUID(), id],
        );
        sessions.set(id, id === actor ? session : randomUUID());
        await q("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [
          sessions.get(id),
          id,
        ]);
      }
      await q("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, actor]);
      const role = (name, id = target) => rpc("member_has_role(array[$1::text])", [name], id);
      const mobileScope = () => rpc("get_my_mobile_staff_scope()", [], target);
      const list = (id = actor, manage = id === actor) => rpc("list_acting_officers($1,$2)", [north, manage], id);
      const select = (key) => rpc("set_member_chapter_role($1,$2,$3,true)", [peer, north, key]);
      await select("vp");
      const workspace = await list();
      const source = workspace.officers.find(row => row.role === "vp");
      expect(source.id).toBe(peer);
      const grant = (officer, id = actor, from = 0, through = 1) => rpc(
        "name_acting_officer($1,$2,$3,$4,$5,$6::date+$7::int,$6::date+$8::int)",
        [north, peer, target, officer.role, officer.version, officer.today, from, through], id);
      await expect(list(target, true)).rejects.toMatchObject({ code: "42501" });
      await expect(grant(source, target)).rejects.toMatchObject({ code: "42501" });
      await expect(grant({ ...source, role: "admin" })).rejects.toThrow();
      await expect(grant(source, actor, 1, 0)).rejects.toThrow();
      const future = await grant(source, actor, 1, 2);
      expect(await role("vp")).toBe(false);
      expect(await mobileScope()).toMatchObject({ staffAuthorized: false, chapterRoles: [], roles: [] });
      expect((await list(target)).terms).toEqual([]);
      const end = (id, caller = actor) => rpc("end_acting_officer($1,$2)", [north, id], caller);
      const audit = async id => (await q(
        "select event,actor,reason from private.acting_officer_audit where term_id=$1 order by effective_at", [id],
      )).rows;
      expect(await audit(future.id)).toEqual([]);
      await end(future.id);
      expect(await audit(future.id)).toEqual([{ event: "cancel", actor, reason: "admin" }]);
      // #15796: the person named reads that they were, and that it ended.
      expect((await q("select copy_key from public.member_notifications where user_id=$1 and copy_key like 'role.acting%' order by copy_key", [target])).rows.map(row => row.copy_key))
        .toEqual(["role.acting_ended", "role.acting_given"]);
      const term = await grant(source);
      expect(await audit(term.id)).toEqual([{ event: "start", actor, reason: "appointment" }]);
      expect(await grant(source)).toEqual(term);
      await expect(grant(source, actor, 1, 3)).rejects.toMatchObject({ hint: "overlap" });
      expect(await role("vp")).toBe(true);
      expect(await role("vp", peer)).toBe(true);
      expect(await role("admin")).toBe(false);
      expect(await mobileScope()).toMatchObject({ staffAuthorized: true, chapterRoles: ["vp"], roles: [] });
      const review = { review_kind: "decision", reviewer_id: target };
      await q("insert into public.chapter_workstreams(chapter_id,name) values ($1,'General') on conflict do nothing", [north]);
      const createReview = () => rpc("create_chapter_task_from_template('review_approval','Review','General',$1::jsonb)", [review]);
      expect(await rpc("list_chapter_task_template_reviewers()", [])).toContainEqual(expect.objectContaining({ id: target }));
      const created = await createReview();
      const general = await rpc("create_chapter_task($1::jsonb)", [{ title: "General" }]);
      await rpc("convert_chapter_task_to_template($1,'review_approval',$2::jsonb)", [general.id, review]);
      const changeReviewer = id => rpc("update_chapter_task_template_details($1,$2::jsonb,null,false)", [created.task.id, { reviewer_id: id }]);
      await changeReviewer(null);
      await changeReviewer(target);
      expect((await q("select task_id from public.chapter_task_template_details where task_id=any($1) and reviewer_id=$2",
        [[general.id, created.task.id], target])).rowCount).toBe(2);
      expect(await rpc("get_my_chapter_memberships()", [], target)).toContainEqual(
        expect.objectContaining({ chapterId: north, chapterRoles: ["vp"] }));
      const visible = await list(target);
      expect(visible.officers).toEqual([]);
      expect(visible.terms).toHaveLength(1);
      expect(visible.terms[0]).toMatchObject({ name: "Avery Tamarack", role: "vp" });
      await expect(end(term.id, target)).rejects.toMatchObject({ code: "42501" });
      await rpc("set_member_chapter_role($1,$2,'secretary',true)", [peer, north], target);
      await end(term.id);
      await expect(createReview()).rejects.toThrow("reviewer must belong to this chapter");
      expect(await audit(term.id)).toEqual([
        { event: "start", actor, reason: "appointment" }, { event: "end", actor, reason: "admin" },
      ]);
      expect(await role("vp")).toBe(false);
      expect(await mobileScope()).toMatchObject({ staffAuthorized: false, chapterRoles: [], roles: [] });
      expect(await role("secretary", peer)).toBe(true);
      expect(await role("vp", peer)).toBe(true);
      expect((await list(target)).terms).toEqual([]);
      const unit = (await q("select id from private.chapter_units where chapter_id=$1 limit 1", [north])).rows[0].id;
      await rpc("set_member_access_role($1,$2,'coordinator',true,$3,null)", [peer, north, unit]);
      const coordinator = (await list()).officers.find(row => row.role === "coordinator");
      const limited = await grant(coordinator);
      const office = () => rpc("get_chapter_office_access()", [], target);
      const document = (unitId, committeeId = null) => rpc(
        "create_chapter_office_document($1,'Office proof','Body','Summary',$2,$3,true)", [north, unitId, committeeId], target);
      expect(await office()).toMatchObject({ documents: true, unscopedDocuments: false,
        scopes: [expect.objectContaining({ unitId: unit, documents: true })] });
      expect(await document(unit)).toHaveProperty("id");
      await expect(document(null)).rejects.toMatchObject({ code: "42501" });
      const reaches = (chapter, user) => q("select private.actor_role_covers_member($1,$2,'coordinator',$3,true) allowed", [target, chapter, user]).then(r => r.rows[0].allowed);
      expect(await reaches(north, null)).toBe(false);
      expect(await reaches(south, peer)).toBe(false);
      await q("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3) on conflict do nothing", [unit, north, peer]);
      expect(await reaches(north, peer)).toBe(true);
      const caseId = randomUUID();
      await q(`insert into public.member_cases(id,user_id,reference,title,case_type,step,status)
        values($1,$2,$3,'Reminder proof','other','Intake','active')`, [caseId, peer, 'AR-' + org.slice(0, 8)]);
      const reminder = () => q("select private.casework_reminder_owner_can_read($1,$2) ok", [target, caseId]).then(r => r.rows[0].ok);
      expect(await reminder()).toBe(true);
      await q("insert into public.member_chapter_memberships(user_id,chapter_id) values($1,$2)", [peer, south]);
      await rpc("switch_my_chapter($1)", [south], peer);
      expect((await q("select chapter_id from public.member_profiles where id=$1", [peer])).rows[0].chapter_id).toBe(south);
      expect((await q("select chapter_id from public.member_cases where id=$1", [caseId])).rows[0].chapter_id).toBe(north);
      expect(await reminder()).toBe(true);
      await rpc("switch_my_chapter($1)", [north], peer);
      expect(await role("coordinator")).toBe(true);
      const scope = () => q("select unit_id from private.steward_assignment_scopes($1,$2) where role='coordinator'", [target, north]);
      expect((await scope()).rows).toEqual([{ unit_id: unit }]);
      expect(await rpc("get_my_chapter_memberships()", [], target)).toContainEqual(
        expect.objectContaining({ chapterId: north, roles: ["coordinator"] }));
      // Move both boundaries on the disposable fixture to test the clock
      // without sleeping, a test-only time override or any cleanup job.
      await q(`update private.acting_officer_terms
        set starts_on=starts_on-2, through_on=starts_on-1,
            starts_at=(starts_on-2)::timestamp at time zone zone, ends_at=starts_on::timestamp at time zone zone
        where id=$1`, [limited.id]);
      expect(await role("coordinator")).toBe(false);
      expect(await mobileScope()).toMatchObject({ staffAuthorized: false, chapterRoles: [], roles: [] });
      expect((await scope()).rows).toEqual([]);
      expect(await reaches(north, peer)).toBe(false);
      expect(await reminder()).toBe(false);
      await expect(document(unit)).rejects.toMatchObject({ code: "42501" });
      const second = await grant(source, actor, 0, 3);
      await rpc("set_member_chapter_role($1,$2,'vp',false)", [peer, north]);
      await select("vp");
      expect(await role("vp")).toBe(false);
      expect((await q("select end_reason from private.acting_officer_terms where id=$1", [second.id])).rows[0].end_reason)
        .toBe("membership_or_role_changed");
      expect((await list(target)).terms).toEqual([]);
      expect(await audit(limited.id)).toEqual([
        { event: "start", actor, reason: "appointment" }, { event: "end", actor: null, reason: "expired" },
      ]);
      const committee = randomUUID();
      await q(`insert into private.chapter_committees(id,chapter_id,name,purpose,starts_on,grievance_access)
        values($1,$2,'Committee','Scope proof',current_date-1,true)`, [committee, north]);
      await rpc("set_member_access_role($1,$2,'coordinator',true,null,$3)", [peer, north, committee]);
      await expect(grant(coordinator)).rejects.toMatchObject({ hint: "officer-changed" });
      const scoped = await grant((await list()).officers.find(row => row.role === "coordinator"));
      expect(scoped.id).not.toBe(limited.id);
      expect(await document(null, committee)).toHaveProperty("id");
      await expect(document(unit)).rejects.toMatchObject({ code: "42501" });
      expect(await role("coordinator")).toBe(true);
      expect(await reaches(north, peer)).toBe(false);
      await q("insert into private.chapter_committee_members(committee_id,chapter_id,user_id) values($1,$2,$3)", [committee, north, peer]);
      expect(await reaches(north, peer)).toBe(true);
      expect(await reaches(north, actor)).toBe(false);
      await rpc("set_member_access_role($1,$2,'coordinator',true,$3,null)", [peer, north, unit]);
      expect(await role("coordinator")).toBe(false);
      expect((await audit(scoped.id)).at(-1)).toMatchObject({ event: "end", reason: "membership_or_role_changed" });
      await rpc("set_member_access_role($1,$2,'coordinator',true,null,null)", [peer, north]);
      const unscoped = await grant((await list()).officers.find(row => row.role === "coordinator"));
      expect(await office()).toMatchObject({ documents: true, unscopedDocuments: true, scopes: [] });
      expect(await document(null)).toHaveProperty("id");
      await end(unscoped.id);
      expect(await office()).toMatchObject({ documents: false, unscopedDocuments: false, scopes: [] });
      expect((await q("select 1 from public.member_role_chapters where user_id=$1", [target])).rowCount).toBe(0);
    } finally {
      await q("rollback");
      await db.end();
    }
  }, 60000,
);
