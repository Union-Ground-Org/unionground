// @vitest-environment node
// BUG-UNIONGROUND-OPEN-EMERGENCY-ALERT-STAYS-WITH-THE-STEWARDS-OF-ITS-UNION-20261224
// (#16029): an open emergency alert — and the other Member support records that
// name their union (accommodations, HR contacts, mentorship, support events) —
// stays with the Stewards who cover the member in that record's own union,
// whichever union the member currently has open. A Steward who was told of an
// emergency alert keeps it until it is resolved, also when the member switches
// chapters inside the same union or leaves the union; if the member leaves and
// no eligible notified Steward remains, active Stewards of the alert's chapter
// (or else any active assigned Steward of the union) still see and resolve it.
// No Steward of another union ever sees or resolves it. Every refusal explains
// why without leaking foreign-union or uncovered records.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { protectArguments } from "../api/_lib/sensitiveContent.js";
import { sensitiveKeyring } from "../api/_lib/sensitiveDataCrypto.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

describe.skipIf(!process.env.SUPABASE_DB_URL)("open emergency alert stays with the Stewards of its own union (#16029)", () => {
  let db;
  const sessions = new Map();
  const ring = sensitiveKeyring("saas", {
    SENSITIVE_DATA_KEYS: JSON.stringify({ v1: randomBytes(32).toString("base64") }),
    SENSITIVE_DATA_ACTIVE_KEY: "v1",
  });

  const query = (sql, args = []) => db.query(sql, args);

  async function as(actor, sql, args = [], claims = {}) {
    await query("savepoint alert_union_call");
    try {
      await query("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ sub: actor, role: "authenticated", session_id: sessions.get(actor), aal: "aal2", ...claims }),
      ]);
      await query("set local role authenticated");
      const { rows } = await query(sql, args);
      await query("reset role");
      await query("release savepoint alert_union_call");
      return rows;
    } catch (error) {
      await query("rollback to savepoint alert_union_call");
      await query("release savepoint alert_union_call");
      throw error;
    }
  }

  async function attempt(actor, sql, args = [], claims = {}) {
    try {
      const rows = await as(actor, sql, args, claims);
      return { ok: true, rows };
    } catch (error) {
      return { ok: false, code: error.code, message: error.message, detail: error.detail ?? null };
    }
  }

  const workspace = async (actor, hat = "steward", claims = {}) =>
    (await as(actor, "select public.get_member_support_workspace($1::text) v", [hat], claims))[0].v;

  const directAlertIds = async (actor, orgId, claims = {}) =>
    (await as(actor, "select id from public.member_emergency_checklists where organization_id = $1 and status = 'alerted' order by id", [orgId], claims))
      .map((row) => row.id);

  const resolveAlert = (actor, checklistId, claims = {}) =>
    attempt(actor, "select public.resolve_member_emergency_checklist($1,$2) v", [checklistId, randomUUID()], claims);

  const sendAlert = (actor, scenario = "disciplinary_meeting", notes = "Meeting started right now.") =>
    as(actor, "select public.alert_member_emergency_steward($1, array[0,1], $2, $3) v", [scenario, notes, randomUUID()]);

  const sealedWrite = async (actor, operation, args, tenantId) => {
    const prepared = protectArguments(operation, args, tenantId, ring);
    const ticket = (await query(
      "select public.stage_sensitive_write($1,$2,$3,$4) id",
      [actor, prepared.p_operation, prepared.p_arguments, prepared.p_envelopes],
    )).rows[0].id;
    return as(actor, "select public.write_sensitive_content($1,$2,$3,$4) v", [
      prepared.p_operation, prepared.p_arguments, prepared.p_envelopes, ticket,
    ]);
  };

  async function makeOrg(label) {
    const id = randomUUID();
    const creator = randomUUID();
    await query("insert into auth.users(id,email) values($1,$2)", [creator, `${label}-${id.slice(0, 8)}@example.invalid`]);
    await query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$3,$4)", [id, `${label}-${id.slice(0, 8)}`, `Fictional ${label} Local`, creator]);
    const ch1 = `${label}-ch1-${id.slice(0, 8)}`;
    const ch2 = `${label}-ch2-${id.slice(0, 8)}`;
    for (const ch of [ch1, ch2]) {
      await query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9941)", [ch, id]);
    }
    const unit1 = randomUUID();
    const unit2 = randomUUID();
    for (const unit of [unit1, unit2]) {
      await query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1,$2,$3,$4,'unit')", [unit, id, ch1, `Unit-${unit.slice(0, 6)}`]);
    }
    return { id, ch1, ch2, unit1, unit2 };
  }

  async function makePerson(orgId, chapterId, { role = null, secondFactor = true } = {}) {
    const id = randomUUID();
    const session = randomUUID();
    sessions.set(id, session);
    await query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
    await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
    if (secondFactor) {
      await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    }
    await query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [orgId, id]);
    await query("insert into public.member_chapter_memberships(user_id,chapter_id,status,last_selected_at) values($1,$2,'active',now())", [id, chapterId]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [id, chapterId]);
    if (role) {
      await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [orgId, id, role]);
    }
    return id;
  }

  async function joinChapter(userId, orgId, chapterId) {
    await query(
      "insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict (organization_id, user_id) do update set status = 'active', revoked_at = null",
      [orgId, userId],
    );
    await query(
      "insert into public.member_chapter_memberships(user_id,chapter_id,status,last_selected_at) values($1,$2,'active',now()) on conflict (user_id, chapter_id) do update set status = 'active', revoked_at = null",
      [userId, chapterId],
    );
  }

  async function openChapter(userId, chapterId) {
    await query("update public.member_chapter_memberships set last_selected_at = clock_timestamp() where user_id = $1 and chapter_id = $2", [userId, chapterId]);
    await query("update public.member_profiles set chapter_id = $2 where id = $1", [userId, chapterId]);
  }

  async function makeWholeChapterSteward(userId, chapterId) {
    await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2) on conflict do nothing", [userId, chapterId]);
    await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2) on conflict do nothing", [userId, chapterId]);
  }

  async function makeUnitSteward(userId, orgId, chapterId, unitId) {
    await query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'steward') on conflict do nothing", [orgId, userId]);
    await makeWholeChapterSteward(userId, chapterId);
    await scopeFixtureSteward(db, userId, chapterId, unitId);
  }

  let unionA, unionB;
  let member, mentorA, mentorB;
  let aWhole1, aUnit1, aOtherUnit1, aWhole2, aUnassignedSteward;
  let bWhole1, bUnit1, bOtherUnit1, bWhole2;
  let dualSteward;
  const aOfficers = {};
  const bOfficers = {};

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "emergency-alert-own-union-proof" });
    await db.connect();
    await query("begin");
    await query("set local statement_timeout='120s'");
    await query("set local lock_timeout='15s'");

    unionA = await makeOrg("alpha");
    unionB = await makeOrg("beta");

    // Member belongs to BOTH Union A (ch1 unit1, plus ch2) and Union B (ch1 unit1, plus ch2).
    member = await makePerson(unionA.id, unionA.ch1);
    await joinChapter(member, unionA.id, unionA.ch2);
    await joinChapter(member, unionB.id, unionB.ch1);
    await joinChapter(member, unionB.id, unionB.ch2);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unionA.unit1, unionA.ch1, member]);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unionB.unit1, unionB.ch1, member]);

    mentorA = await makePerson(unionA.id, unionA.ch1);
    mentorB = await makePerson(unionB.id, unionB.ch1);

    // Union A Stewards
    aWhole1 = await makePerson(unionA.id, unionA.ch1);
    await makeWholeChapterSteward(aWhole1, unionA.ch1);

    aUnit1 = await makePerson(unionA.id, unionA.ch1);
    await makeUnitSteward(aUnit1, unionA.id, unionA.ch1, unionA.unit1);

    aOtherUnit1 = await makePerson(unionA.id, unionA.ch1);
    await makeUnitSteward(aOtherUnit1, unionA.id, unionA.ch1, unionA.unit2);

    aWhole2 = await makePerson(unionA.id, unionA.ch2);
    await makeWholeChapterSteward(aWhole2, unionA.ch2);

    aUnassignedSteward = await makePerson(unionA.id, unionA.ch1, { role: "steward" });

    // Union B Stewards
    bWhole1 = await makePerson(unionB.id, unionB.ch1);
    await makeWholeChapterSteward(bWhole1, unionB.ch1);

    bUnit1 = await makePerson(unionB.id, unionB.ch1);
    await makeUnitSteward(bUnit1, unionB.id, unionB.ch1, unionB.unit1);

    bOtherUnit1 = await makePerson(unionB.id, unionB.ch1);
    await makeUnitSteward(bOtherUnit1, unionB.id, unionB.ch1, unionB.unit2);

    bWhole2 = await makePerson(unionB.id, unionB.ch2);
    await makeWholeChapterSteward(bWhole2, unionB.ch2);

    // Dual-union Steward: covers ch1 in Union A AND ch1 in Union B.
    dualSteward = await makePerson(unionA.id, unionA.ch1);
    await makeWholeChapterSteward(dualSteward, unionA.ch1);
    await joinChapter(dualSteward, unionB.id, unionB.ch1);
    await makeWholeChapterSteward(dualSteward, unionB.ch1);

    // All non-steward staff roles in both unions.
    for (const role of ["coordinator", "advisor", "admin", "vp"]) {
      aOfficers[role] = await makePerson(unionA.id, unionA.ch1, { role });
      bOfficers[role] = await makePerson(unionB.id, unionB.ch1, { role });
    }

    await openChapter(member, unionA.ch1);
    await query("select set_config('request.jwt.claims','',true)");
  }, 120_000);

  beforeEach(async () => { await query("savepoint alert_union_case"); });
  afterEach(async () => { await query("rollback to savepoint alert_union_case"); });
  afterAll(async () => { await query("rollback").catch(() => {}); await db?.end(); });

  it.each([
    ["A->B", () => ({ own: unionA, other: unionB, ownWhole: aWhole1, ownUnit: aUnit1, ownUncovered: aOtherUnit1, otherWhole: bWhole1, otherUnit: bUnit1, ownOfficers: aOfficers, otherOfficers: bOfficers })],
    ["B->A", () => ({ own: unionB, other: unionA, ownWhole: bWhole1, ownUnit: bUnit1, ownUncovered: bOtherUnit1, otherWhole: aWhole1, otherUnit: aUnit1, ownOfficers: bOfficers, otherOfficers: aOfficers })],
  ])("keeps an open alert with its own union Stewards and blocks the other union (%s)", async (_dir, getCtx) => {
    const ctx = getCtx();
    await openChapter(member, ctx.own.ch1);
    const sent = (await sendAlert(member, "disciplinary_meeting", "Urgent union meeting."))[0].v;
    expect(sent.status).toBe("alerted");
    expect(sent.stewardsNotified).toBeGreaterThanOrEqual(2);
    const alertId = sent.id;

    // Member switches to the OTHER union.
    await openChapter(member, ctx.other.ch1);

    // Both covering Stewards in the alert's own union still see it (workspace + direct RLS).
    for (const steward of [ctx.ownWhole, ctx.ownUnit]) {
      const ws = await workspace(steward, "steward");
      expect(ws.emergencyChecklists.map((row) => row.id)).toContain(alertId);
      expect(await directAlertIds(steward, ctx.own.id)).toContain(alertId);
    }

    // Uncovered Steward in the own union and Stewards in the other union see nothing and cannot resolve.
    for (const [actor, orgId] of [
      [ctx.ownUncovered, ctx.own.id],
      [ctx.otherWhole, ctx.other.id],
      [ctx.otherUnit, ctx.other.id],
    ]) {
      expect((await workspace(actor, "steward")).emergencyChecklists).toEqual([]);
      expect(await directAlertIds(actor, orgId)).toEqual([]);
      const refused = await resolveAlert(actor, alertId);
      expect(refused).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_not_in_coverage" });
    }

    // Dual-union Steward sees and can resolve ONLY while the alert's own union is open.
    await openChapter(dualSteward, ctx.other.ch1);
    expect((await workspace(dualSteward, "steward")).emergencyChecklists).toEqual([]);
    expect(await directAlertIds(dualSteward, ctx.other.id)).toEqual([]);
    expect(await resolveAlert(dualSteward, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_not_in_coverage" });

    await openChapter(dualSteward, ctx.own.ch1);
    expect((await workspace(dualSteward, "steward")).emergencyChecklists.map((row) => row.id)).toContain(alertId);
    expect(await directAlertIds(dualSteward, ctx.own.id)).toContain(alertId);

    // Every non-steward staff role in both unions gets totals only and is refused resolution with steward_required.
    for (const [role, actor] of [...Object.entries(ctx.ownOfficers), ...Object.entries(ctx.otherOfficers)]) {
      const ws = await workspace(actor, role);
      expect(ws.supportAccess.mode).toBe("totals");
      expect(ws.emergencyChecklists).toEqual([]);
      expect(await resolveAlert(actor, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_steward_required" });
    }

    // Covering Steward of the alert's own union resolves it while the member still has the other union open.
    const resolved = await resolveAlert(ctx.ownWhole, alertId);
    expect(resolved.ok, resolved.message).toBe(true);
    expect(resolved.rows[0].v).toMatchObject({ id: alertId, status: "resolved" });

    // Second Steward who was notified gets 'emergency_alert_already_resolved', while foreign Steward gets 'not_in_coverage' (zero leak).
    expect(await resolveAlert(ctx.ownUnit, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_already_resolved" });
    expect(await resolveAlert(ctx.otherWhole, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_not_in_coverage" });
    expect(await directAlertIds(ctx.ownWhole, ctx.own.id)).toEqual([]);
  });

  it("keeps an open alert with every Steward who was told when the member switches chapters inside the same union", async () => {
    await openChapter(member, unionA.ch1);
    const sent = (await sendAlert(member, "unsafe_work", "Hazard in Chapter 1."))[0].v;
    const alertId = sent.id;

    // Member switches to Chapter 2 of the SAME union (Union A).
    await openChapter(member, unionA.ch2);

    // Whole-chapter Steward of Chapter 1 (who was told) KEEPS it and can resolve it.
    // Unit Steward of Chapter 1 keeps it; whole-chapter Steward of Chapter 2 also sees it.
    for (const steward of [aWhole1, aUnit1, aWhole2]) {
      expect((await workspace(steward, "steward")).emergencyChecklists.map((row) => row.id)).toContain(alertId);
      expect(await directAlertIds(steward, unionA.id)).toContain(alertId);
    }

    // Uncovered unit Steward of Chapter 1 (NOT told) and Union B Steward still see nothing.
    expect((await workspace(aOtherUnit1, "steward")).emergencyChecklists).toEqual([]);
    expect(await directAlertIds(aOtherUnit1, unionA.id)).toEqual([]);
    expect(await resolveAlert(aOtherUnit1, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_not_in_coverage" });
    expect(await resolveAlert(bWhole1, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_not_in_coverage" });

    // Whole-chapter Steward of Chapter 1 resolves the alert after the chapter switch.
    const resolved = await resolveAlert(aWhole1, alertId);
    expect(resolved.ok, resolved.message).toBe(true);
    expect(resolved.rows[0].v).toMatchObject({ id: alertId, status: "resolved" });

    // After resolution, Chapter 1 Steward gets already_resolved and the alert leaves the open list.
    expect(await resolveAlert(aWhole1, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_already_resolved" });
    expect(await directAlertIds(aWhole1, unionA.id)).toEqual([]);
  });

  it("keeps accommodations, HR contacts, mentorship and support events with their own union when the member opens another union", async () => {
    await openChapter(member, unionA.ch1);
    const reqId = randomUUID();
    const hrId = randomUUID();
    const pairId = randomUUID();
    const noteId = randomUUID();
    const goalId = randomUUID();

    await sealedWrite(member, "create_member_accommodation_request", {
      p_idempotency_key: reqId,
      p_request_type: "schedule",
      p_description: "Union A private accommodation.",
    }, unionA.id);
    await query(
      "insert into public.member_hr_contacts(id,organization_id,member_user_id,channel,purpose,note,disposition,occurred_at) values($1,$2,$3,'phone','Union A HR','Private HR note','planned',now())",
      [hrId, unionA.id, member],
    );
    await query(
      "insert into public.member_mentorship_pairs(id,organization_id,mentor_user_id,mentee_user_id) values($1,$2,$3,$4)",
      [pairId, unionA.id, mentorA, member],
    );
    await query(
      "insert into public.member_mentorship_notes(id,organization_id,pair_id,author_user_id,body) values($1,$2,$3,$4,'Union A mentorship note')",
      [noteId, unionA.id, pairId, mentorA],
    );
    await query(
      "insert into public.member_mentorship_goals(id,organization_id,pair_id,title) values($1,$2,$3,'Union A goal')",
      [goalId, unionA.id, pairId],
    );

    // Member opens Union B!
    await openChapter(member, unionB.ch1);

    // Union A covering Steward STILL reads every Union A Member support row (workspace + direct RLS + history + transitions + HR write + mentorship write).
    const wsA = await workspace(aUnit1, "steward");
    expect(wsA.accommodations.map((r) => r.id)).toContain(reqId);
    expect(wsA.hrContacts.map((r) => r.id)).toContain(hrId);
    expect(wsA.mentorshipPairs.map((r) => r.id)).toContain(pairId);
    expect(wsA.hrTargets).toContain(member);

    for (const [table, id] of [
      ["member_accommodation_requests", reqId],
      ["member_hr_contacts", hrId],
      ["member_mentorship_pairs", pairId],
      ["member_mentorship_notes", noteId],
      ["member_mentorship_goals", goalId],
    ]) {
      expect(await as(aUnit1, `select id from public.${table} where id = $1`, [id]), `Union A ${table}`).toEqual([{ id }]);
      expect(await as(bUnit1, `select id from public.${table} where id = $1`, [id]), `Union B ${table}`).toEqual([]);
    }

    // Union A Steward can transition the accommodation (with sealed denial reason), read history/reasons, record HR contact, and add mentorship note while member has Union B open.
    const denied = await sealedWrite(aUnit1, "transition_member_accommodation_request", {
      p_request_id: reqId,
      p_status: "denied",
      p_staff_note: "Schedule cannot change this week.",
      p_idempotency_key: randomUUID(),
    }, unionA.id);
    expect(denied[0].v).toMatchObject({ id: reqId, status: "denied" });
    expect((await as(aUnit1, "select public.list_member_accommodation_history($1) v", [reqId]))[0].v).toHaveLength(1);
    expect((await as(aUnit1, "select public.list_member_accommodation_history_reasons($1) v", [reqId]))[0].v).toHaveLength(1);

    const newHr = (await as(aUnit1, "select public.record_member_hr_contact($1,'email','Follow-up','reached','Called HR',now(),null,$2) v", [member, randomUUID()]))[0].v;
    expect(newHr.id).toBeTruthy();
    const newNote = (await as(aUnit1, "select public.add_member_mentorship_note($1,'Checked in',$2) v", [pairId, randomUUID()]))[0].v;
    expect(newNote.id).toBeTruthy();

    // Union B Steward sees ZERO Union A rows and is refused every Union A write.
    const wsB = await workspace(bUnit1, "steward");
    expect(wsB.accommodations).toEqual([]);
    expect(wsB.hrContacts).toEqual([]);
    expect(wsB.mentorshipPairs).toEqual([]);
    expect((await attempt(bUnit1, "select public.list_member_accommodation_history($1) v", [reqId])).code).toBe("22023");
    expect((await attempt(bUnit1, "select public.add_member_mentorship_note($1,'Cross-union',$2) v", [pairId, randomUUID()])).code).toBe("42501");

    // Verify private.member_support_covered_members matches member_support_covers_member person by person while member is in Union B!
    await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: aUnit1, role: "authenticated", session_id: sessions.get(aUnit1), aal: "aal2" })]);
    const [parity] = (await query(`select
      array(select m from private.member_support_covered_members($1) m order by m) as set_ids,
      array(select m.user_id from public.organization_memberships m
        where m.organization_id = $1 and m.status = 'active' and private.member_support_covers_member($1, m.user_id) order by 1) as single_ids`, [unionA.id])).rows;
    expect(parity.set_ids).toEqual(parity.single_ids);
    expect(parity.set_ids).toContain(member);
  });

  it("keeps a departed member's open alert visible to notified Stewards, then falls back within the union if notified Stewards leave", async () => {
    await openChapter(member, unionA.ch1);
    const sent = (await sendAlert(member, "pre_discipline_response", "Departed member alert."))[0].v;
    const alertId = sent.id;

    // Member switches to Union B AND leaves Union A completely.
    await openChapter(member, unionB.ch1);
    await query("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = $1 and chapter_id in ($2,$3)", [member, unionA.ch1, unionA.ch2]);
    await query("update public.organization_memberships set status = 'revoked', revoked_at = now() where user_id = $1 and organization_id = $2", [member, unionA.id]);

    // 1. Notified Stewards (aWhole1, aUnit1) STILL see the departed member's open alert.
    for (const steward of [aWhole1, aUnit1]) {
      expect((await workspace(steward, "steward")).emergencyChecklists.map((r) => r.id)).toContain(alertId);
      expect(await directAlertIds(steward, unionA.id)).toContain(alertId);
    }
    // Uncovered Steward in Union A (aOtherUnit1), Chapter 2 Steward (aWhole2), and Union B Steward STILL do NOT see it while notified Stewards remain eligible!
    for (const [actor, orgId] of [[aOtherUnit1, unionA.id], [aWhole2, unionA.id], [bWhole1, unionB.id]]) {
      expect((await workspace(actor, "steward")).emergencyChecklists).toEqual([]);
      expect(await directAlertIds(actor, orgId)).toEqual([]);
    }

    // 2. Now revoke Steward roles of EVERY notified Steward (aWhole1, aUnit1, dualSteward).
    for (const notified of [aWhole1, aUnit1, dualSteward]) {
      await query("delete from public.member_role_chapters where user_id = $1 and chapter_id = $2", [notified, unionA.ch1]);
      await query("delete from public.organization_role_grants where user_id = $1 and organization_id = $2", [notified, unionA.id]);
    }
    // Revoked Stewards lose access immediately.
    expect((await workspace(aWhole1, "steward")).emergencyChecklists).toEqual([]);
    expect(await resolveAlert(aWhole1, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_steward_required" });

    // Fallback tier 1: active Steward of alert_chapter_id (aOtherUnit1 in Chapter 1) sees it; Chapter 2 Steward does not yet; Union B NEVER does.
    expect((await workspace(aOtherUnit1, "steward")).emergencyChecklists.map((r) => r.id)).toContain(alertId);
    expect(await directAlertIds(aOtherUnit1, unionA.id)).toContain(alertId);
    expect((await workspace(aWhole2, "steward")).emergencyChecklists).toEqual([]);
    expect((await workspace(bWhole1, "steward")).emergencyChecklists).toEqual([]);

    // 3. Remove the last Chapter 1 Steward too -> fallback tier 2: any active assigned Steward of Union A (aWhole2) sees and resolves it!
    await query("delete from public.member_role_chapters where user_id = $1 and chapter_id = $2", [aOtherUnit1, unionA.ch1]);
    await query("delete from public.organization_role_grants where user_id = $1 and organization_id = $2", [aOtherUnit1, unionA.id]);

    expect((await workspace(aWhole2, "steward")).emergencyChecklists.map((r) => r.id)).toContain(alertId);
    expect(await directAlertIds(aWhole2, unionA.id)).toContain(alertId);
    // Unassigned org-grant Steward still does NOT get access (#7663).
    expect((await workspace(aUnassignedSteward, "steward")).emergencyChecklists).toEqual([]);
    expect(await resolveAlert(aUnassignedSteward, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_steward_required" });
    // Union B Steward STILL sees nothing and cannot resolve.
    expect(await resolveAlert(bWhole1, alertId)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_not_in_coverage" });

    const resolved = await resolveAlert(aWhole2, alertId);
    expect(resolved.ok, resolved.message).toBe(true);
    expect(resolved.rows[0].v).toMatchObject({ id: alertId, status: "resolved" });
  });

  it("explains missing current-session MFA, draft-not-open, and catches a planted regression fault", async () => {
    await openChapter(member, unionA.ch1);
    // Member's own draft checklist -> emergency_alert_not_open.
    const draft = (await as(member, "select public.save_member_emergency_checklist('unsafe_work', array[0], 'Draft only', $1) v", [randomUUID()]))[0].v;
    expect(await resolveAlert(member, draft.id)).toMatchObject({ ok: false, code: "22023", detail: "emergency_alert_not_open" });

    // Send an alert, then enforce staff MFA and test a password-only session on aWhole1:
    // (1) with a verified TOTP factor still enrolled -> 42501 'mfa required' from member_support_selected_organization,
    // (2) without a factor -> 42501 with detail 'emergency_alert_mfa_required'.
    const sent = (await sendAlert(member, "disciplinary_meeting", "MFA check alert."))[0].v;
    const alertId = sent.id;
    await query("delete from public.org_security_policy where organization_id = $1", [unionA.id]);
    await query("insert into public.org_security_policy(id,organization_id,require_staff_mfa,require_member_mfa) values(true,$1,true,false)", [unionA.id]);
    const pwSession = randomUUID();
    await query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal1',now(),now())", [pwSession, aWhole1]);
    expect(await resolveAlert(aWhole1, alertId, { aal: "aal1", session_id: pwSession })).toMatchObject({
      ok: false,
      code: "42501",
      message: "mfa required",
    });
    await query("delete from auth.mfa_factors where user_id = $1", [aWhole1]);
    expect(await resolveAlert(aWhole1, alertId, { aal: "aal1", session_id: pwSession })).toMatchObject({
      ok: false,
      code: "42501",
      detail: "emergency_alert_mfa_required",
    });

    // Planted fault proof: revert private.member_support_covers_member and alert retention inside a rolled-back savepoint
    // and verify the multi-union alert check fails immediately.
    await query("delete from public.org_security_policy where organization_id = $1", [unionA.id]);
    await openChapter(member, unionB.ch1);
    expect(await directAlertIds(aUnit1, unionA.id)).toContain(alertId);

    await query("savepoint planted_fault");
    await query(`
      create or replace function private.member_support_covers_member(p_organization_id uuid, p_member uuid)
      returns boolean language sql stable security definer set search_path = '' as $fn$
        select p_organization_id = private.member_support_selected_organization()
          and exists (select 1 from public.organization_memberships m
            where m.organization_id = p_organization_id and m.user_id = p_member and m.status = 'active')
          and private.steward_reader_covers_member((select auth.uid()), p_member)
          and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
      $fn$;
      create or replace function private.member_support_policy_covers(p_organization_id uuid, p_member uuid)
      returns boolean language sql stable security definer set search_path = '' as $fn$
        select (select auth.uid()) is not null
          and p_organization_id = (select private.current_member_organization())
          and exists (select 1 from public.organization_memberships m
            where m.organization_id = p_organization_id and m.user_id = p_member and m.status = 'active')
          and private.steward_reader_covers_member((select auth.uid()), p_member)
          and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
      $fn$;
      create or replace function private.member_support_alert_retained_for_steward(
        p_actor uuid,
        p_checklist_id uuid,
        p_organization_id uuid,
        p_member uuid,
        p_alert_chapter_id text
      )
      returns boolean language sql stable security definer set search_path = '' as $fn$ select false $fn$;
    `);
    // Under the planted fault, the alert vanishes from Union A's Steward and resolution fails!
    expect(await directAlertIds(aUnit1, unionA.id)).not.toContain(alertId);
    expect((await resolveAlert(aUnit1, alertId)).ok).toBe(false);
    await query("rollback to savepoint planted_fault");
    await query("release savepoint planted_fault");

    // Restored: Union A's Steward sees and resolves it again.
    expect(await directAlertIds(aUnit1, unionA.id)).toContain(alertId);
    expect((await resolveAlert(aUnit1, alertId)).ok).toBe(true);
  });
});
