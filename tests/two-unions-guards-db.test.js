// @vitest-environment node
//
// Two unions with the same things in them. A function that works for one of
// them must neither count, change nor show the other's, and what one person
// did must not count for another. A mutation run on December 24, 2026 could
// take every such lock out of these functions together without a failing test.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { live, protectionProof } from "./helpers/protection-proof.mjs";
import { releaseLeftOutSwitches } from "./helpers/release-calendar-holds.js";

(live ? describe : describe.skip)("two unions side by side on a disposable database", () => {
  let ours;
  let theirs;
  const people = {};
  const proof = protectionProof("two-unions-guards-proof", async () => {
    ours = await proof.organization({ chapters: 2 });
    theirs = await proof.organization();
    people.member = await proof.person(ours);
    people.fellow = await proof.person(ours);
    people.elsewhere = await proof.person(ours, { chapter: ours.chapters[1] });
    people.staff = await proof.person(ours, { role: "steward", organizationRole: "admin" });
    people.stranger = await proof.person(theirs);
    people.theirStaff = await proof.person(theirs, { role: "steward", organizationRole: "admin" });
  });
  const { q, one, as } = proof;
  const leaves = (person) => q("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1", [person.id]);
  const leavesChapter = (person) => q("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [person.id]);
  // Rows are written directly here; what a form or a seal would check first is not the subject.
  const plain = (table) => q(`alter table ${table} disable trigger user`);
  // The function's own owner, with this person signed in: for helpers that no app may call directly.
  async function inside(person, text, values = []) {
    await q("select set_config('request.jwt.claims', $1, true)", [person ? JSON.stringify({ role: "authenticated", sub: person.id, session_id: person.session, aal: person.aal }) : ""]);
    const rows = await q(text, values);
    await q("select set_config('request.jwt.claims', '', true)");
    return Object.values(rows[0])[0];
  }
  const value = async (who, text, values) => { const answer = await as(who, text, values); expect(answer.code, answer.message).toBeUndefined(); return answer.value; };

  it("knows who belongs to which union", async () => {
    const inIt = (organization, person) => inside(null, "select private.engagement_user_in_organization($1,$2)", [organization.id, person.id]);
    expect([await inIt(ours, people.member), await inIt(theirs, people.member), await inIt(ours, people.stranger)]).toEqual([true, false, false]);
    const mine = (person, organization) => inside(person, "select private.is_organization_member($1)", [organization.id]);
    expect([await mine(people.member, ours), await mine(people.member, theirs), await mine(proof.halfWay(people.member), ours), await mine(null, ours)]).toEqual([true, false, false, false]);
    await leaves(people.member);
    expect([await inIt(ours, people.member), await mine(people.member, ours)]).toEqual([false, false]);
  });

  it("lets a person read a linked task only while they belong to its chapter and union", async () => {
    await plain("public.chapter_tasks");
    const { id: task } = await one("insert into public.chapter_tasks(chapter_id,title,task_number) values($1,'Made-up task',1) returning id", [ours.chapters[0]]);
    const reads = (person) => inside(null, "select private.cw_task_readable($1,$2)", [person.id, task]);
    expect([await reads(people.member), await reads(people.elsewhere), await reads(people.stranger)]).toEqual([true, false, false]);
    for (const lost of [leaves, leavesChapter]) {
      await q("savepoint lost");
      await lost(people.member);
      expect(await reads(people.member)).toBe(false);
      await q("rollback to savepoint lost");
    }
    await q("update public.chapter_tasks set deleted_at=now() where id=$1", [task]);
    expect(await reads(people.member)).toBe(false);
  });

  it("seals a dues assessment over exactly the people it is for", async () => {
    const seal = (scope, chapter) => inside(null, "select private.dues_fingerprint($1,'Dues','',$2,$3,1000,'2027-01-31')", [ours.id, scope, chapter ?? null]);
    const pays = (organization, person) => q("insert into public.dues_member_subjects(organization_id,user_id) values($1,$2) on conflict do nothing", [organization.id, person.id]);
    await q("delete from public.dues_member_subjects where organization_id = any($1::uuid[])", [[ours.id, theirs.id]]);
    await pays(ours, people.member);
    const both = async () => [await seal("organization"), await seal("chapter", ours.chapters[0])];
    const before = await both();
    await pays(theirs, people.stranger);
    expect(await both()).toEqual(before);
    await pays(ours, people.elsewhere);
    const [whole, chapter] = await both();
    expect([whole === before[0], chapter === before[1]]).toEqual([false, true]);
    await pays(ours, people.fellow);
    expect(await seal("chapter", ours.chapters[0])).not.toBe(chapter);
    await leavesChapter(people.fellow);
    expect(await seal("chapter", ours.chapters[0])).toBe(chapter);
  });

  it("reads one union's journal", async () => {
    for (const [organization, person] of [[ours, people.member], [theirs, people.stranger]]) {
      await q("insert into public.organization_audit_ledger(organization_id,domain,event_type,action,entity_type,idempotency_key) values($1,'administration','made_up','update','organization',gen_random_uuid())", [organization.id]);
      await q("insert into public.organization_audit_events(organization_id,event_type,actor_user_id,idempotency_key) values($1,'qa_question_asked',$2,gen_random_uuid())", [organization.id, person.id]);
    }
    const items = (await q("select item from private.organization_audit_ledger_items($1,now()-interval '1 day',now()+interval '1 day',100)", [ours.id])).map(({ item }) => item);
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(new Set(items.map(({ organizationId }) => organizationId))).toEqual(new Set([ours.id]));
  });

  it("reports one union's calendar connection, and ends only that one", async () => {
    for (const [organization, address, events] of [[ours, "ours@example.invalid", 1], [theirs, "theirs@example.invalid", 2]]) {
      await q("insert into private.organization_calendar_push_connections(organization_id,status,credential_ref,account_email) values($1,'connected',gen_random_uuid(),$2)", [organization.id, address]);
      for (let event = 0; event < events; event += 1) await q("insert into private.organization_calendar_event_pushes(organization_id,event_id,google_event_id,calendar_id,failure_count) values($1,$2,'g','primary',1)", [organization.id, `event-${event}`]);
    }
    const report = (organization) => inside(null, "select private.organization_calendar_push_status_payload($1)", [organization.id]);
    expect(await report(ours)).toMatchObject({ connection: { accountEmail: "ours@example.invalid" }, copiedEvents: 1, failingEvents: 1 });
    expect(await report(theirs)).toMatchObject({ connection: { accountEmail: "theirs@example.invalid" }, copiedEvents: 2, failingEvents: 2 });
    for (const who of [people.member, proof.halfWay(people.staff)]) expect(await as(who, "select public.disconnect_organization_calendar_push()")).toMatchObject({ code: "42501" });
    await value(people.staff, "select public.disconnect_organization_calendar_push()");
    expect([(await report(ours)).connection, (await report(theirs)).connection.accountEmail, (await report(theirs)).copiedEvents]).toEqual([null, "theirs@example.invalid", 2]);
  });

  it("ends one union's document store", async () => {
    for (const organization of [ours, theirs]) await q("insert into public.organization_integrations(organization_id,provider,status) values($1,'google_drive','connected') on conflict (organization_id,provider) do update set status='connected'", [organization.id]);
    for (const who of [people.member, proof.halfWay(people.staff)]) expect(await as(who, "select public.disconnect_google_drive()")).toMatchObject({ code: "42501" });
    await value(people.staff, "select public.disconnect_google_drive()");
    const status = async (organization) => (await one("select status from public.organization_integrations where organization_id=$1 and provider='google_drive'", [organization.id])).status;
    expect([await status(ours), await status(theirs)]).toEqual(["revoked", "connected"]);
  });

  it("takes only a union's own living key for its automatic member list", async () => {
    for (const organization of [ours, theirs]) await q("insert into public.organization_integrations(organization_id,provider,status) values($1,'scim','requested') on conflict (organization_id,provider) do update set status='requested'", [organization.id]);
    await q("insert into public.scim_tokens(organization_id,token_hash,label,token_prefix,expires_at) values($1,$2,'Key','ug_scim_0000',now()+interval '1 day')", [theirs.id, "a".repeat(64)]);
    const refresh = (organization) => q("select private.scim_refresh_provider_status($1)", [organization.id]);
    const status = async (organization) => (await one("select status from public.organization_integrations where organization_id=$1 and provider='scim'", [organization.id])).status;
    await refresh(ours);
    expect([await status(ours), await status(theirs)]).toEqual(["unset", "requested"]);
  });

  it("gives an office from the outside list to the person it names only", async () => {
    const { id: group } = await one("insert into public.scim_groups(organization_id,display_name,mapped_role) values($1,'Coordinators','coordinator') returning id", [ours.id]);
    const entry = async (name) => (await one("insert into public.scim_users(organization_id,user_name,directory_user_name) values($1,$2,$2) returning id", [ours.id, `${name}@example.invalid`])).id;
    const [named, other] = [await entry("named"), await entry("other")];
    await q("insert into public.scim_group_members(group_id,user_id,organization_id) values($1,$2,$3)", [group, named, ours.id]);
    const office = (id) => inside(null, "select private.scim_mapped_role($1)", [id]);
    expect([await office(named), await office(other)]).toEqual(["coordinator", null]);
  });

  describe("the question of the week", () => {
    const list = async (who) => (await value(who, "select public.list_weekly_questions()")).map(({ body, submittedByMe, boostedByMe }) => ({ body, submittedByMe, boostedByMe }));
    it("shows a chapter its own questions, and each person only their own vote", async () => {
      const put = async (person, body) => (await one("insert into public.member_weekly_questions(chapter_id,user_id,week_start,body,options,editorial_state) values($1,$2,date_trunc('week', private.eastern_day()::timestamp)::date,$3,'[]','submitted') returning id", [person.chapter, person.id, body])).id;
      const question = await put(people.member, "Which day suits the meeting?");
      await put(people.elsewhere, "Another chapter's question here");
      await put(people.stranger, "Another union's question here");
      await q("insert into public.member_weekly_question_supports(question_id,user_id) values($1,$2)", [question, people.fellow.id]);
      const body = "Which day suits the meeting?";
      expect(await list(people.member)).toEqual([{ body, submittedByMe: true, boostedByMe: false }]);
      expect(await list(people.fellow)).toEqual([{ body, submittedByMe: false, boostedByMe: true }]);
      expect(await as(proof.halfWay(people.member), "select public.list_weekly_questions()")).toMatchObject({ code: "42501" });
    });
  });

  describe("a request for an accommodation", () => {
    const send = (who, id, status, key = randomUUID(), note = "A reason") => as(who, "select public.transition_member_accommodation_request($1,$2,$3,$4)", [id, status, note, key]);
    const file = async (organization, person) => { await plain("public.member_accommodation_requests"); const id = randomUUID(); await q("insert into public.member_accommodation_requests(id,organization_id,member_user_id,request_type,description) values($1,$2,$3,'schedule','Made-up request')", [id, organization.id, person.id]); return id; };
    const status = async (id) => (await one("select status from public.member_accommodation_requests where id=$1", [id])).status;

    it("is taken back by the person who made it, and by nobody else", async () => {
      const id = await file(ours, people.member);
      for (const who of [people.fellow, people.staff, people.stranger, people.theirStaff]) expect((await send(who, id, "withdrawn")).code).toMatch(/22023|42501/);
      for (const who of [people.member, people.fellow, people.theirStaff]) expect((await send(who, id, "approved")).code).toMatch(/22023|42501/);
      expect(await status(id)).toBe("submitted");
      await proof.withPin(people.member);
      expect((await send(people.member, id, "withdrawn")).code).toBe("42501");
      await q("delete from private.member_pin_sessions where user_id=$1", [people.member.id]);
      expect((await send(people.member, id, "withdrawn")).code).toBeUndefined();
      expect(await status(id)).toBe("withdrawn");
    });

    it("is not moved by the key of somebody else's change", async () => {
      const [first, second] = [await file(ours, people.member), await file(ours, people.fellow)];
      const key = randomUUID();
      expect((await send(people.member, first, "withdrawn", key)).value).toMatchObject({ status: "withdrawn" });
      // The same key again says where the request stands; for another person or request it is refused.
      expect((await send(people.member, first, "withdrawn", key)).value).toMatchObject({ status: "withdrawn" });
      expect((await send(people.fellow, second, "withdrawn", key)).code).toBe("22023");
      expect(await status(second)).toBe("submitted");
    });
  });

  it("lets staff write and change polls of their own union and chapters only", async () => {
    const save = (who, poll) => as(who, "select public.save_organization_live_poll($1::jsonb)", [JSON.stringify({ title: "Made-up poll", options: ["Yes", "No"], ...poll })]);
    expect((await save(people.member, {})).code).toBe("42501");
    expect((await save(people.staff, { eligibility: "chapter", chapterId: theirs.chapters[0] })).code).toBe("42501");
    expect((await save(people.staff, {})).code).toBeUndefined();
    const { id } = await one("insert into public.organization_live_polls(organization_id,title,state) values($1,'Their poll','draft') returning id", [theirs.id]);
    expect((await save(people.staff, { id, title: "Taken over" })).code).toBe("P0002");
    expect((await one("select title from public.organization_live_polls where id=$1", [id])).title).toBe("Their poll");
    expect((await save(people.theirStaff, { id, title: "Changed" })).code).toBeUndefined();
  });

  it("answers an invitation to a poll only where the person may come", async () => {
    const poll = async (organization, chapter) => (await one("insert into public.organization_live_polls(organization_id,chapter_id,title,state) values($1,$2,'Made-up poll','open') returning id", [organization.id, chapter ?? null])).id;
    const reply = async (who, id) => (await as(who, "select public.rsvp_organization_live_poll($1,'yes')", [id])).code ?? "came";
    const [open, hers, foreign] = [await poll(ours), await poll(ours, ours.chapters[1]), await poll(theirs)];
    expect([await reply(people.member, open), await reply(people.member, hers), await reply(people.member, foreign), await reply(people.elsewhere, hers), await reply(proof.halfWay(people.member), open)]).toEqual(["came", "P0002", "P0002", "came", "42501"]);
  });

  it("keeps one person's order of the workspace from the next", async () => {
    const save = (who, order) => as(who, "select public.save_compass_workspace_preferences($1::jsonb,'[]'::jsonb)", [JSON.stringify(order)]);
    await save(people.member, ["tasks", "polls"]);
    await save(people.fellow, ["cases"]);
    const rows = await q("select user_id, module_order from public.compass_workspace_preferences where organization_id=$1 order by array_position($2::uuid[], user_id)", [ours.id, [people.member.id, people.fellow.id]]);
    expect(rows.map(({ module_order: order }) => order)).toEqual([["tasks", "polls"], ["cases"]]);
    expect((await save(proof.halfWay(people.member), ["cases"])).code).toBe("42501");
  });

  it("writes one union's holidays anew without the other's", async () => {
    for (const organization of [ours, theirs]) await q("insert into public.organization_holidays(organization_id,holiday_date,label) values($1,'2027-07-04','Old day')", [organization.id]);
    const days = await value(people.staff, "select public.casework_set_holidays($1::jsonb)", [JSON.stringify([{ holiday_date: "2027-09-06", label: "Labor Day" }])]);
    expect(days.map(({ label, organization_id: of }) => [label, of])).toEqual([["Labor Day", ours.id]]);
    expect(await q("select label from public.organization_holidays where organization_id=$1", [theirs.id])).toEqual([{ label: "Old day" }]);
    expect((await as(people.member, "select public.casework_set_holidays('[]'::jsonb)")).code).toMatch(/42501|P0002/);
  });

  it("locks a member for their own union's quarterly survey, until they themselves answered", async () => {
    const survey = async (organization) => (await one("insert into public.organization_surveys(organization_id,title,status,cadence,period_key) values($1,'Made-up survey','open','quarterly',to_char(private.eastern_day(),'YYYY')||'-Q'||date_part('quarter',private.eastern_day())::integer) returning id", [organization.id])).id;
    await proof.setting(ours, "features.engagement_voice.quarterly_survey_gate", true);
    const gate = async (who) => (await value(who, "select public.get_quarterly_survey_gate()")).reason;
    const locked = (who) => inside(who, "select private.quarterly_survey_gate_locks_caller()");
    await survey(theirs);
    expect([await gate(people.member), await locked(people.member)]).toEqual(["no_survey", false]);
    const id = await survey(ours);
    expect([await gate(people.member), await locked(people.member), await locked(proof.halfWay(people.member)), await locked(null)]).toEqual(["incomplete", true, false, false]);
    await q("insert into public.organization_survey_sessions(organization_id,survey_id,respondent_user_id,status,submitted_at) values($1,$2,$3,'submitted',now())", [ours.id, id, people.fellow.id]);
    expect([await gate(people.fellow), await gate(people.member), await locked(people.member)]).toEqual(["completed", "incomplete", true]);
    expect((await as(proof.halfWay(people.member), "select public.get_quarterly_survey_gate()")).code).toBe("42501");
  });

  it("writes one survey's questions anew without another union's", async () => {
    const survey = async (organization) => (await one("insert into public.organization_surveys(organization_id,title) values($1,'Made-up survey') returning id", [organization.id])).id;
    const theirSurvey = await survey(theirs);
    await q("insert into public.organization_survey_questions(organization_id,survey_id,sort_index,question_type,label) values($1,$2,0,'text','Their question')", [theirs.id, theirSurvey]);
    await q("savepoint crossed");
    // The survey's number alone is not enough: the union has to fit.
    await q("select private.mi1_w2_replace_survey_questions($1,$2,$3::jsonb)", [ours.id, theirSurvey, JSON.stringify([{ type: "text", label: "Ours" }])]).catch(() => q("rollback to savepoint crossed"));
    expect((await q("select label from public.organization_survey_questions where organization_id=$1", [theirs.id])).map(({ label }) => label)).toEqual(["Their question"]);
  });

  describe("the dues desk", () => {
    const debts = {};
    // One open assessment for one member in each union, and a bank connection in each.
    // With the triggers off, the row is given the zone they would have stored.
    async function owe(organization, person, title) {
      await plain("public.dues_obligations");
      await plain("public.dues_assessment_batches");
      await q("insert into public.dues_member_subjects(organization_id,user_id) values($1,$2) on conflict do nothing", [organization.id, person.id]);
      const { id: subject } = await one("select id from public.dues_member_subjects where organization_id=$1 and user_id=$2", [organization.id, person.id]);
      const { id: batch } = await one("insert into public.dues_assessment_batches(organization_id,title,scope_kind,amount_cents,currency,due_on,eligibility_fingerprint,idempotency_key) values($1,$2,'organization',1000,'USD',current_date+30,repeat('a',64),$3) returning id", [organization.id, title, randomUUID()]);
      debts[title] = (await one("insert into public.dues_obligations(organization_id,batch_id,member_subject_id,issued_cents,due_on,time_zone) values($1,$2,$3,1000,current_date+30,private.record_time_zone($1,null,null)) returning id", [organization.id, batch, subject])).id;
      await q("insert into public.dues_provider_connections(organization_id,state,stripe_account_id,account_label,charges_enabled,payouts_enabled) values($1,'ready',$2,$3,true,true)", [organization.id, `acct_${organization.id.replace(/-/g, "").slice(0, 16)}`, `${title} account`]);
    }
    const chosen = (organization, person) => q("insert into private.dues_financial_identity_selections(organization_id,user_id,selected_hat) values($1,$2,'admin')", [organization.id, person.id]);

    it("shows and changes the money of its own union only", async () => {
      await releaseLeftOutSwitches({ query: (text, values) => q(text, values) });
      await proof.setting(ours, "features.dues.enabled", true);
      await owe(ours, people.member, "Ours");
      await owe(theirs, people.stranger, "Theirs");
      const desk = () => as(people.staff, "select public.get_dues_workspace(null,null,null,null,100,'admin')");
      await q("delete from private.dues_financial_identity_selections where user_id=$1", [people.staff.id]);
      expect((await desk()).code).toBe("42501");
      await chosen(ours, people.staff);
      const seen = JSON.stringify((await desk()).value);
      expect(seen).toContain(debts.Ours);
      expect(seen).not.toMatch(new RegExp(`${debts.Theirs}|Theirs`));
      // An accent typed by itself finds no row; a blank search and a word of the title do (#16383).
      const typed = async (query) => JSON.stringify((await as(people.staff, "select public.get_dues_workspace($1,null,null,null,100,'admin')", [query])).value);
      for (const accents of ["\u0301", "\u0301 \u0301"]) expect(await typed(accents), JSON.stringify(accents)).toBe(await typed("nothing-has-this"));
      expect([(await typed("\u0301")).includes(debts.Ours), (await typed(" ")).includes(debts.Ours), (await typed("OURS")).includes(debts.Ours)]).toEqual([false, true, true]);
      expect(await value(people.staff, "select public.get_dues_provider_status('admin')")).toMatchObject({ state: "ready", accountLabel: "Ours account" });
      const remind = (id) => as(people.staff, "select public.queue_dues_reminder($1,'in_app',$2,'admin')", [id, `reminder-${randomUUID()}`]);
      expect([(await remind(debts.Ours)).code, (await remind(debts.Theirs)).code]).toEqual([undefined, "42501"]);
      for (const who of [people.member, proof.halfWay(people.staff)]) expect((await as(who, "select public.disconnect_dues_stripe_account('admin')")).code).toBe("42501");
      await value(people.staff, "select public.disconnect_dues_stripe_account('admin')");
      const states = await q("select state from public.dues_provider_connections where organization_id = any($2::uuid[]) order by (organization_id=$1) desc", [ours.id, [ours.id, theirs.id]]);
      expect(states.map(({ state }) => state)).toEqual(["disconnecting", "ready"]);
    });
  });

  it("says who is there in one union, and only after the second step", async () => {
    const here = (who, state) => as(who, "select public.heartbeat_member_presence($1)", [state]);
    expect((await here(proof.halfWay(people.member), "online")).code).toBe("42501");
    await here(people.stranger, "away");
    await here(people.member, "online");
    expect(await q("select organization_id, user_id, status from public.member_presence where user_id = any($1::uuid[]) order by status", [[people.member.id, people.stranger.id]])).toEqual([
      { organization_id: theirs.id, user_id: people.stranger.id, status: "away" }, { organization_id: ours.id, user_id: people.member.id, status: "online" },
    ]);
  });

  it("remembers the settings of the person and the union it is asked for", async () => {
    const order = async (organization, person, first) => q("insert into public.compass_workspace_preferences(organization_id,user_id,module_order,hidden_modules) values($1,$2,$3,'[]')", [organization.id, person.id, JSON.stringify([first])]);
    await order(ours, people.member, "tasks");
    await order(ours, people.fellow, "cases");
    await order(theirs, people.stranger, "polls");
    const state = (table, target) => inside(null, "select private.learning_preference_state($1,$2)", [table, target]);
    expect(await state("public.compass_workspace_preferences", `${ours.id}:${people.fellow.id}`)).toMatchObject({ present: true, module_order: ["cases"] });
    expect(await state("public.compass_workspace_preferences", `${theirs.id}:${people.member.id}`)).toEqual({ present: false });
    await q("insert into public.member_report_preferences(user_id,config) values($1,'{\"a\":1}')", [people.fellow.id]);
    expect([await state("public.member_report_preferences", people.member.id), (await state("public.member_report_preferences", people.fellow.id)).present]).toEqual([{ present: false }, true]);
  });

  it("gives a removed message back to the person who wrote it only", async () => {
    await plain("public.member_messages");
    const { id: conversation } = await one("insert into public.member_conversations(user_id,title,organization_id) values($1,'Made up',$2) returning id", [people.member.id, ours.id]);
    const { id } = await one("insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body,sender_id) values($1,$2,'steward','Steward','Made up',$3) returning id", [conversation, people.member.id, people.staff.id]);
    const check = (who) => inside(who, "select private.learning_undo_message_removal('check',$1::jsonb)", [JSON.stringify({ target_id: id })]);
    expect(await check(people.staff)).toBeNull();
    await expect(check(people.member)).rejects.toMatchObject({ code: "42501" });
  });

  it("puts one union's evidence into its packet", async () => {
    for (const [organization, body] of [[ours, "Our evidence"], [theirs, "Their evidence"]]) {
      const { id } = await one("insert into public.organization_field_note_sources(organization_id,title,source_type,provenance) values($1,$2,'document','Made up') returning id", [organization.id, `${body} title`]);
      await q("insert into public.organization_field_note_blocks(organization_id,source_id,issue_key,body,packet_state) values($1,$2,'issue-1',$3,'included')", [organization.id, id, body]);
    }
    const packet = await value(people.staff, "select public.draft_field_note_packet('issue-1','Packet')");
    expect(packet.body).toContain("Our evidence");
    expect(packet.body).not.toContain("Their evidence");
    expect((await as(people.member, "select public.draft_field_note_packet('issue-1','Packet')")).code).toBe("42501");
  });

  it("changes a union's own questions of the moment only", async () => {
    const save = (who, prompt) => as(who, "select public.save_organization_pulse_prompt($1::jsonb)", [JSON.stringify({ eventKey: "voice.open", question: "How was it today?", options: ["Good", "Bad"], ...prompt })]);
    const { id } = await one("insert into public.organization_pulse_prompts(organization_id,event_key,question,options) values($1,'voice.open','Their question today?','[\"Good\",\"Bad\"]') returning id", [theirs.id]);
    expect((await save(people.staff, {})).code).toBeUndefined();
    expect([(await save(people.member, {})).code, (await save(people.staff, { chapterId: theirs.chapters[0] })).code, (await save(people.staff, { id })).code]).toEqual(["42501", "42501", "P0002"]);
    expect((await one("select question from public.organization_pulse_prompts where id=$1", [id])).question).toBe("Their question today?");
  });
});
