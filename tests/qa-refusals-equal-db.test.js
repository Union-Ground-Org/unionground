// @vitest-environment node
// SEC-UG-QA-REFUSALS-REVEAL-ANOTHER-CHAPTERS-QUESTION-20261115 .
// Editing or deleting a Q&A question or reply, an official reply, and
// accepting an answer must refuse another chapter's live question or reply
// exactly as they refuse an id that does not exist (same SQLSTATE and
// message), for a member, steward, coordinator and president of another
// chapter. Accepting refuses that way for any version (none, stale, current)
// and any reply (official, follow-up, or a reply of another question), before
// its version and kind checks (tooling ledger 306). The question's own
// chapter can still act on it. Every row is fictional; transactional cases
// roll back, and the committed lock/race fixture cleans up its own rows.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";

const FUNCTIONS = Object.freeze([
  "edit_member_qa_question",
  "delete_member_qa_question",
  "edit_member_qa_reply",
  "delete_member_qa_reply",
  "reply_member_qa_official",
  "accept_member_qa_answer",
]);
const VISIBLE = "or not private.mi1_qa_can_see(question.organization_id, question.chapter_id)";

describe("Q&A refusal migration", () => {
  it("guards each predecessor body, keeps the case-graph gate first, and adds the visibility test to every not-found refusal", () => {
    const SQL = loadMigrationSql("qa_refusal_equal_for_missing_and_invisible");
    const bodies = SQL.split(/^CREATE OR REPLACE FUNCTION /mu).slice(1);
    expect(bodies.map((text) => text.slice(0, text.indexOf("("))).sort()).toEqual(FUNCTIONS.map((name) => `public.${name}`).sort());
    for (const name of FUNCTIONS) {
      expect(SQL, name).toContain(`unreviewed predecessor: public.${name}`);
      const text = bodies.find((body) => body.startsWith(`public.${name}(`));
      // The installed bodies run behind the case-graph gate; re-emitting one
      // must keep the gate as its first statement.
      expect(text.indexOf("perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);"), name).toBeGreaterThan(0);
      expect(text.indexOf("perform private.lock_case_graph("), name).toBeLessThan(text.indexOf("declare"));
      // No row lock before the refusal: a caller must not wait on another
      // chapter's held row and then be refused (a timing difference).
      const lock = text.indexOf("for update");
      expect(text.indexOf(VISIBLE), name).toBeGreaterThan(0);
      expect(lock === -1 || text.indexOf(VISIBLE) < lock, `${name}: for update precedes the visibility test`).toBe(true);
      // A function that locks the row checks again once it holds the lock.
      expect(text.split(VISIBLE).length - 1, name).toBe(lock === -1 ? 1 : 2);
      if (lock !== -1) expect(text.lastIndexOf(VISIBLE), name).toBeGreaterThan(lock);
    }
    expect(FUNCTIONS.filter((name) => bodies.find((body) => body.startsWith(`public.${name}(`)).includes("for update")).sort())
      .toEqual(["accept_member_qa_answer", "reply_member_qa_official"]);
    // accept refuses another chapter's question before its version and kind checks.
    const accept = bodies.find((body) => body.startsWith("public.accept_member_qa_answer("));
    expect(accept.indexOf(VISIBLE)).toBeLessThan(accept.indexOf("stale question; reload required"));
    expect(accept.indexOf(VISIBLE)).toBeLessThan(accept.indexOf("only official replies can be accepted"));
  });
});

