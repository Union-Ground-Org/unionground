// @vitest-environment node
// #14987: the Regional rep has its
// own Compass hourly limit row, and reads Pulse (a region level) and Chapter
// health for the chapters its assigned region covers, read only, under the same
// privacy floors. A Regional rep with no region reads no figures; a chapter
// outside the region is refused in the database. R7.4A (mentions) is held.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";

const migration = readFileSync(new URL("../supabase/migrations/20261218258000_regional_rep_compass_limit_and_region_figures.sql", import.meta.url), "utf8");
const MESH = "union-ground-mesh";
const ALIAS = "union-ground/compass-mesh:v1";
const READ_ONLY = "Pulse is read-only for a Regional rep. Nothing was saved.";
const NO_REGION = "Pulse for a Regional rep needs an assigned region. An Advisor or Admin assigns one.";
const REGION_ONLY = "A Regional rep reads Pulse for its region's chapters only.";

describe("Regional rep Compass limit and region figures (#14987): migration text", () => {
  it("guards its predecessors and leaves the mention list and channel reads untouched (R7.4A held)", () => {
    for (const sig of ["public.get_compass_ai_governance()", "public.reserve_compass_ai_request(uuid, text, text, boolean, boolean)",
      "private.pulse_chart_spec(jsonb, text, text)", "public.get_chapter_health_portfolio()"]) {
      expect(migration).toContain(`unreviewed predecessor: ${sig}`);
    }
    expect(migration).toContain("unreviewed constraint: compass_ai_role_limits_role_check");
    expect(migration).not.toMatch(/function public\.list_channel_mention_candidates|function private\.channel_member_can_read_space|function private\.prepare_chapter_post_mentions/i);
    // #14923 line 1 (the coverage line's organization lookup) is its own
    // record's pull request (#15008, 244000); this file leaves it alone.
    expect(migration).not.toMatch(/function public\.list_regional_notice_groups/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Regional rep Compass limit and region figures (#14987) on an owned disposable database", () => {
  let db, org, root, north, south, northChapter, northTwo, southChapter;
  let operator, admin, advisor, rep, noRegionRep;
  const sessions = new Map();
  const members = { north: [], northTwo: [], south: [] };
  async function fixture(sql, values = []) {
    await db.query("savepoint fixture_write");
    await db.query("set local session_replication_role = replica");
    try { return await db.query(sql, values); }
    catch (error) { await db.query("rollback to savepoint fixture_write"); throw error; }
    finally { await db.query("set local session_replication_role = origin"); }
  }
  async function as(user, sql, values = []) {
    await db.query("savepoint request");
    try {
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", aal: "aal2", session_id: sessions.get(user) })]);
      await db.query("set local role authenticated");
      const result = await db.query(sql, values);
      await db.query("reset role"); await db.query("release savepoint request");
      return { code: "", value: result.rows[0]?.v };
    } catch (error) {
      await db.query("rollback to savepoint request"); await db.query("reset role");
      return { code: error.code, message: error.message };
    }
  }
  async function person(id, chapter) {
    await db.query("insert into auth.users(id,email) values ($1::uuid,$1::text||'@example.invalid')", [id]);
    await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, `Fictional person ${id.slice(0, 8)}`]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [id, chapter]);
    const session = randomUUID(); sessions.set(id, session);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
  }
  // An organization member with no chapter: region reach must not need one.
  async function chapterlessPerson(id) {
    await db.query("insert into auth.users(id,email) values ($1::uuid,$1::text||'@example.invalid')", [id]);
    await db.query("update public.member_profiles set chapter_id=null, full_name=$2 where id=$1", [id, `Fictional person ${id.slice(0, 8)}`]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    const session = randomUUID(); sessions.set(id, session);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
  }
  const spec = (extra = {}) => ({ version: 1, measure: "published_actions", breakdown: "month", period: "3m", form: "bars", ...extra });
  const preview = (user, hat, s) => as(user, "select public.preview_pulse_chart($1,$2) v", [s, hat]);
  const total = (result) => (result.value?.rows || []).reduce((sum, row) => sum + Number(row.value), 0);
  const portfolio = async (user) => (await as(user, "select public.get_chapter_health_portfolio() v")).value;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "regional-rep-compass-figures-proof" });
    await db.connect(); await db.query("begin"); await db.query("set local statement_timeout='60s'");
    await releaseCalendarHolds(db);
    [org, root, north, south, operator, admin, advisor, rep, noRegionRep] = Array.from({ length: 9 }, () => randomUUID());
    northChapter = `rrf-north-${org}`; northTwo = `rrf-north2-${org}`; southChapter = `rrf-south-${org}`;
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional figures proof')", [org, `rrf-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Fictional North chapter',$1,189001,$4),($2,'Fictional North hills chapter',$2,189002,$4),($3,'Fictional South chapter',$3,189003,$4)", [northChapter, northTwo, southChapter, org]);
    await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,null,'Union','union',null),($3,$1,$2,'North','region',null),($4,$1,$2,'South','region',null),($5,$1,$3,'North city','chapter',$8),($6,$1,$3,'North hills','chapter',$9),($7,$1,$4,'South town','chapter',$10)",
      [org, root, north, south, randomUUID(), randomUUID(), randomUUID(), northChapter, northTwo, southChapter]);
    // The rep lives in the South chapter: its region reach must not depend on membership.
    await person(admin, northChapter); await person(advisor, northChapter); await person(rep, southChapter); await person(noRegionRep, southChapter); await person(operator, northChapter);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2),($1,$3,'advisor',$2),($1,$4,'regional_rep',$2),($1,$5,'regional_rep',$2)", [org, admin, advisor, rep, noRegionRep]);
    expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, rep, north])).toMatchObject({ code: "" });
    for (const [key, chapter, count] of [["north", northChapter, 26], ["northTwo", northTwo, 26], ["south", southChapter, 26]]) {
      members[key] = Array.from({ length: count }, () => randomUUID());
      await db.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id", [members[key]]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=any($1::uuid[])", [members[key], chapter]);
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) select $2,id,'active' from unnest($1::uuid[]) id on conflict do nothing", [members[key], org]);
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$2,'active' from unnest($1::uuid[]) id on conflict(user_id,chapter_id) do update set status='active'", [members[key], chapter]);
      const action = randomUUID();
      await fixture("insert into public.digital_actions(id,organization_id,chapter_id,action_kind,title,summary,status,published_at,created_by,updated_by) values($1,$2,$3,'petition','Fictional action','Fictional action','published',now(),$4,$4)", [action, org, chapter, admin]);
      await fixture("insert into public.digital_action_participants(organization_id,action_id,user_id,participation_kind,joined_at) select $1,$2,id,'signature',now() from unnest($3::uuid[]) id", [org, action, members[key]]);
      await fixture("insert into public.chapter_health_snapshots(chapter_id,measured_on,member_count,participation,case_timeliness,steward_capacity,training_coverage,communication_reach,governance_readiness,score,created_by) values ($1,current_date,30,60,60,60,60,60,60,61,$2)", [chapter, advisor]);
      await fixture("insert into public.chapter_health_coaching(chapter_id,author_id,summary,attention_level) values ($1,$2,'Fictional coaching note for the chapter','watch')", [chapter, advisor]);
    }
    // Compass: enabled, attested, and an operator who may set role limits.
    await fixture("insert into private.compass_platform_operators(user_id,granted_note,granted_at) values ($1,'Fictional operator',now())", [operator]);
    await db.query("update public.compass_ai_policy set enabled = true where id = true");
    await db.query("update public.compass_ai_role_limits set hourly_limit = 5 where role = 'member'");
    await db.query(`insert into public.compass_ai_provider_attestations
        (status, gateway, model, zero_data_retention, disallow_prompt_training, evidence_ref, expires_at, attested_by)
      values ('verified', $1, $2, true, true, 'sha256:${"c".repeat(64)} https://answers.example.org', now() + interval '1 day', $3)`, [MESH, ALIAS, operator]);
  }, 120000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("limits the rollup, chapter drilldown and private visit log to current regional coverage (#14677)", async () => {
    await db.query("savepoint region_views");
    try {
      const view = (user, chapter = null, key = null, note = null) => as(user,
        "select public.regional_chapter_views($1,$2,null,$3,case when $3::uuid is not null then current_date - 1 end,$4,'Call back') v",
        [org, chapter, key, note]);
      const key = randomUUID();
      await fixture("update public.chapter_health_snapshots set member_count=50, participation=90, case_timeliness=53 where chapter_id=$1", [northTwo]);
      const summary = await view(rep);
      expect(summary.code, summary.message).toBe("");
      expect(summary.value.chapters.map((chapter) => chapter.id).sort()).toEqual([northTwo, northChapter].sort());
      expect(summary.value.totals).toEqual({ memberships: 80, caseTimeliness: 56.5, participation: 75 });
      expect((await view(rep, northTwo)).value.chapters[0]).toMatchObject({
        id: northTwo, figures: { memberships: 50, caseTimeliness: 53, participation: 90 },
      });
      expect((await as(rep, "select public.regional_chapter_views($1) v", [randomUUID()])).code).toBe("42501");
      expect((await as(rep, "select * from private.regional_chapter_visits")).code).toBe("42501");
      expect((await as(rep, "select public.regional_chapter_views($1,$2,0,$3,current_date+2,'Future','') v",
        [org, northChapter, key])).code).toBe("22023");
      expect((await view(rep, northChapter, key, "   ")).code).toBe("22023");
      expect((await view(noRegionRep)).value.chapters).toEqual([]);
      expect((await view(admin)).code).toBe("42501");
      // The same person's Advisor portfolio reaches South, but that hat
      // must never widen the Regional desk's overview, detail or write.
      await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$3)", [org, rep, admin]);
      expect((await portfolio(rep)).map((row) => row.chapterId)).toContain(southChapter);
      expect((await view(rep)).value.chapters).toEqual(summary.value.chapters);
      expect((await view(rep, southChapter)).code).toBe("42501");
      expect((await view(rep, southChapter, key, "Outside")).code).toBe("42501");
      expect((await view(rep, northChapter, key, "Met the board")).code).toBe("");
      const retry = await view(rep, northChapter, key, "Met the board");
      expect(retry.value.visits).toEqual([expect.objectContaining({ note: "Met the board", followUps: "Call back" })]);
      expect((await view(rep, northChapter, key, "Changed")).code).toBe("22023");
      expect((await view(rep, northTwo)).value.visits).toEqual([]);
      expect((await view(rep)).value.visits).toBeUndefined();
      await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true)", [org, noRegionRep, north]);
      expect((await view(noRegionRep, northChapter)).value.visits).toEqual([]);
      await fixture("update public.chapter_health_snapshots set member_count=2 where chapter_id=$1", [northTwo]);
      const hidden = (await view(rep)).value;
      expect(hidden.totals).toBeNull();
      expect(hidden.chapters.every((chapter) => chapter.figures === null)).toBe(true);
      expect((await view(rep, northTwo)).value.chapters[0].figures).toBeNull();
      await fixture("delete from public.chapter_health_snapshots where chapter_id=$1", [northTwo]);
      expect((await view(rep)).value).toMatchObject({ state: "missing", totals: null });
      await fixture("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='regional_rep'", [org, noRegionRep]);
      expect((await view(noRegionRep, northChapter)).code).toBe("42501");
      await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,false)", [org, rep, north]);
      expect((await view(rep, northChapter)).code).toBe("42501");
      expect((await view(rep, northChapter, key, "Met the board")).code).toBe("42501");
      expect((await view(rep)).value.chapters).toEqual([]);
    } finally { await db.query("rollback to savepoint region_views"); }
  });

  it("gives the Regional rep its own Compass limit row, read and set like any other (R7.1A)", async () => {
    const governance = await as(operator, "select public.get_compass_ai_governance() v");
    expect(governance.code, governance.message).toBe("");
    expect(governance.value.roleLimits.map((row) => row.role)).toEqual(["member", "steward", "coordinator", "regional_rep", "advisor", "admin", "vp"]);
    expect(await as(operator, "select public.set_compass_ai_role_limit('regional_rep',2) v")).toMatchObject({ code: "" });
    expect((await as(operator, "select public.set_compass_ai_role_limit('regional_rep',201) v")).code).toBe("22023");
    expect((await as(admin, "select public.set_compass_ai_role_limit('regional_rep',3) v")).code).toBe("42501");
    expect((await db.query("select hourly_limit from public.compass_ai_role_limits where role='regional_rep'")).rows[0].hourly_limit).toBe(2);
  });

  it("holds a Regional rep to its own limit, region or not, and returns it to the Member limit when the role goes (R7.1A)", async () => {
    const reserve = async (user) => (await db.query("select public.reserve_compass_ai_request($1,$2,$3,true,true) r", [user, MESH, ALIAS])).rows[0].r;
    for (const user of [rep, noRegionRep]) {
      expect(await reserve(user)).toMatchObject({ cause: null, role: "regional_rep", limit: 2 });
      expect(await reserve(user)).toMatchObject({ cause: null });
      expect(await reserve(user)).toMatchObject({ id: null, cause: "role", role: "regional_rep", limit: 2 });
    }
    await fixture("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='regional_rep'", [org, noRegionRep]);
    expect(await reserve(noRegionRep)).toMatchObject({ cause: null, role: "member", limit: 5 });
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'regional_rep',$3)", [org, noRegionRep, admin]);
  });

  it("keeps the limit and recorded role of a person who holds Regional rep with another staff role", async () => {
    // Advisor set above the Member value: the Regional rep row (2) must not pull it down.
    const both = randomUUID();
    await person(both, northChapter);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$3),($1,$2,'regional_rep',$3)", [org, both, admin]);
    await db.query("update public.compass_ai_role_limits set hourly_limit = 9 where role = 'advisor'");
    const reserved = (await db.query("select public.reserve_compass_ai_request($1,$2,$3,true,true) r", [both, MESH, ALIAS])).rows[0].r;
    expect(reserved).toMatchObject({ cause: null, role: "advisor", limit: 9 });
    const recorded = (await db.query("select compass_role, compass_limit from public.member_ai_requests where user_id=$1 order by created_at desc limit 1", [both])).rows[0];
    expect(recorded).toEqual({ compass_role: "advisor", compass_limit: 9 });
  });

  it("offers the Regional rep only the region level, and sums the chapters its region covers under the floor (R7.5A)", async () => {
    const options = await as(rep, "select public.pulse_chart_options('regional_rep') v");
    expect(options.code, options.message).toBe("");
    expect(options.value.levels).toEqual(["region"]);
    expect(options.value.measures).not.toContain("visible_cases");
    const region = await preview(rep, "regional_rep", spec({ level: "region" }));
    expect(region.code, region.message).toBe("");
    expect(region.value.withheld).toBe(false);
    expect(total(region)).toBe(52);
    expect(region.value.countedFrom).toContain("the chapters your region covers");
    // #15725: a region's meeting passes the shared release check too, for a rep who is not in that chapter.
    const meeting = randomUUID();
    await fixture("insert into public.member_events(id,title,starts_at,location,summary,order_index,chapter_id,event_kind,is_public_across_agencies) values ($1,'Fictional meeting',now() - interval '21 days','Fictional hall','Fictional attendance',189011,$2,'meeting',true)", [meeting, northChapter]);
    await fixture("insert into public.member_event_checkins(event_id,user_id) select $1,id from unnest($2::uuid[]) id", [meeting, members.north]);
    const turnout = () => preview(rep, "regional_rep", spec({ level: "region", measure: "meeting_turnout" }));
    expect(total(await turnout())).toBe(26);
    await fixture("delete from public.member_event_checkins where event_id=$1 and user_id=$2", [meeting, members.north[0]]);
    expect((await turnout()).value).toMatchObject({ withheld: true, rows: [] });
    const local = await preview(admin, "admin", spec({ level: "local" }));
    expect(total(local)).toBe(78);
  });

  it("reads the region for a Regional rep with no chapter membership, and says why with no region", async () => {
    const chapterless = randomUUID(); const chapterlessNoRegion = randomUUID();
    await chapterlessPerson(chapterless); await chapterlessPerson(chapterlessNoRegion);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'regional_rep',$4),($1,$3,'regional_rep',$4)", [org, chapterless, chapterlessNoRegion, admin]);
    expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, chapterless, north])).toMatchObject({ code: "" });
    const region = await preview(chapterless, "regional_rep", spec({ level: "region" }));
    const desk = await as(chapterless, "select public.regional_chapter_views($1) v", [org]);
    expect(desk.value.chapters.map((row) => row.id).sort()).toEqual([northChapter, northTwo].sort());
    expect(await as(chapterlessNoRegion, "select public.regional_chapter_views($1) v", [org]))
      .toMatchObject({ code: "", value: { chapters: [], totals: null } });
    expect(region.code, region.message).toBe("");
    expect(total(region)).toBe(52);
    expect(await as(chapterless, "select public.pulse_chart_options('regional_rep') v")).toMatchObject({ code: "" });
    expect(await as(chapterless, "select public.get_pulse_history('regional_rep',12) v")).toMatchObject({ code: "" });
    expect(await preview(chapterlessNoRegion, "regional_rep", spec({ level: "region" }))).toEqual({ code: "42501", message: NO_REGION });
  });

  it("refuses the Regional rep every other level and the case measure, in the database (R7.5A)", async () => {
    for (const s of [spec(), spec({ level: "chapter" }), spec({ level: "local" }), spec({ level: "region", measure: "visible_cases" })]) {
      expect((await preview(rep, "regional_rep", s)).code, JSON.stringify(s)).toBe("42501");
    }
    expect(await preview(rep, "regional_rep", spec({ level: "chapter" }))).toMatchObject({ code: "42501", message: REGION_ONLY });
    expect((await preview(admin, "admin", spec({ level: "region" }))).code).toBe("42501");
  });

  it("shows a one-chapter region only as the chapter figure itself, and withholds it under the floor (R7.5A)", async () => {
    // A region of one chapter: the sum is that chapter's own figure, the one an
    // Advisor reads for it; under the floor it is withheld, never shown.
    const soloRep = randomUUID();
    await person(soloRep, northChapter);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'regional_rep',$3)", [org, soloRep, admin]);
    expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, soloRep, south])).toMatchObject({ code: "" });
    const shown = await preview(soloRep, "regional_rep", spec({ level: "region" }));
    expect(shown.code, shown.message).toBe("");
    expect(shown.value).toMatchObject({ withheld: false });
    expect(total(shown)).toBe(26);
    await fixture("delete from public.digital_action_participants where user_id = any($1::uuid[])", [members.south.slice(0, 10)]);
    const hidden = await preview(soloRep, "regional_rep", spec({ level: "region" }));
    expect(hidden.value).toMatchObject({ withheld: true, rows: [] });
    expect(JSON.stringify(hidden.value)).not.toMatch(/Fictional South/);
  });

  it("withholds the whole region chart when one small chapter sits among large ones, naming none (R7.5A)", async () => {
    // North (26) and North hills (16 after this): the small chapter contributes
    // nothing and the region total is withheld, so it cannot be worked out by
    // subtracting North's figure.
    await fixture("delete from public.digital_action_participants where user_id = any($1::uuid[])", [members.northTwo.slice(0, 10)]);
    const region = await preview(rep, "regional_rep", spec({ level: "region" }));
    expect(region.value).toMatchObject({ withheld: true, rows: [] });
    expect(JSON.stringify(region.value)).not.toMatch(/Fictional North/);
    const meetings = await preview(rep, "regional_rep", spec({ level: "region", measure: "meeting_turnout", breakdown: "meeting" }));
    expect(meetings.code, meetings.message).toBe("");
    // Unit and case charts stay refused for the role.
    expect((await preview(rep, "regional_rep", spec({ level: "region", breakdown: "unit" }))).code).toBe("42501");
    expect((await preview(rep, "regional_rep", spec({ level: "region", measure: "visible_cases", caseType: "Pay" }))).code).toBe("42501");
  });

  it("reads no Pulse figures with no region, and keeps Pulse read only (R7.5A)", async () => {
    expect(await preview(noRegionRep, "regional_rep", spec({ level: "region" }))).toEqual({ code: "42501", message: NO_REGION });
    expect(await as(noRegionRep, "select public.pulse_chart_options('regional_rep') v")).toEqual({ code: "42501", message: NO_REGION });
    expect(await as(rep, "select public.list_pulse_charts('regional_rep') v")).toEqual({ code: "", value: [] });
    const saved = await as(rep, "select public.save_pulse_chart(null,'Fictional chart',$1,'personal',false,false,'regional_rep') v", [spec({ level: "region" })]);
    expect(saved).toEqual({ code: "42501", message: READ_ONLY });
    for (const sql of ["select public.set_pulse_chart_goal($1,10,'regional_rep') v", "select public.restore_pulse_chart($1,'regional_rep') v",
      "select public.share_pulse_chart($1,'regional_rep','chapter',null) v", "select public.save_pulse_chart_note($1,'2026-12',0,'set','Fictional note','regional_rep') v"]) {
      expect(await as(rep, sql, [randomUUID()]), sql).toEqual({ code: "42501", message: READ_ONLY });
    }
  });

  // #15090: the read-only hat cannot write or reset a layout.
  it("refuses the Regional rep a Pulse layout save or reset, and keeps the person's layout for its other hats (#15090)", async () => {
    const layouts = async () => (await db.query("select entries from private.pulse_layouts where owner_id=$1", [rep])).rows;
    const mine = await as(rep, "select public.get_pulse_layout($1,'member') v", [southChapter]);
    expect(mine.code, mine.message).toBe("");
    const entries = [{ key: mine.value.options[0], pinned: true }];
    expect(await as(rep, "select public.save_pulse_layout($1,$2,'member') v", [southChapter, JSON.stringify(entries)])).toMatchObject({ code: "" });
    expect(await layouts()).toEqual([{ entries }]);
    expect(await as(rep, "select public.get_pulse_layout($1,'regional_rep') v", [southChapter]))
      .toMatchObject({ code: "", value: { customized: false, entries: [] } });
    expect(await as(rep, "select public.save_pulse_layout($1,$2,'regional_rep') v", [southChapter, JSON.stringify([])])).toEqual({ code: "42501", message: READ_ONLY });
    expect(await as(rep, "select public.save_pulse_layout($1,null,'regional_rep') v", [southChapter])).toEqual({ code: "42501", message: READ_ONLY });
    expect(await as(noRegionRep, "select public.save_pulse_layout($1,null,'regional_rep') v", [southChapter])).toEqual({ code: "42501", message: READ_ONLY });
    expect(await layouts()).toEqual([{ entries }]);
    expect(await as(rep, "select public.save_pulse_layout($1,null,'member') v", [southChapter])).toMatchObject({ code: "" });
    expect(await layouts()).toEqual([]);
  });

  it("keeps the weekly history at member reach for a Regional rep (R7.5A)", async () => {
    // Its own chapter (South) is outside its region and the history has no region row.
    const history = await as(rep, "select public.get_pulse_history('regional_rep',12) v");
    expect(history.code, history.message).toBe("");
    expect((history.value.series || []).every((row) => row.level === "chapter")).toBe(true);
  });

  // #15091: the empty history in the shape both clients
  // read (locked, privacyFloor), never a refusal and never a figure.
  it("gives a Regional rep with no chapter or no region the empty history, and keeps every other refusal (#15091)", async () => {
    const history = (user, sql = "select public.get_pulse_history('regional_rep',12) v") => as(user, sql);
    const empty = (result) => {
      expect(result.code, result.message).toBe("");
      expect(result.value).toMatchObject({ locked: false, canLoadOlder: false, complete: false, weeks: [], series: [] });
      expect(result.value.privacyFloor).toBeGreaterThanOrEqual(10);
    };
    const chapterless = randomUUID();
    await chapterlessPerson(chapterless);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'regional_rep',$3)", [org, chapterless, admin]);
    expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, chapterless, north])).toMatchObject({ code: "" });
    empty(await history(chapterless));
    // No region, with a chapter of its own (South): no figures, and no refusal.
    empty(await history(noRegionRep));
    expect(await history(noRegionRep, "select public.get_pulse_history('regional_rep') v")).toMatchObject({ code: "", value: { locked: false, weeks: [], series: [] } });
    // Any other refusal is unchanged: a person with no Regional rep role.
    expect((await history(advisor)).message).toBe("chart unavailable");
  });

  it("lists Chapter health for every covered chapter with its coaching notes, and refuses both writers (R7.5A; T2A)", async () => {
    const asRep = await portfolio(rep);
    expect(asRep.map((row) => row.chapterId).sort()).toEqual([northChapter, northTwo].sort());
    const asAdvisor = await portfolio(advisor);
    expect(asAdvisor.map((row) => row.chapterId).sort()).toEqual([northChapter, northTwo, southChapter].sort());
    expect(asAdvisor.every((row) => row.canManage === true)).toBe(true);
    // T2A: the Regional rep reads the coaching notes as an Advisor does.
    for (const row of asRep) {
      expect(row).toMatchObject({ score: 61, memberCount: 30, canManage: false });
      expect(row.coaching).toHaveLength(1);
      expect(row.coaching).toEqual(asAdvisor.find((other) => other.chapterId === row.chapterId).coaching);
    }
    expect(JSON.stringify(asRep)).toContain("Fictional coaching note for the chapter");
    expect(await portfolio(noRegionRep)).toEqual([]);
    // Writing stays with Advisors, Admins and Presidents.
    expect((await as(rep, "select public.add_chapter_health_coaching($1,'Fictional coaching note here','',  'watch') v", [northChapter])).code).toBe("42501");
    expect((await as(rep, "select public.record_chapter_health_snapshot($1, current_date, 50, 50, 50, 50, 50, 50) v", [northChapter])).code).toBe("42501");
    expect((await db.query("select count(*)::int n from public.chapter_health_coaching where chapter_id=$1", [northChapter])).rows[0].n).toBe(1);
    expect((await db.query("select count(*)::int n from public.chapter_health_snapshots where chapter_id=$1", [northChapter])).rows[0].n).toBe(1);
  });

  it("stops the figures when the region or the role is taken away (R7.5A)", async () => {
    expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,false) v", [org, rep, north])).toMatchObject({ code: "" });
    expect(await portfolio(rep)).toEqual([]);
    expect((await preview(rep, "regional_rep", spec({ level: "region" }))).message).toBe(NO_REGION);
    expect(await as(admin, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, rep, north])).toMatchObject({ code: "" });
    await fixture("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='regional_rep'", [org, rep]);
    expect(await portfolio(rep)).toEqual([]);
    expect((await preview(rep, "regional_rep", spec({ level: "region" }))).code).toBe("42501");
  });
});
