// @vitest-environment node
//
// BUG-UG-WEB-STAFF-CASE-WRITE-CAN-LOSE-ITS-UPDATED-CASE-ACCESS-HISTORY-ENTRY-20261218 (#14598)
//
// A staff change to another member's case records that member's
// updated_case access-history entry inside the write's own transaction. Before
// 20261218174000 every website case desk sent the entry as a second request
// after the write answered, so a session that changed (or ended, or lost the
// network) in between left a changed case with no entry. Each write below runs
// with no follow-up call and must leave exactly one entry, for the person the
// server authenticated; a refused write leaves none.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";
import { stripComments } from "./helpers/migration.js";

const FILE = "20261218174000_staff_case_writes_record_updated_case_access.sql";
// Read lazily so the live half still runs (and fails) on a tree without the fix.
const migration = existsSync(`supabase/migrations/${FILE}`) ? stripComments(readFileSync(`supabase/migrations/${FILE}`, "utf8")) : "";
const flat = migration.replace(/\s+/g, " ");

describe("staff case writes record their own updated_case entry (offline)", () => {
  it("records from row triggers on every table a staff case write changes, never from the client", () => {
    for (const table of ["private.casework_record_versions", "public.member_case_updates", "public.member_case_contacts",
      "public.member_case_outcomes", "public.member_case_files", "public.casework_retaliation_flags"]) {
      expect(flat).toMatch(new RegExp(`create trigger record_staff_case_update_access after (insert|update)[^;]* on ${table.replace(".", "\\.")} `));
    }
    // Organization exports and saved macros are audit events, not case changes.
    const versions = flat.slice(flat.indexOf("create function private.record_staff_case_update_from_version()"));
    expect(versions.slice(0, versions.indexOf("$function$;"))).not.toContain("'casework_audit_events'");
    for (const fn of ["record_staff_case_update(uuid)", "record_staff_case_update_from_version()", "record_staff_case_update_from_case_row()"]) {
      expect(flat).toContain(`revoke all on function private.${fn} from public, anon, authenticated, service_role;`);
    }
    expect(flat).not.toMatch(/grant execute on function private\.record_staff_case_update/);
  });

  it("takes the actor from the session and skips one's own case and a write with no user", () => {
    expect(flat).toContain("perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]); caller := (select auth.uid());");
    expect(flat).toContain("if subject is null or org is null or subject = caller then return; end if;");
    expect(flat).toContain("if caller is null or p_case_id is null then return; end if;");
  });

  it("answers a released phone build's follow-up entry with the one the write recorded", () => {
    expect(flat).toContain("if p_action = 'updated_case' then select e.* into saved from public.member_access_events e");
    expect(flat).toContain("and e.occurred_at > pg_catalog.now() - interval '10 minutes'");
  });

  it("records only staff-raised flags and staff reviews, never the timing detector's flags or notice stamps", () => {
    expect(flat).toContain("create trigger record_staff_case_update_access after insert on public.casework_retaliation_flags for each row when (new.source = 'staff')");
    expect(flat).toContain("create trigger record_staff_case_update_access_review after update of status, note, reviewed_at on public.casework_retaliation_flags");
  });

  it("keeps the tenant audit line the browser-sent entry wrote", () => {
    expect(flat).toContain("if org = private.current_member_organization() then perform private.mi1_write_tenant_audit(org, 'member_access_recorded',");
  });

  // The website desks sent a follow-up call until this migration was on
  // Production; #14679 removed it. Released phone builds still send one, and
  // the guard above answers it with the write's own entry.
});

// #14679: the website desks stopped sending their follow-up entry, and this
// migration closes two of the gaps the #14658 gate found.
const UNDO_FILE = "20261218233000_staff_case_note_undo_records_updated_case.sql";
const undoFlat = existsSync(`supabase/migrations/${UNDO_FILE}`)
  ? stripComments(readFileSync(`supabase/migrations/${UNDO_FILE}`, "utf8")).replace(/\s+/g, " ") : "";

