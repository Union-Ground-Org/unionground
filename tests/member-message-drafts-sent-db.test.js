// @vitest-environment node
// #13573 server part: drafts kept on the account, changing a
// scheduled message's time or text, and the Sent list. A draft is its writer's
// alone; the Sent list shows only what the caller sent and can still open.
// Reservation design: a first save consumes the one-use
// empty revision begin_member_message_draft issued for that organization and
// place; every later replacement or clear names the live revision. Drafts
// expire 720 hours after their last change (elapsed time); a reservation keeps
// its 30 calendar days. The account export carries only unexpired drafts and
// never a revision or reservation.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { migrateLegacyStewardFixtures } from "./helpers/steward-unit-fixtures.js";

const MIGRATION = "20261211160500_message_drafts_scheduled_changes_and_sent_list.sql";
const read = (name) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
const migration = read(MIGRATION);
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const between = (sql, start) => {
  const from = sql.indexOf(start);
  const open = sql.indexOf("$function$", from);
  return sql.slice(open, sql.indexOf("$function$", open + 10) + 10);
};
const fn = (name) => {
  const start = migration.indexOf(`create function ${name}(`);
  return migration.slice(start, migration.indexOf("$function$;", migration.indexOf("$function$", start) + 10));
};
const SIX = ["body", "created_at", "organization_id", "place_id", "place_kind", "updated_at"];

