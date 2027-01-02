// @vitest-environment node
//
// REQ-UG-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
// "Ballot and Pulse campaign drafts". Deleting a never-published ballot or
// pulse draft archives it instead: the row, its options and its nominations
// stay, every draft read skips it, staff list it, and a restore puts it back
// as a draft after authority is checked again. Restoring never publishes.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceTransactionProblem } from "../scripts/hosted-migration-apply-runner.mjs";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";

const sql = loadMigrationSql("archive_vote_campaign_drafts");
const code = stripComments(sql);
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const OPTIONS = JSON.stringify([
  { labelEn: "Yes option", labelEs: "Opción sí" },
  { labelEn: "No option", labelEs: "Opción no" },
]);

describe("vote campaign draft archive migration (static)", () => {
  it("passes the hosted transaction guard and pins every replaced predecessor", () => {
    expect(sourceTransactionProblem(sql)).toBeNull();
    const replaced = [...code.matchAll(/create or replace function ([a-z_.]+)\(/gi)].map((match) => match[1].toLowerCase());
    expect(replaced).toEqual([
      "private.ballot_nominations_open",
      "public.set_ballot_nominations_period",
      "public.publish_vote_campaign",
      "public.save_vote_campaign_draft",
      "public.get_staff_vote_campaigns",
      "public.delete_vote_campaign_draft",
    ]);
    for (const name of replaced) {
      expect(code, name).toMatch(new RegExp(`\\('${name.replace(".", "\\.")}\\([^']*\\)', '[0-9a-f]{32}'\\)`));
    }
    expect(code.indexOf("$predecessor$")).toBeLessThan(code.search(/create or replace function/i));
    expect(code).not.toMatch(/\bdelete from public\.member_(ballots|surveys)\b/i);
  });

  it("only ever archives a draft and keeps every draft read off archived rows", () => {
    expect(code).toContain("check (archived_at is null or (campaign_state = 'draft' and published_at is null))");
    expect(code).toContain("update public.member_ballots set archived_at = pg_catalog.now() where id = p_campaign_id;");
    expect(code).toContain("update public.member_surveys set archived_at = pg_catalog.now() where id = p_campaign_id;");
    expect(code.match(/\band [bs]\.archived_at is null\b/g).length).toBeGreaterThanOrEqual(9);
  });

  it("registers the two new functions for signed-in staff only", () => {
    for (const sig of ["public.list_archived_vote_campaign_drafts(integer)", "public.restore_vote_campaign_draft(text, text)"]) {
      expect(code).toContain(`revoke all on function ${sig} from public, anon, authenticated, service_role;`);
      expect(code).toContain(`grant execute on function ${sig} to authenticated;`);
    }
    const entries = Object.fromEntries(contract.functions.map((row) => [row.sig, row]));
    for (const sig of [
      "public.list_archived_vote_campaign_drafts(p_limit integer)",
      "public.restore_vote_campaign_draft(p_kind text, p_campaign_id text)",
    ]) {
      expect(entries[sig], sig).toBeDefined();
      expect(entries[sig].exec).toBe("authenticated");
      expect(entries[sig].bodyContains.some((needle) => needle.startsWith("private.can_manage_vote_campaign("))).toBe(true);
      expect(entries[sig].bodyMd5).toMatch(/^[0-9a-f]{32}$/);
    }
    expect(entries["public.delete_vote_campaign_draft(p_kind text, p_campaign_id text)"].bodyContains)
      .toEqual(expect.arrayContaining(["set archived_at = pg_catalog.now()", "'state', 'archived'"]));
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
live("archiving and restoring vote campaign drafts on an owned rollback database", () => {
  let db, f;
  const owner = async () => { await db.query("reset role"); await db.query("select set_config('request.jwt.claims','',true)"); };
  const as = async (name) => {
    await owner(); const p = f.people[name];
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: p.id, session_id: p.session, role: "authenticated", aal: "aal2" })]);
    await db.query("set local role authenticated");
  };
  const attempt = async (query, args = []) => {
    await db.query("savepoint draft_archive_attempt"); let error = null, value;
    try { value = (await db.query(query, args)).rows[0]?.v; } catch (caught) { error = caught; }
    await db.query(error ? "rollback to savepoint draft_archive_attempt" : "release savepoint draft_archive_attempt");
    if (error) await db.query("release savepoint draft_archive_attempt");
    return error ? { refused: { code: error.code, message: error.message } } : { value };
  };
  const save = (kind, id = null) => attempt(
    "select public.save_vote_campaign_draft($1,$2,'chapter','Fictional chapter vote','Votación ficticia',now() + interval '7 days',$3,'Chapter-wide','Todo el capítulo',$4::jsonb) v",
    [kind, id, kind === "ballot" ? 5 : null, OPTIONS],
  );
  const act = (fn, kind, id) => attempt(`select public.${fn}($1,$2) v`, [kind, id]);
  const listed = async () => ((await attempt("select public.get_staff_vote_campaigns() v")).value?.campaigns ?? []).map((row) => row.id);
  const archived = async () => (await attempt("select public.list_archived_vote_campaign_drafts() v")).value?.items ?? [];
  const notFound = { refused: { code: "22023", message: "campaign not found" } };
  const optionCount = async (kind, id) => {
    await owner();
    const table = kind === "ballot" ? "member_ballot_options where ballot_id" : "member_survey_options where survey_id";
    return Number((await db.query(`select count(*)::int n from public.${table} = $1`, [id])).rows[0].n);
  };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "vote-campaign-draft-archive-rollback-proof" });
    await db.connect(); await db.query("begin"); await db.query("set constraints all deferred");
    f = { org: randomUUID(), people: {} };
    f.chapter = "draft-archive-" + f.org;
    await db.query("insert into public.organizations(id,slug,name) values($1::uuid,$1::text,'Harbor Fictional Drafts')", [f.org]);
    await db.query("insert into public.chapters(id,name,slug,organization_id,order_index) values($1,$1,$1,$2,9981)", [f.chapter, f.org]);
    for (const name of ["vp", "coordinator", "member"]) {
      const id = randomUUID(), session = randomUUID(); f.people[name] = { id, session };
      await db.query("insert into auth.users(id,email) values($1,$2)", [id, id + "@example.invalid"]);
      await db.query("update public.member_profiles set chapter_id=$2,full_name=$3 where id=$1", [id, f.chapter, "Fictional " + name]);
      await db.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values($1,$2,'aal2',now(),now())", [session, id]);
      await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
      await db.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [f.org, id]);
      await db.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values($1,$2,'active')", [id, f.chapter]);
      if (name !== "member") {
        await db.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [id, name, f.chapter]);
        await db.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [id, name, f.chapter]);
      }
    }
    await db.query("set constraints all immediate");
  });
  afterEach(async () => { await db?.query("rollback").catch(() => {}); await db?.end(); });

  it("archives a draft with its options, hides it from every draft read, and restores it as a draft", async () => {
    for (const kind of ["ballot", "pulse"]) {
      await as("vp");
      const id = (await save(kind)).value.id;
      expect((await act("delete_vote_campaign_draft", kind, id)).value).toEqual({ id, kind, state: "archived" });
      expect(await listed()).not.toContain(id);
      expect(await archived()).toEqual([expect.objectContaining({ kind, id, title: "Fictional chapter vote", titleEs: "Votación ficticia", scope: "chapter", optionCount: 2 })]);
      // Editing, publishing and archiving again treat it like a missing draft.
      expect(await save(kind, id)).toEqual(notFound);
      expect(await act("publish_vote_campaign", kind, id)).toEqual(notFound);
      expect(await act("delete_vote_campaign_draft", kind, id)).toEqual(notFound);
      expect(await optionCount(kind, id)).toBe(2);

      await as("vp");
      expect((await act("restore_vote_campaign_draft", kind, id)).value).toEqual({ id, kind, state: "draft" });
      expect(await listed()).toContain(id);
      expect(await archived()).toEqual([]);
      expect(await act("restore_vote_campaign_draft", kind, id)).toEqual(notFound);
      await owner();
      const table = kind === "ballot" ? "member_ballots" : "member_surveys";
      expect((await db.query(`select campaign_state, active, published_at, archived_at from public.${table} where id=$1`, [id])).rows[0])
        .toEqual({ campaign_state: "draft", active: false, published_at: null, archived_at: null });
      await as("vp");
      expect((await act("publish_vote_campaign", kind, id)).value.state).toBe("open");
    }
  });

  it("closes a draft ballot's nominations while it is archived and reopens them on restore", async () => {
    await as("vp");
    const id = (await save("ballot")).value.id;
    expect((await attempt("select public.set_ballot_nominations_period($1, now() + interval '3 days') v", [id])).refused).toBeUndefined();
    // The check reads the caller's organization, so it runs with the member's
    // claims (and the owner's role, which can reach the private function).
    const open = async () => {
      await owner(); const p = f.people.member;
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: p.id, session_id: p.session, role: "authenticated", aal: "aal2" })]);
      return (await db.query("select private.ballot_nominations_open($1) v", [id])).rows[0].v;
    };
    expect(await open()).toBe(true);
    await as("vp");
    await act("delete_vote_campaign_draft", "ballot", id);
    expect(await open()).toBe(false);
    await as("vp");
    expect(await attempt("select public.set_ballot_nominations_period($1, now() + interval '3 days') v", [id])).toEqual(notFound);
    await act("restore_vote_campaign_draft", "ballot", id);
    expect(await open()).toBe(true);
  });

  it("rechecks authority on restore and lists only drafts the caller manages now", async () => {
    await as("vp");
    const id = (await save("pulse")).value.id;
    await act("delete_vote_campaign_draft", "pulse", id);
    await as("member");
    expect(await act("restore_vote_campaign_draft", "pulse", id)).toEqual({ refused: { code: "42501", message: "staff role required" } });
    expect((await attempt("select public.list_archived_vote_campaign_drafts() v")).refused?.code).toBe("42501");
    // The coordinator lost the chapter role after the draft was archived.
    await as("coordinator");
    expect((await archived()).map((row) => row.id)).toContain(id);
    await owner();
    await db.query("delete from public.member_role_chapters where user_id=$1", [f.people.coordinator.id]);
    await db.query("delete from public.member_roles where user_id=$1", [f.people.coordinator.id]);
    await as("coordinator");
    const refused = await act("restore_vote_campaign_draft", "pulse", id);
    expect(refused.refused?.code).toMatch(/^(42501|22023)$/);
    await owner();
    expect((await db.query("select archived_at is not null v from public.member_surveys where id=$1", [id])).rows[0].v).toBe(true);
  });

  it("refuses a published or open campaign and an unknown kind", async () => {
    await as("vp");
    const id = (await save("ballot")).value.id;
    expect((await act("publish_vote_campaign", "ballot", id)).value.state).toBe("open");
    expect(await act("delete_vote_campaign_draft", "ballot", id)).toEqual(notFound);
    expect(await act("restore_vote_campaign_draft", "ballot", id)).toEqual(notFound);
    expect((await act("restore_vote_campaign_draft", "minutes", id)).refused?.code).toBe("22023");
  });
});
