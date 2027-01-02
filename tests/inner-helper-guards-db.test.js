// @vitest-environment node
//
// Small helpers inside the database that no app may call, and that many
// functions rely on: who is a steward here, who may set a unit, whose second
// step was just now, whose hours these are. A mutation run on December 24,
// 2026 took every such condition out of each of them at once, and no test
// noticed. Each is asked here directly, as its owner would, about the person
// it is for and about somebody who only looks alike.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { live, protectionProof, strayRow } from "./helpers/protection-proof.mjs";

(live ? describe : describe.skip)("the helpers inside the database", () => {
  let ours;
  let theirs;
  const people = {};
  const proof = protectionProof("inner-helper-guards-proof", async () => {
    ours = await proof.organization({ chapters: 2 });
    theirs = await proof.organization();
    people.member = await proof.person(ours);
    people.fellow = await proof.person(ours);
    people.elsewhere = await proof.person(ours, { chapter: ours.chapters[1] });
    people.steward = await proof.person(ours, { role: "steward" });
    people.admin = await proof.person(ours, { organizationRole: "admin" });
    people.stranger = await proof.person(theirs);
    people.theirSteward = await proof.person(theirs, { role: "steward" });
  });
  const { q, one } = proof;
  const plain = (table) => q(`set constraints all immediate; alter table ${table} disable trigger user`);
  const leaves = (person) => q("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [person.id]);
  const leavesChapter = (person) => q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [person.id]);
  const DONE = ""; // what a function without an answer returns
  const row = (table, fixed) => strayRow(q, table, fixed, "made-up");
  // As the function's owner, with this person signed in. A refusal comes back as its code.
  async function inside(person, text, values = [], role = "authenticated") {
    await q("savepoint inside");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [person ? JSON.stringify({ role, sub: person.id, session_id: person.session, aal: person.aal }) : ""]);
      const rows = await q(text, values);
      await q("select set_config('request.jwt.claims', '', true)");
      await q("release savepoint inside");
      return rows[0] ? Object.values(rows[0])[0] : null;
    } catch (error) {
      await q("rollback to savepoint inside; release savepoint inside");
      if (["42703", "42883", "42P01", "42601"].includes(error.code)) throw error;
      return error.code;
    }
  }
  // What changes only for this one question.
  async function after(change, ask) {
    await q("savepoint after_change");
    await change();
    const answer = await ask();
    await q("rollback to savepoint after_change; release savepoint after_change");
    return answer;
  }

  it("take a second step for a fresh one only if it was this person's, in this session, minutes ago", async () => {
    const fresh = (person) => inside(person, "select private.recent_second_factor_satisfied()");
    const step = (person, method = "totp", ago = "1 minute") => q("insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values($1,$2,$3,now()-$4::interval,now()-$4::interval)", [randomUUID(), person.session, method, ago]);
    expect(await fresh(people.admin)).toBe(false);
    for (const [method, ago] of [["password", "1 minute"], ["otp", "1 minute"], ["totp", "11 minutes"]]) expect(await after(() => step(people.admin, method, ago), () => fresh(people.admin)), `${method} ${ago}`).toBe(false);
    await step(people.admin);
    expect(await fresh(people.admin)).toBe(true);
    // Somebody else's session, one that stopped halfway, no session, and nobody.
    for (const other of [people.member, { ...people.member, session: people.admin.session }, proof.halfWay(people.admin), { ...people.admin, session: undefined }, { ...people.admin, session: "x" }, null]) expect(await fresh(other)).toBe(false);
    await q("update auth.sessions set aal='aal1' where id=$1", [people.admin.session]);
    expect(await fresh(people.admin)).toBe(false);
  });

  it("count a person for a chapter's bids only while they belong to it and to its union", async () => {
    const counts = (person, chapter = ours.chapters[0]) => inside(null, "select private.seniority_chapter_member($1,$2)", [chapter, person.id]);
    expect([await counts(people.member), await counts(people.member, ours.chapters[1]), await counts(people.elsewhere), await counts(people.stranger)]).toEqual([true, false, false, false]);
    for (const lost of [leaves, leavesChapter]) expect(await after(() => lost(people.member), () => counts(people.member))).toBe(false);
    // Being in another union does not make up for having left this one.
    const moved = async () => { await leaves(people.member); await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [theirs.id, people.member.id]); await q("update public.member_chapter_memberships set status='active', revoked_at=null where user_id=$1", [people.member.id]); };
    expect(await after(moved, () => counts(people.member))).toBe(false);
  });

  it("name as a chapter's stewards only those of that chapter who still belong to its union", async () => {
    const stewards = async (chapter = ours.chapters[0]) => (await q("select steward_id from private.member_stewards_for_chapter($1)", [chapter])).map(({ steward_id: id }) => id);
    expect([await stewards(), await stewards(ours.chapters[1]), await stewards(theirs.chapters[0])]).toEqual([[people.steward.id], [], [people.theirSteward.id]]);
    for (const lost of [leaves, leavesChapter]) expect(await after(() => lost(people.steward), stewards)).toEqual([]);
    // An old line that names no chapter reaches only the unions the person is in, and only as a steward.
    await plain("public.member_roles");
    await q("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',null),($2,'coordinator',null)", [people.stranger.id, people.member.id]);
    expect([await stewards(), (await stewards(theirs.chapters[0])).sort()]).toEqual([[people.steward.id], [people.stranger.id, people.theirSteward.id].sort()]);
    expect(await after(() => leaves(people.stranger), () => stewards(theirs.chapters[0]))).toEqual([people.theirSteward.id]);
  });

  it("credit a reward to the union the person is in, whoever is signed in", async () => {
    const credits = (who, person) => inside(who, "select private.reward_organization_for_member($1)", [person.id]);
    for (const who of [null, people.member, people.stranger]) expect([await credits(who, people.member), await credits(who, people.stranger)]).toEqual([ours.id, theirs.id]);
    expect(await credits(people.member, { id: randomUUID() })).toBeNull();
    expect(await after(async () => { await leaves(people.member); await leavesChapter(people.member); }, () => credits(null, people.member))).toBeNull();
    // Somebody in two unions, without a chapter in either, belongs to neither here.
    const both = async () => { await leavesChapter(people.member); await q("update public.member_profiles set chapter_id=null where id=$1", [people.member.id]); };
    expect(await after(both, () => credits(null, people.member))).toBe(ours.id);
    expect(await after(async () => { await both(); await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [theirs.id, people.member.id]); }, () => credits(null, people.member))).toBeNull();
  });

  it("know a steward by their own office, and a punishment by the member's own form", async () => {
    const steward = (person) => inside(person, "select private.caller_is_steward()");
    expect([await steward(people.steward), await steward(people.member), await steward(people.admin), await steward(null)]).toEqual([true, false, false, false]);
    const [kase, undated] = [randomUUID(), randomUUID()];
    for (const [id, incident_date] of [[kase, "2026-03-03"], [undated, null]]) await row("public.member_cases", { id, reference: id, user_id: people.member.id, organization_id: ours.id, case_type: "discipline", created_at: new Date(), incident_date });
    const typed = async (id = kase) => (await q("select member_id, organization_id, adverse_typed_on::text as day from private.casework_retaliation_adverse_events(current_date - 30) where adverse_id=$1", [id]))[0];
    for (const id of [kase, undated]) await row("public.member_forms", { case_id: id, user_id: people.fellow.id, answers: JSON.stringify({ incident_date: "2026-01-01" }) });
    // A colleague's form dates nobody else's case: the case's own day stands, and without one it is no event (#16888).
    expect(await typed()).toEqual({ member_id: people.member.id, organization_id: ours.id, day: "2026-03-03" });
    expect(await typed(undated)).toBeUndefined();
    await row("public.member_forms", { case_id: kase, user_id: people.member.id, answers: JSON.stringify({ incident_date: "2026-02-02" }) });
    expect(await typed()).toMatchObject({ day: "2026-02-02" });
  });

  it("let a unit be set only by those who lead its chapter or that very unit", async () => {
    await plain("private.chapter_units");
    const unit = async (organization, chapter, name) => (await one("insert into private.chapter_units(organization_id,chapter_id,name) values($1,$2,$3) returning id", [organization.id, chapter, name])).id;
    const [mine, beside, far] = [await unit(ours, ours.chapters[0], "Unit one"), await unit(ours, ours.chapters[0], "Unit two"), await unit(theirs, theirs.chapters[0], "Far unit")];
    const may = (person, id = mine, chapter = ours.chapters[0]) => inside(person, "select private.unit_setting_editor($1,$2)", [chapter, id]);
    expect([await may(people.admin), await may(people.admin, beside), await may(people.admin, far, theirs.chapters[0]), await may(people.admin, far), await may(people.member), await may(people.steward), await may(people.stranger), await may(null)])
      .toEqual([true, true, false, false, false, false, false, false]);
    expect(await may(proof.halfWay(people.admin))).toBe(false);
    // A steward of one unit, named by the union itself.
    await plain("private.organization_steward_unit_assignments");
    await plain("public.organization_role_grants");
    await q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'steward',$2)", [ours.id, people.fellow.id]);
    await q("insert into private.organization_steward_unit_assignments(organization_id,user_id,role,chapter_id,unit_id,legacy_chapter_coverage) values($1,$2,'steward',$3,$4,false)", [ours.id, people.fellow.id, ours.chapters[0], mine]);
    expect([await may(people.fellow), await may(people.fellow, beside), await may(people.member), await may(proof.halfWay(people.fellow))]).toEqual([true, false, false, false]);
    expect(await after(() => leaves(people.fellow), () => may(people.fellow))).toBe(false);
    expect(await after(() => q("delete from public.organization_role_grants where user_id=$1", [people.fellow.id]), () => may(people.fellow))).toBe(false);
    for (const who of [people.fellow, people.admin]) expect(await after(() => proof.withPin(who), () => may(who))).toBe(false);
  });

  it("open a Pulse board only in the person's own chapter", async () => {
    const opens = (person, chapter = ours.chapters[0], hat = "member") => inside(person, "select private.pulse_layout_context($1,$2)", [chapter, hat]);
    expect(await opens(people.member)).toBe(ours.id);
    for (const [who, chapter] of [[people.member, ours.chapters[1]], [people.member, theirs.chapters[0]], [people.member, null], [people.member, "no-such-chapter"], [people.stranger, ours.chapters[0]], [proof.halfWay(people.member), ours.chapters[0]], [null, ours.chapters[0]]]) expect(await opens(who, chapter), String(chapter)).toBe("42501");
    expect(await opens(people.member, ours.chapters[0], "admin")).toBe("42501");
    for (const lost of [leaves, leavesChapter]) expect(await after(() => lost(people.member), () => opens(people.member))).toBe("42501");
  });

  it("add up one person's hours for one union, without what was removed", async () => {
    await plain("private.platform_work_sessions");
    const from = new Date("2026-12-01T00:00:00Z");
    const to = new Date("2026-12-08T00:00:00Z");
    const at = (hours) => new Date(from.getTime() + hours * 3_600_000);
    const row = (person, organization, more = {}) => {
      const all = { user_id: person.id, organization_id: organization.id, entered_as: "timer", work_day: "2026-12-02", started_at: at(30), ended_at: at(31), typed_minutes: null, removed_at: null, ...more };
      return q(`insert into private.platform_work_sessions(${Object.keys(all).join(",")}) values(${Object.keys(all).map((_, index) => `$${index + 1}`).join(",")})`, Object.values(all));
    };
    const typed = (minutes, more = {}) => ({ entered_as: "typed", started_at: null, ended_at: null, typed_minutes: minutes, ...more });
    const minutes = () => inside(null, "select private.platform_work_minutes($1,$2,$3,$4,'2026-12-01','2026-12-08')", [people.member.id, ours.id, from, to]);
    expect(await minutes()).toBe(0);
    await row(people.member, ours);
    await row(people.member, ours, typed(5));
    expect(await minutes()).toBe(65);
    for (const [who, organization] of [[people.fellow, ours], [people.member, theirs]]) for (const more of [{}, typed(7)]) await row(who, organization, more);
    for (const more of [{ removed_at: new Date() }, typed(7, { removed_at: new Date() }), { started_at: at(-3), ended_at: at(-2) }, typed(7, { work_day: "2026-12-08" }), typed(7, { work_day: "2026-11-30" })]) await row(people.member, ours, more);
    expect(await minutes()).toBe(65);
  });

  it("send a union's welcome only to its own new members, and not to those who left or said no", async () => {
    for (const table of ["organization_welcome_campaigns", "organization_welcome_campaign_steps", "member_welcome_enrollments", "engagement_delivery_outbox"]) await plain(`public.${table}`);
    async function welcome(organization, person, state = "active") {
      const { id } = await one("insert into public.organization_welcome_campaigns(organization_id,name,state) values($1,'Welcome',$2) returning id", [organization.id, state]);
      await q("insert into public.organization_welcome_campaign_steps(organization_id,campaign_id,position,delay_days,locale,subject,body,active) values($1,$2,1,0,'en','Hello','Welcome here',true)", [organization.id, id]);
      return (await one("insert into public.member_welcome_enrollments(organization_id,campaign_id,member_user_id,state,next_step_position,next_due_at,enrolled_at) values($1,$2,$3,'active',1,now()-interval '1 minute',now()-interval '1 day') returning id", [organization.id, id, person.id])).id;
    }
    await welcome(ours, people.member);
    const far = await welcome(theirs, people.stranger);
    const run = async () => [await inside(null, "select private.queue_due_welcome_steps_for($1,100)", [ours.id]), (await q("select recipient_user_id as id from public.engagement_delivery_outbox where delivery_kind='welcome' and recipient_user_id = any($1::uuid[])", [[people.member.id, people.stranger.id]])).map(({ id }) => id)];
    expect(await after(() => leaves(people.member), run)).toEqual([0, []]);
    expect(await after(() => q("update public.member_profiles set notification_prefs = coalesce(notification_prefs,'{}'::jsonb) || '{\"welcome\": false}' where id=$1", [people.member.id]), run)).toEqual([0, []]);
    expect(await after(() => q("update public.organization_welcome_campaigns set state='paused' where organization_id=$1", [ours.id]), run)).toEqual([0, []]);
    expect(await run()).toEqual([1, [people.member.id]]);
    expect(await one("select state, next_step_position from public.member_welcome_enrollments where id=$1", [far])).toEqual({ state: "active", next_step_position: 1 });
    expect(await inside(null, "select private.queue_due_welcome_steps_for(null,100)")).toBe("22023");
  });

  it("write into a union's record only for a union the caller is in, and only in the name of its own people", async () => {
    const write = (who, organization, more = {}, role = "authenticated") => inside(who, "select private.mi1_write_tenant_audit($1,'made_up_event',$2::jsonb)", [organization, JSON.stringify(more)], role);
    await row("public.organization_audit_events", { organization_id: theirs.id, event_type: "another_event" }); // any kind of event may stand there now
    expect(await write(people.member, ours.id)).toBe(DONE);
    for (const organization of [theirs.id, randomUUID(), null]) expect(await write(people.member, organization)).toBe("42501");
    // The server itself has to name somebody, and somebody of that union.
    expect(await write({}, ours.id, { requestedBy: people.fellow.id }, "service_role")).toBe(DONE);
    for (const more of [{}, { requestedBy: people.stranger.id }, { requestedBy: "somebody" }]) expect(await write({}, ours.id, more, "service_role")).toBe("42501");
    expect(await q("select organization_id as union, actor_user_id as actor from public.organization_audit_events where event_type='made_up_event' order by actor_user_id = $1 desc", [people.member.id])).toEqual([{ union: ours.id, actor: people.member.id }, { union: ours.id, actor: people.fellow.id }]);
  });

  it("count a union's automations for itself only", async () => {
    const admits = (organization) => inside(null, "select private.automation_definition_creation_admit($1)", [organization]);
    await plain("public.organization_automation_definitions");
    await row("public.organization_automation_definitions", { organization_id: theirs.id, status: "active" });
    const columns = (await q("select quote_ident(attname) as name from pg_attribute where attrelid='public.organization_automation_definitions'::regclass and attnum>0 and not attisdropped and attgenerated='' and attname not in ('id','name','recipe_key')")).map(({ name }) => name).join(",");
    await q(`insert into public.organization_automation_definitions(id,name,${columns}) select gen_random_uuid(), 'made-up ' || n, ${columns} from public.organization_automation_definitions, generate_series(1,199) n where organization_id=$1`, [theirs.id]);
    expect([await admits(ours.id), await admits(theirs.id), await admits(null)]).toEqual([DONE, "54000", "42501"]);
  });

  it("take a Pulse board, a survey's answers, a held-back notice and a week's questions only from where they belong", async () => {
    const [chapter, other] = ours.chapters;
    await row("private.pulse_layouts", { owner_id: people.member.id, organization_id: ours.id, chapter_id: chapter, hat: "member", entries: JSON.stringify(["mine"]) });
    const shown = (owner, organization, place, hat = "member") => inside(null, "select private.pulse_layout_shown($1,$2,$3,$4)", [owner.id, organization.id, place, hat]);
    expect([await shown(people.member, ours, chapter), await shown(people.fellow, ours, chapter), await shown(people.member, theirs, chapter), await shown(people.member, ours, other), await shown(people.member, ours, chapter, "admin")]).toEqual([["mine"], null, null, null, null]);

    const [survey, beside, answer] = [randomUUID(), randomUUID(), randomUUID()];
    const sent = { status: "submitted", submitted_at: new Date("2026-12-10T12:00:00Z") };
    await row("public.organization_survey_sessions", { id: answer, organization_id: ours.id, survey_id: survey, respondent_user_id: people.member.id, ...sent });
    for (const more of [{ organization_id: theirs.id, survey_id: survey }, { organization_id: ours.id, survey_id: beside }, { organization_id: ours.id, survey_id: survey, status: "started" }, { organization_id: ours.id, survey_id: survey, submitted_at: new Date("2026-12-01T12:00:00Z") }]) await row("public.organization_survey_sessions", { respondent_user_id: randomUUID(), ...sent, ...more });
    expect(await q("select id from private.survey_window_sessions($1,$2,'2026-12-05','2026-12-15') id", [ours.id, survey])).toEqual([{ id: answer }]);

    const notice = randomUUID();
    const letter = { recipient_user_id: people.member.id, delivery_kind: "broadcast", source_kind: "broadcast", source_id: notice, state: "queued", locale: "en" };
    const letters = {};
    for (const [name, more] of [["ours", {}], ["theirs", { organization_id: theirs.id, recipient_user_id: people.stranger.id }], ["another", { source_id: randomUUID() }], ["sent", { state: "sent", recipient_user_id: people.fellow.id }]]) {
      letters[name] = randomUUID();
      await row("public.engagement_delivery_outbox", { organization_id: ours.id, ...letter, id: letters[name], ...more });
    }
    expect(await inside(null, "select private.suppress_archived_broadcast_delivery($1,$2)", [ours.id, notice])).toBe(DONE);
    const states = Object.fromEntries((await q("select id, state from public.engagement_delivery_outbox where id = any($1::uuid[])", [Object.values(letters)])).map(({ id, state }) => [id, state]));
    expect(Object.entries(letters).map(([name, id]) => `${name} ${states[id]}`).join(", ")).toBe("ours suppressed, theirs queued, another queued, sent sent");

    const asked = {};
    for (const [name, more] of [["ours", {}], ["beside", { chapter_id: other }], ["far", { chapter_id: theirs.chapters[0] }], ["draft", { editorial_state: "archived", user_id: people.fellow.id }]]) await row("public.member_weekly_questions", { id: asked[name] = randomUUID(), chapter_id: chapter, user_id: people.member.id, editorial_state: "submitted", ...more });
    expect(await inside(null, "select private.reserve_weekly_questions($1,$2,'most_supported',10,$3) -> 'selectedIds'", [ours.id, chapter, randomUUID()])).toEqual([asked.ours]);
  });

  describe("that take a step back again", () => {
    const state = (table, target) => inside(null, "select private.learning_membership_state($1,$2)", [table, target]);

    it("read the state of exactly the person, chapter, office or union that is named", async () => {
      const chapter = ours.chapters[0];
      expect(await state("public.organization_role_grants", `${ours.id}:${people.admin.id}:admin`)).toEqual({ granted: true });
      for (const target of [`${theirs.id}:${people.admin.id}:admin`, `${ours.id}:${people.member.id}:admin`, `${ours.id}:${people.admin.id}:advisor`]) expect(await state("public.organization_role_grants", target)).toEqual({ granted: false });
      expect(await state("public.member_role_chapters", `${people.steward.id}:steward:${chapter}`)).toMatchObject({ granted: true });
      for (const target of [`${people.member.id}:steward:${chapter}`, `${people.steward.id}:vp:${chapter}`, `${people.steward.id}:steward:${ours.chapters[1]}`]) expect(await state("public.member_role_chapters", target)).toMatchObject({ granted: false });
      expect(await state("public.member_chapter_memberships", `m:${people.steward.id}:${chapter}`)).toMatchObject({ status: "active", roles: [{ role: "steward" }] });
      expect(await state("public.member_chapter_memberships", `m:${people.member.id}:${chapter}`)).toMatchObject({ status: "active", roles: [] });
      expect(await state("public.member_chapter_memberships", `m:${people.member.id}:${ours.chapters[1]}`)).toMatchObject({ status: "revoked", roles: [] });
      for (const part of ["p", "t", "o"]) {
        expect(await state("public.member_chapter_memberships", `${part}:${people.member.id}:${chapter}`)).toEqual(expect.any(Object));
        expect(await state("public.member_chapter_memberships", `${part}:${people.member.id}:${ours.chapters[1]}`)).toBeNull();
        expect(await after(() => leavesChapter(people.member), () => state("public.member_chapter_memberships", `${part}:${people.member.id}:${chapter}`))).toBeNull();
      }
      await q("update public.member_profiles set full_name='Only This One' where id=$1", [people.member.id]);
      expect([(await state("public.member_profiles", people.member.id)).full_name, (await state("public.member_profiles", people.fellow.id)).full_name]).toEqual(["Only This One", "Fictional Member"]);
      await proof.setting(ours, "features.dues.enabled", true);
      expect([await state("public.organization_setting_values", `${ours.id}:features.dues.enabled`), await state("public.organization_setting_values", `${theirs.id}:features.dues.enabled`), await state("public.organization_setting_values", `${ours.id}:features.dues.other`)])
        .toEqual([{ overridden: true, value: true }, { overridden: false, value: null }, { overridden: false, value: null }]);
      expect(await state("public.member_cases", people.member.id)).toBe("22023");
    });

    it("put a union's setting back only for its own admin, and only where the union decides", async () => {
      const pick = async (editable) => (await one("select key from public.platform_setting_definitions where organization_editable=$1 and value_kind='boolean' and (release_at is null or release_at <= now()) and not private.learning_setting_excluded(key) order by key limit 1", [editable])).key;
      const [open, fixed] = [await pick(true), await pick(false)];
      const undo = (who, organization, key = open, mode = "check", image = { overridden: false }) => inside(who, "select private.learning_undo_organization_setting($1,$2::jsonb)", [mode, JSON.stringify({ target_id: `${organization.id}:${key}`, before_image: image })]);
      expect(await undo(people.admin, ours)).toBeNull();
      for (const [who, organization, key] of [[people.admin, theirs], [people.member, ours], [people.steward, ours], [people.stranger, ours], [proof.halfWay(people.admin), ours], [null, ours], [people.admin, ours, fixed], [people.admin, ours, "no.such.setting"]]) expect(await undo(who, organization, key)).toBe("42501");
      expect(await undo(people.admin, ours, open, "check", { overridden: true, value: "neither yes nor no" })).toBe("22023");
      for (const union of [ours, theirs]) await proof.setting(union, open, true);
      expect(await undo(people.admin, ours, open, "apply")).toBeNull();
      expect(await q("select organization_id as id from public.organization_setting_values where setting_key=$1 and organization_id = any($2::uuid[])", [open, [ours.id, theirs.id]])).toEqual([{ id: theirs.id }]);
    });

    it("put a union's entry in the directory back only for those who lead that union", async () => {
      const check = (who, organization, image = { present: false }) => inside(who, "select private.learning_undo_network_profile('check',$1::jsonb)", [JSON.stringify({ target_id: organization.id, before_image: image })]);
      expect(await check(people.admin, ours)).toBeNull();
      for (const [who, organization] of [[people.admin, theirs], [people.member, ours], [people.stranger, ours], [proof.halfWay(people.admin), ours], [null, ours]]) expect(await check(who, organization)).toBe("42501");
      // Under another union it goes only with that union's word.
      expect(await check(people.admin, ours, { present: true, display_name: "Ours", parent_organization_id: theirs.id })).toBe("42501");
      expect(await check(people.admin, ours, { present: true, display_name: "Ours" })).toBeNull();
    });

    it("put a task's follower or link back only for who may still change that task", async () => {
      await plain("public.chapter_tasks");
      await plain("public.chapter_task_watchers");
      const task = async (chapter, number) => (await one("insert into public.chapter_tasks(chapter_id,title,task_number) values($1,'Made-up task',$2) returning id", [chapter, number])).id;
      const [mine, far] = [await task(ours.chapters[0], 1), await task(ours.chapters[1], 1)];
      await q("insert into public.chapter_task_watchers(user_id,task_id,chapter_id) values($1,$2,$3)", [people.member.id, mine, ours.chapters[0]]);
      const edge = (id) => inside(null, "select private.learning_task_edge_state('public.chapter_task_watchers',$1)", [id]);
      expect([await edge(`${mine}:${people.member.id}`), await edge(`${mine}:${people.fellow.id}`), await edge(`${far}:${people.member.id}`)]).toEqual([{ live: true, task_id: mine, user_id: people.member.id }, { live: false }, { live: false }]);
      const check = (who, image, table = "chapter_task_watchers", kind = "task_unwatch") => inside(who, "select private.learning_undo_task_edge('check',$1::jsonb)", [JSON.stringify({ target_table: `public.${table}`, target_id: randomUUID(), action_kind: kind, before_image: image })]);
      const follow = (person, id = mine) => ({ live: true, task_id: id, user_id: person.id });
      expect(await check(people.member, follow(people.member))).toBeNull();
      for (const [who, image] of [[people.member, follow(people.fellow)], [people.member, follow(people.member, far)], [people.stranger, follow(people.stranger)], [people.member, follow(people.member, randomUUID())]]) expect(await check(who, image)).toBe("42501");
      const link = { live: true, task_id: mine, label: "Link", record_url: "https://example.invalid" };
      expect([await check(people.steward, link, "chapter_task_attachments", "task_link_remove"), await check(people.member, link, "chapter_task_attachments", "task_link_remove"), await check(people.theirSteward, link, "chapter_task_attachments", "task_link_remove")]).toEqual([null, "42501", "42501"]);
      await q("update public.chapter_tasks set deleted_at=now() where id=$1", [mine]);
      expect([await check(people.member, follow(people.member)), await check(people.steward, link, "chapter_task_attachments", "task_link_remove")]).toEqual(["42501", "42501"]);
    });
  });

  // Of these the wording was compared, never the answer.
  describe("that so far were only compared word by word", () => {
    const TASK = { action_kind: "task_file_upload" };
    const holds = async (person, role, chapter) => {
      for (const table of ["public.member_roles", "public.member_role_chapters"]) { await plain(table); await q(`insert into ${table}(user_id,role,chapter_id) values($1,$2,$3)`, [person.id, role, chapter]); }
    };
    // What a made-up row points at need not exist while it is changed; undone with the rest of the case.
    const loose = async (table, column) => {
      for (const { name } of await q("select quote_ident(c.conname) as name from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey) where c.contype='f' and c.conrelid=$1::regclass and a.attname=$2", [table, column])) await q(`alter table ${table} drop constraint ${name}`);
    };
    const undo = (who, helper, target, more = {}) => inside(who, `select private.${helper}('check',$1::jsonb)`, [JSON.stringify({ target_id: target, before_image: {}, ...more })]);

    it("let staff in by office, union and second step", async () => {
      const ask = {
        rewards: (who) => inside(who, "select private.assert_reward_economy_reader()"),
        evidence: (who) => inside(who, "select private.require_administrative_evidence_staff()"),
        records: (who) => inside(who, "select private.assert_retention_admin($1)", [ours.id]),
        reading: (who) => inside(who, "select private.casework_procedure_actor(false)"),
        writing: (who) => inside(who, "select private.casework_procedure_actor(true)"),
      };
      const seen = {};
      for (const [name, question] of Object.entries(ask)) seen[name] = await Promise.resolve().then(async () => { const answers = []; for (const who of [people.admin, people.steward, people.member, proof.halfWay(people.admin), null]) answers.push((await question(who)) !== "42501"); return answers; });
      expect(seen).toEqual({
        rewards: [true, false, false, false, false],
        evidence: [true, false, false, false, false],
        records: [true, false, false, false, false],
        reading: [true, false, false, false, false],
        writing: [true, false, false, false, false],
      });
      expect(await inside(people.admin, "select private.assert_retention_admin($1)", [theirs.id])).toBe("42501");
      const staff = (who, organization) => inside(who, "select private.organization_coordination_is_staff($1)", [organization]);
      expect([await staff(people.admin, ours.id), await staff(people.admin, theirs.id), await staff(people.admin, null), await staff(people.member, ours.id), await staff(null, ours.id)].map(Boolean)).toEqual([true, false, false, false, false]);
      const union = (who) => inside(who, "select private.mi1_require_selected_organization()");
      expect([await union(people.member), await union(people.stranger), await union(proof.halfWay(people.admin)), await union(null)]).toEqual([ours.id, theirs.id, "42501", "42501"]);
      expect(await after(async () => { await leaves(people.member); await leavesChapter(people.member); }, () => union(people.member))).toBe("42501");
    });

    it("show a conversation only to the steward it is with, the member's own, or one its chapter lets read", async () => {
      const [addressed, open, far] = [randomUUID(), randomUUID(), randomUUID()];
      await row("public.member_conversations", { id: addressed, user_id: people.member.id, steward_user_id: people.fellow.id });
      await row("public.member_conversations", { id: open, user_id: people.member.id });
      await row("public.member_conversations", { id: far, user_id: people.stranger.id, steward_user_id: people.stranger.id });
      const reads = (person, id = addressed) => inside(null, "select private.steward_actor_reads_conversation($1,$2)", [person.id, id]);
      const policy = (organization, grievances, breadth = "chapter") => q("insert into private.chapter_access_policies(chapter_id,steward_grievances,steward_breadth) select id,$2,$3 from public.chapters where organization_id=$1 on conflict(chapter_id) do update set steward_grievances=excluded.steward_grievances, steward_breadth=excluded.steward_breadth", [organization.id, grievances, breadth]);
      for (const organization of [ours, theirs]) await policy(organization, false);
      expect([await reads(people.fellow), await reads(people.steward), await reads(people.steward, open), await reads(people.steward, randomUUID())]).toEqual([true, false, true, false]);
      const kase = (steward, person) => row("public.member_cases", { user_id: person.id, steward_user_id: steward.id, organization_id: ours.id, case_type: "discipline" });
      expect(await after(() => kase(people.steward, people.member), () => reads(people.steward))).toBe(true);
      expect(await after(() => kase(people.steward, people.fellow), () => reads(people.steward))).toBe(false);
      expect(await after(() => kase(people.admin, people.member), () => reads(people.steward))).toBe(false);
      for (const organization of [ours, theirs]) await policy(organization, true);
      expect([await reads(people.steward), await reads(people.member), await reads(people.admin), await reads(people.elsewhere), await reads(people.theirSteward), await reads(people.steward, far)]).toEqual([true, false, false, false, false, false]);
      // The union's own steward reaches every chapter; a steward of another chapter only where that is agreed.
      await plain("public.organization_role_grants");
      await q("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [theirs.id, people.elsewhere.id]);
      const office = (role, organization = ours) => q("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,$3,$2)", [organization.id, people.elsewhere.id, role]);
      expect([await after(() => office("steward"), () => reads(people.elsewhere)), await after(() => office("advisor"), () => reads(people.elsewhere)), await after(() => office("steward", theirs), () => reads(people.elsewhere))]).toEqual([true, false, false]);
      const beside = (role) => holds(people.elsewhere, role, ours.chapters[1]);
      expect(await after(() => beside("steward"), () => reads(people.elsewhere))).toBe(false);
      await policy(ours, true, "local");
      expect([await after(() => beside("steward"), () => reads(people.elsewhere)), await after(() => beside("vp"), () => reads(people.elsewhere)), await reads(people.theirSteward)]).toEqual([true, false, false]);
    });

    it("promise a member a reader only while a steward can read them", async () => {
      const someone = (person) => inside(null, "select private.chapter_steward_reader_exists($1)", [person.id]);
      expect([await someone(people.member), await someone(people.stranger), await someone(people.steward)]).toEqual([true, true, false]);
      for (const change of [() => leaves(people.steward), () => q("update auth.users set banned_until = now() + interval '1 day' where id=$1", [people.steward.id]), async () => { await q("delete from public.member_role_chapters where user_id=$1", [people.steward.id]); await q("delete from public.member_roles where user_id=$1", [people.steward.id]); await holds(people.steward, "vp", ours.chapters[0]); }]) expect(await after(change, () => someone(people.member))).toBe(false);
    });

    it("read a workplace's reports only as staff of that chapter with both steps", async () => {
      const reads = (who, organization = ours, chapter = ours.chapters[0]) => inside(who, "select private.workplace_issue_reader($1,$2)", [organization.id, chapter]);
      expect([await reads(people.steward), await reads(people.admin), await reads(people.member), await reads(people.theirSteward), await reads(proof.halfWay(people.steward)), await reads(proof.halfWay(people.admin)), await reads(null)]).toEqual([true, true, false, false, false, false, false]);
      expect([await reads(people.admin, ours, theirs.chapters[0]), await reads(people.admin, theirs, theirs.chapters[0]), await reads(people.theirSteward, ours, theirs.chapters[0]), await reads(people.admin, ours, "no-such-chapter")]).toEqual([false, false, false, false]);
    });

    it("set the away note only of a steward who still belongs there", async () => {
      const may = (person, chapter = ours.chapters[0]) => inside(null, "select private.steward_away_eligible($1,$2)", [chapter, person.id]);
      expect([await may(people.steward), await may(people.member), await may(people.admin), await may(people.theirSteward), await may(people.steward, ours.chapters[1]), await may(people.steward, theirs.chapters[0])]).toEqual([true, false, false, false, false, false]);
      for (const lost of [leaves, leavesChapter]) expect(await after(() => lost(people.steward), () => may(people.steward))).toBe(false);
    });

    it("send a sign-in only to the provider of the union that is named", async () => {
      const [mine, far] = [randomUUID(), randomUUID()];
      await plain("public.platform_setting_definitions");
      await q("update public.platform_setting_definitions set release_at = now() - interval '1 day' where key='features.security.sso'"); // not released yet; only in here
      for (const [organization, id] of [[ours, mine], [theirs, far]]) {
        await proof.setting(organization, "features.security.sso", true);
        await row("public.organization_sso_connections", { organization_id: organization.id, status: "registered", gotrue_provider_id: id });
      }
      const provider = (organization) => inside(null, "select private.sso_active_provider($1)", [organization.id]);
      expect([await provider(ours), await provider(theirs), await provider({ id: randomUUID() })]).toEqual([mine, far, null]);
      expect(await after(() => proof.setting(ours, "features.security.sso", false), () => provider(ours))).toBeNull();
      await plain("public.organization_sso_connections");
      expect(await after(() => q("update public.organization_sso_connections set status='disabled' where organization_id=$1", [ours.id]), async () => [await provider(ours), await provider(theirs)])).toEqual([null, far]);
    });

    it("take a fresh key only from its own person and session", async () => {
      const key = (person, session = person.session) => inside(null, "select private.recent_verified_key_session($1,$2)", [person.id, session]);
      await plain("private.verified_key_policy");
      await q("update private.verified_key_policy set enabled=true, allow_staff=true"); // keys may be switched off outside; only in here
      for (const { session } of [people.admin, people.member]) await q("insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at) values($1,$2,'passkey',now(),now())", [randomUUID(), session]);
      await row("private.verified_key_sessions", { user_id: people.admin.id, session_id: people.admin.session, challenge_sha256: "a".repeat(64), assertion_sha256: "a".repeat(64), verified_at: new Date() });
      await row("private.verified_key_sessions", { user_id: people.member.id, session_id: people.member.session, challenge_sha256: "b".repeat(64), assertion_sha256: "b".repeat(64), verified_at: new Date(Date.now() - 11 * 60_000) });
      expect([await key(people.admin), await key(people.member), await key(people.member, people.admin.session), await key(people.admin, people.member.session)]).toEqual([true, false, false, false]);
    });

    it("tell of an event only who may see it", async () => {
      const event = async (organization, chapter) => { const id = randomUUID(); await row("public.member_events", { id, chapter_id: chapter, is_public: false, is_public_across_agencies: false }); return id; };
      const [mine, far] = [await event(ours, ours.chapters[0]), await event(theirs, theirs.chapters[0])];
      const told = async (person, id) => { await inside(null, "select private.notify_member_event($1,$2,'cancelled')", [person.id, id]); return (await q("select source_event_id as id from private.member_notification_event_sources where user_id=$1", [person.id])).map((line) => line.id); };
      expect([await told(people.member, mine), await told(people.member, far), await told(people.stranger, mine), await told(people.stranger, far)]).toEqual([[mine], [mine], [], [far]]);
      await row("private.member_stress_ledger", { user_id: people.fellow.id });
      expect([await told(people.fellow, mine), (await told(people.member, mine)).length]).toEqual([[], 2]);
    });

    it("look for an automation's work, a time zone and a unit's settings in the union that is named", async () => {
      const [task, kase, sealed] = [randomUUID(), randomUUID(), randomUUID()];
      await row("public.chapter_tasks", { id: task, chapter_id: ours.chapters[0], deleted_at: null });
      for (const [id, closed] of [[kase, false], [sealed, true]]) await row("public.member_cases", { id, user_id: people.member.id, organization_id: ours.id, chapter_id: ours.chapters[0], case_type: "discipline", reference: id, is_restricted: closed });
      const lines = { task: { task }, case: { kase }, casework_deadline: {}, checklist: {} };
      for (const [kind, table] of [["casework_deadline", "public.casework_deadlines"], ["checklist", "public.casework_checklists"]]) {
        lines[kind].open = randomUUID();
        await row(table, { id: lines[kind].open, case_id: kase, organization_id: ours.id, chapter_id: ours.chapters[0] });
        lines[kind].sealed = randomUUID();
        await row(table, { id: lines[kind].sealed, case_id: sealed, organization_id: ours.id, chapter_id: ours.chapters[0] });
      }
      lines.case.sealed = sealed;
      const within = (organization, kind, id) => inside(null, "select private.automation_recipe_source_in_scope($1,$2,$3)", [organization?.id ?? null, kind, id]);
      for (const [kind, ids] of Object.entries(lines)) for (const [name, id] of Object.entries(ids)) expect([await within(ours, kind, id), await within(theirs, kind, id), await within(null, kind, id)], `${kind} ${name}`).toEqual([name !== "sealed", false, false]);
      const belongs = (who, chapter = ours.chapters[0]) => inside(who, "select private.unit_setting_member($1,null)", [chapter]);
      expect([await belongs(people.member), await belongs(people.member, ours.chapters[1]), await belongs(people.stranger), await belongs(people.member, theirs.chapters[0]), await belongs(proof.halfWay(people.member)), await belongs(null)]).toEqual([true, false, false, false, false, false]);
    });

    it("take back a note, a file, a poll or a case's lock only for who may still change it", async () => {
      const kase = randomUUID();
      const note = randomUUID();
      await row("public.member_cases", { id: kase, user_id: people.member.id, organization_id: ours.id, chapter_id: ours.chapters[0], case_type: "discipline", is_restricted: false });
      await row("public.member_case_updates", { id: note, case_id: kase, user_id: people.member.id, author_user_id: people.member.id });
      const back = (who) => undo(who, "learning_undo_case_note", note);
      expect([await back(people.member), await back(people.fellow), await back(people.steward), await back(people.stranger), await back(proof.halfWay(people.member)), await back(null)]).toEqual([null, "42501", "42501", "42501", "42501", "42501"]);
      // Somebody who wrote on another's case and may no longer open it.
      await plain("public.member_case_updates");
      expect(await after(() => q("update public.member_case_updates set author_user_id=$2 where id=$1", [note, people.fellow.id]), () => back(people.fellow))).toBe("42501");

      const lock = (who, organization = ours) => undo(who, "learning_undo_case_restriction", kase, { organization_id: organization.id });
      expect([await lock(people.member), await lock(people.stranger), await lock(proof.halfWay(people.admin)), await lock(people.admin, theirs), await lock(null)]).toEqual(["42501", "42501", "42501", "42501", "42501"]);

      const [task, file] = [randomUUID(), randomUUID()];
      await row("public.chapter_tasks", { id: task, chapter_id: ours.chapters[0], deleted_at: null });
      await row("public.chapter_task_files", { id: file, task_id: task, chapter_id: ours.chapters[0], uploaded_by: people.steward.id });
      const remove = (who, more = TASK) => undo(who, "learning_undo_task_file", file, more);
      expect([await remove(people.steward), await remove(people.member), await remove(people.theirSteward), await remove(people.theirSteward, { action_kind: "task_file_restore" }), await remove(null)]).toEqual([null, "42501", "42501", "42501", "42501"]);

      const poll = randomUUID();
      await row("public.organization_live_polls", { id: poll, organization_id: ours.id, vote_count: 0 });
      const cancel = (who) => undo(who, "learning_undo_live_poll", poll);
      expect([await cancel(people.admin), await cancel(people.member), await cancel(people.theirSteward), await cancel(proof.halfWay(people.admin)), await cancel(null)]).toEqual([null, "42501", "42501", "42501", "42501"]);
    });

    it("take a case's result back only for a coordinator who may see that case", async () => {
      const [coordinator, theirCoordinator] = [await proof.person(ours, { role: "coordinator" }), await proof.person(theirs, { role: "coordinator" })];
      const [kase, sealed, far] = [randomUUID(), randomUUID(), randomUUID()];
      for (const [id, person, organization, closed] of [[kase, people.member, ours, false], [sealed, people.member, ours, true], [far, people.stranger, theirs, false]]) await row("public.member_cases", { id, user_id: person.id, organization_id: organization.id, chapter_id: organization.chapters[0], case_type: "discipline", reference: id, is_restricted: closed });
      const back = (who, id = kase) => undo(who, "learning_undo_case_outcome", id);
      expect([await back(coordinator), await back(theirCoordinator, far)]).toEqual([null, null]);
      for (const [who, id] of [[people.member], [people.steward], [people.admin], [theirCoordinator], [proof.halfWay(coordinator)], [null], [coordinator, far], [coordinator, sealed], [coordinator, randomUUID()]]) expect(await back(who, id)).toBe("42501");
    });

    it("show a chapter's photos only to its own member, for themselves", async () => {
      const opens = (who, viewer = who, chapter = ours.chapters[0]) => inside(who, "select private.chapter_photo_context($1,$2)", [chapter, viewer?.id ?? null]);
      expect(await opens(people.member)).toBe(ours.id);
      for (const [who, viewer, chapter] of [[people.member, people.fellow], [people.member, people.member, ours.chapters[1]], [people.member, people.member, theirs.chapters[0]], [people.stranger], [null], [null, people.member]]) expect(await opens(who, viewer, chapter)).toBe("42501");
      for (const lost of [leaves, leavesChapter]) expect(await after(() => lost(people.member), () => opens(people.member))).toBe("42501");
      expect(await after(() => proof.withPin(people.member), () => opens(people.member))).not.toBe(ours.id);
      expect(await after(() => row("private.demo_personas", { user_id: people.member.id, organization_id: ours.id }), () => opens(people.member))).toBe("42501");
    });

    it("write a private message only for one of the two it is between", async () => {
      const talk = randomUUID();
      const [low, high] = [people.member.id, people.fellow.id].sort();
      await row("public.member_peer_conversations", { id: talk, chapter_id: ours.chapters[0], user_low: low, user_high: high, scope: "chapter" });
      await loose("public.member_peer_conversations", "created_from_request");
      const write = (who, text = "Hello") => inside(who, "select private.write_peer_message($1,$2,$3,null) -> 'message' ->> 'body'", [talk, text, randomUUID()]);
      expect([await write(people.member), await write(people.fellow, "And to you")]).toEqual(["Hello", "And to you"]);
      expect([await write(people.steward), await write(people.admin), await write(people.stranger), await write(proof.halfWay(people.admin)), await write(null)]).toEqual(["22023", "22023", "22023", "42501", "42501"]);
      expect((await q("select sender_id as id from public.member_peer_messages where conversation_id=$1", [talk])).map(({ id }) => id).sort()).toEqual([low, high]);
    });

    it("list and send rewards only as an admin of the union or chapter that gave them", async () => {
      const grants = {};
      for (const [name, person, organization] of [["mine", people.member, ours], ["beside", people.elsewhere, ours], ["far", people.stranger, theirs]]) await row("public.member_reward_grants", { id: grants[name] = randomUUID(), user_id: person.id, organization_id: organization.id, status: "granted", source: "grant", item_fulfillment: "instant", organization_catalog: false });
      await loose("public.member_reward_grants", "item_key");
      const names = Object.fromEntries(Object.entries(grants).map(([name, id]) => [id, name]));
      const list = async (who) => { const found = await inside(who, "select public.get_admin_reward_queue_without_shipping_legacy()"); return Array.isArray(found) ? found.map(({ id }) => names[id] ?? "another").sort() : found; };
      expect([await list(people.admin), await list(people.member), await list(people.steward), await list(proof.halfWay(people.admin)), await list(null)]).toEqual([["beside", "mine"], "42501", "42501", "42501", "42501"]);
      await holds(people.fellow, "admin", ours.chapters[0]);
      expect(await list(people.fellow)).toEqual(["mine"]);
      const send = (who, name) => inside(who, "select public.fulfill_reward_without_evidence_legacy($1) ->> 'status'", [grants[name]]);
      expect([await send(people.member, "mine"), await send(people.admin, "far"), await send(people.fellow, "beside"), await send(proof.halfWay(people.admin), "mine"), await send(null, "mine")]).toEqual(["22023", "22023", "22023", "42501", "42501"]);
      expect(await send(people.admin, "mine")).toBe("delivered");
    });

    it("name a person's offices only to that person, after both steps", async () => {
      const roles = async (who) => (await inside(who, "select private.staff_onboarding_roles()")).map(({ role }) => role);
      expect([await roles(people.admin), await roles(people.steward), await roles(people.member), await roles(proof.halfWay(people.admin)), await roles(null)]).toEqual([["admin"], ["steward"], [], [], []]);
    });

    it("book an appointment and read what people wrote to us only for the right caller", async () => {
      const book = (who) => inside(who, "select public.book_appointment_without_place_legacy('no-such-kind',30,now()+interval '1 day')");
      expect([await book(people.member), await book(proof.halfWay(people.admin)), await book(null)]).toEqual(["22023", "42501", "42501"]);
      for (const who of [people.member, people.admin, people.theirSteward, null]) expect(await inside(who, "select public.get_operator_app_feedback(null,null)")).toBe("42501");
    });

    it("tell of the end of a learning period only in the union that had it", async () => {
      const period = randomUUID();
      await row("private.organization_learning_periods", { id: period, organization_id: ours.id });
      for (const person of [people.member, people.stranger]) await row("private.learning_action_journal", { period_id: period, organization_id: ours.id, actor_user_id: person.id, state: "active", target_id: randomUUID() });
      const mine = [people.member, people.fellow, people.elsewhere, people.steward, people.admin].map(({ id }) => id).sort();
      const told = async (notice) => {
        const before = (await q("select id from public.member_notifications")).map(({ id }) => id);
        await inside(null, "select private.learning_period_notify($1,$2)", [period, notice]);
        return (await q("select user_id as id from public.member_notifications where not (id = any($1::uuid[]))", [before])).map(({ id }) => id).sort();
      };
      expect(await told("one_day")).toEqual([people.member.id]);
      expect(await told("ended")).toEqual(mine);
    });

    it("run an automation only while its own union has them switched on", async () => {
      const [definition, run] = [randomUUID(), randomUUID()];
      for (const [organization, enabled] of [[ours, false], [theirs, true]]) { await q("delete from public.organization_automation_settings where organization_id=$1", [organization.id]); await row("public.organization_automation_settings", { organization_id: organization.id, enabled, max_effects_per_run: 5 }); }
      await row("public.organization_automation_definitions", { id: definition, organization_id: ours.id, version: 1, schema_version: 1, trigger_kind: "overdue_task", threshold_days: 1, cadence: "daily", task_priority: "low" });
      await row("public.organization_automation_runs", { id: run, organization_id: ours.id, definition_id: definition, definition_version: 1, status: "in_progress", mode: "manual" });
      expect(await inside(null, "select private.cr108_execute_run($1) ->> 'failureCode'", [run])).toBe("disabled");
    });
  });
});
