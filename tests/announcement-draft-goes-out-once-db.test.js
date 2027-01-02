// @vitest-environment node
// BUG-UNIONGROUND-PREPARED-ANNOUNCEMENT-CAN-GO-OUT-TWICE-20261224 (#16067)
//
// A prepared announcement goes out once. The publish holds the draft, so the
// second of two people sends nothing and is told who sent it and when. That
// needs two connections, so the fixture is committed and removed afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const PUBLISH = "select public.publish_announcement_draft($1,$2,'Meet at the gate.','en',$3,$4,null,null,null,$5::jsonb,$6) v";
const GUIDE = JSON.stringify({ version: 1, title: "Understand the options", start: "Read the proposal",
  finish: "Decide what works for you", steps: [{ type: "decision", label: "Can you attend?", branches: [
    { label: "Available", steps: [{ type: "action", label: "Read the dates" }] },
    { label: "Unavailable", steps: [{ type: "action", label: "Review the alternate date" }] }] }] });

live("a prepared announcement goes out once", () => {
  const url = () => assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  const org = randomUUID();
  const chapter = `draft-once-${org}`;
  const elsewhere = `draft-other-${org}`;
  const people = {};
  let db;

  const connect = async (name) => {
    const client = new pg.Client({ connectionString: url(), application_name: `draft-once-${name}` });
    await client.connect();
    return client;
  };
  const actAs = async (client, person) => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims',$1,true)",
      [JSON.stringify({ sub: person.id, session_id: person.session, role: "authenticated", aal: "aal2" })]);
    await client.query("set local role authenticated");
  };
  const as = async (person, sql, values = []) => {
    await actAs(db, person);
    await db.query("savepoint one_call");
    try {
      const { rows } = await db.query(sql, values);
      return rows[0]?.v;
    } catch (error) {
      await db.query("rollback to savepoint one_call");
      return { code: error.code, message: error.message };
    } finally {
      await db.query("reset role");
    }
  };
  const publish = (person, draft, { title = "Rally on Friday", scope = "chapter", to = chapter, guide = null, key = randomUUID() } = {}) =>
    as(person, PUBLISH, [draft, title, scope, scope === "chapter" ? to : null, guide, key]);
  const look = (person, draft) => as(person, "select public.get_announcement_draft($1) v", [draft]);
  const sent = async (client = db) => Number((await client.query("select count(*) n from public.member_broadcasts where organization_id=$1", [org])).rows[0].n);

  async function waits(probe, client) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await probe.query("select wait_event_type='Lock' w from pg_stat_activity where pid=$1", [client.processID]);
      if (rows[0]?.w) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
  }

  // One event of the chapter with its prepared announcement.
  async function draftOf(client, minutesOld = 0) {
    const event = `draft-event-${randomUUID().slice(0, 12)}`;
    await client.query(`insert into public.member_events(id,title,starts_at,location,summary,order_index,chapter_id)
      values ($1,'Rally',now()+interval '3 days','Gate','Rally',(select coalesce(max(order_index),0)+1 from public.member_events where chapter_id=$2),$2)`, [event, chapter]);
    const { rows } = await client.query(`insert into private.engagement_follow_ups(organization_id,chapter_id,source_kind,source_id,kind,state,title,body,created_at)
      values ($1,$2,'event',$3,'announcement_draft','draft','Rally on Friday','Meet at the gate.',now()-make_interval(mins=>$4)) returning id`, [org, chapter, event, minutesOld]);
    return { id: rows[0].id, event };
  }

  beforeAll(async () => {
    const seed = await connect("seed");
    try {
      await seed.query("begin");
      await seed.query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,'Fictional drafts '||$1::text)", [org]);
      for (const [index, id] of [chapter, elsewhere].entries()) {
        await seed.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,$3)", [id, org, 9971 + index]);
      }
      for (const [name, role] of [["ana", "admin"], ["ben", "admin"], ["cara", null]]) {
        const person = { id: randomUUID(), session: randomUUID() };
        people[name] = person;
        await seed.query("insert into auth.users(id,email) values ($1,$2)", [person.id, `${person.id}@example.invalid`]);
        await seed.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [person.id, chapter, `Fictional ${name}`]);
        await seed.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [person.session, person.id]);
        await seed.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), person.id]);
        await seed.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, person.id]);
        for (const id of [chapter, elsewhere]) {
          await seed.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [person.id, id]);
        }
        if (role) await seed.query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [org, person.id, role]);
      }
      await seed.query("commit");
    } finally {
      await seed.end();
    }
  }, 60_000);

  // The cases with two connections commit what they send.
  let already;
  beforeEach(async () => { db = await connect("case"); await db.query("begin"); already = await sent(); });
  afterEach(async () => { await db.query("rollback").catch(() => {}); await db.end(); });

  afterAll(async () => {
    const cleanup = await connect("cleanup");
    try {
      await cleanup.query("begin");
      await cleanup.query("delete from private.mi1_w2_operation_receipt_rows where organization_id=$1", [org]);
      await cleanup.query("delete from public.engagement_delivery_outbox where source_kind='broadcast' and source_id in (select id from public.member_broadcasts where organization_id=$1)", [org]);
      await cleanup.query("delete from public.member_broadcasts where organization_id=$1", [org]);
      await cleanup.query("delete from private.engagement_follow_ups where organization_id=$1", [org]);
      await cleanup.query("delete from public.member_events where chapter_id=$1", [chapter]);
      // The ledger is append-only for everybody; this fixture's rows go with it.
      await cleanup.query("set local session_replication_role = replica");
      await cleanup.query("delete from public.organization_audit_ledger where organization_id=$1", [org]);
      await cleanup.query("set local session_replication_role = origin");
      await cleanup.query("delete from public.organization_role_grants where organization_id=$1", [org]);
      await cleanup.query("delete from auth.users where id = any($1::uuid[])", [Object.values(people).map((person) => person.id)]);
      await cleanup.query("delete from public.member_chapter_memberships where chapter_id = any($1)", [[chapter, elsewhere]]);
      await cleanup.query("delete from public.organization_memberships where organization_id=$1", [org]);
      await cleanup.query("delete from private.dues_financial_identity_selections where organization_id=$1", [org]);
      await cleanup.query("delete from public.dues_member_subjects where organization_id=$1", [org]);
      await cleanup.query("delete from public.org_security_policy where organization_id=$1", [org]);
      await cleanup.query("delete from public.chapters where organization_id=$1", [org]);
      await cleanup.query("delete from public.organizations where id=$1", [org]);
      await cleanup.query("commit");
    } finally {
      await cleanup.end();
    }
  }, 60_000);

  it("lets the second of two people who publish at once send nothing, and says who sent it and when", async () => {
    const first = await connect("first");
    const second = await connect("second");
    const probe = await connect("probe");
    try {
      const { id: draft } = await draftOf(probe);
      await first.query("begin");
      await actAs(first, people.ana);
      const mine = (await first.query(PUBLISH, [draft, "Rally on Friday", "chapter", chapter, null, randomUUID()])).rows[0].v;
      expect(mine).toMatchObject({ broadcastId: expect.stringMatching(/^bc-/), draft: { state: "published", resolvedByYou: true } });
      await second.query("begin");
      await second.query("set local lock_timeout = '20s'");
      await actAs(second, people.ben);
      const pressed = second.query(PUBLISH, [draft, "Rally on Friday, 5 PM", "chapter", chapter, null, randomUUID()]);
      pressed.catch(() => {});
      expect(await waits(probe, second)).toBe(true);
      await first.query("commit");
      const theirs = (await pressed).rows[0].v;
      await second.query("commit");
      expect(theirs).toEqual({ draft: { id: draft, state: "published", resolvedAt: expect.any(String), resolvedBy: "Fictional ana", resolvedByYou: false } });
      expect(Date.parse(theirs.draft.resolvedAt)).toBe(Date.parse(mine.draft.resolvedAt));
      expect(await sent(probe)).toBe(1);
    } finally {
      for (const client of [first, second, probe]) await client.end();
    }
  }, 60_000);

  // The two above may also have met in the queue that all saves share.
  it("waits for the draft itself when a colleague is dismissing it", async () => {
    const colleague = await connect("colleague");
    const second = await connect("waiting");
    const probe = await connect("probe");
    try {
      const { id: draft } = await draftOf(probe);
      await colleague.query("begin");
      await colleague.query("update private.engagement_follow_ups set state='dismissed', resolved_at=now() where id=$1", [draft]);
      const before = await sent(probe);
      await second.query("begin");
      await second.query("set local lock_timeout = '20s'");
      await actAs(second, people.ben);
      const pressed = second.query(PUBLISH, [draft, "Rally on Friday", "chapter", chapter, null, randomUUID()]);
      pressed.catch(() => {});
      expect(await waits(probe, second)).toBe(true);
      await colleague.query("commit");
      expect((await pressed).rows[0].v).toEqual({ draft: expect.objectContaining({ state: "dismissed", resolvedBy: null }) });
      await second.query("commit");
      expect(await sent(probe)).toBe(before);
    } finally {
      for (const client of [colleague, second, probe]) await client.end();
    }
  }, 60_000);

  it.each([
    ["the chapter", { scope: "chapter" }, { audience_scope: "chapter", decision_guide: null }],
    ["the whole organization", { scope: "organization" }, { audience_scope: "organization", decision_guide: null }],
    ["the chapter with a guide", { scope: "chapter", guide: GUIDE }, { audience_scope: "chapter", decision_guide: expect.objectContaining({ version: 1 }) }],
  ])("publishes to %s through its own writer and marks the draft", async (_name, options, row) => {
    const { id: draft } = await draftOf(db);
    const { broadcastId, draft: answer } = await publish(people.ana, draft, options);
    expect(answer).toMatchObject({ id: draft, state: "published", resolvedBy: "Fictional ana", resolvedByYou: true });
    expect((await db.query("select title, audience_scope, decision_guide from public.member_broadcasts where id=$1", [broadcastId])).rows)
      .toEqual([{ title: "Rally on Friday", ...row }]);
    expect(await look(people.ben, draft)).toMatchObject({ state: "published", resolvedBy: "Fictional ana", resolvedByYou: false });
    const { rows } = await db.query("select actor_user_id, metadata from public.organization_audit_ledger where organization_id=$1 and entity_id=$2", [org, draft]);
    expect(rows).toEqual([{ actor_user_id: people.ana.id, metadata: { status: "published" } }]);
  });

  it.each([["without", null], ["with", GUIDE]])("gives the same notice back after a lost answer, %s a guide", async (_name, guide) => {
    const { id: draft } = await draftOf(db);
    const key = randomUUID();
    const first = await publish(people.ana, draft, { key, guide });
    expect(await publish(people.ana, draft, { key, guide })).toEqual(first);
    // Changed words under the same key are refused, as every notice does.
    expect(await publish(people.ana, draft, { key, guide, title: "Rally moved" })).toMatchObject({ code: "22023", message: "idempotency key reused for a different request" });
    // A new key of the same person is a second notice: nothing goes out.
    expect(await publish(people.ana, draft, { guide })).toEqual({ draft: expect.objectContaining({ state: "published", resolvedByYou: true }) });
    expect(await sent()).toBe(already + 1);
  });

  it("sends nothing for a dismissed draft or one whose event was cancelled", async () => {
    const dismissed = await draftOf(db);
    expect(await as(people.ben, "select public.resolve_announcement_draft($1,'dismissed') v", [dismissed.id])).toMatchObject({ state: "dismissed" });
    expect(await publish(people.ana, dismissed.id)).toEqual({ draft: expect.objectContaining({ state: "dismissed", resolvedBy: "Fictional ben", resolvedByYou: false }) });
    const cancelled = await draftOf(db);
    await db.query("update public.member_events set cancelled_at=now() where id=$1", [cancelled.event]);
    expect(await publish(people.ana, cancelled.id)).toEqual({ draft: expect.objectContaining({ state: "event_cancelled", resolvedAt: null, resolvedBy: null }) });
    expect(await sent()).toBe(already);
  });

  it("finds and publishes a draft with 25 newer ones above it", async () => {
    const { id: oldest } = await draftOf(db, 600);
    for (let index = 0; index < 25; index += 1) await draftOf(db, index);
    const listed = await as(people.ana, "select public.list_announcement_drafts() v");
    expect(listed.drafts).toHaveLength(20);
    expect(listed.drafts.map((draft) => draft.id)).not.toContain(oldest);
    expect(await look(people.ana, oldest)).toEqual({ id: oldest, state: "draft", resolvedAt: null, resolvedBy: null, resolvedByYou: false });
    expect(await publish(people.ana, oldest)).toMatchObject({ broadcastId: expect.any(String) });
  });

  it("keeps the draft when the notice itself is refused", async () => {
    const { id: draft } = await draftOf(db);
    expect(await publish(people.ana, draft, { title: "x".repeat(121) })).toMatchObject({ code: "22023" });
    expect(await publish(people.ana, draft, { scope: "nobody" })).toMatchObject({ code: "22023" });
    expect(await look(people.ana, draft)).toMatchObject({ state: "draft" });
    expect(await sent()).toBe(already);
  });

  it("tells a member, or an officer with another chapter open, nothing about the draft", async () => {
    const { id: draft } = await draftOf(db);
    expect(await look(people.cara, draft)).toMatchObject({ code: "42501" });
    expect(await publish(people.cara, draft)).toMatchObject({ code: "42501" });
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [people.ben.id, elsewhere]);
    const unknown = { code: "22023", message: "draft unavailable" };
    expect(await look(people.ben, draft)).toEqual(unknown);
    expect(await publish(people.ben, draft)).toEqual(unknown);
    expect(await look(people.ben, randomUUID())).toEqual(unknown);
    expect(await sent()).toBe(already);
  });
});
