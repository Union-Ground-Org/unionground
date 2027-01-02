// @vitest-environment node
// REQ-UG-PRESIDENT-TRENDS-CHAPTER-HISTORY-PHONE-RESOURCES-20261218
// (#14680, part b): on a disposable migrated database, the President desk's
// period read refuses everyone but the chapter's President in a full two-step
// session; keeps to the selected organization and chapter; counts cases, votes
// in ballots that closed, and the people who joined and who left, per period;
// returns a value under the small-group floor, or one person away from an
// earlier release, as null with "small_group" (never 0); and leaves a period
// the records cannot prove, a deleted account's included, as
// "history_unavailable".
//
// UX-UG-PRESIDENT-DESK-MONTHLY-COUNT-OF-DELETED-ACCOUNTS-20261223
// (#15611): once counting has started, an account deleted while its person was
// a member adds one to the month's number and to "Members who left", with
// nothing stored that names the person or the day; a month the number cannot
// prove stays "history_unavailable".
//
// Every fixture is fictional and lives inside one transaction per test that is
// rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
// The read is re-created inside each rolled-back transaction with now() fixed
// here, so the proof reads the same months whenever it runs.
const INSTANT = "2026-12-10T15:00:00Z";
const READ = "public.get_vp_desk_trends(text,integer)";
const HU = "history_unavailable";
const SMALL = "small_group";