// Every role of the first chapter.
const ROLES = Object.freeze(["member", "steward", "coordinator", "vp"]);
const MISSING = Object.freeze({ ok: false, code: "P0002", message: "not found" });

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Q&A refusals are the same for a missing id and another chapter's question or reply (#8864)", () => {
  let db;
  const f = { org: randomUUID(), people: {}, rows: {} };
  const owner = async () => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims','',true)");
  };
  const as = async (name, aal = "aal2") => {
    await owner();
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: f.people[name].id, session_id: f.people[name].session, role: "authenticated", aal })]);
    await db.query("set local role authenticated");
  };
  const attempt = async (sql, args) => {
    await db.query("savepoint qa_refusal");
    try {
      await db.query(sql, args);
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code, message: error.message };
    } finally {
      await db.query("rollback to savepoint qa_refusal");
      await db.query("release savepoint qa_refusal");
    }
  };
  // Runs the RPC as a person and keeps its effect (fixture setup only).
  const call = async (name, sql, args) => {
    await as(name);
    const result = (await db.query(sql, args)).rows[0];
    await owner();
    return result;
  };
  // Versions travel as text: a JavaScript Date would drop the microseconds.
  const updatedAt = async (questionId, shift = "0 seconds") => (await db.query("select (updated_at - $2::interval)::text as version from public.member_qa_questions where id = $1", [questionId, shift])).rows[0].version;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "qa-refusals-equal-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    f.home = `qa-home-${f.org}`;
    f.other = `qa-other-${f.org}`;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Union')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$3,9987),($2,$2,$2,$3,9988)", [f.home, f.other, f.org]);
    const chapterOf = { otherMember: f.other, otherSteward: f.other };
    for (const name of [...ROLES, "otherMember", "otherSteward"]) {
      const id = randomUUID();
      const session = randomUUID();
      const chapter = chapterOf[name] ?? f.home;
      f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, chapter, `Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
      const role = { steward: "steward", coordinator: "coordinator", vp: "vp", otherSteward: "steward" }[name];
      if (role) {
        await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
        await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, role, chapter]);
      }
    }
    const ask = (name, title) => call(name, "select (public.ask_member_qa_question($1,$2,$3))->>'id' as id", [title, "Fictional question body for the refusal proof.", randomUUID()]);
    const reply = async (name, fn, questionId, body) => {
      await call(name, `select public.${fn}($1,$2,$3)`, [questionId, body, randomUUID()]);
      return (await db.query("select id from public.member_qa_replies where question_id=$1 and body=$2", [questionId, body])).rows[0].id;
    };
    // The other chapter's live question with an official and a follow-up
    // reply, and a home question with an official reply.
    f.rows.otherQuestion = (await ask("otherMember", "Fictional other chapter question")).id;
    f.rows.otherOfficial = await reply("otherSteward", "reply_member_qa_official", f.rows.otherQuestion, "Fictional official answer");
    f.rows.otherFollowUp = await reply("otherMember", "reply_member_qa_follow_up", f.rows.otherQuestion, "Fictional follow-up");
    f.rows.homeQuestion = (await ask("member", "Fictional home question")).id;
    f.rows.homeOfficial = await reply("steward", "reply_member_qa_official", f.rows.homeQuestion, "Fictional home answer");
  });
  // A failed assertion leaves the caller's role set; start each case as owner.
  beforeEach(async () => { await owner(); });
  afterAll(async () => {
    if (db) {
      await db.query("rollback");
      await db.end();
    }
  });

  const questionActions = {
    edit_member_qa_question: (id) => ["select public.edit_member_qa_question($1,$2,$3)", [id, "Fictional new title", "Fictional new body"]],
    delete_member_qa_question: (id) => ["select public.delete_member_qa_question($1)", [id]],
    remove_member_qa_question: (id) => ["select public.remove_member_qa_question($1,$2)", [id, "Duplicate question."]],
    reply_member_qa_official: (id) => ["select public.reply_member_qa_official($1,$2,$3)", [id, "Fictional new answer", randomUUID()]],
  };
  const replyActions = {
    edit_member_qa_reply: (id) => ["select public.edit_member_qa_reply($1,$2)", [id, "Fictional new reply body"]],
    delete_member_qa_reply: (id) => ["select public.delete_member_qa_reply($1)", [id]],
    remove_member_qa_reply: (id) => ["select public.remove_member_qa_reply($1,$2)", [id, "Duplicate reply."]],
    // #12411 (Q&A replies line): archive and restore refuse another chapter's
    // reply exactly as a missing one.
    set_member_qa_reply_archived: (id) => ["select public.set_member_qa_reply_archived($1,true)", [id]],
  };

  it.each(Object.keys(questionActions))("%s: every role gets the same refusal for a missing question and another chapter's", async (name) => {
    for (const role of ROLES) {
      await as(role);
      const missing = await attempt(...questionActions[name](randomUUID()));
      expect(missing, `${name} ${role} missing`).toEqual(MISSING);
      expect(await attempt(...questionActions[name](f.rows.otherQuestion)), `${name} ${role} other chapter`).toEqual(missing);
    }
    await owner();
  });

  it.each(Object.keys(replyActions))("%s: every role gets the same refusal for a missing reply and another chapter's official or follow-up reply", async (name) => {
    for (const role of ROLES) {
      await as(role);
      const missing = await attempt(...replyActions[name](randomUUID()));
      expect(missing, `${name} ${role} missing`).toEqual(MISSING);
      expect(await attempt(...replyActions[name](f.rows.otherOfficial)), `${name} ${role} other official`).toEqual(missing);
      expect(await attempt(...replyActions[name](f.rows.otherFollowUp)), `${name} ${role} other follow-up`).toEqual(missing);
    }
    await owner();
  });

  it("accept_member_qa_answer: another chapter's question is refused as missing for any version and any reply", async () => {
    const accept = "select public.accept_member_qa_answer($1,$2,true,$3)";
    const current = await updatedAt(f.rows.otherQuestion);
    const stale = await updatedAt(f.rows.otherQuestion, "1 minute");
    for (const role of ROLES) {
      await as(role);
      const missing = await attempt(accept, [randomUUID(), randomUUID(), null]);
      expect(missing, `${role} missing`).toEqual(MISSING);
      for (const [replyLabel, replyId] of [["official", f.rows.otherOfficial], ["follow-up", f.rows.otherFollowUp], ["another question's", f.rows.homeOfficial]]) {
        for (const [versionLabel, version] of [["none", null], ["stale", stale], ["current", current]]) {
          expect(await attempt(accept, [f.rows.otherQuestion, replyId, version]), `${role} ${replyLabel} reply, ${versionLabel} version`).toEqual(missing);
        }
      }
    }
    await owner();
  });

  it("archives only the author's questions, hides their threads, and restores prior state once", async () => {
    const id = f.rows.homeQuestion;
    const official = f.rows.homeOfficial;
    const change = "select public.set_member_qa_question_archived($1,$2) as value";
    const archiveList = "select public.list_my_archived_member_qa_questions() as value";
    const get = "select public.get_member_qa_question($1) as value";
    const acceptedArgs = [id, official, await updatedAt(id)];
    await call("member", "select public.accept_member_qa_answer($1,$2,true,$3)", acceptedArgs);
    await call("otherMember", change, [f.rows.otherQuestion, true]);
    expect((await call("member", archiveList)).value).toEqual({ questions: [], nextCursor: null });

    for (let repetition = 0; repetition < 2; repetition += 1) {
      expect((await call("member", change, [id, true])).value).toEqual({ id, archived: true });
    }
    const page = (await call("member", archiveList)).value;
    expect(page).toEqual({ questions: [{ id, title: "Fictional home question" }], nextCursor: null });
    for (const name of ["steward", "otherMember", "otherSteward"]) {
      expect((await call(name, archiveList)).value.questions.some((row) => row.id === id)).toBe(false);
      await as(name);
      expect(await attempt(change, [id, false])).toEqual(MISSING);
      expect(await attempt(get, [id])).toEqual(MISSING);
    }
    expect((await call("member", "select public.search_member_qa_history('Fictional home',null,'newest') as value")).value).toEqual([]);
    await as("member", "aal1");
    expect(await attempt(archiveList, [])).toEqual({ ok: false, code: "42501", message: "mfa required" });
    expect(await attempt(change, [id, false])).toEqual({ ok: false, code: "42501", message: "mfa required" });
    await as("steward");
    expect(await attempt(...replyActions.edit_member_qa_reply(official))).toEqual(MISSING);
    expect(await attempt(...replyActions.delete_member_qa_reply(official))).toEqual(MISSING);
    expect(await attempt(...questionActions.reply_member_qa_official(id))).toEqual(MISSING);
    expect(await attempt("select public.toggle_member_qa_vote('reply',$1,true)", [official])).toEqual(MISSING);
    await owner();
    await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [f.people.member.id, f.home]);
    await as("member");
    expect(await attempt(change, [id, false])).toMatchObject({ ok: false });
    await owner();
    await db.query("update public.member_chapter_memberships set status='active',revoked_at=null where user_id=$1 and chapter_id=$2", [f.people.member.id, f.home]);

    for (let repetition = 0; repetition < 2; repetition += 1) {
      expect((await call("member", change, [id, false])).value).toEqual({ id, archived: false });
    }
    expect((await call("member", get, [id])).value).toMatchObject({
      id, status: "accepted", acceptedReplyId: official,
      replies: [{ id: official, body: "Fictional home answer", accepted: true }],
    });
    const audit = await db.query(`select metadata->>'action' as action, actor_user_id
      from public.organization_audit_events
      where metadata->>'questionId'=$1 and event_type='qa_edited'
      order by action`, [id]);
    expect(audit.rows).toEqual([
      { action: "archive", actor_user_id: f.people.member.id },
      { action: "restore", actor_user_id: f.people.member.id },
    ]);
    await call("otherMember", change, [f.rows.otherQuestion, false]);
  });

  it("keeps officer removals out of the archive and turns the old author delete route into an archive", async () => {
    const ask = "select public.ask_member_qa_question($1,$2,$3) as value";
    const remove = "select public.delete_member_qa_question($1) as value";
    const restore = "select public.set_member_qa_question_archived($1,false)";
    const page = "select public.list_my_archived_member_qa_questions() as value";
    const body = "Fictional archive question with a preserved body.";
    const removed = (await call("member", ask, ["Fictional moderated question", body, randomUUID()])).value.id;
    const archived = (await call("member", ask, ["Fictional legacy route question", body, randomUUID()])).value.id;
    expect((await call("steward", "select public.remove_member_qa_question($1,$2) as value", [removed, "Duplicate question."])).value).toEqual({ id: removed, deleted: true });
    expect((await call("member", remove, [archived])).value).toEqual({ id: archived, deleted: true });
    expect((await call("member", page)).value.questions).toEqual([{ id: archived, title: "Fictional legacy route question" }]);
    await as("member");
    expect(await attempt(restore, [removed])).toEqual(MISSING);
  });

  it("uses both cursor keys when archive timestamps tie", async () => {
    const stamp = "2026-11-30T00:00:00Z";
    const ids = (await db.query(`
      insert into public.member_qa_questions
        (organization_id, chapter_id, author_user_id, title, body, deleted_at, archived_at)
      select $1, $2, $3, 'Fixture archived question', 'Fictional archived question body.', $4, $4
      from generate_series(1, 52)
      returning id`, [f.org, f.other, f.people.otherSteward.id, stamp])).rows.map(({ id }) => id).sort().reverse();
    const query = "select public.list_my_archived_member_qa_questions($1,$2) as value";
    const first = (await call("otherSteward", query, [null, null])).value;
    expect(first.questions.map(({ id }) => id)).toEqual(ids.slice(0, 50));
    expect(first.nextCursor.id).toBe(ids[49]);
    const second = (await call("otherSteward", query, [first.nextCursor.before, first.nextCursor.id])).value;
    expect(second.questions.map(({ id }) => id)).toEqual(ids.slice(50));
    expect(second.nextCursor).toBeNull();
    await as("otherSteward");
    expect(await attempt(query, [stamp, null])).toMatchObject({ ok: false, code: "22023" });
  });

  // #12411 (Q&A replies line): an author archives their own reply instead of
  // deleting it, finds it in Archived replies and restores it. A restore checks
  // the author's authority again and never accepts, unaccepts or reopens.
  // Removals by a moderator, and replies under a question that is gone, never
  // come back through the archive.
  describe("reply archive", () => {
    const ask = "select (public.ask_member_qa_question($1,$2,$3))->>'id' as id";
    const change = "select public.set_member_qa_reply_archived($1,$2) as value";
    const archiveList = "select public.list_my_archived_member_qa_replies() as value";
    const get = "select public.get_member_qa_question($1) as value";
    const replyAs = async (name, fn, questionId, body) => {
      await call(name, `select public.${fn}($1,$2,$3)`, [questionId, body, randomUUID()]);
      return (await db.query("select id from public.member_qa_replies where question_id=$1 and body=$2", [questionId, body])).rows[0].id;
    };

    it("archives only the author's own reply, lists it for them alone, and restores it once without accepting or reopening", async () => {
      const question = (await call("member", ask, ["Fictional reply archive question", "Fictional question body for the reply archive.", randomUUID()])).id;
      const official = await replyAs("steward", "reply_member_qa_official", question, "Fictional official answer to archive");
      const followUp = await replyAs("member", "reply_member_qa_follow_up", question, "Fictional follow-up that stays");
      await call("member", "select public.accept_member_qa_answer($1,$2,true,$3)", [question, official, await updatedAt(question)]);
      expect((await call("member", get, [question])).value).toMatchObject({ status: "accepted", acceptedReplyId: official });

      for (let repetition = 0; repetition < 2; repetition += 1) {
        expect((await call("steward", change, [official, true])).value).toEqual({ id: official, archived: true });
      }
      const hidden = (await call("member", get, [question])).value;
      expect(hidden).toMatchObject({ status: "open", acceptedReplyId: null, replyCount: 1, officialReplyCount: 0 });
      expect(hidden.replies.map(({ id }) => id)).toEqual([followUp]);
      expect((await call("steward", archiveList)).value).toEqual({
        replies: [{ id: official, questionId: question, questionTitle: "Fictional reply archive question", kind: "official", excerpt: "Fictional official answer to archive" }],
        nextCursor: null,
      });
      for (const name of ["member", "coordinator", "vp", "otherMember", "otherSteward"]) {
        expect((await call(name, archiveList)).value.replies.some((row) => row.id === official), name).toBe(false);
        await as(name);
        expect(await attempt(change, [official, false]), name).toEqual(MISSING);
      }
      await as("steward");
      expect(await attempt("select public.toggle_member_qa_vote('reply',$1,true)", [official])).toEqual(MISSING);
      expect(await attempt(...replyActions.edit_member_qa_reply(official))).toEqual(MISSING);
      await as("steward", "aal1");
      expect(await attempt(archiveList, [])).toEqual({ ok: false, code: "42501", message: "mfa required" });
      expect(await attempt(change, [official, false])).toEqual({ ok: false, code: "42501", message: "mfa required" });

      // An official reply returns only while its author is still an officer.
      await owner();
      await db.query("delete from public.member_role_chapters where user_id=$1 and role='steward' and chapter_id=$2", [f.people.steward.id, f.home]);
      await db.query("delete from public.member_roles where user_id=$1 and role='steward' and chapter_id=$2", [f.people.steward.id, f.home]);
      await as("steward");
      expect(await attempt(change, [official, false])).toEqual({ ok: false, code: "42501", message: "reply restore not authorized" });
      await owner();
      await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [f.people.steward.id, f.home]);
      await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [f.people.steward.id, f.home]);

      for (let repetition = 0; repetition < 2; repetition += 1) {
        expect((await call("steward", change, [official, false])).value).toEqual({ id: official, archived: false });
      }
      const restored = (await call("member", get, [question])).value;
      expect(restored).toMatchObject({ status: "replied", acceptedReplyId: null });
      // Ledger 1185: the file runs in one transaction, so both replies carry the
      // same created_at (now()) and the projection's (created_at, id) order
      // falls to their random ids. Compare them as a set.
      const byId = ([left], [right]) => (left < right ? -1 : left > right ? 1 : 0);
      expect(restored.replies.map(({ id, accepted }) => [id, accepted]).sort(byId))
        .toEqual([[official, false], [followUp, false]].sort(byId));
      expect((await call("steward", archiveList)).value.replies).toEqual([]);
      const audit = await db.query(`select metadata->>'action' as action, actor_user_id
        from public.organization_audit_events
        where metadata->>'replyId'=$1 and event_type='qa_edited'
        order by action`, [official]);
      expect(audit.rows).toEqual([
        { action: "archive", actor_user_id: f.people.steward.id },
        { action: "restore", actor_user_id: f.people.steward.id },
      ]);
    });

    it("turns the author's legacy delete into an archive, keeps moderator removals final, and hides replies under a question that is gone", async () => {
      const question = (await call("member", ask, ["Fictional legacy reply question", "Fictional question body for the legacy route.", randomUUID()])).id;
      const own = await replyAs("member", "reply_member_qa_follow_up", question, "Fictional follow-up removed by its author");
      const moderated = await replyAs("member", "reply_member_qa_follow_up", question, "Fictional follow-up removed by a steward");
      const receipt = (await call("member", "select public.delete_member_qa_reply($1) as value", [own])).value;
      expect(receipt.id).toBe(question);
      expect(receipt.replies.some((row) => row.id === own)).toBe(false);
      await call("steward", "select public.remove_member_qa_reply($1,$2) as value", [moderated, "Duplicate reply."]);
      expect((await call("member", archiveList)).value.replies.map(({ id }) => id)).toEqual([own]);
      await as("member");
      expect(await attempt(change, [moderated, false])).toEqual(MISSING);

      // A follow-up returns only while its author still belongs to the chapter.
      await owner();
      await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1 and chapter_id=$2", [f.people.member.id, f.home]);
      await as("member");
      expect(await attempt(change, [own, false])).toMatchObject({ ok: false });
      await owner();
      await db.query("update public.member_chapter_memberships set status='active',revoked_at=null where user_id=$1 and chapter_id=$2", [f.people.member.id, f.home]);

      // While the question itself is archived, its archived reply has nowhere
      // to return to: it leaves the list and cannot be restored.
      await call("member", "select public.set_member_qa_question_archived($1,true)", [question]);
      expect((await call("member", archiveList)).value.replies).toEqual([]);
      await as("member");
      expect(await attempt(change, [own, false])).toEqual(MISSING);
      await call("member", "select public.set_member_qa_question_archived($1,false)", [question]);
      expect((await call("member", change, [own, false])).value).toEqual({ id: own, archived: false });
      const restored = (await call("member", get, [question])).value.replies;
      expect(restored.filter((row) => !row.removedAt).map(({ id }) => id)).toEqual([own]);
      expect(restored.find((row) => row.id === moderated)).toMatchObject({
        body: "", authoredByMe: true, removedAt: expect.any(String), removalReason: "Duplicate reply.",
      });
    });

    it("uses both cursor keys when reply archive timestamps tie", async () => {
      const stamp = "2026-11-30T00:00:00Z";
      const question = (await call("otherMember", ask, ["Fictional cursor question", "Fictional question body for the cursor proof.", randomUUID()])).id;
      const ids = (await db.query(`
        insert into public.member_qa_replies
          (organization_id, question_id, author_user_id, kind, body, deleted_at, archived_at)
        select $1, $2, $3, 'official', 'Fictional archived reply body.', $4, $4
        from generate_series(1, 52)
        returning id`, [f.org, question, f.people.otherSteward.id, stamp])).rows.map(({ id }) => id).sort().reverse();
      const query = "select public.list_my_archived_member_qa_replies($1,$2) as value";
      const first = (await call("otherSteward", query, [null, null])).value;
      expect(first.replies.map(({ id }) => id)).toEqual(ids.slice(0, 50));
      expect(first.nextCursor.id).toBe(ids[49]);
      const second = (await call("otherSteward", query, [first.nextCursor.before, first.nextCursor.id])).value;
      expect(second.replies.map(({ id }) => id)).toEqual(ids.slice(50));
      expect(second.nextCursor).toBeNull();
      await as("otherSteward");
      expect(await attempt(query, [stamp, null])).toMatchObject({ ok: false, code: "22023" });
      await owner();
      await db.query("delete from public.member_qa_replies where question_id=$1", [question]);
    });
  });

  it("refuses another organization's question and reply like missing ids before validating the reason (#13844)", async () => {
    const foreignOrg = randomUUID(), foreignAuthor = randomUUID(), foreignQuestion = randomUUID(), foreignReply = randomUUID();
    const foreignChapter = `qa-foreign-${foreignOrg}`;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Organization')", [foreignOrg]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9989)", [foreignChapter, foreignOrg]);
    await db.query("insert into auth.users(id,email) values($1,$2)", [foreignAuthor, `${foreignAuthor}@example.invalid`]);
    await db.query("update public.member_profiles set chapter_id=$2,full_name='Fictional foreign author' where id=$1", [foreignAuthor, foreignChapter]);
    await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [foreignOrg, foreignAuthor]);
    await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [foreignAuthor, foreignChapter]);
    await db.query("insert into public.member_qa_questions(id,organization_id,chapter_id,author_user_id,title,body) values($1,$2,$3,$4,'Fictional foreign question','Fictional foreign body.')", [foreignQuestion, foreignOrg, foreignChapter, foreignAuthor]);
    await db.query("insert into public.member_qa_replies(id,organization_id,question_id,author_user_id,kind,body) values($1,$2,$3,$4,'follow_up','Fictional foreign reply.')", [foreignReply, foreignOrg, foreignQuestion, foreignAuthor]);
    for (const role of ROLES) {
      await as(role);
      for (const [sql, id] of [["select public.remove_member_qa_question($1,$2)", foreignQuestion], ["select public.remove_member_qa_reply($1,$2)", foreignReply]]) {
        expect(await attempt(sql, [id, ""]), role).toEqual(MISSING);
        expect(await attempt(sql, [id, "Duplicate post."]), role).toEqual(MISSING);
      }
    }
    await owner();
  });

  it("requires a bounded reason, records actor and reason, and leaves only the author's question notice (#13844)", async () => {
    const title = "Fictional reason-specific question";
    const id = (await call("member", "select (public.ask_member_qa_question($1,$2,$3))->>'id' as id", [title, "Fictional removed question body.", randomUUID()])).id;
    const remove = "select public.remove_member_qa_question($1,$2) as value";
    await as("member");
    expect(await attempt(remove, [id, "Duplicate question."])).toMatchObject({ ok: false, code: "42501" });
    await as("steward", "aal1");
    expect(await attempt(remove, [id, "Duplicate question."])).toMatchObject({ ok: false, code: "42501" });
    await as("steward");
    for (const reason of [null, " \n\t ", "x".repeat(1001), "\u200b"]) {
      expect(await attempt(remove, [id, reason])).toMatchObject({ ok: false, code: "22023" });
    }
    expect(await attempt("select public.delete_member_qa_question($1)", [id])).toMatchObject({ ok: false, code: "22023" });
    await call("steward", remove, [id, "  Duplicate question.  "]);
    const notice = (await call("member", "select public.get_member_qa_question($1) as value", [id])).value;
    expect(notice).toMatchObject({ id, authoredByMe: true, title: "", body: "", replies: [], removalReason: "Duplicate question." });
    expect(notice.removedAt).toBeTruthy();
    expect((await call("member", "select public.list_member_qa_questions(null,null,'newest') as value")).value.some((row) => row.id === id)).toBe(true);
    expect((await call("member", "select public.search_member_qa_history($1,null,'newest') as value", ["Unrelated live query"])).value.find((row) => row.id === id)).toMatchObject({ title: "", body: "" });
    await as("steward");
    expect(await attempt("select public.get_member_qa_question($1)", [id])).toEqual(MISSING);
    expect(await attempt(remove, [id, "Changed reason."])).toEqual(MISSING);
    await as("member");
    expect(await attempt("select public.set_member_qa_question_archived($1,false)", [id])).toEqual(MISSING);
    await owner();
    const audit = (await db.query("select actor_user_id, metadata->>'reason' as reason from public.organization_audit_events where event_type='qa_deleted' and metadata->>'questionId'=$1", [id])).rows;
    expect(audit).toEqual([{ actor_user_id: f.people.steward.id, reason: "Duplicate question." }]);
  });

  it("keeps a removed reply's reason only for its author and repairs accepted-answer state (#13844)", async () => {
    const id = (await call("member", "select (public.ask_member_qa_question($1,$2,$3))->>'id' as id", ["Fictional reply removal question", "Fictional question body for removal.", randomUUID()])).id;
    await call("steward", "select public.reply_member_qa_official($1,$2,$3)", [id, "Fictional official answer to remove.", randomUUID()]);
    const reply = (await db.query("select id from public.member_qa_replies where question_id=$1", [id])).rows[0].id;
    await call("member", "select public.accept_member_qa_answer($1,$2,true,$3)", [id, reply, await updatedAt(id)]);
    await as("coordinator");
    expect(await attempt("select public.delete_member_qa_reply($1)", [reply])).toMatchObject({ ok: false, code: "22023" });
    await call("coordinator", "select public.remove_member_qa_reply($1,$2)", [reply, "Answer posted to the wrong question."]);
    const own = (await call("steward", "select public.get_member_qa_question($1) as value", [id])).value;
    expect(own.status).toBe("open");
    expect(own.acceptedReplyId).toBeNull();
    expect(own.replies).toEqual([expect.objectContaining({ id: reply, body: "", authoredByMe: true, removalReason: "Answer posted to the wrong question." })]);
    expect((await call("member", "select public.get_member_qa_question($1) as value", [id])).value.replies).toEqual([]);
    await as("steward");
    expect(await attempt("select public.set_member_qa_reply_archived($1,false)", [reply])).toEqual(MISSING);
    await owner();
  });

  it("keeps a newly removed old question reachable outside live limits/search/status", async () => {
    await owner(); await db.query("savepoint qa_r1_notice");
    try {
      const removed = randomUUID();
      await db.query(`insert into public.member_qa_questions(id,organization_id,chapter_id,author_user_id,title,body,created_at)
        values($1,$2,$3,$4,'Fictional hidden original','Fictional private original body.','2000-01-01')`, [removed,f.org,f.home,f.people.member.id]);
      await db.query(`insert into public.member_qa_questions(organization_id,chapter_id,author_user_id,title,body,created_at)
        select $1,$2,$3,'Fictional newer live question','Fictional newer live body.','2001-01-01' from generate_series(1,52)`, [f.org,f.home,f.people.member.id]);
      await call("steward","select public.remove_member_qa_question($1,$2)",[removed,"Duplicate old question."]);
      const all=(await call("member","select public.list_member_qa_questions(null,null,'newest') as value")).value;
      expect(all.filter(row=>!row.removedAt)).toHaveLength(50);
      expect(all.find(row=>row.id===removed)).toMatchObject({title:"",body:"",removalReason:"Duplicate old question."});
      const filtered=(await call("member","select public.list_member_qa_questions('No matching live content','accepted','votes') as value")).value;
      expect(filtered.some(row=>row.id===removed)).toBe(true);
      const unrelated=(await call("steward","select public.list_member_qa_questions(null,null,'newest') as value")).value;
      expect(unrelated.some(row=>row.id===removed)).toBe(false);
    } finally { await db.query("rollback to savepoint qa_r1_notice"); await owner(); }
  });

  it.each([["more notices",101,100],["more replies",100,101]])("%s bounds live replies independently from author notices",async(_id,noticeCount,liveCount)=>{
    await owner(); await db.query("savepoint qa_r1_replies");
    try {
      const id=randomUUID();
      await db.query(`insert into public.member_qa_questions(id,organization_id,chapter_id,author_user_id,title,body)
        values($1,$2,$3,$4,'Fictional reply bounds','Fictional independent bounds body.')`,[id,f.org,f.home,f.people.member.id]);
      await db.query(`insert into public.member_qa_replies(organization_id,question_id,author_user_id,kind,body,created_at,deleted_at,removed_at,removed_by,removal_reason)
        select $1,$2,$3,'follow_up','Fictional removed body.','2000-01-01',now(),now(),$4,'Duplicate reply.' from generate_series(1,$5::int)`,[f.org,id,f.people.member.id,f.people.steward.id,noticeCount]);
      await db.query(`insert into public.member_qa_replies(organization_id,question_id,author_user_id,kind,body,created_at)
        select $1,$2,$3,'follow_up','Fictional surviving reply.','2001-01-01' from generate_series(1,$4::int)`,[f.org,id,f.people.member.id,liveCount]);
      const own=(await call("member","select public.get_member_qa_question($1) as value",[id])).value;
      expect(own.replies.filter(row=>!row.removedAt)).toHaveLength(100);
      expect(own.replies.filter(row=>row.removedAt)).toHaveLength(100);
      expect(own.replies.filter(row=>row.removedAt).every(row=>row.body==="")).toBe(true);
      const other=(await call("steward","select public.get_member_qa_question($1) as value",[id])).value;
      expect(other.replies).toHaveLength(100);
      expect(other.replies.some(row=>row.removedAt)).toBe(false);
    } finally { await db.query("rollback to savepoint qa_r1_replies"); await owner(); }
  });

  it("audits the full 1000-character Unicode reason for questions and replies without widening other events",async()=>{
    await owner(); await db.query("savepoint qa_r1_unicode");
    try {
      const text="😀".repeat(1000);
      const id=(await call("member","select (public.ask_member_qa_question($1,$2,$3))->>'id' as id",["Fictional Unicode audit question","Fictional Unicode audit body.",randomUUID()])).id;
      await call("member","select public.reply_member_qa_follow_up($1,$2,$3)",[id,"Fictional Unicode follow-up.",randomUUID()]);
      await owner();
      const reply=(await db.query("select id from public.member_qa_replies where question_id=$1",[id])).rows[0].id;
      await call("steward","select public.remove_member_qa_reply($1,$2)",[reply,text]);
      await call("steward","select public.remove_member_qa_question($1,$2)",[id,text]);
      await owner();
      const audits=(await db.query("select metadata->>'reason' as reason,octet_length(metadata::text) as bytes from public.organization_audit_events where event_type='qa_deleted' and metadata->>'questionId'=$1",[id])).rows;
      expect(audits).toHaveLength(2);
      for(const audit of audits){expect(audit.reason).toBe(text);expect(audit.bytes).toBeGreaterThan(2048);expect(audit.bytes).toBeLessThanOrEqual(8192);}
      await expect(db.query("insert into public.organization_audit_events(organization_id,event_type,actor_user_id,idempotency_key,metadata) values($1,'qa_edited',$2,$3,$4)",[f.org,f.people.member.id,randomUUID(),JSON.stringify({chapterId:"x".repeat(3000)})])).rejects.toMatchObject({constraint:"organization_audit_events_metadata_bounded"});
    } finally { await db.query("rollback to savepoint qa_r1_unicode"); await owner(); }
  });

  it("lets the question's own chapter act on it", async () => {
    await as("otherSteward");
    expect(await attempt(...questionActions.edit_member_qa_question(f.rows.otherQuestion))).toEqual({ ok: true });
    expect(await attempt(...questionActions.reply_member_qa_official(f.rows.otherQuestion))).toEqual({ ok: true });
    expect(await attempt(...replyActions.edit_member_qa_reply(f.rows.otherOfficial))).toEqual({ ok: true });
    expect(await attempt(...replyActions.remove_member_qa_reply(f.rows.otherFollowUp))).toEqual({ ok: true });
    await owner();
    const version = await updatedAt(f.rows.otherQuestion);
    await as("otherMember");
    expect(await attempt("select public.accept_member_qa_answer($1,$2,true,$3)", [f.rows.otherQuestion, f.rows.otherOfficial, version])).toEqual({ ok: true });
    expect(await attempt(...questionActions.delete_member_qa_question(f.rows.otherQuestion))).toEqual({ ok: true });
    await as("member");
    expect(await attempt(...questionActions.edit_member_qa_question(f.rows.homeQuestion))).toEqual({ ok: true });
    await owner();
  });
});

// A function that locks the question row must
// refuse another chapter's question before it waits for that row's lock, or
// the wait tells a held row apart from a missing id. These rows must be
// committed so a second connection can hold the lock; they are removed after.
live("Q&A refusals do not wait on another chapter's held question (#8864)", () => {
  const url = () => assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
  const c = { org: randomUUID(), caller: randomUUID(), callerSession: randomUUID(), author: randomUUID(), moderator: randomUUID(), moderatorSession: randomUUID(), reply: randomUUID(), question: randomUUID() };
  c.home = `qa-wait-home-${c.org}`;
  c.other = `qa-wait-other-${c.org}`;
  let holder;
  let caller;
  const LOCKERS = {
    remove_member_qa_question: ["select public.remove_member_qa_question($1,$2)", () => [c.question, "Duplicate question."]],
    remove_member_qa_reply: ["select public.remove_member_qa_reply($1,$2)", () => [c.reply, "Duplicate reply."]],
    reply_member_qa_official: ["select public.reply_member_qa_official($1,$2,$3)", () => [c.question, "Fictional answer", randomUUID()]],
    accept_member_qa_answer: ["select public.accept_member_qa_answer($1,$2,true,null)", () => [c.question, randomUUID()]],
  };

  beforeAll(async () => {
    holder = new pg.Client({ connectionString: url(), application_name: "qa-refusal-wait-holder" });
    caller = new pg.Client({ connectionString: url(), application_name: "qa-refusal-wait-caller" });
    await holder.connect();
    await caller.connect();
    await holder.query("begin");
    await holder.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Union')", [c.org]);
    await holder.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$3,9985),($2,$2,$2,$3,9986)", [c.home, c.other, c.org]);
    for (const [id, chapter] of [[c.caller, c.home], [c.author, c.other], [c.moderator, c.home]]) {
      await holder.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await holder.query("update public.member_profiles set chapter_id=$2,full_name='Fictional member' where id=$1", [id, chapter]);
      await holder.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [c.org, id]);
      await holder.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
    }
    for (const [user, session] of [[c.caller, c.callerSession], [c.moderator, c.moderatorSession]]) {
      await holder.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, user]);
      await holder.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await holder.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'coordinator',$2)", [user, c.home]);
      await holder.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'coordinator',$2)", [user, c.home]);
    }
    await holder.query("insert into public.member_qa_questions(id,organization_id,chapter_id,author_user_id,title,body) values($1,$2,$3,$4,'Fictional held question','Fictional body')",
      [c.question, c.org, c.other, c.author]);
    await holder.query("insert into public.member_qa_replies(id,organization_id,question_id,author_user_id,kind,body) values($1,$2,$3,$4,'follow_up','Fictional held reply')", [c.reply, c.org, c.question, c.author]);
    await holder.query("commit");
  });
  // Removes every committed row: the fixture's own rows, then rows that
  // triggers wrote for the organization (found from the foreign keys that
  // reference it), then the organization. Run as the last case so a failure
  // shows as a failure and later proofs never meet these rows.
  const removeFixture = async () => {
    await holder.query("rollback");
    await holder.query("begin");
    await holder.query("delete from public.member_qa_questions where organization_id=$1", [c.org]);
    await holder.query("delete from auth.users where id = any($1::uuid[])", [[c.caller, c.author, c.moderator]]);
    await holder.query("delete from public.chapters where id = any($1::text[])", [[c.home, c.other]]);
    // Committed race winners leave append-only audit rows. Only on the
    // asserted disposable database, suspend this one trigger transactionally
    // to delete this fixture's audit rows. Keep every FK and graph guard live;
    // PostgreSQL restores the trigger too if cleanup rolls back.
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    await holder.query("alter table public.organization_audit_events disable trigger organization_audit_events_append_only");
    await holder.query("delete from public.organization_audit_events where organization_id=$1", [c.org]);
    await holder.query("alter table public.organization_audit_events enable trigger organization_audit_events_append_only");
    const references = (await holder.query(`select c.conrelid::regclass::text as relation, pg_catalog.quote_ident(a.attname) as column_name
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'public.organizations'::regclass and pg_catalog.array_length(c.conkey, 1) = 1`)).rows;
    for (let pass = 0; pass < 5; pass += 1) {
      let blocked = 0;
      for (const { relation, column_name: column } of references) {
        await holder.query("savepoint qa_wait_cleanup");
        try {
          await holder.query(`delete from ${relation} where ${column} = $1`, [c.org]);
          await holder.query("release savepoint qa_wait_cleanup");
        } catch {
          await holder.query("rollback to savepoint qa_wait_cleanup");
          blocked += 1;
        }
      }
      if (!blocked) break;
    }
    await holder.query("delete from public.organizations where id=$1", [c.org]);
    await holder.query("commit");
    c.removed = true;
  };
  afterAll(async () => {
    try {
      if (holder && !c.removed) await removeFixture();
    } finally {
      await caller?.end();
      await holder?.end();
    }
  });

  it.each(Object.keys(LOCKERS))("%s refuses another chapter's held question at once, as a missing id", async (name) => {
    const [sql, args] = LOCKERS[name];
    const call = async (params) => {
      await caller.query("begin");
      try {
        await caller.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: c.caller, session_id: c.callerSession, role: "authenticated", aal: "aal2" })]);
        await caller.query("set local role authenticated");
        await caller.query("set local lock_timeout = '1s'");
        const started = Date.now();
        try {
          await caller.query(sql, params);
          return { result: { ok: true }, waited: Date.now() - started };
        } catch (error) {
          return { result: { ok: false, code: error.code, message: error.message }, waited: Date.now() - started };
        }
      } finally {
        await caller.query("rollback");
      }
    };
    const missing = await call([randomUUID(), ...args().slice(1)]);
    expect(missing.result).toEqual(MISSING);
    await holder.query("begin");
    try {
      await holder.query("select 1 from public.member_qa_questions where id=$1 for update", [c.question]);
      const held = await call(args());
      expect(held.result, `${name} on a held row`).toEqual(MISSING);
      expect(held.waited, `${name} waited on the held row`).toBeLessThan(500);
    } finally {
      await holder.query("rollback");
    }
  });

  const beginAs = async (connection, user, session) => {
    await connection.query("begin");
    await connection.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, session_id: session, role: "authenticated", aal: "aal2" })]);
    await connection.query("set local role authenticated");
    await connection.query("set local lock_timeout = '5s'");
    await connection.query("set local statement_timeout = '10s'");
  };
  const raceQuestion = async () => (await holder.query(`insert into public.member_qa_questions
    (organization_id,chapter_id,author_user_id,title,body)
    values($1,$2,$3,'Fictional concurrent question','Fictional race question body.') returning id`, [c.org, c.home, c.caller])).rows[0].id;

  it("commits only one competing officer removal and one audit reason (#13844)", async () => {
    const id = await raceQuestion();
    const peer = new pg.Client({ connectionString: url(), application_name: "qa-removal-race-peer" });
    await peer.connect();
    try {
      await beginAs(caller, c.caller, c.callerSession);
      await beginAs(peer, c.moderator, c.moderatorSession);
      await caller.query("select public.remove_member_qa_question($1,$2)", [id, "First officer's reason."]);
      const second = peer.query("select public.remove_member_qa_question($1,$2)", [id, "Second officer's reason."])
        .then(() => ({ ok: true }), (error) => ({ ok: false, code: error.code, message: error.message }));
      await caller.query("commit");
      expect(await second).toEqual(MISSING);
      const audit = (await holder.query("select actor_user_id, metadata->>'reason' as reason from public.organization_audit_events where event_type='qa_deleted' and metadata->>'questionId'=$1", [id])).rows;
      expect(audit).toEqual([{ actor_user_id: c.caller, reason: "First officer's reason." }]);
    } finally {
      await caller.query("rollback");
      await peer.query("rollback");
      await peer.end();
    }
  });

  it.each(["archive", "remove"])("serializes %s against the competing author or officer without reviving removal (#13844)", async (first) => {
    const id = await raceQuestion();
    const peer = new pg.Client({ connectionString: url(), application_name: "qa-removal-archive-peer" });
    await peer.connect();
    const archive = "select public.set_member_qa_question_archived($1,true)";
    const remove = "select public.remove_member_qa_question($1,'Duplicate question.')";
    try {
      await beginAs(caller, c.caller, c.callerSession);
      await beginAs(peer, c.moderator, c.moderatorSession);
      const leader = first === "archive" ? caller : peer;
      const follower = first === "archive" ? peer : caller;
      await leader.query(first === "archive" ? archive : remove, [id]);
      const second = follower.query(first === "archive" ? remove : archive, [id])
        .then(() => ({ ok: true }), (error) => ({ ok: false, code: error.code, message: error.message }));
      await leader.query("commit");
      expect(await second).toEqual(MISSING);
      await follower.query("rollback");
      const row = (await holder.query("select removed_at,archived_at from public.member_qa_questions where id=$1", [id])).rows[0];
      expect(Boolean(row.removed_at)).toBe(first === "remove");
      expect(Boolean(row.archived_at)).toBe(first === "archive");
      if (first === "remove") {
        await beginAs(caller, c.caller, c.callerSession);
        await expect(caller.query("select public.set_member_qa_question_archived($1,false)", [id])).rejects.toMatchObject({ code: "P0002", message: "not found" });
      }
    } finally {
      await caller.query("rollback");
      await peer.query("rollback");
      await peer.end();
    }
  });

  it("removes every row it committed", async () => {
    await removeFixture();
    const left = (await holder.query("select count(*)::int as n from public.organizations where id=$1", [c.org])).rows[0].n;
    expect(left).toBe(0);
    const guard = (await holder.query("select tgenabled from pg_catalog.pg_trigger where tgrelid='public.organization_audit_events'::regclass and tgname='organization_audit_events_append_only'")).rows;
    expect(guard).toEqual([{ tgenabled: "O" }]);
    const audits = (await holder.query("select count(*)::int as n from public.organization_audit_events where organization_id=$1", [c.org])).rows[0].n;
    expect(audits).toBe(0);
  });
});
