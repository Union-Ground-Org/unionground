// @vitest-environment node
// #15813: an organization-wide Advisor reads every chapter of their own union,
// without joining or selecting one, and nobody else does. Overdue cases are a
// yes or a no, never a number, and nothing under the small-group floor.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("The Advisor's whole local", () => {
  let db, f;
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  const as = async (person = f.advisor, aal = "aal2") => {
    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: person.id, session_id: person.session, aal, role: "authenticated" })]);
    await db.query("set local role authenticated");
  };
  const local = async (chapter = null) => (await db.query("select public.get_advisor_local_overview($1) value", [chapter])).rows[0].value;
  const row = async (chapter) => (await local()).chapters.find((entry) => entry.id === chapter);
  const refused = async (chapter = null) => {
    await db.query("savepoint refusal");
    const error = await local(chapter).then(() => null, (caught) => caught);
    await db.query("rollback to savepoint refusal");
    expect(error?.code).toBe("42501");
    return error.message;
  };
  const person = async (chapter, org, role = null, forOrganization = false) => {
    const value = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [value.id, `${value.id}@advisor-local.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional local member' where id=$1", [value.id, chapter]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) values($1,$2,'active')", [value.id, org]);
    if (chapter) await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [value.id, chapter]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [value.session, value.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), value.id]);
    if (role && forOrganization) await db.query("insert into public.organization_role_grants(user_id,organization_id,role) values($1,$2,$3)", [value.id, org, role]);
    else if (role) for (const table of ["member_roles", "member_role_chapters"]) {
      await db.query(`insert into public.${table}(user_id,role,chapter_id) values($1,$2,$3)`, [value.id, role, chapter]);
    }
    return value;
  };
  // 25 members at once: a chapter at the small-group floor.
  const crowd = async (chapter, org, size) => {
    const ids = Array.from({ length: size }, () => randomUUID());
    await db.query("insert into auth.users(id,email) select id, id::text||'@advisor-local.invalid' from unnest($1::uuid[]) id", [ids]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional crowd member' where id = any($1::uuid[])", [ids, chapter]);
    await db.query("insert into public.organization_memberships(user_id,organization_id,status) select id,$2,'active' from unnest($1::uuid[]) id", [ids, org]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) select id,$2,'active' from unnest($1::uuid[]) id", [ids, chapter]);
    return ids;
  };
  const caseFor = async (member, { late = true, restricted = false, status = "active" } = {}) => {
    const id = randomUUID();
    await db.query(`insert into public.member_cases(id,user_id,reference,title,case_type,status,deadline,is_restricted,restriction_reason,restricted_at,restricted_by)
      values($1,$2,$3,'Fictional secret title','grievance',$4,(now() at time zone 'America/New_York')::date + $5::int,$6,
        case when $6 then 'Fictional reason' end,case when $6 then now() end,case when $6 then $7::uuid end)`,
    [id, member, `LOCAL-${id}`, status, late ? -2 : 5, restricted, f.advisor.id]);
    return id;
  };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "advisor-local-overview-rollback" });
    await db.connect(); await db.query("begin");
    f = { a: randomUUID(), b: randomUUID() };
    Object.assign(f, { home: `local-home-${f.b}`, far: `local-far-${f.b}`, small: `local-small-${f.b}`, foreign: `local-foreign-${f.a}` });
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Cedar'),($2::uuid,$2::text,'Fictional Harbor')", [f.a, f.b]);
    for (const [id, name, org, order] of [[f.home, "Harbor home", f.b, 9971], [f.far, "Harbor far", f.b, 9972], [f.small, "Harbor small", f.b, 9973], [f.foreign, "Cedar chapter", f.a, 9974]]) {
      await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [id, name, org, order]);
    }
    f.advisor = await person(f.home, f.b, "advisor", true);
    f.farMembers = await crowd(f.far, f.b, 25);
    f.smallMember = await person(f.small, f.b);
    await as();
  }, 60000);
  afterEach(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("says that a chapter the Advisor does not belong to has overdue cases, and changes no selection or membership", async () => {
    await owner(); await caseFor(f.farMembers[0]); await caseFor(f.farMembers[1], { late: false }); await caseFor(f.farMembers[2], { status: "resolved" });
    await as();
    expect(await row(f.far)).toEqual({ id: f.far, name: "Harbor far", hidden: false, memberCount: 25, hasOverdueCases: true, noSteward: true, score: null, measuredOn: null, latestVote: null });
    await owner();
    expect((await db.query("select chapter_id from public.member_profiles where id=$1", [f.advisor.id])).rows).toEqual([{ chapter_id: f.home }]);
    expect((await db.query("select chapter_id from public.member_chapter_memberships where user_id=$1", [f.advisor.id])).rows).toEqual([{ chapter_id: f.home }]);
  });

  it("gives exactly the same answer for one overdue case and for thirty, in every form of the read", async () => {
    const answers = async () => { await as(); return [await local(), await local(f.far)].map((value) => JSON.stringify(value)); };
    await owner(); const none = await caseFor(f.farMembers[0], { late: false }); await db.query("delete from public.member_cases where id=$1", [none]);
    const before = await answers();
    await owner(); await caseFor(f.farMembers[0]);
    const one = await answers();
    await owner(); for (let n = 1; n < 30; n += 1) await caseFor(f.farMembers[n % 25]);
    const thirty = await answers();
    expect(thirty).toEqual(one);
    expect(one).not.toEqual(before);
    // The whole answer, so a later field cannot bring a number back unseen.
    const value = JSON.parse(one[0]);
    expect(Object.keys(value).sort()).toEqual(["chapters", "floor", "organizationId"]);
    for (const entry of value.chapters) expect(Object.keys(entry).sort())
      .toEqual(["hasOverdueCases", "hidden", "id", "latestVote", "measuredOn", "memberCount", "name", "noSteward", "score"]);
    expect(Object.keys(JSON.parse(one[1])).sort()).toEqual(["chapters", "floor", "organizationId", "workload"]);
    expect(value.chapters.map((entry) => entry.name)).toEqual(["Harbor far", "Harbor home", "Harbor small"]);
  });

  it("includes a restricted case and says nothing else about any case or person", async () => {
    await owner(); await caseFor(f.farMembers[0], { restricted: true });
    await as();
    const value = await local(f.far);
    expect(value.chapters[0].hasOverdueCases).toBe(true);
    expect(JSON.stringify(value)).not.toMatch(/Fictional secret title|Fictional crowd member|LOCAL-/);
    for (const id of f.farMembers) expect(JSON.stringify(value)).not.toContain(id);
  });

  it("hides every figure of a chapter under the floor, overdue cases included, and still says whether it has a Steward", async () => {
    await owner(); await caseFor(f.smallMember.id);
    const small = { id: f.small, name: "Harbor small", hidden: true, memberCount: null, hasOverdueCases: null, noSteward: true, score: null, measuredOn: null, latestVote: null };
    await as(); expect(await row(f.small)).toEqual(small);
    await owner(); await person(f.small, f.b, "steward");
    await as(); expect(await row(f.small)).toEqual({ ...small, noSteward: false });
  });

  it("says nothing about overdue cases one member under the floor, with or without one, and yes or no from the floor on", async () => {
    const answers = async () => { await as(); return [await local(), await local(f.far)].map((value) => JSON.stringify(value)); };
    const overdue = async () => { await as(); return (await row(f.far)).hasOverdueCases; };
    await owner(); await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [f.farMembers[24], f.far]);
    const without = await answers();
    await owner(); const late = await caseFor(f.farMembers[0]);
    expect(await answers()).toEqual(without);
    await as(); expect(await row(f.far)).toMatchObject({ hidden: true, memberCount: null, hasOverdueCases: null });
    // The 25th member arrives: at the floor, first with the case, then without.
    await owner(); await crowd(f.far, f.b, 1);
    await as(); expect(await row(f.far)).toMatchObject({ hidden: false, memberCount: 25, hasOverdueCases: true });
    await owner(); await db.query("delete from public.member_cases where id=$1", [late]);
    expect(await overdue()).toBe(false);
  });

  it("follows a floor the organization raised", async () => {
    await owner(); await caseFor(f.farMembers[0]);
    await db.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'limits.analytics.anonymity_floor','26'::jsonb)", [f.b]);
    await as();
    expect(await local()).toMatchObject({ floor: 26 });
    expect(await row(f.far)).toMatchObject({ hidden: true, memberCount: null, hasOverdueCases: null });
  });

  it("agrees with the Advisor desk of a person who has that chapter open", async () => {
    await owner();
    const neighbour = await person(f.far, f.b, "advisor", true);
    const compare = async () => {
      await as(neighbour);
      const desk = (await db.query("select public.get_advisor_overview() value")).rows[0].value;
      const own = await row(f.far);
      expect({ overdue: own.hasOverdueCases, members: own.memberCount, unstaffed: own.noSteward })
        .toEqual({ overdue: desk.atRisk.overdueCases > 0, members: desk.membersCovered, unstaffed: desk.atRisk.unstaffed });
      await as(); expect((await row(f.far)).hasOverdueCases).toBe(own.hasOverdueCases);
      return own.hasOverdueCases;
    };
    expect(await compare()).toBe(false);
    // Each kind of case alone is enough: identity-private, then restricted.
    await owner(); const hidden = await caseFor(f.farMembers[2]);
    await db.query("insert into private.case_identity_privacy(case_id) values($1)", [hidden]);
    expect(await compare()).toBe(true);
    await owner(); await db.query("update public.member_cases set status='resolved' where id=$1", [hidden]);
    expect(await compare()).toBe(false);
    await owner(); await caseFor(f.farMembers[1], { restricted: true });
    expect(await compare()).toBe(true);
    // Another role the same person holds narrows nothing.
    await owner(); await db.query("insert into public.organization_role_grants(user_id,organization_id,role) values($1,$2,'steward')", [f.advisor.id, f.b]);
    await as(); expect((await row(f.far)).hasOverdueCases).toBe(true);
  });

  // #10235: a case runs to its next deadline, an open step's or its own date.
  it("sees an overdue step of a case whose own date is still ahead, until staff record the step", async () => {
    await owner(); const id = await caseFor(f.farMembers[0], { late: false });
    const step = async (days, status) => (await db.query(`insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,status,created_by)
      values($1,$4,$5,'response','Fictional step',now()+$2::int*interval '1 day',$3,$6) returning id`, [id, days, status, f.b, f.far, f.advisor.id])).rows[0].id;
    await step(3, "active"); await step(-3, "met");
    await as(); expect((await row(f.far)).hasOverdueCases).toBe(false);
    await owner(); const late = await step(-3, "active");
    await as(); expect((await row(f.far)).hasOverdueCases).toBe(true);
    for (const [status, overdue] of [["extended", true], ["missed", true], ["waived", false], ["met", false]]) {
      await owner(); await db.query("update public.casework_deadlines set status=$2 where id=$1", [late, status]);
      await as(); expect([(await row(f.far)).hasOverdueCases, status]).toEqual([overdue, status]);
    }
  });

  it("finds a Steward by a chapter role or an organization role held in that chapter, not one held elsewhere", async () => {
    await owner(); await person(f.home, f.b, "steward", true);
    await as();
    expect([(await row(f.home)).noSteward, (await row(f.far)).noSteward]).toEqual([false, true]);
    await owner(); await person(f.far, f.b, "steward");
    await as(); expect((await row(f.far)).noSteward).toBe(false);
  });

  it("gives the latest health score with its date, unless it was measured under the floor", async () => {
    await owner();
    const measure = (day, members, score) => db.query(`insert into public.chapter_health_snapshots(chapter_id,measured_on,member_count,score,participation,case_timeliness,steward_capacity,training_coverage,communication_reach,governance_readiness,created_by)
      values($1,$2,$3,$4,50,50,50,50,50,50,$5)`, [f.far, day, members, score, f.advisor.id]);
    await measure("2026-10-01", 25, 71);
    await as(); expect(await row(f.far)).toMatchObject({ score: 71, measuredOn: "2026-10-01" });
    await owner(); await measure("2026-11-01", 24, 60);
    await as(); expect(await row(f.far)).toMatchObject({ score: null, measuredOn: null, memberCount: 25 });
  });

  it("gives the latest closed vote's turnout as the desk of that chapter does, and never an open vote, a title or a choice", async () => {
    await owner();
    const neighbour = await person(f.far, f.b, "advisor", true);
    let order = 981300;
    const vote = async (chapter, title, minutes, votes, { state = "closed", active = false, org = f.b, quorum = 7 } = {}) => {
      const id = randomUUID(), option = randomUUID();
      await db.query(`insert into public.member_ballots(id,title,organization_id,chapter_id,active,campaign_state,closes_at,quorum_target,order_index)
        values($1,$2,$3,$4,$5,$6,now()-($7::int*interval '1 minute'),$8,$9)`, [id, title, org, chapter, active, state, minutes, quorum, order += 1]);
      await db.query("insert into public.member_ballot_options(id,ballot_id,label,label_es,order_index) values($1,$2,'Fictional choice','Opción ficticia',0)", [option, id]);
      for (let n = 0; n < votes; n += 1) await db.query("insert into public.member_ballot_choices(ballot_id,option_id) values($1,$2)", [id, option]);
    };
    const same = async () => {
      await as(neighbour); const { turnout } = (await db.query("select public.get_advisor_overview() value")).rows[0].value;
      const { latestVote } = await row(f.far);
      expect(latestVote && [latestVote.votes, latestVote.quorumTarget]).toEqual(turnout && [turnout.totalVotes, turnout.quorumTarget]);
      return latestVote;
    };
    expect(await same()).toBeNull();
    await owner(); await vote(f.far, "Fictional vote title", 60, 4);
    // Not read: a newer open vote, a draft, another chapter's and another union's.
    await vote(f.far, "Open now", -600, 3, { state: "open", active: true }); await vote(f.far, "A draft", 5, 0, { state: "draft" });
    await vote(f.home, "Home vote", 1, 2); await vote(f.foreign, "Foreign vote", 1, 5, { org: f.a });
    expect(await same()).toEqual({ votes: 4, quorumTarget: 7, closedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u), wholeUnion: false });
    await owner(); await vote(null, "Whole union vote", 30, 6, { quorum: null });
    expect(await same()).toMatchObject({ votes: 6, quorumTarget: null, wholeUnion: true });
    await as(); const value = JSON.stringify(await local(f.far));
    expect(value).not.toMatch(/vote title|Open now|Whole union vote|Fictional choice|Opción/u);
    // Closed early: the day staff closed it, before and after its scheduled
    // time. Without a recorded closing, a time still ahead is no day and never
    // overtakes a vote whose closing time is known (#16328).
    await owner(); await vote(f.far, "Closed early", -600, 1);
    expect(await same()).toMatchObject({ votes: 6, quorumTarget: null, wholeUnion: true });
    await owner(); await db.query("savepoint only_unrecorded");
    await db.query("delete from public.member_ballots where title<>'Closed early' and organization_id=$1 and not active", [f.b]);
    expect(await same()).toEqual({ votes: 1, quorumTarget: 7, closedOn: null, wholeUnion: false });
    await owner(); await db.query("rollback to savepoint only_unrecorded");
    const day = async (ago) => (await db.query("select private.local_day(private.group_time_zone($1,$2),now()-$3::interval)::text value", [f.b, f.far, ago])).rows[0].value;
    for (const [closed, scheduled] of [["3 days", "-10 hours"], ["9 days", "2 days"]]) {
      await owner(); await db.query("update public.member_ballots set closed_at=now()-$1::interval,closes_at=now()-$2::interval where title='Closed early'", [closed, scheduled]);
      await db.query("update public.member_ballots set closes_at=now()-interval '20 days' where title<>'Closed early' and organization_id=$1 and not active", [f.b]);
      const expected = await day(closed);
      expect((await same()).closedOn).toBe(expected);
    }
    // A chapter under the floor gives none, though the same vote reached it.
    expect((await row(f.small)).latestVote).toBeNull();
  });

  it("gives workload averages for one chapter only, under their own floor", async () => {
    expect(await local()).not.toHaveProperty("workload");
    const value = await local(f.far);
    expect(value.chapters.map((entry) => entry.id)).toEqual([f.far]);
    expect(value.workload).toMatchObject({ enoughData: false });
  });

  it("gives no workload figure or size band of a chapter its figures are hidden for, whichever floor hides it", async () => {
    // One finished quarter in which all 25 members logged their work.
    await owner(); await db.query(`insert into private.workload_report_periods(organization_id,chapter_id,cadence,end_on,starts_at,ends_at,time_zone,phase,generation,privacy_floor,figure)
      select $1,$2,'quarter',quarter.end_on,quarter.end_on-interval '3 months',quarter.end_on,'America/New_York','legacy',quarter.end_on,25,'{"enoughData":true,"submittersBand":"25-49","categories":[],"tiles":{}}'
      from (select date_trunc('quarter',(now() at time zone 'America/New_York'))::date end_on) quarter`, [f.b, f.far]);
    await as(); expect((await local(f.far)).workload).toMatchObject({ enoughData: true, submittersBand: "25-49" });
    await owner(); await db.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'limits.analytics.chapter_health_cohort_floor','50'::jsonb)", [f.b]);
    await as(); const value = await local(f.far);
    expect(value).toMatchObject({ floor: 50, chapters: [{ hidden: true, memberCount: null, hasOverdueCases: null }] });
    expect(value.workload).toEqual({ enoughData: false, reason: "anonymity_floor", minSubmitters: 50 });
  });

  it("lists only the caller's own union, and refuses another's chapter exactly as a missing one", async () => {
    expect((await local()).chapters.map((entry) => entry.id).sort()).toEqual([f.far, f.home, f.small].sort());
    expect(await refused(f.foreign)).toBe(await refused("no-such-chapter"));
  });

  it("answers an organization-wide Advisor who has no chapter of their own", async () => {
    await owner(); const chapterless = await person(null, f.b, "advisor", true);
    await as(chapterless); expect((await local()).chapters).toHaveLength(3);
  });

  it.each([["steward", true], ["coordinator", true], ["admin", true], ["vp", true], ["advisor", false], [null, false]])("refuses %s (organization role: %s)", async (role, forOrganization) => {
    await owner(); const other = await person(f.home, f.b, role, forOrganization);
    await as(other); await refused(); await refused(f.home);
  });

  it("refuses at once when the role, the membership or the second step is gone", async () => {
    await as(f.advisor, "aal1"); await refused();
    await owner(); await db.query("savepoint before"); await db.query("delete from public.organization_role_grants where user_id=$1", [f.advisor.id]);
    await as(); await refused();
    await owner(); await db.query("rollback to savepoint before");
    await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [f.advisor.id]);
    await as(); await refused();
  });

  it("refuses a session signed in with a PIN, before anything else is read", async () => {
    await owner();
    await db.query("update public.platform_setting_definitions set release_at=null where key='features.security.member_pin_restricted_sessions'");
    await db.query("insert into public.organization_setting_values(organization_id,setting_key,value) values($1,'features.security.member_pin_restricted_sessions','true'::jsonb)", [f.b]);
    await db.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [f.advisor.session, f.advisor.id]);
    await as(); expect([await refused(), await refused(f.far)]).toEqual(["step-up required", "step-up required"]);
    await owner(); await db.query("delete from private.member_pin_sessions where session_id=$1", [f.advisor.session]);
    await as(); expect((await local()).chapters).toHaveLength(3);
  });

  it("gives another union's Advisor their own union only, and nothing of this one by any chapter", async () => {
    await owner(); const foreign = await person(f.foreign, f.a, "advisor", true);
    await as(foreign);
    expect((await local()).chapters.map((entry) => entry.id)).toEqual([f.foreign]);
    for (const chapter of [f.home, f.far, f.small]) expect(await refused(chapter)).toBe(await refused("no-such-chapter"));
    // Changing union takes the old one away: the role counts only where the
    // person is an active member and the union is the session's own.
    await owner(); await db.query("insert into public.organization_memberships(user_id,organization_id,status) values($1,$2,'active')", [f.advisor.id, f.a]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [f.advisor.id, f.foreign]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.advisor.id, f.foreign]);
    await as(); await refused(); await refused(f.home);
  });

  // A term can be given for a President or a Coordinator, never for an Advisor.
  it.each(["vp", "coordinator"])("opens nothing for an acting %s, while the term runs or after it ended", async (role) => {
    await owner(); const officer = await person(f.home, f.b, role), acting = await person(f.home, f.b);
    const { rows: [term] } = await db.query(`insert into private.acting_officer_terms(organization_id,chapter_id,role,officer_id,user_id,zone,starts_on,through_on,starts_at,ends_at,named_by)
      values($1,$2,$3,$4,$5,'America/New_York',current_date-1,current_date+1,now()-interval '1 day',now()+interval '1 day',$4) returning id`, [f.b, f.home, role, officer.id, acting.id]);
    expect((await db.query("select role from private.effective_chapter_roles where user_id=$1", [acting.id])).rows).toEqual([{ role }]);
    await as(acting); await refused(); await refused(f.home);
    await owner(); await db.query("update private.acting_officer_terms set ended_at=now(),ends_at=now()-interval '1 minute' where id=$1", [term.id]);
    await as(acting); await refused(); await refused(f.home);
  });

  it("is open to signed-in people only", async () => {
    await owner();
    const { rows: [grants] } = await db.query(`select has_function_privilege('anon',p.oid,'execute') anon, has_function_privilege('authenticated',p.oid,'execute') signed_in,
      has_function_privilege('service_role',p.oid,'execute') service from pg_proc p where p.oid='public.get_advisor_local_overview(text)'::regprocedure`);
    expect(grants).toEqual({ anon: false, signed_in: true, service: false });
  });
});