live("President desk period read (#14680)", () => {
  let db;
  let w;
  let order;
  const q = (text, values = []) => db.query(text, values);

  // Runs sql as the person and returns the payload or the refusal's code. A
  // read that answers keeps what it wrote (the guard's partitions), as a
  // committed read would; a refused one is rolled back to its savepoint.
  async function as(person, sql, params = [], { aal = "aal2", role = "authenticated" } = {}) {
    await q("savepoint reader_call");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: person, role, session_id: w.sessions[person], aal })]);
      await q(`set local role ${role}`);
      const result = await q(sql, params);
      await q("reset role");
      await q("select set_config('request.jwt.claims', '', true)");
      await q("release savepoint reader_call");
      return { data: result.rows[0]?.data };
    } catch (error) {
      await q("rollback to savepoint reader_call");
      await q("release savepoint reader_call");
      return { code: error.code, message: error.message };
    }
  }
  const read = (person = w.president, unit = "month", periods = 4, options) =>
    as(person, "select public.get_vp_desk_trends($1, $2) data", [unit, periods], options);
  async function figure(key, unit, periods) {
    const { data, code } = await read(w.president, unit, periods);
    expect(code).toBeUndefined();
    return data.figures[key];
  }

  async function people(count, org, chapter, joined = "2026-09-01T00:00:00Z") {
    const ids = Array.from({ length: count }, () => randomUUID());
    for (const id of ids) w.sessions[id] = randomUUID();
    await q("insert into auth.users(id, email) select u, u::text || '@president-trends.invalid' from unnest($1::uuid[]) u", [ids]);
    await q("update public.member_profiles set chapter_id = $2, full_name = 'Fictional desk member', language = 'en' where id = any($1::uuid[])", [ids, chapter]);
    await q("insert into public.organization_memberships(organization_id, user_id, status, created_at) select $2, u, 'active', $3::timestamptz from unnest($1::uuid[]) u", [ids, org, joined]);
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status, joined_at) select u, $2, 'active', $3::timestamptz from unnest($1::uuid[]) u", [ids, chapter, joined]);
    await q("insert into auth.sessions(id, user_id, created_at, updated_at, aal) select (s ->> 'session')::uuid, (s ->> 'user')::uuid, now(), now(), 'aal2' from jsonb_array_elements($1::jsonb) s",
      [JSON.stringify(ids.map((id) => ({ user: id, session: w.sessions[id] })))]);
    await q("insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at) select gen_random_uuid(), u, 'President trends proof', 'totp', 'verified', now(), now() from unnest($1::uuid[]) u", [ids]);
    return ids;
  }
  async function grantRole(person, role, chapter) {
    await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, $2, $3) on conflict do nothing", [person, role, chapter]);
    await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, $2, $3)", [person, role, chapter]);
  }
  // The audit row grant_ and revoke_member_chapter_membership write.
  const audit = (action, target, at, chapter = w.chapter) => q(
    "insert into public.member_admin_audit(actor, action, target_user, detail, created_at, organization_id) values ($1, $2, $3, $4::jsonb, $5::timestamptz, $6)",
    [w.admin, `${action}_chapter_membership`, target, JSON.stringify({ chapterId: chapter }), at, w.org]);
  async function leave(ids, at) {
    for (const id of ids) await audit("revoke", id, at);
    await q("update public.member_chapter_memberships set status = 'revoked', revoked_at = $2::timestamptz where chapter_id = $3 and user_id = any($1::uuid[])", [ids, at, w.chapter]);
  }
  const rejoin = (ids) => q("update public.member_chapter_memberships set status = 'active', revoked_at = null where chapter_id = $2 and user_id = any($1::uuid[])", [ids, w.chapter]);
  const invited = (person, at, kind = "provision") => q(`insert into public.member_invitations(normalized_email, full_name, first_name, initials, chapter_id, status, auth_user_id, kind, created_at, expires_at, accepting_at, accepted_at)
    values ($1::text || '@president-trends.invalid', 'Fictional desk member', 'Fictional', 'FM', $2, 'accepted', $1::uuid, $3, $4::timestamptz, $4::timestamptz + interval '1 day', $4::timestamptz, $4::timestamptz)`,
  [person, w.chapter, kind, at]);

  async function ballot({ votes, picks = 0, closes, closed = closes, chapter = w.chapter, org = w.org, state = "closed" }) {
    const id = `pt-${randomUUID()}`;
    await q(`insert into public.member_ballots(id, title, closes_at, closed_at, active, campaign_state, order_index, chapter_id, organization_id, max_selections)
      values ($1, 'Fictional contract vote', $2::timestamptz, $3::timestamptz, $4 = 'open', $4, $5, $6, $7, 2)`, [id, closes, closed, state, order++, chapter, org]);
    await q("insert into public.member_ballot_options(id, ballot_id, label, order_index) values ($1 || '-yes', $1, 'Yes', 0), ($1 || '-no', $1, 'No', 1)", [id]);
    await q(`insert into public.member_ballot_choices(ballot_id, option_id, counts_for_turnout)
      select $1, $1 || '-yes', true from generate_series(1, $2::integer) union all select $1, $1 || '-no', false from generate_series(1, $3::integer)`, [id, votes, picks]);
    return id;
  }

  async function cases(count, owner, { chapter = w.chapter, created = "2026-10-05T10:00:00Z", resolved = null } = {}) {
    const ids = Array.from({ length: count }, () => randomUUID());
    await q(`insert into public.member_cases(id, user_id, organization_id, chapter_id, reference, title, case_type, articles, step, status)
      select c, $2, $3, $4, 'PT-' || left(c::text, 8), 'Fictional schedule grievance', 'other', '', 'Step 1', $5 from unnest($1::uuid[]) c`,
    [ids, owner, w.org, chapter, resolved ? "resolved" : "active"]);
    await q("set local session_replication_role = replica");
    await q("delete from private.casework_record_versions where case_id = any($1::uuid[])", [ids]);
    await q("update public.member_cases set created_at = $2::timestamptz where id = any($1::uuid[])", [ids, created]);
    const versions = [["INSERT", null, { status: "active" }, created], ...(resolved ? [["UPDATE", { status: "active" }, { status: "resolved" }, resolved]] : [])];
    for (const [op, from, to, at] of versions) {
      await q(`insert into private.casework_record_versions(case_id, organization_id, chapter_id, record_table, record_id, op, old_row, new_row, at)
        select c, $2, $3, 'member_cases', c::text, $4, $5::jsonb, $6::jsonb, $7::timestamptz from unnest($1::uuid[]) c`,
      [ids, w.org, chapter, op, from && JSON.stringify(from), JSON.stringify(to), at]);
    }
    await q("set local session_replication_role = origin");
    return ids;
  }

  beforeEach(async () => {
    db = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), application_name: "president-desk-trends-proof" });
    await db.connect();
    await q("begin");
    await q("set local statement_timeout = '120s'");
    order = 914600;
    w = { org: randomUUID(), other: randomUUID(), sessions: {} };
    w.chapter = `pt-home-${w.org}`;
    w.sibling = `pt-sibling-${w.org}`;
    w.foreign = `pt-foreign-${w.other}`;
    await q("insert into public.organizations(id, slug, name, time_zone, kind) values ($1::uuid, $1::text, 'Fictional Linden Local', 'America/New_York', 'union'), ($2::uuid, $2::text, 'Fictional Alder Local', 'America/Chicago', 'union')", [w.org, w.other]);
    await q("insert into public.chapters(id, name, slug, organization_id, order_index) values ($1, 'Linden chapter', $1, $4, 914521), ($2, 'Linden north', $2, $4, 914522), ($3, 'Alder chapter', $3, $5, 914523)", [w.chapter, w.sibling, w.foreign, w.org, w.other]);
    await q("insert into public.org_security_policy(id, organization_id, require_staff_mfa) values (true, $1, true) on conflict do nothing", [w.org]);
    [w.president, w.advisor, w.admin, w.member] = await people(4, w.org, w.chapter);
    await grantRole(w.president, "vp", w.chapter);
    await grantRole(w.advisor, "advisor", w.chapter);
    await grantRole(w.admin, "admin", w.chapter);
    const definition = (await q("select pg_get_functiondef($1::regprocedure) v", [READ])).rows[0].v;
    expect(definition.match(/pg_catalog\.now\(\)/g)?.length).toBeGreaterThan(0);
    await q(definition.replaceAll("pg_catalog.now()", `'${INSTANT}'::timestamptz`));
  }, 120_000);

  afterEach(async () => {
    if (db) {
      await q("rollback").catch(() => {});
      await db.end();
    }
  });

  it("answers the chapter's President only, in a full two-step session", async () => {
    for (const person of [w.advisor, w.admin, w.member]) expect((await read(person)).code).toBe("42501");
    expect((await read(w.president, "month", 4, { aal: "aal1" })).code).toBe("42501");
    expect((await read(w.president, "month", 4, { role: "anon" })).code).toBe("42501");
    expect((await read(w.president, "day")).code).toBe("22023");
    const { data, code } = await read();
    expect(code).toBeUndefined();
    expect(data).toMatchObject({ unit: "month", timeZone: "America/New_York", floor: 25 });
    expect(data.periods).toEqual([
      { start: "2026-09-01", end: "2026-09-30" }, { start: "2026-10-01", end: "2026-10-31" },
      { start: "2026-11-01", end: "2026-11-30" }, { start: "2026-12-01", end: "2026-12-10" },
    ]);
    expect(Object.keys(data.figures).sort()).toEqual(["membersJoined", "membersLeft", "openCases", "resolvedCases", "votesCast"]);
    // Nothing reaches the floor: Hidden with the reason, never 0.
    for (const value of Object.values(data.figures)) {
      expect(value.history).toEqual([null, null, null, null]);
      expect(value.reasons.every((reason) => reason === SMALL || reason === HU)).toBe(true);
    }
  });

  it("counts the chapter's cases open at each period's end and resolved in it, as the desk counts them today", async () => {
    await cases(30, w.member);
    await cases(26, w.member, { resolved: "2026-11-12T10:00:00Z" });
    const [neighbour] = await people(1, w.org, w.sibling);
    await cases(40, neighbour, { chapter: w.sibling });
    const { data } = await read();
    // September began before the case history did, on September 17.
    expect(data.figures.openCases).toMatchObject({ goodWhen: "down", history: [null, 56, 30, 30], reasons: [SMALL, null, null, null] });
    expect(data.figures.resolvedCases).toMatchObject({ goodWhen: "up", history: [null, null, 26, null], reasons: [HU, SMALL, null, SMALL] });
    expect((await as(w.president, "select public.get_vp_overview() data")).data.activeGrievances).toBe(30);
  });

  it("counts the votes in ballots that closed in the period, the chapter's and the whole organization's", async () => {
    await ballot({ votes: 20, picks: 9, closes: "2026-10-20T16:00:00Z" });
    await ballot({ votes: 10, closes: "2026-10-22T16:00:00Z", chapter: null });
    // Not this President's ballots, not closed yet, or a draft.
    await ballot({ votes: 50, closes: "2026-10-21T16:00:00Z", chapter: w.sibling });
    await ballot({ votes: 50, closes: "2026-10-21T16:00:00Z", chapter: null, org: w.other });
    await ballot({ votes: 50, closes: "2026-12-20T16:00:00Z", closed: null, state: "open" });
    await ballot({ votes: 50, closes: "2026-10-21T16:00:00Z", closed: null, state: "draft" });
    // Closed early by an officer: November, not December. Past its closing
    // time and still marked open: closed at that time.
    await ballot({ votes: 27, closes: "2026-12-05T16:00:00Z", closed: "2026-11-10T16:00:00Z" });
    await ballot({ votes: 31, closes: "2026-12-03T16:00:00Z", closed: null, state: "open" });
    // Closed with no recorded time: closed before closing was recorded.
    await ballot({ votes: 60, closes: "2026-09-20T16:00:00Z", closed: null });
    expect(await figure("votesCast")).toMatchObject({ unit: "count", goodWhen: "up", history: [null, 30, 27, 31], reasons: [SMALL, null, null, null] });
    // A year that began before the records did proves no total.
    expect(await figure("votesCast", "year", 1)).toMatchObject({ history: [null], reasons: [HU] });
  });

  it("counts who joined and who left, a person who left and came back included, and no repeated grant", async () => {
    const october = await people(28, w.org, w.chapter, "2026-10-06T12:00:00Z");
    await people(30, w.org, w.sibling, "2026-10-07T12:00:00Z");
    // Repeated grants to people who are already in count nobody.
    for (const id of october) await audit("grant", id, "2026-11-03T12:00:00Z");
    // 26 leave in November: 25 come back in December, 13 through a new
    // invitation and 12 through an admin's grant. The row then keeps neither
    // the departure nor the return.
    const gone = october.slice(0, 26);
    await leave(gone, "2026-11-20T12:00:00Z");
    const back = gone.slice(0, 25);
    await rejoin(back);
    for (const id of back.slice(0, 13)) await invited(id, "2026-12-02T12:00:00Z", "reactivation");
    for (const id of back.slice(13)) await audit("grant", id, "2026-12-02T12:00:00Z");
    expect(await figure("membersJoined")).toMatchObject({ goodWhen: "up", history: [null, 28, null, 25], reasons: [SMALL, null, SMALL, null] });
    expect(await figure("membersLeft")).toMatchObject({ goodWhen: "down", history: [null, null, 26, null], reasons: [SMALL, SMALL, null, SMALL] });
    // August 1 is before the records: that month is unavailable, not Hidden.
    expect((await figure("membersLeft", "month", 5)).reasons[0]).toBe(HU);
    expect((await figure("membersJoined", "month", 5)).reasons[0]).toBe(HU);
  });

  it("counts a directory sync's removal once, only for people who were in the chapter", async () => {
    const members = await people(26, w.org, w.chapter, "2026-10-06T12:00:00Z");
    const elsewhere = await people(5, w.org, w.sibling, "2026-10-06T12:00:00Z");
    for (const id of [...members, ...elsewhere]) {
      await q(`insert into public.organization_audit_ledger(organization_id, domain, event_type, action, entity_type, entity_id, idempotency_key, occurred_at)
        values ($1, 'membership', 'membership.scim_deprovisioned', 'revoke', 'membership', $2, gen_random_uuid(), '2026-11-20T12:00:00Z')`, [w.org, id]);
    }
    await q("update public.member_chapter_memberships set status = 'revoked', revoked_at = '2026-11-20T12:00:00.5Z' where chapter_id = $2 and user_id = any($1::uuid[])", [members, w.chapter]);
    expect((await figure("membersLeft")).history).toEqual([null, null, 26, null]);
  });

  it("calls joined and left unavailable where a deleted account leaves them unproved, and keeps the votes", async () => {
    const [september, october] = [await people(30, w.org, w.chapter, "2026-09-10T12:00:00Z"), await people(30, w.org, w.chapter, "2026-10-06T12:00:00Z")];
    await invited(october[0], "2026-10-06T12:00:00Z");
    await ballot({ votes: 30, closes: "2026-10-20T16:00:00Z" });
    await leave(september.slice(0, 26), "2026-09-25T12:00:00Z");
    const before = (await read()).data.figures;
    expect(before.membersJoined.history).toEqual([30, 30, null, null]);
    expect(before.membersLeft).toMatchObject({ history: [26, null, null, null], reasons: [null, SMALL, SMALL, SMALL] });

    await q("delete from auth.users where id = $1", [october[0]]);
    const after = (await read()).data.figures;
    // 29 rows are left for October; saying 29, or Hidden, would be a guess.
    expect(after.membersJoined).toMatchObject({ history: [30, null, null, null], reasons: [null, HU, SMALL, SMALL] });
    // Nothing says when the account was deleted: every period since it joined.
    expect(after.membersLeft).toMatchObject({ history: [26, null, null, null], reasons: [null, HU, HU, HU] });
    expect(after.votesCast.history).toEqual([null, 30, null, null]);
  });

  it("does the same for a deleted person whose only record is a grant, a chapter or an organization they created", async () => {
    const [granted] = await people(1, w.org, w.chapter, "2026-10-06T12:00:00Z");
    await audit("grant", granted, "2026-10-06T12:00:00Z");
    await q("delete from auth.users where id = $1", [granted]);
    expect((await figure("membersLeft")).reasons).toEqual([SMALL, HU, HU, HU]);
    await q("delete from public.member_admin_audit where organization_id = $1", [w.org]);
    expect((await figure("membersLeft")).reasons).toEqual([SMALL, SMALL, SMALL, SMALL]);
    await q("insert into public.member_admin_audit(action, detail, created_at) values ('create_chapter', $1::jsonb, '2026-10-02T12:00:00Z')", [JSON.stringify({ chapterId: w.chapter })]);
    // Before October 31, 2026 creating a chapter made nobody a member.
    expect((await figure("membersLeft")).reasons).toEqual([SMALL, SMALL, SMALL, SMALL]);
    await q("insert into public.member_admin_audit(action, detail, created_at) values ('create_chapter', $1::jsonb, '2026-11-02T12:00:00Z')", [JSON.stringify({ chapterId: w.chapter, creatorMembership: true })]);
    expect((await figure("membersLeft")).reasons).toEqual([SMALL, SMALL, HU, HU]);
    await q(`insert into public.organization_audit_ledger(organization_id, domain, event_type, action, entity_type, entity_id, idempotency_key, occurred_at, metadata)
      values ($1::uuid, 'administration', 'organization_self_created', 'create', 'organization', $1::text, gen_random_uuid(), '2026-09-02T12:00:00Z', $2::jsonb)`,
    [w.org, JSON.stringify({ organizationId: w.org, chapterId: w.chapter })]);
    expect((await figure("membersLeft")).reasons).toEqual([HU, HU, HU, HU]);
  });

  it("withholds a one-person change after a release, each figure in its own partition", async () => {
    await people(26, w.org, w.chapter, "2026-10-06T12:00:00Z");
    expect((await figure("membersJoined")).history).toEqual([null, 26, null, null]);
    await people(1, w.org, w.chapter, "2026-10-08T12:00:00Z");
    expect(await figure("membersJoined")).toMatchObject({ history: [null, null, null, null], reasons: [SMALL, SMALL, SMALL, SMALL] });
    await ballot({ votes: 27, closes: "2026-10-20T16:00:00Z" });
    await cases(30, w.member);
    await read();
    const scopes = (await q("select array_agg(scope order by scope) v from private.pulse_release_partitions where organization_id = $1", [w.org])).rows[0].v;
    expect(scopes).toEqual([
      "desk-vp-membersJoined-month:2026-10-01", "desk-vp-openCases-at:2026-10-31", "desk-vp-openCases-at:2026-11-30",
      "desk-vp-openCases-now:2026-12-07", "desk-vp-votesCast-month:2026-10-01",
    ]);
  });

  // Counting is off after the migration; a test turns it on as of a moment.
  const countFrom = (at) => q("update private.deleted_account_counting set started_at = $1::timestamptz", [at]);
  const months = async (chapter = w.chapter) => (await q("select month::text, accounts from private.chapter_deleted_account_months where chapter_id = $1 order by month", [chapter])).rows;
  // Deletes the accounts as if it were that moment.
  async function deleteAccounts(ids, at) {
    const definition = (await q("select pg_get_functiondef('private.count_deleted_account_departure(uuid,jsonb)'::regprocedure) v")).rows[0].v;
    expect(definition).toContain("pg_catalog.now()");
    await q(definition.replaceAll("pg_catalog.now()", `'${at}'::timestamptz`));
    await q("delete from auth.users where id = any($1::uuid[])", [ids]);
    await q(definition);
  }
  async function joinedByInvitation(count, at) {
    const ids = await people(count, w.org, w.chapter, at);
    for (const id of ids) await invited(id, at);
    return ids;
  }

  it("stores nothing until the operator starts it, and refuses to start before a later legal release", async () => {
    await people(30, w.org, w.chapter, "2026-09-10T12:00:00Z");
    const [gone] = await joinedByInvitation(1, "2026-10-06T12:00:00Z");
    await deleteAccounts([gone], "2026-11-10T12:00:00Z");
    expect(await months()).toEqual([]);
    expect((await figure("membersLeft")).reasons).toEqual([SMALL, HU, HU, HU]);

    const start = (version) => `select private.start_deleted_account_counting('${version}') data`;
    const refused = async (version, message) => {
      await q("savepoint before_start");
      await expect(q(start(version))).rejects.toMatchObject({ code: "55000", message: expect.stringContaining(message) });
      await q("rollback to savepoint before_start");
    };
    const legal = (await q("select pg_get_functiondef('private.legal_acceptance_versions(jsonb)'::regprocedure) v")).rows[0].v;
    const [, installed] = /"retention-schedule":"([0-9.]+)"/.exec(legal);
    const later = `${Number(installed.split(".")[0])}.${Number(installed.split(".")[1]) + 8}.0`;
    await refused(installed, "still the one that does not name this count");
    // A release that leaves the retention schedule alone does not open it.
    await q(legal.replace(/"privacy-policy":"[0-9.]+"/, '"privacy-policy":"99.0.0"'));
    await refused(installed, "still the one that does not name this count");
    // A later schedule does, for an operator who names that version. 1.10 is later than 1.2.
    await q(legal.replace(`"retention-schedule":"${installed}"`, `"retention-schedule":"${later}"`));
    await refused(installed, "name the published retention schedule version");
    const first = (await q(start(later))).rows[0].data;
    expect(first).toBeInstanceOf(Date);
    expect((await q(start(later))).rows[0].data).toEqual(first);

    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const sql of [start(later), "select private.published_retention_version()", "select private.count_deleted_account_departure(gen_random_uuid(), null)", `select private.chapter_membership_records('${w.org}', '${w.chapter}')`,
        "select * from private.chapter_deleted_account_months", "select * from private.deleted_account_counting"]) {
        expect((await as(w.president, sql, [], { role })).code, `${role}: ${sql}`).toBe("42501");
      }
    }
  });

  it("counts accounts deleted in a month, with no person, day or account in what it keeps", async () => {
    await people(40, w.org, w.chapter, "2026-09-05T12:00:00Z");
    const members = await joinedByInvitation(27, "2026-09-10T12:00:00Z");
    await countFrom("2026-09-30T12:00:00Z");
    // 8:30 PM on October 31 in New York is already November in UTC.
    await deleteAccounts(members.slice(0, 25), "2026-10-15T12:00:00Z");
    await deleteAccounts(members.slice(25, 26), "2026-11-01T00:30:00Z");
    // September began before the count did, and a deleted person had joined.
    const counted = { goodWhen: "down", history: [null, 26, null, null], reasons: [HU, null, SMALL, SMALL] };
    expect(await figure("membersLeft")).toMatchObject(counted);
    expect(await figure("membersLeft")).toMatchObject(counted);

    const kept = (await q("select * from private.chapter_deleted_account_months where organization_id = $1", [w.org])).rows;
    expect(kept).toHaveLength(1);
    expect(Object.keys(kept[0]).sort()).toEqual(["accounts", "chapter_id", "month", "organization_id", "seed"]);
    expect(kept[0]).toMatchObject({ chapter_id: w.chapter, accounts: 26 });
    for (const id of members) expect(JSON.stringify(kept)).not.toContain(id);

    // Only the month is kept, so its weeks are unproved; November's are not.
    const weeks = (await read(w.president, "week", 12)).data;
    weeks.periods.forEach((period, index) => {
      const reason = period.start < "2026-09-30" || period.start <= "2026-10-31" ? HU : SMALL;
      expect(weeks.figures.membersLeft.reasons[index], period.start).toBe(reason);
    });

    // One more deletion after the total was shown is withheld, as any change of one.
    await deleteAccounts(members.slice(26), "2026-10-20T12:00:00Z");
    expect((await months())[0].accounts).toBe(27);
    expect(await figure("membersLeft")).toMatchObject({ history: [null, null, null, null], reasons: [HU, SMALL, SMALL, SMALL] });
  });

  it("keeps a shown total when people who were removed delete their accounts later", async () => {
    await people(30, w.org, w.chapter, "2026-09-05T12:00:00Z");
    await countFrom("2026-09-30T12:00:00Z");
    const members = await joinedByInvitation(26, "2026-10-06T12:00:00Z");
    await leave(members, "2026-11-20T12:00:00Z");
    expect((await figure("membersLeft")).history).toEqual([null, null, 26, null]);
    await deleteAccounts(members.slice(0, 3), "2026-12-05T12:00:00Z");
    expect(await months()).toEqual([]);
    expect(await figure("membersLeft")).toMatchObject({ history: [null, null, 26, null], reasons: [SMALL, SMALL, null, SMALL] });
    // The audit row keeps the day, so the week stays proved too.
    const { data } = await read(w.president, "week", 4);
    expect(data.figures.membersLeft.history).toEqual([26, null, null, null]);
  });

  it("marks a month it cannot count in a small chapter, and never turns it back into a number", async () => {
    await countFrom("2026-09-30T12:00:00Z");
    // Nobody here has an invitation or a grant: once they are gone, only the
    // mark says so.
    const members = await people(22, w.org, w.chapter, "2026-10-06T12:00:00Z");
    // 26 active, then 25, then 24.
    await deleteAccounts(members.slice(0, 2), "2026-11-10T12:00:00Z");
    expect(await months()).toEqual([{ month: "2026-11-01", accounts: 2 }]);
    await deleteAccounts(members.slice(2, 3), "2026-11-11T12:00:00Z");
    expect(await months()).toEqual([{ month: "2026-11-01", accounts: null }]);
    await people(30, w.org, w.chapter, "2026-11-12T12:00:00Z");
    await deleteAccounts(members.slice(3, 4), "2026-11-13T12:00:00Z");
    expect(await months()).toEqual([{ month: "2026-11-01", accounts: null }]);
    expect((await figure("membersLeft")).reasons).toEqual([SMALL, SMALL, HU, SMALL]);
    // A month that counting started in is unproved once it holds a deletion.
    await countFrom("2026-11-05T12:00:00Z");
    expect((await figure("membersLeft")).reasons).toEqual([SMALL, SMALL, HU, SMALL]);
  });

  it("marks the months whose remaining records would not add up to one departure", async () => {
    await people(40, w.org, w.chapter, "2026-09-05T12:00:00Z");
    await countFrom("2026-09-30T12:00:00Z");
    const [synced, returned, undone] = await joinedByInvitation(3, "2026-10-02T12:00:00Z");
    // A directory sync leaves no record of which chapter the person left.
    await q(`insert into public.organization_audit_ledger(organization_id, domain, event_type, action, entity_type, entity_id, idempotency_key, occurred_at)
      values ($1, 'membership', 'membership.scim_deprovisioned', 'revoke', 'membership', $2, gen_random_uuid(), '2026-10-20T12:00:00Z')`, [w.org, synced]);
    await q("update public.member_chapter_memberships set status = 'revoked', revoked_at = '2026-10-20T12:00:00.5Z' where chapter_id = $2 and user_id = $1", [synced, w.chapter]);
    await deleteAccounts([synced], "2026-12-02T12:00:00Z");
    expect(await months()).toEqual([{ month: "2026-10-01", accounts: null }]);
    await q("delete from private.chapter_deleted_account_months");
    // Removed, back, then deleted in one year: one person, not two.
    await leave([returned], "2026-11-05T12:00:00Z");
    await rejoin([returned]);
    await audit("grant", returned, "2026-11-20T12:00:00Z");
    await deleteAccounts([returned], "2026-12-03T12:00:00Z");
    expect(await months()).toEqual([{ month: "2026-11-01", accounts: null }, { month: "2026-12-01", accounts: null }]);
    await q("delete from private.chapter_deleted_account_months");
    // A practice removal that was undone is no departure, but its row stays.
    await practiceRemovalUndone([undone], "2026-10-08T12:00:00Z", "2026-10-09T12:00:00Z");
    await deleteAccounts([undone], "2026-12-04T12:00:00Z");
    expect(await months()).toEqual([{ month: "2026-10-01", accounts: null }, { month: "2026-12-01", accounts: null }]);
    expect((await figure("membersLeft")).reasons).toEqual([SMALL, HU, SMALL, HU]);
  });

  async function practiceRemovalUndone(ids, at, back) {
    await leave(ids, at);
    await rejoin(ids);
    for (const id of ids) await audit("grant", id, back);
    await q("update public.member_admin_audit set detail = detail || '{\"learningUndo\": true}' where action = 'grant_chapter_membership' and target_user = any($1::uuid[]) and created_at = $2::timestamptz", [ids, back]);
  }

  it("counts a practice removal that was undone as neither left nor joined", async () => {
    const members = await people(30, w.org, w.chapter, "2026-09-10T12:00:00Z");
    await practiceRemovalUndone(members, "2026-11-08T12:00:00Z", "2026-12-02T12:00:00Z");
    expect((await figure("membersLeft")).history).toEqual([null, null, null, null]);
    expect((await figure("membersJoined")).history).toEqual([30, null, null, null]);
    // A real removal after it still counts.
    await leave(members, "2026-12-05T12:00:00Z");
    expect((await figure("membersLeft")).history).toEqual([null, null, null, 30]);
  });

  it("counts a person who left twice in one period once, and keeps the total that was shown", async () => {
    await people(30, w.org, w.chapter, "2026-09-05T12:00:00Z");
    await countFrom("2026-09-30T12:00:00Z");
    const members = await joinedByInvitation(26, "2026-10-02T12:00:00Z");
    await leave(members, "2026-11-05T12:00:00Z");
    expect((await figure("membersLeft")).history).toEqual([null, null, 26, null]);
    await rejoin(members.slice(0, 1));
    await audit("grant", members[0], "2026-11-10T12:00:00Z");
    await leave(members.slice(0, 1), "2026-11-20T12:00:00Z");
    expect(await figure("membersLeft")).toMatchObject({ history: [null, null, 26, null], reasons: [SMALL, SMALL, null, SMALL] });
  });

  it("keeps the release guard's memory of a period shown before counting: one more departure stays withheld", async () => {
    const members = await people(27, w.org, w.chapter, "2026-09-10T12:00:00Z");
    await leave(members.slice(0, 26), "2026-11-05T12:00:00Z");
    expect((await figure("membersLeft")).history).toEqual([null, null, 26, null]);
    // #14680's read stored the people's own ids. Asking the guard about those
    // again adds nothing, so what it remembers from before still counts.
    const remembered = async () => (await q("select jsonb_array_length(jsonb_path_query_array(atoms, '$[*][*]')) v from private.pulse_release_partitions where organization_id = $1 and scope = 'desk-vp-membersLeft-month:2026-11-01'", [w.org])).rows[0].v;
    expect(await remembered()).toBe(26);
    const asked = await as(w.president, "select private.pulse_release_safe($1::uuid, jsonb_build_array($2::jsonb), 'desk-vp-membersLeft-month:2026-11-01') data",
      [w.org, JSON.stringify(members.slice(0, 26))], { role: "postgres" });
    expect(asked).toEqual({ data: true });
    expect(await remembered()).toBe(26);
    await countFrom("2026-12-01T12:00:00Z");
    await leave(members.slice(26), "2026-11-20T12:00:00Z");
    expect(await figure("membersLeft")).toMatchObject({ history: [null, null, null, null], reasons: [SMALL, SMALL, SMALL, SMALL] });
  });

  it("keeps a total shown while the count was on withheld after the undo, not one person apart from the next", async () => {
    await people(30, w.org, w.chapter, "2026-09-05T12:00:00Z");
    await countFrom("2026-09-30T12:00:00Z");
    const members = await joinedByInvitation(54, "2026-10-02T12:00:00Z");
    await leave(members.slice(0, 26), "2026-11-05T12:00:00Z");
    expect((await figure("membersLeft")).history).toEqual([null, null, 26, null]);
    // The undo file's own statement, then the read it brings back.
    const undo = readFileSync("supabase/rollback/20261221067101_president_desk_deleted_account_months.sql", "utf8");
    const [mark, ...others] = undo.match(/update private\.pulse_release_partitions p[\s\S]*?;\n/g);
    expect(others).toEqual([]);
    expect((await q(mark)).rowCount).toBe(1);
    const earlier = undo.slice(undo.indexOf("create or replace function public.get_vp_desk_trends("));
    await q(earlier.slice(0, earlier.indexOf("$function$;") + 11).replaceAll("pg_catalog.now()", `'${INSTANT}'::timestamptz`));
    await leave(members.slice(26, 27), "2026-11-20T12:00:00Z");
    expect(await figure("membersLeft")).toMatchObject({ history: [null, null, null, null], reasons: [SMALL, SMALL, SMALL, SMALL] });
    // A month nobody opened then is counted as usual.
    await leave(members.slice(27), "2026-10-20T12:00:00Z");
    expect((await figure("membersLeft")).history).toEqual([null, 27, null, null]);
  });

  it("counts each chapter apart, and not an account that was never finished", async () => {
    await people(30, w.org, w.chapter, "2026-09-05T12:00:00Z");
    await people(30, w.org, w.sibling, "2026-09-05T12:00:00Z");
    await countFrom("2026-09-30T12:00:00Z");
    const [both, unfinished] = await people(2, w.org, w.chapter, "2026-10-06T12:00:00Z");
    await q("insert into public.member_chapter_memberships(user_id, chapter_id, status, joined_at) values ($1, $2, 'active', '2026-10-07T12:00:00Z')", [both, w.sibling]);
    await q("update auth.users set raw_app_meta_data = '{\"union_ground_provisioning\": \"pending\"}' where id = $1", [unfinished]);
    await deleteAccounts([both, unfinished], "2026-11-10T12:00:00Z");
    expect(await months()).toEqual([{ month: "2026-11-01", accounts: 1 }]);
    expect(await months(w.sibling)).toEqual([{ month: "2026-11-01", accounts: 1 }]);
    expect(await months(w.foreign)).toEqual([]);
    // Removing the chapter's organization removes its numbers.
    const rule = (await q("select confdeltype v from pg_constraint where conrelid = 'private.chapter_deleted_account_months'::regclass and contype = 'f'")).rows;
    expect(rule).toEqual([{ v: "c" }]);
  });
});
