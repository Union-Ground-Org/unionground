// @vitest-environment node
// #14660: on a
// disposable migrated database, a second Admin approves granting Admin, an
// Admin invitation, resetting another Admin's two-step sign-in and the full
// exports; the requester never approves their own request; a request expires
// after 24 hours; a local with one Admin makes its second Admin alone; and
// every step is in the request audit log. The rule's switch is held on Main,
// so each test releases it inside its own rolled-back transaction.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { releaseLearningPeriodHold } from "./helpers/learningPeriodHold.js";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const SWITCH = "features.admin_desk.two_person_rule";
const NEEDS = "admin-approval-required";

live("a second Admin approves Admin powers (#14660)", () => {
  let db;
  let w;
  const q = (text, values = []) => db.query(text, values);
  const hash = () => randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");

  // Runs sql as the person (or as the table owner when person is null) and
  // answers the first row's v, or the error, rolled back to a savepoint.
  async function as(person, sql, params = [], aal = "aal2") {
    await q("savepoint step");
    try {
      if (person) {
        await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role: "authenticated", aal, session_id: w.sessions[person] })]);
        await q("set local role authenticated");
      }
      const result = await q(sql, params);
      await q("reset role");
      await q("select set_config('request.jwt.claims', '', true)");
      await q("release savepoint step");
      return { ok: true, v: result.rows[0]?.v };
    } catch (error) {
      await q("rollback to savepoint step");
      await q("release savepoint step");
      return { code: error.code, message: error.message, hint: error.hint };
    }
  }

  async function person(org, chapter, { orgAdmin = false, chapterAdmin = false } = {}) {
    const id = randomUUID();
    w.sessions[id] = randomUUID();
    await q("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@second-admin.invalid`]);
    await q("insert into public.organization_memberships (organization_id, user_id, status) values ($1, $2, 'active')", [org, id]);
    await q("insert into public.member_chapter_memberships (user_id, chapter_id, status) values ($1, $2, 'active')", [id, chapter]);
    await q("update public.member_profiles set chapter_id = $1, full_name = $3 where id = $2", [chapter, id, `Fictional ${id.slice(0, 4)}`]);
    if (orgAdmin) await q("insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2)", [org, id]);
    if (chapterAdmin || orgAdmin) {
      await q("insert into public.member_roles (user_id, role, chapter_id, granted_by) values ($1, 'admin', $2, $1)", [id, chapter]);
      await q("insert into public.member_role_chapters (user_id, role, chapter_id, granted_by) values ($1, 'admin', $2, $1)", [id, chapter]);
    }
    await q("insert into auth.sessions (id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [w.sessions[id], id]);
    await q("insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), id]);
    return id;
  }
  async function organization(name) {
    const org = randomUUID();
    const chapter = `sa-${org}`;
    await q("insert into public.organizations (id, slug, name, created_by) values ($1, $2, $3, null)", [org, chapter, name]);
    await q("insert into public.chapters (id, name, slug, is_default, order_index, organization_id) values ($1, $1, $1, true, 1, $2)", [chapter, org]);
    await q("insert into public.org_security_policy (id, organization_id, require_staff_mfa) values (true, $1, true) on conflict do nothing", [org]);
    return { org, chapter };
  }
  const release = () => q("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH]);
  const request = (actor, kind, { target = null, chapter = null, details = {} } = {}) =>
    as(actor, "select public.request_admin_approval($1, $2, $3, $4::jsonb) v", [kind, target, chapter, JSON.stringify(details)]);
  const decide = (actor, id, approve = true) => as(actor, "select public.decide_admin_approval($1, $2) v", [id, approve]);
  const orgAdmin = async (org, user) => (await q("select exists (select 1 from public.organization_role_grants where organization_id = $1 and user_id = $2 and role = 'admin') v", [org, user])).rows[0].v;
  const chapterAdmin = async (chapter, user) => (await q("select exists (select 1 from public.member_role_chapters where chapter_id = $1 and user_id = $2 and role = 'admin') v", [chapter, user])).rows[0].v;
  const events = async (id) => (await q("select event from private.admin_approval_request_events where request_id = $1 order by id", [id])).rows.map((row) => row.event);
  const status = async (id) => (await q("select status from private.admin_approval_requests where id = $1", [id])).rows[0]?.status;

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "second-admin-approval-proof" });
    await db.connect();
    w = {};
    await q("begin");
    await q("set local statement_timeout = '120s'");
    w.sessions = {};
    Object.assign(w, await organization("Fictional Alder Local"));
    w.second = `sa2-${w.org}`;
    await q("insert into public.chapters (id, name, slug, is_default, order_index, organization_id) values ($1, $1, $1, false, 2, $2)", [w.second, w.org]);
    w.a = await person(w.org, w.chapter, { orgAdmin: true });
    w.b = await person(w.org, w.chapter, { orgAdmin: true });
    w.c = await person(w.org, w.chapter, { orgAdmin: true });
    w.secondAdmin = await person(w.org, w.second, { chapterAdmin: true });
    w.member = await person(w.org, w.chapter);
    w.secondMember = await person(w.org, w.second);
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("changes nothing while the switch is held", async () => {
    expect(await as(w.a, "select public.set_member_organization_role($1, 'admin', true) v", [w.member])).toMatchObject({ ok: true });
    expect(await orgAdmin(w.org, w.member)).toBe(true);
    expect((await request(w.a, "grant_chapter_admin", { target: w.secondMember, chapter: w.second })).v).toEqual({ required: false, reason: "rule-held" });
  });

  it("refuses a direct Admin grant, refuses self-approval, and grants on another Admin's approval", async () => {
    await release();
    expect(await as(w.a, "select public.set_member_organization_role($1, 'admin', true) v", [w.member])).toMatchObject({ code: "42501", hint: NEEDS });
    expect(await orgAdmin(w.org, w.member)).toBe(false);
    const asked = await request(w.a, "grant_organization_admin", { target: w.member });
    expect(asked.v).toMatchObject({ required: true, request: { status: "pending", kind: "grant_organization_admin", requestedBy: w.a } });
    const id = asked.v.request.id;
    expect(await decide(w.a, id)).toMatchObject({ code: "42501", hint: "own-request" });
    expect((await decide(w.b, id)).v.request).toMatchObject({ status: "used", decidedBy: w.b });
    expect(await orgAdmin(w.org, w.member)).toBe(true);
    expect(await events(id)).toEqual(["requested", "approved", "used"]);
    // The same request again answers its outcome and grants nothing more.
    expect((await decide(w.c, id)).v.request.status).toBe("used");
  });

  it("records a refusal and grants nothing", async () => {
    await release();
    const id = (await request(w.a, "grant_organization_admin", { target: w.member })).v.request.id;
    expect((await decide(w.b, id, false)).v.request).toMatchObject({ status: "refused", decidedBy: w.b });
    expect(await orgAdmin(w.org, w.member)).toBe(false);
    expect(await events(id)).toEqual(["requested", "refused"]);
  });

  it("expires a request after its time, records the expiry at that time, and approves nothing late", async () => {
    await release();
    const id = (await request(w.a, "grant_organization_admin", { target: w.member })).v.request.id;
    expect((await q("select extract(epoch from expires_at - requested_at)::int v from private.admin_approval_requests where id = $1", [id])).rows[0].v).toBe(86400);
    await q("update private.admin_approval_requests set requested_at = now() - interval '25 hours', expires_at = now() - interval '1 hour' where id = $1", [id]);
    const listed = (await as(w.b, "select public.list_admin_approval_requests() v")).v;
    expect(listed.requests.find((row) => row.id === id)).toMatchObject({ status: "expired", canDecide: false });
    expect((await decide(w.b, id)).v.request.status).toBe("expired");
    expect(await orgAdmin(w.org, w.member)).toBe(false);
    const expiry = (await q("select (occurred_at = r.expires_at) v from private.admin_approval_request_events e join private.admin_approval_requests r on r.id = e.request_id where e.request_id = $1 and e.event = 'expired'", [id])).rows;
    expect(expiry).toEqual([{ v: true }]);
  });

  it("lets only an Admin whose reach covers a chapter grant approve it", async () => {
    await release();
    const mainGrant = (await request(w.a, "grant_chapter_admin", { target: w.member, chapter: w.chapter })).v.request.id;
    expect(await decide(w.secondAdmin, mainGrant)).toMatchObject({ code: "42501" });
    const secondGrant = (await request(w.secondAdmin, "grant_chapter_admin", { target: w.secondMember, chapter: w.second })).v.request.id;
    const listed = (await as(w.secondAdmin, "select public.list_admin_approval_requests() v")).v;
    const row = listed.requests.find((entry) => entry.id === secondGrant);
    expect(row.canCancel).toBe(true);
    expect(row.approvers.map((entry) => entry.userId).sort()).toEqual([w.a, w.b, w.c].sort());
    expect((await decide(w.a, secondGrant)).v.request.status).toBe("used");
    expect(await chapterAdmin(w.second, w.secondMember)).toBe(true);
  });

  it("lets a local with one Admin make its second Admin alone, tells the new Admin, and holds full exports", async () => {
    await release();
    const solo = await organization("Fictional Hazel Local");
    const only = await person(solo.org, solo.chapter, { orgAdmin: true });
    const next = await person(solo.org, solo.chapter);
    expect(await request(only, "full_export", { details: { exportKind: "filtered" } })).toMatchObject({ code: "42501", hint: "second-admin-required" });
    expect((await request(only, "grant_chapter_admin", { target: next, chapter: solo.chapter })).v).toEqual({ required: false, reason: "only-admin" });
    expect(await as(only, "select public.set_member_chapter_role($1, $2, 'admin', true) v", [next, solo.chapter])).toMatchObject({ ok: true });
    expect(await chapterAdmin(solo.chapter, next)).toBe(true);
    expect((await q("select count(*)::int v from private.admin_approval_request_events where organization_id = $1 and event = 'granted_alone'", [solo.org])).rows[0].v).toBe(1);
    expect((await q("select count(*)::int v from public.member_notifications where user_id = $1 and copy_key = 'admin.granted_alone'", [next])).rows[0].v).toBe(1);
    // With two Admins now, a third needs approval.
    const third = await person(solo.org, solo.chapter);
    expect(await as(only, "select public.set_member_chapter_role($1, $2, 'admin', true) v", [third, solo.chapter])).toMatchObject({ code: "42501", hint: NEEDS });
  });

  // This edition's rank rule is strict: an Admin resets a lower rank only, so nobody
  // resets an organization Admin here, and an approval never opens that door.
  it("never resets an Admin of the same rank, with or without a request", async () => {
    await release();
    for (const actor of [w.a, w.c]) {
      expect(await request(actor, "reset_admin_mfa", { target: w.b })).toEqual({ code: "42501", message: "admin role required", hint: undefined });
      expect(await as(actor, "select public.begin_mfa_reset($1) v", [w.b])).toEqual({ code: "42501", message: "admin rank insufficient", hint: undefined });
    }
    expect((await q("select count(*)::int v from private.admin_approval_requests where target_user_id = $1", [w.b])).rows[0].v).toBe(0);
    expect((await q("select count(*)::int v from private.member_mfa_reset_boundaries where user_id = $1", [w.b])).rows[0].v).toBe(0);
  });

  it("resets a chapter Admin's two-step sign-in only after a second organization Admin approves, as that Admin", async () => {
    await release();
    const target = await person(w.org, w.chapter, { chapterAdmin: true });
    expect(await as(w.a, "select public.begin_mfa_reset($1) v", [target])).toMatchObject({ code: "42501", hint: NEEDS });
    // A member who is not an Admin resets as before.
    expect(await as(w.a, "select public.begin_mfa_reset($1) v", [w.member])).toMatchObject({ ok: true });
    const id = (await request(w.a, "reset_admin_mfa", { target })).v.request.id;
    expect(await decide(target, id)).toEqual({ code: "42501", message: "admin role required", hint: undefined });
    expect((await decide(w.c, id)).v.request.status).toBe("approved");
    // The requester cannot run it; the approver runs it once.
    expect(await as(w.a, "select public.begin_mfa_reset($1) v", [target])).toMatchObject({ code: "42501", hint: NEEDS });
    expect(await as(w.c, "select public.begin_mfa_reset($1) v", [target])).toMatchObject({ ok: true });
    expect(await status(id)).toBe("used");
    expect(await as(w.c, "select public.begin_mfa_reset($1) v", [target])).toMatchObject({ code: "42501", hint: NEEDS });
  });

  const download = (actor, id) => as(actor, "select public.download_admin_approval_export($1) v", [id]);
  const hasPayload = async (id) => (await q("select download_payload is not null as present from private.admin_approval_requests where id=$1", [id])).rows[0].present;
  const listedRequest = async (actor, id) => (await as(actor, "select public.list_admin_approval_requests() v")).v.requests.find((row) => row.id === id);
  const filtered = { exportKind: "filtered", domains: ["members"], format: "json" };
  const directory = { exportKind: "member_directory_csv", locale: "es" };
  const askExport = async (details) => {
    const result = await request(w.a, "full_export", { details });
    expect(result).toMatchObject({ ok: true, v: { request: { status: "pending" } } });
    return result.v.request.id;
  };

  it("preserves both direct exports and invitation creation while held, including filtered retries", async () => {
    const key = randomUUID();
    const run = () => as(w.a, "select public.request_filtered_organization_export(array['members'], 'json', null, null, $1) v", [key]);
    const first = await run();
    expect(first).toMatchObject({ ok: true, v: { format: "json" } });
    expect((await run()).v.receiptId).toBe(first.v.receiptId);
    expect((await as(w.a, "select public.export_member_directory_csv($1, $2) v", [w.org, w.chapter])).v.scope).toBe("organization");
    expect((await request(w.a, "full_export", { details: filtered })).v).toEqual({ required: false, reason: "rule-held" });
    expect(await as(w.a, "select public.create_member_invitation($1, 'Ana Prueba', $2, 'admin', 'es', $3) v",
      [`${randomUUID()}@example.invalid`, w.chapter, hash()])).toMatchObject({ ok: true, v: { send: true } });
    expect((await q("select count(*)::int n from private.admin_approval_requests where organization_id = $1", [w.org])).rows[0].n).toBe(0);
    await release();
    expect(await run()).toMatchObject({ code: "42501", hint: NEEDS });
  });

  it("builds one directory CSV on approval, with requester audit and learning history, without changing chapter exports", async () => {
    await release();
    await releaseLearningPeriodHold(db);
    expect(await as(w.a, "select public.start_organization_learning_period() v")).toMatchObject({ ok: true });
    const exportSql = "select public.export_member_directory_csv($1, $2, 'en') v";
    expect(await as(w.a, exportSql, [w.org, w.chapter])).toMatchObject({ code: "42501", hint: NEEDS });
    const id = await askExport(directory);
    expect(await download(w.a, id)).toMatchObject({ code: "42501" });
    expect(await decide(w.a, id)).toMatchObject({ code: "42501", hint: "own-request" });
    expect(await decide(w.secondAdmin, id)).toMatchObject({ code: "42501" });
    const approved = await decide(w.b, id);
    expect(approved).toMatchObject({ ok: true, v: { request: { status: "used", decidedBy: w.b } } });
    expect(JSON.stringify(approved.v)).not.toContain("Nombre completo");
    expect((await decide(w.c, id)).v.request.status).toBe("used");
    expect((await q("select actor_user_id from public.organization_audit_ledger where organization_id=$1 and event_type='member_directory_export'", [w.org])).rows).toEqual([{ actor_user_id: w.a }]);
    expect((await q("select actor_user_id from private.learning_action_journal where organization_id=$1 and action_kind='member_directory_export_request'", [w.org])).rows).toEqual([{ actor_user_id: w.a }]);
    expect(await download(w.b, id)).toMatchObject({ code: "42501" });
    expect(await hasPayload(id)).toBe(true);
    expect(await as(w.a, exportSql, [w.org, w.chapter])).toMatchObject({ code: "42501", hint: NEEDS });
    const saved = (await download(w.a, id)).v;
    expect(saved).toMatchObject({ scope: "organization", csv: expect.stringMatching(/^Nombre completo/) });
    expect(saved).not.toHaveProperty("directorySubjects");
    expect(await hasPayload(id)).toBe(false);
    expect(await download(w.a, id)).toMatchObject({ code: "42501" });
    expect((await listedRequest(w.a, id)).downloadExpiresAt).toBeNull();
    expect(await events(id)).toEqual(["requested", "approved", "used", "downloaded"]);
    expect((await as(w.secondAdmin, exportSql, [w.org, w.second])).v).toMatchObject({ scope: "chapter" });
  });

  it("freezes the filtered result at approval, never exposes rows in the list, and expires access after 15 minutes", async () => {
    await release();
    const from = "2001-01-01T00:00:00.000Z";
    const to = "2099-12-31T23:59:59.999Z";
    const options = { ...filtered, from, to };
    const id = await askExport(options);
    expect(await askExport(options)).toBe(id);
    const earlier = await askExport({ ...options, to: "2001-01-02T00:00:00.000Z" });
    expect(earlier).not.toBe(id);
    expect(await decide(w.b, earlier)).toMatchObject({ ok: true });
    expect((await download(w.a, earlier)).v.rows).toEqual([]);
    const decision = await as(w.b, "select jsonb_build_array(public.decide_admin_approval($1, true), auth.uid()) v", [id]);
    expect(decision).toMatchObject({ ok: true, v: [{ request: { status: "used", format: "json", domains: ["members"] } }, w.b] });
    const run = (await q("select * from public.organization_data_export_runs where organization_id=$1 and row_count>0", [w.org])).rows;
    expect(run).toHaveLength(1);
    expect(run[0]).toMatchObject({ requested_by: w.a, format: "json", domains: ["members"] });
    expect(new Date(run[0].filters.from).toISOString()).toBe(from);
    expect(new Date(run[0].filters.to).toISOString()).toBe(to);
    expect(new Date(decision.v[0].request.downloadExpiresAt)).toEqual(run[0].expires_at);
    const listed = await listedRequest(w.b, id);
    expect(listed).toMatchObject({ domains: ["members"], format: "json", status: "used" });
    expect(listed).not.toHaveProperty("rows");
    expect(JSON.stringify(listed)).not.toContain(w.sessions[w.a]);
    await q("update public.member_profiles set full_name='Changed Later' where id=$1", [w.member]);
    expect(await as(w.a, "select public.request_filtered_organization_export(array['members'], 'json') v")).toMatchObject({ code: "42501", hint: NEEDS });
    expect(await download(w.c, id)).toMatchObject({ code: "42501" });
    const other = await organization("Fictional Rowan Local");
    const outsider = await person(other.org, other.chapter, { orgAdmin: true });
    expect(await download(outsider, id)).toMatchObject({ code: "42501" });
    expect((await q("select extract(epoch from download_expires_at - now())::int seconds from private.admin_approval_requests where id=$1", [id])).rows[0].seconds).toBe(900);
    const saved = (await download(w.a, id)).v;
    expect(saved.rows.find((row) => row.values.memberId === w.member).values.name).toMatch(/^Fictional/);
    expect(saved.rows.every((row) => row.domain === "members")).toBe(true);
    expect(await hasPayload(id)).toBe(false);
    expect(await download(w.a, id)).toMatchObject({ code: "42501" });
    expect(await events(id)).toEqual(["requested", "approved", "used", "downloaded"]);
  });

  it("rejects invalid filters and locale, and never delivers after refusal or loss of session", async () => {
    await release();
    for (const bad of [{ domains: [] }, { domains: ["cases", "cases"] }, { domains: ["unknown"] },
      { format: "pdf" }, { from: "tomorrow" }, { from: "2026-10-01T00:00:00Z", to: "2026-09-01T00:00:00Z" }]) {
      expect(await request(w.a, "full_export", { details: { ...filtered, ...bad } })).toMatchObject({ code: "22023" });
    }
    expect(await request(w.a, "full_export", { details: { ...directory, locale: "no-such-locale" } })).toMatchObject({ code: "22023" });
    const refused = await askExport(directory);
    await decide(w.b, refused, false);
    expect(await download(w.a, refused)).toMatchObject({ code: "42501" });
    const id = await askExport(filtered);
    await q("delete from auth.sessions where id=$1", [w.sessions[w.a]]);
    expect(await listedRequest(w.b, id)).toMatchObject({ canDecide: false, decisionHint: "requester-session-ended" });
    expect(await decide(w.b, id)).toMatchObject({ code: "42501", hint: "requester-session-ended" });
    expect(await events(id)).toEqual(["requested"]);
    expect(await status(id)).toBe("pending");
  });

  it("disables an idle request after nine hours but honors a recent refresh of that exact session", async () => {
    await release();
    const id = await askExport(directory);
    const session = w.sessions[w.a];
    await q("update auth.sessions set created_at=now()-interval '10 hours', updated_at=now()-interval '9 hours', refreshed_at=null where id=$1", [session]);
    expect(await listedRequest(w.b, id)).toMatchObject({ canDecide: false, decisionHint: "requester-session-ended" });
    expect(await decide(w.b, id)).toMatchObject({ code: "42501", hint: "requester-session-ended" });
    expect(await events(id)).toEqual(["requested"]);
    await q("update auth.sessions set refreshed_at=(now()-interval '8 hours') at time zone 'UTC' where id=$1", [session]);
    expect(await listedRequest(w.b, id)).toMatchObject({ canDecide: true, decisionHint: null });
    expect(await decide(w.b, id)).toMatchObject({ ok: true, v: { request: { status: "used" } } });
  });

  it("rechecks the hourly limit without using a receipt or blocking unrelated exports", async () => {
    await release();
    const id = await askExport(filtered);
    const csv = await askExport(directory);
    const seed = count => q(`insert into public.organization_audit_events
      (organization_id,event_type,actor_user_id,idempotency_key,metadata)
      select $1,'organization_export_completed',$2,gen_random_uuid(),'{"exportType":"filtered"}'::jsonb
      from generate_series(1,$3)`, [w.org, w.a, count]);
    await seed(29);
    expect(await listedRequest(w.b, id)).toMatchObject({ canDecide: true, decisionHint: null });
    await seed(1);
    expect(await listedRequest(w.b, id)).toMatchObject({ canDecide: false, decisionHint: "export-hourly-limit" });
    expect(await listedRequest(w.a, id)).toMatchObject({ canCancel: true, decisionHint: "export-hourly-limit" });
    expect(await listedRequest(w.b, csv)).toMatchObject({ canDecide: true, decisionHint: null });
    expect(await decide(w.b, id)).toMatchObject({ code: "54000" });
    expect(await events(id)).toEqual(["requested"]);
    expect((await q("select count(*)::int n from public.organization_data_export_runs where organization_id=$1", [w.org])).rows[0].n).toBe(0);
  });

  it("counts only rows inside the requested domains and dates up to the 10,000-row limit", async () => {
    await release();
    const id = await askExport({ ...filtered, domains: ["minutes"] });
    const earlier = await askExport({ ...filtered, domains: ["minutes"], to: "2001-01-01T00:00:00Z" });
    const add = async count => {
      // The record identity trigger takes its chapter from the writer even on owner inserts.
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        sub: w.a, role: "authenticated", aal: "aal2", session_id: w.sessions[w.a],
      })]);
      await q(`insert into public.chapter_records
        (chapter_id,record_type,title,body,occurred_at,created_by,lifecycle_status,visibility)
        select $1,'minutes','Fictional minutes','Agenda',now(),$2,'draft','staff' from generate_series(1,$3)`, [w.chapter, w.a, count]);
      await q("select set_config('request.jwt.claims', '', true)");
    };
    await add(10000);
    expect(await listedRequest(w.b, id)).toMatchObject({ canDecide: true, decisionHint: null });
    await add(1);
    expect(await listedRequest(w.b, id)).toMatchObject({ canDecide: false, decisionHint: "export-row-limit" });
    expect(await listedRequest(w.b, earlier)).toMatchObject({ canDecide: true, decisionHint: null });
    expect(await decide(w.b, id)).toMatchObject({ code: "54000" });
    expect(await events(id)).toEqual(["requested"]);
  }, 60000);

  it("scopes access cleanup to the caller's organization and keeps the scheduled backstop", async () => {
    await release();
    const first = await askExport(filtered);
    const second = await askExport(directory);
    for (const id of [first, second]) {
      expect(await decide(w.b, id)).toMatchObject({ ok: true });
      expect(await hasPayload(id)).toBe(true);
    }
    const expire = (id) => q("update private.admin_approval_requests set download_expires_at=now()-interval '1 second' where id=$1", [id]);
    await expire(first);
    expect(await download(w.a, first)).toMatchObject({ code: "42501" });
    const other = await organization("Fictional Willow Local");
    const admin = await person(other.org, other.chapter, { orgAdmin: true });
    expect(await as(admin, "select public.list_admin_approval_requests() v")).toMatchObject({ ok: true, v: { requests: [] } });
    expect(await hasPayload(first)).toBe(true);
    await listedRequest(w.b, first);
    expect(await hasPayload(first)).toBe(false);
    expect(await hasPayload(second)).toBe(true);
    await expire(second);
    const job = (await q("select command from cron.job where jobname='union-ground-organization-retention' and active")).rows[0];
    expect(job.command).toContain("private.run_due_organization_retention_jobs(25)");
    expect(job.command).toContain("select private.expire_admin_approval_requests(null::uuid);");
    await q("select private.expire_admin_approval_requests(null::uuid)");
    expect(await hasPayload(second)).toBe(false);
    for (const id of [first, second]) expect(await events(id)).toEqual(["requested", "approved", "used"]);
  });

  it("erases all copies containing a deleted person but preserves unrelated downloads", async () => {
    await release();
    const mine = await askExport(directory);
    const theirs = (await request(w.c, "full_export", { details: directory })).v.request.id;
    const members = (await request(w.c, "full_export", { details: filtered })).v.request.id;
    const unrelated = (await request(w.c, "full_export", { details: { ...filtered, domains: ["minutes"] } })).v.request.id;
    for (const id of [mine, theirs, members, unrelated]) {
      expect(await decide(w.b, id)).toMatchObject({ ok: true });
      expect(await hasPayload(id)).toBe(true);
    }
    await q("delete from auth.users where id=$1", [w.a]);
    expect(await hasPayload(mine)).toBe(false);
    expect(await hasPayload(theirs)).toBe(false);
    expect(await hasPayload(members)).toBe(false);
    expect(await hasPayload(unrelated)).toBe(true);
    expect(await download(w.c, theirs)).toMatchObject({ code: "42501" });
    expect(await events(mine)).toEqual(["requested", "approved", "used"]);
  });

  it("rechecks full session, MFA and current export rights when downloading", async () => {
    await release();
    const id = await askExport(directory);
    expect(await decide(w.b, id)).toMatchObject({ ok: true });
    expect(await as(w.a, "select public.download_admin_approval_export($1) v", [id], "aal1")).toMatchObject({ code: "42501" });
    await q("insert into private.member_pin_sessions (session_id, user_id) values ($1, $2)", [w.sessions[w.a], w.a]);
    expect(await download(w.a, id)).toMatchObject({ code: "42501", message: "step-up required" });
    await q("delete from private.member_pin_sessions where session_id=$1", [w.sessions[w.a]]);
    await q("delete from public.organization_role_grants where organization_id=$1 and user_id=$2 and role='admin'", [w.org, w.a]);
    expect(await download(w.a, id)).toMatchObject({ code: "42501" });
    expect(await events(id)).toEqual(["requested", "approved", "used"]);
  });

  it("binds the approving Admin's invitation to its original language, unit and name", async () => {
    await release();
    const email = `${randomUUID()}@example.invalid`;
    const unitId = randomUUID();
    const other = randomUUID();
    await q("insert into private.chapter_units(id,organization_id,chapter_id,name) values($1,$3,$4,'Shop A'), ($2,$3,$5,'Shop B')", [unitId, other, w.org, w.chapter, w.second]);
    const details = { email, fullName: "Ana Prueba", locale: "es", unitId };
    const ask = (fields) => request(w.a, "invite_admin", { chapter: w.chapter, details: { ...details, ...fields } });
    expect(await ask({ unitId: other })).toMatchObject({ code: "42501" });
    expect(await ask({ locale: "invalid" })).toMatchObject({ code: "22023" });
    const id = (await ask({})).v.request.id;
    const approved = (await decide(w.b, id)).v.request;
    expect(approved).toMatchObject({ status: "approved", inviteName: details.fullName, inviteEmail: email, locale: "es", unitId });
    const invite = (actor, locale, unit, name = approved.inviteName) =>
      as(actor, "select public.create_member_invitation($1, $2, $3, 'admin', $4, $5, $6) v", [email, name, w.chapter, locale, hash(), unit]);
    expect(await invite(w.a, "es", unitId)).toMatchObject({ code: "42501", hint: NEEDS });
    expect(await invite(w.b, "en", unitId)).toMatchObject({ code: "42501", hint: NEEDS });
    expect(await invite(w.b, "es", null)).toMatchObject({ code: "42501", hint: NEEDS });
    expect(await invite(w.b, "es", unitId, "Otra Persona")).toMatchObject({ code: "42501", hint: NEEDS });
    const sent = await invite(w.b, approved.locale, approved.unitId);
    expect(sent).toMatchObject({ ok: true, v: { send: true } });
    expect((await q("select i.locale, u.unit_id from public.member_invitations i join private.member_invitation_units u on u.invitation_id=i.id where i.id=$1", [sent.v.invitationId])).rows).toEqual([{ locale: "es", unit_id: unitId }]);
    expect(await status(id)).toBe("used");
    expect((await q("select invite_email v from private.admin_approval_requests where id = $1", [id])).rows[0].v).toBeNull();
  });

  it("refuses members and other organizations' Admins", async () => {
    await release();
    expect(await request(w.member, "grant_organization_admin", { target: w.secondMember })).toMatchObject({ code: "42501" });
    expect(await as(w.member, "select public.list_admin_approval_requests() v")).toMatchObject({ code: "42501" });
    const other = await organization("Fictional Rowan Local");
    const outsider = await person(other.org, other.chapter, { orgAdmin: true });
    const id = (await request(w.a, "grant_organization_admin", { target: w.member })).v.request.id;
    expect(await decide(outsider, id)).toMatchObject({ code: "22023" });
  });

  it("shows a decided request only to people who may decide it (#16080)", async () => {
    await release();
    const other = await organization("Fictional Rowan Local");
    const outsider = await person(other.org, other.chapter);
    const email = `${randomUUID()}@example.invalid`;
    const ask = async (kind, options) => (await request(w.a, kind, options)).v.request.id;
    const invited = await ask("invite_admin", { chapter: w.chapter, details: { email, fullName: "Ana Prueba", locale: "es" } });
    const granted = await ask("grant_chapter_admin", { target: w.member, chapter: w.chapter });
    const refused = await ask("grant_organization_admin", { target: w.secondMember });
    const lead = await person(w.org, w.chapter, { chapterAdmin: true });
    const reset = await ask("reset_admin_mfa", { target: lead });
    expect((await decide(w.b, invited)).v.request.status).toBe("approved");
    expect((await decide(w.b, granted)).v.request.status).toBe("used");
    expect((await decide(w.b, refused, false)).v.request.status).toBe("refused");
    expect((await decide(w.c, reset)).v.request.status).toBe("approved");
    // Another Admin who opens one late still sees the decision, the invited person included.
    expect((await decide(w.c, invited)).v.request).toMatchObject({ status: "approved", decidedBy: w.b, inviteEmail: email, inviteName: "Ana Prueba" });
    expect((await decide(w.c, refused)).v.request).toMatchObject({ status: "refused", decidedBy: w.b });
    for (const id of [invited, granted, refused, reset]) {
      const before = await status(id);
      for (const approve of [true, false]) {
        // A plain member of the same union, and the Admin of another chapter.
        for (const reader of [w.secondMember, w.secondAdmin]) {
          const answer = await decide(reader, id, approve);
          expect(answer).toEqual({ code: "42501", message: "admin role required", hint: undefined });
        }
        // A member of another union does not learn that the request exists.
        expect(await decide(outsider, id, approve)).toEqual({ code: "22023", message: "request not found", hint: undefined });
        expect(await decide(w.a, id, approve)).toMatchObject({ code: "42501", hint: "own-request" });
      }
      expect(await status(id)).toBe(before);
    }
    // The Admin being reset is outranked by everyone who may decide it, and reads none of it.
    expect(await decide(lead, reset)).toEqual({ code: "42501", message: "admin role required", hint: undefined });
  });

  it("names only the Admin who answers a governance request as its handler (#16080)", async () => {
    const other = await organization("Fictional Rowan Local");
    const outsider = await person(other.org, other.chapter);
    const asked = await as(w.member, "insert into public.chapter_governance_requests (request_type, details) values ('access', 'A fictional request.') returning id v");
    expect(asked).toMatchObject({ ok: true });
    const row = async () => (await q("select status, handled_by, response from public.chapter_governance_requests where id = $1", [asked.v])).rows[0];
    for (const change of ["handled_by = $2::uuid", "status = 'denied', handled_by = $2::uuid", "response = $2::text", "status = case when $2::text is null then status else 'denied' end"]) {
      expect(await as(w.a, `update public.chapter_governance_requests set ${change} where id = $1 returning id v`, [asked.v, outsider])).toMatchObject({ code: "42501" });
    }
    expect(await row()).toEqual({ status: "submitted", handled_by: null, response: null });
    expect((await as(w.a, "select public.close_admin_governance_request($1, 'reviewing', 'We are looking at it.') v", [asked.v])).v).toMatchObject({ status: "reviewing", handledBy: w.a });
    expect(await row()).toEqual({ status: "reviewing", handled_by: w.a, response: "We are looking at it." });
  });

  it("keeps the scheduled export sweep running: an unapproved members_directory schedule is skipped, an approved one delivers", async () => {
    await release();
    const DATASETS = "features.automation.scheduled_dataset_exports";
    const other = await organization("Fictional Cedar Local");
    for (const org of [w.org, other.org]) {
      await q("insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, $2, 'true'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value", [org, DATASETS]);
    }
    const due = new Date(Date.now() - 60_000).toISOString();
    const schedule = async (org, dataset) => (await q(
      "insert into public.organization_coordination_records (organization_id, kind, title, status, visibility, config, created_by, idempotency_key) values ($1, 'network_export_schedule', 'Nightly', 'active', 'staff', $2::jsonb, null, gen_random_uuid()) returning id v",
      [org, JSON.stringify({ cadence: "daily", format: "csv", deliveryMode: "internal_download", nextRunAt: due, dataset })])).rows[0].v;
    const directory = await schedule(w.org, "members_directory");
    const events = await schedule(other.org, "events");
    const sweep = async () => {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
      await q("set local role service_role");
      await q("select public.run_due_organization_coordination_exports(now(), 50)");
      await q("reset role");
      await q("select set_config('request.jwt.claims', '', true)");
    };
    const runs = async (id) => (await q("select status, delivery_note from public.organization_coordination_export_runs where schedule_id = $1 order by created_at, id", [id])).rows;
    await sweep();
    expect(await runs(directory)).toEqual([{ status: "skipped", delivery_note: "approval_required" }]);
    expect(await runs(events)).toEqual([{ status: "ready", delivery_note: null }]);
    // The schedule's approval is used at approval, so it does not expire before the next run.
    const id = (await request(w.a, "full_export", { details: { exportKind: "coordination_schedule", scheduleId: directory } })).v.request.id;
    expect((await decide(w.b, id)).v.request.status).toBe("used");
    await q("update private.admin_approval_requests set requested_at = now() - interval '3 days', expires_at = now() - interval '2 days' where id = $1", [id]);
    await q("update public.organization_coordination_records set config = config || jsonb_build_object('nextRunAt', $2::text) where id = $1", [directory, due]);
    await sweep();
    // Both runs share this test transaction's now(), so created_at ties and
    // the uuid id gives no order: compare the two runs as a set.
    const after = await runs(directory);
    expect(after).toHaveLength(2);
    expect(after).toEqual(expect.arrayContaining([
      { status: "skipped", delivery_note: "approval_required" },
      { status: "ready", delivery_note: null },
    ]));
  });

  it("makes only the first second Admin alone: after an Admin is removed, one Admin cannot grant alone", async () => {
    await release();
    const pair = await organization("Fictional Aspen Local");
    const first = await person(pair.org, pair.chapter, { orgAdmin: true });
    const second = await person(pair.org, pair.chapter, { chapterAdmin: true });
    const friend = await person(pair.org, pair.chapter);
    expect(await as(first, "select public.set_member_chapter_role($1, $2, 'admin', false) v", [second, pair.chapter])).toMatchObject({ ok: true });
    expect((await q("select count(*)::int v from private.admin_approval_request_events where organization_id = $1 and event = 'admin_removed'", [pair.org])).rows[0].v).toBe(1);
    expect(await as(first, "select public.set_member_chapter_role($1, $2, 'admin', true) v", [friend, pair.chapter])).toMatchObject({ code: "42501", hint: NEEDS });
    expect(await request(first, "grant_chapter_admin", { target: friend, chapter: pair.chapter })).toMatchObject({ code: "42501", hint: "no-approver" });
  });

  it("refuses a request no other Admin's reach covers, instead of leaving it waiting", async () => {
    await release();
    const mixed = await organization("Fictional Linden Local");
    const lead = await person(mixed.org, mixed.chapter, { orgAdmin: true });
    await person(mixed.org, mixed.chapter, { chapterAdmin: true });
    const member = await person(mixed.org, mixed.chapter);
    expect(await request(lead, "full_export", { details: { exportKind: "filtered" } })).toMatchObject({ code: "42501", hint: "second-admin-required" });
    expect(await request(lead, "grant_organization_admin", { target: member })).toMatchObject({ code: "42501", hint: "no-approver" });
  });

  it("does not revive alone an Admin invitation sent while the rule was held", async () => {
    const email = `${randomUUID()}@example.invalid`;
    const sent = await as(w.a, "select public.create_member_invitation($1, 'Ana Prueba', $2, 'admin', 'en', $3) v", [email, w.chapter, hash()]);
    expect(sent).toMatchObject({ ok: true });
    await release();
    expect(await as(w.a, "select public.resend_member_invitation($1, $2) v", [sent.v.invitationId, hash()])).toMatchObject({ code: "42501", hint: NEEDS });
  });

  it("counts an Admin whose membership ended as a removal, so the other cannot then grant alone", async () => {
    await release();
    const pair = await organization("Fictional Maple Local");
    const first = await person(pair.org, pair.chapter, { orgAdmin: true });
    const second = await person(pair.org, pair.chapter);
    await q("insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2)", [pair.org, second]);
    const friend = await person(pair.org, pair.chapter);
    expect(await as(first, "select public.revoke_member_chapter_membership($1, $2) v", [second, pair.chapter])).toMatchObject({ ok: true });
    expect(await as(first, "select public.set_member_chapter_role($1, $2, 'admin', true) v", [friend, pair.chapter])).toMatchObject({ code: "42501", hint: NEEDS });
  });

  it("holds a chapterless organization Admin's reset of another Admin too", async () => {
    await release();
    const id = randomUUID();
    w.sessions[id] = randomUUID();
    await q("insert into auth.users (id, email) values ($1, $2)", [id, `${id}@second-admin.invalid`]);
    await q("insert into public.organization_memberships (organization_id, user_id, status) values ($1, $2, 'active')", [w.org, id]);
    await q("insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, 'admin', $2)", [w.org, id]);
    await q("update public.member_profiles set chapter_id = null, full_name = 'Fictional chapterless' where id = $1", [id]);
    await q("insert into auth.sessions (id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [w.sessions[id], id]);
    await q("insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), id]);
    expect(await as(id, "select public.begin_mfa_reset($1) v", [w.secondAdmin])).toMatchObject({ code: "42501", hint: NEEDS });
    // Nobody of the same rank is reached at all.
    expect(await as(id, "select public.begin_mfa_reset($1) v", [w.b])).toMatchObject({ code: "42501", message: "admin rank insufficient" });
    expect((await q("select count(*)::int v from private.member_mfa_reset_boundaries where user_id = any($1::uuid[])", [[w.b, w.secondAdmin]])).rows[0].v).toBe(0);
  });

  it("lets the Admin who removed an Admin put them back within a day (learning-period undo)", async () => {
    await release();
    expect(await as(w.a, "select public.set_member_chapter_role($1, $2, 'admin', false) v", [w.secondAdmin, w.second])).toMatchObject({ ok: true });
    expect(await as(w.b, "select public.set_member_chapter_role($1, $2, 'admin', true) v", [w.secondAdmin, w.second])).toMatchObject({ code: "42501", hint: NEEDS });
    expect(await as(w.a, "select public.set_member_chapter_role($1, $2, 'admin', true) v", [w.secondAdmin, w.second])).toMatchObject({ ok: true });
    expect((await q("select count(*)::int v from private.admin_approval_request_events where organization_id = $1 and event = 'restored'", [w.org])).rows[0].v).toBe(1);
    // Only once, and only into the chapter they were removed from.
    expect(await as(w.a, "select public.set_member_chapter_role($1, $2, 'admin', false) v", [w.secondAdmin, w.second])).toMatchObject({ ok: true });
    await q("insert into public.member_chapter_memberships (user_id, chapter_id, status) values ($1, $2, 'active')", [w.secondAdmin, w.chapter]);
    expect(await as(w.a, "select public.set_member_chapter_role($1, $2, 'admin', true) v", [w.secondAdmin, w.chapter])).toMatchObject({ code: "42501", hint: NEEDS });
  });

  it("does not let one Admin promote a local's existing second Admin alone", async () => {
    await release();
    const pair = await organization("Fictional Poplar Local");
    const lead = await person(pair.org, pair.chapter, { orgAdmin: true });
    const chapterLead = await person(pair.org, pair.chapter, { chapterAdmin: true });
    expect(await as(lead, "select public.set_member_organization_role($1, 'admin', true) v", [chapterLead])).toMatchObject({ code: "42501", hint: NEEDS });
  });
});
