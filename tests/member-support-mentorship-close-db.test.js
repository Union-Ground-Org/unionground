// @vitest-environment node
// Ledger 1714: a steward who currently covers
// the mentee may complete or cancel an active mentorship pairing, a
// chapter-only steward included. Organization staff keep what they had;
// taking part in a pairing gives no close. Actual RPC calls on an owned
// disposable database, one rolled-back transaction, fictional people only.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";
import { canCloseMentorshipPair, normalizeMemberSupportWorkspace } from "../src/features/memberSupport/authorization.js";

describe.skipIf(!process.env.SUPABASE_DB_URL)("a covering steward may close a mentorship pairing (ledger 1714)", () => {
  let db, org, foreignOrg, chapter, bare, unit, otherUnit;
  let mentee, lone, mentor, chapterSteward, otherChapterSteward, orgSteward, uncoveredOrgSteward, foreign, admin;
  let pairCovered, pairUncovered;
  const sessions = new Map();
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
  async function cover(actor, home, assignedUnit) {
    await query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [actor, home]);
    await query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [actor, home]);
    await scopeFixtureSteward(db, actor, home, assignedUnit);
  }
  async function as(actor, sql, args = [], claims = {}) {
    await query("savepoint mentorship_call");
    try {
      await query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor, role: "authenticated", session_id: sessions.get(actor), aal: "aal2", ...claims })]);
      await query("set local role authenticated");
      const { rows } = await query(sql, args);
      await query("reset role"); await query("release savepoint mentorship_call");
      return rows;
    } catch (error) {
      await query("rollback to savepoint mentorship_call"); await query("release savepoint mentorship_call");
      throw error;
    }
  }
  const close = async (actor, pairId, status = "completed", options = {}) => (await as(actor,
    "select public.transition_member_mentorship_pair($1,$2,$3,$4) v",
    [pairId, status, options.outcome ?? "Goals met", options.key ?? randomUUID()], options.claims))[0].v;
  const refused = async (promise, code = "42501") => {
    const error = await promise.then(() => null, (failure) => failure);
    expect(error, "the call must be refused").not.toBeNull();
    expect(error.code).toBe(code);
    return error;
  };
  const pairRow = async (id) => (await query("select status, outcome, ended_on from public.member_mentorship_pairs where id=$1", [id])).rows[0];
  const newPair = async (mentorId, menteeId) => {
    const id = randomUUID();
    await query("insert into public.member_mentorship_pairs(id,organization_id,mentor_user_id,mentee_user_id) values($1,$2,$3,$4)", [id, org, mentorId, menteeId]);
    return id;
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "mentorship-close-proof" });
    await db.connect(); await query("begin");
    org = randomUUID(); foreignOrg = randomUUID();
    chapter = `mentor-close-${org}`; bare = `mentor-bare-${org}`; const away = `mentor-away-${org}`;
    await query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Pairing Local'),($2::uuid,$2::text,'Fictional Other Local')", [org, foreignOrg]);
    for (const [home, tenant] of [[chapter, org], [bare, org], [away, foreignOrg]]) {
      await query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9933)", [home, tenant]);
    }
    unit = randomUUID(); otherUnit = randomUUID();
    for (const id of [unit, otherUnit]) await query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values($1::uuid,$2,$3,$1::text,'unit')", [id, org, chapter]);
    mentee = await person(org, chapter); mentor = await person(org, chapter);
    lone = await person(org, bare); // no steward of any kind covers this chapter
    chapterSteward = await person(org, chapter);            // chapter role only, covers the unit
    otherChapterSteward = await person(org, chapter);       // chapter role only, another unit
    orgSteward = await person(org, chapter, "steward");     // organization grant, covers the unit
    uncoveredOrgSteward = await person(org, chapter, "steward"); // organization grant, another unit
    foreign = await person(foreignOrg, away, "steward");
    admin = await person(org, chapter, "admin");
    await cover(chapterSteward, chapter, unit); await cover(otherChapterSteward, chapter, otherUnit);
    await cover(orgSteward, chapter, unit); await cover(uncoveredOrgSteward, chapter, otherUnit);
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit, chapter, mentee]);
    pairCovered = await newPair(mentor, mentee); pairUncovered = await newPair(mentor, lone);
    await query("select set_config('request.jwt.claims','',true)");
    const covers = async (reader, member) => (await query("select private.steward_reader_covers_member($1,$2) v", [reader, member])).rows[0].v;
    // Fixture facts every case below rests on.
    expect(await covers(chapterSteward, mentee)).toBe(true);
    expect(await covers(otherChapterSteward, mentee)).toBe(false);
    expect(await covers(orgSteward, mentee)).toBe(true);
    expect(await covers(uncoveredOrgSteward, mentee)).toBe(false);
    for (const reader of [chapterSteward, otherChapterSteward, orgSteward, uncoveredOrgSteward]) expect(await covers(reader, lone)).toBe(false);
  }, 60_000);
  beforeEach(async () => { await query("savepoint mentorship_case"); });
  afterEach(async () => { await query("rollback to savepoint mentorship_case"); });
  afterAll(async () => { if (db) { await query("rollback").catch(() => {}); await db.end(); } });

  it.each(["completed", "cancelled"])("lets a chapter-only covering steward mark the pairing %s and records who did it", async (status) => {
    const key = randomUUID();
    const answer = await close(chapterSteward, pairCovered, status, { key });
    expect(answer).toMatchObject({ id: pairCovered, status });
    expect(answer.endedOn).toBeTruthy();
    expect(await pairRow(pairCovered)).toMatchObject({ status, outcome: "Goals met" });
    const event = (await query("select actor_user_id, member_user_id, entity_type, event_type from public.member_support_events where id=$1", [key])).rows[0];
    expect(event).toEqual({ actor_user_id: chapterSteward, member_user_id: mentee, entity_type: "mentorship_pair", event_type: "transitioned" });
    // A retry with the same key (a lost answer) changes nothing and answers the pairing as it stands.
    expect(await close(chapterSteward, pairCovered, status, { key, outcome: "Changed later" })).toMatchObject({ id: pairCovered, status });
    expect((await pairRow(pairCovered)).outcome).toBe("Goals met");
  });

  it("refuses another event's key without changing the active pair or its audit trail", async () => {
    const before = await pairRow(pairCovered);
    const event = { actor: chapterSteward, org, member: mentee, type: "mentorship_pair", id: pairCovered, action: "transitioned" };
    for (const mismatch of [
      { id: pairUncovered }, { actor: orgSteward }, { actor: null },
      { org: foreignOrg, actor: foreign, member: foreign },
      { type: "accommodation_request" }, { action: "created" },
    ]) {
      const key = randomUUID();
      const used = { ...event, ...mismatch };
      await query(`insert into public.member_support_events
        (id, organization_id, actor_user_id, member_user_id, entity_type, entity_id, event_type)
        values ($1,$2,$3,$4,$5,$6,$7)`, [key, used.org, used.actor, used.member, used.type, used.id, used.action]);
      const events = async () => (await query("select * from public.member_support_events where id=$1 or entity_id=$2 order by id", [key, pairCovered])).rows;
      const prior = await events();
      const error = await refused(close(chapterSteward, pairCovered, "completed", { key }), "22023");
      expect(error.message).toBe("idempotency key already used");
      expect(await pairRow(pairCovered)).toEqual(before);
      expect(await events()).toEqual(prior);
    }
  });

  it("requires step-up before looking up a covered, uncovered or missing pairing", async () => {
    await query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [sessions.get(chapterSteward), chapterSteward]);
    for (const id of [pairCovered, pairUncovered, randomUUID()]) {
      const error = await refused(close(chapterSteward, id));
      expect(error.message).toBe("step-up required");
    }
    expect((await pairRow(pairCovered)).status).toBe("active");
    expect((await pairRow(pairUncovered)).status).toBe("active");
  });

  it("lets a steward who mentors a mentee they cover close it as their steward", async () => {
    const own = await newPair(chapterSteward, mentee);
    expect(await close(chapterSteward, own)).toMatchObject({ id: own, status: "completed" });
  });

  it("gives participants no close: the mentor, the mentee, and a steward who is the mentee", async () => {
    await refused(close(mentor, pairCovered));
    await refused(close(mentee, pairCovered));
    // The chapter steward covers their own unit; as the mentee they still cannot close.
    await query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit, chapter, chapterSteward]);
    expect((await query("select private.steward_reader_covers_member($1,$1) v", [chapterSteward])).rows[0].v).toBe(true);
    const self = await newPair(mentor, chapterSteward);
    await refused(close(chapterSteward, self));
    expect((await pairRow(self)).status).toBe("active");
  });

  it("refuses a steward who does not cover the mentee, the same way whether the pairing exists or not", async () => {
    for (const [actor, pairId] of [[otherChapterSteward, pairCovered], [chapterSteward, pairUncovered], [chapterSteward, randomUUID()]]) {
      const error = await refused(close(actor, pairId));
      expect(error.message).toBe("staff role and MFA required");
    }
    expect((await pairRow(pairCovered)).status).toBe("active");
    expect((await pairRow(pairUncovered)).status).toBe("active");
  });

  it("lets a covering steward only close, never reopen or close twice", async () => {
    await refused(close(chapterSteward, pairCovered, "active"));
    await refused(close(chapterSteward, pairCovered, null));
    await refused(close(chapterSteward, pairCovered, "completed", { outcome: "x".repeat(2001) }), "22023");
    await close(chapterSteward, pairCovered, "completed");
    await refused(close(chapterSteward, pairCovered, "cancelled"), "22023");
    expect((await pairRow(pairCovered)).status).toBe("completed");
  });

  it("refuses at once when the steward role or coverage is removed", async () => {
    await query("update private.chapter_role_scopes set unit_id=$2 where user_id=$1 and chapter_id=$3 and role='steward'", [chapterSteward, otherUnit, chapter]);
    await refused(close(chapterSteward, pairCovered));
    await query("rollback to savepoint mentorship_case"); await query("savepoint mentorship_case");
    await query("delete from public.member_role_chapters where user_id=$1 and chapter_id=$2 and role='steward'", [chapterSteward, chapter]);
    await refused(close(chapterSteward, pairCovered));
    await query("rollback to savepoint mentorship_case"); await query("savepoint mentorship_case");
    await query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [chapterSteward, chapter]);
    await refused(close(chapterSteward, pairCovered));
    expect((await pairRow(pairCovered)).status).toBe("active");
  });

  it("needs the second factor in this session and the selected organization", async () => {
    await refused(close(chapterSteward, pairCovered, "completed", { claims: { aal: "aal1" } }));
    await refused(close(foreign, pairCovered), "22023");
    expect((await pairRow(pairCovered)).status).toBe("active");
  });

  it("keeps the organization staff rights it had, unchanged", async () => {
    expect(await close(orgSteward, pairCovered)).toMatchObject({ status: "completed" });
    expect(await close(admin, pairCovered, "active")).toMatchObject({ status: "active" });
    expect(await close(admin, pairUncovered, "cancelled")).toMatchObject({ status: "cancelled" });
    // This stands as it was: any organization grant closes any pair by id.
    expect(await close(uncoveredOrgSteward, pairCovered, "cancelled")).toMatchObject({ status: "cancelled" });
  });

  it("shows the control on the screens exactly where the server allows it, with no new read", async () => {
    const model = async (actor, hat, actorRoles) => {
      const snapshot = (await as(actor, "select public.get_member_support_workspace($1::text) v", [hat]))[0].v;
      return normalizeMemberSupportWorkspace(snapshot, { userId: actor, selectedOrganizationId: org, selectedHat: hat, membershipStatus: "active", mfaSatisfied: true, ...actorRoles });
    };
    const visible = (workspace, id) => workspace.mentorshipPairs.some((pair) => pair.id === id && canCloseMentorshipPair(workspace, pair));
    const chapterView = await model(chapterSteward, "steward", { chapterRoles: ["steward"] });
    expect(chapterView.configurationStaff).toBe(false);
    expect(visible(chapterView, pairCovered)).toBe(true);
    expect(chapterView.mentorshipPairs.map((pair) => pair.id)).not.toContain(pairUncovered);
    const mentorView = await model(mentor, "member", {});
    expect(mentorView.mentorshipPairs.map((pair) => pair.id).sort()).toEqual([pairCovered, pairUncovered].sort());
    expect(visible(mentorView, pairCovered)).toBe(false);
    const otherView = await model(otherChapterSteward, "steward", { chapterRoles: ["steward"] });
    expect(otherView.mentorshipPairs).toEqual([]);
    // Totals hats still see no pairings at all.
    const adminView = await model(admin, "admin", { organizationRoles: ["admin"] });
    expect(adminView.supportAccess.mode).toBe("totals");
    expect(adminView.mentorshipPairs).toEqual([]);
  });
});
