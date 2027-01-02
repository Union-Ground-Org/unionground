// @vitest-environment node
// REQ-UNIONGROUND-TELL-LEADERS-WHEN-A-MEMBER-DELETES-THEIR-ACCOUNT-20261224
// (#15744): on a disposable migrated database, a member who deletes their own
// account is named once to their Steward and to the leaders of their chapter who
// could see them, in the transaction of the deletion, and to nobody else; after
// 30 days the notice no longer has the name.
//
// Every fixture is fictional and lives inside one transaction per test that is
// rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountDeletedNotice } from "../src/lib/accountDeletedNoticeCopy.js";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql } from "./helpers/migration.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.notifications.member_account_deleted";
const KEY = "chapter.member_account_deleted";
const NAME = "Fictional Wren Member";
const lockOf = (text) => text.match(/do \$lock\$[\s\S]*?\$lock\$;/)[0];
const LOCK = lockOf(loadMigrationSql("tell_leaders_when_a_member_deletes_their_account"));
const UNDO_LOCK = lockOf(readFileSync(new URL("../supabase/rollback/20261221067230_tell_leaders_when_a_member_deletes_their_account.sql", import.meta.url), "utf8"));

live("telling the leaders when a member deletes their account (#15744)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);

  async function chapter(org, name) {
    const id = `tl-${randomUUID()}`;
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, $2, $1, $3, 915744)", [id, name, org]);
    return id;
  }
  async function organization(name) {
    const id = randomUUID();
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, $2, 'America/New_York', 'union')", [id, name]);
    await q("insert into public.org_security_policy(id, organization_id, require_staff_mfa) values (true, $1, false)", [id]);
    return id;
  }
  async function join(id, org, place) {
    await q("insert into public.organization_memberships(organization_id, user_id) values ($1, $2) on conflict do nothing", [org, id]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id) values ($1, $2) on conflict do nothing", [id, place]);
  }
  async function account(name, { org = w.org, place = w.chapter, language = "en", role = null, unit = null } = {}) {
    const id = randomUUID();
    await q("insert into auth.users(id, email, raw_app_meta_data) values ($1, $2, '{}')", [id, `${id}@tell-leaders.invalid`]);
    await q("update public.member_profiles set full_name = $2, chapter_id = $3, language = $4 where id = $1", [id, name, place, language]);
    await join(id, org, place);
    if (role) await hold(id, role, place);
    if (unit) await q("insert into private.chapter_role_scopes(user_id, chapter_id, role, unit_id) values ($1, $2, $3, $4)", [id, place, role, unit]);
    return id;
  }
  async function hold(id, role, place) {
    await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, $2, $3) on conflict do nothing", [id, role, place]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, $2, $3) on conflict do nothing", [id, role, place]);
  }
  const release = (on = true) => q("update public.platform_setting_definitions set release_at = $2 where key = $1", [SWITCH, on ? null : "infinity"]);
  const claims = (value) => q("select set_config('request.jwt.claims', $1, true)", [value ? JSON.stringify(value) : ""]);

  // What api/account-lifecycle.js does before it asks Auth to delete the account.
  async function askToDelete(id, { shown = true, status = "processing" } = {}) {
    await claims({ sub: id, role: "authenticated" });
    const request = (await q(`insert into private.member_account_deletions
        (subject_hash, token_hash, status, expires_at, claimed_at, finalized_at, subject_hash_key_fingerprint)
      select private.member_lifecycle_subject_hash($1), repeat('b', 64), $2, now() + interval '5 minutes',
        case when $2 <> 'authorized' then now() end, case when $2 in ('failed', 'completed') then now() end,
        encode(extensions.digest(secret.secret, 'sha256'), 'hex')
      from private.member_account_lifecycle_secret secret where secret.id returning id`, [id, status])).rows[0].id;
    if (shown) {
      await claims({ role: "service_role" });
      const { marked } = (await q("select public.mark_member_account_deletion_notice_shown($1) r", [request])).rows[0].r;
      expect(marked).toBe(["authorized", "processing"].includes(status));
    }
    await claims(null);
    return request;
  }
  const remove = (id) => q("delete from auth.users where id = $1", [id]);
  const notices = async () => (await q("select * from public.member_notifications where copy_key = $1 order by user_id", [KEY])).rows;
  const told = async () => (await notices()).map((row) => w.names[row.user_id] ?? row.user_id).sort();
  const people = async (list) => {
    for (const [label, options] of Object.entries(list)) {
      w[label] = await account(`Fictional ${label}`, options);
      w.names[w[label]] = label;
    }
    // Isolate the notices under test from this edition's account welcome.
    await q("delete from public.member_notifications where user_id = any($1)", [Object.keys(w.names)]);
  };

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "tell-leaders-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '60s'");
    w = { names: {} };
    w.org = await organization("Fictional Wren Local");
    w.chapter = await chapter(w.org, "Wren chapter");
    w.sister = await chapter(w.org, "Lark chapter");
    w.unit = randomUUID();
    w.otherUnit = randomUUID();
    await q("insert into private.chapter_units(id, organization_id, chapter_id, name) values ($1, $3, $4, 'Wren day unit'), ($2, $3, $4, 'Wren night unit')", [w.unit, w.otherUnit, w.org, w.chapter]);
    w.person = await account(NAME);
    await q("insert into private.chapter_unit_members(unit_id, chapter_id, user_id) values ($1, $2, $3)", [w.unit, w.chapter, w.person]);
    await release();
  }, 60_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("names the person to their Steward and the chapter's leaders, once each, in the reader's language", async () => {
    await people({
      president: { role: "vp" }, coordinator: { role: "coordinator" }, admin: { role: "admin", language: "es" },
      steward: { role: "steward", unit: w.unit }, nightSteward: { role: "steward", unit: w.otherUnit },
      advisor: { role: "advisor" }, member: {}, money: {},
    });
    // Two roles and the assignment: still one notice.
    await hold(w.coordinator, "admin", w.chapter);
    await q("insert into public.member_steward_relationships(organization_id, chapter_id, member_user_id, steward_user_id) values ($1, $2, $3, $4)", [w.org, w.chapter, w.person, w.steward]);
    await q("update public.member_chapter_memberships set budget_office = 'secretary_treasurer' where user_id = $1 and chapter_id = $2", [w.money, w.chapter]);
    await askToDelete(w.person);
    await remove(w.person);

    expect(await told()).toEqual(["admin", "coordinator", "money", "president", "steward"]);
    const day = (await q("select private.chapter_local_day($1) d, private.contract_notice_date(private.chapter_local_day($1), 'en') en, private.contract_notice_date(private.chapter_local_day($1), 'es') es", [w.chapter])).rows[0];
    for (const row of await notices()) {
      const spanish = row.user_id === w.admin;
      expect([row.title, row.body]).toEqual(spanish
        ? [`${NAME} eliminó su cuenta`, `Eliminó su cuenta de Union Ground el ${day.es} y ya no aparece en la lista de trabajadores.`]
        : [`${NAME} deleted their account`, `They deleted their Union Ground account on ${day.en} and are no longer in the worker list.`]);
      // Nothing that leads back to the person.
      expect(JSON.stringify(row)).not.toContain(w.person);
      expect(row).toMatchObject({ kind: "general", organization_id: w.org, source_chapter_id: null, read_at: null });
      // The website and the phones recognize it and show it in either language.
      expect(accountDeletedNotice(row.title, row.body, "es")).toEqual({ title: `${NAME} eliminó su cuenta`, body: `Eliminó su cuenta de Union Ground el ${day.es} y ya no aparece en la lista de trabajadores.` });
    }
  });

  it("keeps the name for 30 days, then the daily job takes it out", async () => {
    await people({ president: { role: "vp" }, admin: { role: "admin", language: "es" } });
    // An older notice that names the person loses the name with the account.
    await claims({ sub: w.person, role: "authenticated" });
    await q("select private.notify_member($1, 'task.assigned', $2::jsonb, 'tasks')", [w.president, JSON.stringify({ name: NAME })]);
    await askToDelete(w.person);
    await remove(w.person);
    const titles = async () => (await q("select title from public.member_notifications where user_id = any($1) order by title", [[w.president, w.admin]])).rows.map((row) => row.title);
    expect(await titles()).toEqual(["Deleted account assigned you a task", `${NAME} deleted their account`, `${NAME} eliminó su cuenta`]);
    await q("select private.clear_deleted_account_notice_names(null, 20000)");
    expect(await titles()).toContain(`${NAME} deleted their account`);
    const kept = (await q("select distinct keep_until - now() as left from private.member_notification_named_accounts where account_id = $1", [w.person])).rows;
    // The job runs once a day, so the name is gone within the 30 days.
    expect(kept).toEqual([{ left: expect.objectContaining({ days: 29 }) }]);
    await q("update private.member_notification_named_accounts set keep_until = now() where account_id = $1", [w.person]);
    await q("select private.clear_deleted_account_notice_names(null, 20000)");
    expect(await titles()).toEqual(["A worker deleted their account", "Deleted account assigned you a task", "Un trabajador eliminó su cuenta"]);
    expect((await q("select count(*)::integer n from public.member_notifications where title like $1 or body like $1", [`%${NAME}%`])).rows[0].n).toBe(0);
  });

  it("tells nobody in another chapter or organization, whatever they hold there", async () => {
    const strangeOrg = await organization("Fictional Heron Local");
    const strangeChapter = await chapter(strangeOrg, "Heron chapter");
    await people({
      president: { role: "vp" }, sisterPresident: { role: "vp", place: w.sister }, sisterAdmin: { role: "admin", place: w.sister },
      strangePresident: { role: "vp", org: strangeOrg, place: strangeChapter }, wideAdmin: { place: w.sister },
    });
    // An Admin of the whole organization who is not in the person's chapter.
    await q("insert into public.organization_role_grants(organization_id, user_id, role) values ($1, $2, 'admin')", [w.org, w.wideAdmin]);
    await askToDelete(w.person);
    await remove(w.person);
    expect(await told()).toEqual(["president"]);
  });

  it("tells the leaders of both chapters of a person in two, and a leader of both only once", async () => {
    await join(w.person, w.org, w.sister);
    await people({ president: { role: "vp" }, sisterPresident: { role: "vp", place: w.sister }, both: { role: "admin" } });
    await join(w.both, w.org, w.sister);
    await hold(w.both, "admin", w.sister);
    await askToDelete(w.person);
    await remove(w.person);
    expect(await told()).toEqual(["both", "president", "sisterPresident"]);
  });

  it("leaves out an officer who left the chapter or the organization, and a Steward whose role ended", async () => {
    await people({ president: { role: "vp" }, leftChapter: { role: "admin" }, leftUnion: { role: "coordinator" }, formerSteward: {} });
    await q("insert into public.member_steward_relationships(organization_id, chapter_id, member_user_id, steward_user_id) values ($1, $2, $3, $4)", [w.org, w.chapter, w.person, w.formerSteward]);
    await q("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = $1", [w.leftChapter]);
    await q("update public.organization_memberships set status = 'revoked', revoked_at = now() where user_id = $1", [w.leftUnion]);
    await askToDelete(w.person);
    await remove(w.person);
    expect(await told()).toEqual(["president"]);
  });

  it("leaves out a leader who may not see members before two-step sign-in is set up", async () => {
    await people({ president: { role: "vp" }, admin: { role: "admin" } });
    await q("update public.org_security_policy set require_staff_mfa = true where organization_id = $1", [w.org]);
    await q("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) values ($1, $2, 'Fictional factor', 'totp', 'verified', now(), now())", [randomUUID(), w.admin]);
    await askToDelete(w.person);
    await remove(w.person);
    expect(await told()).toEqual(["admin"]);
  });

  it("tells nobody about a person who was no longer in the group", async () => {
    await people({ president: { role: "vp" } });
    await q("update public.member_chapter_memberships set status = 'revoked', revoked_at = now() where user_id = $1", [w.person]);
    await askToDelete(w.person);
    await remove(w.person);
    expect(await told()).toEqual([]);
  });

  it.each([
    ["while the switch is held", async () => { await release(false); await askToDelete(w.person); }],
    ["when the person was not told on the screen", () => askToDelete(w.person, { shown: false })],
    ["when somebody else removes the account", async () => {}],
    ["when an earlier try ended without an answer and somebody removes the account later", async () => {
      const request = await askToDelete(w.person);
      await q("update private.member_account_deletions set authorized_at = now() - interval '40 minutes', expires_at = now() - interval '35 minutes', claimed_at = now() - interval '11 minutes' where id = $1", [request]);
    }],
    ["when the request had failed", () => askToDelete(w.person, { status: "failed" })],
    ["when the request was never claimed", () => askToDelete(w.person, { status: "authorized" })],
    ["when only another person has asked", async () => { await people({ neighbour: {} }); await askToDelete(w.neighbour); }],
  ])("tells nobody %s", async (_case, prepare) => {
    await people({ president: { role: "vp" } });
    await prepare();
    await remove(w.person);
    expect(await told()).toEqual([]);
    expect((await q("select count(*)::integer n from auth.users where id = $1", [w.person])).rows[0].n).toBe(0);
  });

  it("leaves nothing behind when the deletion fails halfway, and one notice when it is repeated", async () => {
    await people({ president: { role: "vp" } });
    await askToDelete(w.person);
    await q("savepoint attempt");
    await remove(w.person);
    expect(await told()).toEqual(["president"]);
    await q("rollback to savepoint attempt");
    expect(await told()).toEqual([]);
    await remove(w.person);
    await remove(w.person);
    expect(await told()).toEqual(["president"]);
  });

  // #15611 (20261221047000) counts the same deletion for the President desk, once
  // counting has started: one deletion, both results, and none when it fails.
  it("is told and counted in the same deletion", async () => {
    await people({ president: { role: "vp" } });
    const counting = (await q("select to_regclass('private.chapter_deleted_account_months') is not null as installed")).rows[0].installed;
    if (counting) await q("update private.deleted_account_counting set started_at = now() - interval '1 day'");
    await q(`with made as (insert into auth.users(id, email, raw_app_meta_data)
        select id, id::text || '@tell-leaders.invalid', '{}' from (select gen_random_uuid() id from generate_series(1, 30)) fresh returning id),
      joined as (insert into public.organization_memberships(organization_id, user_id) select $1, id from made returning user_id)
      insert into public.member_chapter_memberships(user_id, chapter_id) select user_id, $2 from joined`, [w.org, w.chapter]);
    const counted = async () => (counting ? (await q("select accounts from private.chapter_deleted_account_months where chapter_id = $1", [w.chapter])).rows : [{ accounts: 1 }]);
    await askToDelete(w.person);
    await q("savepoint attempt");
    await remove(w.person);
    await q("rollback to savepoint attempt");
    expect(await told()).toEqual([]);
    if (counting) expect(await counted()).toEqual([]);
    await remove(w.person);
    expect(await told()).toEqual(["president"]);
    expect(await counted()).toEqual([{ accounts: 1 }]);
  });

  it("lets the only officer of a chapter delete their own account, and tells no one", async () => {
    await people({ president: { role: "vp" }, member: {} });
    await askToDelete(w.president);
    await remove(w.president);
    expect(await told()).toEqual([]);
    expect((await q("select count(*)::integer n from auth.users where id = $1", [w.president])).rows[0].n).toBe(0);
  });

  it("says nothing of what the person sent without a name", async () => {
    await people({ president: { role: "vp" } });
    await claims({ sub: w.person, role: "authenticated" });
    const note = "Fictional anonymous workload note";
    await q("insert into public.member_workload_logs(user_id, priority, note, receipt_code, logged_on) values ($1, 1, $2, 'ab12cd34', current_date)", [w.person, note]);
    await askToDelete(w.person);
    await remove(w.person);
    const rows = await notices();
    expect(rows).toHaveLength(1);
    expect(Object.values(rows[0]).filter((value) => typeof value === "string").join(" ")).not.toMatch(/anonym|workload|ab12cd34/iu);
  });

  it("does not stop the deletion when the notice cannot be written", async () => {
    await people({ president: { role: "vp" } });
    await askToDelete(w.person);
    await q("delete from private.notification_copy where key like $1", [`${KEY}%`]);
    await remove(w.person);
    expect(await told()).toEqual([]);
    expect((await q("select count(*)::integer n from auth.users where id = $1", [w.person])).rows[0].n).toBe(0);
  });

  it("lets only the server mark a request, and only one that is open", async () => {
    const open = await askToDelete(w.person, { shown: false });
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await q("select has_function_privilege($1, 'public.mark_member_account_deletion_notice_shown(uuid)', 'execute') v", [role])).rows[0].v).toBe(role === "service_role");
      expect((await q("select has_function_privilege($1, 'private.tell_leaders_of_account_deletion(uuid)', 'execute') v", [role])).rows[0].v).toBe(false);
    }
    await q("savepoint refused");
    await claims({ sub: w.person, role: "authenticated" });
    await expect(q("select public.mark_member_account_deletion_notice_shown($1)", [open])).rejects.toMatchObject({ code: "42501" });
    await q("rollback to savepoint refused");
    await claims({ role: "service_role" });
    await q("update private.member_account_deletions set status = 'failed', finalized_at = now() where id = $1", [open]);
    expect((await q("select public.mark_member_account_deletion_notice_shown($1) r", [open])).rows[0].r).toEqual({ marked: false });
    expect((await q("select public.mark_member_account_deletion_notice_shown(null) r")).rows[0].r).toEqual({ marked: false });
  });

  it("is sent as an alert and an email under the case setting", async () => {
    expect((await q("select private.general_notice_outbound_topic($1) t", [KEY])).rows[0].t).toBe("cases");
    const definition = (await q("select organization_editable, default_value from public.platform_setting_definitions where key = $1", [SWITCH])).rows[0];
    expect(definition).toEqual({ organization_editable: false, default_value: true });
  });

  // The migration takes both tables together, the undo also the case lock; or they let go of all.
  const NOTICE = "lock table private.member_notification_named_accounts in row exclusive mode";
  const REQUEST = "lock table private.member_account_deletions in row exclusive mode";
  const SAVE = "select private.lock_case_graph(array[]::uuid[], array[]::uuid[])";
  async function whileBusy(busy, run) {
    await q("rollback");
    await q("begin");
    await q(busy);
    const applying = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL });
    await applying.connect();
    try {
      await applying.query("begin");
      await run(applying);
    } finally { await applying.end(); }
  }
  it.each([
    ["the migration", "a notice is being written", LOCK, NOTICE],
    ["the migration", "a deletion is being asked for", LOCK, REQUEST],
    ["the undo", "a deletion is being asked for", UNDO_LOCK, REQUEST],
    ["the undo", "somebody saves a case", UNDO_LOCK, SAVE],
  ])("%s gives up with a code of its own while %s, and holds nothing then", async (_file, _while, lock, busy) => {
    await whileBusy(busy, async (applying) => {
      await applying.query("savepoint before_lock");
      await expect(applying.query(lock)).rejects.toMatchObject({ code: "UGLK1" });
      await applying.query("rollback to savepoint before_lock");
      const held = await applying.query(`select count(*)::integer n from pg_catalog.pg_locks l where l.pid = pg_catalog.pg_backend_pid()
        and (l.locktype = 'advisory' or l.relation in ('private.member_account_deletions'::regclass, 'private.member_notification_named_accounts'::regclass))`);
      expect(held.rows[0].n).toBe(0);
      await q("rollback");
      await applying.query(lock);
      expect((await applying.query("select current_setting('lock_timeout') t")).rows[0].t).toBe("5s");
    });
  }, 60_000);

  it("the migration does not wait for a save, and holds none up", async () => {
    await whileBusy(SAVE, async (applying) => {
      await applying.query(LOCK);
      const gate = await applying.query("select count(*)::integer n from pg_catalog.pg_locks where pid = pg_catalog.pg_backend_pid() and locktype = 'advisory'");
      expect(gate.rows[0].n).toBe(0);
    });
  }, 60_000);
});
