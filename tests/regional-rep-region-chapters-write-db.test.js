// @vitest-environment node
// #15899: the members of a covered chapter may write to the Regional
// rep, and the rep to the officers those members see. Coverage is asked when the list is read and when
// the message is sent; when it ends, both still read the conversation and neither can send.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, laterMigrationsNaming, loadMigrationSql } from "./helpers/migration.js";

const NAME = "regional_rep_and_region_chapters_write";
const migration = loadMigrationSql(NAME);
const rollbackOf = name => readFileSync(new URL(`../supabase/rollback/${name}`, import.meta.url), "utf8");
const CHANGED = ["private.member_contactable_officer_ids", "private.member_peer_conversation_state", "private.write_officer_first_message", "private.write_peer_message", "public.get_chapter_leadership", "public.list_reward_peer_contact", "public.read_conversation_named_items"];
const CREATED = ["private.chapter_regional_reps", "private.regional_rep_in_peer_scope", "private.region_contactable_officer_ids", "private.officer_contact_chapter", "private.peer_conversation_closed_reason", "public.get_region_chapter_officers"];
const named = sql => [...sql.matchAll(/^create (?:or replace )?function ([\w.]+)/gim)].map(match => match[1]);

it("changes seven functions behind their reviewed bodies and opens one new read, in one hosted-safe transaction", () => {
  expect(sourceTransactionProblem(migration)).toBeNull();
  expect(named(migration).sort()).toEqual([...CHANGED, ...CREATED].sort());
  const rollback = rollbackOf(findMigrationName(NAME));
  expect(named(rollback).sort()).toEqual([...CHANGED].sort());
  for (const name of CHANGED) for (const sql of [migration, rollback]) expect(sql).toContain(`('${name}(`);
  for (const name of CREATED) {
    expect(migration).toContain(`revoke all on function ${name}(`);
    expect(rollback).toContain(`drop function ${name}(`);
  }
  expect(migration.match(/^grant .*$/gim)).toEqual(["grant execute on function public.get_region_chapter_officers(text) to authenticated;"]);
  for (const sql of [migration, rollback]) expect(sql).not.toMatch(/^\s*(?:create table|alter table|create policy|drop policy)\b/im);
});

it("gives the rep names and roles, and never a contact detail", () => {
  const read = migration.slice(migration.indexOf("create function public.get_region_chapter_officers"));
  expect(read).not.toMatch(/contact_email|contact_phone|steward_contact_preferences|auth\.users/);
});

