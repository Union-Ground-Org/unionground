// @vitest-environment node
//
// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): removing
// a Knowledge collection or one of its links keeps the row. Staff who could
// remove it see it in the archive list and can restore it; a restore changes
// no article it points to. Everything runs in one transaction that is rolled
// back.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const n = (suffix) => `50912411-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const ID = {
  org: n(1),
  officer: n(101), steward: n(102), member: n(103),
  officerSession: n(901), stewardSession: n(902), memberSession: n(903),
  article: n(301), secondArticle: n(302), otherChapterArticle: n(303), lapsedFile: n(401),
};
const CHAPTER = "knowledge-archive-proof-main";
const OTHER_CHAPTER = "knowledge-archive-proof-west";
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("archiving Knowledge collections and links on a disposable database", () => {
  let db;
  const sessions = {
    officer: [ID.officer, ID.officerSession],
    steward: [ID.steward, ID.stewardSession],
    member: [ID.member, ID.memberSession],
  };

  async function as(who, sql, values = []) {
    await db.query("savepoint as_person");
    try {
      const [sub, session] = sessions[who];
      const claims = { sub, role: "authenticated", session_id: session, aal: "aal2" };
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await db.query("set local role authenticated");
      const rows = (await db.query(sql, values)).rows;
      await db.query("reset role");
      await db.query("release savepoint as_person");
      return rows;
    } catch (error) {
      await db.query("rollback to savepoint as_person");
      await db.query("reset role");
      throw error;
    }
  }

  async function refusal(who, sql, values = []) {
    try {
      await as(who, sql, values);
    } catch (error) {
      return { code: error.code, message: error.message };
    }
    return null;
  }

  const one = async (who, sql, values) => (await as(who, sql, values))[0].v;
  const audits = async (eventType) => (await db.query(
    "select count(*)::int c from public.organization_audit_events where organization_id = $1 and event_type = $2",
    [ID.org, eventType],
  )).rows[0].c;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "knowledge-collection-archive-proof" });
    await db.connect();
    await db.query("begin");
    await db.query("set local statement_timeout = '60s'");
    await db.query("set local lock_timeout = '15s'");
    for (const [who, [user, session]] of Object.entries(sessions)) {
      await db.query("insert into auth.users(id, email, email_confirmed_at) values ($1, $2, now())", [user, `knowledge-archive-${who}@example.invalid`]);
      await db.query("insert into auth.sessions(id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [session, user]);
      await db.query("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values (gen_random_uuid(), $1, 'Archive proof', 'totp', 'verified', now(), now())", [user]);
    }
    await db.query("insert into public.organizations(id, slug, name, created_by) values ($1, 'knowledge-archive-proof', 'Fictional Tamarack Valley Local', $2)", [ID.org, ID.officer]);
    await db.query("insert into public.chapters(id, name, slug, organization_id, is_default, order_index) values ($1, 'Tamarack Valley Main', $1, $3, false, 9983), ($2, 'Tamarack Valley West', $2, $3, false, 9984)", [CHAPTER, OTHER_CHAPTER, ID.org]);
    for (const user of [ID.officer, ID.steward, ID.member]) {
      await db.query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [ID.org, user]);
      await db.query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [user, CHAPTER]);
      await db.query("update public.member_profiles set chapter_id = $2 where id = $1", [user, CHAPTER]);
    }
    await db.query("insert into public.organization_role_grants(organization_id, user_id, role, granted_by) values ($1, $2, 'steward', $2), ($1, $2, 'admin', $2), ($1, $3, 'steward', $2)", [ID.org, ID.officer, ID.steward]);
    await db.query(`
      insert into public.member_kb_articles (
        id, slug, kind, title, article_ref, body, keywords, order_index,
        chapter_id, status, is_sample, version, created_by, updated_by, content_origin
      ) values
        ($1, 'archive-proof-overtime', 'faq', 'Overtime', 'Article 12', 'Fictional overtime clause.', '{}', 1, $4, 'draft', false, 1, $5, $5, 'authored'),
        ($2, 'archive-proof-leave', 'faq', 'Leave', 'Article 14', 'Fictional leave clause.', '{}', 2, $4, 'draft', false, 1, $5, $5, 'authored'),
        ($3, 'archive-proof-west', 'faq', 'West hours', 'Article 3', 'Fictional west clause.', '{}', 3, $6, 'draft', false, 1, $5, $5, 'authored')
    `, [ID.article, ID.secondArticle, ID.otherChapterArticle, CHAPTER, ID.officer, OTHER_CHAPTER]);
    // An organization-storage file with no current upload verdict: the
    // Collections list never shows a placement of it.
    await db.query("insert into public.organization_knowledge_files(id, organization_id, title, file_name, byte_size, storage_path, review_status, scan_status, index_status) values ($1, $2, 'Lapsed contract scan', 'contract.pdf', 100, $3, 'approved', 'clean', 'failed')", [ID.lapsedFile, ID.org, `org/${ID.org}/${ID.lapsedFile}/contract.pdf`]);
  }, 60_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  let collectionId;
  let placementId;

  it("archives a removed link, lists it for staff and restores it in place", async () => {
    const created = await one("officer", "select public.save_knowledge_collection(null, 'Contract basics', 'Start here', 'organization', 'chapter', $1) v", [CHAPTER]);
    collectionId = created.find((entry) => entry.title === "Contract basics").id;
    await one("officer", "select public.set_knowledge_collection_item($1, 'kb_article', $2, true, 30, $3) v", [collectionId, ID.article, CHAPTER]);
    const placed = await one("officer", "select public.set_knowledge_collection_item($1, 'kb_article', $2, true, 40, $3) v", [collectionId, ID.secondArticle, CHAPTER]);
    placementId = placed.find((entry) => entry.id === collectionId).items.find((item) => item.itemId === ID.article).id;
    const articleBefore = (await db.query("select status, version, updated_at from public.member_kb_articles where id = $1", [ID.article])).rows[0];

    const removed = await one("officer", "select public.set_knowledge_collection_item($1, 'kb_article', $2, false, 30, $3) v", [collectionId, ID.article, CHAPTER]);
    expect(removed.find((entry) => entry.id === collectionId).items.map((item) => item.itemId)).toEqual([ID.secondArticle]);
    const kept = (await db.query("select archived_at, sort_order from public.knowledge_collection_items where id = $1", [placementId])).rows[0];
    expect(kept.archived_at).not.toBeNull();

    const archive = await one("steward", "select public.list_archived_knowledge_collections($1) v", [CHAPTER]);
    expect(archive).toMatchObject({ collections: [], collectionsMore: false, linksMore: false });
    expect(archive.links).toEqual([expect.objectContaining({
      id: placementId, collectionId, collectionTitle: "Contract basics", kind: "kb_article", itemId: ID.article, title: "Overtime",
    })]);

    // Adding the same article again restores the kept link, not a second one.
    const readded = await one("officer", "select public.set_knowledge_collection_item($1, 'kb_article', $2, true, 99, $3) v", [collectionId, ID.article, CHAPTER]);
    expect(readded.find((entry) => entry.id === collectionId).items.map((item) => item.id)).toEqual([placementId, expect.any(String)]);
    expect((await db.query("select count(*)::int c, max(sort_order) s from public.knowledge_collection_items where collection_id = $1 and kb_article_id = $2", [collectionId, ID.article])).rows[0]).toEqual({ c: 1, s: 30 });

    await one("officer", "select public.set_knowledge_collection_item($1, 'kb_article', $2, false, 30, $3) v", [collectionId, ID.article, CHAPTER]);
    const restoredAudits = await audits("knowledge_collection_item_changed");
    const restored = await one("steward", "select public.restore_knowledge_collection_item($1, $2) v", [placementId, CHAPTER]);
    expect(restored.find((entry) => entry.id === collectionId).items.map((item) => item.itemId)).toEqual([ID.article, ID.secondArticle]);
    // A retry after the restore landed returns the same list and records nothing new.
    const retried = await one("steward", "select public.restore_knowledge_collection_item($1, $2) v", [placementId, CHAPTER]);
    expect(retried).toEqual(restored);
    expect(await audits("knowledge_collection_item_changed")).toBe(restoredAudits + 1);
    expect((await db.query("select status, version, updated_at from public.member_kb_articles where id = $1", [ID.article])).rows[0]).toEqual(articleBefore);
  });

  it("archives a collection with its links and restores both without touching the articles", async () => {
    const articleBefore = (await db.query("select status, version, updated_at from public.member_kb_articles where id in ($1, $2) order by id", [ID.article, ID.secondArticle])).rows;
    const afterArchive = await one("officer", "select public.delete_knowledge_collection($1, $2) v", [collectionId, CHAPTER]);
    expect(afterArchive.map((entry) => entry.id)).not.toContain(collectionId);
    const row = (await db.query("select archived_at, updated_by from public.knowledge_collections where id = $1", [collectionId])).rows[0];
    expect(row.archived_at).not.toBeNull();
    expect(row.updated_by).toBe(ID.officer);
    expect((await db.query("select count(*)::int c from public.knowledge_collection_items where collection_id = $1 and archived_at is null", [collectionId])).rows[0].c).toBe(2);

    const archive = await one("steward", "select public.list_archived_knowledge_collections($1) v", [CHAPTER]);
    expect(archive.collections).toEqual([expect.objectContaining({ id: collectionId, title: "Contract basics", chapterId: CHAPTER, linkCount: 2 })]);
    expect(archive.links).toEqual([]);

    // An archived collection cannot be edited, given links or archived again.
    expect(await refusal("officer", "select public.save_knowledge_collection($1, 'Renamed', '', 'organization', 'chapter', $2)", [collectionId, CHAPTER])).toMatchObject({ code: "P0002" });
    expect(await refusal("officer", "select public.set_knowledge_collection_item($1, 'kb_article', $2, false, 30, $3)", [collectionId, ID.article, CHAPTER])).toMatchObject({ code: "P0002" });
    expect(await refusal("officer", "select public.delete_knowledge_collection($1, $2)", [collectionId, CHAPTER])).toMatchObject({ code: "P0002" });
    expect(await refusal("steward", "select public.restore_knowledge_collection_item($1, $2)", [placementId, CHAPTER])).toMatchObject({ code: "P0002" });

    const restored = await one("steward", "select public.restore_knowledge_collection($1, $2) v", [collectionId, CHAPTER]);
    expect(restored.find((entry) => entry.id === collectionId).items.map((item) => item.itemId)).toEqual([ID.article, ID.secondArticle]);
    expect(await one("steward", "select public.restore_knowledge_collection($1, $2) v", [collectionId, CHAPTER])).toEqual(restored);
    expect((await db.query("select count(*)::int c from public.organization_audit_events where organization_id = $1 and event_type = 'knowledge_collection_changed' and metadata->>'action' = 'restored'", [ID.org])).rows[0].c).toBe(1);
    expect((await db.query("select status, version, updated_at from public.member_kb_articles where id in ($1, $2) order by id", [ID.article, ID.secondArticle])).rows).toEqual(articleBefore);
  });

  it("keeps organization-wide archives to officers and refuses people outside Knowledge staff", async () => {
    const created = await one("officer", "select public.save_knowledge_collection(null, 'Whole local', '', 'staff', 'organization', $1) v", [CHAPTER]);
    const orgWide = created.find((entry) => entry.title === "Whole local").id;
    await one("officer", "select public.delete_knowledge_collection($1, $2) v", [orgWide, CHAPTER]);

    expect((await one("officer", "select public.list_archived_knowledge_collections($1) v", [CHAPTER])).collections.map((entry) => entry.id)).toEqual([orgWide]);
    expect((await one("steward", "select public.list_archived_knowledge_collections($1) v", [CHAPTER])).collections).toEqual([]);
    expect(await refusal("steward", "select public.restore_knowledge_collection($1, $2)", [orgWide, CHAPTER])).toMatchObject({ code: "42501" });

    for (const [sql, values] of [
      ["select public.list_archived_knowledge_collections($1)", [CHAPTER]],
      ["select public.restore_knowledge_collection($1, $2)", [orgWide, CHAPTER]],
      ["select public.restore_knowledge_collection_item($1, $2)", [placementId, CHAPTER]],
    ]) {
      expect(await refusal("member", sql, values)).toMatchObject({ code: "42501" });
    }

    // Another chapter's view lists neither and cannot restore the first chapter's link.
    await one("officer", "select public.set_knowledge_collection_item($1, 'kb_article', $2, false, 30, $3) v", [collectionId, ID.article, CHAPTER]);
    const west = await one("officer", "select public.list_archived_knowledge_collections($1) v", [OTHER_CHAPTER]);
    expect(west.links).toEqual([]);
    expect(west.collections.map((entry) => entry.id)).toEqual([orgWide]);
    expect(await refusal("officer", "select public.restore_knowledge_collection_item($1, $2)", [placementId, OTHER_CHAPTER])).toMatchObject({ code: "P0002" });

    const restored = await one("officer", "select public.restore_knowledge_collection($1, $2) v", [orgWide, CHAPTER]);
    expect(restored.map((entry) => entry.id)).toContain(orgWide);
  });

  it("does not place a withheld article again through a link restore", async () => {
    await one("officer", "select public.set_knowledge_collection_item($1, 'kb_article', $2, false, 40, $3) v", [collectionId, ID.secondArticle, CHAPTER]);
    const placement = (await db.query("select id from public.knowledge_collection_items where collection_id = $1 and kb_article_id = $2", [collectionId, ID.secondArticle])).rows[0].id;
    await db.query("savepoint withheld");
    await db.query("update public.member_kb_articles set content_origin = 'unresolved' where id = $1", [ID.secondArticle]);
    // The archive list leaves a withheld article out, as every other list does.
    expect((await one("steward", "select public.list_archived_knowledge_collections($1) v", [CHAPTER])).links.map((link) => link.id)).not.toContain(placement);
    expect(await refusal("officer", "select public.restore_knowledge_collection_item($1, $2)", [placement, CHAPTER])).toMatchObject({ code: "P0002" });
    await db.query("rollback to savepoint withheld");
    const restored = await one("officer", "select public.restore_knowledge_collection_item($1, $2) v", [placement, CHAPTER]);
    expect(restored.find((entry) => entry.id === collectionId).items.map((item) => item.itemId)).toContain(ID.secondArticle);
  });

  it("keeps a lapsed upload's removed link archived instead of restoring it out of sight", async () => {
    const added = await one("officer", "select public.set_knowledge_collection_item($1, 'knowledge_file', $2, true, 60, $3) v", [collectionId, ID.lapsedFile, CHAPTER]);
    expect(added.find((entry) => entry.id === collectionId).items.map((item) => item.itemId)).not.toContain(ID.lapsedFile);
    await one("officer", "select public.set_knowledge_collection_item($1, 'knowledge_file', $2, false, 60, $3) v", [collectionId, ID.lapsedFile, CHAPTER]);
    const placement = (await db.query("select id, archived_at from public.knowledge_collection_items where collection_id = $1 and knowledge_file_id = $2", [collectionId, ID.lapsedFile])).rows;
    expect(placement).toHaveLength(1);
    expect(placement[0].archived_at).not.toBeNull();
    expect((await one("steward", "select public.list_archived_knowledge_collections($1) v", [CHAPTER])).links.map((link) => link.id)).not.toContain(placement[0].id);
    expect(await refusal("steward", "select public.restore_knowledge_collection_item($1, $2)", [placement[0].id, CHAPTER])).toMatchObject({ code: "P0002" });
    await one("officer", "select public.set_knowledge_collection_item($1, 'knowledge_file', $2, true, 60, $3) v", [collectionId, ID.lapsedFile, CHAPTER]);
    expect((await db.query("select archived_at from public.knowledge_collection_items where collection_id = $1 and knowledge_file_id = $2", [collectionId, ID.lapsedFile])).rows)
      .toEqual([{ archived_at: placement[0].archived_at }]);
  });

  it("counts only the links a restored collection will show", async () => {
    await one("officer", "select public.set_knowledge_collection_item($1, 'knowledge_file', $2, true, 60, $3) v", [collectionId, ID.lapsedFile, CHAPTER]);
    await db.query("update public.knowledge_collection_items set archived_at = null where collection_id = $1 and knowledge_file_id = $2", [collectionId, ID.lapsedFile]);
    const shown = (await one("officer", "select public.list_knowledge_collections($1) v", [CHAPTER])).find((entry) => entry.id === collectionId).items.length;
    await one("officer", "select public.delete_knowledge_collection($1, $2) v", [collectionId, CHAPTER]);
    const archived = (await one("officer", "select public.list_archived_knowledge_collections($1) v", [CHAPTER])).collections.find((entry) => entry.id === collectionId);
    expect(archived.linkCount).toBe(shown);
    expect((await db.query("select count(*)::int c from public.knowledge_collection_items where collection_id = $1 and archived_at is null", [collectionId])).rows[0].c).toBe(shown + 1);
    await one("officer", "select public.restore_knowledge_collection($1, $2) v", [collectionId, CHAPTER]);
  });

  it("refuses a session without a second factor", async () => {
    await db.query("savepoint aal1");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ID.officer, role: "authenticated", session_id: ID.officerSession, aal: "aal1" })]);
      await db.query("set local role authenticated");
      await expect(db.query("select public.list_archived_knowledge_collections($1)", [CHAPTER])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await db.query("rollback to savepoint aal1");
      await db.query("reset role");
    }
  });
});
