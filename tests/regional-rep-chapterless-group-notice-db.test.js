// @vitest-environment node
// #15018: a Regional rep with no chapter on its
// profile posts a notice to the region its desk shows, through the production
// publish routines, and the notice is filed under the first chapter of that
// region by the chapter list's order. Everyone with a profile chapter, and
// every chapterless caller who is not that region's Regional rep, is unchanged.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const GUIDE = JSON.stringify({ version: 1, title: "Choose a meeting time", start: "Read the meeting options", finish: "Bring your preference", steps: [{ type: "action", label: "Check your shift" }] });

describe("Regional rep with no profile chapter posts to its region (#15018): migration text", () => {
  const migration = stripComments(loadMigrationSql("regional_rep_without_profile_chapter_posts_regional_notice"));
  it("guards every redefined function by its catalog md5 and leaves the other notice readers alone", () => {
    for (const sig of ["private.notice_group_publisher_allows(uuid, uuid)", "public.list_notice_audience_groups()",
      "public.publish_group_notice(uuid, text, text, text, uuid)",
      "public.publish_notice_with_decision_guide(text, text, text, text, text, uuid, uuid, uuid, jsonb, uuid)",
      "public.retract_member_broadcast(text)", "public.restore_member_broadcast(text)",
      "public.list_manageable_member_broadcasts(boolean, integer, timestamp with time zone, text)"]) {
      expect(migration).toContain(`unreviewed predecessor: ${sig}`);
    }
    expect(migration).not.toMatch(/function public\.(publish_member_broadcast|publish_chapter_office_notice)/i);
    expect(migration).not.toMatch(/function private\.member_broadcast_manageable/i);
    expect(migration).toContain("order by c.order_index, c.id limit 1");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Regional rep with no profile chapter posts to its region (#15018) on an owned disposable database", () => {
  let db, org, root, north, south, east, northFirst, northSecond, southChapter, northAGroup, nightShift;
  let advisor, chapterless, chapterRep, noRegion, chapterlessAdmin;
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
  const publish = (user, group, title = "Fictional regional notice") => as(user, "select public.publish_group_notice($1,$2,'Fictional notice body for the region.','en',null) v", [group, title]);
  const guided = (user, group) => as(user, "select public.publish_notice_with_decision_guide('Fictional guided notice','Fictional guided body for the region.','en','group',null,null,null,$1,$2::jsonb,$3) v", [group, GUIDE, randomUUID()]);
  const notice = async (id) => (await db.query("select organization_id::text org, chapter_id, audience_scope, access_group_id::text grp, created_by::text by from public.member_broadcasts where id=$1", [id])).rows[0];
  const pickable = async (user) => ((await as(user, "select public.list_notice_audience_groups() v")).value || []).map((row) => row.id);

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "regional-rep-chapterless-notice-proof" });
    await db.connect(); await db.query("begin"); await db.query("set local statement_timeout='30s'");
    [org, root, north, south, east, advisor, chapterless, chapterRep, noRegion, chapterlessAdmin, northAGroup, nightShift] = Array.from({ length: 12 }, () => randomUUID());
    // The North region's first chapter by the list's order is the one created second.
    northFirst = `rcn-north-a-${org}`; northSecond = `rcn-north-b-${org}`; southChapter = `rcn-south-${org}`;
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional chapterless notice proof')", [org, `rcn-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Fictional North A chapter',$1,189102,$4),($2,'Fictional North B chapter',$2,189101,$4),($3,'Fictional South chapter',$3,189103,$4)", [northFirst, northSecond, southChapter, org]);
    await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,null,'Union','union',null),($3,$1,$2,'North','region',null),($4,$1,$2,'South','region',null),($5,$1,$2,'East','region',null),($6,$1,$3,'North A','chapter',$9),($7,$1,$3,'North B','chapter',$10),($8,$1,$4,'South town','chapter',$11)",
      [org, root, north, south, east, northAGroup, randomUUID(), randomUUID(), northFirst, northSecond, southChapter]);
    // A group an Admin made inside a chapter: no chapter of its own, one above it.
    await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,$3,'Night shift','department',null)", [org, nightShift, northAGroup]);
    await person(advisor, southChapter); await person(chapterless, null); await person(chapterRep, southChapter);
    await person(noRegion, null); await person(chapterlessAdmin, null);
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'advisor',$2),($1,$3,'admin',$2)", [org, advisor, chapterlessAdmin]);
    for (const rep of [chapterless, chapterRep, noRegion]) {
      const granted = await as(advisor, "select public.set_member_organization_role($1,'regional_rep',true) v", [rep]);
      expect(granted.code, granted.message).toBe("");
    }
    for (const [rep, region] of [[chapterless, north], [chapterless, east], [chapterRep, north]]) {
      const assigned = await as(advisor, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,true) v", [org, rep, region]);
      expect(assigned.code, assigned.message).toBe("");
    }
  }, 60000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("offers the chapterless rep its regions in the picker, and nobody else's picker changes", async () => {
    expect((await pickable(chapterless)).sort()).toEqual([north, east, nightShift].sort());
    expect((await pickable(chapterRep)).sort()).toEqual([north, nightShift].sort());
    expect(await pickable(noRegion)).toEqual([]);
    expect(await pickable(chapterlessAdmin)).toEqual([]);
  });

  it("files the chapterless rep's notice to its region under the region's first chapter, and refuses the sibling region", async () => {
    const posted = await publish(chapterless, north);
    expect(posted.code, posted.message).toBe("");
    expect(await notice(posted.value.broadcastId)).toEqual({ org, chapter_id: northSecond, audience_scope: "organization", grp: north, by: chapterless });
    expect(await publish(chapterless, south)).toMatchObject({ code: "42501", message: "organization required" });
    expect(await publish(chapterless, null)).toMatchObject({ code: "42501" });
  });

  it("files a notice to a group inside a chapter under that chapter, as a chapter notice", async () => {
    expect(await pickable(chapterless)).toContain(nightShift);
    const posted = await publish(chapterless, nightShift, "Fictional night shift notice");
    expect(posted.code, posted.message).toBe("");
    expect(await notice(posted.value.broadcastId)).toEqual({ org, chapter_id: northFirst, audience_scope: "chapter", grp: nightShift, by: chapterless });
  });

  it("lets the chapterless rep list, archive and restore its own notice, and nobody else's", async () => {
    const mine = (await publish(chapterless, north, "Fictional notice to take back")).value.broadcastId;
    const theirs = (await publish(chapterRep, north, "Fictional notice from a rep with a chapter")).value.broadcastId;
    const listed = async (archived) => ((await as(chapterless, "select public.list_manageable_member_broadcasts($1,50,null,null) v", [archived])).value?.notices || []).map((row) => row.id);
    expect(await listed(false)).toContain(mine);
    expect(await listed(false)).not.toContain(theirs);
    // #15155: a non-author gets the same refusal as every other non-author.
    expect(await as(chapterless, "select public.retract_member_broadcast($1) v", [theirs])).toEqual({ code: "22023", message: "broadcast not found, not yours, or already retracted" });
    expect(await as(chapterless, "select public.retract_member_broadcast($1) v", [mine])).toMatchObject({ code: "", value: { retracted: true } });
    expect(await listed(true)).toContain(mine);
    expect(await as(chapterless, "select public.restore_member_broadcast($1) v", [mine])).toMatchObject({ code: "", value: { restored: true } });
    expect(await listed(false)).toContain(mine);
    // The rep with a profile chapter keeps managing its own notice as before.
    expect(await as(chapterRep, "select public.retract_member_broadcast($1) v", [theirs])).toMatchObject({ code: "", value: { retracted: true } });
  });

  it("posts the same way through the decision-guide writer", async () => {
    const posted = await guided(chapterless, north);
    expect(posted.code, posted.message).toBe("");
    expect(await notice(posted.value.broadcastId)).toMatchObject({ org, chapter_id: northSecond, grp: north, by: chapterless });
    expect((await guided(chapterless, south)).code).toBe("42501");
  });

  it("refuses a region with no chapter below it in plain words, and posts nothing", async () => {
    expect(await publish(chapterless, east)).toEqual({ code: "22023", message: "This group has no chapter yet, so a notice to it has nowhere to be filed." });
    expect((await db.query("select count(*)::int n from public.member_broadcasts where access_group_id=$1", [east])).rows[0].n).toBe(0);
  });

  it("keeps a rep with a profile chapter filing under its own chapter, and refuses chapterless callers outside the rule", async () => {
    const posted = await publish(chapterRep, north);
    expect(posted.code, posted.message).toBe("");
    expect((await notice(posted.value.broadcastId)).chapter_id).toBe(southChapter);
    expect(await publish(noRegion, north)).toMatchObject({ code: "42501", message: "organization required" });
    expect(await publish(chapterlessAdmin, north)).toMatchObject({ code: "42501", message: "organization required" });
    expect((await guided(chapterlessAdmin, north)).code).toBe("42501");
  });

  // #15132 (#15118): the organization comes from the notice
  // row, so an author that joins a second organization still manages its notice,
  // and a chapterless non-author gets 'organization required'.
  it("keeps the chapterless author managing its notice after it joins a second organization (#15132)", async () => {
    const posted = (await publish(chapterless, north, "Fictional notice before a second membership")).value.broadcastId;
    const otherOrg = randomUUID();
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional second organization')", [otherOrg, `rcn-two-${otherOrg}`]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [otherOrg, chapterless]);
    const listed = async (archived) => ((await as(chapterless, "select public.list_manageable_member_broadcasts($1,50,null,null) v", [archived])).value?.notices || []).map((row) => row.id);
    expect(await listed(false)).toContain(posted);
    expect(await as(chapterless, "select public.retract_member_broadcast($1) v", [posted])).toMatchObject({ code: "", value: { retracted: true } });
    expect(await listed(true)).toContain(posted);
    expect(await as(chapterless, "select public.restore_member_broadcast($1) v", [posted])).toMatchObject({ code: "", value: { restored: true } });
    // A caller who did not write it is refused as every other non-author (#15155).
    expect(await as(noRegion, "select public.retract_member_broadcast($1) v", [posted])).toEqual({ code: "22023", message: "broadcast not found, not yours, or already retracted" });
    expect(await as(noRegion, "select public.restore_member_broadcast($1) v", [posted])).toEqual({ code: "22023", message: "archived broadcast not found or not yours" });
    expect(await listed(false)).toContain(posted);
    // Without its membership in the notice's organization, the author manages nothing there.
    await fixture("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [org, chapterless]);
    expect(await as(chapterless, "select public.retract_member_broadcast($1) v", [posted])).toEqual({ code: "22023", message: "broadcast not found, not yours, or already retracted" });
    expect(await listed(false)).not.toContain(posted);
    await fixture("update public.organization_memberships set status='active', revoked_at=null where organization_id=$1 and user_id=$2", [org, chapterless]);
  });

  // #15155 (#15151): an author whose profile chapter moves to
  // another organization keeps its notice in the first; a caller with no
  // organization at all is refused, and receipts stay with the profile organization.
  it("keeps an author managing its notice after its profile chapter moves to another organization (#15155)", async () => {
    const posted = (await publish(chapterRep, north, "Fictional notice before a move")).value.broadcastId;
    const otherOrg = randomUUID(); const otherChapter = `rcn-moved-${otherOrg}`;
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional organization moved to')", [otherOrg, `rcn-moved-${otherOrg}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Fictional moved-to chapter',$1,189105,$2)", [otherChapter, otherOrg]);
    await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active')", [otherOrg, chapterRep]);
    await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now())", [chapterRep, otherChapter]);
    await db.query("update public.member_profiles set chapter_id=$2 where id=$1", [chapterRep, otherChapter]);
    const listed = async (archived) => ((await as(chapterRep, "select public.list_manageable_member_broadcasts($1,50,null,null) v", [archived])).value?.notices || []);
    const row = (await listed(false)).find((notice) => notice.id === posted);
    expect(row).toMatchObject({ id: posted, readCount: null, audienceCount: null });
    // Receipts stay with the profile organization: as an Admin of the
    // organization it moved to, the author still sees no read counts for an
    // organization-wide notice it wrote in the first one.
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2)", [otherOrg, chapterRep]);
    await fixture("insert into public.member_role_chapters(user_id,chapter_id,role) values ($1,$2,'admin')", [chapterRep, otherChapter]);
    const orgWide = `bc-${randomUUID()}`;
    await fixture("insert into public.member_broadcasts(id,sender,title,body,published_at,order_index,created_by,locale,organization_id,chapter_id,audience_scope,access_group_id) values ($1,'Union officers','Fictional organization notice','Fictional organization notice body',now(),-918273,$2,'en',$3,$4,'organization',null)", [orgWide, chapterRep, org, southChapter]);
    expect((await listed(false)).find((notice) => notice.id === orgWide)).toMatchObject({ readCount: null, audienceCount: null });
    expect(await as(chapterRep, "select public.retract_member_broadcast($1) v", [posted])).toMatchObject({ code: "", value: { retracted: true } });
    expect((await listed(true)).map((notice) => notice.id)).toContain(posted);
    expect(await as(chapterRep, "select public.restore_member_broadcast($1) v", [posted])).toMatchObject({ code: "", value: { restored: true } });
    // With its membership in the notice's organization revoked, the author manages nothing there.
    await fixture("update public.organization_memberships set status='revoked', revoked_at=now() where organization_id=$1 and user_id=$2", [org, chapterRep]);
    expect(await as(chapterRep, "select public.retract_member_broadcast($1) v", [posted])).toEqual({ code: "22023", message: "broadcast not found, not yours, or already retracted" });
    expect((await listed(false)).map((notice) => notice.id)).not.toContain(posted);
    // A caller with no active organization at all is refused before anything is read.
    const nobody = randomUUID();
    await db.query("insert into auth.users(id,email) values ($1::uuid,$1::text||'@example.invalid')", [nobody]);
    const session = randomUUID(); sessions.set(nobody, session);
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), nobody]);
    await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, nobody]);
    expect(await as(nobody, "select public.list_manageable_member_broadcasts(false,50,null,null) v")).toEqual({ code: "42501", message: "verified organization session required" });
    expect(await as(nobody, "select public.retract_member_broadcast($1) v", [posted])).toEqual({ code: "42501", message: "organization required" });
  });
});
