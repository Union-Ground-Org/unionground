// @vitest-environment node
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.REQUIRE_DB_REPAIR_PROOFS === "1" ? describe : describe.skip;
const RPC = "public.get_my_analytics_counted_events(uuid,integer,timestamptz,text)";

live("My reports counted events: the authenticated member's own ledger", () => {
  let db;
  const world = {};

  async function actor(chapter, org) {
    const id = randomUUID(), session = randomUUID();
    await db.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Proof Member' where id=$1", [id, chapter]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active')", [id, chapter]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [org, id]);
    return { id, session };
  }

  async function as(person, query, params = [], role = "authenticated") {
    await db.query("savepoint caller");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(person
        ? { sub: person.id, role, aal: "aal2", session_id: person.session } : { role })]);
      await db.query(`set local role ${role}`);
      const result = await db.query(query, params);
      await db.query("reset role");
      await db.query("release savepoint caller");
      return { value: result.rows[0]?.value };
    } catch (error) {
      await db.query("rollback to savepoint caller");
      await db.query("release savepoint caller");
      return { code: error.code, message: error.message };
    }
  }

  const read = (person = world.member, org = world.orgA, size = 25, cursor = null) => as(person,
    "select public.get_my_analytics_counted_events($1,$2,$3,$4) as value",
    [org, size, cursor?.occurredAt ?? null, cursor?.id ?? null]);
  const score = () => as(world.member, "select public.get_my_analytics_report_card() as value");
  async function event(type, age = "1 day", person = world.member, org = world.orgA) {
    await db.query(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      values ($1,$2,$3,$4,$5,now()-$6::interval)`,
    [org, person.id, org === world.orgA ? world.chapterA : world.chapterB, type, randomUUID(), age]);
  }

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false,
      application_name: "my-report-counted-events-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout='30s'");
    for (const suffix of ["A", "B"]) {
      const org = randomUUID(), chapter = `counted-${org}`;
      world[`org${suffix}`] = org; world[`chapter${suffix}`] = chapter;
      await db.query("insert into public.organizations(id,slug,name) values ($1,$2,$2)", [org, chapter]);
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$1,$1,$2,$3)", [chapter, org, suffix === "A" ? 98901 : 98902]);
    }
    world.member = await actor(world.chapterA, world.orgA);
    world.other = await actor(world.chapterA, world.orgA);
    world.outsider = await actor(world.chapterB, world.orgB);
  }, 30_000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => {
    if (!db) return;
    await db.query("rollback").catch(() => {});
    await db.end();
  });

  it("grants only authenticated execution, keeping the underlying ledger private", async () => {
    const result = await db.query(`select
      has_function_privilege('authenticated',$1,'EXECUTE') as member,
      has_function_privilege('anon',$1,'EXECUTE') as anon,
      has_function_privilege('service_role',$1,'EXECUTE') as service,
      has_table_privilege('authenticated','public.organization_engagement_events','SELECT') as ledger,
      (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=$1::regprocedure) as guarded`, [RPC]);
    expect(result.rows[0]).toEqual({ member: true, anon: false, service: false, ledger: false, guarded: true });
    expect((await as(null, "select public.get_my_analytics_counted_events($1) as value", [world.orgA], "anon")).code).toBe("42501");
  });

  it("refuses missing identity, missing session, null scope and foreign scope", async () => {
    expect((await read(null)).code).toBe("42501");
    expect((await read({ ...world.member, session: randomUUID() })).code).toBe("42501");
    expect((await read(world.member, null)).code).toBe("42501");
    expect((await read(world.member, world.orgB)).code).toBe("42501");
    expect((await read(world.outsider, world.orgA)).code).toBe("42501");
  });

  it("refuses inactive membership and an archived organization", async () => {
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where organization_id=$1 and user_id=$2", [world.orgA, world.member.id]);
    expect((await read()).code).toBe("42501");
    await db.query("update public.organization_memberships set status='active',revoked_at=null where organization_id=$1 and user_id=$2", [world.orgA, world.member.id]);
    await db.query("update public.organizations set status='archived' where id=$1", [world.orgA]);
    expect((await read()).code).toBe("42501");
  });

  it("requires step-up for an organization-restricted PIN session", async () => {
    await db.query("update public.platform_setting_definitions set release_at='2000-01-01' where key='features.security.member_pin_restricted_sessions'");
    await db.query(`insert into public.organization_setting_values(organization_id,setting_key,value)
      values ($1,'features.security.member_pin_restricted_sessions','true'::jsonb)
      on conflict(organization_id,setting_key) do update set value=excluded.value`, [world.orgA]);
    await db.query("insert into private.member_pin_sessions(session_id,user_id) values ($1,$2)", [world.member.session, world.member.id]);
    expect(await read()).toMatchObject({ code: "42501", message: "step-up required" });
  });

  it("returns an honest empty list without turning readiness into activity", async () => {
    expect(await read()).toEqual({ value: { locked: false, readAt: expect.any(String),
      events: [], participationCount: 0, followThroughCount: 0, nextCursor: null } });
    expect((await score()).value.overall).toBeNull();
  });

  it("lists only this member in this organization, with exactly the existing score's event kinds", async () => {
    const kinds = ["meeting_check_in", "qa_contribution", "poll_vote", "survey_response", "event_rsvp", "authorized_contact"];
    for (const kind of kinds) await event(kind);
    await event("page_view");
    await event("survey_response", "1 day", world.other);
    await event("survey_response", "1 day", world.member, world.orgB);
    const before = await score(), result = await read();
    expect(result.value.participationCount).toBe(6);
    expect(result.value.followThroughCount).toBe(3);
    expect(result.value.events.map((item) => item.eventType).sort()).toEqual([...kinds].sort());
    for (const item of result.value.events) {
      expect(Object.keys(item).sort()).toEqual(["id", "eventType", "occurredAt", "participation", "followThrough"].sort());
      expect(item.id).toMatch(/^[a-f0-9]{64}$/u);
      expect(item.participation).toBe(true);
      expect(item.followThrough).toBe(["authorized_contact", "survey_response", "event_rsvp"].includes(item.eventType));
    }
    expect(before.value).toMatchObject({ overall: 73, participation: 60, profileReadiness: 100, followThrough: 60 });
    expect(await score()).toEqual(before);
    expect(await read()).toEqual(result);
  });

  it("uses inclusive 180/90-day boundaries and preserves the score's treatment of future entries", async () => {
    for (const age of ["180 days", "180 days 0.000001 seconds", "90 days", "90 days 0.000001 seconds", "-1 day"]) {
      await event("authorized_contact", age);
    }
    const { value } = await read();
    expect(value.participationCount).toBe(4);
    expect(value.followThroughCount).toBe(2);
    expect(value.events.filter((item) => item.followThrough)).toHaveLength(2);
    expect((await score()).value).toMatchObject({ participation: 40, followThrough: 40, overall: 60 });
  });

  it("paginates equal timestamps without gaps, with totals independent of page size and score caps", async () => {
    await db.query(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      select $1,$2,$3,'event_rsvp','counted-pagination-'||n,now() from generate_series(1,130) n`, [world.orgA, world.member.id, world.chapterA]);
    const first = (await read()).value;
    expect(first.events).toHaveLength(25);
    expect(first.participationCount).toBe(130);
    expect(first.followThroughCount).toBe(130);
    const second = (await read(world.member, world.orgA, 100, first.nextCursor)).value;
    const last = (await read(world.member, world.orgA, 100, second.nextCursor)).value;
    expect(second.events).toHaveLength(100);
    expect(last.events).toHaveLength(5);
    expect(last.nextCursor).toBeNull();
    const ids = [...first.events, ...second.events, ...last.events].map((item) => item.id);
    expect(new Set(ids).size).toBe(130);
    expect(ids).toEqual([...ids].sort().reverse());
    expect(last.participationCount).toBe(130);
    expect((await read(world.member, world.orgA, 100000)).value.events).toHaveLength(100);
    expect((await read(world.member, world.orgA, 0)).value.events).toHaveLength(1);
    expect((await read(world.member, world.orgA, null)).value.events).toHaveLength(25);
    expect((await score()).value).toMatchObject({ overall: 100, participation: 100, followThrough: 100 });
  });

  it("orders moments before ids and retains sub-millisecond cursor precision", async () => {
    await event("event_rsvp", "1 day 0.000001 seconds");
    await event("event_rsvp", "1 day");
    await event("event_rsvp", "2 days");
    const first = (await read(world.member, world.orgA, 1)).value;
    const second = (await read(world.member, world.orgA, 1, first.nextCursor)).value;
    const third = (await read(world.member, world.orgA, 1, second.nextCursor)).value;
    expect(first.events[0].occurredAt).not.toBe(second.events[0].occurredAt);
    expect(new Set([first, second, third].map((page) => page.events[0].id)).size).toBe(3);
    expect(third.nextCursor).toBeNull();
  });

  it("round-trips a positive-infinity cursor without gaps or duplicate events", async () => {
    await db.query(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      select $1,$2,$3,'event_rsvp','infinite-cursor-'||n,'infinity'::timestamptz from generate_series(1,3) n`,
    [world.orgA, world.member.id, world.chapterA]);
    await event("event_rsvp");
    await db.query(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      values ($1,$2,$3,'event_rsvp','negative-infinity','-infinity'::timestamptz)`,
    [world.orgA, world.member.id, world.chapterA]);
    const first = (await read(world.member, world.orgA, 2)).value;
    expect(first).toMatchObject({ participationCount: 4, followThroughCount: 4,
      nextCursor: { occurredAt: "infinity", id: expect.any(String) } });
    const second = await read(world.member, world.orgA, 2, first.nextCursor);
    expect(second).toEqual({ value: expect.objectContaining({ participationCount: 4,
      followThroughCount: 4, nextCursor: null, events: expect.any(Array) }) });
    expect(second.value.events).toHaveLength(2);
    const events = [...first.events, ...second.value.events];
    expect(new Set(events.map((item) => item.id)).size).toBe(4);
    expect(events.filter((item) => item.occurredAt === "infinity")).toHaveLength(3);
    expect(events.every((item) => item.participation && item.followThrough)).toBe(true);
    expect((await score()).value).toMatchObject({ participation: 40, followThrough: 80 });
  });

  it.each(["survey_response", "poll_vote"])("keeps the personal score usable with an infinite %s and omits unknowable recency", async (kind) => {
    await db.query(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      values ($1,$2,$3,$4,'infinite-score','infinity'::timestamptz)`, [world.orgA, world.member.id, world.chapterA, kind]);
    const followThrough = kind === "survey_response" ? 20 : 0;
    expect(await score()).toEqual({ value: {
      overall: Math.round((10 + 100 + followThrough) / 3), participation: 10, profileReadiness: 100, followThrough,
      generatedAt: expect.any(String), signals: [{ label: "Protected activities (180 days)", value: 1 }],
    } });
  });

  it("keeps a real infinite steward contact counted without exposing its notes or failing the score", async () => {
    const id = randomUUID();
    await db.query(`insert into public.chapter_contact_log(id,organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at,created_by)
      values ($1,$2,$3,$4,'member','phone','Private purpose','Private notes','infinity'::timestamptz,$5)`,
    [id, world.orgA, world.chapterA, world.member.id, world.other.id]);
    expect(await score()).toEqual({ value: { overall: 43, participation: 10, profileReadiness: 100, followThrough: 20,
      generatedAt: expect.any(String), signals: [{ label: "Protected activities (180 days)", value: 1 }] } });
    const result = (await read()).value;
    expect(result).toMatchObject({ participationCount: 1, followThroughCount: 1,
      events: [expect.objectContaining({ eventType: "authorized_contact", occurredAt: "infinity" })] });
    expect(JSON.stringify(result)).not.toMatch(/Private|summary|purpose/u);
    expect(JSON.stringify(result)).not.toContain(id);
    await db.query("update public.chapter_contact_log set archived_at=now() where id=$1", [id]);
    expect((await score()).value.overall).toBeNull();
  });

  it("excludes negative infinity, preserves finite recency and never uses a foreign member's infinite activity", async () => {
    await db.query(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
      values ($1,$2,$3,'survey_response','negative-infinite-score','-infinity'::timestamptz)`, [world.orgA, world.member.id, world.chapterA]);
    expect((await score()).value.overall).toBeNull();
    await event("survey_response", "2 days");
    for (const [org, person, chapter] of [[world.orgA, world.other, world.chapterA], [world.orgB, world.member, world.chapterB]]) {
      await db.query(`insert into public.organization_engagement_events(organization_id,user_id,chapter_id,event_type,source_id,occurred_at)
        values ($1,$2,$3,'survey_response','foreign-infinite-score','infinity'::timestamptz)`, [org, person.id, chapter]);
    }
    expect(await score()).toEqual({ value: { overall: 43, participation: 10, profileReadiness: 100, followThrough: 20,
      generatedAt: expect.any(String), signals: [{ label: "Protected activities (180 days)", value: 1 }, { label: "Days since last activity", value: 2 }] } });
  });

  it.each([
    ["2026-01-01T00:00:00Z", null], [null, "a".repeat(64)],
    ["-infinity", "a".repeat(64)], ["2026-01-01T00:00:00Z", "foreign-source-id"],
  ])("rejects a malformed cursor (%s, %s)", async (at, id) => {
    expect((await as(world.member, "select public.get_my_analytics_counted_events($1,25,$2,$3) as value", [world.orgA, at, id])).code).toBe("22023");
  });

  it("a forged well-formed cursor changes position but never member or organization scope", async () => {
    await event("event_rsvp");
    await event("survey_response", "2 days", world.other);
    await event("survey_response", "2 days", world.member, world.orgB);
    const own = (await read()).value;
    expect(own).toMatchObject({ participationCount: 1, followThroughCount: 1,
      events: [expect.objectContaining({ eventType: "event_rsvp" })] });
    expect((await read(world.member, world.orgA, 25, { occurredAt: "2999-01-01T00:00:00Z", id: "f".repeat(64) })).value).toEqual(own);
  });

  it("includes a real steward contact without its private fields and retracts it on archive", async () => {
    const id = randomUUID();
    await db.query(`insert into public.chapter_contact_log(id,organization_id,chapter_id,subject_user_id,contact_kind,channel,purpose,summary,occurred_at,created_by)
      values ($1,$2,$3,$4,'member','phone','Private purpose','Private notes',now(),$5)`,
    [id, world.orgA, world.chapterA, world.member.id, world.other.id]);
    const before = (await read()).value;
    expect(before.events).toEqual([expect.objectContaining({ eventType: "authorized_contact", participation: true, followThrough: true })]);
    expect(JSON.stringify(before)).not.toMatch(/Private|contact:|source_id|summary|purpose|created_by/u);
    expect(JSON.stringify(before)).not.toContain(id);
    expect((await score()).value).toMatchObject({ participation: 10, followThrough: 20 });
    await db.query("update public.chapter_contact_log set archived_at=now() where id=$1", [id]);
    expect((await read()).value).toMatchObject({ events: [], participationCount: 0, followThroughCount: 0 });
    expect((await score()).value.overall).toBeNull();
  });

  it("withdrawn RSVPs disappear from the list and the unchanged report together", async () => {
    const id = `counted-${randomUUID()}`;
    await db.query(`insert into public.member_events(id,title,starts_at,location,summary,check_in_code,order_index,chapter_id)
      values ($1,'Proof event',now(),'Hall','Proof','SG-C989PRF',98901,$2)`, [id, world.chapterA]);
    await db.query("insert into public.member_event_rsvps(event_id,user_id,status) values ($1,$2,'going')", [id, world.member.id]);
    expect((await read()).value).toMatchObject({ participationCount: 1, followThroughCount: 1 });
    await db.query("update public.member_event_rsvps set status='not_going' where event_id=$1 and user_id=$2", [id, world.member.id]);
    expect((await read()).value).toMatchObject({ participationCount: 0, followThroughCount: 0, events: [] });
    expect((await score()).value.overall).toBeNull();
  });

  it.each([false, true])("hides events and totals under the quarterly gate and releases them only after submission (shifted report quarter: %s)", async (shiftQuarter) => {
    if (shiftQuarter) {
      // Transaction-local definition, restored by the scenario rollback. Force
      // a different quarter so current_date cannot accidentally pass the proof.
      await db.query(`create or replace function private.report_day(p_organization_id uuid, p_chapter_id text, p_at timestamptz)
        returns date language sql stable set search_path = '' as $proof_clock$
        select (pg_catalog.date_trunc('quarter', p_at) + interval '3 months')::date
        $proof_clock$`);
    }
    await event("event_rsvp");
    const survey = randomUUID();
    await db.query(`insert into public.organization_surveys(id,organization_id,title,status,cadence,period_key,created_by)
      values ($1,$2,'Quarterly check-in','open','quarterly',
      to_char(private.report_day($2,null,now()),'YYYY')||'-Q'||date_part('quarter',private.report_day($2,null,now()))::integer,$3)`, [survey, world.orgA, world.other.id]);
    expect((await score()).value.locked).toBe(true);
    expect(await read()).toEqual({ value: { locked: true, reason: "quarterly_survey_gate", readAt: expect.any(String),
      events: [], participationCount: null, followThroughCount: null, nextCursor: null } });
    await db.query(`insert into public.organization_survey_sessions(organization_id,survey_id,respondent_user_id,status,submitted_at)
      values ($1,$2,$3,'submitted',now())`, [world.orgA, survey, world.member.id]);
    expect((await read()).value).toMatchObject({ locked: false, participationCount: 2, followThroughCount: 2 });
    expect((await score()).value.overall).toBe(53);
  });
});
