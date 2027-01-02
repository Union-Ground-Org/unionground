// @vitest-environment node
//
// #14987, second part: a mention of a Regional rep in a
// whole-chapter channel of a chapter its region covers sends it a name-only
// notice: who mentioned it and the channel's name, never the post's words, and
// the channel does not open to it. Live against a disposable loopback database
// (skipped without SUPABASE_DB_URL), inside one transaction that is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const migration = readFileSync(new URL("../supabase/migrations/20261218264000_regional_rep_name_only_mention_notice.sql", import.meta.url), "utf8");
const BODY_EN = "Only who mentioned you and the channel's name are shared with you. The message stays in the campaign.";

describe("Regional rep name-only mention notice (#14987, T1C): migration text", () => {
  it("guards its predecessors and leaves channel read access alone", () => {
    for (const sig of ["private.prepare_chapter_post_mentions()", "private.produce_channel_post_alerts(uuid)",
      "public.list_channel_mention_candidates(uuid, text, integer)"]) {
      expect(migration).toContain(`unreviewed predecessor: ${sig}`);
    }
    expect(migration).not.toMatch(/function private\.channel_member_can_read_space/i);
    expect(migration).toMatch(/add column regional_notice_user_ids uuid\[\] not null default/);
    expect(migration).toContain("revoke all on function private.regional_rep_covers_chapter(uuid, uuid, text) from public, anon, authenticated, service_role;");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

// [name, chapter key, organization roles]
const ACTORS = [
  ["steward", "a", ["steward"]],
  ["member", "a", []],
  ["rep", "b", ["regional_rep"]],
  ["southRep", "b", ["regional_rep"]],
  ["noRegionRep", "b", ["regional_rep"]],
  ["readerRep", "a", ["regional_rep"]],
  // #15112: a second author named like the Steward, and readers for a busy channel.
  ["twin", "a", []],
  ...Array.from({ length: 9 }, (_, index) => [`reader${index}`, "a", []]),
];

live("Regional rep name-only mention notice (#14987, T1C) on a disposable database", () => {
  let client;
  const ids = Object.fromEntries([
    "org", "root", "north", "south", "groupA", "groupB",
    "space", "staffSpace", "privateSpace", "thread", "staffThread", "privateThread",
    "limitSpace", "limitThread", "twinSpace", "twinThread",
    ...ACTORS.flatMap(([name]) => [name, `${name}Session`]),
  ].map((key) => [key, randomUUID()]));
  const chapter = { a: `rnm-a-${ids.org.slice(0, 8)}`, b: `rnm-b-${ids.org.slice(0, 8)}` };
  let savepoint = 0;

  async function as(name) {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(
      { sub: ids[name], role: "authenticated", session_id: ids[`${name}Session`], aal: "aal2" },
    )]);
    await client.query("set local role authenticated");
  }
  async function attempt(text, values = []) {
    const label = `rnm_${++savepoint}`;
    await client.query(`savepoint ${label}`);
    try {
      const { rows } = await client.query(text, values);
      await client.query(`release savepoint ${label}`);
      return { ok: true, rows, code: null };
    } catch (error) {
      await client.query(`rollback to savepoint ${label}`);
      await client.query(`release savepoint ${label}`);
      return { ok: false, rows: [], code: error.code, message: error.message };
    }
  }
  async function asPostgres(text, values = []) {
    await client.query("reset role");
    return (await client.query(text, values)).rows;
  }
  async function post(name, thread, body, mentions) {
    await as(name);
    const { rows } = await client.query(
      "insert into public.chapter_thread_posts (thread_id, body, mentioned_user_ids) values ($1, $2, $3::uuid[]) returning id",
      [thread, body, mentions],
    );
    const [row] = await asPostgres("select id, mentioned_user_ids, regional_notice_user_ids from public.chapter_thread_posts where id = $1", [rows[0].id]);
    return row;
  }
  async function notices(name) {
    return asPostgres(
      "select title, body, kind, copy_key, notice_channel_thread_id, source_chapter_id from public.member_notifications where user_id = $1 and kind = 'messages' order by created_at, title",
      [ids[name]],
    );
  }
  async function candidates(name, space, limit = 10) {
    await as(name);
    const result = await attempt("select public.list_channel_mention_candidates($1, null, $2) c", [space, limit]);
    await client.query("reset role");
    return result.ok ? result.rows[0].c : result;
  }

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "regional-rep-name-only-mention-proof" });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '60s'");
    await client.query("set local lock_timeout = '15s'");
    for (const [name] of ACTORS) {
      await client.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, '{}')", [ids[name], `${ids[name]}@example.invalid`]);
    }
    await client.query("insert into public.organizations (id, slug, name, created_by) values ($1, $2, 'Fictional mention proof', $3)", [ids.org, `rnm-${ids.org.slice(0, 8)}`, ids.steward]);
    await client.query(
      "insert into public.chapters (id, name, slug, organization_id, is_default, order_index) values ($1, 'Fictional Alder chapter', $1, $3, false, 9921), ($2, 'Fictional Birch chapter', $2, $3, false, 9922)",
      [chapter.a, chapter.b, ids.org],
    );
    await client.query("insert into public.org_security_policy (id, organization_id, require_staff_mfa) values (true, $1, true)", [ids.org]);
    // One union, a North region over chapter A and a South region over chapter B.
    // The organization's root group is created with it; chapters may bring their own groups.
    ids.root = (await client.query("select id from private.organization_groups where organization_id = $1 and parent_id is null", [ids.org])).rows[0].id;
    await client.query("delete from private.organization_groups where organization_id = $1 and parent_id is not null", [ids.org]);
    await client.query(
      `insert into private.organization_groups (id, organization_id, parent_id, name, kind, chapter_id) values
        ($3, $1, $2, 'North', 'region', null), ($4, $1, $2, 'South', 'region', null),
        ($5, $1, $3, 'Alder', 'chapter', $7), ($6, $1, $4, 'Birch', 'chapter', $8)`,
      [ids.org, ids.root, ids.north, ids.south, ids.groupA, ids.groupB, chapter.a, chapter.b],
    );
    for (const [name, key, roles] of ACTORS) {
      const user = ids[name];
      await client.query("insert into auth.sessions (id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [ids[`${name}Session`], user]);
      await client.query("insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at) values ($1, $2, 'Mention proof factor', 'totp', 'verified', now(), now())", [randomUUID(), user]);
      await client.query("insert into public.organization_memberships (organization_id, user_id, status) values ($1, $2, 'active')", [ids.org, user]);
      await client.query("insert into public.member_chapter_memberships (user_id, chapter_id, status) values ($1, $2, 'active')", [user, chapter[key]]);
      await client.query("update public.member_profiles set chapter_id = $2, full_name = $3 where id = $1", [user, chapter[key], `Fictional ${name}`]);
      for (const role of roles) {
        await client.query("insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, $3, $2)", [ids.org, user, role]);
        if (role === "steward") {
          await client.query("insert into public.member_roles (user_id, role, chapter_id) values ($1, $2, $3) on conflict do nothing", [user, role, chapter[key]]);
          await client.query("insert into public.member_role_chapters (user_id, role, chapter_id) values ($1, $2, $3) on conflict do nothing", [user, role, chapter[key]]);
        }
      }
    }
    // rep (a Birch member) covers North, so Alder; readerRep (an Alder member)
    // covers North too and can already read Alder's channel; southRep (a Birch
    // member) covers only South; noRegionRep has the role and no region.
    await client.query(
      "insert into private.organization_group_steward_roots (organization_id, user_id, role, group_id) values ($1, $2, 'regional_rep', $3), ($1, $4, 'regional_rep', $3), ($1, $5, 'regional_rep', $6)",
      [ids.org, ids.rep, ids.north, ids.readerRep, ids.southRep, ids.south],
    );
    for (const [space, thread, visibility, title] of [
      ["space", "thread", "chapter", "Fictional shop floor"],
      ["staffSpace", "staffThread", "staff", "Fictional stewards room"],
      ["privateSpace", "privateThread", "private", "Fictional private room"],
      // #15112: two more whole-chapter channels for the limit.
      ["limitSpace", "limitThread", "chapter", "Fictional break room"],
      ["twinSpace", "twinThread", "chapter", "Fictional lunch room"],
    ]) {
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids.steward, role: "authenticated" })]);
      await client.query("insert into public.chapter_spaces (id, name, visibility) values ($1, $2, $3)", [ids[space], title, visibility]);
      await client.query("insert into public.chapter_threads (id, space_id, title, kind) values ($1, $2, $3, 'topic')", [ids[thread], ids[space], `${title} thread`]);
    }
    await client.query("select set_config('request.jwt.claims', '', true)");
  }, 120_000);

  afterAll(async () => {
    await client?.query("rollback").catch(() => {});
    await client?.end();
  });

  it("sends a covered Regional rep a name-only notice and opens nothing to it", async () => {
    const row = await post("steward", ids.thread, "Fictional secret plan for the shop floor @rep", [ids.rep]);
    expect(row.mentioned_user_ids).toEqual([]);
    expect(row.regional_notice_user_ids).toEqual([ids.rep]);
    const got = await notices("rep");
    expect(got).toEqual([{
      title: "Fictional steward mentioned you in Fictional shop floor", body: BODY_EN, kind: "messages",
      copy_key: "channel.regional_mention", notice_channel_thread_id: null, source_chapter_id: chapter.a,
    }]);
    expect(JSON.stringify(got)).not.toContain("secret plan");
    // #15601: the text that takes its place once the author's account is deleted.
    expect(await asPostgres("select s.account_id, s.title, s.body from private.member_notification_named_accounts s join public.member_notifications n on n.id = s.notification_id where n.user_id = $1", [ids.rep]))
      .toEqual([{ account_id: ids.steward, title: "Deleted account mentioned you in Fictional shop floor", body: BODY_EN }]);
    // The channel stays closed to it.
    expect((await asPostgres("select private.channel_member_can_read_space($1, $2) v", [ids.rep, ids.space]))[0].v).toBe(false);
    await as("rep");
    expect((await client.query("select count(*)::int n from public.chapter_thread_posts where thread_id = $1", [ids.thread])).rows[0].n).toBe(0);
    await client.query("reset role");
  });

  it("does not repeat the notice from the same author about the same channel within ten minutes", async () => {
    await post("steward", ids.thread, "Fictional follow-up @rep", [ids.rep]);
    expect(await notices("rep")).toHaveLength(1);
    // Another author is a separate notice (staff are offered the rep; a member's
    // typed mention still carries only that member's name).
    const later = await post("member", ids.thread, "Fictional note @rep", [ids.rep]);
    expect(later.regional_notice_user_ids).toEqual([ids.rep]);
    const all = await notices("rep");
    expect(all).toHaveLength(2);
    expect(all.map((n) => n.title).sort()).toEqual(["Fictional member mentioned you in Fictional shop floor", "Fictional steward mentioned you in Fictional shop floor"]);
  });

  it("sends nothing outside the region, with no region, to a rep who already reads the channel, or in staff and private channels", async () => {
    const row = await post("steward", ids.thread, "Fictional roll call @southRep @noRegionRep @readerRep", [ids.southRep, ids.noRegionRep, ids.readerRep]);
    expect(row.regional_notice_user_ids).toEqual([]);
    expect(row.mentioned_user_ids).toEqual([ids.readerRep]);
    expect(await notices("southRep")).toEqual([]);
    expect(await notices("noRegionRep")).toEqual([]);
    expect((await notices("readerRep")).map((n) => n.copy_key)).toEqual(["channel.mention"]);
    const before = (await notices("rep")).length;
    const staff = await post("steward", ids.staffThread, "Fictional staff note @rep", [ids.rep]);
    expect(staff.regional_notice_user_ids).toEqual([]);
    expect((await notices("rep")).length).toBe(before);
  });

  it("checks coverage again when it sends, so a removed region or role stops the notice", async () => {
    const row = await post("steward", ids.thread, "Fictional reminder @rep", [ids.rep]);
    expect(row.regional_notice_user_ids).toEqual([ids.rep]);
    await asPostgres("delete from public.member_notifications where user_id = $1", [ids.rep]);
    await asPostgres("delete from private.organization_group_steward_roots where user_id = $1", [ids.rep]);
    await asPostgres("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ids.steward, role: "authenticated" })]);
    await asPostgres("select private.produce_channel_post_alerts($1)", [row.id]);
    expect(await notices("rep")).toEqual([]);
    await asPostgres("insert into private.organization_group_steward_roots (organization_id, user_id, role, group_id) values ($1, $2, 'regional_rep', $3)", [ids.org, ids.rep, ids.north]);
    await asPostgres("delete from public.organization_role_grants where user_id = $1 and role = 'regional_rep'", [ids.rep]);
    await asPostgres("select private.produce_channel_post_alerts($1)", [row.id]);
    expect(await notices("rep")).toEqual([]);
    // Put the role and its region back (revoking the role also clears its region).
    await asPostgres("insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, 'regional_rep', $2)", [ids.org, ids.rep]);
    await asPostgres("insert into private.organization_group_steward_roots (organization_id, user_id, role, group_id) values ($1, $2, 'regional_rep', $3) on conflict do nothing", [ids.org, ids.rep, ids.north]);
    expect((await asPostgres("select private.regional_rep_covers_chapter($1, $2, $3) v", [ids.rep, ids.org, chapter.a]))[0].v).toBe(true);
    await asPostgres("select set_config('request.jwt.claims', '', true)");
  });

  it("offers the covered rep to staff and members in a whole-chapter channel only, marked name only", async () => {
    const offered = await candidates("steward", ids.space);
    expect(offered.filter((c) => c.id === ids.rep)).toEqual([expect.objectContaining({ id: ids.rep, name: "Fictional rep", nameOnly: true })]);
    expect(offered.some((c) => c.id === ids.southRep || c.id === ids.noRegionRep)).toBe(false);
    expect(offered.filter((c) => c.nameOnly).map((c) => c.id)).toEqual([ids.rep]);
    const staffRoom = await candidates("steward", ids.staffSpace);
    expect(Array.isArray(staffRoom) ? staffRoom.some((c) => c.id === ids.rep) : false).toBe(false);
    // A member may mention the rep too, and is told what it receives (T1C).
    const asMember = await candidates("member", ids.space);
    expect(asMember.filter((c) => c.id === ids.rep)).toEqual([expect.objectContaining({ id: ids.rep, nameOnly: true })]);
  });

  it("keys the ten-minute limit on the author, the rep and the channel by id (#15112)", async () => {
    const regionalNotices = async () => (await notices("rep")).filter((n) => n.copy_key === "channel.regional_mention");
    await asPostgres("delete from public.member_notifications where user_id = $1", [ids.rep]);
    await asPostgres("update public.member_profiles set full_name = 'Fictional steward' where id = $1", [ids.twin]);
    await post("steward", ids.limitThread, "Fictional first @rep", [ids.rep]);
    // A different author with the same display name reaches the rep too.
    await post("twin", ids.limitThread, "Fictional second @rep", [ids.rep]);
    expect((await regionalNotices()).map((n) => n.title)).toEqual(["Fictional steward mentioned you in Fictional break room", "Fictional steward mentioned you in Fictional break room"]);
    // A renamed author, or a renamed channel, does not reset the limit.
    await asPostgres("update public.member_profiles set full_name = 'Fictional steward renamed' where id = $1", [ids.steward]);
    await post("steward", ids.limitThread, "Fictional third @rep", [ids.rep]);
    await asPostgres("update public.chapter_spaces set name = 'Fictional break room renamed' where id = $1", [ids.limitSpace]);
    await post("twin", ids.limitThread, "Fictional fourth @rep", [ids.rep]);
    expect(await regionalNotices()).toHaveLength(2);
    // Another channel is its own limit.
    await post("steward", ids.twinThread, "Fictional fifth @rep", [ids.rep]);
    expect((await regionalNotices()).map((n) => n.title).sort()).toEqual([
      "Fictional steward mentioned you in Fictional break room", "Fictional steward mentioned you in Fictional break room",
      "Fictional steward renamed mentioned you in Fictional lunch room"].sort());
    await asPostgres("update public.member_profiles set full_name = 'Fictional steward' where id = $1", [ids.steward]);
  });

  it("keeps room for the covered rep in a busy channel at the clients' limit (#15112)", async () => {
    for (let index = 0; index < 9; index += 1) await post(`reader${index}`, ids.thread, `Fictional reader post ${index}`, []);
    for (const caller of ["member", "steward"]) {
      const offered = await candidates(caller, ids.space, 8);
      expect(offered, caller).toHaveLength(8);
      expect(offered.filter((c) => c.nameOnly).map((c) => c.id), caller).toEqual([ids.rep]);
      expect(offered.at(-1), caller).toMatchObject({ id: ids.rep, nameOnly: true });
    }
  });

  it("offers only people the save step keeps, never the author (#15112)", async () => {
    for (const caller of ["member", "steward"]) {
      const offered = await candidates(caller, ids.space, 10);
      expect(offered.some((c) => c.id === ids[caller]), caller).toBe(false);
      const row = await post(caller, ids.thread, "Fictional roll call", offered.map((c) => c.id));
      expect([...row.regional_notice_user_ids].sort(), caller).toEqual(offered.filter((c) => c.nameOnly).map((c) => c.id).sort());
      expect([...row.mentioned_user_ids].sort(), caller).toEqual(offered.filter((c) => !c.nameOnly).map((c) => c.id).sort());
    }
  });
});
