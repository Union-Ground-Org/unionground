// @vitest-environment node
//
// BUG-UG-STEWARD-READER-PROOF-IGNORES-UNIT-SCOPE-20261130 (#11078):
// whether a "Chapter steward" message has a reader now follows the unit-aware
// read rule. A steward narrowed to another unit is not a reader, so the
// message (or a poll suggestion sent through it) is refused instead of stored
// as sent, and the availability read says so; a steward of the member's unit,
// retained (carry-over) coverage and an unscoped chapter steward still count,
// as does coverage through a membership in another chapter of the
// organization; the proof answers what the steward's inbox read answers.
// Fictional tenants; every row is rolled back.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("steward reader proof follows unit scope on a disposable database", () => {
  let client;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "steward-reader-unit-scope-proof" });
    await client.connect();
    await client.query("set statement_timeout = '20s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function tenant() {
    const org = randomUUID();
    const chapter = `reader-unit-${org.slice(0, 8)}`;
    const home = `reader-home-${org.slice(0, 8)}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3)", [org, `reader-unit-${org}`, `Reader Unit ${org}`]);
    await client.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,'Reader Unit Chapter',$1,'proof',$3,9991), ($2,'Reader Home Chapter',$2,'proof',$3,9992)`,
      [chapter, home, org]);
    await client.query(OPEN_STEWARD_READING_SQL, [[org]]);
    const units = {};
    for (const name of ["u1", "u2"]) {
      units[name] = randomUUID();
      await client.query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values ($1,$2,$3,$4,'unit')", [units[name], org, chapter, `Reader unit ${name}`]);
    }
    return { org, chapter, home, units };
  }

  async function person(t, profileChapter, { memberOf = [profileChapter], chapterRole = null, organizationRole = null, unit = null } = {}) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, profileChapter, `Proof ${id.slice(0, 8)}`]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [t.org, id]);
    for (const chapter of memberOf) {
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    }
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (unit) await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [unit, t.chapter, id]);
    if (chapterRole) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2)", [id, t.chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2)", [id, t.chapter]);
      if (chapterRole.unit) await client.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values ($1,$2,'steward',$3)", [id, t.chapter, chapterRole.unit]);
    }
    if (organizationRole) {
      await client.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,'steward')", [t.org, id]);
      // The organization-backed assignment row: runtime writers refuse new ones,
      // so the fixture writes it the way the 20261113115000 backfill did.
      await client.query("set local session_replication_role=replica");
      await client.query(
        "insert into private.organization_steward_unit_assignments(organization_id,user_id,role,chapter_id,unit_id,legacy_chapter_coverage) values ($1,$2,'steward',$3,$4,$5)",
        [t.org, id, t.chapter, organizationRole.unit, organizationRole.legacy === true]);
      await client.query("set local session_replication_role=origin");
    }
    return id;
  }

  async function actAs(userId) {
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, userId]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session })]);
    await client.query("set local role authenticated");
  }

  async function asOwner() {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  }

  async function capture(statement, args = []) {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null, message: "", detail: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, value: null, message: error.message || "", detail: error.detail || "" };
    }
  }

  // What the member is told, what the send does, and what the steward can read.
  async function outcome(member, steward) {
    const conversation = (await client.query(
      "insert into public.member_conversations(user_id,title,initials) values ($1,'Chapter steward','CS') returning id", [member])).rows[0].id;
    await actAs(member);
    const available = await capture("select public.get_member_steward_message_available() as v");
    const sent = await capture("select public.send_member_message($1,$2) as v", [conversation, "Can we add a poll about the parking lot?"]);
    await asOwner();
    await actAs(steward);
    const readable = await capture("select pg_catalog.count(*)::int as v from public.member_conversations where id=$1", [conversation]);
    await asOwner();
    const stored = (await client.query("select pg_catalog.count(*)::int as n from public.member_messages where conversation_id=$1", [conversation])).rows[0].n;
    // The proof answers what the steward's own inbox read answers.
    const covers = (await client.query("select private.steward_reader_covers_member($1,$2) as v", [steward, member])).rows[0].v;
    return { available: available.value, sent: sent.ok ? "sent" : sent.detail || sent.message, readable: readable.value, stored, coversMatchesRead: covers === (readable.value > 0) };
  }

  it.each([
    ["an organization steward narrowed to another unit", (t) => ({ organizationRole: { unit: t.units.u1 } }), false],
    ["an organization steward assigned to the member's unit", (t) => ({ organizationRole: { unit: t.units.u2 } }), true],
    ["an organization steward with retained chapter coverage", (t) => ({ organizationRole: { unit: t.units.u1, legacy: true } }), true],
    ["a chapter steward limited to another unit", (t) => ({ chapterRole: { unit: t.units.u1 }, memberOf: [t.home, t.chapter] }), false],
    ["a chapter steward of the member's unit", (t) => ({ chapterRole: { unit: t.units.u2 }, memberOf: [t.home, t.chapter] }), true],
    ["an unscoped chapter steward", () => ({ chapterRole: {} }), true],
    // #11289: the read policy also covers a member through an
    // active membership in the assignment's chapter when their profile names
    // another chapter of the organization (private.chapter_scoped_member_ids).
    ["an organization steward of the unit a member joined from another home chapter",
      (t) => ({ organizationRole: { unit: t.units.u2 } }), true, (t) => [t.home, { memberOf: [t.home, t.chapter], unit: t.units.u2 }]],
    // #11289: a chapter steward whose role is only on another chapter
    // of the organization is a candidate. Assigned to the member's unit there,
    // they read the member (private.chapter_scoped_member_ids); without an
    // assignment the read policy does not reach a member whose profile names
    // another chapter, and the proof agrees.
    ["a chapter steward of the unit a member joined from another home chapter",
      (t) => ({ chapterRole: { unit: t.units.u2 }, memberOf: [t.home, t.chapter] }), true, (t) => [t.home, { memberOf: [t.home, t.chapter], unit: t.units.u2 }]],
    ["an unscoped chapter steward of the chapter a member joined from another home chapter",
      () => ({ chapterRole: {} }), false, (t) => [t.home, { memberOf: [t.home, t.chapter], unit: t.units.u2 }]],
    ["an organization steward of another unit, for a member from another home chapter",
      (t) => ({ organizationRole: { unit: t.units.u1 } }), false, (t) => [t.home, { memberOf: [t.home, t.chapter], unit: t.units.u2 }]],
  ])("%s", async (_label, role, reads, memberAt = (t) => [t.chapter, { unit: t.units.u2 }]) => {
    await client.query("begin");
    try {
      const t = await tenant();
      const stewardOptions = role(t);
      const steward = await person(t, stewardOptions.chapterRole?.unit ? t.home : stewardOptions.chapterRole ? t.chapter : t.home, stewardOptions);
      const member = await person(t, ...memberAt(t));
      const result = await outcome(member, steward);
      expect(result).toEqual(reads
        ? { available: true, sent: "sent", readable: 1, stored: 1, coversMatchesRead: true }
        : { available: false, sent: "no_steward_assigned", readable: 0, stored: 0, coversMatchesRead: true });
    } finally {
      await client.query("rollback");
    }
  });

  // #11289 gate: a chapter-specific legacy steward role in a chapter
  // with no organization counts only with its mapped role and an active
  // membership there, as before this change.
  it("counts a legacy chapter steward only with the mapped role and an active membership", async () => {
    await client.query("begin");
    try {
      const legacy = `reader-legacy-${randomUUID().slice(0, 8)}`;
      // Runtime writers refuse new ownerless chapters; retained ones predate
      // that rule, so the fixture writes one the way they were written.
      await client.query("set local session_replication_role=replica");
      await client.query("insert into public.chapters(id,name,slug,region,organization_id,order_index) values ($1,'Reader Legacy Chapter',$1,'proof',null,9993)", [legacy]);
      await client.query("set local session_replication_role=origin");
      const make = async () => {
        const id = randomUUID();
        await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
        await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, legacy]);
        await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
        return id;
      };
      const member = await make();
      const steward = await make();
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'steward',$2)", [steward, legacy]);
      const covers = async () => (await client.query("select private.steward_reader_covers_member($1,$2) as v", [steward, member])).rows[0].v;
      // The role alone, and the role with a membership but no mapped role, do not count.
      expect(await covers()).toBe(false);
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [steward, legacy]);
      expect(await covers()).toBe(false);
      // The mapped role with an active membership counts; a revoked membership does not.
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'steward',$2)", [steward, legacy]);
      expect(await covers()).toBe(true);
      await client.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [steward, legacy]);
      expect(await covers()).toBe(false);
    } finally {
      await client.query("rollback");
    }
  });

  it("refuses every new helper to members and the service role", async () => {
    for (const signature of ["private.steward_reader_covers_member(uuid,uuid)", "private.steward_reader_second_factor(uuid,uuid)"]) {
      for (const role of ["anon", "authenticated", "service_role"]) {
        const { rows: [row] } = await client.query("select has_function_privilege($1, $2, 'EXECUTE') as allowed", [role, signature]);
        expect(row.allowed, `${role} ${signature}`).toBe(false);
      }
    }
  });
});