describe("the note undo and the chapterless admin's audit line (#14679, offline)", () => {
  it("records a learning-period note undo only on the change to undone", () => {
    expect(undoFlat).toContain("create trigger record_staff_case_update_access_undo after update of learning_undone_at on public.member_case_updates for each row when (old.learning_undone_at is null and new.learning_undone_at is not null) execute function private.record_staff_case_update_from_case_row();");
  });

  it("compares the audit line's organization with the one the audit writer requires", () => {
    expect(undoFlat).toContain("if org = private.current_mobile_staff_organization() then perform private.mi1_write_tenant_audit(org, 'member_access_recorded',");
    expect(undoFlat).not.toContain("org = private.current_member_organization()");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("staff case writes record their own updated_case entry on a disposable database", () => {
  let c;
  let w;
  beforeAll(async () => {
    c = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "staff-case-write-updated-case-proof" });
    await c.connect();
  });
  afterAll(async () => { await c?.end(); });

  const claims = (user) => JSON.stringify(user
    ? { role: "authenticated", sub: user.id, session_id: user.session, aal: "aal2" }
    : { role: "service_role" });
  // One write as `user` (null: the service role) inside its own savepoint, as
  // its own request would be. asOwner keeps the owning role with the user's
  // claims, for a statement no client may run directly. The entries the write
  // left are read back before the savepoint is rolled back, so every write is
  // measured from the same starting point.
  async function write(user, text, values = [], { asOwner = false, after = null } = {}) {
    await c.query("savepoint w");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [claims(user)]);
      if (!asOwner) await c.query(user ? "set local role authenticated" : "set local role service_role");
      let result;
      // A refused write rolls back alone, so what it left can still be read.
      await c.query("savepoint statement");
      try {
        result = { ok: true, rows: (await c.query(text, values)).rows };
        await c.query("release savepoint statement");
      } catch (error) {
        await c.query("rollback to savepoint statement");
        result = { ok: false, code: error.code, message: error.message };
      }
      if (result.ok && after) result.after = await after();
      await c.query("reset role");
      result.entries = (await c.query(
        `select id, actor_user_id, actor_role, subject_user_id, entity_id, organization_id
         from public.member_access_events where action = 'updated_case' and entity_type = 'case' and subject_user_id = any($1)
         order by occurred_at, id`, [[w.member.id, w.coordinator.id]])).rows;
      return result;
    } finally {
      await c.query("rollback to savepoint w");
      await c.query("release savepoint w");
      await c.query("reset role");
    }
  }
  const entryFor = (actor, caseId = w.caseId, subject = w.member.id) => ({
    actor_user_id: actor.id, subject_user_id: subject, entity_id: caseId, organization_id: w.org.id,
  });

  async function person(role, name) {
    const user = { id: randomUUID(), session: randomUUID() };
    await c.query("insert into auth.users(id,email) values ($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await c.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await c.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    await c.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [w.org.id, user.id]);
    await c.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [user.id, w.org.chapter]);
    await c.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user.id, w.org.chapter, name]);
    if (role !== "member") {
      await c.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [w.org.id, user.id, role]);
      await c.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3) on conflict do nothing", [user.id, role, w.org.chapter]);
    }
    return user;
  }
  const newCase = async (owner, steward = null) => {
    const id = randomUUID();
    await c.query(`insert into public.member_cases(id,user_id,reference,title,case_type,steward_user_id,coordinator_user_id,steward_name,coordinator_name)
      values ($1,$2,$3,'Shift swap','grievance',$4,$5,'Proof steward','Proof coordinator')`,
    [id, owner.id, `P14598-${id.slice(0, 6)}`, steward?.id ?? null, w.coordinator.id]);
    return id;
  };
  const caseFile = async ({ confirmed = true, archived = false } = {}) => {
    const id = randomUUID();
    const objectName = `${w.member.id}/${w.caseId}/${id}/statement.txt`;
    await c.query("set local session_replication_role = replica");
    await c.query(`insert into public.member_case_files(id,case_id,user_id,bucket_id,object_name,filename,mime_type,size_bytes,uploaded_by,confirmed_at,archived_at,archived_by)
      values ($1,$2,$3,'case-files',$4,'statement.txt','text/plain',9,$3,case when $5 then now() end,case when $6 then now() end,case when $6 then $3::uuid end)`,
    [id, w.caseId, w.member.id, objectName, confirmed, archived]);
    await c.query("insert into storage.objects (bucket_id, name, owner, version, metadata) values ('case-files', $1, null, 'v1', '{\"size\":9,\"mimetype\":\"text/plain\"}'::jsonb)", [objectName]);
    await c.query("set local session_replication_role = origin");
    return id;
  };

  beforeEach(async () => {
    await c.query("begin");
    const org = { id: randomUUID(), chapter: `p14598-${randomUUID().slice(0, 8)}` };
    await c.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org.id, org.chapter]);
    await c.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,14598)", [org.chapter, org.id]);
    w = { org };
    w.admin = await person("admin", "Proof admin");
    w.coordinator = await person("coordinator", "Proof coordinator");
    w.otherCoordinator = await person("coordinator", "Second coordinator");
    w.steward = await person("steward", "Proof steward");
    w.member = await person("member", "Proof member");
    await c.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa,updated_by) values (true,$1,false,$2)", [org.id, w.admin.id]);
    // /-1750: the legacy broad steward grant.
    await migrateLegacyStewardFixtures(c);
    w.caseId = await newCase(w.member, w.steward);
  });
  afterEach(async () => { await c.query("rollback"); });

  const WRITES = [
    ["case edit", "coordinator", "select public.coordinator_update_case($1,null,null,current_date + 30,'Proof edit',null)"],
    ["quick note", "coordinator", "select public.coordinator_add_case_note($1,'Coordinator quick note')"],
    ["desk note", "coordinator", "select public.casework_add_case_note($1,'Coordinator desk note','{}'::uuid[])"],
    ["contact log", "coordinator", "select public.coordinator_log_case_contact($1,'phone','outbound','Called the member',now())"],
    ["outcome", "coordinator", "select public.coordinator_record_case_outcome($1,'settled','Settled at step one')"],
    ["rename", "coordinator", "select public.casework_rename_case($1,'Shift swap, renamed','clearer_title')"],
    ["restriction", "coordinator", "select public.casework_set_restriction($1,true,'Sensitive matter')"],
    ["deadline", "coordinator", "select public.casework_create_deadline($1,'filing','Filing deadline',now()+interval '3 days',null)"],
    ["alert", "coordinator", "select public.casework_create_alert($1,'deadline','warning','Filing is close',null)"],
    ["strength score", "coordinator", "select public.casework_score_case($1,'{\"facts\":3,\"documentation\":3,\"timeliness\":3,\"contract_support\":3,\"witnesses\":2}'::jsonb,gen_random_uuid())"],
    ["steward note", "steward", "select public.steward_add_case_note($1,'Steward note',current_date)"],
  ];

  for (const [label, role, sql] of WRITES) {
    it(`records one entry for the ${role}'s ${label}, with no follow-up call`, async () => {
      const result = await write(w[role], sql, [w.caseId]);
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
      expect(result.entries).toHaveLength(1);
      expect(result.entries[0]).toMatchObject({ ...entryFor(w[role]), actor_role: role });
    });
  }

  it("records a change of the case's assignment", async () => {
    // A save that changes nothing writes nothing; this one hands the case on.
    const assigned = await write(w.coordinator, "select public.assign_member_case($1,$2,$3)", [w.caseId, w.steward.id, w.otherCoordinator.id]);
    expect(assigned, JSON.stringify(assigned)).toMatchObject({ ok: true });
    expect(assigned.entries).toEqual([expect.objectContaining(entryFor(w.coordinator))]);
  });

  it("records case-file confirm, removal and restore by staff", async () => {
    const pending = await caseFile({ confirmed: false });
    // The confirm statement itself (the RPC also needs a clean scan of the
    // stored bytes, which this proof does not run).
    const confirmed = await write(w.coordinator, "update public.member_case_files set confirmed_at = now() where id = $1", [pending], { asOwner: true });
    expect(confirmed.entries).toEqual([expect.objectContaining(entryFor(w.coordinator))]);
    const live = await caseFile();
    const removed = await write(w.coordinator, "select public.request_member_case_file_removal($1,$2)", [live, randomUUID()]);
    expect(removed, JSON.stringify(removed)).toMatchObject({ ok: true });
    expect(removed.entries).toEqual([expect.objectContaining(entryFor(w.coordinator))]);
    const archived = await caseFile({ archived: true });
    const restored = await write(w.coordinator, "select public.restore_member_case_file($1)", [archived]);
    expect(restored, JSON.stringify(restored)).toMatchObject({ ok: true });
    expect(restored.entries).toEqual([expect.objectContaining(entryFor(w.coordinator))]);
  });

  it("records a staff-raised flag and a staff review, and nothing for the timing detector's flag or its notice stamp", async () => {
    const raised = await write(w.coordinator, "select public.casework_flag_retaliation_incident($1,current_date - 3,'Moved off the schedule after the grievance',null)", [w.caseId]);
    expect(raised, JSON.stringify(raised)).toMatchObject({ ok: true });
    expect(raised.entries).toEqual([expect.objectContaining(entryFor(w.coordinator))]);

    const [scope] = (await c.query("select organization_id, chapter_id from public.member_cases where id = $1", [w.caseId])).rows;
    const detectorFlag = randomUUID();
    const detector = await write(w.coordinator, `insert into public.casework_retaliation_flags
      (id, case_id, organization_id, chapter_id, source, source_id, incident_on, ulp_window_days,
       adverse_kind, protected_activity_on, days_between, confidence, prior_discipline_count)
      values ($1, $2, $3, $4, 'timing_detector', gen_random_uuid(), current_date - 2, 180,
       'management_entry', current_date - 9, 7, 'high', 0)`,
    [detectorFlag, w.caseId, scope.organization_id, scope.chapter_id], { asOwner: true });
    expect(detector, JSON.stringify(detector)).toMatchObject({ ok: true });
    expect(detector.entries).toEqual([]);

    await c.query("set local session_replication_role = replica");
    await c.query(`insert into public.casework_retaliation_flags
      (id, case_id, organization_id, chapter_id, source, source_id, incident_on, ulp_window_days,
       adverse_kind, protected_activity_on, days_between, confidence, prior_discipline_count)
      values ($1, $2, $3, $4, 'timing_detector', gen_random_uuid(), current_date - 2, 180,
       'management_entry', current_date - 9, 7, 'high', 0)`,
    [detectorFlag, w.caseId, scope.organization_id, scope.chapter_id]);
    await c.query("set local session_replication_role = origin");
    const stamped = await write(w.coordinator, "update public.casework_retaliation_flags set staff_notified_at = now(), updated_at = now() where id = $1", [detectorFlag], { asOwner: true });
    expect(stamped, JSON.stringify(stamped)).toMatchObject({ ok: true });
    expect(stamped.entries).toEqual([]);

    const reviewed = await write(w.coordinator, "select public.casework_review_retaliation_flag($1,'confirmed','Pattern holds up')", [detectorFlag]);
    expect(reviewed, JSON.stringify(reviewed)).toMatchObject({ ok: true });
    expect(reviewed.entries).toEqual([expect.objectContaining(entryFor(w.coordinator))]);
  });

  it("writes the organization's tenant audit line beside the entry", async () => {
    const result = await write(w.coordinator, "select public.coordinator_add_case_note($1,'Audited note')", [w.caseId], {
      after: async () => {
        await c.query("reset role");
        const rows = (await c.query(`select actor_user_id, metadata from public.organization_audit_events
          where organization_id = $1 and event_type = 'member_access_recorded'`, [w.org.id])).rows;
        await c.query("set local role authenticated");
        return rows;
      },
    });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    expect(result.after).toEqual([{ actor_user_id: w.coordinator.id, metadata: {
      organizationId: w.org.id, userId: w.member.id, action: "updated_case", entityType: "case", entityId: w.caseId,
    } }]);
  });

  it("writes one entry for a write that changes many rows of one case", async () => {
    // A step move writes the case, a transition and its checklist rows.
    const moved = await write(w.coordinator, "select public.casework_advance_step($1,'Intake','Step 1','Filed for review',gen_random_uuid())", [w.caseId]);
    expect(moved, JSON.stringify(moved)).toMatchObject({ ok: true });
    expect(moved.entries).toEqual([expect.objectContaining(entryFor(w.coordinator))]);
  });

  it("leaves no entry for a refused write", async () => {
    const refused = await write(w.coordinator, "select public.coordinator_record_case_outcome($1,'not-an-outcome','Settled')", [w.caseId]);
    expect(refused.ok).toBe(false);
    expect(refused.entries).toEqual([]);
    const stranger = await write(w.coordinator, "select public.coordinator_add_case_note($1,'Missing case')", [randomUUID()]);
    expect(stranger.ok).toBe(false);
    expect(stranger.entries).toEqual([]);
  });

  it("records nothing for a write on one's own case or a write with no signed-in person", async () => {
    const own = await write(w.member, "select public.add_my_case_update($1,'Member update')", [w.caseId]);
    expect(own, JSON.stringify(own)).toMatchObject({ ok: true });
    expect(own.entries).toEqual([]);
    // A coordinator's own case is not an access to another member, whether or
    // not the desk lets them write it.
    const coordinatorsOwn = await newCase(w.coordinator);
    const ownStaff = await write(w.coordinator, "select public.coordinator_add_case_note($1,'Note on my own case')", [coordinatorsOwn]);
    expect(ownStaff.entries).toEqual([]);
    const service = await write(null, "select public.coordinator_add_case_note($1,'Service note')", [w.caseId]);
    expect(service.entries).toEqual([]);
  });

  it("attributes a write to the person who made it, never to the next person in the browser", async () => {
    const byA = await write(w.coordinator, "select public.coordinator_add_case_note($1,'A writes')", [w.caseId], {
      // The next request in the same browser comes from B: B's own follow-up is
      // B's own entry and leaves A's untouched.
      after: async () => {
        await c.query("select set_config('request.jwt.claims', $1, true)", [claims(w.otherCoordinator)]);
        return (await c.query("select public.record_member_access_event($1,$2,'updated_case','case',$3) v", [w.org.id, w.member.id, w.caseId])).rows[0].v;
      },
    });
    expect(byA, JSON.stringify(byA)).toMatchObject({ ok: true, after: { ok: true } });
    // One transaction here, so both share a time: compare without order.
    expect(byA.entries.map((entry) => entry.actor_user_id).sort()).toEqual([w.coordinator.id, w.otherCoordinator.id].sort());
  });

  it("answers a released phone build's follow-up call with the entry the write recorded", async () => {
    const result = await write(w.coordinator, "select public.coordinator_add_case_note($1,'Phone note')", [w.caseId], {
      after: async () => {
        // The write's own entry is already there before the phone's call.
        await c.query("reset role");
        const before = (await c.query("select id from public.member_access_events where subject_user_id = $1 and action = 'updated_case'", [w.member.id])).rows;
        await c.query("set local role authenticated");
        const answer = (await c.query("select public.record_member_access_event($1,$2,'updated_case','case',$3) v", [w.org.id, w.member.id, w.caseId])).rows[0].v;
        return { before, answer };
      },
    });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true, after: { answer: { ok: true, organizationId: w.org.id } } });
    expect(result.after.before).toHaveLength(1);
    expect(result.entries).toHaveLength(1);
    expect(result.after.answer.id).toBe(result.entries[0].id);
    // A viewed_case entry is never folded into an update.
    const viewed = await write(w.coordinator, "select public.record_member_access_event($1,$2,'viewed_case','case',$3) v", [w.org.id, w.member.id, w.caseId]);
    expect(viewed, JSON.stringify(viewed)).toMatchObject({ ok: true });
  });

  // #14679: the note is seeded without triggers, so the undo is the
  // only change in this transaction that can record an entry.
  const seededNote = async (author) => {
    const id = randomUUID();
    await c.query("set local session_replication_role = replica");
    await c.query("insert into public.member_case_updates(id,case_id,user_id,body,author_user_id) values ($1,$2,$3,'Note to undo',$4)",
      [id, w.caseId, w.member.id, author.id]);
    await c.query("set local session_replication_role = origin");
    return id;
  };

  it("records the entry for a learning-period undo of a staff note, once", async () => {
    const noteId = await seededNote(w.coordinator);
    const undo = "select private.learning_undo_case_note('apply', pg_catalog.jsonb_build_object('target_id', $1::text)) v";
    const undone = await write(w.coordinator, undo, [noteId], { asOwner: true });
    expect(undone, JSON.stringify(undone)).toMatchObject({ ok: true });
    expect(undone.entries).toEqual([expect.objectContaining({ ...entryFor(w.coordinator), actor_role: "coordinator" })]);
    // A note already undone changes nothing and records nothing.
    await c.query("update public.member_case_updates set learning_undone_at = now() where id = $1", [noteId]);
    const again = await write(w.coordinator, undo, [noteId], { asOwner: true });
    expect(again, JSON.stringify(again)).toMatchObject({ ok: true });
    expect(again.entries).toEqual([]);
  });

  it("writes the tenant audit line for an organization admin whose profile names no chapter", async () => {
    await c.query("update public.member_profiles set chapter_id = null where id = $1", [w.admin.id]);
    await c.query("delete from public.member_chapter_memberships where user_id = $1", [w.admin.id]);
    const result = await write(w.admin, "select private.record_staff_case_update($1) v", [w.caseId], {
      asOwner: true,
      after: async () => (await c.query(`select actor_user_id, metadata from public.organization_audit_events
        where organization_id = $1 and event_type = 'member_access_recorded'`, [w.org.id])).rows,
    });
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    expect(result.entries).toEqual([expect.objectContaining({ ...entryFor(w.admin), actor_role: "admin" })]);
    expect(result.after).toEqual([{ actor_user_id: w.admin.id, metadata: {
      organizationId: w.org.id, userId: w.member.id, action: "updated_case", entityType: "case", entityId: w.caseId,
    } }]);
  });
});
