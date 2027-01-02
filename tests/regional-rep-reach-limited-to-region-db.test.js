// @vitest-environment node
// #14659: a Regional rep's
// People and Neuro Map reach is limited to its assigned region, a grant with
// no region reaches nothing (A1), a chapter-level Regional rep grant is refused
// from a chapter role change and from an invitation's starting access (B1),
// and an Advisor with assigned groups assigns a region only at or below one of
// them (C1).
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseCalendarHolds } from "./helpers/release-calendar-holds.js";

const migration = readFileSync(new URL("../supabase/migrations/20261218229000_regional_rep_reach_limited_to_region.sql", import.meta.url), "utf8");
const B1 = "A Regional rep is given a region by an Advisor or admin, not a chapter. Nothing was changed.";
const C1 = "That region is outside the groups you advise. Choose a region at or below one of them. Nothing was changed.";

describe("Regional rep reach limited to its region (#14659): migration text", () => {
  it("guards every redefined function by its catalog md5 and carries the owner's refusal", () => {
    for (const sig of [
      "public.set_member_chapter_role(uuid, text, text, boolean)",
      "public.create_member_invitation(text, text, text, text, text, text, uuid)",
      "public.set_organization_group_role_anchor(uuid, uuid, text, uuid, boolean)",
      "public.get_organization_intelligence_snapshot(text)",
    ]) expect(migration).toContain(`unreviewed predecessor: ${sig}`);
    expect(migration.split(B1).length - 1).toBe(2);
    expect(migration).toContain(C1);
    expect(migration).not.toMatch(/function public\.set_member_organization_role/i);
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("Regional rep reach limited to its region (#14659) on an owned disposable database", () => {
  let db, org, root, north, south, subNorth, northChapter, southChapter;
  let admin, advisor, scopedAdvisor, rep, noRegionRep, chapterRep, northMember, southMember, target;
  const sessions = new Map();
  const lists = {};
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
  const page = (user, chapterId) => as(user, "select public.get_coordinator_people_page($1,$2) v", [lists[chapterId], {}]);
  const snapshot = (user, hat) => as(user, "select public.get_organization_intelligence_snapshot($1) v", [hat]);
  const anchor = (caller, user, group, enabled = true) => as(caller, "select public.set_organization_group_role_anchor($1,$2,'regional_rep',$3,$4) v", [org, user, group, enabled]);
  const activeIn = async (chapterId) => (await db.query(
    "select m.user_id::text id from public.member_chapter_memberships m join public.organization_memberships o on o.user_id=m.user_id and o.organization_id=$2 and o.status='active' where m.chapter_id=$1 and m.status='active' order by 1",
    [chapterId, org])).rows.map((row) => row.id);

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    db = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "regional-rep-reach-proof" });
    await db.connect(); await db.query("begin"); await db.query("set local statement_timeout='30s'");
    // The Neuro Map switch is held on the release calendar; released only inside this rolled-back transaction.
    await releaseCalendarHolds(db);
    [org, root, north, south, subNorth, admin, advisor, scopedAdvisor, rep, noRegionRep, chapterRep, northMember, southMember, target] = Array.from({ length: 14 }, () => randomUUID());
    northChapter = `reach-north-${org}`; southChapter = `reach-south-${org}`;
    const users = [admin, advisor, scopedAdvisor, rep, noRegionRep, chapterRep, northMember, southMember, target];
    // Officers and the North member live in North; everyone else in South.
    const home = (user) => ([admin, advisor, scopedAdvisor, rep, noRegionRep, northMember].includes(user) ? northChapter : southChapter);
    await db.query("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id", [users]);
    await fixture("insert into public.organizations(id,slug,name) values ($1,$2,'Fictional reach proof')", [org, `reach-${org}`]);
    await fixture("insert into public.chapters(id,name,slug,order_index,organization_id) values ($1,'Fictional North chapter',$1,188901,$3),($2,'Fictional South chapter',$2,188902,$3)", [northChapter, southChapter, org]);
    await fixture("insert into private.organization_groups(id,organization_id,parent_id,name,kind,chapter_id) values ($2,$1,null,'Union','union',null),($3,$1,$2,'North','region',null),($4,$1,$2,'South','region',null),($5,$1,$3,'North hills','region',null),($6,$1,$3,'North city','chapter',$8),($7,$1,$4,'South town','chapter',$9)",
      [org, root, north, south, subNorth, randomUUID(), randomUUID(), northChapter, southChapter]);
    for (const user of users) {
      await db.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [user, home(user), `Fictional person ${user.slice(0, 8)}`]);
      await fixture("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [org, user]);
      await fixture("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values ($1,$2,'active',true,now()) on conflict(user_id,chapter_id) do update set status='active'", [user, home(user)]);
      const session = randomUUID(); sessions.set(user, session);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), user]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, user]);
    }
    await fixture("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values ($1,$2,'admin',$2),($1,$3,'advisor',$2),($1,$4,'advisor',$2),($1,$5,'regional_rep',$2),($1,$6,'regional_rep',$2),($1,$7,'regional_rep',$2)",
      [org, admin, advisor, scopedAdvisor, rep, noRegionRep, target]);
    // The scoped Advisor advises North; the rep covers North; a chapter-level
    // grant made before #14659 refused new ones stands for the legacy case.
    await fixture("insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id) values ($1,$2,'advisor',$3)", [org, scopedAdvisor, north]);
    expect(await anchor(admin, rep, north)).toMatchObject({ code: "", value: { changed: true } });
    await fixture("insert into public.member_role_chapters(user_id,chapter_id,role) values ($1,$2,'regional_rep')", [chapterRep, southChapter]);
    for (const chapterId of [northChapter, southChapter]) {
      const created = await as(admin, "select public.save_coordinator_people_setup($1) v", [{ requestId: randomUUID(), chapterId, name: "Fictional welcome calls", stages: [] }]);
      expect(created.code, created.message).toBe("");
      lists[chapterId] = created.value.id;
    }
    await db.query("insert into public.organization_setting_values(organization_id, setting_key, value) values ($1,'features.intelligence.neuro_map','true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value", [org]);
    await db.query("insert into public.organization_relationships(organization_id,source_user_id,target_user_id,relationship_kind,strength,created_by,updated_by) values ($1,$2,$3,'works_with',4,$4,$4),($1,$2,$5,'works_with',3,$4,$4)", [org, northMember, rep, admin, southMember]);
    await db.query("insert into public.organization_topic_progress(organization_id,member_user_id,topic_key,topic_label,progress_state,progress,updated_by) values ($1,$2,'workplace_mapping','Workplace mapping','developing',65,$4),($1,$3,'workplace_mapping','Workplace mapping','developing',40,$4)", [org, northMember, southMember, admin]);
  }, 60000);
  afterAll(async () => { if (db) { await db.query("rollback"); await db.end(); } });

  it("opens the People list only in a chapter the rep's region covers; no region and a chapter grant reach nothing", async () => {
    expect((await page(rep, northChapter)).code).toBe("");
    expect((await page(rep, southChapter)).code).toBe("42501");
    for (const user of [noRegionRep, chapterRep]) {
      for (const chapterId of [northChapter, southChapter]) expect((await page(user, chapterId)).code, chapterId).toBe("42501");
    }
  });

  it("limits the Neuro Map under the Regional rep hat to members of the region's chapters", async () => {
    const asRep = await snapshot(rep, "regional_rep");
    expect(asRep.code, asRep.message).toBe("");
    const northIds = await activeIn(northChapter);
    expect(asRep.value.relationshipNodes.map((node) => node.id).sort()).toEqual(northIds);
    expect(asRep.value.relationshipNodes.map((node) => node.id)).not.toContain(southMember);
    expect(asRep.value.relationships.map((row) => [row.sourceId, row.targetId])).toEqual([[northMember, rep]]);
    expect(asRep.value.topicProgress.map((row) => row.memberId)).toEqual([northMember]);
    const asAdmin = await snapshot(admin, "admin");
    expect(asAdmin.value.relationshipNodes.map((node) => node.id)).toContain(southMember);
    expect(asAdmin.value.relationships).toHaveLength(2);
    expect(asAdmin.value.topicProgress).toHaveLength(2);
    const noRegion = await snapshot(noRegionRep, "regional_rep");
    expect(noRegion.code, noRegion.message).toBe("");
    expect([noRegion.value.relationshipNodes, noRegion.value.relationships, noRegion.value.topicProgress]).toEqual([[], [], []]);
    expect((await snapshot(chapterRep, "regional_rep")).code).toBe("42501");
  });

  it("refuses a chapter-level Regional rep grant in plain words, and still removes an old one (B1)", async () => {
    for (const caller of [admin, advisor]) {
      expect(await as(caller, "select public.set_member_chapter_role($1,$2,'regional_rep',true) v", [northMember, northChapter])).toEqual({ code: "22023", message: B1 });
    }
    expect((await db.query("select count(*)::int n from public.member_role_chapters where user_id=$1 and role='regional_rep'", [northMember])).rows[0].n).toBe(0);
    const removed = await as(admin, "select public.set_member_chapter_role($1,$2,'regional_rep',false) v", [chapterRep, southChapter]);
    expect(removed.code, removed.message).toBe("");
    expect((await db.query("select count(*)::int n from public.member_role_chapters where user_id=$1 and role='regional_rep'", [chapterRep])).rows[0].n).toBe(0);
    // Other chapter roles are unchanged.
    expect((await as(admin, "select public.set_member_chapter_role($1,$2,'coordinator',true) v", [northMember, northChapter])).code).toBe("");
  });

  it("refuses Regional rep starting access on an invitation in plain words (B1)", async () => {
    const invite = (role) => as(admin, "select public.create_member_invitation($1,'Fictional invitee',$2,$3,'en',$4,null) v",
      [`invitee-${randomUUID()}@example.invalid`, northChapter, role, createHash("sha256").update(randomUUID()).digest("hex")]);
    expect(await invite("regional_rep")).toEqual({ code: "22023", message: B1 });
    expect(await invite(" Regional_Rep ")).toEqual({ code: "22023", message: B1 });
    expect((await db.query("select count(*)::int n from public.member_invitations where chapter_id=$1 and initial_role='regional_rep'", [northChapter])).rows[0].n).toBe(0);
    const coordinator = await invite("coordinator");
    expect(coordinator.message ?? "").not.toBe(B1);
  });

  it("lets an Advisor with assigned groups assign a region only at or below them; one with none, anywhere (C1)", async () => {
    expect(await anchor(scopedAdvisor, target, south)).toEqual({ code: "42501", message: C1 });
    expect(await anchor(scopedAdvisor, target, subNorth)).toMatchObject({ code: "", value: { changed: true } });
    expect(await anchor(scopedAdvisor, target, north)).toMatchObject({ code: "", value: { changed: true } });
    expect(await anchor(advisor, target, south)).toMatchObject({ code: "", value: { changed: true } });
    expect(await anchor(admin, target, subNorth, false)).toMatchObject({ code: "", value: { changed: true } });
    // Removing is not limited by the Advisor's groups.
    expect(await anchor(scopedAdvisor, target, south, false)).toMatchObject({ code: "", value: { changed: true } });
    expect((await db.query("select group_id::text g from private.organization_group_steward_roots where organization_id=$1 and user_id=$2 and role='regional_rep' order by 1", [org, target])).rows.map((row) => row.g)).toEqual([north]);
  });
});
