// @vitest-environment node
// #15919 and the second step of #15863. Rule: any staff
// role of the CHANNEL's chapter removes a post there with a written reason; a
// member removes their own; what was written in a staff role stays; everybody
// who reads a post can report it, and nobody learns who did; in a case
// conversation only staff remove, and only private information.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { filesStandingOn } from "./helpers/files-standing-on.js";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql, migrationFiles, stripComments } from "./helpers/migration.js";
import { schemaDigest } from "./helpers/schema-digest.js";

const FRAGMENT = "channel_posts_removed_reported_and_posting_rules";
const undoOf = (name) => readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8");
const inTransaction = (sql) => sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, "");
// Every later file that replaces a function this one made or replaced, and what replaces one of that file's in turn.
// Read from the files, so that a new one is found without a list.
const madeBy = (sql) => [...stripComments(sql).matchAll(/\bcreate\s+(?:or\s+replace\s+)?function\s+([\w.]+)\s*\(/giu)].map((match) => match[1].toLowerCase());
function filesReplacing(name, found = new Set()) {
  const functions = madeBy(migrationFiles().find((entry) => entry.name === name).sql);
  for (const later of migrationFiles()) {
    if (later.name <= name || found.has(later.name) || !madeBy(later.sql).some((made) => functions.includes(made))) continue;
    found.add(later.name);
    filesReplacing(later.name, found);
  }
  return [...found];
}

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
// On a connection and a transaction of its own, before the fictional union below
// exists: a table with checks still to run cannot be altered.
live("the file for channel posts and posting rules", () => {
  let db;
  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "channel-post-undo-proof" });
    await db.connect(); await db.query("begin");
  });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("comes off and goes on again: the undo and a second apply leave the schema as it was", async () => {
    const name = findMigrationName(FRAGMENT);
    const undo = inTransaction(undoOf(name));
    const takeOff = async (files) => { for (const file of files) await db.query(inTransaction(undoOf(file))); };
    // The channel reminders ask the posting rule, so this undo refuses until the files that ask it are off, newest first,
    // each after what stands on it. A file found only for a schema-wide statement (20261221067247) does not ask it.
    const RULE = "private.channel_posting_refusal";
    const askers = laterMigrationsNaming(name, [RULE]).filter(({ hits }) => hits.includes(RULE)).map((entry) => entry.name);
    const found = new Set(askers);
    // A set gives what is added while it is read, so this follows the files on the files too.
    for (const file of found) for (const above of filesStandingOn(file)) found.add(above);
    const asking = [...found].sort().reverse();
    const standing = [...new Set([...asking, ...filesReplacing(name)])].sort().reverse();
    expect(asking.length).toBeGreaterThan(0);
    expect(standing.length).toBeGreaterThan(asking.length);
    await db.query("savepoint standing");
    await expect(db.query(undo)).rejects.toMatchObject({ code: "55000", message: expect.stringMatching(/^the posting rule is still asked by .*private\.dispatch_due_here_reminders\(.*; undo what stands on it first$/u) });
    await db.query("rollback to savepoint standing");
    // Without them it names a function that a file still on has replaced.
    await takeOff(asking);
    const refused = await db.query(undo).then(() => null, (error) => error);
    expect(refused).toMatchObject({ code: "55000", message: expect.stringMatching(/^unreviewed predecessor: (?:public|private)\.\w+\(/u) });
    const replaced = refused.message.match(/: ([\w.]+)\(/u)[1];
    expect(standing.filter((file) => !asking.includes(file) && madeBy(loadMigrationSql(file)).includes(replaced)), refused.message).not.toEqual([]);
    await db.query("rollback to savepoint standing");

    await takeOff(standing);
    const after = await schemaDigest(db);
    await db.query(undo);
    const undone = await schemaDigest(db);
    expect(undone.functions).not.toBe(after.functions);
    expect(undone.columns).not.toBe(after.columns);
    const started = performance.now();
    await db.query(inTransaction(loadMigrationSql(FRAGMENT)));
    // Its tables stay locked from the first ALTER to the end: never longer than all of it.
    const took = Math.round(performance.now() - started);
    process.stdout.write(`DB APPLY TIME ${FRAGMENT}: the whole second apply took ${took} ms\n`);
    expect(took).toBeLessThan(12000);
    const again = await schemaDigest(db);
    // Named, because CI shows only the first line of a failure.
    expect(Object.keys(after).filter((kind) => again[kind] !== after[kind]).join(", ")).toBe("");
  }, 120000);
});

live("channel posts are removed, reported and refused by the channel's own chapter on an owned disposable database", () => {
  let db;
  const org = randomUUID(), other = randomUUID();
  const cedar = `post-cedar-${org}`, birch = `post-birch-${org}`, maple = `post-maple-${org}`;
  const users = {}, spaces = {}, threads = {};
  const WORDS = "Jordan lives at 14 Elm Street", WORDS_ES = "Jordan vive en la calle Elm 14";
  const GONE = "This post was removed.", GONE_ES = "Esta publicación fue eliminada.";
  const REASON = "Gives away a private address";
  // Everybody is a member of Cedar; `home` is where a role is held.
  const STAFF = {
    steward: [cedar, "steward"], unitSteward: [cedar, "steward"], coordinator: [cedar, "coordinator"], advisor: [cedar, "advisor"], admin: [cedar, "admin"], president: [cedar, "vp"],
  };
  const claims = (user, aal = "aal2") => db.query("select set_config('request.jwt.claims',$1,true)", [user ? JSON.stringify({ sub: user.id, session_id: user.session, role: "authenticated", aal }) : "{}"]);
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];

  async function person(name, places, open = places[0][1]) {
    const user = users[name] = { id: randomUUID(), session: randomUUID() };
    await db.query("insert into auth.users(id,email) values($1,$2)", [user.id, `${user.id}@example.invalid`]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [user.session, user.id]);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), user.id]);
    for (const [home, chapter] of places) {
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active') on conflict do nothing", [home, user.id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [user.id, chapter]);
    }
    await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [user.id, open, `Fictional ${name}`]);
  }
  async function hat(name, role, chapter) {
    await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3) on conflict do nothing", [users[name].id, role, chapter]);
    await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [users[name].id, role, chapter]);
  }
  const organizationRole = (name, role) => db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,$3)", [org, users[name].id, role]);
  const open = (name, chapter) => db.query("update public.member_profiles set chapter_id=$2 where id=$1", [users[name].id, chapter]);

  // Runs one statement as a signed-in person; the error, if any, is the answer.
  async function as(name, sql, args = [], aal) {
    await db.query("savepoint acting");
    try {
      await claims(users[name], aal);
      await db.query("set local role authenticated");
      const { rows } = await db.query(sql, args);
      await db.query("reset role"); await claims(null);
      await db.query("release savepoint acting");
      return rows;
    } catch (error) {
      await db.query("rollback to savepoint acting"); await db.query("release savepoint acting");
      return { code: error.code, hint: error.hint, message: error.message };
    }
  }
  const call = async (name, fn, ...args) => {
    const rows = await as(name, `select public.${fn}(${args.map((_, index) => `$${index + 1}`).join(",")}) v`, args);
    return Array.isArray(rows) ? rows[0].v : rows;
  };
  async function post(name, thread = threads.general, body = WORDS, es = WORDS_ES) {
    const id = randomUUID();
    await claims(users[name]);
    // The id is not a client's to choose; the row is found by its author and words.
    const rows = await as(name, "insert into public.chapter_thread_posts(thread_id,body,body_es) values($1,$2,$3) returning id", [thread, body, es]);
    return Array.isArray(rows) ? rows[0].id : { ...rows, id };
  }
  const row = (id) => one("select * from public.chapter_thread_posts where id=$1", [id]);
  const rights = async (name, id) => (await call(name, "get_chapter_post_rights", [id]))[id];
  const notices = async (name) => (await db.query("select copy_key,title,body,organization_id,source_chapter_id from public.member_notifications where user_id=$1 and copy_key like 'channel.%' order by created_at,copy_key", [users[name].id])).rows;
  const refused = { code: "42501", message: "not permitted" };

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "channel-post-removal-proof" });
    await db.connect(); await db.query("begin");
    for (const [id, name] of [[org, "Fictional Cedar and Birch Union"], [other, "Fictional Maple Union"]]) await db.query("insert into public.organizations(id,slug,name,kind) values($1::uuid,$1::text,$2,'union')", [id, name]);
    for (const [chapter, name, home, index] of [[cedar, "Cedar", org, 9971], [birch, "Birch", org, 9972], [maple, "Maple", other, 9973]]) await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$2,$1,$3,$4)", [chapter, name, home, index]);
    for (const name of ["author", "reader", "secondReader", "outsider"]) await person(name, [[org, cedar]]);
    for (const [name, [chapter, role]] of Object.entries(STAFF)) { await person(name, [[org, chapter]]); await hat(name, role, chapter); }
    // Union-wide, without a place in Cedar.
    await person("unionAdmin", [[org, birch]]);
    await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'admin')", [org, users.unionAdmin.id]);
    // Steward in Birch, an ordinary member in Cedar.
    await person("birchSteward", [[org, birch], [org, cedar]]); await hat("birchSteward", "steward", birch);
    // Coordinator in Cedar who also belongs to another union.
    await person("bothCoordinator", [[org, cedar], [other, maple]]); await hat("bothCoordinator", "coordinator", cedar);
    await person("mapleSteward", [[other, maple]]); await hat("mapleSteward", "steward", maple);
    const unit = randomUUID();
    await db.query("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$2,$3,'Fictional unit')", [unit, org, cedar]);
    await db.query("insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id) values($1,$2,'steward',$3)", [users.unitSteward.id, cedar, unit]);
    for (const [name, visibility] of [["general", "chapter"], ["quiet", "private"], ["staffroom", "staff"]]) {
      spaces[name] = (await as("steward", "insert into public.chapter_spaces(name,visibility) values($1,$2) returning id", [`Fictional ${name}`, visibility]))[0].id;
      threads[name] = (await as("steward", "insert into public.chapter_threads(space_id,title,kind) values($1,$2,'topic') returning id", [spaces[name], `Fictional topic in ${name}`]))[0].id;
    }
    for (const name of ["author", "reader"]) await db.query("insert into public.chapter_space_members(space_id,user_id) values($1,$2)", [spaces.quiet, users[name].id]);
    threads.caseTalk = (await as("steward", "insert into public.chapter_threads(space_id,title,kind) values($1,'Fictional grievance','case') returning id", [spaces.general]))[0].id;
  }, 60000);
  beforeEach(async () => { await db.query("savepoint scenario"); });
  afterEach(async () => { await db.query("rollback to savepoint scenario"); await db.query("release savepoint scenario"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  describe("removal", () => {
    it("lets every staff role of the channel's chapter remove a member's post with a written reason, and destroys the words", async () => {
      for (const name of [...Object.keys(STAFF), "unionAdmin", "bothCoordinator"]) {
        const id = await post("author");
        const answer = await call(name, "remove_chapter_post", id, "staff_removed", REASON);
        expect(answer, name).toMatchObject({ removed: true, postId: id, body: GONE, bodyEs: GONE_ES });
        const kept = await row(id);
        expect(kept).toMatchObject({ body: GONE, body_es: GONE_ES, author_id: users.author.id, deleted_at: null, edited_at: null });
        expect(kept.removed_at).toBeTruthy();
        const record = await one("select * from private.chapter_post_removals where post_id=$1", [id]);
        expect(record).toMatchObject({ kind: "post", removed_by: users[name].id, removed_as: "staff", reason_code: "staff_removed", reason: REASON, text_length: WORDS.length, organization_id: org, chapter_id: cedar });
        expect(record.text_sha256).toMatch(/^[0-9a-f]{64}$/u);
      }
    }, 60000);

    it("judges staff by the channel's chapter, whichever chapter or union the person has open", async () => {
      const id = await post("author");
      await open("birchSteward", cedar);
      expect((await rights("birchSteward", id)).removeAsStaff).toBe(false);
      expect(await call("birchSteward", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject(refused);
      await open("birchSteward", birch);
      expect(await call("birchSteward", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject(refused);
      expect(await call("mapleSteward", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject(refused);
      await open("bothCoordinator", maple);
      expect(await call("bothCoordinator", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject({ removed: true });
    });

    it("refuses other members, somebody without the second step, an unwritten reason and a second removal", async () => {
      const id = await post("author");
      expect(await call("reader", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject(refused);
      const rows = await as("steward", "select public.remove_chapter_post($1,'staff_removed',$2)", [id, REASON], "aal1");
      expect(rows).toMatchObject({ code: "42501", message: "authentication required" });
      expect(await call("steward", "remove_chapter_post", id, "staff_removed", "  ")).toMatchObject({ code: "22023" });
      expect(await call("steward", "remove_chapter_post", id, null, REASON)).toMatchObject({ code: "22023", hint: "channel-reason-required" });
      expect((await row(id)).body).toBe(WORDS);
      expect(await call("steward", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject({ removed: true });
      expect(await call("admin", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject({ code: "P0002", hint: "channel-post-removed" });
      expect(await call("steward", "remove_chapter_post", randomUUID(), "staff_removed", REASON)).toMatchObject(refused);
    });

    it("lets a member take back their own post, without a reason and also after they became staff", async () => {
      const first = await post("author"), second = await post("author");
      expect(await rights("author", first)).toMatchObject({ removeOwn: true, removeAsStaff: false, report: false });
      expect(await call("author", "remove_chapter_post", first)).toMatchObject({ removed: true, body: GONE });
      expect(await one("select removed_as,reason_code,reason from private.chapter_post_removals where post_id=$1", [first])).toEqual({ removed_as: "author", reason_code: "author_removed", reason: null });
      await hat("author", "steward", cedar);
      expect(await call("author", "remove_chapter_post", second)).toMatchObject({ removed: true });
      expect(await notices("author")).toEqual([]);
    });

    it("saves the same words again once the post was removed, although a repeated send is saved once", async () => {
      // #15766: the path the API was asked for makes a send a repeatable one.
      await db.query("select set_config('request.path','/chapter_thread_posts',true)");
      try {
        const first = await post("author", threads.general, "The same words twice", "Las mismas palabras dos veces");
        const repeat = await post("author", threads.general, "The same words twice", "Las mismas palabras dos veces");
        expect([(await row(first)).body, await row(repeat)]).toEqual(["The same words twice", undefined]);
        expect(await call("author", "remove_chapter_post", first)).toMatchObject({ removed: true });
        const again = await post("author", threads.general, "The same words twice", "Las mismas palabras dos veces");
        expect(await row(again)).toMatchObject({ body: "The same words twice", removed_at: null });
      } finally { await db.query("select set_config('request.path','',true)"); }
    });

    it("keeps what somebody wrote in a staff role, also after the role ended; another staff person may remove it", async () => {
      for (const name of Object.keys(STAFF)) {
        const id = await post(name);
        expect((await row(id)).written_as_staff, name).toBe(true);
        expect(await call(name, "remove_chapter_post", id), name).toMatchObject({ code: "42501", hint: "channel-staff-post-stays" });
        await db.query("savepoint ended");
        await db.query("delete from public.member_role_chapters where user_id=$1", [users[name].id]);
        await db.query("delete from public.member_roles where user_id=$1", [users[name].id]);
        expect(await call(name, "remove_chapter_post", id), name).toMatchObject({ code: "42501", hint: "channel-staff-post-stays" });
        await db.query("rollback to savepoint ended");
        expect(await call(name === "admin" ? "steward" : "admin", "remove_chapter_post", id, "staff_removed", REASON), name).toMatchObject({ removed: true });
      }
    }, 60000);

    it("counts a post from before the stamp as staff when its author held today's role then", async () => {
      const id = await post("author");
      await db.query("set local session_replication_role = replica");
      await db.query("update public.chapter_thread_posts set written_as_staff=null where id=$1", [id]);
      await db.query("set local session_replication_role = origin");
      expect((await rights("author", id)).removeOwn).toBe(true);
      await hat("author", "advisor", cedar);
      await db.query("update public.member_role_chapters set granted_at=now()+interval '1 day' where user_id=$1", [users.author.id]);
      expect((await rights("author", id)).removeOwn).toBe(true);
      await db.query("update public.member_role_chapters set granted_at=now()-interval '1 day' where user_id=$1", [users.author.id]);
      expect((await rights("author", id)).removeOwn).toBe(false);
    });

    it("removes only private information from a case conversation, and only by staff", async () => {
      const id = await post("author", threads.caseTalk);
      expect(await rights("author", id)).toMatchObject({ caseThread: true, removeOwn: false });
      expect(await call("author", "remove_chapter_post", id)).toMatchObject({ code: "42501", hint: "channel-case-staff-only" });
      expect(await call("steward", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject({ code: "22023", hint: "channel-case-reason" });
      expect(await call("steward", "remove_chapter_post", id, "health_information", "She has the flu")).toMatchObject({ code: "22023", hint: "channel-case-reason" });
      expect(await call("steward", "remove_chapter_post", id, "address_or_phone")).toMatchObject({ removed: true });
      expect(await one("select reason_code,reason from private.chapter_post_removals where post_id=$1", [id])).toEqual({ reason_code: "address_or_phone", reason: null });
    });

    it("changes nothing for a shared demo account, whichever of the five it tries", async () => {
      const mine = await post("author"), theirs = await post("reader");
      await call("reader", "report_chapter_post", mine, "something_else", null);
      await db.query("savepoint demo");
      await db.query("set local union_ground.shared_demo_persona_maintenance = 'on'");
      for (const [index, name] of ["author", "steward"].entries()) {
        const email = ["darnell.foster@example.invalid", "maya.thompson@example.invalid"][index];
        await db.query("update auth.users set email='moved-'||id||'@example.invalid' where lower(email)=$1", [email]);
        await db.query("update auth.users set email=$2 where id=$1", [users[name].id, email]);
      }
      // The rule of a channel is set with an organization-wide role only.
      await organizationRole("steward", "advisor");
      await db.query("set local union_ground.shared_demo_persona_maintenance = 'off'");
      const practice = { code: "42501", hint: "shared-demo-practice-only" };
      expect(await call("author", "remove_chapter_post", mine)).toMatchObject(practice);
      expect(await call("author", "report_chapter_post", theirs, "something_else", null)).toMatchObject(practice);
      expect(await call("steward", "remove_chapter_post", mine, "staff_removed", REASON)).toMatchObject(practice);
      expect(await call("steward", "keep_reported_chapter_post", mine)).toMatchObject(practice);
      expect(await call("steward", "remove_chapter_thread_title", threads.general, "staff_removed", REASON)).toMatchObject(practice);
      expect(await call("steward", "set_chapter_space_controls", spaces.general, "read_only", 0, false)).toMatchObject(practice);
      expect(await one("select count(*)::int n from public.chapter_space_controls where space_id=$1", [spaces.general])).toEqual({ n: 0 });
      expect((await row(mine)).body).toBe(WORDS);
      expect(await one("select count(*)::int n from private.chapter_post_reports where outcome is null")).toEqual({ n: 1 });
      await db.query("rollback to savepoint demo");
    });

    it("tells the author the reason, and other readers only that the post is gone", async () => {
      const id = await post("author");
      await call("steward", "remove_chapter_post", id, "staff_removed", REASON);
      expect((await rights("author", id)).removal).toEqual({ as: "staff", code: "staff_removed", reason: REASON });
      expect((await rights("admin", id)).removal).toMatchObject({ reason: REASON });
      expect((await rights("reader", id)).removal).toBeNull();
      expect(await notices("author")).toMatchObject([{ copy_key: "channel.post_removed", organization_id: org, source_chapter_id: cedar }]);
      const seen = await as("reader", "select * from public.chapter_thread_posts where id=$1", [id]);
      expect(JSON.stringify(seen)).not.toMatch(/Elm|sha256|staff_removed|private address/u);
      expect(await as("reader", "select * from private.chapter_post_removals")).toMatchObject({ code: "42501" });
    });

    it("leaves the words nowhere: translation, briefing, Later, search, replies, poll, change trail", async () => {
      const id = await post("author");
      expect(await as("reader", "select public.toggle_member_saved_message('channel',$1)", [id])).toHaveLength(1);
      const reply = (await as("reader", "insert into public.chapter_thread_posts(thread_id,body,parent_post_id) values($1,'I see',$2) returning id", [threads.general, id]))[0].id;
      const poll = (await as("steward", "insert into public.chapter_channel_polls(space_id,post_id,question) values($1,$2,'Who knows 14 Elm Street?') returning id", [spaces.general, id]))[0].id;
      await db.query("insert into public.chapter_channel_poll_options(poll_id,label,position) values($1,'Jordan of Elm Street',0)", [poll]);
      await db.query("insert into public.compass_message_briefings(organization_id,requested_by,source_kind,target_id,summary) values($1,$2,'channel',$3,'Somebody lives at 14 Elm Street')", [org, users.reader.id, threads.general]);
      // Everybody named in the post gets a notice, which waits to be pushed.
      await db.query("update public.chapter_thread_posts set mentioned_user_ids=array[$2::uuid] where id=$1", [id, users.reader.id]);
      const search = async () => JSON.stringify(await as("reader", "select public.search_my_channel_mentions('Elm') v"));
      const { rows: tables } = await db.query("select format('%I.%I',n.nspname,c.relname) as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','private','realtime')");
      expect(tables.length).toBeGreaterThan(500);
      const holding = async () => {
        const found = [];
        for (const { name } of tables) if ((await one(`select exists(select 1 from ${name} t where t::text ~ '14 Elm|calle Elm|of Elm') v`)).v) found.push(name);
        return found.sort();
      };
      const later = async () => JSON.stringify(await as("reader", "select public.list_member_later('in_progress') v"));
      expect(await holding()).toEqual(["private.record_translations", "public.chapter_channel_poll_options", "public.chapter_channel_polls", "public.chapter_thread_posts", "public.compass_message_briefings"]);
      expect(await search()).toContain("14 Elm");
      expect(await later()).toContain("14 Elm");
      await call("steward", "remove_chapter_post", id, "staff_removed", REASON);
      expect(await holding()).toEqual([]);
      expect(await later()).toContain(GONE);
      expect(await later()).not.toContain("Elm");
      expect(await search()).not.toContain("Elm");
      expect(await row(reply)).toMatchObject({ parent_post_id: id, body: "I see", removed_at: null });
      const page = await call("reader", "get_member_message_replies", "channel", id, spaces.general);
      expect(page).toMatchObject({ parent: { body: GONE, removed_at: expect.any(String) }, count: 1, replies: [{ id: reply, removed_at: null }] });
      // A removed reply says so on the replies page, in both readers.
      expect(await call("reader", "remove_chapter_post", reply)).toMatchObject({ removed: true });
      for (const reader of ["get_member_message_replies", "get_my_reply_thread_page"]) {
        const answer = await call("reader", reader, ...(reader === "get_member_message_replies" ? ["channel"] : []), id, spaces.general);
        expect(answer, reader).toMatchObject({ replies: [{ id: reply, body: GONE, removed_at: expect.any(String) }] });
      }
    }, 60000);

    it("does not move the thread up, says nothing about a person on the live topic, and cannot be undone", async () => {
      const id = await post("author");
      await db.query("set local session_replication_role = replica");
      await db.query("update public.chapter_threads set updated_at='2026-01-01T00:00:00Z' where id=$1", [threads.general]);
      await db.query("set local session_replication_role = origin");
      await call("steward", "remove_chapter_post", id, "staff_removed", REASON);
      expect((await one("select updated_at from public.chapter_threads where id=$1", [threads.general])).updated_at.toISOString()).toBe("2026-01-01T00:00:00.000Z");
      expect((await one("select payload from realtime.messages where topic=$1 and event='channel_post_removed'", [`chapter-tasks:${cedar}`])).payload).toMatchObject({ threadId: threads.general });
      for (const change of ["body='Back again'", "body_es='Otra vez'", "removed_at=null", "removed_at=now()+interval '1 day'"]) {
        await db.query("savepoint change");
        await expect(db.query(`update public.chapter_thread_posts set ${change} where id=$1`, [id])).rejects.toMatchObject({ code: "42501" });
        await db.query("rollback to savepoint change");
      }
      const live = await post("author");
      await db.query("savepoint change");
      await expect(db.query("update public.chapter_thread_posts set body='Edited', removed_at=now() where id=$1", [live])).rejects.toMatchObject({ code: "42501" });
      await db.query("rollback to savepoint change");
    });

    // A row as it stood before the column: only the mark "Steward", which came from
    // a role in any chapter, tells about its author.
    const before = async (id, role = "steward") => {
      await db.query("set local session_replication_role = replica");
      await db.query("update public.chapter_thread_posts set written_as_staff=null, author_role=$2 where id=$1", [id, role]);
      await db.query("set local session_replication_role = origin");
      return id;
    };
    const givenBefore = (name, days) => db.query("update public.member_role_chapters set granted_at=now()-$2::int*interval '1 day' where user_id=$1", [users[name].id, days]);
    it("reads a post from before the column by the roles its author held then, not by a mark from another chapter", async () => {
      await givenBefore("birchSteward", 1); await open("birchSteward", cedar);
      // The history has to reach back to the post, or it cannot say "no role here".
      await db.query("savepoint no_history");
      await db.query("set local session_replication_role = replica");
      await db.query("delete from public.member_admin_audit");
      await db.query("set local session_replication_role = origin");
      expect((await rights("birchSteward", await before(await post("birchSteward")))).removeOwn).toBe(false);
      await db.query("rollback to savepoint no_history");
      await told("birchSteward", "grant_role", birch, -1440);
      const asMember = await before(await post("birchSteward"));
      expect((await rights("birchSteward", asMember)).removeOwn).toBe(true);
      expect(await call("birchSteward", "remove_chapter_post", asMember)).toMatchObject({ removed: true, body: GONE });
      // Here and elsewhere: the role of this chapter counts.
      const both = await before(await post("birchSteward"));
      await hat("birchSteward", "advisor", cedar); await givenBefore("birchSteward", 1);
      expect(await call("birchSteward", "remove_chapter_post", both)).toMatchObject({ code: "42501", hint: "channel-staff-post-stays" });
      await givenBefore("steward", 1);
      expect(await call("steward", "remove_chapter_post", await before(await post("steward")))).toMatchObject({ code: "42501", hint: "channel-staff-post-stays" });
    });
    // One line of the change history, so many minutes from the post.
    const told = (name, action, chapter, minutes, extra = {}) => db.query("insert into public.member_admin_audit(action,target_user,detail,created_at) values($1,$2,$3,now()+$4::int*interval '1 minute')",
      [action, users[name].id, JSON.stringify({ role: "steward", chapterId: chapter, ...extra }), minutes]);
    const stays = { code: "42501", hint: "channel-staff-post-stays" };
    it.each([
      ["their role here ended after the post", [["grant_role", -1440], ["revoke_role", 5]], true],
      ["the history began after the post, with the end of their role here", [["revoke_role", 5]], true],
      ["a grant after the post changed nothing", [["grant_role", 5, { changed: false }], ["revoke_role", 9]], true],
      ["their role here had ended before the post", [["grant_role", -2880], ["revoke_role", -60]], false],
      ["they got a role here only after the post, and it ended", [["grant_role", 5], ["revoke_role", 9]], false],
      ["an end that changed nothing is the only entry", [["revoke_role", 5, { changed: false }]], false],
      ["they left the chapter since, which ends roles without an entry", [["revoke_chapter_membership", 5]], true],
    ])("reads the history when a Steward of two chapters keeps only the other one: %s", async (_name, entries, isStaff) => {
      await person("two", [[org, birch], [org, cedar]], cedar); await hat("two", "steward", birch); await givenBefore("two", 1);
      await told("two", "grant_role", birch, -1440);
      const id = await before(await post("two"));
      for (const [action, minutes, extra] of entries) await told("two", action, cedar, minutes, extra);
      const answer = await call("two", "remove_chapter_post", id);
      expect(answer).toMatchObject(isStaff ? stays : { removed: true, body: GONE });
    });
    it("reads the history of organization-wide roles and the terms of acting officers the same way", async () => {
      await person("ended", [[org, birch], [org, cedar]], cedar); await hat("ended", "steward", birch); await givenBefore("ended", 1);
      await told("ended", "grant_role", birch, -1440);
      const id = await before(await post("ended"));
      expect((await rights("ended", id)).removeOwn).toBe(true);
      await db.query("savepoint as_member");
      for (const [type, minutes] of [["organization_role_granted", -1440], ["organization_role_revoked", 5]]) {
        await db.query("insert into public.organization_audit_events(organization_id,event_type,idempotency_key,metadata,created_at,actor_user_id) values($1,$2,$3,$4,now()+$5::int*interval '1 minute',$6)",
          [org, type, randomUUID(), JSON.stringify({ organizationId: org, userId: users.ended.id, role: "advisor" }), minutes, users.admin.id]);
      }
      expect(await call("ended", "remove_chapter_post", id)).toMatchObject(stays);
      await db.query("rollback to savepoint as_member");
      await db.query("set local session_replication_role = replica");
      await db.query(`insert into private.acting_officer_terms(organization_id,chapter_id,role,officer_id,user_id,zone,starts_on,through_on,starts_at,ends_at,ended_at)
        values($1,$2,'vp',$3,$4,'America/New_York',current_date-2,current_date+2,now()-interval '1 day',now()+interval '1 day',now()+interval '1 hour')`, [org, cedar, users.president.id, users.ended.id]);
      await db.query("set local session_replication_role = origin");
      expect(await call("ended", "remove_chapter_post", id)).toMatchObject(stays);
    });
    // #16428: private.learning_undo_chapter_role writes each undo twice, for the
    // chapter and, naming that chapter, for the organization.
    const undone = async (name, granted, chapter, minutes) => {
      await told(name, granted ? "grant_role" : "revoke_role", chapter, minutes, { learningUndo: true, changed: true });
      await inOrganization(name, granted, minutes, { role: "steward", chapterId: chapter, action: "learning_undo" });
    };
    const inOrganization = (name, granted, minutes, detail) => db.query("insert into public.organization_audit_events(organization_id,event_type,idempotency_key,metadata,created_at,actor_user_id) values($1,$2,$3,$4,now()+$5::int*interval '1 minute',$6)",
      [org, granted ? "organization_role_granted" : "organization_role_revoked", randomUUID(), JSON.stringify({ organizationId: org, userId: users[name].id, ...detail }), minutes, users.admin.id]);
    it.each([
      ["a role given back in the other chapter before the post", [["undone", true, birch, -60]], false],
      ["a role taken back in the other chapter after the post", [["undone", false, birch, 5]], false],
      ["a role taken back in this chapter after the post", [["undone", false, cedar, 5]], true],
      ["an organization-wide role, with a role taken back in the other chapter in between", [["whole", true, -1440], ["undone", false, birch, -60], ["whole", false, 5]], true],
    ])("reads the undo of a chapter's role for that chapter only: %s", async (_name, entries, isStaff) => {
      await person("undoer", [[org, birch], [org, cedar]], cedar); await hat("undoer", "steward", birch); await givenBefore("undoer", 1);
      await told("undoer", "grant_role", birch, -1440);
      const id = await before(await post("undoer"));
      for (const [kind, granted, ...rest] of entries) {
        if (kind === "undone") await undone("undoer", granted, ...rest);
        else await inOrganization("undoer", granted, rest[0], { role: "steward" });
      }
      expect(await call("undoer", "remove_chapter_post", id)).toMatchObject(isStaff ? stays : { removed: true, body: GONE });
    });
    it("keeps the old post of a former Steward, also when they were given a role elsewhere later", async () => {
      const id = await before(await post("author"));
      expect(await call("author", "remove_chapter_post", id)).toMatchObject({ code: "42501", hint: "channel-staff-post-stays" });
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users.author.id, birch]);
      await hat("author", "steward", birch); await givenBefore("author", -1);
      expect(await call("author", "remove_chapter_post", id)).toMatchObject({ code: "42501", hint: "channel-staff-post-stays" });
      // Without a mark it is a member's post.
      expect((await rights("author", await before(await post("author"), null))).removeOwn).toBe(true);
    });
    it("counts an old post of a Coordinator whose group covers the chapter as a staff post", async () => {
      await person("oldRegional", [[org, birch], [org, cedar]], cedar); await hat("oldRegional", "coordinator", birch); await givenBefore("oldRegional", 1);
      const id = await before(await post("oldRegional"), null);
      expect((await rights("oldRegional", id)).removeOwn).toBe(true);
      const root = (await one("select id from private.organization_groups where organization_id=$1 and parent_id is null", [org])).id, region = randomUUID();
      await db.query("insert into private.organization_groups(id,organization_id,parent_id,name,kind) values($1,$2,$3,'Fictional area','region')", [region, org, root]);
      await db.query("update private.organization_groups set parent_id=$1 where organization_id=$2 and chapter_id=$3", [region, org, cedar]);
      await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,'coordinator',$3,$4)", [org, users.oldRegional.id, region, birch]);
      expect((await rights("oldRegional", id)).removeOwn).toBe(false);
    });
    it("lets a Steward of another chapter take back what they wrote here as a member, and keeps what staff wrote here", async () => {
      await open("birchSteward", cedar);
      const mine = await post("birchSteward");
      expect((await row(mine)).written_as_staff).toBe(false);
      expect((await rights("birchSteward", mine)).removeOwn).toBe(true);
      expect(await call("birchSteward", "remove_chapter_post", mine)).toMatchObject({ removed: true, body: GONE });
      const official = await post("steward");
      expect((await row(official)).written_as_staff).toBe(true);
      expect(await call("steward", "remove_chapter_post", official)).toMatchObject({ code: "42501", hint: "channel-staff-post-stays" });
    });

    it("keeps the poll of a removed post removed and closed", async () => {
      const id = await post("author");
      const poll = (await as("steward", "insert into public.chapter_channel_polls(space_id,post_id,question) values($1,$2,'Who knows 14 Elm Street?') returning id", [spaces.general, id]))[0].id;
      const change = (name) => as(name, "update public.chapter_channel_polls set question='Who knows 14 Elm Street?', closes_at=null where id=$1 returning id", [poll]);
      expect(await change("steward")).toHaveLength(1);
      const choice = (name, of, position) => as(name, "insert into public.chapter_channel_poll_options(poll_id,label,position) values($1,'Jordan of Elm Street',$2) returning id", [of, position]);
      expect(await choice("steward", poll, 0)).toHaveLength(1);
      await call("steward", "remove_chapter_post", id, "staff_removed", REASON);
      const gone = await one("select question, closes_at from public.chapter_channel_polls where id=$1", [poll]);
      expect(gone).toMatchObject({ question: "Poll removed / Encuesta eliminada" });
      expect(gone.closes_at).not.toBeNull();
      expect(await change("steward")).toMatchObject({ code: "42501", hint: "channel-post-removed" });
      // Nobody puts words back beside it: not the poll's creator in an old choice
      // or a new one, and nobody with a second poll.
      expect((await db.query("select label from public.chapter_channel_poll_options where poll_id=$1 order by position", [poll])).rows).toEqual([{ label: "Removed / Eliminado 1" }]);
      expect(await as("steward", "update public.chapter_channel_poll_options set label='Jordan of Elm Street' where poll_id=$1 returning id", [poll])).toMatchObject({ code: "42501" });
      expect(await choice("steward", poll, 1)).toMatchObject({ code: "42501" });
      const second = (name, on) => as(name, "insert into public.chapter_channel_polls(space_id,post_id,question) values($1,$2,'Who knows 14 Elm Street?') returning id", [spaces.general, on]);
      expect(await second("steward", id)).toMatchObject({ code: "42501", hint: "channel-post-removed" });
      expect(await second("admin", id)).toMatchObject({ code: "42501", hint: "channel-post-removed" });
      const living = await post("author");
      expect(await second("steward", living)).toHaveLength(1);
      // A closed topic takes no poll either, resolved or closed.
      for (const status of ["resolved", "closed"]) {
        await db.query("update public.chapter_threads set status=$2 where id=$1", [threads.general, status]);
        expect(await second("steward", living)).toMatchObject({ code: "42501", hint: "channel-topic-closed" });
      }
      await db.query("update public.chapter_threads set status='open' where id=$1", [threads.general]);
      expect(await second("steward", living)).toHaveLength(1);
      // The demo's seed moves the end of its polls: this one stays as it is.
      await db.query("update public.chapter_channel_polls set closes_at=now()+interval '7 days' where id=$1", [poll]);
      expect(await one("select question, closes_at from public.chapter_channel_polls where id=$1", [poll])).toEqual(gone);
    });

    it("keeps a topic's place in the list when its title is removed", async () => {
      await db.query("set local session_replication_role = replica");
      await db.query("update public.chapter_threads set updated_at='2026-01-01T00:00:00Z', created_by=$2 where id=$1", [threads.general, users.author.id]);
      await db.query("set local session_replication_role = origin");
      expect(await call("steward", "remove_chapter_thread_title", threads.general, "staff_removed", REASON)).toMatchObject({ removed: true });
      const topic = await one("select title_removed_at, updated_at from public.chapter_threads where id=$1", [threads.general]);
      expect(topic.title_removed_at).not.toBeNull();
      expect(topic.updated_at.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    });

    it("removes a title with the first post or alone, and keeps it removed", async () => {
      const thread = (await as("steward", "insert into public.chapter_threads(space_id,title,kind) values($1,'Jordan at 14 Elm','topic') returning id", [spaces.general]))[0].id;
      const first = await post("author", thread), second = await post("author", thread);
      // Everything here shares one transaction's clock: give the posts their order.
      await db.query("set local session_replication_role = replica");
      await db.query("update public.chapter_thread_posts set created_at=created_at-interval '1 hour' where id=$1", [first]);
      await db.query("set local session_replication_role = origin");
      const title = async () => (await one("select title from public.chapter_threads where id=$1", [thread])).title;
      await call("admin", "remove_chapter_post", second, "staff_removed", REASON, true);
      expect(await title()).toBe("Jordan at 14 Elm");
      expect(await call("author", "remove_chapter_post", first, null, null, true)).toMatchObject({ removed: true, title: "Jordan at 14 Elm" });
      expect(await call("author", "remove_chapter_thread_title", thread, "staff_removed", REASON)).toMatchObject(refused);
      expect(await call("steward", "remove_chapter_thread_title", thread, "staff_removed", REASON)).toMatchObject(refused);
      expect(await call("admin", "remove_chapter_thread_title", thread, "staff_removed", REASON)).toMatchObject({ removed: true, title: "Topic removed / Tema eliminado" });
      expect(await as("steward", "update public.chapter_threads set title='Jordan at 14 Elm' where id=$1", [thread])).toMatchObject({ code: "42501", hint: "channel-title-removed" });
    });

    it("gives the reason of a removed title to the person who started the topic and to staff, also without a post in it", async () => {
      const why = async (name, thread) => (await call(name, "get_chapter_space_posting_rules", [spaces.general]))[spaces.general].removedTitles[thread];
      const topic = async (kind = "topic") => (await as("steward", "insert into public.chapter_threads(space_id,title,kind) values($1,'Jordan at 14 Elm',$2) returning id", [spaces.general, kind]))[0].id;
      const empty = await topic(), talk = await topic("case");
      expect(await why("steward", empty)).toBeUndefined();
      await call("admin", "remove_chapter_thread_title", empty, "staff_removed", REASON);
      await call("admin", "remove_chapter_thread_title", talk, "another_persons_name");
      // The person who started it holds no role any more, or never did.
      await db.query("set local session_replication_role = replica");
      await db.query("update public.chapter_threads set created_by=$2 where id=any($1)", [[empty, talk], users.author.id]);
      await db.query("set local session_replication_role = origin");
      for (const name of ["author", "coordinator", "admin", "unitSteward"]) {
        expect(await why(name, empty), name).toEqual({ code: "staff_removed", reason: REASON });
        expect(await why(name, talk), name).toEqual({ code: "another_persons_name", reason: null });
      }
      await db.query("set local session_replication_role = replica");
      await db.query("update public.chapter_threads set created_by=$2 where id=any($1)", [[empty, talk], users.steward.id]);
      await db.query("set local session_replication_role = origin");
      await open("birchSteward", cedar);
      for (const name of ["author", "birchSteward"]) for (const thread of [empty, talk]) expect(await why(name, thread), name).toBeUndefined();
    });
  });

  describe("reports", () => {
    const report = (name, id, category = "insult_or_threat", note = null) => call(name, "report_chapter_post", id, category, note);
    const list = (name) => call(name, "list_chapter_post_reports");

    it("lets everybody who reads a post report it, once, and nobody else", async () => {
      const id = await post("author");
      expect(await report("reader", id)).toEqual({ reported: true, already: false, staffReads: true });
      expect(await report("reader", id)).toMatchObject({ reported: true, already: true });
      expect(await report("steward", id)).toMatchObject({ already: false });
      expect(await report("author", id)).toMatchObject(refused);
      expect(await report("mapleSteward", id)).toMatchObject(refused);
      expect(await report("secondReader", id, "rude")).toMatchObject({ code: "22023", hint: "channel-report-category" });
      const hidden = await post("author", threads.quiet);
      expect(await report("secondReader", hidden)).toMatchObject(refused);
      expect((await one("select count(*)::int n from private.chapter_post_reports")).n).toBe(2);
    });

    it("shows the report to the chapter's staff with the post, and the reporter to nobody", async () => {
      const id = await post("author");
      await report("reader", id, "private_information", "The address is real");
      await report("secondReader", id);
      for (const name of [...Object.keys(STAFF), "unionAdmin", "bothCoordinator"]) {
        const reports = await list(name);
        expect(reports, name).toHaveLength(1);
        expect(reports[0]).toMatchObject({ postId: id, chapterId: cedar, chapterName: "Cedar", body: WORDS, bodyEs: WORDS_ES, authorName: "Fictional author", caseThread: false });
        expect(reports[0].reports.map((entry) => entry.category).sort()).toEqual(["insult_or_threat", "private_information"]);
        const text = JSON.stringify(reports);
        for (const reporter of ["reader", "secondReader"]) { expect(text).not.toContain(users[reporter].id); expect(text).not.toContain(`Fictional ${reporter}`); }
        for (const entry of reports[0].reports) expect(entry.day).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
        expect(await notices(name), name).toMatchObject([{ copy_key: "channel.post_reported", organization_id: org, source_chapter_id: cedar }]);
      }
      for (const name of ["reader", "author", "birchSteward", "mapleSteward"]) expect(await list(name), name).toEqual([]);
      // Neither the change trail nor any notice but the reporter's own names them.
      const trail = await one("select coalesce(string_agg(l::text,' '),'') t from public.organization_audit_ledger l where l.organization_id=$1 and l.event_type like '%report%'", [org]);
      expect(trail.t).toBe("");
      const mine = await one("select count(*)::int n from public.organization_audit_ledger where actor_user_id=$1 and entity_id=$2", [users.reader.id, id]);
      expect(mine.n).toBe(0);
      expect(await as("admin", "select * from private.chapter_post_reports")).toMatchObject({ code: "42501" });
    }, 60000);

    it("keeps a leader out of the report about their own post, without a word", async () => {
      const id = await post("steward");
      await report("reader", id);
      expect(await list("steward")).toEqual([]);
      expect(await notices("steward")).toEqual([]);
      expect(await rights("steward", id)).toMatchObject({ report: false, reportedByMe: false, removeAsStaff: false });
      expect(await call("steward", "keep_reported_chapter_post", id)).toMatchObject(refused);
      const quietAnswer = await call("steward", "keep_reported_chapter_post", await post("steward"));
      expect(await call("steward", "keep_reported_chapter_post", id)).toEqual(quietAnswer);
      expect(await list("admin")).toHaveLength(1);
      expect(await call("admin", "keep_reported_chapter_post", id)).toMatchObject({ kept: true, reports: 1 });
      expect(await notices("steward")).toEqual([]);
    });

    it("answers the reporter when staff keep the post, remove it, or the author takes it back", async () => {
      const kept = await post("author"), removed = await post("author"), taken = await post("author");
      for (const id of [kept, removed, taken]) await report("reader", id);
      await call("steward", "keep_reported_chapter_post", kept);
      expect(await notices("reader")).toMatchObject([{ copy_key: "channel.report_kept" }]);
      await call("steward", "remove_chapter_post", removed, "staff_removed", REASON);
      await call("author", "remove_chapter_post", taken);
      expect((await notices("reader")).map((notice) => notice.copy_key).sort()).toEqual(["channel.report_kept", "channel.report_removed", "channel.report_removed"]);
      expect((await db.query("select outcome,decided_by from private.chapter_post_reports order by outcome,decided_by nulls first")).rows).toEqual([
        { outcome: "kept", decided_by: users.steward.id }, { outcome: "removed", decided_by: null }, { outcome: "removed", decided_by: users.steward.id }]);
      expect(await list("steward")).toEqual([]);
      expect((await row(kept)).body).toBe(WORDS);
      // The author hears of the removal, never of a report.
      expect((await notices("author")).map((notice) => notice.copy_key)).toEqual(["channel.post_removed"]);
      expect(await report("reader", kept)).toMatchObject({ already: false });
    });

    it("lets staff outside a private channel read and remove a post only once it is reported", async () => {
      const id = await post("author", threads.quiet);
      expect(await rights("admin", id)).toBeUndefined();
      expect(await call("admin", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject(refused);
      await report("reader", id);
      expect(await list("admin")).toMatchObject([{ postId: id, body: WORDS }]);
      expect(await as("admin", "select id from public.chapter_thread_posts where id=$1", [id])).toEqual([]);
      expect(await call("admin", "remove_chapter_post", id, "staff_removed", REASON)).toMatchObject({ removed: true });
    });

    it("shows a demo refresh that a person reported or removed a post in a case conversation", async () => {
      const caseId = randomUUID();
      await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status) values($1,$2,$3,$4,'CH-15919-B','Fictional matter','Other','Step 1','active')", [caseId, users.author.id, org, cedar]);
      await db.query("update public.chapter_threads set case_id=$2 where id=$1", [threads.caseTalk, caseId]);
      const id = await post("author", threads.caseTalk);
      const seen = () => one("select private.demo_seed_case_graph_digest($1) digest, private.demo_seed_case_activity($1) activity", [caseId]);
      const before = await seen();
      expect(before.activity["private.chapter_post_reports"] ?? null).toBeNull();
      expect(await call("steward", "report_chapter_post", id, "private_information", null)).toMatchObject({ reported: true });
      const reported = await seen();
      expect(reported.digest).not.toBe(before.digest);
      expect(reported.activity["private.chapter_post_reports"]).toBeTruthy();
      expect(reported.activity["private.chapter_post_removals"] ?? null).toBeNull();
      expect(await call("steward", "remove_chapter_post", id, "health_information")).toMatchObject({ removed: true });
      const removed = await seen();
      expect(removed.digest).not.toBe(reported.digest);
      expect(removed.activity["private.chapter_post_removals"]).toBeTruthy();
    });

    // #15900 widened private.casework_reminder_owner_can_read, which this rule asks.
    it("reaches the whole union's coordinator only for a case on a list of theirs or with a reminder of their own", async () => {
      const caseId = randomUUID();
      await claims(users.author);
      await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status) values($1,$2,$3,$4,'CH-15900','Fictional matter','Other','Step 1','active')", [caseId, users.author.id, org, cedar]);
      await claims(null);
      const thread = (await as("steward", "insert into public.chapter_threads(space_id,title,kind) values($1,'Fictional case talk','case') returning id", [spaces.quiet]))[0].id;
      await db.query("update public.chapter_threads set case_id=$2 where id=$1", [thread, caseId]);
      await person("unionCoordinator", [[org, birch]]);
      await db.query("insert into public.organization_role_grants(organization_id,user_id,role) values($1,$2,'coordinator')", [org, users.unionCoordinator.id]);
      const reached = async () => {
        await db.query("savepoint reported");
        const id = await post("author", thread);
        expect(await report("reader", id)).toMatchObject({ reported: true });
        const answer = { told: (await notices("unionCoordinator")).length > 0, listed: (await list("unionCoordinator")).some((entry) => entry.postId === id), mayRemove: (await rights("unionCoordinator", id))?.removeAsStaff === true };
        await claims(users.unionCoordinator);
        const { v: opens } = await one("select coalesce((select private.chapter_case_readable(c) or private.casework_can_read(c.id) from public.member_cases c where c.id=$1),false) v", [caseId]);
        await claims(null);
        await db.query("rollback to savepoint reported");
        return { ...answer, opens };
      };
      expect(await reached()).toEqual({ told: false, listed: false, mayRemove: false, opens: true });
      await db.query("savepoint own_reminder");
      await db.query("insert into public.casework_deadlines(case_id,organization_id,chapter_id,kind,label,due_at,created_by) values($1,$2,$3,'filing','Fictional deadline',now()+interval '9 days',$4)", [caseId, org, cedar, users.unionCoordinator.id]);
      expect(await reached()).toEqual({ told: true, listed: true, mayRemove: true, opens: true });
      await db.query("rollback to savepoint own_reminder");
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users.unionCoordinator.id, cedar]);
      expect(await reached()).toEqual({ told: true, listed: true, mayRemove: true, opens: true });
    });

    it("opens a case conversation of a private channel to no staff person who may not read the case", async () => {
      const everyone = [...Object.keys(STAFF), "unionAdmin", "bothCoordinator"];
      const caseId = randomUUID();
      await claims(users.author);
      await db.query("insert into public.member_cases(id,user_id,organization_id,chapter_id,reference,title,case_type,step,status) values($1,$2,$3,$4,'CH-15919','Fictional matter','Other','Step 1','active')", [caseId, users.author.id, org, cedar]);
      await claims(null);
      const talk = async (kind, linked) => {
        const thread = (await as("steward", "insert into public.chapter_threads(space_id,title,kind) values($1,'Fictional case talk',$2) returning id", [spaces.quiet, kind]))[0].id;
        await db.query("update public.chapter_threads set case_id=$2 where id=$1", [thread, linked]);
        const id = await post("author", thread);
        expect(await report("reader", id)).toMatchObject({ reported: true });
        return id;
      };
      // Who sees it, by all four doors at once: the list, the notice, deciding and removing.
      const doors = async (id) => {
        const inside = [];
        for (const name of everyone) {
          const listed = (await list(name)).some((entry) => entry.postId === id);
          const told = (await notices(name)).length > 0;
          const mayRemove = (await rights(name, id))?.removeAsStaff === true;
          await db.query("savepoint deciding");
          const mayDecide = (await call(name, "keep_reported_chapter_post", id)).kept === true;
          await db.query("rollback to savepoint deciding");
          expect({ told, mayRemove, mayDecide }, `${name}: listed ${listed}`).toEqual({ told: listed, mayRemove: listed, mayDecide: listed });
          if (listed) inside.push(name);
        }
        return inside;
      };
      const readers = async () => {
        const found = [];
        for (const name of everyone) {
          await claims(users[name]);
          if ((await one("select coalesce((select private.chapter_case_readable(c) or private.casework_can_read(c.id) from public.member_cases c where c.id=$1),false) v", [caseId])).v) found.push(name);
          await claims(null);
        }
        return found;
      };
      const scenario = async (kind, linked) => {
        await db.query("savepoint one_case"); const seen = await doors(await talk(kind, linked)); const mayRead = await readers();
        await db.query("rollback to savepoint one_case"); return { seen, mayRead };
      };
      // The steward made the channel and is in it.
      const ordinary = await scenario("case", caseId);
      expect(ordinary.seen).toContain("coordinator");
      expect(ordinary.seen.filter((name) => name !== "steward" && !ordinary.mayRead.includes(name))).toEqual([]);
      expect(ordinary.seen).not.toContain("unitSteward");
      expect((await scenario("topic", caseId)).seen).toEqual(ordinary.seen);
      expect((await scenario("case", null)).seen).toEqual(["steward"]);
      expect((await scenario("topic", null)).seen).toEqual(everyone);
      // A member who left the chapter, or the union: whoever cannot open the case
      // reads nothing of its conversation (#15900 names the gap in the reminder rule).
      for (const left of ["the chapter", "the union", "the union for another one", "the union, with no place open"]) {
        await db.query("savepoint member_left");
        const id = await talk("case", caseId);
        await db.query("update public.member_chapter_memberships set status='revoked',revoked_at=now() where user_id=$1", [users.author.id]);
        if (left !== "the chapter") await db.query("update public.organization_memberships set status='revoked',revoked_at=now() where user_id=$1", [users.author.id]);
        if (left.endsWith("another one")) {
          await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [other, users.author.id]);
          await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [users.author.id, maple]);
          await open("author", maple);
        }
        if (left.endsWith("no place open")) await open("author", null);
        const mayRead = await readers(), listed = [], mayRemove = [], mayDecide = [];
        for (const name of everyone) {
          if ((await list(name)).some((entry) => entry.postId === id)) listed.push(name);
          if ((await rights(name, id))?.removeAsStaff) mayRemove.push(name);
          await db.query("savepoint deciding");
          if ((await call(name, "keep_reported_chapter_post", id)).kept === true) mayDecide.push(name);
          await db.query("rollback to savepoint deciding");
        }
        expect(listed.filter((name) => name !== "steward" && !mayRead.includes(name)), `member left ${left}`).toEqual([]);
        expect(mayDecide, left).toEqual(listed); expect(mayRemove, left).toEqual(listed);
        const told = new Set((await db.query("select private.channel_post_report_readers((select thread_id from public.chapter_thread_posts where id=$1),$2) reader", [id, users.author.id])).rows.map((entry) => entry.reader));
        expect(everyone.filter((name) => told.has(users[name].id)), `told, member left ${left}`).toEqual(listed);
        await db.query("rollback to savepoint member_left");
      }
      await claims(users.unionAdmin);
      await db.query("update public.member_cases set is_restricted=true,restriction_reason='Fictional reason',restricted_at=now(),restricted_by=$2 where id=$1", [caseId, users.unionAdmin.id]);
      await claims(null);
      const restricted = await scenario("case", caseId);
      expect(restricted.seen).toEqual(["steward", "unionAdmin"]);
      expect(restricted.mayRead).toContain("unionAdmin");
      expect(restricted.mayRead).not.toContain("coordinator");
      await db.query("insert into public.casework_access_grants(case_id,organization_id,chapter_id,grantee_user_id,granted_by,reason) values($1,$2,$3,$4,$5,'Fictional reason')", [caseId, org, cedar, users.coordinator.id, users.unionAdmin.id]);
      expect((await scenario("case", caseId)).seen).toEqual(["steward", "coordinator", "unionAdmin"]);
    }, 60000);

    it("tells a Coordinator whose group covers the chapter, although their role is held in another one", async () => {
      await person("groupCoordinator", [[org, birch]]); await hat("groupCoordinator", "coordinator", birch);
      const id = await post("author");
      await call("reader", "report_chapter_post", id, "something_else", null);
      expect(await notices("groupCoordinator")).toEqual([]);
      const root = (await one("select id from private.organization_groups where organization_id=$1 and parent_id is null", [org])).id;
      const region = randomUUID();
      await db.query("insert into private.organization_groups(id,organization_id,parent_id,name,kind) values($1,$2,$3,'Fictional region','region')", [region, org, root]);
      await db.query("update private.organization_groups set parent_id=$1 where organization_id=$2 and chapter_id=$3", [region, org, cedar]);
      await db.query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id) values($1,$2,'coordinator',$3,$4)", [org, users.groupCoordinator.id, region, birch]);
      const next = await post("author");
      expect(await call("reader", "report_chapter_post", next, "something_else", null)).toMatchObject({ reported: true, staffReads: true });
      expect(await notices("groupCoordinator")).toMatchObject([{ copy_key: "channel.post_reported", source_chapter_id: cedar }]);
      expect((await call("groupCoordinator", "list_chapter_post_reports")).map((report) => report.postId)).toContain(next);
    });

    it("says when nobody is left to read a report", async () => {
      const id = await post("steward");
      for (const name of [...Object.keys(STAFF), "unionAdmin", "bothCoordinator"]) if (name !== "steward") {
        await db.query("delete from public.member_role_chapters where user_id=$1", [users[name].id]);
        await db.query("delete from public.organization_role_grants where user_id=$1", [users[name].id]);
      }
      expect(await report("reader", id)).toMatchObject({ reported: true, staffReads: false });
      expect(await notices("steward")).toEqual([]);
      await hat("admin", "admin", cedar);
      expect(await list("admin")).toHaveLength(1);
    });

    it("stops at twenty reports a day", async () => {
      for (let index = 0; index < 20; index += 1) expect(await report("reader", await post("author", threads.general, `Fictional ${index}`))).toMatchObject({ already: false });
      expect(await report("reader", await post("author"))).toMatchObject({ code: "54000", hint: "channel-report-limit" });
    }, 60000);
  });

  describe("who may post (#15863)", () => {
    const setMode = (mode) => db.query("insert into public.chapter_space_controls(organization_id,space_id,posting_mode,slow_mode_seconds,approvals_required) values($1,$2,$3,60,true) on conflict (space_id) do update set posting_mode=excluded.posting_mode", [org, spaces.general, mode]);
    async function ways(name) {
      const target = await one("select id from public.chapter_thread_posts where thread_id=$1 order by created_at limit 1", [threads.general]);
      const answers = {
        reply: await as(name, "insert into public.chapter_thread_posts(thread_id,body) values($1,'Fictional reply')", [threads.general]),
        answer: await as(name, "select public.reply_to_member_message('channel',$1,'Fictional answer')", [target.id]),
        thread: await as(name, "insert into public.chapter_threads(space_id,title,kind) values($1,'Fictional thread','intake')", [spaces.general]),
        poll: await as(name, "insert into public.chapter_channel_polls(space_id,question) values($1,'Fictional question?')", [spaces.general]),
      };
      return Object.fromEntries(Object.entries(answers).map(([way, answer]) => [way, Array.isArray(answer) ? "posted" : answer.hint ?? answer.code]));
    }
    const all = (answer) => ({ reply: answer, answer, thread: answer, poll: answer });
    const rule = async (name) => { const found = (await call(name, "get_chapter_space_posting_rules", [spaces.general]))[spaces.general]; if (!found) return undefined; const { removedTitles, ...answer } = found; expect(removedTitles).toEqual({}); return answer; };

    it("lets the database itself write an archived channel's history under its author's name, and refuses that author", async () => {
      await setMode("read_only");
      expect(await as("steward", "update public.chapter_spaces set archived_at=now() where id=$1 returning id", [spaces.general])).toHaveLength(1);
      expect(await as("author", "insert into public.chapter_threads(space_id,title,kind) values($1,'Fictional late topic','topic') returning id", [spaces.general]))
        .toMatchObject({ code: "42501", hint: "channel-archived" });
      expect(await post("author")).toMatchObject({ code: "42501", hint: "channel-archived" });
      // As the demo's seed does: the author's claims, and the database's own role.
      await claims(users.author);
      const thread = (await one("insert into public.chapter_threads(space_id,chapter_id,title,kind) values($1,$2,'Fictional old topic','topic') returning id", [spaces.general, cedar])).id;
      const written = await one("insert into public.chapter_thread_posts(thread_id,chapter_id,author_id,body) values($1,$2,$3,'Fictional old reply') returning author_id", [thread, cedar, users.author.id]);
      await claims(null);
      expect(written.author_id).toBe(users.author.id);
    });

    it("takes posts as before when nothing is set, and slow mode and approval change nothing", async () => {
      await post("author");
      expect(await ways("steward")).toEqual(all("posted"));
      await setMode("members");
      expect(await ways("author")).toMatchObject({ reply: "posted", answer: "posted" });
      expect(await rule("author")).toEqual({ mode: "members", refusal: null, maySet: false });
      expect(await as("steward", "update public.chapter_threads set status='resolved' where id=$1 returning id", [threads.general])).toHaveLength(1);
      expect((await ways("author")).reply).toBe("channel-topic-closed");
    });

    it("Staff only takes every way of posting from staff of the chapter alone", async () => {
      await post("author"); await setMode("staff_only");
      for (const name of ["steward", "unitSteward", "coordinator", "admin"]) expect(await ways(name), name).toEqual(all("posted"));
      expect(await ways("author")).toMatchObject({ reply: "channel-staff-only", answer: "channel-staff-only" });
      await open("birchSteward", cedar);
      expect(await ways("birchSteward")).toMatchObject({ reply: "channel-staff-only", answer: "channel-staff-only" });
      expect(await rule("author")).toEqual({ mode: "staff_only", refusal: "channel-staff-only", maySet: false });
      expect(await rule("steward")).toEqual({ mode: "staff_only", refusal: null, maySet: true });
    });

    it("lets staff with an organization-wide role set the rule, and nobody whose role is in a chapter alone", async () => {
      const set = (name, mode = "read_only") => call(name, "set_chapter_space_controls", spaces.general, mode, 60, true);
      const stored = () => one("select posting_mode mode, slow_mode_seconds slow, approvals_required approval from public.chapter_space_controls where space_id=$1", [spaces.general]);
      const trail = async () => (await one("select count(*)::int n from public.organization_audit_events where event_type='chapter_space_controls_updated' and organization_id=$1", [org])).n;
      await setMode("members");
      const before = await stored();
      const written = await trail();
      expect(await set("author")).toMatchObject({ code: "42501" });
      // Steward in Birch and an ordinary member in Cedar, whichever chapter is open.
      for (const chapter of [birch, cedar]) {
        await open("birchSteward", chapter);
        expect(await set("birchSteward")).toMatchObject({ code: "42501" });
        expect((await rule("birchSteward"))?.maySet ?? false).toBe(false);
      }
      // Another union's Steward, and the staff of Cedar itself: the engagement
      // studio asks for an organization-wide role.
      for (const name of ["mapleSteward", "steward", "unitSteward", "coordinator"]) expect(await set(name), name).toMatchObject({ code: "42501", message: "not authorized" });
      expect(await stored()).toEqual(before);
      // A refused save leaves no trace in the change trail.
      expect(await trail()).toBe(written);
      for (const role of ["advisor", "president"]) await organizationRole(role, STAFF[role][1]);
      const allowed = ["advisor", "president", "unionAdmin"];
      for (const name of allowed) {
        expect(await set(name, "staff_only"), name).toMatchObject({ postingMode: "staff_only", slowModeSeconds: 60, approvalsRequired: true });
        expect(await set(name, "members"), name).toMatchObject({ postingMode: "members" });
      }
      expect(await stored()).toEqual(before);
      // The same count sees the saves that were taken: two for each person.
      expect(await trail()).toBe(written + 2 * allowed.length);
    });

    it("names the rule of every chapter's channel to staff with an organization-wide role, whichever chapter they have open", async () => {
      await setMode("staff_only");
      // Birch is open for both; only the Admin works in the engagement studio.
      expect(await rule("unionAdmin")).toMatchObject({ mode: "staff_only", maySet: true });
      await open("birchSteward", birch);
      expect(await rule("birchSteward")).toBeUndefined();
      expect(await rule("mapleSteward")).toBeUndefined();
    });

    it("Read only and an archived channel take nothing from anybody; reading, reporting and removing go on", async () => {
      const id = await post("author"); await setMode("read_only");
      for (const name of ["author", "steward", "admin"]) expect(await ways(name), name).toMatchObject({ reply: "channel-read-only", answer: "channel-read-only" });
      expect(await ways("steward")).toEqual(all("channel-read-only"));
      await setMode("members");
      expect(await as("steward", "update public.chapter_spaces set archived_at=now() where id=$1 returning id", [spaces.general])).toHaveLength(1);
      expect(await ways("steward")).toEqual(all("channel-archived"));
      expect(await as("reader", "select body from public.chapter_thread_posts where id=$1", [id])).toEqual([{ body: WORDS }]);
      expect(await call("reader", "report_chapter_post", id, "something_else", null)).toMatchObject({ reported: true });
      expect(await call("author", "remove_chapter_post", id)).toMatchObject({ removed: true });
    });
  });
});