describe("message drafts, scheduled changes and Sent list migration (offline)", () => {
  it("preserves the account exporter byte for byte apart from the one drafts domain", () => {
    // Compare the function body: G8 writes its header in lower case on one line.
    const body = (sql) => sql.match(/create or replace function private\.account_lifecycle_export_additional_domains\(p_caller uuid\)[\s\S]*?(\$function\$[\s\S]*?\$function\$;)/i)[1];
    // The predecessor is G8's exporter (#13238, 20261211151500), built on #13235's (20261211110000).
    const predecessor = body(read("20261211151500_coordinator_people_lifecycle.sql"));
    // 18A: only unexpired drafts (720 hours before the export transaction), in key order.
    const projection = "\n  || pg_catalog.jsonb_build_object('member_message_drafts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('place_kind',d.place_kind,'place_id',d.place_id,'organization_id',d.organization_id,'body',d.body,'created_at',d.created_at,'updated_at',d.updated_at) order by d.organization_id,d.place_kind,d.place_id) from private.member_message_drafts d where d.owner_id=p_caller and d.updated_at > pg_catalog.now() - interval '720 hours'),'[]'::jsonb))";
    const current = body(migration);
    expect(current).toContain(projection);
    expect(current.replace(projection, "")).toBe(predecessor);
    // The drafts domain carries no revision, reservation or issue time.
    expect(current.slice(current.indexOf("'member_message_drafts'"))).not.toMatch(/member_message_draft_starts|revision|issued_at|empty_revision/);
  });

  it("adds only the draft purge to the every-minute task", () => {
    const predecessor = between(read("20261206093600_scheduled_jobs_defer_lock_waits.sql"), "create or replace function private.run_minute_cron_task");
    const current = between(migration, "CREATE OR REPLACE FUNCTION private.run_minute_cron_task");
    const purge = `        -- #13573: drafts expire 30 days after their last change. A failed or
        -- timed-out purge never undoes the sends above (OTHERS does not cover
        -- query_canceled, so it is named); it is tried again next minute.
        begin
          perform private.purge_expired_member_message_drafts(200);
        exception when query_canceled or others then
          raise warning 'Expired draft purge failed [%]', sqlstate;
        end;
`;
    expect(current).toContain(purge);
    expect(current.replace(purge, "")).toBe(predecessor);
  });

  it("measures a draft's 30 days as 720 elapsed hours and a reservation's as 30 calendar days", () => {
    const code = migration.replace(/--[^\n]*/g, "");
    expect(code.match(/updated_at [<>]=? instant - interval '720 hours'/g)).toHaveLength(8);
    expect(code).not.toMatch(/updated_at [<>]=? instant - interval '30 days'/);
    expect(code.match(/issued_at [<>]=? instant - interval '30 days'/g)).toHaveLength(6);
    expect(code).not.toMatch(/issued_at [<>]=? instant - interval '720 hours'/);
  });

  it("ships the three-argument begin only, and no lab sweep", () => {
    expect(migration.match(/create function public\.begin_member_message_draft\(/g)).toHaveLength(1);
    expect(fn("public.begin_member_message_draft")).toContain("(p_place_kind text, p_place_id uuid, p_expected_org uuid)");
    expect(migration).not.toMatch(/begin_member_message_draft\(text, uuid\)|lab_sweep_starts/);
  });

  it("never puts message or draft text into an error, warning or journal entry", () => {
    const code = migration.replace(/--[^\n]*/g, "");
    for (const line of code.match(/raise (exception|warning)[^;]*;/gi)) expect(line).not.toMatch(/body/i);
    expect(code).toContain("private.learning_journal_append('scheduled_message_update', 'public.member_scheduled_messages', scheduled.id::text)");
  });

  it("opens one exact own sent peer message and writes nothing", () => {
    const body = fn("public.get_my_sent_peer_message");
    expect(body).toContain("(p_conversation_id uuid, p_message_id uuid)");
    expect(body).toContain("pm.sender_id = caller and caller in (c.user_low, c.user_high)");
    expect(body).toContain("where pm.id = p_message_id and c.id = p_conversation_id");
    expect(body).toContain("perform private.member_pin_require_full_session();");
    const code = body.replace(/--[^\n]*/g, "").toLowerCase();
    for (const write of ["insert into", "update public.", "delete from", "read_at"]) expect(code).not.toContain(write);
    expect(migration).toContain("grant execute on function public.get_my_sent_peer_message(uuid, uuid) to authenticated;");
    expect(migration).toContain("'get_my_sent_peer_message(p_conversation_id uuid, p_message_id uuid)'");
  });

  it("sorts after the last migration in the line it was written against", () => {
    expect(MIGRATION > "20261211154500_").toBe(true);
  });
});

live("message drafts, scheduled changes and the Sent list on an owned disposable database (#13573)", () => {
  let db;
  const f = { org: randomUUID(), otherOrg: randomUUID(), people: {}, conv: {} };
  f.chapter = `drafts-${f.org}`;
  f.otherChapter = `drafts-${f.otherOrg}`;

  const claims = (name, aal) => JSON.stringify({ sub: f.people[name].id, session_id: f.people[name].session, role: "authenticated", aal });
  async function as(name, aal = "aal2") {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims',$1,true)", [claims(name, aal)]);
    await db.query("set local role authenticated");
  }
  const owner = async (name = null) => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims',$1,true)", [name ? claims(name, "aal2") : ""]);
  };
  async function attempt(name, sql, args = [], aal = "aal2") {
    await db.query("savepoint attempt");
    try {
      await as(name, aal);
      const { rows } = await db.query(sql, args);
      await owner();
      await db.query("release savepoint attempt");
      return { code: "", rows, value: rows[0]?.v };
    } catch (error) {
      await db.query("rollback to savepoint attempt");
      await owner();
      return { code: error.code, message: error.message, detail: error.detail };
    }
  }
  // The real three-argument begin: the empty revision for this organization and place.
  const begin = (name, kind, place, org = f.org, aal = "aal2") => attempt(name,
    "select public.begin_member_message_draft($1,$2,$3) v", [kind, place, org], aal);
  const token = async (name, kind, place, org = f.org) => {
    const result = await begin(name, kind, place, org);
    expect(result.code, result.message).toBe("");
    expect(Object.keys(result.value)).toEqual(["empty_revision"]);
    return result.value.empty_revision;
  };
  const save = (name, kind, place, body, aal, revision = null) => attempt(name,
    "select public.save_member_message_draft($1,$2,$3,$4) v", [kind, place, body, revision], aal);
  // A first save: begin, then consume that empty revision.
  const create = async (name, kind, place, body) => save(name, kind, place, body, "aal2", await token(name, kind, place));
  const remove = (name, kind, place, revision) => attempt(name,
    "select public.delete_member_message_draft($1,$2,$3) v", [kind, place, revision]);
  const drafts = async (name) => {
    const result = await attempt(name, "select place_kind, place_id, body from public.list_member_message_drafts()");
    return result.code ? result : result.rows.map((r) => `${r.place_kind}:${r.place_id}:${r.body}`);
  };
  const count = async (table, where = "true", args = []) =>
    (await db.query(`select count(*)::int n from private.${table} where ${where}`, args)).rows[0].n;
  const sent = async (name, before = [null, null], limit = 50) => {
    const result = await attempt(name, "select source_kind, place_id, place_title, message_id, preview from public.list_member_sent_messages($1,$2,$3)", [...before, limit]);
    return result.code ? result : result.rows;
  };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "member-message-drafts-sent-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Fictional Drafts Local'),($2::uuid,$2::text,'Fictional Elsewhere Local')", [f.org, f.otherOrg]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,'Drafts Main',$1,$2,9994),($3,'Drafts Elsewhere',$3,$4,9995)", [f.chapter, f.org, f.otherChapter, f.otherOrg]);
    for (const name of ["memberA", "memberB", "memberC", "steward", "outsider"]) {
      const id = randomUUID(), session = randomUUID();
      const [chapter, org] = name === "outsider" ? [f.otherChapter, f.otherOrg] : [f.chapter, f.org];
      f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, `Fictional ${name}`]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, chapter]);
    }
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [f.people.steward.id, f.chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [f.people.steward.id, f.chapter]);
    await migrateLegacyStewardFixtures(db);
    for (const member of ["memberA", "memberB", "memberC"]) {
      f.conv[member] = (await db.query("insert into public.member_conversations(user_id,title,steward_user_id,organization_id) values($1,'Fictional thread',$2,$3) returning id",
        [f.people[member].id, f.people.steward.id, f.org])).rows[0].id;
    }
    const request = (await db.query("insert into public.member_peer_contact_requests(requester_id,recipient_id,chapter_id,status,responded_at) values($1,$2,$3,'accepted',now()) returning id",
      [f.people.memberA.id, f.people.memberB.id, f.chapter])).rows[0].id;
    const [low, high] = [f.people.memberA.id, f.people.memberB.id].sort();
    f.peer = (await db.query("insert into public.member_peer_conversations(chapter_id,user_low,user_high,created_from_request) values($1,$2,$3,$4) returning id",
      [f.chapter, low, high, request])).rows[0].id;
    f.space = randomUUID(); f.thread = randomUUID(); f.staffSpace = randomUUID(); f.staffThread = randomUUID(); f.closedThread = randomUUID();
    await owner("steward");
    await db.query("insert into public.chapter_spaces(id,name) values($1,'Fictional channel')", [f.space]);
    await db.query("insert into public.chapter_spaces(id,name,visibility) values($1,'Fictional staff room','staff')", [f.staffSpace]);
    await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Fictional channel thread'),($3,$4,'Staff thread')", [f.thread, f.space, f.staffThread, f.staffSpace]);
    await db.query("insert into public.chapter_threads(id,space_id,title,status) values($1,$2,'Fictional resolved thread','resolved')", [f.closedThread, f.space]);
    await db.query("insert into public.chapter_workstreams(chapter_id,name,created_by) values ($1,'General',$2) on conflict do nothing", [f.chapter, f.people.steward.id]);
    f.task = (await db.query("insert into public.chapter_tasks(chapter_id,title,created_by,workstream) values($1,'Fictional task',$2,'General') returning id", [f.chapter, f.people.steward.id])).rows[0].id;
    await owner();
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await owner(); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  describe("drafts", () => {
    it("keeps a draft for its writer only, in each kind of place the writer can open", async () => {
      expect((await create("memberA", "steward", f.conv.memberA, "  Hello steward  ")).code).toBe("");
      const peer = (await create("memberA", "peer", f.peer, "Hi B")).value;
      const channel = (await create("memberA", "channel", f.thread, "In the thread")).value;
      expect((await drafts("memberA")).sort()).toEqual([
        `channel:${f.thread}:In the thread`, `peer:${f.peer}:Hi B`, `steward:${f.conv.memberA}:Hello steward`,
      ].sort());
      // The other participants, the steward included, never see it.
      expect(await drafts("memberB")).toEqual([]);
      expect(await drafts("steward")).toEqual([]);
      // A second save replaces the text; an empty field clears it.
      const edited = (await save("memberA", "peer", f.peer, "Hi B, again", "aal2", peer.revision)).value;
      expect(edited.revision).not.toBe(peer.revision);
      expect((await save("memberA", "channel", f.thread, " \n ", "aal2", channel.revision)).value).toEqual({ saved: false });
      expect((await drafts("memberA")).filter((d) => d.startsWith("peer:") || d.startsWith("channel:"))).toEqual([`peer:${f.peer}:Hi B, again`]);
      expect((await remove("memberA", "peer", f.peer, edited.revision)).value).toEqual({ deleted: true });
      expect((await drafts("memberA")).some((d) => d.startsWith("peer:"))).toBe(false);
    });

    it("requires the current revision for every replacement and clear", async () => {
      const empty = await token("memberA", "peer", f.peer);
      const write = (body, revision) => save("memberA", "peer", f.peer, body, "aal2", revision);
      const first = (await write("First", empty)).value;
      const second = (await write("First", first.revision)).value;
      expect(second.revision).toEqual(expect.any(String));
      expect(second.revision).not.toBe(first.revision);
      expect(Date.parse(second.updated_at)).toBeGreaterThanOrEqual(Date.parse(first.updated_at));
      for (const stale of [null, empty, first.revision, randomUUID()]) {
        expect((await write("Delayed", stale)).value).toEqual({ conflict: true });
        expect((await write(" ", stale)).value).toEqual({ conflict: true });
        expect((await remove("memberA", "peer", f.peer, stale)).value).toEqual({ conflict: true });
      }
      expect((await attempt("memberA", "select revision from public.list_member_message_drafts()")).rows)
        .toEqual([{ revision: second.revision }]);
      expect((await remove("memberB", "peer", f.peer, second.revision)).value).toEqual({ conflict: true });
      expect((await remove("memberA", "peer", f.peer, second.revision)).value).toEqual({ deleted: true });
      // Stale after a clear: neither the live revision nor the spent empty revision recreates it.
      expect((await write("Delayed", second.revision)).value).toEqual({ conflict: true });
      expect((await write("Delayed", empty)).value).toEqual({ conflict: true });
      expect(await drafts("memberA")).toEqual([]);
    });

    it("creates a draft only from the exact outstanding empty revision for that organization and place", async () => {
      // No reservation: an explicit null or an invented value never creates.
      expect((await save("memberA", "peer", f.peer, "No start", "aal2", null)).value).toEqual({ conflict: true });
      expect((await save("memberA", "peer", f.peer, "No start", "aal2", randomUUID())).value).toEqual({ conflict: true });
      // The wrong expected organization gets a content-free conflict and issues nothing.
      expect((await begin("memberA", "peer", f.peer, f.otherOrg)).value).toEqual({ conflict: true });
      expect((await begin("memberA", "peer", f.peer, null)).value).toEqual({ conflict: true });
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberA.id])).toBe(0);
      // A second observation shares the one outstanding reservation; it is bound to its place.
      const empty = await token("memberA", "peer", f.peer);
      expect(await token("memberA", "peer", f.peer)).toBe(empty);
      expect((await save("memberA", "steward", f.conv.memberA, "Other place", "aal2", empty)).value).toEqual({ conflict: true });
      expect((await save("memberB", "peer", f.peer, "Other writer", "aal2", empty)).value).toEqual({ conflict: true });
      const created = (await save("memberA", "peer", f.peer, "First words", "aal2", empty)).value;
      expect(created).toMatchObject({ saved: true });
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberA.id])).toBe(0);
      // A live draft blocks a new reservation; the spent one never comes back.
      expect((await begin("memberA", "peer", f.peer)).value).toEqual({ conflict: true });
      expect((await save("memberA", "peer", f.peer, "Replay", "aal2", empty)).value).toEqual({ conflict: true });
      // An outstanding reservation is retired by a blank save or a delete naming it.
      const retired = await token("memberA", "channel", f.thread);
      expect((await save("memberA", "channel", f.thread, "  ", "aal2", retired)).value).toEqual({ saved: false });
      expect((await save("memberA", "channel", f.thread, "After retire", "aal2", retired)).value).toEqual({ conflict: true });
      const cleared = await token("memberA", "steward", f.conv.memberA);
      expect((await remove("memberA", "steward", f.conv.memberA, cleared)).value).toEqual({ deleted: true });
      expect((await save("memberA", "steward", f.conv.memberA, "After delete", "aal2", cleared)).value).toEqual({ conflict: true });
    });

    it("keeps a draft in a conversation from before organizations were recorded, under the writer's organization", async () => {
      const legacy = (await db.query("insert into public.member_conversations(user_id,title,steward_user_id) values($1,'Fictional older thread',$2) returning id, organization_id",
        [f.people.memberC.id, f.people.steward.id])).rows[0];
      expect(legacy.organization_id).toBeNull();
      expect((await create("memberC", "steward", legacy.id, "Older thread words")).code).toBe("");
      expect(await drafts("memberC")).toEqual([`steward:${legacy.id}:Older thread words`]);
      expect((await db.query("select organization_id from private.member_message_drafts where owner_id=$1", [f.people.memberC.id])).rows[0].organization_id).toBe(f.org);
    });

    it("refuses a place the writer cannot open with the same answer as a missing one, before any reservation", async () => {
      const refusal = { code: "22023", message: "conversation unavailable" };
      const cases = [["memberB", "steward", f.conv.memberA], ["memberC", "peer", f.peer], ["memberA", "channel", f.staffThread],
        ["outsider", "channel", f.thread], ["memberA", "steward", randomUUID()], ["memberA", "task", f.task]];
      for (const [name, kind, place] of cases) {
        expect(await begin(name, kind, place), `${name} ${kind}`).toMatchObject(refusal);
        expect(await save(name, kind, place, "Not mine", "aal2", randomUUID()), `${name} ${kind}`).toMatchObject(refusal);
      }
      expect(await count("member_message_draft_starts", "owner_id = any($1::uuid[])", [Object.values(f.people).map((p) => p.id)])).toBe(0);
      expect((await create("steward", "channel", f.staffThread, "Steward can")).code).toBe("");
      expect((await create("steward", "steward", f.conv.memberB, "Covering steward can")).code).toBe("");
    });

    it("follows the send rules: an open chat, an open thread, and a new thread only for those who may start one", async () => {
      const refusal = { code: "22023", message: "conversation unavailable" };
      // A resolved thread takes no posts, so it takes no draft.
      expect(await begin("memberA", "channel", f.closedThread)).toMatchObject(refusal);
      // A channel with no thread yet: the first send starts one, which a member may not do here; staff may.
      expect(await begin("memberA", "channel", f.space)).toMatchObject(refusal);
      expect((await create("steward", "channel", f.space, "New thread")).code).toBe("");
      // A blocked chat is closed for both people: no new draft or reservation, no edit, and the earlier one is no longer listed.
      const before = (await create("memberA", "peer", f.peer, "Before the block")).value;
      await db.query("insert into private.member_peer_blocks(blocker_id,blocked_id) values($1,$2)", [f.people.memberB.id, f.people.memberA.id]);
      expect(await save("memberA", "peer", f.peer, "After the block", "aal2", before.revision)).toMatchObject(refusal);
      expect(await begin("memberB", "peer", f.peer)).toMatchObject(refusal);
      expect((await drafts("memberA")).some((d) => d.startsWith("peer:"))).toBe(false);
      // Clearing needs no access to the place: the writer can still remove their own text.
      expect((await remove("memberA", "peer", f.peer, before.revision)).value).toEqual({ deleted: true });
    });

    it("needs a full session and refuses text over 4000 characters", async () => {
      expect(await begin("memberA", "peer", f.peer, f.org, "aal1")).toMatchObject({ code: "42501" });
      expect(await save("memberA", "peer", f.peer, "x", "aal1", randomUUID())).toMatchObject({ code: "42501" });
      expect(await attempt("memberA", "select * from public.list_member_message_drafts()", [], "aal1")).toMatchObject({ code: "42501" });
      expect(await save("memberA", "peer", f.peer, "x".repeat(4001), "aal2", randomUUID())).toMatchObject({ code: "22023" });
      expect(await create("memberA", "peer", f.peer, "x".repeat(4000))).toMatchObject({ code: "" });
    });

    it("holds at most 500 drafts per person without dropping a live one, reusing only an expired slot", async () => {
      await db.query(`insert into private.member_message_drafts(owner_id,place_kind,place_id,organization_id,body)
        select $1,'peer',gen_random_uuid(),$2,'filler' from generate_series(1,500)`, [f.people.memberC.id, f.org]);
      const request = (await db.query("insert into public.member_peer_contact_requests(requester_id,recipient_id,chapter_id,status,responded_at) values($1,$2,$3,'accepted',now()) returning id",
        [f.people.memberC.id, f.people.memberA.id, f.chapter])).rows[0].id;
      const [low, high] = [f.people.memberC.id, f.people.memberA.id].sort();
      const peer = (await db.query("insert into public.member_peer_conversations(chapter_id,user_low,user_high,created_from_request) values($1,$2,$3,$4) returning id",
        [f.chapter, low, high, request])).rows[0].id;
      const empty = await token("memberC", "peer", peer);
      expect(await save("memberC", "peer", peer, "One too many", "aal2", empty)).toMatchObject({ code: "54000", detail: "draft_limit" });
      expect(await count("member_message_drafts", "owner_id=$1", [f.people.memberC.id])).toBe(500);
      // The refused save rolled back its consumption: the same reservation still works once a slot has expired.
      await db.query("update private.member_message_drafts set updated_at = now() - interval '721 hours' where ctid = (select ctid from private.member_message_drafts where owner_id=$1 and body='filler' limit 1)", [f.people.memberC.id]);
      expect((await save("memberC", "peer", peer, "Fits now", "aal2", empty)).value).toMatchObject({ saved: true });
      expect(await count("member_message_drafts", "owner_id=$1", [f.people.memberC.id])).toBe(500);
      expect(await count("member_message_drafts", "owner_id=$1 and updated_at <= now() - interval '720 hours'", [f.people.memberC.id])).toBe(0);
    });

    // At a person's 500 unused reservations, across all of
    // their organizations, begin retires an expired reservation first, otherwise their oldest
    // unused one, ties by organization, kind and place. It never touches a draft or another
    // person's reservation, and a retired token can no longer save or clear anything.
    // Ported from a lab proof to the real stack.
    const startRows = async (person) => (await db.query(`select organization_id::text o, place_kind k, place_id::text p,
      revision::text r, issued_at from private.member_message_draft_starts where owner_id=$1 order by 1,2,3`, [f.people[person].id])).rows;
    const fill = async (person, n, { org = f.org, kind = "peer", age = "2 days", same = false, at = null } = {}) =>
      (await db.query(`insert into private.member_message_draft_starts(owner_id,place_kind,place_id,organization_id,issued_at)
        select $1,$2,gen_random_uuid(),$3,coalesce($6::timestamptz,clock_timestamp())-$4::interval+(case when $5 then 0 else g end)*interval '1 millisecond'
        from generate_series(1,$7::int) g returning place_id::text p, revision::text r, issued_at`,
      [f.people[person].id, kind, org, age, same, at, n])).rows.sort((a, b) => a.issued_at - b.issued_at);
    const delta = (before, after) => {
      const key = (r) => `${r.o}/${r.k}/${r.p}`;
      const b = new Map(before.map((r) => [key(r), r])), a = new Map(after.map((r) => [key(r), r]));
      return { removed: [...b.keys()].filter((k) => !a.has(k)).map((k) => b.get(k).p),
        added: [...a.keys()].filter((k) => !b.has(k)).map((k) => a.get(k).p),
        changed: [...a.keys()].filter((k) => b.has(k) && b.get(k).r !== a.get(k).r).map((k) => a.get(k).p) };
    };
    const draftRows = async (person) => (await db.query(`select place_kind, place_id::text, revision::text, body from private.member_message_drafts
      where owner_id=$1 order by 1,2`, [f.people[person].id])).rows;

    it("14A: at 500 current reservations begin retires only the person's oldest unused one, never a draft, and answers only the new token", async () => {
      const live = (await create("memberC", "steward", f.conv.memberC, "Kept draft")).value;
      const othersBefore = await fill("memberA", 500, { age: "3 days" });
      const fillers = await fill("memberC", 500, { age: "2 days" });
      const before = await startRows("memberC");
      const drafts0 = await draftRows("memberC");
      const result = await begin("memberC", "channel", f.thread);
      expect(result.code, result.message).toBe("");
      expect(Object.keys(result.value)).toEqual(["empty_revision"]);
      const d = delta(before, await startRows("memberC"));
      expect(d).toEqual({ removed: [fillers[0].p], added: [f.thread], changed: [] });
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberC.id])).toBe(500);
      expect(await draftRows("memberC")).toEqual(drafts0);
      expect((await draftRows("memberC"))[0].revision).toBe(live.revision);
      // Another person's 500 older reservations are untouched.
      expect((await startRows("memberA")).map((r) => r.r).sort()).toEqual(othersBefore.map((r) => r.r).sort());
      // The retired token is dead. Its synthetic place is not one the person can open, so a save with
      // text gets the same refusal as any unknown place; a blank save and a delete get a bare conflict.
      expect(await save("memberC", "peer", fillers[0].p, "Late words", "aal2", fillers[0].r)).toMatchObject({ code: "22023" });
      expect((await save("memberC", "peer", fillers[0].p, "  ", "aal2", fillers[0].r)).value).toEqual({ conflict: true });
      expect((await remove("memberC", "peer", fillers[0].p, fillers[0].r)).value).toEqual({ conflict: true });
      expect(await draftRows("memberC")).toEqual(drafts0);
    });

    it("14A: expired reservations go first, then the oldest unused; the newest and an active draft are never evicted", async () => {
      expect((await create("memberC", "steward", f.conv.memberC, "Active draft")).code).toBe("");
      const valid = await fill("memberC", 497, { age: "2 days" });
      const expired = await fill("memberC", 2, { age: "31 days" });
      const newest = await token("memberC", "channel", f.thread);
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberC.id])).toBe(500);
      const order = [expired[0].p, expired[1].p, valid[0].p, valid[1].p];
      for (const expected of order) {
        const before = await startRows("memberC");
        // A fresh real place each time: a new channel thread the person can post in.
        const thread = randomUUID();
        await owner("steward");
        await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Fictional extra thread')", [thread, f.space]);
        await owner();
        expect((await begin("memberC", "channel", thread)).code).toBe("");
        expect(delta(before, await startRows("memberC")).removed).toEqual([expected]);
      }
      // The newest reservation (recently used) survived four take-backs and still creates its draft.
      expect((await save("memberC", "channel", f.thread, "Newest wins", "aal2", newest)).value).toMatchObject({ saved: true });
      expect((await draftRows("memberC")).map((r) => r.body).sort()).toEqual(["Active draft", "Newest wins"]);
    });

    it("14A: a retry of a held reservation and every refused begin retire nothing", async () => {
      const held = await token("memberC", "channel", f.thread);
      await fill("memberC", 499, { age: "2 days" });
      const before = await startRows("memberC");
      for (let i = 0; i < 3; i++) expect((await begin("memberC", "channel", f.thread)).value).toEqual({ empty_revision: held });
      expect((await begin("memberC", "channel", f.thread, f.otherOrg)).value).toEqual({ conflict: true });
      expect(await begin("memberC", "channel", f.closedThread)).toMatchObject({ code: "22023" });
      expect(await begin("memberC", "steward", f.conv.memberA)).toMatchObject({ code: "22023" });
      expect(await begin("memberC", "channel", f.staffThread)).toMatchObject({ code: "22023" });
      expect(await begin("memberC", "steward", f.conv.memberC, f.org, "aal1")).toMatchObject({ code: "42501" });
      expect(await begin("memberC", "peer", f.peer)).toMatchObject({ code: "22023" });
      expect(await startRows("memberC")).toEqual(before);
    });

    it("14A: ties on issue time retire by organization, then kind, then place; reservations in another organization count", async () => {
      const at = (await db.query("select clock_timestamp()::text v")).rows[0].v;
      await fill("memberC", 245, { kind: "peer", same: true, at });
      await fill("memberC", 5, { kind: "steward", same: true, at });
      await fill("memberC", 245, { org: f.otherOrg, kind: "peer", same: true, at });
      await fill("memberC", 5, { org: f.otherOrg, kind: "channel", same: true, at });
      const all = await startRows("memberC");
      expect(all).toHaveLength(500);
      // Same order as the database's: uuid and text compare the same way for these lower-case keys.
      const expected = [...all].sort((x, y) => (x.o < y.o ? -1 : x.o > y.o ? 1 : x.k < y.k ? -1 : x.k > y.k ? 1 : x.p < y.p ? -1 : x.p > y.p ? 1 : 0)).map((r) => r.p);
      for (let i = 0; i < 4; i++) {
        const before = await startRows("memberC");
        const thread = randomUUID();
        await owner("steward");
        await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Fictional tie thread')", [thread, f.space]);
        await owner();
        expect((await begin("memberC", "channel", thread)).code).toBe("");
        expect(delta(before, await startRows("memberC")).removed).toEqual([expected[i]]);
      }
    });

    it("14A: the first save racing a take-back: whichever lands first wins, and a lost reservation never writes", async () => {
      // Save first: the reservation becomes a draft, so the next begin finds room and retires nothing.
      const first = await token("memberC", "channel", f.thread);
      await db.query("update private.member_message_draft_starts set issued_at = clock_timestamp() - interval '3 days' where revision=$1", [first]);
      await fill("memberC", 499, { age: "2 days" });
      expect((await save("memberC", "channel", f.thread, "Saved first", "aal2", first)).value).toMatchObject({ saved: true });
      const roomy = await startRows("memberC");
      expect((await begin("memberC", "steward", f.conv.memberC)).code).toBe("");
      expect(delta(roomy, await startRows("memberC")).removed).toEqual([]);
      expect((await draftRows("memberC")).map((r) => r.body)).toEqual(["Saved first"]);
      // Take-back first: the oldest reservation is retired, then its save and blank save conflict.
      await db.query("delete from private.member_message_drafts where owner_id=$1", [f.people.memberC.id]);
      await db.query("delete from private.member_message_draft_starts where owner_id=$1", [f.people.memberC.id]);
      const doomed = await token("memberC", "channel", f.thread);
      await db.query("update private.member_message_draft_starts set issued_at = clock_timestamp() - interval '3 days' where revision=$1", [doomed]);
      await fill("memberC", 499, { age: "2 days" });
      expect((await begin("memberC", "steward", f.conv.memberC)).code).toBe("");
      expect((await save("memberC", "channel", f.thread, "Too late", "aal2", doomed)).value).toEqual({ conflict: true });
      expect((await save("memberC", "channel", f.thread, " ", "aal2", doomed)).value).toEqual({ conflict: true });
      expect((await remove("memberC", "channel", f.thread, doomed)).value).toEqual({ conflict: true });
      expect(await draftRows("memberC")).toEqual([]);
      // A new begin on that place issues a new token, never the old one, and it creates.
      const again = await token("memberC", "channel", f.thread);
      expect(again).not.toBe(doomed);
      expect((await save("memberC", "channel", f.thread, "Reviewed and saved", "aal2", again)).value).toMatchObject({ saved: true });
    });

    it("14A: after the purge, a retired or expired token still conflicts and nothing comes back", async () => {
      const kept = await token("memberC", "channel", f.thread);
      const fillers = await fill("memberC", 499, { age: "2 days" });
      await db.query("update private.member_message_draft_starts set issued_at = clock_timestamp() - interval '31 days' where owner_id=$1 and place_id=$2", [f.people.memberC.id, fillers[5].p]);
      expect((await begin("memberC", "steward", f.conv.memberC)).code).toBe("");
      const after = await startRows("memberC");
      expect(after.some((r) => r.p === fillers[5].p)).toBe(false); // the expired one went first
      // Another reservation expires without being retired; the purge removes it physically.
      await db.query("update private.member_message_draft_starts set issued_at = clock_timestamp() - interval '31 days' where owner_id=$1 and place_id=$2", [f.people.memberC.id, fillers[6].p]);
      await db.query("select private.purge_expired_member_message_drafts(200)");
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberC.id])).toBe(499);
      // Replays after the purge: the retired and the purged token both answer a bare conflict.
      for (const filler of [fillers[5], fillers[6]]) {
        expect((await save("memberC", "peer", filler.p, " ", "aal2", filler.r)).value).toEqual({ conflict: true });
        expect((await remove("memberC", "peer", filler.p, filler.r)).value).toEqual({ conflict: true });
      }
      expect(await count("member_message_drafts", "owner_id=$1", [f.people.memberC.id])).toBe(0);
      expect((await save("memberC", "channel", f.thread, "Still mine", "aal2", kept)).value).toMatchObject({ saved: true });
      expect((await draftRows("memberC")).map((r) => r.body)).toEqual(["Still mine"]);
    });

    it("14A: the 30-day edge: a reservation just inside stays valid and is not the first taken; one just past is retired first and conflicts", async () => {
      const inside = await token("memberC", "channel", f.thread);
      await db.query("update private.member_message_draft_starts set issued_at = clock_timestamp() - interval '30 days' + interval '1 minute' where revision=$1", [inside]);
      const fillers = await fill("memberC", 498, { age: "2 days" });
      const pastSteward = await token("memberC", "steward", f.conv.memberC);
      await db.query("update private.member_message_draft_starts set issued_at = clock_timestamp() - interval '30 days' - interval '1 second' where revision=$1", [pastSteward]);
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberC.id])).toBe(500);
      expect((await save("memberC", "steward", f.conv.memberC, "Past the edge", "aal2", pastSteward)).value).toEqual({ conflict: true });
      const thread = randomUUID();
      await owner("steward");
      await db.query("insert into public.chapter_threads(id,space_id,title) values($1,$2,'Fictional edge thread')", [thread, f.space]);
      await owner();
      const before = await startRows("memberC");
      expect((await begin("memberC", "channel", thread)).code).toBe("");
      expect(delta(before, await startRows("memberC")).removed).toEqual([f.conv.memberC]);
      // The reservation just inside 30 days is the oldest current one, so it would be taken next; until then it saves.
      expect((await save("memberC", "channel", f.thread, "Inside the edge", "aal2", inside)).value).toMatchObject({ saved: true });
      expect(fillers).toHaveLength(498);
    });

    it("refuses every new function in a PIN-limited session, as every message action does", async () => {
      await db.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [f.people.memberA.session, f.people.memberA.id]);
      for (const sql of [
        `select public.begin_member_message_draft('peer','${f.peer}','${f.org}') v`,
        `select public.save_member_message_draft('peer','${f.peer}','Words',null) v`,
        `select public.delete_member_message_draft('peer','${f.peer}',null) v`,
        "select count(*) v from public.list_member_message_drafts()",
        `select public.update_scheduled_member_message('${randomUUID()}','Words',now() + interval '2 hours') v`,
        "select count(*) v from public.list_member_sent_messages()",
        `select public.get_my_sent_peer_message('${f.peer}','${randomUUID()}') v`,
        "select public.get_member_data_export() v",
      ]) {
        expect(await attempt("memberA", sql), sql).toMatchObject({ code: "42501", message: "step-up required" });
      }
    });

    it("hides drafts past 720 hours, refuses their stale revisions, and deletes them in the every-minute messaging task", async () => {
      const old = (await create("memberA", "peer", f.peer, "Old words")).value;
      expect((await create("memberA", "steward", f.conv.memberA, "Fresh words")).code).toBe("");
      const unspent = await token("memberA", "channel", f.thread);
      await db.query("update private.member_message_drafts set updated_at = now() - interval '721 hours' where owner_id=$1 and place_kind='peer'", [f.people.memberA.id]);
      await db.query("update private.member_message_draft_starts set issued_at = now() - interval '31 days' where owner_id=$1", [f.people.memberA.id]);
      expect(await drafts("memberA")).toEqual([`steward:${f.conv.memberA}:Fresh words`]);
      // Stale after expiry: the expired revision and the expired reservation conflict and recreate nothing.
      expect((await save("memberA", "peer", f.peer, "Revive", "aal2", old.revision)).value).toEqual({ conflict: true });
      expect((await remove("memberA", "peer", f.peer, old.revision)).value).toEqual({ conflict: true });
      expect((await save("memberA", "channel", f.thread, "Late start", "aal2", unspent)).value).toEqual({ conflict: true });
      // An expired draft does not block a new reservation; its fresh first save replaces the expired row.
      const fresh = (await create("memberA", "peer", f.peer, "New words")).value;
      expect(fresh).toMatchObject({ saved: true });
      expect(fresh.revision).not.toBe(old.revision);
      await db.query("update private.member_message_drafts set updated_at = now() - interval '721 hours' where owner_id=$1 and place_kind='peer'", [f.people.memberA.id]);
      await db.query("select private.run_minute_cron_task('member-messaging-dispatch')");
      const left = (await db.query("select place_kind from private.member_message_drafts where owner_id=$1 order by 1", [f.people.memberA.id])).rows.map((r) => r.place_kind);
      expect(left).toEqual(["steward"]);
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberA.id])).toBe(0);
    });

    it("keeps the minute's sends when the draft purge is cancelled or fails (r1 P1)", async () => {
      // A message due now, so this minute's dispatch sends it before the purge runs.
      const due = (await db.query(`insert into public.member_scheduled_messages(actor_id,conversation_id,recipient_id,sender_kind,body,scheduled_for)
        values ($1,$2,$1,'member','Due words',now() - interval '1 minute') returning id`, [f.people.memberA.id, f.conv.memberA])).rows[0].id;
      for (const [sqlstate, label] of [["57014", "cancel"], ["XX000", "failure"]]) {
        await db.query("savepoint purge_case");
        await db.query(`create or replace function private.purge_expired_member_message_drafts(p_limit integer default 200) returns integer
          language plpgsql set search_path = '' as $f$ begin raise exception 'proof ${label}' using errcode = '${sqlstate}'; end $f$`);
        await db.query("select private.run_minute_cron_task('member-messaging-dispatch')");
        const row = (await db.query("select status, sent_message_id is not null as delivered from public.member_scheduled_messages where id=$1", [due])).rows[0];
        expect(row, label).toEqual({ status: "sent", delivered: true });
        await db.query("rollback to savepoint purge_case");
      }
    });

    it("exports only live drafts, six fields each, with no revision, reservation or starts domain (18A)", async () => {
      const current = (await create("memberA", "peer", f.peer, "Exported words")).value;
      const exact = (await create("memberA", "steward", f.conv.memberA, "Exactly thirty days")).value;
      const overdue = (await create("memberA", "channel", f.thread, "Overdue, not purged")).value;
      // The export reads as of its transaction's now(), its generatedAt; this fixture transaction fixes it.
      await db.query("update private.member_message_drafts set updated_at = now() - interval '720 hours' where owner_id=$1 and place_kind='steward'", [f.people.memberA.id]);
      await db.query("update private.member_message_drafts set updated_at = now() - interval '721 hours' where owner_id=$1 and place_kind='channel'", [f.people.memberA.id]);
      // An expired draft does not block a reservation: this one stays outstanding.
      const outstanding = await token("memberA", "steward", f.conv.memberA);
      expect(await count("member_message_drafts", "owner_id=$1", [f.people.memberA.id])).toBe(3);
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberA.id])).toBe(1);
      const result = await attempt("memberA", "select public.get_member_data_export() v");
      expect(result.code, result.message).toBe("");
      const document = result.value;
      expect(document.additionalDomains.member_message_drafts).toEqual([{
        place_kind: "peer", place_id: f.peer, organization_id: f.org, body: "Exported words",
        created_at: expect.any(String), updated_at: expect.any(String),
      }]);
      for (const row of document.additionalDomains.member_message_drafts) expect(Object.keys(row).sort()).toEqual(SIX);
      expect(Object.keys(document.additionalDomains).filter((key) => /draft_start|reservation|empty_revision/.test(key))).toEqual([]);
      const text = JSON.stringify(document);
      for (const secret of [current.revision, exact.revision, overdue.revision, outstanding]) expect(text.includes(secret)).toBe(false);
      for (const body of ["Exactly thirty days", "Overdue, not purged"]) expect(text.includes(body)).toBe(false);
      // One microsecond inside the cutoff is still exported, in organization, kind and place order.
      await db.query("update private.member_message_drafts set updated_at = now() - interval '720 hours' + interval '1 microsecond' where owner_id=$1 and place_kind='steward'", [f.people.memberA.id]);
      const inside = (await attempt("memberA", "select public.get_member_data_export() v")).value.additionalDomains.member_message_drafts;
      expect(inside.map((row) => `${row.place_kind}:${row.body}`)).toEqual(["peer:Exported words", "steward:Exactly thirty days"]);
      // Nothing was purged to get there, and no one else's export carries these drafts.
      expect(await count("member_message_drafts", "owner_id=$1", [f.people.memberA.id])).toBe(3);
      expect((await attempt("memberB", "select public.get_member_data_export() v")).value.additionalDomains.member_message_drafts).toEqual([]);
    });

    it("records both tables in the lifecycle manifest: drafts exported, reservations excluded, both deleted with the account", async () => {
      const rows = (await db.query(`select table_name, delete_disposition, export_disposition from private.account_lifecycle_manifest
        where schema_name='private' and table_name in ('member_message_drafts','member_message_draft_starts') order by table_name`)).rows;
      expect(rows).toEqual([
        { table_name: "member_message_draft_starts", delete_disposition: "cascade", export_disposition: "excluded_with_reason" },
        { table_name: "member_message_drafts", delete_disposition: "cascade", export_disposition: "included" },
      ]);
    });

    it("deletes a person's drafts and reservations with their account, and leaves everyone else's", async () => {
      expect((await create("memberC", "steward", f.conv.memberC, "Mine")).code).toBe("");
      await token("memberC", "channel", f.thread);
      expect((await create("memberA", "steward", f.conv.memberA, "Neighbour")).code).toBe("");
      const neighbourStart = await token("memberA", "channel", f.thread);
      await db.query("delete from auth.users where id=$1", [f.people.memberC.id]);
      expect(await count("member_message_drafts", "owner_id=$1", [f.people.memberC.id])).toBe(0);
      expect(await count("member_message_draft_starts", "owner_id=$1", [f.people.memberC.id])).toBe(0);
      expect(await drafts("memberA")).toEqual([`steward:${f.conv.memberA}:Neighbour`]);
      expect(await token("memberA", "channel", f.thread)).toBe(neighbourStart);
    });

    it("deletes an organization's drafts and reservations with the organization, and leaves a neighbouring organization's", async () => {
      // A bare fictional organization that can be deleted, as other lifecycle proofs use. Its rows are
      // placed directly (no place of its own exists); the neighbours' rows come from the real writers.
      const gone = randomUUID();
      await db.query("insert into public.organizations(id,slug,name) values($1,$2,$2)", [gone, `drafts-gone-${gone}`]);
      await db.query("insert into private.member_message_drafts(owner_id,place_kind,place_id,organization_id,body) values($1,'peer',$2,$3,'In the closed organization')",
        [f.people.memberA.id, f.peer, gone]);
      await db.query("insert into private.member_message_draft_starts(owner_id,place_kind,place_id,organization_id) values($1,'channel',$2,$3)",
        [f.people.memberA.id, f.thread, gone]);
      await db.query("insert into private.member_message_drafts(owner_id,place_kind,place_id,organization_id,body) values($1,'channel',$2,$3,'Elsewhere')",
        [f.people.outsider.id, f.thread, f.otherOrg]);
      const kept = (await create("memberA", "peer", f.peer, "Same place, live organization")).value;
      const keptStart = await token("memberA", "channel", f.thread);
      await db.query("delete from public.organizations where id=$1", [gone]);
      expect(await count("member_message_drafts", "organization_id=$1", [gone])).toBe(0);
      expect(await count("member_message_draft_starts", "organization_id=$1", [gone])).toBe(0);
      expect((await db.query("select revision from private.member_message_drafts where owner_id=$1 and organization_id=$2", [f.people.memberA.id, f.org])).rows)
        .toEqual([{ revision: kept.revision }]);
      expect(await token("memberA", "channel", f.thread)).toBe(keptStart);
      expect(await count("member_message_drafts", "organization_id=$1", [f.otherOrg])).toBe(1);
    });

    it("gives clients no direct access to either table", async () => {
      expect(await attempt("memberA", "select count(*) v from private.member_message_drafts")).toMatchObject({ code: "42501" });
      expect(await attempt("memberA", "select count(*) v from private.member_message_draft_starts")).toMatchObject({ code: "42501" });
    });
  });

  describe("changing a scheduled message", () => {
    const schedule = (name, conversation, body, minutes = 60) => attempt(name,
      "select (public.schedule_member_message($1,$2,now() + make_interval(mins => $3))->>'id')::uuid v", [conversation, body, minutes]);
    const change = (name, id, body, minutes = 120) => attempt(name,
      "select public.update_scheduled_member_message($1,$2,now() + make_interval(mins => $3)) v", [id, body, minutes]);
    const row = async (id) => (await db.query("select body, status, scheduled_for > now() + interval '100 minutes' as later from public.member_scheduled_messages where id=$1", [id])).rows[0];

    it("changes the time and text of the caller's own pending message", async () => {
      const id = (await schedule("memberA", f.conv.memberA, "First words")).value;
      const result = await change("memberA", id, "  Better words ");
      expect(result.code).toBe("");
      expect(result.value).toMatchObject({ id, status: "pending" });
      expect(await row(id)).toEqual({ body: "Better words", status: "pending", later: true });
    });

    it("refuses someone else's message, a cancelled or sent one, and the same limits as scheduling", async () => {
      const id = (await schedule("memberA", f.conv.memberA, "Mine")).value;
      expect(await change("memberB", id, "Theirs")).toMatchObject({ code: "22023", message: "scheduled message unavailable" });
      expect(await change("steward", id, "Theirs")).toMatchObject({ code: "22023", message: "scheduled message unavailable" });
      expect(await change("memberA", id, "Too soon", -5)).toMatchObject({ code: "22023", message: "invalid schedule time" });
      expect(await change("memberA", id, "Too late", 60 * 24 * 367)).toMatchObject({ code: "22023", message: "invalid schedule time" });
      expect(await change("memberA", id, "   ")).toMatchObject({ code: "22023" });
      expect(await change("memberA", id, "x".repeat(4001))).toMatchObject({ code: "22023" });
      expect(await attempt("memberA", "select public.update_scheduled_member_message($1,'No session',now() + interval '2 hours') v", [id], "aal1")).toMatchObject({ code: "42501" });
      expect((await attempt("memberA", "select public.cancel_scheduled_member_message($1) v", [id])).code).toBe("");
      expect(await change("memberA", id, "After cancel")).toMatchObject({ code: "22023", message: "scheduled message unavailable" });
      const sentId = (await schedule("memberA", f.conv.memberA, "Will send")).value;
      await db.query("update public.member_scheduled_messages set status='failed', dispatched_at=now(), failure_reason='dispatch-error' where id=$1", [sentId]);
      expect(await change("memberA", sentId, "Too late now")).toMatchObject({ code: "22023", message: "scheduled message unavailable" });
      // #14001: a message the minute task actually dispatched refuses an edit;
      // the scheduled row and the delivered message keep their words.
      const due = (await db.query(`insert into public.member_scheduled_messages(actor_id,conversation_id,recipient_id,sender_kind,body,scheduled_for)
        values ($1,$2,$1,'member','Dispatched words',now() - interval '1 minute') returning id`, [f.people.memberA.id, f.conv.memberA])).rows[0].id;
      await db.query("select private.run_minute_cron_task('member-messaging-dispatch')");
      const dispatched = (await db.query("select status, body, sent_message_id from public.member_scheduled_messages where id=$1", [due])).rows[0];
      expect(dispatched).toMatchObject({ status: "sent", body: "Dispatched words" });
      expect(dispatched.sent_message_id).toBeTruthy();
      expect(await change("memberA", due, "Changed after sending")).toMatchObject({ code: "22023", message: "scheduled message unavailable" });
      expect((await db.query("select status, body from public.member_scheduled_messages where id=$1", [due])).rows[0]).toEqual({ status: "sent", body: "Dispatched words" });
      expect((await db.query("select body from public.member_messages where id=$1", [dispatched.sent_message_id])).rows[0].body).toBe("Dispatched words");
    });

    it("lets a steward change their own scheduled reply", async () => {
      const id = (await schedule("steward", f.conv.memberA, "Steward reply")).value;
      expect((await change("steward", id, "Steward reply, changed")).code).toBe("");
      expect((await row(id)).body).toBe("Steward reply, changed");
    });
  });

  describe("the Sent list", () => {
    beforeEach(async () => {
      const at = (mins) => `now() - interval '${mins} minutes'`;
      // The sender is stamped from the session, as in the app.
      const message = async (sender, conversation, user, kind, body, mins, redacted = false) => {
        await owner(sender);
        await db.query(redacted
          ? `insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body,created_at,redacted_at,redaction_reason,body_sha256,original_length)
             values ($1,$2,$3,'Fictional','',${at(mins)},now(),'sender_removed',repeat('0',64),5)`
          : `insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body,created_at) values ($1,$2,$3,'Fictional',$4,${at(mins)})`,
        redacted ? [conversation, user, kind] : [conversation, user, kind, body]);
        await owner();
      };
      await message("memberA", f.conv.memberA, f.people.memberA.id, "member", "Steward note\nsecond line", 50);
      await message("steward", f.conv.memberA, f.people.memberA.id, "steward", "Steward reply", 49);
      await message("memberB", f.conv.memberB, f.people.memberB.id, "member", "B to steward", 48);
      await message("memberA", f.conv.memberA, f.people.memberA.id, "member", "", 47, true);
      const scheduled = (await db.query(`insert into public.member_scheduled_messages(actor_id,conversation_id,recipient_id,sender_kind,body,scheduled_for,status)
        values ($1,$2,$1,'member','Scheduled words',now() - interval '40 minutes','pending') returning id`, [f.people.memberA.id, f.conv.memberA])).rows[0].id;
      const delivered = (await db.query(`insert into public.member_messages(conversation_id,user_id,sender_kind,sender_name,body,scheduled_message_id,created_at)
        values ($1,$2,'member','A','Scheduled words',$3,${at(40)}) returning id`, [f.conv.memberA, f.people.memberA.id, scheduled])).rows[0].id;
      await db.query("update public.member_scheduled_messages set status='sent', sent_message_id=$2, dispatched_at=now() where id=$1", [scheduled, delivered]);
      await db.query(`insert into public.member_peer_messages(conversation_id,sender_id,body,created_at) values ($1,$2,'Peer words',${at(30)}),($1,$3,'Peer reply',${at(29)})`,
        [f.peer, f.people.memberA.id, f.people.memberB.id]);
      await owner("memberA");
      await db.query(`insert into public.chapter_thread_posts(thread_id,body,created_at,deleted_at) values ($1,'Channel words',${at(20)},null),($1,'Removed post',${at(19)},now())`, [f.thread]);
      await owner();
      await db.query(`insert into public.chapter_task_messages(task_id,chapter_id,sender_id,recipient_id,body,created_at) values ($1,$2,$3,$4,'Task words',${at(10)})`,
        [f.task, f.chapter, f.people.memberA.id, f.people.steward.id]);
    });

    it("lists what the caller sent, newest first, with where each opens", async () => {
      const rows = await sent("memberA");
      expect(rows.map((r) => [r.source_kind, r.place_id, r.place_title, r.preview])).toEqual([
        ["task", f.task, "Fictional task", "Task words"],
        ["channel", f.thread, "Fictional channel thread", "Channel words"],
        ["peer", f.peer, "Fictional memberB", "Peer words"],
        ["steward", f.conv.memberA, "Fictional thread", "Scheduled words"],
        ["steward", f.conv.memberA, "Fictional thread", "Steward note"],
      ]);
      expect((await sent("memberB")).map((r) => r.preview)).toEqual(["Peer reply", "B to steward"]);
      expect((await sent("steward")).map((r) => r.preview)).toEqual(["Steward reply"]);
    });

    it("pages by the last row's time and id", async () => {
      const first = await sent("memberA", [null, null], 2);
      expect(first.map((r) => r.preview)).toEqual(["Task words", "Channel words"]);
      const last = first[1];
      const at = (await db.query("select created_at from public.chapter_thread_posts where id=$1", [last.message_id])).rows[0].created_at;
      expect((await sent("memberA", [at, last.message_id], 2)).map((r) => r.preview)).toEqual(["Peer words", "Scheduled words"]);
      expect(await attempt("memberA", "select * from public.list_member_sent_messages(now(), null, 10)")).toMatchObject({ code: "22023" });
    });

    it("drops a place the caller can no longer open", async () => {
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [f.people.memberA.id, f.otherChapter]);
      const kinds = (await sent("memberA")).map((r) => r.source_kind);
      expect(kinds).not.toContain("channel");
      expect(kinds).not.toContain("task");
    });

    // #14001: the profile keeps its chapter, but the task title follows the
    // restrictive task read: no task row while the chapter membership or the
    // organization membership is revoked or the organization is suspended, and
    // the row returns when access is restored. Other branches are unchanged.
    it("hides task rows while the caller's chapter or organization access lapses, with the profile unchanged", async () => {
      const kinds = async () => (await sent("memberA")).map((r) => r.source_kind);
      const full = await kinds();
      expect(full).toContain("task");
      const lapses = [
        ["chapter membership", "update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2",
          "update public.member_chapter_memberships set status='active', revoked_at=null where user_id=$1 and chapter_id=$2", [f.people.memberA.id, f.chapter]],
        ["organization membership", "update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1 and organization_id=$2",
          "update public.organization_memberships set status='active', revoked_at=null where user_id=$1 and organization_id=$2", [f.people.memberA.id, f.org]],
        ["organization", "update public.organizations set status='suspended' where id=$1",
          "update public.organizations set status='active' where id=$1", [f.org]],
      ];
      for (const [what, lapse, restore, args] of lapses) {
        await db.query(lapse, args);
        expect((await db.query("select chapter_id from public.member_profiles where id=$1", [f.people.memberA.id])).rows[0].chapter_id, what).toBe(f.chapter);
        const during = await sent("memberA");
        expect(during.map((r) => r.source_kind), what).not.toContain("task");
        expect(during.map((r) => r.place_title), what).not.toContain("Fictional task");
        expect(during.some((r) => r.source_kind === "peer"), what).toBe(true);
        await db.query(restore, args);
        expect(await kinds(), what).toEqual(full);
      }
    });
  });

  describe("the exact Sent peer message", () => {
    const MISS = { available: false };
    const open = (name, conversation, message, aal) => attempt(name, "select public.get_my_sent_peer_message($1,$2) v", [conversation, message], aal);
    const say = async (conversation, sender, body, age = "1 minute") => (await db.query(
      "insert into public.member_peer_messages(conversation_id,sender_id,body,created_at) values($1,$2,$3,now()-$4::interval) returning id",
      [conversation, f.people[sender]?.id ?? sender, body, age])).rows[0].id;
    const chat = async (a, b, chapter = f.chapter) => {
      const request = (await db.query("insert into public.member_peer_contact_requests(requester_id,recipient_id,chapter_id,status,responded_at) values($1,$2,$3,'accepted',now()) returning id",
        [a, b, chapter])).rows[0].id;
      const [low, high] = [a, b].sort();
      return (await db.query("insert into public.member_peer_conversations(chapter_id,user_low,user_high,created_from_request) values($1,$2,$3,$4) returning id",
        [chapter, low, high, request])).rows[0].id;
    };
    const peerList = async (name) => (await attempt(name, "select public.list_reward_peer_contact() v")).value.conversations;
    const sentIds = async (name) => (await sent(name, [null, null], 100)).map((row) => row.message_id);
    // Every row and version of the two peer tables and the blocks: a read mark, an
    // unread change, a delete or any other write would move it.
    const fingerprint = async () => (await db.query(`select
      (select md5(coalesce(string_agg(m.id::text||':'||coalesce(m.read_at::text,'-')||':'||m.xmin::text, ',' order by m.id), '')) from public.member_peer_messages m) messages,
      (select md5(coalesce(string_agg(c.id::text||':'||c.updated_at::text||':'||c.xmin::text, ',' order by c.id), '')) from public.member_peer_conversations c) chats,
      (select count(*)::int from private.member_peer_blocks) blocks`)).rows[0];

    it("opens the caller's own message past a chat's newest 100 and past the newest 50 chats, and writes nothing", async () => {
      const target = await say(f.peer, "memberA", "Fictional exact words", "10 days");
      const reply = await say(f.peer, "memberB", "Fictional reply words", "9 days");
      for (let i = 0; i < 110; i++) await say(f.peer, i % 2 ? "memberA" : "memberB", `Fictional filler ${i}`, `${7200 - i} minutes`);
      for (let i = 0; i < 51; i++) {
        const someone = randomUUID();
        await db.query("insert into auth.users(id,email) values($1,$2)", [someone, `${someone}@example.invalid`]);
        await say(await chat(f.people.memberA.id, someone), "memberA", `Fictional hello ${i}`);
      }
      // In the newest 50 chats, but the target is past the chat's newest 100 messages.
      await db.query("update public.member_peer_conversations set updated_at = now() + interval '1 minute' where id = $1", [f.peer]);
      const listed = (await peerList("memberA")).find((c) => c.id === f.peer);
      expect(listed.messages).toHaveLength(100);
      expect(listed.messages.some((m) => m.id === target || m.id === reply)).toBe(false);
      let before = await fingerprint();
      const first = await open("memberA", f.peer, target);
      expect(first.value).toEqual({ available: true, id: f.peer, peerName: listed.peerName, peerInitials: listed.peerInitials, state: "open",
        message: { id: target, body: "Fictional exact words", createdAt: expect.any(String), sentByMe: true } });
      for (const absent of [f.people.memberB.id, reply, "Fictional reply words", "Fictional filler"]) expect(JSON.stringify(first.value)).not.toContain(absent);
      expect(await fingerprint()).toEqual(before);
      // Past the newest 50 chats as well.
      await db.query("update public.member_peer_conversations set updated_at = now() - interval '30 days' where id = $1", [f.peer]);
      const chats = await peerList("memberA");
      expect(chats).toHaveLength(50);
      expect(chats.some((c) => c.id === f.peer)).toBe(false);
      before = await fingerprint();
      expect((await open("memberA", f.peer, target)).value).toMatchObject({ available: true, id: f.peer, message: { id: target, sentByMe: true } });
      expect(await fingerprint()).toEqual(before);
      // An in-window own message reads exactly as the chat list shows it.
      const recent = listed.messages.find((m) => m.sentByMe);
      expect((await open("memberA", f.peer, recent.id)).value.message).toEqual({ id: recent.id, body: recent.body, createdAt: recent.createdAt, sentByMe: true });
    }, 120000);

    it("answers every miss the same in open, blocked and closed chats, and opens a message only for its sender", async () => {
      const mine = await say(f.peer, "memberA", "Fictional mine");
      const theirs = await say(f.peer, "memberB", "Fictional theirs");
      const other = await chat(f.people.memberA.id, f.people.memberC.id);
      const elsewhere = await say(other, "memberA", "Fictional elsewhere");
      const misses = [["memberA", f.peer, theirs], ["memberA", f.peer, elsewhere], ["memberA", other, mine], ["memberA", f.peer, randomUUID()],
        ["memberA", randomUUID(), mine], ["memberA", null, null], ["memberB", f.peer, mine], ["memberC", f.peer, mine], ["steward", f.peer, mine],
        ["outsider", f.peer, mine], ["memberC", other, elsewhere]];
      const round = async (stateA, stateB) => {
        const before = await fingerprint();
        for (const [name, conversation, message] of misses) {
          const answer = await open(name, conversation, message);
          expect(answer.code, `${name} miss`).toBe("");
          expect(answer.value, `${name} miss`).toEqual(MISS);
        }
        expect((await open("memberA", f.peer, mine)).value).toMatchObject({ available: true, state: stateA, message: { id: mine } });
        expect((await open("memberB", f.peer, theirs)).value).toMatchObject({ available: true, state: stateB, message: { id: theirs } });
        expect(await fingerprint()).toEqual(before);
      };
      await round("open", "open");
      await db.query("insert into private.member_peer_blocks(blocker_id,blocked_id) values($1,$2)", [f.people.memberA.id, f.people.memberB.id]);
      await round("blocked_by_viewer", "closed");
      await db.query("delete from private.member_peer_blocks where blocker_id=$1", [f.people.memberA.id]);
      await db.query("insert into private.member_peer_blocks(blocker_id,blocked_id) values($1,$2)", [f.people.memberB.id, f.people.memberA.id]);
      await round("closed", "blocked_by_viewer");
    }, 60000);

    it("follows the Sent list across organizations: a chat in another organization's chapter still opens with the chat list's state", async () => {
      const away = await chat(f.people.memberA.id, f.people.outsider.id, f.otherChapter);
      const mine = await say(away, "memberA", "Fictional away words");
      const answer = (await open("memberA", away, mine)).value;
      const listed = (await peerList("memberA")).find((c) => c.id === away);
      expect(answer).toMatchObject({ available: true, id: away, state: listed.state, message: { id: mine } });
      expect(await sentIds("memberA")).toContain(mine);
      expect((await open("outsider", away, mine)).value).toEqual(MISS);
    });

    it("loses the message with the other person's account, as the Sent list and the chat list do", async () => {
      const other = await chat(f.people.memberA.id, f.people.memberC.id);
      const mine = await say(other, "memberA", "Fictional before the deletion");
      expect((await open("memberA", other, mine)).value.available).toBe(true);
      await db.query("delete from auth.users where id = $1", [f.people.memberC.id]);
      expect((await open("memberA", other, mine)).value).toEqual(MISS);
      expect(await sentIds("memberA")).not.toContain(mine);
      expect((await peerList("memberA")).some((c) => c.id === other)).toBe(false);
    });

    it("needs MFA and a signed-in person, runs only for authenticated callers, and leaves both tables closed to clients", async () => {
      const mine = await say(f.peer, "memberA", "Fictional guarded words");
      expect(await open("memberA", f.peer, mine, "aal1")).toMatchObject({ code: "42501" });
      const grants = (await db.query(`select has_function_privilege('anon','public.get_my_sent_peer_message(uuid,uuid)','execute') anon,
        has_function_privilege('authenticated','public.get_my_sent_peer_message(uuid,uuid)','execute') member,
        has_function_privilege('service_role','public.get_my_sent_peer_message(uuid,uuid)','execute') service`)).rows[0];
      expect(grants).toEqual({ anon: false, member: true, service: false });
      for (const table of ["member_peer_messages", "member_peer_conversations"]) {
        expect(await attempt("memberA", `select count(*) v from public.${table}`), table).toMatchObject({ code: "42501" });
      }
    });
  });
});
