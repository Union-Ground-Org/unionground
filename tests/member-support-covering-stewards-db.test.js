// @vitest-environment node
// #13841: actual RPCs, RLS and sealed writes on an owned disposable database.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { protectArguments } from "../api/_lib/sensitiveContent.js";
import { sensitiveKeyring } from "../api/_lib/sensitiveDataCrypto.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

describe.skipIf(!process.env.SUPABASE_DB_URL)("support records belong to members and covering stewards", () => {
  let db, org, foreignOrg, chapter, elsewhere, away, unit, otherUnit, member, steward, uncovered, otherChapter, foreign, mentor;
  let request, contact, checklist, pair, note, goal;
  const officers = {};
  const sessions = new Map();
  const ring = sensitiveKeyring("saas", { SENSITIVE_DATA_KEYS: JSON.stringify({ v1: randomBytes(32).toString("base64") }), SENSITIVE_DATA_ACTIVE_KEY: "v1" });
  const query = (sql, args) => db.query(sql, args);
  async function person(tenant, home, role) {
    const id = randomUUID(), session = randomUUID();
    sessions.set(id, session);
    await query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [tenant, id]);
    await query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, home]);
    await query("update public.member_profiles set chapter_id=$2 where id=$1", [id, home]);
    if (role) await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [tenant, id, role]);
    return id;
  }
  async function as(actor, sql, args = [], claims = {}) {
    await query("savepoint support_read");
    try {
      await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor, role: "authenticated", session_id: sessions.get(actor), aal: "aal2", ...claims })]);
      await query("set local role authenticated");
      const { rows } = await query(sql, args);
      await query("reset role"); await query("release savepoint support_read");
      return rows;
    } catch (error) {
      await query("rollback to savepoint support_read");
      await query("release savepoint support_read");
      throw error;
    }
  }
  const read = async (actor, hat) => (await as(actor, "select public.get_member_support_workspace($1::text) v", [hat]))[0].v;
  const ids = (rows) => rows.map(row => row.id).sort();
  const write = async (actor, operation, args, tenant = org) => {
    const prepared = protectArguments(operation, args, tenant, ring);
    const ticket = (await query("select public.stage_sensitive_write($1,$2,$3,$4) id", [actor, prepared.p_operation, prepared.p_arguments, prepared.p_envelopes])).rows[0].id;
    return as(actor, "select public.write_sensitive_content($1,$2,$3,$4) v", [prepared.p_operation, prepared.p_arguments, prepared.p_envelopes, ticket]);
  };
  const transition = (actor, id, key = randomUUID()) => write(actor, "transition_member_accommodation_request", {
    p_request_id: id, p_status: "under_review", p_staff_note: "", p_idempotency_key: key,
  });
  async function cover(actor, home, assignedUnit) {
    await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [actor, home]);
    await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [actor, home]);
    await scopeFixtureSteward(db, actor, home, assignedUnit);
  }
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "support-cover-proof" });
    await db.connect(); await query("begin");
    org = randomUUID(); foreignOrg = randomUUID();
    chapter = `support-cover-${org}`; elsewhere = `support-other-${org}`; away = `support-foreign-${org}`;
    await query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Support Local'),($2::uuid,$2::text,'Fictional Other Local')", [org, foreignOrg]);
    for (const [home, tenant] of [[chapter, org], [elsewhere, org], [away, foreignOrg]]) {
      await query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9931)", [home, tenant]);
    }
    unit = randomUUID(); otherUnit = randomUUID();
    for (const id of [unit, otherUnit]) await query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1::uuid,$2,$3,$1::text,'unit')", [id, org, chapter]);
    member = await person(org, chapter); mentor = await person(org, chapter);
    steward = await person(org, chapter, "steward"); uncovered = await person(org, chapter, "steward");
    otherChapter = await person(org, elsewhere, "steward"); foreign = await person(foreignOrg, away, "steward");
    await cover(steward, chapter, unit); await cover(uncovered, chapter, otherUnit);
    const quiet = (await query("select id from private.chapter_units where chapter_id=$1 limit 1", [elsewhere])).rows[0].id;
    await cover(otherChapter, elsewhere, quiet);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit, chapter, member]);
    for (const role of ["coordinator", "advisor", "admin", "vp"]) officers[role] = await person(org, chapter, role);
    request = randomUUID(); contact = randomUUID(); checklist = randomUUID(); pair = randomUUID(); note = randomUUID(); goal = randomUUID();
    await write(member, "create_member_accommodation_request", { p_idempotency_key: request, p_request_type: "schedule", p_description: "Private accommodation proof" });
    await query("insert into public.member_hr_contacts(id,organization_id,member_user_id,channel,purpose,note,disposition,occurred_at) values($1,$2,$3,'phone','Private HR purpose','Private HR note','planned',now())", [contact, org, member]);
    await query("insert into public.member_emergency_checklists(id,organization_id,member_user_id,scenario,status,notes,alerted_at) values($1,$2,$3,'unsafe_work','alerted','Private emergency note',now())", [checklist, org, member]);
    await query("insert into public.member_mentorship_pairs(id,organization_id,mentor_user_id,mentee_user_id) values($1,$2,$3,$4)", [pair, org, mentor, member]);
    await query("insert into public.member_mentorship_notes(id,organization_id,pair_id,author_user_id,body) values($1,$2,$3,$4,'Private mentorship note')", [note, org, pair, member]);
    await query("insert into public.member_mentorship_goals(id,organization_id,pair_id,title) values($1,$2,$3,'Private mentorship goal')", [goal, org, pair]);
    // Finish setup with no actor claims; each test uses real caller sessions.
    await query("select set_config('request.jwt.claims','',true)");
  }, 60_000);
  beforeEach(async () => { await query("savepoint support_case"); });
  afterEach(async () => { await query("rollback to savepoint support_case"); });
  afterAll(async () => { if (db) { await query("rollback").catch(() => {}); await db.end(); } });

  const assertNoDetails = (snapshot) => {
    for (const key of ["accommodations", "hrContacts", "emergencyChecklists", "mentorshipPairs"]) expect(snapshot[key], key).toEqual([]);
    for (const text of [request, contact, checklist, pair, note, goal, "Private HR", "Private mentorship", "Private emergency"]) expect(JSON.stringify(snapshot)).not.toContain(text);
  };
  it.each(["coordinator", "advisor", "admin", "vp"])("returns protected totals rather than detail to %s", async role => {
    const snapshot = await read(officers[role], role);
    assertNoDetails(snapshot);
    expect(snapshot.supportAccess.mode).toBe("totals");
    expect(snapshot.supportSummary).toMatchObject({ floor: 25, accommodations: null, hrContacts: null, emergencyAlerts: null });
    expect(snapshot.accommodationSummary.open).toBeNull();
  });
  it("denies another unit, chapter and tenant in the worn-hat read", async () => {
    for (const actor of [uncovered, otherChapter, foreign]) assertNoDetails(await read(actor, "steward"));
  });
  it("allows the member and their unit's steward, while the Member hat keeps only its owner's rows", async () => {
    for (const [actor, hat] of [[member, "member"], [steward, "steward"]]) {
      const snapshot = await read(actor, hat);
      expect(ids(snapshot.accommodations)).toEqual([request]); expect(ids(snapshot.hrContacts)).toEqual([contact]);
      expect(ids(snapshot.emergencyChecklists)).toEqual([checklist]); expect(ids(snapshot.mentorshipPairs)).toEqual([pair]);
    }
    assertNoDetails(await read(steward, "member"));
  });
  it("closes the legacy no-hat read to other members' records", async () => {
    for (const actor of [officers.admin, uncovered, steward]) assertNoDetails((await as(actor, "select public.get_member_support_workspace() v"))[0].v);
  });
  it("rebuilds Steward details, counts and both directories together when coverage moves", async () => {
    const otherRequest = randomUUID();
    await write(mentor, "create_member_accommodation_request", {
      p_idempotency_key: otherRequest, p_request_type: "schedule", p_description: "Other unit request",
    });
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [otherUnit, chapter, mentor]);
    await write(steward, "transition_member_accommodation_request", {
      p_request_id: request, p_status: "approved", p_staff_note: "", p_idempotency_key: randomUUID(),
    });
    const before = await read(steward, "steward");
    expect(before.hrTargets).toEqual([member]);
    expect(before.accommodations).toMatchObject([{ id: request, canReview: true }]);
    expect(before.accommodationSummary).toEqual({ total: 1, open: 0, approved: 1, denied: 0, withdrawn: 0 });
    await query("update private.chapter_role_scopes set unit_id=$2 where user_id=$1 and chapter_id=$3 and role='steward'", [steward, otherUnit, chapter]);
    const after = await read(steward, "steward");
    expect(after.hrTargets).toEqual([mentor]);
    expect(after.mentorshipDirectory.map(row => row.userId).sort()).toEqual([steward, mentor].sort());
    expect(after.accommodations).toMatchObject([{ id: otherRequest, canReview: true }]);
    expect(after.accommodationSummary).toEqual({ total: 1, open: 1, approved: 0, denied: 0, withdrawn: 0 });
    // Covering the mentor does not authorize the mentee's notes.
    for (const key of ["hrContacts", "emergencyChecklists", "mentorshipPairs"]) expect(after[key]).toEqual([]);
  });
  it("keeps an actual chapter steward's coverage without requiring an organization-wide role", async () => {
    await query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='steward'", [org, steward]);
    expect(ids((await read(steward, "steward")).accommodations)).toEqual([request]);
    await transition(steward, request);
  });
  it("lets a chapter-only covering steward save a sealed denial reason (#14011)", async () => {
    await query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='steward'", [org, steward]);
    const denied = await write(steward, "transition_member_accommodation_request", {
      p_request_id: request, p_status: "denied", p_staff_note: "The schedule change is not available this quarter.", p_idempotency_key: randomUUID(),
    });
    expect(denied[0].v).toMatchObject({ id: request, status: "denied" });
    const sealed = (await query("select staff_note, encrypted_content ? 'staff_note' sealed from public.member_accommodation_requests where id=$1", [request])).rows[0];
    expect(sealed).toMatchObject({ staff_note: "[encrypted]", sealed: true });
    const history = (await as(member, "select public.list_member_accommodation_history($1) v", [request]))[0].v;
    expect(history.at(-1)).toMatchObject({ toStatus: "denied", hasReason: true });
    // A steward who does not cover the member still cannot write a reason.
    await expect(write(uncovered, "transition_member_accommodation_request", {
      p_request_id: request, p_status: "under_review", p_staff_note: "Uncovered note", p_idempotency_key: randomUUID(),
    })).rejects.toBeDefined();
  });
  it("checks the #14122 history and sealed reason matrix on the same request", async () => {
    await query("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='steward'", [org, steward]);
    await write(steward, "transition_member_accommodation_request", {
      p_request_id: request, p_status: "denied", p_staff_note: "Synthetic earlier reason.", p_idempotency_key: randomUUID(),
    });
    await write(steward, "transition_member_accommodation_request", {
      p_request_id: request, p_status: "approved", p_staff_note: "Synthetic current reason.", p_idempotency_key: randomUUID(),
    });
    const stored = (await query("select id::text as id, reason_envelope from private.member_accommodation_status_history where request_id=$1 order by position", [request])).rows;
    expect(stored).toHaveLength(2);
    const history = "list_member_accommodation_history", reasons = "list_member_accommodation_history_reasons";
    const inspect = async (actor, rpc) => {
      try {
        const reply = (await as(actor, "select public." + rpc + "($1) v", [request]))[0].v;
        const ids = reply.map(row => row.id);
        const linked = ids.length === stored.length && stored.every((r, i) => ids[i] === r.id);
        if (rpc === history) return linked && reply.every(row => row.hasReason && !row.envelope && !row.reason) ? "metadata" : "bad-metadata";
        return linked && reply.every((row, i) => row.envelope && row.envelope.record === request && row.envelope.dataVersion === stored[i].reason_envelope.dataVersion && JSON.stringify(row.envelope) === JSON.stringify(stored[i].reason_envelope) && !row.reason) ? "sealed" : "bad-envelope";
      } catch (err) { return err.code ?? "unexpected-error"; }
    };
    const matrix = {};
    for (const [label, actor] of Object.entries({ owner: member, chapterOnly: steward, otherMember: mentor, ...officers, wrongUnit: uncovered, wrongChapter: otherChapter, wrongOrg: foreign })) {
      matrix[label] = [await inspect(actor, history), await inspect(actor, reasons)];
      expect.soft(matrix[label], label).toEqual(actor === member || actor === steward ? ["metadata", "sealed"] : ["22023", "22023"]);
    }
    await query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [sessions.get(member), member]);
    matrix.pinOwner = [await inspect(member, history), await inspect(member, reasons)];
    expect.soft(matrix.pinOwner, "PIN-restricted owner").toEqual(["42501", "22023"]);
    await query("delete from private.member_pin_sessions where session_id=$1", [sessions.get(member)]);
    await query("update private.chapter_role_scopes set unit_id=$2 where user_id=$1 and chapter_id=$3 and role='steward'", [steward, otherUnit, chapter]);
    matrix.coverageRemoved = [await inspect(steward, history), await inspect(steward, reasons)];
    expect.soft(matrix.coverageRemoved, "coverage removed").toEqual(["22023", "22023"]);
    for (const rpc of [history, reasons]) {
      const sig = "public." + rpc + "(uuid)";
      const acl = (await query(`select has_function_privilege('anon',$1,'execute') as anon,
        has_function_privilege('authenticated',$1,'execute') as signed,
        has_function_privilege('service_role',$1,'execute') as service,
        exists(select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          where p.oid=to_regprocedure($1) and a.grantee=0 and a.privilege_type='EXECUTE') as everyone`, [sig])).rows[0];
      expect(acl).toEqual({ anon: false, signed: true, service: false, everyone: false });
      await query("savepoint anon_14122");
      await query("set local role anon");
      await expect(query("select public." + rpc + "($1)", [request])).rejects.toMatchObject({ code: "42501" });
      await query("rollback to savepoint anon_14122");
    }
  });
  it.each(["unit", "chapter", "organization"])("keeps both history answers unchanged across a populated neighbour %s (#14122)", async boundary => {
    await write(steward, "transition_member_accommodation_request", {
      p_request_id: request, p_status: "denied", p_staff_note: "Synthetic own reason.", p_idempotency_key: randomUUID(),
    });
    const calls = ["select public.list_member_accommodation_history($1) v", "select public.list_member_accommodation_history_reasons($1) v"];
    const before = [];
    for (const actor of [member, steward]) {
      for (const sql of calls) {
        const reply = (await as(actor, sql, [request]))[0].v;
        expect(reply).toHaveLength(1);
        before.push(JSON.stringify(reply));
      }
    }
    await query("select set_config('request.jwt.claims','',true)");
    const adjacent = boundary === "unit" ? uncovered : boundary === "chapter" ? otherChapter : foreign;
    const tenant = boundary === "organization" ? foreignOrg : org;
    const home = boundary === "unit" ? chapter : boundary === "chapter" ? elsewhere : away;
    const assigned = boundary === "unit" ? otherUnit : (await query("select id from private.chapter_units where chapter_id=$1 order by is_default desc,id limit 1", [home])).rows[0].id;
    if (boundary === "organization") await cover(adjacent, home, assigned);
    const neighbour = await person(tenant, home), neighbourRequest = randomUUID();
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [assigned, home, neighbour]);
    await write(neighbour, "create_member_accommodation_request", {
      p_idempotency_key: neighbourRequest, p_request_type: "schedule", p_description: "Synthetic neighbour request.",
    }, tenant);
    await write(adjacent, "transition_member_accommodation_request", {
      p_request_id: neighbourRequest, p_status: "denied", p_staff_note: "Synthetic neighbour reason.", p_idempotency_key: randomUUID(),
    }, tenant);
    let index = 0;
    for (const actor of [member, steward]) {
      for (const sql of calls) {
        expect(JSON.stringify((await as(actor, sql, [request]))[0].v) === before[index++]).toBe(true);
        await expect(as(actor, sql, [neighbourRequest])).rejects.toMatchObject({ code: "22023" });
      }
    }
    for (const sql of calls) {
      expect((await as(neighbour, sql, [neighbourRequest]))[0].v).toHaveLength(1);
      await expect(as(adjacent, sql, [request])).rejects.toMatchObject({ code: "22023" });
    }
  });
  it("enforces coverage on direct tables, including ciphertext and mentorship children", async () => {
    for (const [table, id] of [["member_accommodation_requests", request], ["member_hr_contacts", contact], ["member_emergency_checklists", checklist], ["member_mentorship_pairs", pair], ["member_mentorship_notes", note], ["member_mentorship_goals", goal]]) {
      for (const actor of [officers.admin, officers.coordinator, officers.advisor, officers.vp, uncovered, otherChapter, foreign]) expect(await as(actor, `select * from public.${table} where id=$1`, [id]), table).toEqual([]);
      for (const actor of [member, steward]) expect(await as(actor, `select id from public.${table} where id=$1`, [id]), table).toEqual([{ id }]);
    }
  });
  it("keeps a member's support events from staff who do not cover them", async () => {
    const sql = "select id from public.member_support_events where member_user_id=$1";
    for (const actor of [officers.admin, officers.coordinator, officers.advisor, officers.vp, uncovered, otherChapter, foreign]) expect(await as(actor, sql, [member])).toEqual([]);
    expect((await as(steward, sql, [member])).length).toBeGreaterThan(0);
  });
  it("allows only a covering steward to record an outcome and read its history", async () => {
    for (const actor of [officers.admin, uncovered, otherChapter, foreign, member]) await expect(transition(actor, request)).rejects.toBeDefined();
    await transition(steward, request);
    expect((await as(member, "select public.list_member_accommodation_history($1) v", [request]))[0].v).toHaveLength(1);
    for (const actor of [officers.admin, uncovered, otherChapter, foreign]) await expect(as(actor, "select public.list_member_accommodation_history($1)", [request])).rejects.toBeDefined();
  });
  it("refuses a missing status before any replay, even after coverage moves (#14011)", async () => {
    const key = randomUUID(); await transition(steward, request, key);
    await query("update private.chapter_role_scopes set unit_id=$2 where user_id=$1 and chapter_id=$3 and role='steward'", [steward, otherUnit, chapter]);
    await expect(as(steward, "select public.transition_member_accommodation_request($1,null,'',$2) v", [request, key])).rejects.toBeDefined();
  });
  it("needs the staff second factor in the caller's current session, not a key session elsewhere (#14011)", async () => {
    await query("delete from public.org_security_policy where organization_id=$1", [org]);
    await query("insert into public.org_security_policy(id,organization_id,require_staff_mfa,require_member_mfa) values(true,$1,true,false)", [org]);
    await query("update private.verified_key_policy set enabled=true, allow_staff=true, credential_eligibility='non_backup' where singleton");
    await query("delete from auth.mfa_factors where user_id=$1", [steward]);
    const keySession = randomUUID(), passwordSession = randomUUID();
    const hex = () => randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
    for (const id of [keySession, passwordSession]) await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal1',clock_timestamp(),clock_timestamp())", [id, steward]);
    await query("insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values($1,$2,'passkey',now(),now())", [randomUUID(), keySession]);
    await query("insert into private.verified_key_sessions(session_id,user_id,challenge_sha256,assertion_sha256,backup_eligible,backed_up) values($1,$2,$3,$4,false,false)", [keySession, steward, hex(), hex()]);
    const password = { aal: "aal1", session_id: passwordSession };
    // The key session itself still reads and acts as the covering steward.
    expect(await as(steward, "select id from public.member_hr_contacts where id=$1", [contact], { aal: "aal2", session_id: keySession, ug_key_uv: true })).toEqual([{ id: contact }]);
    // A password session on the same account does not borrow that assurance.
    for (const [table, id] of [["member_hr_contacts", contact], ["member_accommodation_requests", request], ["member_emergency_checklists", checklist], ["member_mentorship_notes", note]]) {
      expect(await as(steward, `select id from public.${table} where id=$1`, [id], password), table).toEqual([]);
    }
    await expect(as(steward, "select public.resolve_member_emergency_checklist($1,$2) v", [checklist, randomUUID()], password)).rejects.toBeDefined();
  });
  it("rechecks coverage before replaying an earlier transition", async () => {
    const key = randomUUID(); await transition(steward, request, key);
    await query("update private.chapter_role_scopes set unit_id=$2 where user_id=$1 and chapter_id=$3 and role='steward'", [steward, otherUnit, chapter]);
    await expect(transition(steward, request, key)).rejects.toBeDefined();
  });
  it("limits the Steward hat's member roster to the caller and the members they cover (#13948)", async () => {
    const roster = async (actor, hat) => (await read(actor, hat)).mentorshipDirectory.map(row => row.userId).sort();
    expect(await roster(steward, "steward")).toEqual([steward, member].sort());
    for (const [actor, own] of [[uncovered, uncovered], [otherChapter, otherChapter], [foreign, foreign]]) {
      expect(await roster(actor, "steward")).toEqual([own]);
      expect(JSON.stringify(await read(actor, "steward"))).not.toContain(member);
    }
    // Chapter-only: no organization grant, the same scope.
    await query("delete from public.organization_role_grants where organization_id=$1 and user_id in ($2,$3) and role='steward'", [org, steward, uncovered]);
    expect((await read(steward, "steward")).staff).toBe(true);
    expect(await roster(steward, "steward")).toEqual([steward, member].sort());
    expect((await read(uncovered, "steward")).staff).toBe(true);
    expect(await roster(uncovered, "steward")).toEqual([uncovered]);
    // Coverage moving away takes the member out at once.
    await query("update private.chapter_role_scopes set unit_id=$2 where user_id=$1 and chapter_id=$3 and role='steward'", [steward, otherUnit, chapter]);
    expect(await roster(steward, "steward")).toEqual([steward]);
    // Wrong hats: the Member hat and a hat not held read no roster.
    for (const [actor, hat] of [[steward, "member"], [member, "steward"], [steward, "admin"], [mentor, "coordinator"]]) {
      expect(await roster(actor, hat)).toEqual([]);
    }
    // A held higher hat keeps the roster that pairing and onboarding setup use.
    expect(await roster(officers.admin, "admin")).toEqual(expect.arrayContaining([member, mentor, steward, uncovered, otherChapter]));
    expect(await roster(officers.admin, "admin")).not.toContain(foreign);
  });
  it("says when no steward covers the member without exposing a roster", async () => {
    expect((await read(member, "member")).supportAccess.hasCoveringSteward).toBe(true);
    await query("update private.chapter_role_scopes set unit_id=$2 where user_id=$1 and chapter_id=$3 and role='steward'", [steward, otherUnit, chapter]);
    const snapshot = await read(member, "member");
    expect(snapshot.supportAccess).toMatchObject({ mode: "member", hasCoveringSteward: false });
    expect(snapshot.mentorshipDirectory).toEqual([]);
  });
  it("counts distinct people for the floor, not many records belonging to one person", async () => {
    for (let i = 0; i < 25; i++) await query("insert into public.member_hr_contacts(id,organization_id,member_user_id,channel,purpose,disposition,occurred_at) values(gen_random_uuid(),$1,$2,'phone','Repeated contact','planned',now())", [org, member]);
    expect((await read(officers.admin, "admin")).supportSummary.hrContacts).toBeNull();
    for (let i = 0; i < 24; i++) {
      const owner = await person(org, chapter);
      await query("insert into public.member_hr_contacts(id,organization_id,member_user_id,channel,purpose,disposition,occurred_at) values(gen_random_uuid(),$1,$2,'phone','Contact','planned',now())", [org, owner]);
      if (i === 22) expect((await read(officers.admin, "admin")).supportSummary.hrContacts).toBeNull();
    }
    expect((await read(officers.admin, "admin")).supportSummary.hrContacts).toBe(50);
  });
});
