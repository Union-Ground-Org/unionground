// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fictionalReleaseStamp as stamp } from "./helpers/fictional-release.js";
import { createFeedbackFixture, feedbackQuery, useFeedbackTicket } from "./helpers/app-feedback-dispatch.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("private app feedback sender on an owned disposable database", () => {
  const { dispatchFeedback, enableFeedbackFixture, feedbackTicket, issueFeedback } = createFeedbackFixture(stamp);
  let db;
  const f = { org: randomUUID(), chapter: `feedback-${randomUUID()}`, users: {} };
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','{}',true)"); };
  async function attempt(name, action, params, extra = {}) {
    const result = await dispatchFeedback(db, { ...f.users[name], ...extra }, action, params);
    return result.ok ? { ok: true, value: result.rows[0].r } : result;
  }
  const context = (who, org = f.org, chapter = f.chapter, role = "member", extra) =>
    attempt(who, "get_my_app_feedback_context", { p_organization_id: org, p_chapter_id: chapter, p_role: role }, extra);
  const read = (who, cursor = [null, null], key = null, extra) =>
    attempt(who, "get_my_app_feedback", { p_before_created_at: cursor[0], p_before_id: cursor[1], p_client_key: key }, extra);
  const args = (key = randomUUID(), changes = {}) => {
    const value = { body: "Calendar feedback", screen: "Member voice", platform: "web", version: "1.0", device: "Desktop", system: "Linux", browser: "Firefox", language: "en", org: f.org, chapter: f.chapter, role: "member", reply: false, key, ...changes };
    return {
      p_body: value.body, p_screen: value.screen, p_platform: value.platform, p_app_version: value.version,
      p_device: value.device, p_system: value.system, p_browser: value.browser, p_language: value.language,
      p_organization_id: value.org, p_chapter_id: value.chapter, p_role: value.role,
      p_reply_allowed: value.reply, p_client_key: value.key,
    };
  };
  const send = (who, values = args(), extra) => attempt(who, "send_app_feedback", values, extra);
  const directSend = "select public.send_app_feedback($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) r";

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "app-feedback-sender-proof" });
    await db.connect(); await db.query("begin");
    await db.query("insert into public.organizations(id,slug,name) values($1,$2,'Fictional Feedback Union')", [f.org,f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Cedar',$1,$2,9991)", [f.chapter,f.org]);
    for (const name of ["member", "other", "steward", "admin", "secretary"]) {
      const user = { id: randomUUID(), session: randomUUID() }; f.users[name] = user;
      await db.query("insert into auth.users(id,email) values($1,$2)", [user.id,`${user.id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id,f.chapter,`Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session,user.id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(),user.id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org,user.id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id,f.chapter]);
    }
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [f.users.steward.id,f.chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [f.users.steward.id,f.chapter]);
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'secretary',$2)", [f.users.secretary.id,f.chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'secretary',$2)", [f.users.secretary.id,f.chapter]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [f.org,f.users.admin.id]);
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await owner(); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  // #13905: one rollback-only world. Existing beforeEach/afterEach owns the
  // scenario savepoint. Never infer chapter visibility from an owner read.
  it("preserves historical chapter feedback scope, outcomes and personal exports across cutover", async () => {
    const a = f.chapter, b = `feedback-b-${randomUUID()}`;
    const { member: m1, other: m2, steward: s1 } = f.users;
    const as = async (user, sql, params = []) => {
      const result = await feedbackQuery(db, sql, params, user);
      expect(result.ok, `${result.code}: ${result.message}`).toBe(true);
      return result.rows;
    };
    const one = async (...params) => {
      const rows = await as(...params);
      expect(rows).toHaveLength(1);
      return rows[0].r;
    };
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Birch',$1,$2,9992)", [b, f.org]);
    const person = async (chapter, role = null) => {
      const user = { id: randomUUID(), session: randomUUID() };
      await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, user.id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional reader' where id=$1", [user.id, chapter]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
      if (role) {
        await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [user.id, role, chapter]);
        await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [user.id, role, chapter]);
      }
      return user;
    };
    const m3 = await person(b), unrelated = await person(a);
    const s2 = await person(a, "steward"), deskA = await person(a, "coordinator"), deskB = await person(b, "coordinator");
    for (const [unitName, steward, reporter] of [["Cedar One", s1, m1], ["Cedar Two", s2, m2]]) {
      const unit = randomUUID();
      await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,$4)", [unit, f.org, a, unitName]);
      await db.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3),($1,$2,$4)", [unit, a, steward.id, reporter.id]);
      await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [steward.id, a, unit]);
    }
    // The first grant predates the scenario savepoint. Check both grants
    // only after both scopes exist, without firing unrelated deferred work.
    const assignmentChecks = "public.steward_grant_requires_unit, private.one_steward_chapter_assignment, private.chapter_role_scopes_unit_id_chapter_id_fkey";
    await db.query(`set constraints ${assignmentChecks} immediate`);
    await db.query(`set constraints ${assignmentChecks} deferred`);
    await db.query("insert into public.chapter_workstreams(chapter_id,name,created_by) values($1,'General',$2) on conflict do nothing", [a, deskA.id]);
    const space = await one(deskA, "insert into public.chapter_spaces(name) values('Fictional feedback follow-up') returning id r");

    // The historical timestamps need fixture-owner INSERT privileges. The
    // existing identity trigger still derives reporter and chapter from claims.
    const seed = async (reporter, title, days, category = "app_feedback") =>
      one({ ...reporter, role: "none" }, `insert into public.member_intake_reports(category,title,details,created_at)
        values($1,$2,$3,now() - $4::int * interval '1 day') returning id r`, [category, title, `Details for ${title}`, days]);
    const h1 = await seed(m1, "H1 calendar", 4);
    const h2 = await seed(m2, "H2 reminders", 3);
    const h3 = await seed(m3, "H3 search", 2);
    const h4 = await seed(m1, "H4 schedule", 1, "question");
    const triage = "select public.triage_member_intake_report($1,$2,$3) r";
    const convert = "select public.convert_member_intake_report($1,$2,$3) r";
    await one(s2, triage, [h2, "triaged", s2.id]);
    const task = await one(deskA, convert, [h2, "task", null]);
    await one(deskB, triage, [h3, "closed", null]);

    const reports = "select to_jsonb(i) r from public.member_intake_reports i where chapter_id = any($1::text[]) order by created_at,id";
    const snapshot = async () => (await db.query(reports, [[a, b]])).rows.map(row => row.r);
    const before = await snapshot();
    expect(before).toMatchObject([
      { id: h1, chapter_id: a, reporter_id: m1.id, category: "app_feedback", status: "new", assigned_to: null },
      { id: h2, chapter_id: a, reporter_id: m2.id, category: "app_feedback", status: "in_progress", assigned_to: s2.id, task_id: task.targetId },
      { id: h3, chapter_id: b, reporter_id: m3.id, category: "app_feedback", status: "closed" },
      { id: h4, chapter_id: a, reporter_id: m1.id, category: "question", status: "new" },
    ]);
    expect(task.targetId).toEqual(expect.any(String));
    const visibility = async () => {
      for (const [user, ids] of [
        [m1, [h1, h4]], [m2, [h2]], [m3, [h3]], [unrelated, []],
        [s1, [h1, h4]], [s2, [h2]], [deskA, [h1, h2, h4]], [deskB, [h3]],
      ]) {
        const rows = await as(user, reports, [[a, b]]);
        expect(rows.map(row => row.r.id), user.id).toEqual(ids);
      }
    };
    await visibility();
    await enableFeedbackFixture(db);
    const body = "D1 private developer note";
    const receipt = await send("member", args(randomUUID(), { body }));
    expect(receipt).toMatchObject({ ok: true, value: { id: expect.any(String) } });
    const d1 = receipt.value.id;
    expect(await snapshot()).toEqual(before);
    await visibility();
    expect((await read("member")).value.rows.map(row => row.id)).toEqual([d1]);
    expect((await read("other")).value.rows).toEqual([]);

    // A foreign unit or chapter cannot distinguish a real report from
    // a missing ID, even for an already linked or closed report.
    for (const [user, report] of [[s1, h2], [s2, h1], [deskA, h3], [deskB, h1]]) {
      for (const [sql, tail] of [[triage, ["triaged", null]], [convert, ["case", null]]]) {
        const missing = await feedbackQuery(db, sql, [randomUUID(), ...tail], user);
        expect(missing).toMatchObject({ ok: false, code: "22023", message: "intake report unavailable" });
        expect(await feedbackQuery(db, sql, [report, ...tail], user)).toEqual(missing);
      }
    }
    expect(await feedbackQuery(db, triage, [h1, "triaged", s2.id], deskA))
      .toMatchObject({ ok: false, code: "22023", message: "intake owner cannot reach this report" });
    expect(await one(s2, convert, [h2, "task", null])).toEqual(task);
    expect(await snapshot()).toEqual(before);
    expect(await one(s1, triage, [h1, "triaged", s1.id]))
      .toMatchObject({ id: h1, reporter_id: m1.id, assigned_to: s1.id, category: "app_feedback", status: "triaged" });
    const current = await snapshot();
    expect(current.slice(1)).toEqual(before.slice(1));

    // A chapter reader still exports only personal reports. Exact keys
    // exclude assignment and staff-only outcome links, even on H2.
    const projection = row => ({
      id: row.id, chapterId: row.chapter_id, category: row.category, title: row.title,
      details: row.details, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    });
    for (const [user, own] of [[m1, [current[0], current[3]]], [m2, [current[1]]], [m3, [current[2]]],
      [deskA, []], [s1, []], [deskB, []]]) {
      const exported = await one(user, "select public.get_member_data_export() r");
      expect(exported.account.userId).toBe(user.id);
      expect(exported.support.intakeReports).toEqual(own.map(projection));
      const { app_feedback: developer, ...otherDomains } = exported.additionalDomains;
      if (user === m1) {
        expect(developer).toMatchObject([{ id: d1, body, demo: false, reply_allowed: false, reply_name: null, reply_email: null }]);
      } else {
        expect(developer).toEqual([]);
      }
      const rest = JSON.stringify({ ...exported, additionalDomains: otherDomains });
      expect(rest).not.toContain(d1);
      expect(rest).not.toContain(body);
    }

    // Roll back each target to start from the same triaged H1. The
    // outcome's case type is not a new category for the source report.
    for (const target of ["case", "task", "thread"]) {
      await db.query("savepoint history_conversion");
      try {
        const params = [h1, target, target === "thread" ? space : null];
        const result = await one(s1, convert, params);
        expect(result).toMatchObject({
          target, targetId: expect.any(String),
          report: { id: h1, category: "app_feedback", status: "in_progress", assigned_to: s1.id, [`${target}_id`]: result.targetId },
        });
        expect(await one(s1, convert, params)).toEqual(result);
        const stored = await snapshot();
        expect(stored[0]).toEqual(result.report);
        expect(stored.slice(1)).toEqual(before.slice(1));
        if (target === "case") {
          expect((await db.query("select case_type,user_id from public.member_cases where id=$1", [result.targetId])).rows)
            .toEqual([{ case_type: "Other", user_id: m1.id }]);
        }
      } finally {
        await db.query("rollback to savepoint history_conversion");
        await db.query("release savepoint history_conversion");
      }
    }
    expect(await snapshot()).toEqual(current);
  }, 60000);

  it("keeps the release off for context, history and writes", async () => {
    expect(await feedbackQuery(db, "select public.get_app_feedback_destination() r", [], f.users.member))
      .toEqual({ ok: true, rows: [{ r: "chapter" }] });
    for (const action of ["get_my_app_feedback_context", "get_my_app_feedback", "send_app_feedback"]) {
      expect(await issueFeedback(db, action)).toMatchObject({ ok: false, code: "42501", message: "feedback unavailable" });
    }
    // Only the owner can inspect the old routines' OFF answers after revocation.
    const internal = { ...f.users.member, role: "none" };
    for (const sql of ["select public.get_my_app_feedback_context() r", "select public.get_my_app_feedback() r"]) {
      expect(await feedbackQuery(db, sql, [], internal)).toEqual({ ok: true, rows: [{ r: { released: false } }] });
    }
    expect(await feedbackQuery(db, directSend, Object.values(args()), internal))
      .toMatchObject({ ok: false, code: "42501", message: "app feedback is not released" });
    expect((await db.query("select count(*)::int n from private.app_feedback where sender_user_id=$1", [f.users.member.id])).rows[0].n).toBe(0);
  });

  it("requires service issuance, the right operation, a current pack and one authenticated use", async () => {
    await enableFeedbackFixture(db);
    const member = f.users.member;
    const action = "get_my_app_feedback";
    const denied = { ok: false, code: "42501" };
    expect(await feedbackQuery(db, "select public.get_app_feedback_destination() r", [], member))
      .toEqual({ ok: true, rows: [{ r: "developers" }] });
    for (const caller of [member, { role: "anon" }]) {
      expect(await issueFeedback(db, action, caller))
        .toMatchObject({ ...denied, message: expect.stringContaining("permission denied for function") });
    }
    expect(await issueFeedback(db, action, { role: "service_role" }, {}))
      .toMatchObject({ ...denied, message: "feedback unavailable" });
    const ticket = await feedbackTicket(db, action);
    for (const role of ["anon", "service_role"]) {
      expect(await useFeedbackTicket(db, ticket, action, {}, { role }))
        .toMatchObject({ ...denied, message: expect.stringContaining("permission denied for function") });
    }
    expect(await useFeedbackTicket(db, ticket, "send_app_feedback", args(), member))
      .toMatchObject({ ...denied, message: "feedback unavailable" });
    expect(await useFeedbackTicket(db, ticket, action, {}, member))
      .toMatchObject({ ok: true, rows: [{ r: { released: true, rows: [] } }] });
    expect(await useFeedbackTicket(db, ticket, action, {}, member)).toMatchObject(denied);
    const pending = await feedbackTicket(db, action);
    await db.query("update private.app_feedback_release set enabled=false where singleton");
    expect(await useFeedbackTicket(db, pending, action, {}, member)).toMatchObject(denied);
    expect(await issueFeedback(db, action)).toMatchObject(denied);
    expect(await feedbackQuery(db, "select public.get_app_feedback_destination() r", [], member))
      .toEqual({ ok: true, rows: [{ r: "developers" }] });
  });

  it("resolves real role/union and consented account contact without letting the caller choose identity", async () => {
    await enableFeedbackFixture(db);
    const memberContext = await context("member");
    expect(memberContext, JSON.stringify(memberContext)).toMatchObject({ ok: true });
    expect(memberContext.value).toMatchObject({ released: true, context: { role: "member", union: "Fictional Feedback Union", replyName: "Fictional member", replyEmail: `${f.users.member.id}@example.invalid` } });
    expect((await context("steward",f.org,f.chapter,"steward")).ok).toBe(true);
    expect((await context("admin",f.org,null,"admin")).ok).toBe(true);
    expect((await context("secretary",f.org,f.chapter,"secretary")).value.context.role).toBe("secretary");
    expect((await send("secretary",args(randomUUID(),{ role:"secretary" }))).ok).toBe(true);
    expect(await context("member",f.org,f.chapter,"admin")).toMatchObject({ ok: false, code: "42501" });
    expect(await context("member",randomUUID(),f.chapter)).toMatchObject({ ok: false, code: "42501" });
    expect(await context("steward", f.org, "unknown-chapter", "steward")).toMatchObject({ ok: false, code: "42501" });
    expect((await context("member",f.org,"unknown-chapter")).value.context).toEqual((await context("member")).value.context);
    const hidden = await send("member");
    const reply = await send("member",args(randomUUID(),{ reply: true }));
    expect(hidden.ok && reply.ok).toBe(true);
    const result = (await db.query("select sender_user_id,reply_allowed,reply_name,reply_email from private.app_feedback where id=$1", [hidden.value.id])).rows[0];
    expect(result).toMatchObject({ sender_user_id:f.users.member.id,reply_allowed:false,reply_name:null,reply_email:null });
    expect((await db.query("select reply_name,reply_email from private.app_feedback where id=$1", [reply.value.id])).rows[0]).toEqual({ reply_name:"Fictional member",reply_email:`${f.users.member.id}@example.invalid` });
  });

  // #15793: a role limited to a unit or a committee is still the person's
  // role, and since 20261113115000 every steward has a unit.
  it("accepts a live role limited to a unit or a committee, and refuses it once it has ended", async () => {
    await enableFeedbackFixture(db);
    const unit = randomUUID(), committee = randomUUID();
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Fictional unit')", [unit,f.org,f.chapter]);
    await db.query("insert into private.chapter_committees(id,chapter_id,name,purpose,starts_on) values($1,$2,'Fictional committee','Fictional purpose',current_date - 30)", [committee,f.chapter]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [f.users.steward.id,f.chapter,unit]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,committee_id) values($1,$2,'secretary',$3)", [f.users.secretary.id,f.chapter,committee]);
    for (const role of ["steward","secretary"]) {
      const answer = await context(role,f.org,f.chapter,role);
      expect(answer, JSON.stringify(answer)).toMatchObject({ ok: true, value: { context: { role, replyName: `Fictional ${role}` } } });
      expect((await send(role,args(randomUUID(),{ role }))).ok).toBe(true);
      expect(await context(role,f.org,f.chapter,"coordinator")).toMatchObject({ ok: false, code: "42501" });
    }
    await db.query("update private.chapter_committees set ends_on=current_date - 2 where id=$1", [committee]);
    expect(await context("secretary",f.org,f.chapter,"secretary")).toMatchObject({ ok: false, code: "42501" });
    await db.query("delete from public.member_role_chapters where user_id=$1 and role='steward'", [f.users.steward.id]);
    expect(await context("steward",f.org,f.chapter,"steward")).toMatchObject({ ok: false, code: "42501" });
    expect(await send("steward",args(randomUUID(),{ role: "steward" }))).toMatchObject({ ok: false, code: "42501" });
  });

  it("shows the sender when the operator read phone feedback without disclosing identity", async () => {
    await enableFeedbackFixture(db);
    await db.query("insert into private.compass_platform_operators(user_id,granted_note) values ($1,'feedback proof')", [f.users.other.id]);
    for (const platform of ["ios", "android"]) {
      const key = randomUUID();
      const sent = await send("member", args(key, { platform, screen: "Pulse", language: "es", browser: "N/A" }));
      expect(sent.ok).toBe(true);
      const { id } = sent.value;
      const inbox = await attempt("other", "get_operator_app_feedback", { p_before_created_at: null, p_before_id: null });
      expect(inbox.value.rows.find(row => row.id === id)).toMatchObject({
        platform, screen: "Pulse", language: "es", readAt: null, replyName: null, replyEmail: null,
      });
      const mark = await attempt("other", "mark_operator_app_feedback_read", { p_id: id });
      expect(mark.value).toEqual({ id, readAt: expect.any(String) });
      expect((await read("member", [null, null], key)).value.rows).toMatchObject([mark.value]);
    }
  });

  it("replays only the sender's exact request and confirms a lost receipt by caller-scoped key", async () => {
    await enableFeedbackFixture(db);
    const key = randomUUID(), first = await send("member",args(key));
    expect(first, JSON.stringify(first)).toMatchObject({ ok:true });
    expect(await send("member",args(key))).toEqual(first);
    expect(await send("member",args(key,{ body:"Different request" }))).toMatchObject({ ok:false,code:"22023" });
    const other = await send("other",args(key));
    expect(other.ok).toBe(true); expect(other.value.id).not.toBe(first.value.id);
    expect((await read("member",[null,null],key)).value.rows.map(row=>row.id)).toEqual([first.value.id]);
    expect((await read("other",[null,null],key)).value.rows.map(row=>row.id)).toEqual([other.value.id]);
    expect((await read("steward",[null,null],key)).value.rows).toEqual([]);
    expect((await db.query("select count(*)::int n from private.app_feedback where sender_user_id=$1", [f.users.member.id])).rows[0].n).toBe(1);
  });

  it("bounds raw words/context and never truncates valid Unicode or whitespace", async () => {
    await enableFeedbackFixture(db);
    for (const body of [null,""," ","x".repeat(4001)," ".repeat(4000)+"x"]) expect(await send("member",args(randomUUID(),{ body }))).toMatchObject({ ok:false,code:"22023" });
    for (const change of [{ browser:"x".repeat(161) },{ language:"xx" },{ reply:null },{ key:null },{ platform:"unknown" }]) expect(await send("member",args(randomUUID(),change))).toMatchObject({ ok:false,code:"22023" });
    const body="😀".repeat(4000), sent=await send("member",args(randomUUID(),{ body }));
    expect(sent.ok).toBe(true);
    expect((await db.query("select body from private.app_feedback where id=$1",[sent.value.id])).rows[0].body).toBe(body);
  });

  it("keeps all sender history private even from staff and preserves tied-timestamp pagination", async () => {
    await enableFeedbackFixture(db);
    for (let n=0;n<51;n+=1) expect((await send("member",args())).ok).toBe(true);
    await send("other");
    const first=(await read("member")).value;
    expect(first.rows).toHaveLength(50); expect(first.hasOlder).toBe(true);
    const last=first.rows.at(-1), second=(await read("member",[last.createdAt,last.id])).value;
    expect(second.rows).toHaveLength(1); expect(second.hasOlder).toBe(false);
    expect(new Set([...first.rows,...second.rows].map(row=>row.id)).size).toBe(51);
    for (const who of ["steward","admin"]) expect((await read(who)).value.rows).toEqual([]);
    expect(await read("member",[last.createdAt,null])).toMatchObject({ ok:false,code:"22023" });
    expect(await read("member",[last.createdAt,last.id],randomUUID())).toMatchObject({ ok:false,code:"22023" });
    expect(JSON.stringify(first)).not.toContain(f.users.member.id);
  });

  it("refuses low-assurance and revoked sessions before returning context or sending", async () => {
    await enableFeedbackFixture(db);
    expect(await read("member", [null, null], null, { aal: "aal1" })).toMatchObject({ ok:false,code:"42501" });
    expect(await send("member", args(), { session: f.users.other.session })).toMatchObject({ ok:false,code:"42501" });
    await db.query("delete from auth.sessions where id=$1",[f.users.member.session]);
    expect(await context("member")).toMatchObject({ ok:false,code:"42501" });
    expect(await send("member")).toMatchObject({ ok:false,code:"42501" });
  });

  it("refuses dispatched reads and writes from a restricted PIN session", async () => {
    await enableFeedbackFixture(db);
    const member = f.users.member;
    await db.query("update public.platform_setting_definitions set release_at=null where key='features.security.member_pin_restricted_sessions'");
    await db.query(`insert into public.organization_setting_values(organization_id,setting_key,value)
      values ($1,'features.security.member_pin_restricted_sessions','true'::jsonb)
      on conflict(organization_id,setting_key) do update set value=excluded.value`, [f.org]);
    expect((await context("member")).ok).toBe(true);
    await db.query("insert into private.member_pin_sessions(session_id,user_id) values ($1,$2)", [member.session, member.id]);
    const refused = { ok: false, code: "42501", message: "step-up required" };
    expect(await context("member")).toMatchObject(refused);
    expect(await read("member")).toMatchObject(refused);
    expect(await send("member")).toMatchObject(refused);
    expect((await db.query("select id from private.app_feedback where sender_user_id=$1", [member.id])).rows).toEqual([]);
  });

  // #13905 area 5: a shared demo persona, a member of the fixture union, with
  // two auth sessions standing for two demo visitors of the same account.
  async function demoPersona() {
    await enableFeedbackFixture(db);
    const demo = { id:randomUUID(),session:randomUUID(),second:randomUUID() }; f.users.demo=demo;
    const email=JSON.parse(readFileSync("config/sample-backend.json","utf8")).samplePersonas[0].email;
    await db.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
    await db.query("delete from auth.users where lower(email)=lower($1)",[email]);
    await db.query("insert into auth.users(id,email) values($1,$2)",[demo.id,email]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional Demo Persona' where id=$1",[demo.id,f.chapter]);
    for (const session of [demo.session,demo.second]) await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())",[session,demo.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())",[randomUUID(),demo.id]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')",[f.org,demo.id]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')",[demo.id,f.chapter]);
    await db.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
    return demo;
  }
  const demoSend = (session, values = args()) => send("demo", values, { session });
  const demoRead = (session, key = null) => read("demo", [null, null], key, { session });
  const demoContext = (session) => context("demo", f.org, f.chapter, "member", { session });

  it("sends demo feedback as demo with the persona's role and never a name or email", async () => {
    const demo = await demoPersona();
    const ctx = await demoContext(demo.session);
    expect(ctx, JSON.stringify(ctx)).toMatchObject({ ok:true, value:{ released:true, context:{ role:"member", union:"Fictional Feedback Union", replyName:null, replyEmail:null, demo:true,
      limit:{ perSession:5, allSessions:200, hours:24, retryAt:null } } } });
    const sent = await demoSend(demo.session, args(randomUUID(), { reply:true }));
    expect(sent, JSON.stringify(sent)).toMatchObject({ ok:true });
    const row = (await db.query("select sender_user_id,demo,reply_allowed,reply_name,reply_email,role from private.app_feedback where id=$1",[sent.value.id])).rows[0];
    expect(row).toEqual({ sender_user_id:null, demo:true, reply_allowed:false, reply_name:null, reply_email:null, role:"member" });
    const link = (await db.query("select visitor from private.app_feedback_demo_sends where feedback_id=$1",[sent.value.id])).rows[0];
    expect(link.visitor).toMatch(/^[0-9a-f-]{36}$/u);
    expect(link.visitor).not.toBe(demo.session);
    expect(JSON.stringify(sent.value)).not.toContain(demo.id);
    // The operator reads it as demo, with no contact.
    await db.query("insert into private.compass_platform_operators(user_id,granted_note) values ($1,'feedback proof')", [f.users.other.id]);
    const inbox = await attempt("other", "get_operator_app_feedback", { p_before_created_at: null, p_before_id: null });
    expect(inbox.value.rows.find(item => item.id === sent.value.id)).toMatchObject({ demo:true, replyName:null, replyEmail:null });
  });

  it("shows a demo visitor only what their own session sent and replays only its exact request", async () => {
    const demo = await demoPersona();
    const key = randomUUID();
    const first = await demoSend(demo.session, args(key));
    expect(first.ok).toBe(true);
    expect(await demoSend(demo.session, args(key))).toEqual(first);
    expect(await demoSend(demo.session, args(key, { body:"Different request" }))).toMatchObject({ ok:false, code:"22023" });
    const other = await demoSend(demo.second, args(key));
    expect(other.ok).toBe(true); expect(other.value.id).not.toBe(first.value.id);
    expect((await demoRead(demo.session)).value.rows.map(row => row.id)).toEqual([first.value.id]);
    expect((await demoRead(demo.second)).value.rows.map(row => row.id)).toEqual([other.value.id]);
    expect((await demoRead(demo.session, key)).value.rows.map(row => row.id)).toEqual([first.value.id]);
    expect((await read("member")).value.rows.map(row => row.id)).not.toContain(first.value.id);
  });

  // Rows sent by other demo sessions, at a given age, for the limit cases.
  async function otherDemoSends(count, age = "1 minute") {
    await db.query(`with rows as (
        insert into private.app_feedback(id,sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name,demo,created_at)
        select gen_random_uuid(),null,'Fictional demo load','Member voice','web','1.0','Desktop','Linux','Firefox','en','member','Fictional Feedback Union',true,now() - $2::interval
        from generate_series(1,$1) returning id)
      insert into private.app_feedback_demo_sends(feedback_id,visitor,sent_at) select id, gen_random_uuid(), now() - $2::interval from rows`, [count, age]);
  }

  it("accepts five sends per demo session and refuses the sixth with when to retry, never limiting a replay", async () => {
    const demo = await demoPersona();
    const keys = Array.from({ length:5 }, () => randomUUID());
    const sent = [];
    for (const key of keys) { const one = await demoSend(demo.session, args(key)); expect(one.ok).toBe(true); sent.push(one.value.id); }
    const sixth = await demoSend(demo.session);
    expect(sixth).toMatchObject({ ok:false, code:"54000", message:"demo feedback limit reached" });
    const sentAt = (await db.query("select sent_at from private.app_feedback_demo_sends where feedback_id=$1",[sent[0]])).rows[0].sent_at;
    const retry = (await demoContext(demo.session)).value.context.limit.retryAt;
    expect(sixth.detail).toBe(retry);
    expect(new Date(retry).getTime()).toBe(new Date(sentAt).getTime() + 24 * 3600 * 1000);
    expect((await demoSend(demo.session, args(keys[0]))).ok).toBe(true);
    // Another session of the same shared account has its own five.
    expect((await demoSend(demo.second)).ok).toBe(true);
    expect((await demoContext(demo.second)).value.context.limit.retryAt).toBeNull();
  });

  it("frees a session's slot 24 hours after a send, counting only the rolling day", async () => {
    const demo = await demoPersona();
    const sent = [];
    for (let n = 0; n < 5; n += 1) { const one = await demoSend(demo.session); expect(one.ok).toBe(true); sent.push(one.value.id); }
    expect(await demoSend(demo.session)).toMatchObject({ ok:false, code:"54000" });
    // One second short of 24 hours still counts; at 24 hours the slot is free.
    await db.query("update private.app_feedback_demo_sends set sent_at = now() - interval '23 hours 59 minutes 59 seconds' where feedback_id=$1",[sent[0]]);
    expect(await demoSend(demo.session)).toMatchObject({ ok:false, code:"54000" });
    await db.query("update private.app_feedback_demo_sends set sent_at = now() - interval '24 hours' where feedback_id=$1",[sent[0]]);
    expect((await demoContext(demo.session)).value.context.limit.retryAt).toBeNull();
    expect((await demoSend(demo.session)).ok).toBe(true);
    expect(await demoSend(demo.session)).toMatchObject({ ok:false, code:"54000" });
  });

  it("accepts the 200th send across the demo and refuses the 201st, whatever the session, until a slot frees", async () => {
    const demo = await demoPersona();
    await otherDemoSends(199);
    expect((await demoSend(demo.session)).ok).toBe(true);
    const third = randomUUID();
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())",[third,demo.id]);
    const refused = await demoSend(third);
    expect(refused).toMatchObject({ ok:false, code:"54000" });
    expect((await demoContext(third)).value.context.limit.retryAt).not.toBeNull();
    // A send older than the rolling day no longer counts against the demo.
    await db.query("update private.app_feedback_demo_sends set sent_at = now() - interval '25 hours' where feedback_id = (select feedback_id from private.app_feedback_demo_sends order by sent_at limit 1)");
    expect((await demoSend(third)).ok).toBe(true);
    expect((await db.query("select count(*)::int n from private.app_feedback_demo_sends where sent_at > now() - interval '24 hours'")).rows[0].n).toBe(200);
  });

  it("removes visitor links older than two days on the next demo send", async () => {
    const demo = await demoPersona();
    const old = (await db.query(`with row as (
        insert into private.app_feedback(id,sender_user_id,body,screen,platform,app_version,device,system,browser,language,role,union_name,demo)
        values (gen_random_uuid(),null,'Fictional old demo','Member voice','web','1.0','Desktop','Linux','Firefox','en','member','Fictional Feedback Union',true) returning id)
      insert into private.app_feedback_demo_sends(feedback_id,visitor,sent_at) select id, gen_random_uuid(), now() - interval '3 days' from row returning feedback_id`)).rows[0].feedback_id;
    expect((await demoSend(demo.session)).ok).toBe(true);
    expect((await db.query("select count(*)::int n from private.app_feedback_demo_sends where feedback_id=$1",[old])).rows[0].n).toBe(0);
    expect((await db.query("select count(*)::int n from private.app_feedback where id=$1",[old])).rows[0].n).toBe(1);
  });

  it("refuses a demo session that does not exist, is not the caller's, or is not a full session", async () => {
    const demo = await demoPersona();
    expect(await demoSend(randomUUID())).toMatchObject({ ok:false, code:"42501" });
    expect(await demoSend(f.users.member.session)).toMatchObject({ ok:false, code:"42501" });
    expect(await demoRead("not-a-session")).toMatchObject({ ok:false, code:"42501" });
    expect(await context("demo", f.org, f.chapter, "steward", { session: demo.session })).toMatchObject({ ok:false, code:"42501" });
    expect((await db.query("select count(*)::int n from private.app_feedback_demo_sends")).rows[0].n).toBe(0);
  });

  it("does not give Data API roles raw-table, private-helper or direct sender RPC access", async () => {
    await enableFeedbackFixture(db);
    for (const role of ["anon","authenticated","service_role"]) {
      for (const sql of ["select * from private.feedback_dispatch", "select * from private.app_feedback", "select * from private.app_feedback_demo_sends", "select private.app_feedback_sender_caller()", "select private.app_feedback_demo_visitor()", `select private.app_feedback_is_demo_account('${randomUUID()}')`, `select private.app_feedback_submission_id('${randomUUID()}','${randomUUID()}')`]) {
        await db.query("savepoint denied_role");
        try {
          await db.query(`set local role ${role}`);
          await expect(db.query(sql)).rejects.toMatchObject({ code:"42501" });
        } finally { await db.query("rollback to savepoint denied_role"); await owner(); await db.query("release savepoint denied_role"); }
      }
      const caller = role === "authenticated" ? f.users.member : { role };
      for (const [sql, params] of [
        ["select public.get_my_app_feedback_context($1,$2,$3)", [f.org, f.chapter, "member"]],
        ["select public.get_my_app_feedback()", []], [directSend, Object.values(args())],
      ]) {
        expect(await feedbackQuery(db, sql, params, caller))
          .toMatchObject({ ok: false, code: "42501", message: expect.stringContaining("permission denied for function") });
      }
    }
  });
});
