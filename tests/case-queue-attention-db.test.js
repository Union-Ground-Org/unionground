// @vitest-environment node
// REQ-UG-CASE-QUEUE-SIGNALS-AND-NEXT-ACTION-20261001 and
// REQ-UG-STEWARD-ATTENTION-TREND-20261001 on an owned disposable database.
// Fixture rows are written by the table owner inside one rolled-back
// transaction; every product read runs as `authenticated` with a JWT claim set.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql } from "./helpers/migration.js";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const nextActionsPredecessor = fnBody(loadMigrationSql("case_next_action_chapter_names"), "public.get_case_queue_next_actions");
const contactHistoryPredecessor = fnBody(loadMigrationSql("20261203024031"), "public.get_case_queue_next_actions");

live("case queue next actions and steward attention on an owned disposable database", () => {
  let db;
  const ids = Object.fromEntries(["org", "otherOrg", "steward", "stewardSession", "coordinator", "coordinatorSession", "member", "memberSession", "otherSteward"].map((key) => [key, randomUUID()]));
  const prefix = `queue-${ids.org.slice(0, 8)}`;
  const chapter = `${prefix}-a`;
  const foreign = `${prefix}-b`;
  const people = {};
  const cases = {};

  async function as(user, session, sql, params = []) {
    await db.query("savepoint queue_call");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated", session_id: session, aal: "aal2" })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, params);
      await db.query("reset role");
      await db.query("release savepoint queue_call");
      return { code: "", data: result.rows[0]?.data };
    } catch (error) {
      await db.query("rollback to savepoint queue_call");
      await db.query("release savepoint queue_call");
      return { code: error.code, message: error.message };
    }
  }
  const setting = (key, value) => db.query(
    "insert into public.organization_setting_values(organization_id, setting_key, value) values ($1,$2,$3::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
    [ids.org, key, JSON.stringify(value)],
  );
  // #16621 counts the cases without a deadline; every case of this file has one.
  const withUndatedCount = (answer) => ({ ...answer, data: { ...answer.data, summary: { ...answer.data.summary, noDeadline: 0 } } });
  const queue = (hat = "steward", user = ids.steward, session = ids.stewardSession, limit = 25) => as(user, session, "select public.get_case_queue_next_actions($1, $2) data", [hat, limit]);
  const attention = (hat = "steward", user = ids.steward, session = ids.stewardSession) => as(user, session, "select public.get_steward_attention_queue($1) data", [hat]);

  async function account(id, { session = null, org = ids.org, chapterId = chapter, roles = [], fullName = null } = {}) {
    await db.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, chapterId]);
    await db.query("update public.member_profiles set chapter_id=$2, full_name=coalesce($3, full_name) where id=$1", [id, chapterId, fullName]);
    if (session) await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal2')", [session, id]);
    if (roles.length) {
      await db.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values ($1,$2,'Queue proof','totp','verified',now(),now())", [randomUUID(), id]);
      for (const role of roles) await db.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,$3,$2)", [org, id, role]);
    }
  }
  async function memberCase(key, owner, { steward = ids.steward, deadlineDays = null, restricted = false, org = ids.org, chapterId = chapter } = {}) {
    const id = randomUUID();
    await db.query(
      `insert into public.member_cases(id,user_id,reference,title,case_type,articles,organization_id,chapter_id,steward_user_id,deadline,status,is_restricted,restriction_reason,restricted_at,restricted_by)
       values ($1,$2,$3,'Narrative stays private','Discipline','',$4,$5,$6,case when $7::integer is null then null else ((now() at time zone 'America/New_York')::date + $7::integer) end,'active',$8,$9,$10,$11)`,
      [id, owner, `${prefix}-${key}`, org, chapterId, steward, deadlineDays, restricted, restricted ? "Sensitive proof" : null, restricted ? new Date() : null, restricted ? ids.steward : null],
    );
    cases[key] = id;
    return id;
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "case-queue-attention-proof" });
    await db.connect();
    await db.query("begin");
    await releaseCalendarHolds(db);
    await db.query("set local statement_timeout='120s'");
    await db.query("set local lock_timeout='15s'");
    const creator = randomUUID();
    await db.query("insert into auth.users(id,email) values ($1,$2)", [creator, `${creator}@example.invalid`]);
    await db.query("insert into public.organizations(id,slug,name,created_by) values ($1,$3,$3,$5),($2,$4,$4,$5)", [ids.org, ids.otherOrg, `${prefix}-org`, `${prefix}-other`, creator]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values ($1,$1,$1,$3,false,9941),($2,$2,$2,$4,false,9942)", [chapter, foreign, ids.org, ids.otherOrg]);
    await account(ids.steward, { session: ids.stewardSession, roles: ["steward"] });
    await account(ids.coordinator, { session: ids.coordinatorSession, roles: ["coordinator"] });
    await account(ids.member, { session: ids.memberSession });
    await account(ids.otherSteward, { roles: ["steward"] });
    for (const key of ["one", "two", "three", "four", "five"]) {
      people[key] = randomUUID();
      await account(people[key], { fullName: `Proof Member ${key}` });
    }
    // one: due in 2 days, no evidence, never contacted.
    await memberCase("one", people.one, { deadlineDays: 2 });
    // two: due in 30 days, weak strength 25, never contacted.
    await memberCase("two", people.two, { deadlineDays: 30 });
    await db.query("insert into public.casework_strength_analyses(case_id,organization_id,chapter_id,analyzed_by,inputs,score,band,idempotency_key) values ($1,$2,$3,$4,'{}'::jsonb,25,'needs_evidence',$5)", [cases.two, ids.org, chapter, ids.steward, randomUUID()]);
    // three: due in 10 days with confirmed evidence and a contact note 2 days ago.
    await memberCase("three", people.three, { deadlineDays: 10 });
    await db.query("insert into public.member_case_files(case_id,user_id,object_name,filename,mime_type,size_bytes,confirmed_at) values ($1,$2,$3,'proof.pdf','application/pdf',100,now())", [cases.three, people.three, `${people.three}/${randomUUID()}.pdf`]);
    const conversation = (await db.query("insert into public.member_conversations(user_id,title) values ($1,'Case follow-up') returning id", [people.three])).rows[0].id;
    await db.query("insert into public.member_contact_notes(conversation_id,member_user_id,chapter_id,author_id,note,created_at) values ($1,$2,$3,$4,'Called the member',now() - interval '2 days')", [conversation, people.three, chapter, ids.steward]);
    // four: unassigned.
    await memberCase("four", people.four, { steward: null, deadlineDays: 40 });
    // five: another steward's restricted case.
    await memberCase("five", people.five, { steward: ids.otherSteward, deadlineDays: 1, restricted: true });

    // #8589: committed data gives every steward grant its migration

    // assignments; an organization grant reaches only chapters it has one in.

    await migrateLegacyStewardFixtures(db);
  }, 120000);
  beforeEach(async () => { await db.query("savepoint queue_test"); });
  afterEach(async () => { await db.query("rollback to savepoint queue_test"); });
  afterAll(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it("refuses anon, members and hats the caller does not hold", async () => {
    const grants = await db.query("select has_function_privilege('anon','public.get_case_queue_next_actions(text, integer)','execute') q, has_function_privilege('anon','public.get_steward_attention_queue(text)','execute') a");
    expect(grants.rows[0]).toEqual({ q: false, a: false });
    expect((await queue("member", ids.member, ids.memberSession)).code).toBe("42501");
    expect((await queue("steward", ids.member, ids.memberSession)).code).toBe("42501");
    expect((await queue("admin")).code).toBe("42501");
    expect((await queue("coordinator", ids.coordinator, randomUUID())).code).toBe("42501");
    expect((await attention("steward", ids.member, ids.memberSession)).code).toBe("42501");
  });

  it("keeps the complete ranked payload for both hats with no per-case MFA wrapper", async () => {
    await db.query("set local track_functions = 'all'");
    await db.query(nextActionsPredecessor.replace("public.get_case_queue_next_actions", "pg_temp.predecessor_next_actions"));
    const countCalls = async (name) => Number((await db.query(
      "select coalesce(sum(calls), 0) as n from pg_stat_xact_user_functions where schemaname = 'private' and funcname = $1", [name],
    )).rows[0].n);
    for (const [hat, actor, session] of [
      ["steward", ids.steward, ids.stewardSession],
      ["coordinator", ids.coordinator, ids.coordinatorSession],
    ]) {
      const wrapper = "chapter_case_staff_readable";
      const canonical = "casework_staff_can_read";
      const before = await countCalls(wrapper);
      const older = await as(actor, session, "select pg_temp.predecessor_next_actions($1, 25) data", [hat]);
      const afterPredecessor = await countCalls(wrapper);
      expect(older.code).toBe("");
      expect(older.data.items.some((item) => item.caseId === cases.one)).toBe(true);
      expect(afterPredecessor).toBeGreaterThan(before);
      const beforeCanonical = await countCalls(canonical);
      expect(await queue(hat, actor, session)).toEqual(withUndatedCount(older));
      expect(await countCalls(wrapper)).toBe(afterPredecessor);
      expect(await countCalls(canonical)).toBeGreaterThan(beforeCanonical);
    }
  });

  it("reads each contact history fewer times without changing either hat's ranked payload", async () => {
    await db.query(contactHistoryPredecessor.replace("public.get_case_queue_next_actions", "pg_temp.predecessor_contact_history"));
    const scanCount = async () => Number((await db.query(
      "select seq_scan + idx_scan as scans from pg_catalog.pg_stat_xact_user_tables where relid = 'public.member_contact_notes'::regclass",
    )).rows[0].scans);
    for (const [hat, actor, session] of [
      ["steward", ids.steward, ids.stewardSession],
      ["coordinator", ids.coordinator, ids.coordinatorSession],
    ]) {
      const start = await scanCount();
      const older = await as(actor, session, "select pg_temp.predecessor_contact_history($1, 25) data", [hat]);
      const middle = await scanCount();
      expect(older.code).toBe("");
      expect(older.data.items.some((item) => item.kind === "stale_contact")).toBe(true);
      expect(await queue(hat, actor, session)).toEqual(withUndatedCount(older));
      const end = await scanCount();
      expect(end - middle).toBeGreaterThan(0);
      expect(end - middle).toBeLessThan(middle - start);
    }
  });

  // #15869: the desk asked for contact right after one was logged on the case.
  describe("the Contact Log as the last contact", () => {
    const log = (over = {}) => {
      const entry = { subject: people.two, kind: "member", days: 0, caseId: cases.two, archived: false, chapterId: chapter, org: ids.org, ...over };
      return db.query(`insert into public.chapter_contact_log(organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at,case_id,created_by,archived_at)
        values ($1,$2,$3,$4,'phone','Check-in','Fictional call',now() - $5::int * interval '1 day',$6,$7,case when $8 then now() end)`,
      [entry.org, entry.chapterId, entry.subject, entry.kind, entry.days, entry.caseId, ids.steward, entry.archived]);
    };
    const stale = async (...who) => {
      const result = await queue(...who);
      expect(result.code, result.message).toBe("");
      return result.data.items.find((item) => item.id === `stale_contact:${people.two}`);
    };

    it("stops asking once a contact with the member was logged, for the Steward and the coordinator", async () => {
      expect(await stale()).toMatchObject({ lastContactDays: null });
      await log();
      expect(await stale()).toBeUndefined();
      expect(await stale("coordinator", ids.coordinator, ids.coordinatorSession)).toBeUndefined();
    });

    it("counts from the day the contact happened, and from the newest one", async () => {
      await setting("limits.casework.stale_contact_days", 14);
      await log({ days: 40 });
      expect(await stale()).toMatchObject({ lastContactDays: 40 });
      await log({ days: 20 });
      await log({ days: 60 });
      expect(await stale()).toMatchObject({ lastContactDays: 20 });
      await log({ days: 3 });
      expect(await stale()).toBeUndefined();
    });

    it.each([
      ["a contact with management about the member", { kind: "management" }],
      ["an archived entry", { archived: true }],
      ["an entry dated ahead", { days: -2 }],
      ["an entry about another member", { subject: "one" }],
      ["an entry of another organization", { org: "otherOrg", chapterId: "foreign", caseId: null }],
    ])("does not count %s", async (_name, over) => {
      await log({ ...over, ...(over.subject ? { subject: people.one, caseId: cases.one } : {}), ...(over.org ? { org: ids.otherOrg, chapterId: foreign } : {}) });
      expect(await stale()).toMatchObject({ lastContactDays: null });
    });

    // The whole answer is compared: dates, ranking, order and counts.
    const answer = async (...who) => {
      const result = await queue(...who);
      expect(result.code, result.message).toBe("");
      return result.data;
    };

    it("tells a reader who may not see the entry nothing at all", async () => {
      // The entry names a case neither the Steward nor the coordinator may read.
      const hidden = await memberCase("hidden", people.two, { steward: ids.otherSteward, restricted: true });
      const readers = [["steward", ids.steward, ids.stewardSession], ["coordinator", ids.coordinator, ids.coordinatorSession]];
      const before = [];
      for (const who of readers) before.push(await answer(...who));
      expect(before[0].items.filter((item) => item.kind === "stale_contact").length).toBeGreaterThan(1);
      await log({ caseId: hidden, days: 40 });
      await log({ caseId: hidden });
      for (const [index, who] of readers.entries()) expect(await answer(...who)).toEqual(before[index]);
      // The same entries once the case is open to them: the answer changes.
      await db.query("set local session_replication_role = replica");
      await db.query("update public.member_cases set is_restricted=false, restriction_reason=null, restricted_at=null, restricted_by=null where id=$1", [hidden]);
      await db.query("set local session_replication_role = origin");
      const open = await answer(...readers[1]);
      expect(open.items.find((item) => item.id === `stale_contact:${people.two}`)).toBeUndefined();
    });

    it("tells a coordinator of the member's other union nothing at all", async () => {
      const [elsewhere, session] = [randomUUID(), randomUUID()];
      await account(elsewhere, { session, org: ids.otherOrg, chapterId: foreign, roles: ["coordinator"] });
      // Two members of both unions, each with a case there and no contact yet.
      for (const key of ["one", "two"]) {
        await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [ids.otherOrg, people[key]]);
        await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [people[key], foreign]);
        await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [people[key], foreign]);
        await memberCase(`${key}-elsewhere`, people[key], { steward: null, org: ids.otherOrg, chapterId: foreign });
      }
      const there = ["coordinator", elsewhere, session];
      const before = await answer(...there);
      expect(before.items.filter((item) => item.kind === "stale_contact").map((item) => item.memberId).sort()).toEqual([people.one, people.two].sort());
      await log({ days: 40 });
      await log({ days: 1, caseId: null });
      expect(await answer(...there)).toEqual(before);
      // Their own union's entry does count, so the comparison can fail.
      await log({ org: ids.otherOrg, chapterId: foreign, caseId: cases["two-elsewhere"], days: 1 });
      expect((await answer(...there)).summary.staleContact).toBe(before.summary.staleContact - 1);
    });
  });

  // #15869: Log contact on a case, for a Grievance coordinator, says with whom.
  describe("a contact a Grievance coordinator logged on a case", () => {
    const coordinator = [ids.coordinator, ids.coordinatorSession];
    const logWith = (party, { who = coordinator, days = 0, caseId = cases.two, key = randomUUID(), direction = "outbound", summary = " Fictional call " } = {}) => as(...who,
      "select public.coordinator_log_case_contact_with($1,$2,'phone',$3,$4,now() - $5::int * interval '1 day',$6) data", [caseId, party, direction, summary, days, key]);
    const trail = async () => (await db.query("select action, after_value->>'with' as party, after_value->>'contactId' as id from public.coordinator_case_audit where case_id = $1", [cases.two])).rows;
    const logPlain = () => as(...coordinator, "select public.coordinator_log_case_contact($1,'phone','outbound','Fictional call',now()) data", [cases.two]);
    const stored = async () => (await db.query("select contact_with, contact_type, summary, coordinator_id from public.member_case_contacts where case_id = $1 order by created_at, id", [cases.two])).rows;
    const stale = async (hat = "coordinator", ...who) => {
      const result = await queue(hat, ...(who.length ? who : coordinator));
      expect(result.code, result.message).toBe("");
      return result.data.items.find((item) => item.id === `stale_contact:${people.two}`);
    };

    it("saves with whom it was, and says so in the answer and the change trail", async () => {
      const saved = await logWith("management");
      expect(saved, saved.message).toMatchObject({ code: "", data: { caseId: cases.two, with: "management", type: "phone", direction: "outbound", summary: "Fictional call" } });
      expect(await stored()).toEqual([{ contact_with: "management", contact_type: "phone", summary: "Fictional call", coordinator_id: ids.coordinator }]);
      expect(await trail()).toEqual([{ action: "contact_logged", party: "management", id: saved.data.id }]);
    });

    it("keeps the call of an installed app, which does not say", async () => {
      const saved = await logPlain();
      expect(saved, saved.message).toMatchObject({ code: "" });
      expect(saved.data).not.toHaveProperty("with");
      expect(await stored()).toEqual([expect.objectContaining({ contact_with: null })]);
    });

    it.each([[null], [""], ["Member"], ["nobody"]])("refuses %j as the other side", async (party) => {
      expect(await logWith(party)).toEqual({ code: "22023", message: "invalid contact party" });
      expect(await stored()).toEqual([]);
    });

    it("answers the same key and contact with the first entry, and writes nothing again", async () => {
      const key = randomUUID();
      const first = await logWith("member", { key });
      expect(first, first.message).toMatchObject({ code: "" });
      expect(await logWith("member", { key })).toEqual(first);
      expect(await stored()).toHaveLength(1);
      expect(await trail()).toEqual([{ action: "contact_logged", party: "member", id: first.data.id }]);
      // Another key is another contact, with the same words too.
      expect((await logWith("member")).data.id).not.toBe(first.data.id);
      expect(await stored()).toHaveLength(2);
    });

    it("refuses a used key with anything else, and a call without one", async () => {
      const key = randomUUID();
      await logWith("member", { key });
      const mismatch = { code: "22023", message: "contact retry does not match the original contact" };
      for (const other of [{ party: "management" }, { summary: "Other words" }, { direction: "inbound" }, { days: 1 }, { caseId: cases.one }]) {
        expect(await logWith(other.party ?? "member", { key, ...other }), JSON.stringify(other)).toEqual(mismatch);
      }
      // Whoever may not open the case learns nothing from a key either.
      expect((await logWith("member", { key, who: [ids.steward, ids.stewardSession] })).code).toBe("42501");
      expect(await logWith("member", { key: null })).toEqual({ code: "22023", message: "a contact key is required" });
      expect(await stored()).toHaveLength(1);
      expect(await trail()).toHaveLength(1);
    });

    it("refuses an internal contact said to be with the member, and keeps the other internal ones", async () => {
      expect(await logWith("member", { direction: "internal" })).toEqual({ code: "22023", message: "an internal contact is not with the member" });
      expect(await stored()).toEqual([]);
      for (const party of ["management", "other"]) expect((await logWith(party, { direction: "internal" })).code).toBe("");
      expect(await stored()).toHaveLength(2);
    });

    it("refuses whoever may not change the case", async () => {
      for (const who of [[ids.steward, ids.stewardSession], [ids.member, ids.memberSession]]) expect((await logWith("member", { who })).code).toBe("42501");
      expect(await stored()).toEqual([]);
    });

    it("counts as the last contact only when it was with the member", async () => {
      await setting("limits.casework.stale_contact_days", 14);
      const before = await stale();
      expect(before).toMatchObject({ lastContactDays: null });
      await logPlain();
      for (const party of ["management", "other"]) await logWith(party);
      expect(await stale()).toEqual(before);
      await logWith("member", { days: 40 });
      expect(await stale()).toMatchObject({ lastContactDays: 40 });
      await logWith("member", { days: 2 });
      expect(await stale()).toBeUndefined();
    });

    it("tells a Steward, who may not read that log, nothing at all", async () => {
      const before = await queue();
      expect(before.code).toBe("");
      await logWith("member", { days: 40 });
      await logWith("member");
      expect(await queue()).toEqual(before);
    });

    it("tells a coordinator who may not open the case nothing about a contact on it", async () => {
      const hidden = await memberCase("hidden-contact", people.two, { steward: ids.otherSteward, restricted: true });
      const before = await queue("coordinator", ...coordinator);
      expect(before.code, before.message).toBe("");
      expect(before.data.items.find((item) => item.id === `stale_contact:${people.two}`)).toMatchObject({ lastContactDays: null });
      expect((await logWith("member", { caseId: hidden })).code).not.toBe("");
      const contact = (days) => db.query(`insert into public.member_case_contacts(case_id,user_id,coordinator_id,contact_type,direction,summary,contacted_at,contact_with)
        values ($1,$2,$3,'phone','outbound','Fictional call',now() - $4::int * interval '1 day','member')`, [hidden, people.two, ids.otherSteward, days]);
      await contact(40);
      await contact(0);
      expect(await queue("coordinator", ...coordinator)).toEqual(before);
      // The same entries once the case is open to them, so the comparison can fail.
      await db.query("set local session_replication_role = replica");
      await db.query("update public.member_cases set is_restricted=false, restriction_reason=null, restricted_at=null, restricted_by=null where id=$1", [hidden]);
      await db.query("set local session_replication_role = origin");
      expect(await stale()).toBeUndefined();
    });

    it("leaves the fingerprint of a demo case to what was logged, not to the new columns", async () => {
      const fingerprint = async () => (await db.query("select private.demo_seed_case_graph_digest($1) as d", [cases.two])).rows[0].d;
      const empty = await fingerprint();
      await logPlain();
      const logged = await fingerprint();
      expect(logged).not.toBe(empty);
      await db.query("update public.member_case_contacts set contact_with = 'member', log_operation_id = $2 where case_id = $1", [cases.two, randomUUID()]);
      expect(await fingerprint()).toBe(logged);
    });
  });

  // #15869: 'infinity' and '-infinity' are times to PostgreSQL, and no day can be counted to them. Its first
  // and last real times leave its range once a group's clock moves them. One stored by a hand-made call
  // stopped the whole list for everybody whose cases held it.
  describe("a time that no clock can show", () => {
    const earliest = "4714-11-24 00:00:00+00 BC", latest = "294276-12-31 23:59:59.999999+00";
    const refused = ["-infinity", "infinity", earliest, latest];
    const coordinator = [ids.coordinator, ids.coordinatorSession];
    const both = async () => {
      const answers = [await queue(), await queue("coordinator", ...coordinator)];
      for (const answer of answers) expect(answer.code, answer.message).toBe("");
      return answers.map((answer) => answer.data);
    };
    // Past every trigger, as a row that is there already.
    const store = async (sql, params) => {
      await db.query("set local session_replication_role = replica");
      await db.query(sql, params);
      await db.query("set local session_replication_role = origin");
    };
    const step = (due, zone = "America/New_York") => store("insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by,time_zone) values ($1,$2,$3,'filing','Fictional filing',$4::timestamptz,'active',$5,$6) returning id",
      [cases.two, ids.org, chapter, due, ids.steward, zone]);
    const logged = (at, caseId = cases.two) => store(`insert into public.chapter_contact_log(organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at,case_id,created_by)
      values ($1,$2,$3,'member','phone','Check-in','Fictional call',$4::timestamptz,$5,$6)`, [ids.org, chapter, people.two, at, caseId, ids.steward]);
    const contacted = (at) => store("insert into public.member_case_contacts(case_id,user_id,coordinator_id,contact_type,direction,summary,contacted_at,contact_with) values ($1,$2,$3,'phone','outbound','Fictional call',$4::timestamptz,'member')", [cases.two, people.two, ids.coordinator, at]);

    it.each([
      ["a Contact Log entry before all others", () => logged("-infinity")],
      ["a Contact Log entry at the earliest time", () => logged(earliest)],
      ["a contact on the case before all others", () => contacted("-infinity")],
      ["a contact on the case at the earliest time", () => contacted(earliest)],
      ["a step deadline before all others", () => step("-infinity")],
      ["a step deadline after all others", () => step("infinity")],
      ["a step deadline at the earliest time", () => step(earliest)],
      ["a step deadline at the latest time, east of Greenwich", () => step(latest, "Asia/Tokyo")],
    ])("answers as if %s were not there", async (_name, put) => {
      const before = await both();
      await put();
      expect(await both()).toEqual(before);
    });

    it.each(["-infinity", "infinity"])("lists a case whose own deadline is %s as one without a date", async (deadline) => {
      await store("update public.member_cases set deadline = $2::date where id = $1", [cases.two, deadline]);
      for (const data of await both()) expect(data.items.find((item) => item.id === `no_deadline:${cases.two}`)).toMatchObject({ dueDate: null, days: null });
    });

    // Each call saves an ordinary time first, so that a refusal is about the time.
    const saves = {
      "the Contact Log": ["2026-01-05", "invalid contact log", (at) => as(...coordinator, "select public.save_chapter_contact_log(null,'member','phone','Check-in','Fictional call',null,$1::timestamptz,null,$2,null,null,false) data", [at, people.two])],
      "the follow-up of the Contact Log": ["2126-01-05", "invalid contact log", (at) => as(...coordinator, "select public.save_chapter_contact_log(null,'member','phone','Check-in','Fictional call',null,now(),$1::timestamptz,$2,null,null,false) data", [at, people.two])],
      "a contact, as installed apps send it": ["2026-01-05", "invalid contact time", (at) => as(...coordinator, "select public.coordinator_log_case_contact($1,'phone','outbound','Fictional call',$2::timestamptz) data", [cases.two, at])],
      "a contact that says with whom": ["2026-01-05", "invalid contact time", (at) => as(...coordinator, "select public.coordinator_log_case_contact_with($1,'member','phone','outbound','Fictional call',$2::timestamptz,$3) data", [cases.two, at, randomUUID()])],
      "a new step deadline": ["2126-01-05", "deadline out of range", (at) => as(...coordinator, "select to_jsonb(public.casework_create_deadline($1,'filing','Fictional filing',$2::timestamptz)) data", [cases.two, at])],
      "a new step deadline under a key": ["2126-01-05", "deadline out of range", (at) => as(...coordinator, "select to_jsonb(public.casework_create_deadline($1,'filing','Fictional filing',$2::timestamptz,null::timestamptz,$3::uuid)) data", [cases.two, at, randomUUID()])],
    };
    const written = async () => (await db.query(`select (select count(*)::int from public.chapter_contact_log where organization_id = $1) as log, (select count(*)::int from public.member_case_contacts where case_id = $2) as contacts,
      (select count(*)::int from public.casework_deadlines where case_id = $2) as steps, (select count(*)::int from public.casework_deadline_extensions where organization_id = $1) as asked, (select deadline::text from public.member_cases where id = $2) as deadline`, [ids.org, cases.two])).rows[0];

    it.each(Object.entries(saves))("refuses such a time for %s and writes nothing", async (_name, [ordinary, words, save]) => {
      const saved = await save(ordinary);
      expect(saved.code, saved.message).toBe("");
      const before = await written();
      for (const at of refused) expect(await save(at), at).toEqual({ code: "22023", message: words });
      expect(await written()).toEqual(before);
    });

    it("lets an entry that has such a time already be archived as it is, and not be saved again otherwise", async () => {
      await logged("-infinity", null);
      const [{ id }] = (await db.query("select id from public.chapter_contact_log where occurred_at = '-infinity'")).rows;
      const save = (at, archive) => as(...coordinator, "select public.save_chapter_contact_log($1,'member','phone','Check-in','Fictional call',null,$2::timestamptz,null,$3,null,null,$4) data", [id, at, people.two, archive]);
      for (const [at, archive] of [["-infinity", false], [earliest, true]]) expect(await save(at, archive)).toEqual({ code: "22023", message: "invalid contact log" });
      const saved = await save("-infinity", true);
      expect(saved.code, saved.message).toBe("");
      expect((await db.query("select archived_at is not null as archived from public.chapter_contact_log where id = $1", [id])).rows).toEqual([{ archived: true }]);
    });

    it("refuses it for an extension, in whose approval it would become the deadline", async () => {
      await step("2126-01-05");
      const [{ id }] = (await db.query("select id from public.casework_deadlines where case_id = $1", [cases.two])).rows;
      const ask = (at) => as(...coordinator, "select to_jsonb(public.casework_request_deadline_extension($1,$2::timestamptz,'Fictional records request',$3)) data", [id, at, randomUUID()]);
      for (const at of refused) expect(await ask(at), at).toEqual({ code: "22023", message: "invalid extension request" });
      const saved = await ask("2126-02-05");
      expect(saved.code, saved.message).toBe("");
    });

    it("refuses it as a case's deadline, and lets a case that has one already be closed", async () => {
      const update = (deadline, status = null) => as(...coordinator, "select public.coordinator_update_case(p_case_id => $1, p_status => $2, p_deadline => $3::date, p_reason => 'Fictional reason') data", [cases.two, status, deadline]);
      const before = await written();
      expect(await update("infinity")).toEqual({ code: "22023", message: "deadline out of range" });
      expect(await written()).toEqual(before);
      // '-infinity' is how that call leaves the date out.
      expect(await update("-infinity")).toMatchObject({ code: "", data: { deadline: before.deadline } });
      await store("update public.member_cases set deadline = 'infinity' where id = $1", [cases.two]);
      expect(await update("-infinity", "resolved")).toMatchObject({ code: "", data: { status: "resolved" } });
    });

    it("refuses it from a member for their own case", async () => {
      const own = await memberCase("own", ids.member, { steward: null, deadlineDays: 20 });
      const update = (deadline) => as(ids.member, ids.memberSession, "select public.update_my_member_case($1,'active',$2::date) data", [own, deadline]);
      const saved = await update("2126-01-05");
      expect(saved.code, saved.message).toBe("");
      for (const deadline of ["-infinity", "infinity"]) expect(await update(deadline), deadline).toEqual({ code: "22023", message: "deadline out of range" });
      expect((await update(null)).data).toMatchObject({ deadline: null });
    });
  });

  it("ranks the steward's own next actions with the old sort bands", async () => {
    const result = await queue();
    expect(result, result.message).toMatchObject({ code: "", data: { enabled: true } });
    const ids2 = result.data.items.map((item) => item.id);
    // The two never-contacted members tie on score, severity and due date, so
    // the server orders them by item id; their ids are random per run.
    // #9782: case one is due in 2 days with no evidence. Its deadline item is
    // listed once; no second missing-evidence item for the same deadline.
    expect(ids2).toEqual([
      `deadline_risk:${cases.one}`,
      ...[`stale_contact:${people.one}`, `stale_contact:${people.two}`].sort(),
      `weak_strength:${cases.two}`,
    ]);
    expect(result.data.items[0]).toMatchObject({ kind: "deadline_risk", severity: "high", days: 2, memberName: "Proof Member one" });
    expect(result.data.items[3]).toMatchObject({ kind: "weak_strength", severity: "medium", strength: 25 });
    expect(result.data.summary).toMatchObject({ total: 4, urgent: 1, missingOwner: 0, staleContact: 2, missingEvidence: 0, weakStrength: 1 });
    // Another steward's restricted case and the unassigned case never appear.
    expect(JSON.stringify(result.data)).not.toContain(cases.five);
    expect(JSON.stringify(result.data)).not.toContain(cases.four);
    expect(JSON.stringify(result.data)).not.toMatch(/Narrative stays private|Called the member/);
  });

  // BUG-UG-CASE-DEADLINE-MEMBER-AND-STAFF-READ-DIFFERENT-DATES-20261110:
  // a dated item names which deadline it is. A missed step deadline before the
  // case's own deadline is the step with its label; a step on the case's own
  // day stays the case deadline. The member reads the same row.
  it("names the step or case deadline behind each dated item, as the member reads it", async () => {
    const stepDue = (days) => `(((now() at time zone 'America/New_York')::date + ${days}) + time '23:59:59') at time zone 'America/New_York'`;
    const insertStep = (caseId, label, days, status) => db.query(
      `insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by) values ($1,$2,$3,'procedure',$4,${stepDue(days)},$5,$6) returning id`,
      [caseId, ids.org, chapter, label, status, ids.steward],
    );
    await insertStep(cases.two, "Step 1", -1, "missed");
    await insertStep(cases.two, "Step 2", 5, "active");
    await insertStep(cases.two, "Step 0", -3, "met");
    await insertStep(cases.one, "Step 1", 2, "active");
    const result = await queue();
    expect(result, result.message).toMatchObject({ code: "", data: { enabled: true } });
    const today = (await db.query("select (now() at time zone 'America/New_York')::date::text d")).rows[0].d;
    const shift = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
    const byId = Object.fromEntries(result.data.items.map((item) => [item.id, item]));
    expect(byId[`deadline_risk:${cases.two}`]).toMatchObject({ dueKind: "step", dueLabel: "Step 1", dueDate: shift(-1), days: -1, severity: "critical" });
    expect(byId[`weak_strength:${cases.two}`]).toMatchObject({ dueKind: "step", dueLabel: "Step 1", dueDate: shift(-1) });
    // A step on the case's own day is not earlier: the case deadline is named.
    expect(byId[`deadline_risk:${cases.one}`]).toMatchObject({ dueKind: "case", dueLabel: null, dueDate: shift(2), days: 2 });
    expect(byId[`missing_evidence:${cases.one}`]).toBeUndefined();
    // The case owner reads the same open step rows through table RLS.
    const ownerSession = randomUUID();
    await db.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values ($1,$2,now(),now(),'aal1')", [ownerSession, people.two]);
    await db.query("savepoint owner_read");
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: people.two, role: "authenticated", session_id: ownerSession, aal: "aal1" })]);
    await db.query("set local role authenticated");
    const rows = (await db.query("select label, (due_at at time zone 'America/New_York')::date::text due_on, status from public.casework_deadlines where case_id = $1 and status in ('active','extended','missed') order by due_at, label, id", [cases.two])).rows;
    await db.query("reset role");
    await db.query("release savepoint owner_read");
    expect(rows[0]).toEqual({ label: "Step 1", due_on: shift(-1), status: "missed" });
  });

  // Two open steps at the identical moment: the server names the lower id, the
  // order the member clients use too (src/lib/caseNextDeadline.js).
  it("breaks an identical due moment by id, not by label", async () => {
    const moment = `(((now() at time zone 'America/New_York')::date - 1) + time '23:59:59') at time zone 'America/New_York'`;
    const low = "00000000-0000-4000-8000-0000000000a1";
    const high = "00000000-0000-4000-8000-0000000000b2";
    for (const [id, label] of [[high, "Step A"], [low, "Step Z"]]) {
      await db.query(`insert into public.casework_deadlines(id,case_id,organization_id,chapter_id,kind,label,due_at,status,created_by) values ($1,$2,$3,$4,'procedure',$5,${moment},'missed',$6)`, [id, cases.two, ids.org, chapter, label, ids.steward]);
    }
    const result = await queue();
    expect(result, result.message).toMatchObject({ code: "" });
    const item = result.data.items.find((entry) => entry.id === `deadline_risk:${cases.two}`);
    expect(item).toMatchObject({ dueKind: "step", dueLabel: "Step Z", days: -1 });
  });

  // BUG-UG-STEWARD-NEXT-ACTIONS-LIST-CLOSED-STEP-CASES-AND-REPEAT-A-CASE-20261124 (#9782):
  // a case due after the deadline lookahead (7 days) and inside the evidence
  // window (14) with no evidence raises its missing-evidence item, and no
  // deadline item; a case inside the lookahead raises the deadline item only.
  it("lists each deadline once: the deadline item inside the lookahead, the evidence item after it", async () => {
    await db.query("update public.member_cases set deadline = (now() at time zone 'America/New_York')::date + 10 where id = $1", [cases.two]);
    const result = await queue();
    expect(result, result.message).toMatchObject({ code: "", data: { enabled: true } });
    const ids = result.data.items.map((item) => item.id);
    expect(result.data.items.find((item) => item.id === `missing_evidence:${cases.two}`)).toMatchObject({ severity: "high", days: 10 });
    expect(ids).not.toContain(`deadline_risk:${cases.two}`);
    expect(ids).toContain(`deadline_risk:${cases.one}`);
    expect(ids).not.toContain(`missing_evidence:${cases.one}`);
  });

  // #9785: private.organization_limit has
  // no fallback, so the lookahead can be null. Then no deadline item is
  // raised, and the evidence item must stay.
  it("keeps the evidence item when the lookahead setting is null", async () => {
    // The registry default cannot be null (platform_setting_definitions_default_valid),
    // but an organization's stored value has no type check, so a JSON null
    // there reads back as a null limit.
    await setting("limits.casework.deadline_lookahead_days", null);
    expect((await db.query("select private.organization_limit($1, 'limits.casework.deadline_lookahead_days') as lookahead", [ids.org])).rows[0].lookahead).toBeNull();
    const result = await queue();
    expect(result, result.message).toMatchObject({ code: "", data: { enabled: true } });
    const ids2 = result.data.items.map((item) => item.id);
    expect(ids2).not.toContain(`deadline_risk:${cases.one}`);
    expect(result.data.items.find((item) => item.id === `missing_evidence:${cases.one}`)).toMatchObject({ days: 2 });
  });

  // BUG-UG-WHAT-TO-DO-NEXT-DEADLINE-ITEM-DROPS-NO-EVIDENCE-20261124
  // (#9901, a review note): the deadline item stands for the missing-evidence
  // item a case inside the lookahead no longer raises, so it says whether the
  // case has evidence, with the same test as that item: due inside the
  // evidence window (14 days) and no confirmed file still held.
  it("says on the deadline item whether a case due soon has no evidence", async () => {
    const item = async () => {
      const result = await queue();
      expect(result, result.message).toMatchObject({ code: "", data: { enabled: true } });
      return result.data.items.find((entry) => entry.id === `deadline_risk:${cases.one}`);
    };
    expect(await item()).toMatchObject({ days: 2, noEvidence: true });
    // A row with no confirmed_at is an upload that has not finished: the
    // two-phase upload mints it invisible and only its confirm step sets
    // confirmed_at (src/lib/memberApi.js, private file uploads). No screen
    // shows it, so it is not evidence and the line still shows.
    const file = (confirmed) => db.query(
      "insert into public.member_case_files(case_id,user_id,object_name,filename,mime_type,size_bytes,confirmed_at) values ($1,$2,$3,'proof.pdf','application/pdf',100,$4) returning id",
      [cases.one, people.one, `${people.one}/${randomUUID()}.pdf`, confirmed ? new Date() : null],
    );
    await file(false);
    expect(await item()).toMatchObject({ noEvidence: true });
    // Outside the evidence window the item does not say it.
    await setting("limits.casework.evidence_deadline_days", 1);
    expect(await item()).toMatchObject({ noEvidence: false });
    await setting("limits.casework.evidence_deadline_days", null);
    expect(await item()).toMatchObject({ noEvidence: false });
    await setting("limits.casework.evidence_deadline_days", 14);
    await file(true);
    expect(await item()).toMatchObject({ noEvidence: false });
    // Nothing else changes: the case still raises no missing-evidence item,
    // and the summary counts are the same.
    const result = await queue();
    expect(result.data.items.map((entry) => entry.id)).not.toContain(`missing_evidence:${cases.one}`);
    expect(result.data.summary).toMatchObject({ total: 4, urgent: 1, missingEvidence: 0 });
  });

  it("follows the configured limits and the queue switch", async () => {
    await setting("limits.casework.weak_strength_threshold", 20);
    await setting("limits.casework.evidence_deadline_days", 1);
    await setting("limits.casework.stale_contact_days", 1);
    const tuned = await queue();
    const kinds = tuned.data.items.map((item) => item.kind);
    expect(kinds).not.toContain("weak_strength");
    expect(kinds).not.toContain("missing_evidence");
    expect(tuned.data.items.filter((item) => item.kind === "stale_contact")).toHaveLength(3);
    await setting("features.casework.next_action_queue", false);
    expect((await queue()).data).toMatchObject({ enabled: false, items: [] });
  });

  it("does not count a steward message from another organization as contact", async () => {
    await db.query("select set_config('request.jwt.claims', '', true)");
    const conversation = (await db.query("insert into public.member_conversations(user_id,title,organization_id) values ($1,'Other tenant contact',$2) returning id", [people.two, ids.otherOrg])).rows[0].id;
    await db.query("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body) values ($1,$2,'steward','Steward','A message in another tenant')", [conversation, people.two]);
    expect((await queue()).data.items.map((item) => item.id)).toContain(`stale_contact:${people.two}`);
    await db.query("select set_config('request.jwt.claims', '', true)");
    await db.query("update public.member_conversations set organization_id = $2 where id = $1", [conversation, ids.org]);
    expect((await queue()).data.items.map((item) => item.id)).not.toContain(`stale_contact:${people.two}`);
  });

  it("shows owner gaps to coordinators", async () => {
    const result = await queue("coordinator", ids.coordinator, ids.coordinatorSession);
    expect(result, result.message).toMatchObject({ code: "" });
    expect(result.data.items.map((item) => item.id)).toContain(`missing_owner:${cases.four}`);
    expect(JSON.stringify(result.data)).not.toContain(cases.five);
  });

  it("names the authorized case's chapter on every action, including the lead case for stale contact (#9794)", async () => {
    const crossChapter = `${prefix}-c`;
    const crossName = "Fleet Maintenance";
    await db.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values ($1,$2,$1,$3,false,9943)", [crossChapter, crossName, ids.org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [people.one, crossChapter]);
    // New cases take the owner's current chapter. Previously filed cases keep theirs.
    await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [people.one, crossChapter]);
    const crossCase = await memberCase("cross", people.one, { chapterId: crossChapter, steward: null, deadlineDays: -1 });
    const evidenceCase = await memberCase("evidence", people.one, { chapterId: crossChapter, steward: null, deadlineDays: 10 });
    await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [people.one, chapter]);
    const otherOwner = randomUUID();
    await account(otherOwner, { org: ids.otherOrg, chapterId: foreign });
    const foreignCase = await memberCase("foreign", otherOwner, { org: ids.otherOrg, chapterId: foreign, steward: null, deadlineDays: -2 });
    await setting("limits.casework.deadline_lookahead_days", 7);
    await setting("limits.casework.evidence_deadline_days", 14);

    const args = ["coordinator", ids.coordinator, ids.coordinatorSession];
    const result = await queue(...args);
    expect(result, result.message).toMatchObject({ code: "", data: { enabled: true } });
    const { items, summary } = result.data;
    expect(new Set(items.map((item) => item.kind))).toEqual(new Set(["deadline_risk", "missing_owner", "stale_contact", "missing_evidence", "weak_strength"]));
    expect(items.find((item) => item.id === `stale_contact:${people.one}`)).toMatchObject({ caseId: crossCase, openCases: 3 });
    expect(items.every((item) => item.caseId !== cases.five && item.caseId !== foreignCase)).toBe(true);
    expect(items.map((item) => item.chapterName)).toEqual(items.map((item) => [crossCase, evidenceCase].includes(item.caseId) ? crossName : chapter));
    const top = await queue(...args, 1);
    expect(top.data).toMatchObject({ items: [items[0]], summary });

    // #10112: replay the original SQL predicates in this same session. The
    // plan-cache change must preserve the ranked page, counts, and case access
    // as the session alternates between the Coordinator and Steward.
    const predicates = [
      ["chapter_case_staff_readable", "public.member_cases", "learning_period_case_records"],
      ["casework_staff_can_read", "uuid", "unit_committee_scoped_access"],
    ];
    const steward = await queue();
    expect(steward.data).toMatchObject({ enabled: true });
    await db.query("savepoint predecessor");
    try {
      for (const [name, type, migration] of predicates) {
        const { rows: [installed] } = await db.query(
          "select l.lanname from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=$1::regprocedure",
          [`private.${name}(${type})`],
        );
        expect(installed.lanname).toBe("plpgsql");
        const old = loadMigrationSql(migration).match(new RegExp(
          `create (?:or replace )?function private\\.${name}\\([\\s\\S]*?\\$function\\$[\\s\\S]*?\\$function\\$;`, "iu",
        ))?.[0];
        expect(old).toBeTruthy();
        await db.query(old.replace(/^create (?:or replace )?function/iu, "create or replace function"));
      }
      expect(await queue(...args)).toEqual(result);
      expect(await queue()).toEqual(steward);
      expect(await queue(...args, 1)).toEqual(top);
    } finally {
      await db.query("rollback to savepoint predecessor");
      await db.query("release savepoint predecessor");
    }
  });

  it("keeps the attention queue off by default and rolls up members when switched on", async () => {
    expect((await attention()).data).toMatchObject({ enabled: false, members: [], count: 0 });
    await setting("features.attention.guided_portal", true);
    expect((await attention()).data.enabled).toBe(false);
    await setting("features.attention.dashboard", true);
    const result = await attention();
    expect(result, result.message).toMatchObject({ code: "", data: { enabled: true, count: 3, memberSurfaces: false, navigation: false } });
    expect(result.data.members.map((member) => member.memberId)).toEqual([people.one, people.three, people.two]);
    expect(result.data.members[0]).toMatchObject({ reasons: ["deadline_risk", "open_case"], urgency: 90, caseId: cases.one, days: 2, openCases: 1 });
    expect(result.data.breakdown).toEqual({ dueSoon: 1, openWithoutDeadlineRisk: 2 });
    expect(result.data.dominantReason).toBe("open_case");
    await setting("features.attention.member_surfaces", true);
    await setting("features.attention.navigation", true);
    expect((await attention()).data).toMatchObject({ memberSurfaces: true, navigation: true });
  });
});