describe.skipIf(!process.env.SUPABASE_DB_URL)("The Regional rep and the chapters of the region", () => {
  let db, org, chapters, top, region, district, people;
  const query = (statement, args) => db.query(statement, args);
  async function as(actor, statement, args, claims = {}) {
    await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: actor.id, session_id: actor.session, role: "authenticated", aal: "aal2", ...claims })]);
    await query("savepoint call");
    try {
      await query("set local role authenticated");
      const { rows } = await query(statement, args);
      await query("release savepoint call"); await query("reset role");
      return { code: "", value: rows[0]?.v };
    } catch (error) {
      await query("rollback to savepoint call"); await query("reset role");
      return { code: error.code, message: error.message, ...(error.detail ? { detail: error.detail } : {}) };
    }
  }
  const leadership = async actor => (await as(actor, "select public.get_chapter_leadership() as v")).value;
  const officers = (chapter = null, actor = people.rep) => as(actor, "select public.get_region_chapter_officers($1) as v", [chapter]);
  const start = (from, to, body = "Hello.") => as(from, "select public.start_officer_conversation($1,$2,$3) as v", [to.id, body, randomUUID()]);
  const reply = (from, conversation, body = "Thank you.") => as(from, "select public.send_reward_peer_message($1,$2,$3) as v", [conversation, body, randomUUID()]);
  const inbox = async actor => (await as(actor, "select public.list_reward_peer_contact() as v")).value.conversations;
  const cover = on => query(on
    ? "insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,'regional_rep',$3)"
    : "delete from private.organization_group_steward_roots where organization_id=$1 and user_id=$2 and group_id=$3", [org, people.rep.id, region]);
  const move = (chapter, parent) => query("update private.organization_groups set parent_id=$3 where organization_id=$1 and chapter_id=$2", [org, chapter, parent]);
  const unavailable = expect.objectContaining({ code: "42501", detail: "officer_unavailable" });
  const closed = expect.objectContaining({ code: "22023", detail: "peer_conversation_closed" });

  async function person(name, chapter, { role = null, title = null } = {}) {
    const id = randomUUID(), session = randomUUID();
    await query("insert into auth.users(id, email) values($1, $2)", [id, id + "@example.invalid"]);
    await query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, name]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
    await query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id, user_id) values ($1, $2)", [org, id]);
    if (chapter) await query("insert into public.member_chapter_memberships(user_id, chapter_id, display_title) values ($1, $2, $3)", [id, chapter, title]);
    if (role) {
      await query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return { id, session, name };
  }
  const grant = (who, role) => query("insert into public.organization_role_grants(organization_id,user_id,role) values ($1,$2,$3)", [org, who.id, role]);

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
    await db.connect(); await query("begin");
    org = randomUUID();
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,'Fictional Valley Union')", [org]);
    chapters = Object.fromEntries(["home", "north", "beside"].map(name => [name, `rep-${name}-${org}`]));
    let index = 9870;
    for (const [name, id] of Object.entries(chapters)) await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,$2,$1,$3,$4)", [id, `Fictional ${name}`, org, index += 1]);
    // The rep belongs to "home", outside the region; the region covers "north" through a district below it.
    people = {
      rep: await person("Fictional Rep", chapters.home),
      president: await person("Fictional President", chapters.north, { role: "vp" }),
      trustee: await person("Fictional Trustee", chapters.north, { title: "Trustee" }),
      member: await person("Fictional Member", chapters.north),
      homeOfficer: await person("Fictional Home Officer", chapters.home, { title: "Secretary" }),
      besideOfficer: await person("Fictional Beside Officer", chapters.beside, { title: "Secretary" }),
      besideMember: await person("Fictional Beside Member", chapters.beside),
    };
    await grant(people.rep, "regional_rep");
    await query("set constraints all immediate");
    top = (await query("select id from private.organization_groups where organization_id=$1 and parent_id is null", [org])).rows[0].id;
    region = randomUUID(); district = randomUUID();
    for (const [id, parent, name] of [[region, top, "Region"], [district, region, "District"]]) {
      await query("insert into private.organization_groups(organization_id,id,parent_id,name,kind) values ($1,$2,$3,$4,$4)", [org, id, parent, name]);
    }
    await move(chapters.north, district);
    await cover(true);
    // A Steward's unit is checked at the end of the transaction, and every case here is rolled back.
    await query("set constraints all deferred");
    people.steward = await person("Fictional Steward", chapters.north, { role: "steward" });
  });
  afterEach(async () => { if (db) { await query("rollback"); await db.end(); } });

  it("names the rep in every covered chapter and nowhere else, by name only", async () => {
    const seen = await leadership(people.member);
    expect(seen.regionalReps).toEqual([{ id: people.rep.id, name: "Fictional Rep", canMessage: true }]);
    expect(seen.people.map(row => row.name)).toEqual(["Fictional President", "Fictional Trustee"]);
    expect((await leadership(people.besideMember)).regionalReps).toEqual([]);
    expect((await leadership(people.homeOfficer)).regionalReps).toEqual([]);
    // The role without a region covers nobody (pick A1).
    await cover(false);
    expect((await leadership(people.member)).regionalReps).toEqual([]);
  });

  it("offers the rep the chapters of the region and the officers their members see, without contact details", async () => {
    await as(people.trustee, "select public.set_my_steward_contact_visibility(true, true, 'trustee@example.invalid', '555-0100') as v");
    expect((await officers()).value).toEqual({ chapters: [{ id: chapters.north, name: "Fictional north" }], chapterId: null, chapterName: null, people: [], regionalReps: [] });
    const shown = (await officers(chapters.north)).value;
    expect(shown).toMatchObject({ chapterId: chapters.north, chapterName: "Fictional north", regionalReps: [{ id: people.rep.id, canMessage: false }] });
    expect(shown.people.map(({ name, president, title, canMessage }) => ({ name, president, title, canMessage }))).toEqual([
      { name: "Fictional President", president: true, title: null, canMessage: true },
      { name: "Fictional Trustee", president: false, title: "Trustee", canMessage: true }]);
    expect(JSON.stringify(shown)).not.toMatch(/example\.invalid|555-0100|Steward|Fictional Member/);
    for (const chapter of [chapters.beside, chapters.home, "no-such-chapter"]) {
      expect(await officers(chapter)).toMatchObject({ code: "42501", detail: "chapter_not_covered" });
    }
    // Nobody else has this list, and a rep only after the second sign-in step.
    for (const actor of [people.president, people.steward, people.member]) expect((await officers(null, actor)).code).toBe("42501");
    expect((await as(people.rep, "select public.get_region_chapter_officers() as v", [], { aal: "aal1" })).code).toBe("42501");
    await cover(false);
    expect((await officers()).value.chapters).toEqual([]);
    expect((await officers(chapters.north)).code).toBe("42501");
  });

  it("answers the same when another organization stands beside it, and never opens that organization", async () => {
    const answers = async () => [await officers(), await officers(chapters.north)];
    const before = await answers();
    expect(before[1].value.people).toHaveLength(2);
    const own = org;
    org = randomUUID();
    const foreignChapter = `rep-foreign-${org}`;
    await query("insert into public.organizations(id,slug,name) values ($1::uuid,$1::text,'Fictional Hill Union')", [org]);
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) values ($1,'Fictional north',$1,$2,9880)", [foreignChapter, org]);
    const foreignOfficer = await person("Fictional Foreign Officer", foreignChapter, { title: "Secretary" });
    org = own;
    expect(await answers()).toEqual(before);
    expect(await officers(foreignChapter)).toMatchObject({ code: "42501", detail: "chapter_not_covered" });
    expect(await start(people.rep, foreignOfficer)).toEqual(unavailable);
  });

  it("carries a first message both ways, readable by the two of them only", async () => {
    const toOfficer = await start(people.rep, people.trustee, "May I visit on Monday?");
    expect(toOfficer).toMatchObject({ code: "", value: { created: true, conversation: { peerName: "Fictional Trustee" } } });
    expect((await reply(people.trustee, toOfficer.value.conversation.id)).code).toBe("");
    const toRep = await start(people.member, people.rep, "Who covers us?");
    expect(toRep).toMatchObject({ code: "", value: { created: true, conversation: { peerName: "Fictional Rep" } } });
    expect((await reply(people.rep, toRep.value.conversation.id)).code).toBe("");
    expect((await inbox(people.rep)).map(row => [row.peerName, row.state, row.messages.length]).sort()).toEqual([["Fictional Member", "open", 2], ["Fictional Trustee", "open", 2]]);
    for (const outsider of [people.president, people.steward, people.homeOfficer]) expect(await inbox(outsider)).toEqual([]);
    // A second message continues the same conversation.
    expect((await start(people.rep, people.trustee, "Again.")).value).toMatchObject({ created: false, conversation: { id: toOfficer.value.conversation.id } });
  });

  it("refuses the rep a member or Steward without an office, and every officer outside the region", async () => {
    for (const target of [people.member, people.steward, people.besideOfficer, people.besideMember, people.rep, { id: randomUUID() }]) {
      expect(await start(people.rep, target)).toEqual(unavailable);
    }
    // Their own chapter stays as it was, and the covered chapter's officers gain nothing among themselves.
    expect((await start(people.rep, people.homeOfficer)).code).toBe("");
    expect(await start(people.besideMember, people.rep)).toEqual(unavailable);
    expect(await start(people.president, people.homeOfficer)).toEqual(unavailable);
    const written = await query("select count(*)::int as n from public.member_peer_conversations where $1 in (user_low, user_high)", [people.rep.id]);
    expect(written.rows[0].n).toBe(1);
  });

  it("asks for the coverage again when the message is sent, on both sides", async () => {
    expect((await officers(chapters.north)).value.people).toHaveLength(2);
    expect((await leadership(people.member)).regionalReps).toHaveLength(1);
    await cover(false);
    expect(await start(people.rep, people.trustee)).toEqual(unavailable);
    expect(await start(people.member, people.rep)).toEqual(unavailable);
  });

  it("closes a conversation for both when the chapter leaves the region, keeps it readable, and opens it when it returns", async () => {
    const admin = await person("Fictional Admin", chapters.home);
    await grant(admin, "admin");
    const id = (await start(people.rep, people.trustee, "May I visit on Monday?")).value.conversation.id;
    const endings = [
      [() => move(chapters.north, top), () => move(chapters.north, district)],
      [() => cover(false), () => cover(true)],
      // An Admin takes the role away; the audit entry is what still says who this was.
      [async () => { expect((await as(admin, "select public.set_member_organization_role($1,'regional_rep',false) as v", [people.rep.id])).code).toBe(""); }, async () => {
        await grant(people.rep, "regional_rep");
        await query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,'regional_rep',$3) on conflict do nothing", [org, people.rep.id, region]);
      }],
    ];
    let sent = 1;
    for (const [end, restore] of endings) {
      await end();
      for (const actor of [people.rep, people.trustee]) {
        const [seen] = await inbox(actor);
        expect(seen).toMatchObject({ id, state: "closed", closedReason: actor === people.rep ? "own_coverage_ended" : "rep_coverage_ended" });
        expect(seen.messages).toHaveLength(sent);
        expect(await reply(actor, id)).toEqual(closed);
      }
      expect(await start(people.rep, people.trustee)).toEqual(unavailable);
      await restore();
      expect((await reply(people.trustee, id)).code).toBe("");
      expect((await inbox(people.trustee))[0]).toMatchObject({ state: "open", closedReason: null });
      sent += 1;
    }
  });

  it("names no reason when somebody left the chapter or blocked, and keeps a block across a change of region", async () => {
    const withTrustee = (await start(people.rep, people.trustee)).value.conversation.id;
    const withMember = (await start(people.member, people.rep)).value.conversation.id;
    const seen = async (actor, id) => { const { state, closedReason } = (await inbox(actor)).find(row => row.id === id); return { state, closedReason }; };
    const unexplained = { state: "closed", closedReason: null }, blocked = { state: "blocked_by_viewer", closedReason: null };
    await query("insert into private.member_peer_blocks(blocker_id, blocked_id) values ($1,$2)", [people.member.id, people.rep.id]);
    expect(await seen(people.rep, withMember)).toEqual(unexplained);
    for (const parent of [top, region]) {
      await move(chapters.north, parent);
      expect(await seen(people.member, withMember)).toEqual(blocked);
    }
    expect(await seen(people.rep, withMember)).toEqual(unexplained);
    expect(await start(people.member, people.rep)).toEqual(unavailable);
    // The officer leaves the chapter while the rep still covers it.
    await query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [people.trustee.id]);
    for (const actor of [people.rep, people.trustee]) expect(await seen(actor, withTrustee)).toEqual(unexplained);
  });

  it("lets the rep answer everybody who writes, past the limit for beginning", async () => {
    const writers = [people.member, people.steward];
    for (const n of [1, 2, 3]) writers.push(await person(`Fictional Writer ${n}`, chapters.north));
    for (const officer of [people.president, people.trustee, people.homeOfficer]) expect((await start(people.rep, officer)).code).toBe("");
    for (const writer of writers) {
      const begun = await start(writer, people.rep);
      expect(begun.code).toBe("");
      expect((await reply(people.rep, begun.value.conversation.id)).code).toBe("");
    }
  });

  it("continues with the next chapter of the region when the officer moves there", async () => {
    const id = (await start(people.rep, people.trustee)).value.conversation.id;
    await query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [people.trustee.id]);
    await query("update public.member_profiles set chapter_id=$2 where id=$1", [people.trustee.id, chapters.beside]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id, display_title) values ($1, $2, 'Trustee')", [people.trustee.id, chapters.beside]);
    expect(await reply(people.rep, id)).toEqual(closed);
    expect(await start(people.rep, people.trustee)).toEqual(unavailable);
    await move(chapters.beside, region);
    expect((await start(people.rep, people.trustee, "In your new chapter.")).value).toMatchObject({ created: false, conversation: { id } });
    expect((await query("select chapter_id, scope from public.member_peer_conversations where id=$1", [id])).rows).toEqual([{ chapter_id: chapters.beside, scope: "chapter" }]);
  });

  it("tells the other person in the bell both ways, and the notice leads to the conversation, also without an own chapter", async () => {
    const bell = async (actor, conversation) => {
      const notices = (await as(actor, "select coalesce(jsonb_agg(jsonb_build_object('copy', copy_key, 'conversation', peer_conversation_id, 'org', organization_id) order by created_at), '[]') as v from public.member_notifications where kind='messages'", [])).value;
      return notices.filter(row => row.conversation === conversation);
    };
    const notice = conversation => ({ copy: "peer.message", conversation, org });
    const begun = (await start(people.member, people.rep)).value.conversation.id;
    expect(await bell(people.rep, begun)).toEqual([notice(begun)]);
    expect((await reply(people.rep, begun)).code).toBe("");
    expect(await bell(people.member, begun)).toEqual([notice(begun)]);
    await query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [people.rep.id]);
    await query("update public.member_profiles set chapter_id=null where id=$1", [people.rep.id]);
    expect((await reply(people.member, begun, "Are you still there?")).code).toBe("");
    expect(await bell(people.rep, begun)).toHaveLength(2);
    expect((await inbox(people.rep)).find(row => row.id === begun)).toMatchObject({ state: "open", unreadCount: 2 });
  });

  it("lets the rep read, mark, block and see an attached form like everybody in a conversation", async () => {
    const id = (await start(people.member, people.rep)).value.conversation.id;
    const act = (name, args = "") => as(people.rep, `select public.${name}($1${args}) as v`, [id]);
    expect((await inbox(people.rep))[0].unreadCount).toBe(1);
    expect((await act("mark_peer_conversation_read")).value).toEqual({ unreadCount: 0 });
    expect((await act("mark_peer_conversation_unread")).value).toEqual({ unreadCount: 1 });
    const form = (await query("insert into public.member_forms(user_id,template_key,template_version,status,answers,step) values($1,'fmla_self',1,'draft','{}',0) returning id", [people.rep.id])).rows[0].id;
    const sent = await as(people.rep, "select public.send_conversation_named_item('peer',$1,'My form.','form',$2,$3) as v", [id, form, randomUUID()]);
    expect(sent.code).toBe("");
    const cards = async actor => (await as(actor, "select public.read_conversation_named_items('peer',array[$1::uuid]) as v", [sent.value.message.id])).value.cards.map(row => row.item.id);
    expect(await cards(people.rep)).toEqual([form]);
    // The card gives nobody access to the form, and it goes with the coverage.
    expect(await cards(people.member)).toEqual([]);
    await cover(false);
    expect(await cards(people.rep)).toEqual([]);
    await cover(true);
    expect((await act("set_peer_conversation_block", ",true")).value.state).toBe("blocked_by_viewer");
    expect(await reply(people.member, id)).toEqual(closed);
    expect((await act("set_peer_conversation_block", ",false")).value.state).toBe("open");
  });

  it("shows two reps, and one who holds an office here once", async () => {
    const second = await person("Fictional Second Rep", chapters.beside);
    for (const who of [second, people.president]) {
      await grant(who, "regional_rep");
      await query("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,'regional_rep',$3)", [org, who.id, region]);
    }
    const seen = await leadership(people.member);
    expect(seen.regionalReps.map(row => row.name)).toEqual(["Fictional Rep", "Fictional Second Rep"]);
    expect(seen.people.map(row => [row.name, row.regionalRep])).toEqual([["Fictional President", true], ["Fictional Trustee", false]]);
    // They reach each other through the chapter both cover.
    const between = await start(people.rep, second);
    expect(between.code).toBe("");
    expect((await reply(second, between.value.conversation.id)).code).toBe("");
  });

  it("serves a rep who belongs to no chapter", async () => {
    await query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1", [people.rep.id]);
    await query("update public.member_profiles set chapter_id=null where id=$1", [people.rep.id]);
    expect((await officers(chapters.north)).value.people).toHaveLength(2);
    const sent = await start(people.rep, people.president);
    expect(sent.code).toBe("");
    expect((await reply(people.president, sent.value.conversation.id)).code).toBe("");
    const [seen] = await inbox(people.rep);
    expect(seen.state).toBe("open");
    // One transaction gives both messages one time, so their order says nothing here.
    expect(seen.messages.map(row => row.sentByMe).sort()).toEqual([false, true]);
  });

  it("holds blocks both ways, a deactivated account and the daily limit", async () => {
    await query("insert into private.member_peer_blocks(blocker_id, blocked_id) values ($1,$2)", [people.trustee.id, people.rep.id]);
    await query("insert into private.member_peer_blocks(blocker_id, blocked_id) values ($1,$2)", [people.rep.id, people.member.id]);
    expect(await start(people.rep, people.trustee)).toEqual(unavailable);
    expect(await start(people.member, people.rep)).toEqual(unavailable);
    expect((await officers(chapters.north)).value.people.find(row => row.id === people.trustee.id).canMessage).toBe(false);
    expect((await leadership(people.member)).regionalReps).toEqual([{ id: people.rep.id, name: "Fictional Rep", canMessage: false }]);

    const more = [];
    for (const title of ["One", "Two", "Three"]) more.push(await person(`Fictional ${title}`, chapters.north, { title }));
    for (const target of [people.president, ...more.slice(0, 2)]) expect((await start(people.rep, target)).code).toBe("");
    expect(await start(people.rep, more[2])).toMatchObject({ code: "22023", detail: "officer_contact_limit" });
    expect((await start(people.rep, people.president, "Again.")).code).toBe("");

    await query("update auth.users set banned_until = now() + interval '1 day' where id=$1", [people.rep.id]);
    expect(await start(people.steward, people.rep)).toEqual(unavailable);
    expect((await inbox(people.president))[0].state).toBe("closed");
  });

  it("answers a region of 300 chapters inside the statement limit", async () => {
    await query("insert into public.chapters(id,name,slug,organization_id,order_index) select 'bulk-'||n||'-'||$1::text,'Fictional bulk '||n,'bulk-'||n||'-'||$1::text,$1::uuid,20000+n from generate_series(1,300) n", [org]);
    await query("update private.organization_groups set parent_id=$2 where organization_id=$1 and chapter_id like 'bulk-%'", [org, region]);
    const admin = await person("Fictional Admin", chapters.home);
    await grant(admin, "admin");
    await query("set local statement_timeout = '3s'");
    expect((await officers(chapters.north)).value.chapters).toHaveLength(301);
    expect((await start(people.rep, people.trustee)).code).toBe("");
    expect(await start(people.rep, people.member)).toEqual(unavailable);
  }, 30000);

  it("rolls back to the functions before it and applies again", async () => {
    const id = (await start(people.member, people.rep)).value.conversation.id;
    const run = async (sql) => {
      await query("set local search_path = ''");
      await query(sql.replace(/^begin;$/mu, "").replace(/^commit;$/mu, ""));
      await query("set local search_path = \"$user\", public, extensions");
    };
    const bodies = async () => (await query("select p.oid::regprocedure::text as name, md5(pg_get_functiondef(p.oid)) as hash from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f' order by 1")).rows;
    const seen = new Set();
    const queue = [[findMigrationName(NAME), [...CHANGED, ...CREATED]]];
    while (queue.length) {
      const [from, objects] = queue.shift();
      for (const { name } of laterMigrationsNaming(from, objects)) {
        if (seen.has(name)) continue;
        seen.add(name);
        queue.push([name, named(loadMigrationSql(name))]);
      }
    }
    const later = [...seen].sort();
    const installed = await bodies();
    for (const name of [...later].reverse()) await run(rollbackOf(name));
    await run(rollbackOf(findMigrationName(NAME)));
    expect(await leadership(people.member)).not.toHaveProperty("regionalReps");
    expect((await inbox(people.member))[0]).not.toHaveProperty("closedReason");
    expect((await officers()).code).toBe("42883");
    expect(await start(people.member, people.rep)).toEqual(unavailable);
    expect((await inbox(people.member))[0]).toMatchObject({ id, state: "closed", messages: [{ body: "Hello." }] });
    await run(migration);
    for (const name of later) await run(loadMigrationSql(name));
    expect(await bodies()).toEqual(installed);
    expect((await reply(people.rep, id)).code).toBe("");
  });
});
