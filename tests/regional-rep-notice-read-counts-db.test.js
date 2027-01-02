// @vitest-environment node
// #15717: the Regional rep who wrote a regional notice reads how many people
// can read it and how many did, like the other roles, and never who. Nobody
// else gains or loses a count, and a failed count leaves the notice listed.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

describe("Regional rep notice counts (#15717): migration text", () => {
  const migration = stripComments(loadMigrationSql("regional_rep_reads_own_notice_counts"));
  it("changes the notice list alone, and leaves the reader names where they were", () => {
    expect(migration.match(/create or replace function [\w.]+/gi)).toEqual(["create or replace function public.list_manageable_member_broadcasts"]);
    expect(migration).toContain("unreviewed predecessor: public.list_manageable_member_broadcasts");
    expect(migration).toContain("private.regional_group_covers(organization_id, access_group_id)");
    expect(migration).toContain("'readersAvailable', can_read_receipts");
    expect(migration).not.toMatch(/\b(grant|revoke|create table|alter table|create policy)\b/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Regional rep notice counts (#15717) on an owned disposable database", () => {
  let db, org, otherOrg, root, north, south, northChapter, northTown, southChapter, otherChapter;
  let advisor, chapterless, chapterRep, southRep, admin, president, reader, unread, southMember;
  const sessions = new Map();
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
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, chapter]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, id]);
    if (chapter) await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [id, chapter]);
    const session = randomUUID(); sessions.set(id, session);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, id]);
  }
  // A change that lasts for one test only.
  async function during(change, check) {
    await db.query("savepoint during");
    try { await change(); await check(); } finally { await db.query("rollback to savepoint during"); }
  }
  const publish = async (user, group, title = "Fictional regional notice") => {
    const posted = await as(user, "select public.publish_group_notice($1,$2,'Fictional notice body for the region.','en',null) v", [group, title]);
    expect(posted.code, posted.message).toBe("");
    return posted.value.broadcastId;
  };
  const read = async (id, ...people) => {
    for (const user of people) await fixture("insert into public.member_broadcast_receipts(broadcast_id,user_id,read_at) values ($1,$2,now())", [id, user]);
  };
  const list = async (user, archived = false) => {
    const answer = await as(user, "select public.list_manageable_member_broadcasts($1,50,null,null) v", [archived]);
    expect(answer.code, answer.message).toBe("");
    return answer.value.notices;
  };
  const counts = async (user, id, archived = false) => {
    const row = (await list(user, archived)).find((notice) => notice.id === id);
    return row && { read: row.readCount, audience: row.audienceCount, failed: row.countsFailed, readers: row.readersAvailable };
  };
  const NONE = { read: null, audience: null, failed: false, readers: false };
  const SEEN = { read: 1, audience: 3, failed: false, readers: false };
  const anchor = async (rep, region, on) => {
    const set = await as(advisor, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,$4) v", [org, rep, region, on]);
    expect(set.code, set.message).toBe("");
  };
  const role = async (rep, on) => {
    const set = await as(advisor, "select public.set_member_organization_role($1,'regional_rep',$2) v", [rep, on]);
    expect(set.code, set.message).toBe("");
  };
  const joinOther = async (user) => {
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [otherOrg, user]);
  };

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "regional-rep-notice-counts-proof" });
    await db.connect(); await db.query("begin"); await db.query("set local statement_timeout='30s'");
    [org, otherOrg, root, north, south, advisor, chapterless, chapterRep, southRep, admin, president, reader, unread, southMember] = Array.from({ length: 14 }, () => randomUUID());
    northChapter = `rrc-north-${org}`; northTown = `rrc-town-${org}`; southChapter = `rrc-south-${org}`; otherChapter = `rrc-other-${org}`;
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional notice counts proof'),($3,$4,'Fictional second organization')", [org, `rrc-${org}`, otherOrg, `rrc-two-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Fictional North chapter',$1,189201,$5),($2,'Fictional North town chapter',$2,189202,$5),($3,'Fictional South chapter',$3,189203,$5),($4,'Fictional other chapter',$4,189204,$6)", [northChapter, northTown, southChapter, otherChapter, org, otherOrg]);
    await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,null,'Union','union',null),($3,$1,$2,'North','region',null),($4,$1,$2,'South','region',null),($5,$1,$3,'North chapter','chapter',$8),($6,$1,$3,'North town','chapter',$9),($7,$1,$4,'South chapter','chapter',$10)",
      [org, root, north, south, randomUUID(), randomUUID(), randomUUID(), northChapter, northTown, southChapter]);
    await person(chapterless, null);
    for (const user of [advisor, chapterRep, southRep, southMember]) await person(user, southChapter);
    for (const user of [reader, president]) await person(user, northChapter);
    await person(unread, northTown); await person(admin, southChapter);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$2),($1,$3,'admin',$2)", [org, advisor, admin]);
    await fixture("insert into public.member_role_chapters(user_id,chapter_id,role) values ($1,$2,'admin'),($3,$4,'vp')", [admin, southChapter, president, northChapter]);
    for (const rep of [chapterless, chapterRep, southRep]) await role(rep, true);
    for (const [rep, region] of [[chapterless, north], [chapterRep, north], [southRep, south]]) await anchor(rep, region, true);
  }, 60000);
  // Each test's notices go again, so nobody meets the limit of five a day.
  beforeEach(async () => { await db.query("savepoint one_test"); });
  afterEach(async () => { await db.query("rollback to savepoint one_test"); });
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("shows the rep the counts of its own regional notice, with and without a chapter on its profile", async () => {
    for (const rep of [chapterless, chapterRep]) {
      const id = await publish(rep, north);
      expect(await counts(rep, id)).toEqual({ ...SEEN, read: 0 });
      // A receipt from outside the region is not counted, for any role.
      await read(id, reader, southMember);
      expect(await counts(rep, id)).toEqual(SEEN);
    }
  });

  it("gives the same numbers as an Admin reads for the same region, who also keeps the reader names", async () => {
    const id = await publish(admin, north, "Fictional notice from an Admin");
    await read(id, reader, southMember);
    expect(await counts(admin, id)).toEqual({ ...SEEN, readers: true });
    expect((await as(admin, "select public.get_member_notice_receipts($1) v", [id])).value).toMatchObject({ readCount: 1, audienceCount: 3 });
  });

  it("answers the page with the numbers the one-notice functions give, whatever the destination", async () => {
    // The President's chapter notices, and the Admin's to the organization, a region and its own chapter.
    const made = [];
    for (const [user, chapter, scope] of [[president, northChapter, "chapter"], [admin, southChapter, "chapter"], [admin, southChapter, "organization"], [president, northChapter, "chapter"]]) {
      const id = `rrc-${randomUUID()}`;
      await fixture("insert into public.member_broadcasts(id,sender,title,body,published_at,order_index,created_by,locale,organization_id,chapter_id,audience_scope) values ($1,'Union officers','Fictional notice','Fictional notice body',now(),$6,$2,'en',$3,$4,$5)", [id, user, org, chapter, scope, -918300 - made.length]);
      made.push([user, id]);
    }
    for (const [user, group] of [[admin, north], [admin, south], [chapterRep, north], [chapterRep, north]]) made.push([user, await publish(user, group)]);
    await read(made[0][1], reader, southMember); await read(made[2][1], reader, unread, southMember); await read(made[4][1], reader); await read(made[7][1], unread, reader);
    const seen = [];
    for (const [user, id] of made) {
      const { rows: [one] } = await db.query("select private.member_notice_read_count($1)::int as read, private.member_scoped_notice_audience_count($1)::int as audience", [id]);
      expect(await counts(user, id)).toMatchObject({ ...one, failed: false, readers: user !== chapterRep });
      seen.push(one.read);
    }
    expect(seen).toEqual([1, 0, 3, 0, 1, 0, 0, 2]);
  });

  it("keeps the names of the readers from the rep", async () => {
    for (const rep of [chapterless, chapterRep]) {
      const id = await publish(rep, north);
      await read(id, reader);
      expect(await as(rep, "select public.get_member_notice_receipts($1) v", [id])).toEqual({ code: "42501", message: "notice publisher role required" });
    }
  });

  it("shows nothing of it to a rep of another region, another author in the region, or a member", async () => {
    const id = await publish(chapterless, north);
    for (const user of [southRep, chapterRep, reader, southMember, president]) expect(await counts(user, id)).toBeUndefined();
    for (const user of [southRep, reader]) expect((await as(user, "select public.get_member_notice_receipts($1) v", [id])).code).toMatch(/^(42501|22023)$/);
  });

  it("stops the counts, not the notice, when the region moves away or the role ends", async () => {
    const id = await publish(chapterless, north);
    const mine = await publish(chapterRep, north);
    for (const [rep, notice] of [[chapterless, id], [chapterRep, mine]]) {
      await read(notice, reader);
      expect(await counts(rep, notice)).toEqual(SEEN);
      await during(async () => { await anchor(rep, north, false); await anchor(rep, south, true); }, async () => expect(await counts(rep, notice)).toEqual(NONE));
      await during(() => role(rep, false), async () => expect(await counts(rep, notice)).toEqual(NONE));
      await during(() => fixture("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [org, rep]), async () => {
        const answer = await as(rep, "select public.list_manageable_member_broadcasts(false,50,null,null) v");
        expect(answer.value?.notices ?? []).toEqual([]);
      });
      expect(await counts(rep, notice)).toEqual(SEEN);
    }
  });

  it("follows the one current organization of an account that belongs to two", async () => {
    const id = await publish(chapterless, north); await read(id, reader);
    const mine = await publish(chapterRep, north); await read(mine, reader);
    // No chapter on the profile and two organizations: the account names none, so no counts.
    await during(() => joinOther(chapterless), async () => expect(await counts(chapterless, id)).toEqual(NONE));
    await during(async () => {
      await joinOther(chapterRep);
      expect(await counts(chapterRep, mine)).toEqual(SEEN);
      // The profile moves to the other organization, where the account is even an Admin.
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now())", [chapterRep, otherChapter]);
      await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [otherOrg, chapterRep]);
      await fixture("insert into public.member_role_chapters(user_id,chapter_id,role) values ($1,$2,'admin')", [chapterRep, otherChapter]);
      await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [chapterRep, otherChapter]);
    }, async () => expect(await counts(chapterRep, mine)).toEqual(NONE));
  });

  it("shows no counts for an archived notice, as for every role", async () => {
    const id = await publish(chapterless, north); await read(id, reader);
    expect(await as(chapterless, "select public.retract_member_broadcast($1) v", [id])).toMatchObject({ code: "" });
    expect(await counts(chapterless, id, true)).toEqual(NONE);
  });

  it.each([
    ["fails", "begin raise exception 'broken count' using errcode = 'XX000'; end"],
    ["takes longer than the statement limit", "begin perform pg_catalog.pg_sleep(5); return true; end"],
  ])("lists the notices and says so when a count %s", async (_case, body) => {
    const id = await publish(chapterless, north);
    const theirs = await publish(admin, north, "Fictional notice from an Admin");
    const outside = await publish(chapterRep, north);
    await during(async () => {
      await anchor(chapterRep, north, false);
      await db.query(`create or replace function private.member_scoped_notice_in_audience(p_user uuid, p_notice public.member_broadcasts) returns boolean language plpgsql stable security definer set search_path = '' as $f$ ${body}; $f$`);
      await db.query("set local statement_timeout = '1500ms'");
    }, async () => {
      expect(await counts(chapterless, id)).toEqual({ ...NONE, failed: true });
      expect(await counts(admin, theirs)).toEqual({ ...NONE, failed: true, readers: true });
      expect(await counts(chapterRep, outside)).toEqual(NONE);
    });
  });

  // A slow list must still end at the limit, and never start again without one.
  it("ends the call at the statement limit when the list itself is slow", async () => {
    await publish(chapterless, north);
    await db.query("create or replace function private.regional_group_covers(p_org uuid, p_group uuid) returns boolean language plpgsql stable security definer set search_path = '' as $f$ begin perform pg_catalog.pg_sleep(5); return true; end; $f$");
    await db.query("set local statement_timeout = '1500ms'");
    expect(await as(chapterless, "select public.list_manageable_member_broadcasts(false,50,null,null) v")).toMatchObject({ code: "57014" });
  });
});
