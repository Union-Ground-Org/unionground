// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const WORKSPACE = "public.get_institutional_records_workspace";
const PERMISSION = "private.chapter_records_member_allowed";
const STAFF_PERMISSION = "private.chapter_staff_member_allowed";
const BATCH = "private.chapter_records_member_permissions";
const sql = loadMigrationSql("institutional_workspace_reuse_record_permissions");
const predecessors = [
  [WORKSPACE + "()", fnBody(loadMigrationSql("unit_steward_member_contact_records_in_unit"), WORKSPACE)],
  [PERMISSION + "(text,uuid)", fnBody(loadMigrationSql("committee_window_eastern_day"), PERMISSION)],
];
const canonical = (ddl) => ddl.replace(/;$/u, "") + "\n";
const digest = (ddl) => createHash("md5").update(canonical(ddl)).digest("hex");
const SELECT_WORKSPACE = "select public.get_institutional_records_workspace() as workspace";

describe("institutional workspace permission reuse migration", () => {
  it("guards the live predecessors and leaves the per-member predicate intact", () => {
    expect(sourceTransactionProblem(sql)).toBeNull();
    for (const [signature, ddl] of predecessors) {
      expect(sql).toContain("pg_get_functiondef('" + signature + "'::regprocedure)) is distinct from '" + digest(ddl));
    }
    const priorStaff = fnBody(loadMigrationSql("stewards_require_unit_with_carry_over"), STAFF_PERMISSION);
    expect(sql).toContain("pg_get_functiondef('" + STAFF_PERMISSION + "(text,uuid,text[])'::regprocedure)) is distinct from '" + digest(priorStaff));
    expect(fnBody(sql, PERMISSION)).toContain(BATCH + "(p_chapter, array[p_target])");
    expect(sql).toContain("revoke all on function " + BATCH + "(text, uuid[]) from public, anon, authenticated, service_role;");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("institutional workspace before and after at demo scale", () => {
  let db, chapter, otherChapter, foreignChapter, organization, foreignOrg, admin, unitA, unitB, committee;
  const people = {};
  const records = {};
  const query = async (statement, args) => (await db.query(statement, args)).rows;
  const value = async (statement, args) => (await query(statement, args))[0];
  const owner = async () => {
    await db.query("reset role");
    await query("select set_config('request.jwt.claims', '', true)");
  };

  async function signIn(name, aal = "aal2") {
    await owner();
    if (name === "anonymous") {
      await db.query("set local role anon");
      return;
    }
    const { id, session } = people[name];
    await query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: id, session_id: session, role: "authenticated", aal }),
    ]);
    await db.query("set local role authenticated");
  }

  async function readWorkspace(name, aal) {
    await db.query("savepoint workspace_actor");
    try {
      await signIn(name, aal);
      const start = performance.now();
      const { workspace } = await value(SELECT_WORKSPACE);
      return { workspace, ms: performance.now() - start };
    } catch (error) {
      if (error.code !== "42501") throw error;
      return { code: error.code, message: error.message };
    } finally {
      await db.query("rollback to savepoint workspace_actor");
      await db.query("release savepoint workspace_actor");
    }
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "institutional-workspace-permissions-proof" });
    await db.connect();
    await db.query("begin");
    organization = randomUUID();
    foreignOrg = randomUUID();
    chapter = "records-" + organization;
    otherChapter = "records-other-" + organization;
    foreignChapter = "records-" + foreignOrg;
    await query("insert into public.organizations(id, slug, name) values ($1::uuid, $1::text, 'Record proof'), ($2::uuid, $2::text, 'Foreign record proof')", [organization, foreignOrg]);
    await query("insert into public.chapters(id, slug, name, organization_id, order_index) values ($1,$1,$1,$4,9901), ($2,$2,$2,$4,9902), ($3,$3,$3,$5,9903)", [chapter, otherChapter, foreignChapter, organization, foreignOrg]);
    for (const [name, role, kind, home = chapter] of [
      ["admin", "admin", "organization"], ["vp", "vp", "organization"],
      ["advisor", "advisor", "chapter"], ["coordinator", "coordinator", "chapter"],
      ["steward", "steward", "chapter"], ["secretary", "secretary", "chapter"], ["recordsOfficer", "records", "chapter"],
      ["memberA"], ["memberB"], ["otherChapter", null, null, otherChapter], ["foreign", "admin", "organization", foreignChapter],
    ]) {
      const org = home === foreignChapter ? foreignOrg : organization;
      const id = randomUUID(), session = randomUUID();
      people[name] = { id, session };
      await query("insert into auth.users(id,email) values ($1,$2)", [id, id + "@example.invalid"]);
      await query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, home, "Fictional " + name]);
      await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
      await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, id]);
      await query("insert into public.member_chapter_memberships(chapter_id,user_id,status) values ($1,$2,'active')", [home, id]);
      if (kind === "organization") await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [org, id, role]);
      if (kind === "chapter") {
        await query("insert into public.member_roles(user_id,chapter_id,role) values ($1,$2,$3)", [id, home, role]);
        await query("insert into public.member_role_chapters(user_id,chapter_id,role) values ($1,$2,$3)", [id, home, role]);
      }
    }
    admin = people.admin.id;
    unitA = randomUUID();
    unitB = randomUUID();
    await query("insert into private.chapter_units(id,organization_id,chapter_id,name) values ($1,$3,$4,'Unit A'), ($2,$3,$4,'Unit B')", [unitA, unitB, organization, chapter]);
    await scopeFixtureSteward(db, people.steward.id, chapter, unitA);
    const { today } = await value("select private.eastern_day() as today");
    await signIn("admin");
    for (const [name, unit] of [["memberA", unitA], ["steward", unitA], ["memberB", unitB]]) {
      await query("select public.set_chapter_access_member($1,$2,$3,null,true)", [chapter, people[name].id, unit]);
    }
    const result = await value("select public.save_chapter_committee(null,$1,'Proof committee','Scoped records',$2,null,false) as committee", [chapter, today]);
    committee = result.committee.id;
    await query("select public.set_chapter_access_member($1,$2,null,$3,true)", [chapter, people.memberA.id, committee]);
    for (const [name, kind, visibility, state, home = chapter, unit = null, committeeId = null] of [
      ["published", "minutes", "chapter", "published"],
      ["draft", "minutes", "chapter", "draft"],
      ["archived", "decision", "chapter", "archived"],
      ["a", "minutes", "chapter", "published", chapter, unitA],
      ["b", "member_contact", "staff", "draft", chapter, unitB],
      ["committee", "decision", "chapter", "published", chapter, null, committee],
      ["sameOrganization", "minutes", "chapter", "published", otherChapter],
      ["foreign", "minutes", "chapter", "published", foreignChapter],
    ]) {
      // The identity trigger stamps the current session's chapter even on
      // owner inserts. Use a real fixture context for each chapter.
      await signIn(home === chapter ? "admin" : home === otherChapter ? "otherChapter" : "foreign");
      await db.query("reset role");
      const { id } = await value(
        "insert into public.chapter_records(chapter_id,record_type,title,body,occurred_at,created_by,visibility,lifecycle_status,published_at,archived_at,access_unit_id,access_committee_id) " +
        "values ($1,$2,$3,'Fixture',now(),$4,$5,$6,now(),case when $6='archived' then now() end,$7,$8) returning id",
        [home, kind, name, admin, visibility, state, unit, committeeId],
      );
      records[name] = id;
    }
    await owner();
    await query(
      "insert into public.chapter_record_versions(record_id,chapter_id,version,record_type,title,body,occurred_at,lifecycle_status,visibility,access_scope_captured,access_unit_id,access_committee_id) " +
      "select id,chapter_id,version,record_type,title,body,occurred_at,lifecycle_status,visibility,true,access_unit_id,access_committee_id from public.chapter_records where chapter_id=$1",
      [chapter],
    );
    await query(
      "insert into public.meeting_attendance(record_id,chapter_id,user_id,attendance_status) select record_id,$1,user_id,'present' from unnest($2::uuid[]) record_id cross join unnest($3::uuid[]) user_id",
      [chapter, [records.published, records.a], [people.memberA.id, people.memberB.id, people.foreign.id]],
    );
    await query("insert into public.meeting_minutes_dispatches(record_id,chapter_id,version,recipient_id,status) values ($1,$2,1,$3,'delivered')", [records.published, chapter, people.memberA.id]);
    await query("insert into public.chapter_contact_log(organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at,created_by) values ($1,$2,$3,'member','phone','Proof','Fixture',now(),$4)", [organization, chapter, people.memberB.id, admin]);
    await query("insert into public.organization_data_export_runs(organization_id,requested_by,format,domains,row_count,expires_at) values ($1,$2,'csv',array['minutes'],1,now()+interval '1 day')", [organization, admin]);
  }, 60_000);

  afterAll(async () => {
    if (!db) return;
    try { await db.query("rollback"); } finally { await db.end(); }
  });

  async function withPredecessors(fn) {
    await db.query("savepoint predecessors");
    try {
      for (const [signature, ddl] of predecessors) {
        await db.query(ddl);
        const { hash } = await value("select md5(pg_get_functiondef($1::regprocedure)) as hash", [signature]);
        expect(hash).toBe(digest(ddl));
      }
      return await fn();
    } finally {
      await db.query("rollback to savepoint predecessors");
      await db.query("release savepoint predecessors");
    }
  }

  it("returns the same ordered payload or refusal for each role and session", async () => {
    const actors = [...Object.keys(people).map(name => [name]), ["admin", "aal1"], ["steward", "aal1"], ["anonymous"]];
    const collect = async () => {
      const results = [];
      for (const [name, aal] of actors) {
        const { workspace, code, message } = await readWorkspace(name, aal);
        results.push(workspace ?? { code, message });
      }
      return results;
    };
    const before = await withPredecessors(collect);
    const after = await collect();
    expect(after).toEqual(before);
    const [adminResult, vpResult, , , stewardResult, secretaryResult, , plainMember] = after;
    expect(adminResult.records.map(r => r.id)).toEqual(expect.arrayContaining([records.published, records.draft, records.b]));
    expect(adminResult.records.map(r => r.id)).not.toContain(records.archived);
    expect(adminResult.records.some(r => [records.foreign, records.sameOrganization].includes(r.id))).toBe(false);
    expect(adminResult.exportRuns).toHaveLength(1);
    expect(vpResult.exportRuns).toHaveLength(1);
    expect(adminResult.contacts).toHaveLength(1);
    const adminMinutes = adminResult.records.find(r => r.id === records.published);
    expect(adminMinutes.attendance.map(a => a.userId)).toEqual([people.memberA.id, people.memberB.id]);
    expect(adminMinutes.versions).toHaveLength(1);
    expect(adminMinutes.dispatch.delivered).toBe(1);
    const stewardMinutes = stewardResult.records.find(r => r.id === records.a);
    expect(stewardMinutes.attendance.map(a => a.userId)).toEqual([people.memberA.id]);
    expect(stewardResult.records.some(r => r.id === records.b)).toBe(false);
    expect(secretaryResult.contacts).toEqual([]);
    expect(plainMember.records.find(r => r.id === records.published).attendance).toEqual([]);
    expect(plainMember.records.some(r => r.id === records.draft)).toBe(false);
    expect(after.at(-1).code).toBe("42501");
  }, 60_000);

  it("keeps the batch helper off all application roles", async () => {
    const roles = await query(
      "select role, has_function_privilege(role, $1, 'EXECUTE') as allowed from unnest(array['anon','authenticated','service_role']) role",
      [BATCH + "(text,uuid[])"],
    );
    expect(roles.map(({ allowed }) => allowed)).toEqual([false, false, false]);
  });

  it("archives scoped minutes and restores a draft without changing attendance or sending notices", async () => {
    const id = records.a;
    const change = async (recordId, version, archive, chapterId = chapter, orgId = organization) =>
      (await value("select public.set_chapter_minutes_archived($1,$2,$3,$4,$5) as result",
        [recordId, version, archive, chapterId, orgId])).result;
    const attendance = () => query("select * from public.meeting_attendance where record_id=$1 order by user_id", [id]);
    const archivedForActor = () => query("select id from public.chapter_records where id=$1 and archived_at is not null", [id]);
    const refused = async (actor, code, fn, aal) => {
      await db.query("savepoint archive_refusal");
      try {
        await signIn(actor, aal);
        await expect(fn()).rejects.toMatchObject({ code });
      } finally {
        await db.query("rollback to savepoint archive_refusal");
        await db.query("release savepoint archive_refusal");
      }
    };
    await db.query("savepoint minutes_archive");
    try {
      await owner();
      const before = await attendance();
      expect(before).toHaveLength(3);
      await signIn("steward");
      expect(await change(id, 1, true)).toMatchObject({ id, version: 2, lifecycle_status: "archived", archived_at: expect.any(String) });
      expect(await archivedForActor()).toEqual([{ id }]);
      const { workspace } = await value(SELECT_WORKSPACE);
      expect(workspace.records.map((r) => r.id)).not.toContain(id);
      await signIn("memberA");
      expect(await archivedForActor()).toEqual([]);
      await refused("memberA", "P0002", () => change(id, 2, false));
      await refused("admin", "42501", () => change(id, 2, false), "aal1");
      await refused("foreign", "P0002", () => change(id, 2, false, foreignChapter, foreignOrg));
      await refused("admin", "42501", () => change(id, 2, false, otherChapter));
      await refused("admin", "PT409", () => change(id, 1, false));
      await refused("steward", "P0002", () => change(records.b, 1, true));
      await signIn("steward");
      expect(await change(id, 2, false)).toMatchObject({ id, version: 3, lifecycle_status: "draft", archived_at: null });
      await signIn("memberA");
      expect((await value(SELECT_WORKSPACE)).workspace.records.map((r) => r.id)).not.toContain(id);
      await owner();
      expect(await attendance()).toEqual(before);
      expect(await query("select lifecycle_status, changed_by, access_unit_id from public.chapter_record_versions where record_id=$1 and version > 1 order by version", [id])).toEqual([
        { lifecycle_status: "archived", changed_by: people.steward.id, access_unit_id: unitA },
        { lifecycle_status: "draft", changed_by: people.steward.id, access_unit_id: unitA },
      ]);
      expect(await query("select version from public.meeting_minutes_dispatches where record_id=$1", [id])).toEqual([]);
    } finally {
      await db.query("rollback to savepoint minutes_archive");
      await db.query("release savepoint minutes_archive");
    }
  });

  // BUG-UNIONGROUND-ARCHIVED-MINUTES-HIDDEN-FROM-STAFF-WHO-ARCHIVED-THEM-20261204 (#12290):
  // whoever set_chapter_minutes_archived lets archive minutes can list them
  // and restore them; the read adds no one the archive write refuses.
  it("lists archived minutes for everyone who can archive them, and for no one else", async () => {
    const change = async (recordId, version, archive, chapterId = chapter, orgId = organization) =>
      (await value("select public.set_chapter_minutes_archived($1,$2,$3,$4,$5) as result",
        [recordId, version, archive, chapterId, orgId])).result;
    const listed = async (chapterId = chapter, orgId = organization, offset = 0, limit = 26) =>
      (await query("select id from public.list_archived_chapter_minutes($1,$2,$3,$4)", [chapterId, orgId, offset, limit])).map(({ id }) => id);
    const policyArchived = async () =>
      (await query("select id from public.chapter_records where chapter_id=$1 and record_type='minutes' and archived_at is not null order by id", [chapter])).map(({ id }) => id);
    const refused = async (actor, code, fn, aal) => {
      await db.query("savepoint list_refusal");
      try {
        await signIn(actor, aal);
        await expect(fn()).rejects.toMatchObject({ code });
      } finally {
        await db.query("rollback to savepoint list_refusal");
        await db.query("release savepoint list_refusal");
      }
    };
    await db.query("savepoint archived_minutes_list");
    try {
      // An organization-only coordinator: an organization grant, no chapter role grant.
      await owner();
      const id = randomUUID(), session = randomUUID();
      people.orgCoordinator = { id, session };
      await query("insert into auth.users(id,email) values ($1,$2)", [id, id + "@example.invalid"]);
      await query("update public.member_profiles set chapter_id=$2, full_name='Fictional orgCoordinator' where id=$1", [id, chapter]);
      await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
      await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [organization, id]);
      await query("insert into public.member_chapter_memberships(chapter_id,user_id,status) values ($1,$2,'active')", [chapter, id]);
      await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'coordinator')", [organization, id]);

      // Case 1: the organization-only coordinator archives chapter-wide minutes.
      await signIn("orgCoordinator");
      expect(await change(records.published, 1, true)).toMatchObject({ id: records.published, lifecycle_status: "archived" });
      expect(await policyArchived()).not.toContain(records.published);
      expect(await listed()).toEqual([records.published]);
      // The shape PostgREST returns: each aggregated row is the minutes record
      // itself, with its fields, never a one-column wrapper.
      const { rows: shaped } = await value("select json_agg(t) as rows from public.list_archived_chapter_minutes($1,$2,0,26) t", [chapter, organization]);
      expect(shaped).toHaveLength(1);
      expect(Object.keys(shaped[0]).sort()).toEqual(["access_committee_id", "access_unit_id", "archived_at", "body", "gap_note", "id", "occurred_at", "pinned_at", "record_type", "title", "version", "visibility"]);
      expect(shaped[0]).toMatchObject({ id: records.published, record_type: "minutes", title: "published", version: 2 });

      // Case 2: the unit-A steward archives chapter-wide minutes.
      await signIn("steward");
      expect(await change(records.draft, 1, true)).toMatchObject({ id: records.draft, lifecycle_status: "archived" });
      expect(await policyArchived()).not.toContain(records.draft);
      const stewardList = await listed();
      expect(stewardList).toContain(records.draft);
      expect(stewardList).toContain(records.published);

      // Paging: newest archive first, then id descending, bounded by the
      // requested window. Both were archived in this one transaction, so
      // their archive times are equal and the id decides.
      const [first, second] = [records.draft, records.published].sort().reverse();
      expect(await listed(chapter, organization, 0, 1)).toEqual([first]);
      expect(await listed(chapter, organization, 1, 1)).toEqual([second]);
      expect(await listed(chapter, organization, 2, 1)).toEqual([]);

      // Non-interference: each role that already saw archived minutes through
      // the table read still sees every one of them through the list.
      await signIn("steward");
      expect(await change(records.a, 1, true)).toMatchObject({ id: records.a, lifecycle_status: "archived" });
      for (const actor of ["recordsOfficer", "secretary", "admin", "vp", "advisor", "coordinator", "steward", "orgCoordinator"]) {
        await signIn(actor);
        const before = await policyArchived();
        const after = await listed();
        for (const recordId of before) expect(after, actor).toContain(recordId);
        // Never an unarchived row, never a decision, never another chapter.
        expect(after.filter((recordId) => ![records.published, records.draft, records.a].includes(recordId)), actor).toEqual([]);
      }

      // No one the archive write refuses gains the list.
      for (const actor of ["memberA", "memberB"]) {
        await signIn(actor);
        expect(await listed(), actor).toEqual([]);
      }
      await refused("foreign", "42501", () => listed());
      await refused("otherChapter", "42501", () => listed());
      await refused("admin", "42501", () => listed(otherChapter));
      await refused("admin", "42501", () => listed(chapter, foreignOrg));
      await refused("admin", "42501", () => listed(), "aal1");
      await refused("admin", "22023", () => listed(chapter, organization, -1));
      await refused("admin", "22023", () => listed(chapter, organization, 0, 0));
      await refused("admin", "22023", () => listed(chapter, organization, 0, 102));
      await refused("anonymous", "42501", () => listed());

      // The coordinator who archived the minutes restores them from the list.
      await signIn("orgCoordinator");
      expect(await change(records.published, 2, false)).toMatchObject({ id: records.published, lifecycle_status: "draft", archived_at: null });
      expect(await listed()).not.toContain(records.published);
    } finally {
      await db.query("rollback to savepoint archived_minutes_list");
      await db.query("release savepoint archived_minutes_list");
      delete people.orgCoordinator;
    }
  });

  // #12411: the Contact Log line of the remaining-archives record.
  it("lists archived contacts for contact readers only and restores a logged contact unchanged", async () => {
    const listed = async (chapterId = chapter, orgId = organization, offset = 0, limit = 26) =>
      (await query("select kind, id from public.list_archived_chapter_contacts($1,$2,$3,$4)", [chapterId, orgId, offset, limit]))
        .map(({ kind, id }) => `${kind}:${id}`);
    const restore = async (id, chapterId = chapter, orgId = organization) =>
      (await value("select public.restore_chapter_contact_log($1,$2,$3) as result", [id, chapterId, orgId])).result;
    const refused = async (actor, code, fn, aal) => {
      await db.query("savepoint contact_refusal");
      try {
        await signIn(actor, aal);
        await expect(fn()).rejects.toMatchObject({ code });
      } finally {
        await db.query("rollback to savepoint contact_refusal");
        await db.query("release savepoint contact_refusal");
      }
    };
    await db.query("savepoint archived_contacts");
    try {
      await owner();
      const contact = await value("select * from public.chapter_contact_log where chapter_id=$1", [chapter]);
      // Archive both kinds through their existing writes.
      await signIn("admin");
      const archived = (await value(
        "select public.save_chapter_contact_log($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true) as result",
        [contact.id, contact.contact_kind, contact.channel, contact.purpose, contact.summary, contact.outcome,
          contact.occurred_at, contact.follow_up_at, contact.subject_user_id, contact.case_id, contact.task_id],
      )).result;
      expect(archived.archived_at).not.toBeNull();
      const legacy = (await value(
        "select public.save_scoped_institutional_record($1,'member_contact','b','Fixture',now(),'staff','archive',false,null,1,'[]'::jsonb,$2,null,$3,$4) as result",
        [records.b, unitB, chapter, organization],
      )).result;
      expect(legacy).toMatchObject({ id: records.b, lifecycle_status: "archived" });

      // The normal read hides both; the archive lists both, newest first.
      const { workspace } = await readWorkspace("admin");
      expect(workspace.contacts.map(({ id }) => id)).not.toContain(contact.id);
      expect(workspace.records.map(({ id }) => id)).not.toContain(records.b);
      await signIn("admin");
      expect((await listed()).sort()).toEqual([`contact:${contact.id}`, `record:${records.b}`].sort());
      const { rows: shaped } = await value("select json_agg(t) as rows from public.list_archived_chapter_contacts($1,$2,0,26) t", [chapter, organization]);
      expect(Object.keys(shaped[0]).sort()).toEqual(["access_committee_id", "access_unit_id", "archived_at", "body", "channel",
        "contact_kind", "follow_up_at", "gap_note", "id", "kind", "occurred_at", "outcome", "pinned_at", "record_type",
        "subject_name", "title", "version", "visibility"]);
      expect(shaped.find(({ kind }) => kind === "contact")).toMatchObject({ id: contact.id, title: "Proof", body: "Fixture",
        contact_kind: "member", channel: "phone", subject_name: "Fictional memberB" });
      expect(shaped.find(({ kind }) => kind === "record")).toMatchObject({ id: records.b, record_type: "member_contact", version: 2, access_unit_id: unitB });
      expect(await listed(chapter, organization, 0, 1)).toHaveLength(1);
      expect(await listed(chapter, organization, 2, 1)).toEqual([]);

      // An organization advisor whose profile names this chapter but who holds
      // no chapter membership: a contact reader
      // without the staff context the restore requires.
      await owner();
      const loneId = randomUUID(), loneSession = randomUUID();
      people.orgAdvisorNoMembership = { id: loneId, session: loneSession };
      await query("insert into auth.users(id,email) values ($1,$2)", [loneId, loneId + "@example.invalid"]);
      await query("update public.member_profiles set chapter_id=$2, full_name='Fictional orgAdvisorNoMembership' where id=$1", [loneId, chapter]);
      await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [loneSession, loneId]);
      await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), loneId]);
      await query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [organization, loneId]);
      await query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'advisor')", [organization, loneId]);

      // Every listed entry is one its reader may restore: a reader without
      // contact-record access sees nothing, never someone else's chapter, and
      // each row a reader sees, that reader's restore accepts.
      const restorable = async (row) => {
        const [kind, id] = row.split(":");
        await db.query("savepoint contact_restore_actor");
        try {
          if (kind === "contact") return (await restore(id)).archived_at === null;
          const saved = (await value(
            "select public.save_scoped_institutional_record($1,'member_contact','b','Fixture',now(),'staff','save',false,null,2,'[]'::jsonb,$2,null,$3,$4) as result",
            [id, unitB, chapter, organization],
          )).result;
          return saved.archived_at === null;
        } catch (error) {
          return error.code;
        } finally {
          await db.query("rollback to savepoint contact_restore_actor");
          await db.query("release savepoint contact_restore_actor");
        }
      };
      for (const actor of ["recordsOfficer", "secretary", "admin", "vp", "advisor", "coordinator", "steward", "memberA", "memberB", "orgAdvisorNoMembership"]) {
        await signIn(actor);
        const { allowed } = await value("select private.can_read_chapter_contact_record($1) as allowed", [chapter]);
        await db.query("savepoint contact_list_actor");
        let rows;
        try { rows = await listed(); } catch (error) {
          if (error.code !== "42501") throw error;
          rows = [];
        } finally {
          await db.query("rollback to savepoint contact_list_actor");
          await db.query("release savepoint contact_list_actor");
        }
        if (!allowed) expect(rows, actor).toEqual([]);
        expect(rows.filter((row) => ![`contact:${contact.id}`, `record:${records.b}`].includes(row)), actor).toEqual([]);
        for (const row of rows) expect(await restorable(row), `${actor} ${row}`).toBe(true);
      }
      // The organization advisor with no chapter membership never sees a
      // Contact Log entry, whether the list answers or refuses the context.
      await signIn("orgAdvisorNoMembership");
      const { lonelyReader } = await value("select private.can_read_chapter_contact_record($1) as \"lonelyReader\"", [chapter]);
      await db.query("savepoint contact_lone_reader");
      let loneRows;
      try { loneRows = await listed(); } catch (error) {
        if (error.code !== "42501") throw error;
        loneRows = [];
      } finally {
        await db.query("rollback to savepoint contact_lone_reader");
        await db.query("release savepoint contact_lone_reader");
      }
      expect(loneRows.filter((row) => row.startsWith("contact:")), `contact reader: ${lonelyReader}`).toEqual([]);
      await refused("foreign", "42501", () => listed());
      await refused("otherChapter", "42501", () => listed());
      await refused("admin", "42501", () => listed(otherChapter));
      await refused("admin", "42501", () => listed(chapter, foreignOrg));
      await refused("admin", "42501", () => listed(), "aal1");
      await refused("admin", "22023", () => listed(chapter, organization, -1));
      await refused("admin", "22023", () => listed(chapter, organization, 0, 0));
      await refused("admin", "22023", () => listed(chapter, organization, 0, 102));
      await refused("anonymous", "42501", () => listed());

      // Restore refusals recheck authority and the entry's state.
      await refused("memberB", "42501", () => restore(contact.id));
      await refused("admin", "42501", () => restore(contact.id, otherChapter));
      await refused("admin", "42501", () => restore(contact.id), "aal1");
      await refused("admin", "P0002", () => restore(randomUUID()));
      await refused("anonymous", "42501", () => restore(contact.id));

      // The admin restores the logged contact: only the archive mark changes,
      // with one version row (the archived state) and one audit row.
      await signIn("admin");
      const restored = await restore(contact.id);
      await owner();
      const after = await value("select * from public.chapter_contact_log where id=$1", [contact.id]);
      expect(restored).toMatchObject({ id: contact.id, archived_at: null });
      for (const field of ["contact_kind", "channel", "purpose", "summary", "outcome", "subject_user_id", "case_id", "task_id", "created_by"]) {
        expect(after[field], field).toEqual(contact[field]);
      }
      expect(after.occurred_at.toISOString()).toBe(contact.occurred_at.toISOString());
      expect(after.follow_up_at).toEqual(contact.follow_up_at);
      const versions = await query("select version, archived_at from public.chapter_contact_log_versions where contact_id=$1 order by version", [contact.id]);
      expect(versions.at(-1).archived_at).not.toBeNull();
      expect((await query("select action from private.chapter_contact_log_audit where contact_id=$1 order by created_at, action", [contact.id]))
        .map(({ action }) => action)).toContain("unarchived");
      await refused("admin", "PT409", () => restore(contact.id));
      expect((await readWorkspace("admin")).workspace.contacts.map(({ id }) => id)).toContain(contact.id);

      // The earlier contact record restores as a draft through its own save.
      await signIn("admin");
      const draft = (await value(
        "select public.save_scoped_institutional_record($1,'member_contact','b','Fixture',now(),'staff','save',false,null,2,'[]'::jsonb,$2,null,$3,$4) as result",
        [records.b, unitB, chapter, organization],
      )).result;
      expect(draft).toMatchObject({ id: records.b, lifecycle_status: "draft", archived_at: null });
      expect(await listed()).toEqual([]);
    } finally {
      await db.query("rollback to savepoint archived_contacts");
      await db.query("release savepoint archived_contacts");
      delete people.orgAdvisorNoMembership;
    }
  });

  it("reads 91 active records and 138 memberships in under one second", async () => {
    await query("create temporary table proof_roster as select n, gen_random_uuid() as id from generate_series(1, 129) n");
    await query("insert into auth.users(id,email) select id, id::text || '@example.invalid' from proof_roster");
    await query("update public.member_profiles p set chapter_id=$1, full_name='Fixture ' || r.n from proof_roster r where p.id=r.id", [chapter]);
    await query("insert into public.organization_memberships(organization_id,user_id,status) select $1,id,'active' from proof_roster", [organization]);
    await query("insert into public.member_chapter_memberships(chapter_id,user_id,status) select $1,id,'active' from proof_roster", [chapter]);
    await signIn("admin");
    await db.query("reset role");
    await query(
      "insert into public.chapter_records(chapter_id,record_type,title,body,occurred_at,created_by,published_at) " +
      "select $1,'minutes','Scale fixture '||n,repeat('Fictional minutes. ',100),now(),$2,now() from generate_series(1,86) n",
      [chapter, admin],
    );
    await owner();
    await query(
      "insert into public.chapter_contact_log(organization_id,chapter_id,contact_kind,channel,purpose,summary,occurred_at,created_by) " +
      "select $1,$2,'management','phone','Scale contact','Fixture',now(),$3 from generate_series(1,27)",
      [organization, chapter, admin],
    );
    await query(
      "with minutes as (select id, row_number() over (order by id) as n from public.chapter_records where chapter_id=$1 and title like 'Scale fixture %') " +
      "insert into public.meeting_attendance(record_id,chapter_id,user_id,attendance_status) " +
      "select m.id,$1,p.id,'present' from minutes m cross join generate_series(0,4) slot join proof_roster p on p.n=1+(m.n+slot*17)%129",
      [chapter],
    );
    const before = await withPredecessors(() => readWorkspace("admin"));
    const after = await readWorkspace("admin");
    console.info("Institutional workspace 91 records / 138 memberships: predecessor %d ms, optimized %d ms", Math.round(before.ms), Math.round(after.ms));
    expect(after.workspace).toEqual(before.workspace);
    expect(after.workspace.records).toHaveLength(91);
    expect(after.workspace.roster).toHaveLength(138);
    expect(after.ms).toBeLessThan(1_000);
  }, 60_000);
});
