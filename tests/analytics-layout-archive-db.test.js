// @vitest-environment node
//
// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (Refs #12411):
// organization analytics layouts are archived, listed and restored instead of
// deleted. 20261206060000 makes delete_organization_analytics_layout set
// archived_at, adds list_archived_organization_analytics_layouts and
// restore_organization_analytics_layout, keeps archived layouts out of the
// workspace reader, the save path's edit lookup and its creation bounds, and
// adds a restrictive policy so a direct read sees only live layouts.
//
// The offline half pins the migration text and the database contract. The
// live half (disposable loopback only) runs in one rolled-back transaction.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { findMigrationName, fnBody, latestFnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const NAME = "20261206060000_archive_organization_analytics_layouts.sql";
const raw = loadMigrationSql("archive_organization_analytics_layouts");
const sql = stripComments(raw);
const WORKSPACE = "public.get_organization_analytics_workspace";
const DELETE = "public.delete_organization_analytics_layout";
const LIST = "public.list_archived_organization_analytics_layouts";
const RESTORE = "public.restore_organization_analytics_layout";
const LOCK = "perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);";
const squash = (text) => text.replace(/\s+/g, " ").trim();
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const body = (name) => stripComments(fnBody(sql, name));

describe("analytics layout archive migration", () => {
  it("is one bounded transaction that checks the reviewed predecessors first", () => {
    expect(findMigrationName("archive_organization_analytics_layouts")).toBe(NAME);
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    const review = sql.indexOf("do $review$");
    expect(review).toBeGreaterThan(-1);
    expect(review).toBeLessThan(sql.indexOf("alter table"));
    for (const [signature, digest] of [
      ["public.get_organization_analytics_workspace()", "f5c462fc977e7da65a7721c114d649f5"],
      ["public.save_organization_analytics_layout(uuid,text,text,text,jsonb,uuid)", "9eca1259ee450a76219b49fc906d00e2"],
      ["public.delete_organization_analytics_layout(uuid,uuid)", "2b7e65ee98e85b157492b4eb0586270c"],
    ]) expect(sql).toContain(`('${signature}', '${digest}')`);
  });

  it("adds the archive marker, the active-only read policy and the two new history and receipt values", () => {
    expect(sql).toContain("alter table public.organization_analytics_layouts\n  add column archived_at timestamptz;");
    expect(sql).not.toContain("archived_by");
    expect(squash(sql)).toContain("create policy organization_analytics_layouts_active_only on public.organization_analytics_layouts as restrictive for select to authenticated using (archived_at is null);");
    expect(sql).toContain("check (action in ('created', 'updated', 'deleted', 'archived', 'restored'))");
    expect(sql).toContain("check (operation in ('save_layout', 'delete_layout', 'restore_layout'))");
  });

  it("re-emits the newest workspace reader verbatim except for the archived layout filter", () => {
    const previous = fnBody(loadMigrationSql("committee_mentorship_group_zones"), WORKSPACE);
    const current = fnBody(raw, WORKSPACE);
    expect(current.split("        and l.archived_at is null\n")).toHaveLength(2);
    expect(current.replace("        and l.archived_at is null\n", "")).toBe(previous);
    expect(latestFnBody(WORKSPACE)).toContain("and l.archived_at is null");
  });

  it("archives instead of deleting, keeps the receipt shape and refuses an archived layout like a missing one", () => {
    const archive = body(DELETE);
    expect(squash(archive)).toContain(`AS $function$ begin ${LOCK} declare caller uuid`);
    expect(archive).not.toMatch(/delete from public\.organization_analytics_layouts/);
    expect(archive).toContain("where l.id = p_layout_id and l.organization_id = org and l.archived_at is null for update;");
    expect(archive).toContain("set archived_at = pg_catalog.now()");
    expect(archive).toContain("'archived', existing.scope, existing.chapter_id");
    expect(archive).toContain("pg_catalog.jsonb_build_object('id', p_layout_id, 'deleted', true, 'archived', true)");
    expect(archive).toContain("prior.operation is distinct from 'delete_layout'");
  });

  it("lists only layouts the caller may restore, newest archived first, 50 a page", () => {
    const list = body(LIST);
    expect(list).toContain("stable");
    expect(list).toContain("private.member_pin_require_full_session()");
    expect(list).toContain("private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])");
    expect(list).toContain("and (l.owner_user_id = caller or (is_admin and l.scope <> 'personal'))");
    expect(list).toContain("order by l.archived_at desc, l.id desc");
    expect(list).toContain("limit 51");
    expect(list).toContain("'archivedAt', l.archived_at");
  });

  it("restores only after the checks a save makes, under the creation lock, and only clears the marker", () => {
    const restore = body(RESTORE);
    expect(squash(restore)).toContain(`as $function$ begin ${LOCK} declare caller uuid`);
    const lock = restore.indexOf("'organization_analytics_layouts:' || org::text");
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(restore.indexOf("for update;"));
    for (const check of [
      "(existing.scope = 'personal' or not private.has_organization_role(org, array['admin']))",
      "not private.analytics_layout_spec_valid(existing.spec)",
      "raise exception 'chapter is outside selected organization'",
      "raise exception 'organization sharing requires leadership role'",
      "raise exception 'analytics dataset is unavailable'",
      "raise exception 'chapter layout dataset does not match chapter'",
      "l.owner_user_id = existing.owner_user_id and l.archived_at is null",
      "raise exception 'analytics layout limit reached: 50 per person per organization'",
      "raise exception 'analytics layout limit reached: 500 per organization'",
      "prior.operation is distinct from 'restore_layout'",
    ]) expect(restore).toContain(check);
    const update = restore.slice(restore.indexOf("update public.organization_analytics_layouts l"));
    expect(update.slice(0, update.indexOf(";"))).toMatch(/set archived_at = null\s+where l\.id = existing\.id/);
    for (const forbidden of ["notify_member", "enqueue", "schedule", "role_grants", "insert into public.organization_analytics_layouts"]) {
      expect(restore).not.toContain(forbidden);
    }
  });

  it("grants the new functions to signed-in callers only and pins them in the database contract", () => {
    for (const signature of [
      "public.list_archived_organization_analytics_layouts(timestamptz, uuid)",
      "public.restore_organization_analytics_layout(uuid, uuid)",
    ]) {
      expect(sql).toContain(`revoke all on function ${signature} from public, anon, authenticated, service_role;`);
      expect(sql).toContain(`grant execute on function ${signature} to authenticated;`);
    }
    for (const [prefix, name] of [[`${DELETE}(`, DELETE], [`${LIST}(`, LIST], [`${RESTORE}(`, RESTORE], [`${WORKSPACE}(`, WORKSPACE]]) {
      const entry = contract.functions.find((row) => row.sig.startsWith(prefix));
      expect(entry, prefix).toMatchObject({ secdef: true, exec: "authenticated" });
      const current = squash(stripComments(latestFnBody(name)));
      for (const needle of entry.bodyContains) expect(current, `${name}: ${needle}`).toContain(squash(needle));
    }
    expect(contract.policies).toContainEqual({
      table: "organization_analytics_layouts",
      name: "organization_analytics_layouts_active_only",
      cmd: "r",
      roles: "authenticated",
      permissive: false,
      qual: "(archived_at IS NULL)",
    });
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("analytics layouts archive, list and restore", () => {
  let client;
  const id = Object.fromEntries(["org", "admin", "owner", "adminSession", "ownerSession"].map((key) => [key, randomUUID()]));
  const chapter = `analytics-archive-${id.org.slice(0, 8)}`;
  const spec = (title) => JSON.stringify({ datasetId: "organization:chapter-health", chartType: "bar", title });
  const sessions = () => ({ [id.admin]: id.adminSession, [id.owner]: id.ownerSession });

  async function as(user, text, params = []) {
    await client.query("savepoint layout_probe");
    try {
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        sub: user, role: "authenticated", session_id: sessions()[user], aal: "aal2",
      })]);
      await client.query("set local role authenticated");
      const result = await client.query(text, params);
      await client.query("reset role");
      await client.query("release savepoint layout_probe");
      return { code: "", value: result.rows[0]?.v };
    } catch (error) {
      await client.query("rollback to savepoint layout_probe");
      return { code: error.code || "?", message: error.message || "" };
    }
  }
  const save = (user, name, scope = "personal", layoutId = null) => as(user,
    "select public.save_organization_analytics_layout($1, $2, $3, null, $4::jsonb, $5) v",
    [layoutId, name, scope, spec(name), randomUUID()]);
  const archive = (user, layoutId, key = randomUUID()) => as(user,
    "select public.delete_organization_analytics_layout($1, $2) v", [layoutId, key]);
  const restore = (user, layoutId, key = randomUUID()) => as(user,
    "select public.restore_organization_analytics_layout($1, $2) v", [layoutId, key]);
  const listed = async (user) => {
    const result = await as(user, "select public.list_archived_organization_analytics_layouts() v");
    expect(result, result.message).toMatchObject({ code: "" });
    return result.value.layouts.map((row) => row.id);
  };
  const row = async (layoutId) => (await client.query(
    "select name, scope, spec, archived_at from public.organization_analytics_layouts where id = $1", [layoutId])).rows[0];
  // One transaction: every event shares now(), so compare the set of actions.
  const events = async (layoutId) => (await client.query(
    "select action from public.organization_analytics_layout_events where layout_id = $1 order by action", [layoutId]))
    .rows.map((event) => event.action);

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "analytics-layout-archive-proof",
    });
    await client.connect();
    await client.query("begin");
    await client.query("set local statement_timeout = '120s'");
    await client.query("set local lock_timeout = '15s'");
    await client.query(
      "insert into auth.users (id, email) values ($1, $3), ($2, $4)",
      [id.admin, id.owner, `${id.admin}@example.invalid`, `${id.owner}@example.invalid`],
    );
    await client.query("insert into public.organizations (id, slug, name, created_by) values ($1, $2, $2, $3)", [id.org, chapter, id.admin]);
    await client.query(
      "insert into public.chapters (id, name, slug, organization_id, is_default, order_index) values ($1, $1, $1, $2, false, 9906)",
      [chapter, id.org],
    );
    for (const [user, session, role] of [[id.admin, id.adminSession, "admin"], [id.owner, id.ownerSession, "steward"]]) {
      await client.query("insert into public.organization_memberships (organization_id, user_id, status) values ($1, $2, 'active')", [id.org, user]);
      await client.query("insert into public.member_chapter_memberships (user_id, chapter_id, status) values ($1, $2, 'active')", [user, chapter]);
      await client.query("update public.member_profiles set chapter_id = $2 where id = $1", [user, chapter]);
      await client.query("insert into auth.sessions (id, user_id, created_at, updated_at, aal) values ($1, $2, now(), now(), 'aal2')", [session, user]);
      await client.query(
        "insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at) values ($1, $2, 'Analytics archive factor', 'totp', 'verified', now(), now())",
        [randomUUID(), user],
      );
      await client.query(
        "insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, $3, $4)",
        [id.org, user, role, id.admin],
      );
    }
  });

  afterAll(async () => {
    await client?.query("rollback").catch(() => {});
    await client?.end();
  });

  it("archives a layout with its content, hides it from direct reads, and lists it only to whoever may restore it", async () => {
    const mine = await save(id.owner, "Steward personal");
    expect(mine, mine.message).toMatchObject({ code: "" });
    const layout = mine.value.id;
    const key = randomUUID();
    const archived = await archive(id.owner, layout, key);
    expect(archived, archived.message).toMatchObject({ code: "", value: { id: layout, deleted: true, archived: true } });
    expect(await archive(id.owner, layout, key)).toMatchObject({ code: "", value: archived.value });
    expect(await archive(id.owner, layout)).toMatchObject({ code: "42501", message: "not authorized" });

    const kept = await row(layout);
    expect(kept).toMatchObject({ name: "Steward personal", scope: "personal" });
    expect(kept.spec.title).toBe("Steward personal");
    expect(kept.archived_at).not.toBeNull();
    expect(await events(layout)).toEqual(["archived", "created"]);
    expect(await as(id.owner, "select count(*)::int v from public.organization_analytics_layouts where id = $1", [layout]))
      .toMatchObject({ code: "", value: 0 });

    expect(await listed(id.owner)).toEqual([layout]);
    expect(await listed(id.admin)).toEqual([]);
    expect(await restore(id.admin, layout)).toMatchObject({ code: "42501", message: "not authorized" });
  });

  it("keeps archived layouts out of the workspace and lets an organization admin restore a shared one", async () => {
    const shared = await save(id.admin, "Organization briefing", "organization");
    expect(shared, shared.message).toMatchObject({ code: "" });
    const layout = shared.value.id;
    const before = await as(id.admin, "select public.get_organization_analytics_workspace() v");
    expect(before, before.message).toMatchObject({ code: "" });
    expect(before.value.layouts.map((item) => item.id)).toContain(layout);

    expect(await archive(id.admin, layout)).toMatchObject({ code: "" });
    const after = await as(id.admin, "select public.get_organization_analytics_workspace() v");
    expect(after.value.layouts.map((item) => item.id)).not.toContain(layout);
    expect(await listed(id.admin)).toEqual([layout]);
    expect(await listed(id.owner)).not.toContain(layout);

    const key = randomUUID();
    const restored = await restore(id.admin, layout, key);
    expect(restored, restored.message).toMatchObject({ code: "", value: { id: layout, name: "Organization briefing", scope: "organization", restored: true } });
    expect(await restore(id.admin, layout, key)).toMatchObject({ code: "", value: restored.value });
    expect(await restore(id.admin, layout)).toMatchObject({ code: "42501", message: "not authorized" });
    expect((await row(layout)).archived_at).toBeNull();
    expect(await events(layout)).toEqual(["archived", "created", "restored"]);
    const back = await as(id.admin, "select public.get_organization_analytics_workspace() v");
    expect(back.value.layouts.map((item) => item.id)).toContain(layout);
  });

  it("refuses a restore that organization sharing no longer allows", async () => {
    const layout = (await client.query(
      `insert into public.organization_analytics_layouts (organization_id, owner_user_id, scope, name, spec, archived_at)
       values ($1, $2, 'organization', 'Shared before a role change', $3::jsonb, now()) returning id`,
      [id.org, id.owner, spec("Shared before a role change")],
    )).rows[0].id;
    expect(await listed(id.owner)).toContain(layout);
    expect(await restore(id.owner, layout)).toMatchObject({ code: "42501", message: "organization sharing requires leadership role" });
    expect((await row(layout)).archived_at).not.toBeNull();
  });

  it("does not count archived layouts toward the bounds, and restore rechecks the 50-per-person bound", async () => {
    await client.query("delete from public.organization_analytics_layouts where owner_user_id = $1", [id.owner]);
    const archivedLayout = (await client.query(
      `insert into public.organization_analytics_layouts (organization_id, owner_user_id, scope, name, spec, archived_at)
       values ($1, $2, 'personal', 'Archived preset', $3::jsonb, now()) returning id`,
      [id.org, id.owner, spec("Archived preset")],
    )).rows[0].id;
    await client.query(
      `insert into public.organization_analytics_layouts (organization_id, owner_user_id, scope, name, spec)
       select $1, $2, 'personal', 'Live ' || g, $3::jsonb from generate_series(1, 49) g`,
      [id.org, id.owner, spec("Live")],
    );
    // 49 live and one archived: the fiftieth live layout is still allowed.
    const fiftieth = await save(id.owner, "Fiftieth live");
    expect(fiftieth, fiftieth.message).toMatchObject({ code: "" });
    const refused = await restore(id.owner, archivedLayout);
    expect(refused).toMatchObject({ code: "54000" });
    expect(refused.message).toContain("50 per person per organization");
    expect((await row(archivedLayout)).archived_at).not.toBeNull();
    expect(await archive(id.owner, fiftieth.value.id)).toMatchObject({ code: "" });
    expect(await restore(id.owner, archivedLayout)).toMatchObject({ code: "", value: { id: archivedLayout, restored: true } });
  });

  it("never edits an archived layout through save", async () => {
    await client.query("delete from public.organization_analytics_layouts where owner_user_id = $1", [id.owner]);
    const original = await save(id.owner, "Kept as archived");
    expect(original, original.message).toMatchObject({ code: "" });
    const layout = original.value.id;
    expect(await archive(id.owner, layout)).toMatchObject({ code: "" });
    const edited = await save(id.owner, "Renamed while archived", "personal", layout);
    expect(edited, edited.message).toMatchObject({ code: "" });
    expect(edited.value.id).not.toBe(layout);
    expect(await row(layout)).toMatchObject({ name: "Kept as archived" });
    expect((await row(layout)).archived_at).not.toBeNull();
    // The id save derives for the archived layout is
    // the same every time, so once that derived layout is archived too, a
    // second save with the archived id takes a fresh id instead of colliding.
    const derived = edited.value.id;
    expect(await archive(id.owner, derived)).toMatchObject({ code: "" });
    const again = await save(id.owner, "Saved again after both were archived", "personal", layout);
    expect(again, again.message).toMatchObject({ code: "" });
    expect([layout, derived]).not.toContain(again.value.id);
    expect(await row(derived)).toMatchObject({ name: "Renamed while archived" });
    expect((await row(derived)).archived_at).not.toBeNull();
  });
});
