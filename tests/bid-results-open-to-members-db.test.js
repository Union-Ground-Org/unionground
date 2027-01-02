// @vitest-environment node
//
// REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201 (#11243)
//
// 20261201164936 opens the chapter seniority list and bid results to the
// chapter's members (names in the organization's chosen style, bids under its
// timing, awards once posted), asks a steward for a reason when an award
// passes over a more senior bidder or corrects a posted round, and makes a
// posted round final. Two fictional tenants; every refusal has an allowed
// control; every row is rolled back.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { fnBody, loadMigrationSql, stripComments } from "./helpers/migration.js";

const MIGRATION = "20261201164936_bid_results_open_to_members";
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const MEMBER_READERS = [
  "public.list_member_chapter_seniority(p_chapter_id text, p_after_date date, p_after_id uuid, p_limit integer)",
  "public.list_member_chapter_bid_windows(p_chapter_id text, p_limit integer, p_offset integer)",
  "public.list_member_chapter_bid_window_bids(p_window_id uuid, p_offset integer, p_limit integer)",
];

describe("bid results open to members (static)", () => {
  const sql = stripComments(loadMigrationSql(MIGRATION));

  it("guards every replaced routine by its reviewed predecessor and runs in one transaction", () => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    for (const routine of ["public.award_chapter_bid(uuid, text)", "public.save_chapter_bid_window(", "public.record_chapter_bid(uuid, uuid, text)",
      "public.list_chapter_bid_windows(text, integer, integer)", "public.list_chapter_bid_window_bids(uuid, integer, integer)",
      "public.get_my_seniority()", "private.account_lifecycle_export_chapter_bid_entries(uuid)"]) {
      expect(sql, routine).toContain(`to_regprocedure('${routine}`);
    }
    expect(sql).not.toContain("@@MD5_");
    expect(sql).toContain("drop function public.award_chapter_bid(uuid, text);");
  });

  it("puts each member reader behind MFA, a full session and active membership of the chapter in the member's organization", () => {
    for (const name of ["list_member_chapter_seniority", "list_member_chapter_bid_windows"]) {
      const body = stripComments(fnBody(sql, `public.${name}(`));
      expect(body, name).toContain("perform private.member_pin_require_full_session();");
      expect(body, name).toContain("not private.mfa_satisfied()");
      expect(body, name).toContain("c.organization_id = private.current_member_organization()");
      expect(body, name).toContain("not private.seniority_chapter_member(p_chapter_id, caller)");
      // Members never receive user ids, tie-break notes or questions.
      expect(body, name).not.toMatch(/'userId'|tie_break_note|question_note|answer_note/);
    }
  });

  it("asks for a reason for a pass-over or a correction, and freezes a posted round", () => {
    const award = stripComments(fnBody(sql, "public.award_chapter_bid(p_bid_id uuid, p_award text, p_reason text"));
    expect(award).toMatch(/^CREATE FUNCTION public\.award_chapter_bid\([^)]*\)[\s\S]*?AS \$function\$\s*begin\s*perform private\.lock_case_graph\(/);
    expect(award).toContain("private.chapter_seniority_member_allowed(target.chapter_id, bid.user_id)");
    expect(award).toContain("detail = 'bid_award_correction_reason_required'");
    expect(award).toContain("detail = 'bid_award_reason_required'");
    const window = stripComments(fnBody(sql, "public.save_chapter_bid_window("));
    expect(window).toMatch(/as \$function\$\s*begin\s*perform private\.lock_case_graph\(/);
    expect(window).toContain("detail = 'bid_window_posted'");
    expect(window).toContain("set posted_award = b.award");
    const passed = stripComments(fnBody(sql, "private.chapter_bid_passed_over_count("));
    expect(passed).toContain("their_entry.seniority_date < my_entry.seniority_date");
    // Posting and corrections check the whole round.
    expect(window).toContain("detail = 'bid_window_unexplained_pass_over'");
    expect(award).toContain("detail = 'bid_award_creates_unexplained_pass_over'");
  });

  it("adds two organization settings and exports the bidder's new columns to the bidder", () => {
    expect(sql).toContain("'limits.casework.seniority_member_names', 'text'");
    expect(sql).toContain("array['full', 'last_name', 'initials', 'none']");
    expect(sql).toContain("'limits.casework.bid_results_shown', 'text'");
    expect(sql).toContain("array['after_close', 'while_open']");
    expect(sql).toContain("export_columns = export_columns || array['award_reason', 'posted_award', 'award_corrected_at']::text[]");
    expect(stripComments(fnBody(sql, "private.account_lifecycle_export_chapter_bid_entries("))).toContain("'award_corrected_at', t.award_corrected_at");
  });

  it("pins the new and changed routines in the database contract", () => {
    for (const sig of [...MEMBER_READERS, "public.award_chapter_bid(p_bid_id uuid, p_award text, p_reason text)"]) {
      expect(contract.functions.find((row) => row.sig === sig), sig).toMatchObject({ secdef: true, exec: "authenticated" });
    }
    expect(contract.functions.find((row) => row.sig === "public.award_chapter_bid(p_bid_id uuid, p_award text)")).toBeUndefined();
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("bid results open to members on a disposable database", () => {
  let client;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "bid-results-open-to-members-rollback-proof" });
    await client.connect();
    await client.query("set statement_timeout = '10s'");
  });

  afterAll(async () => {
    await client?.end();
  });

  async function tenants() {
    const orgA = randomUUID();
    const orgB = randomUUID();
    const main = `pkt-main-${orgA}`;
    const east = `pkt-east-${orgA}`;
    const other = `cpl-${orgB}`;
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3), ($4,$5,$6)",
      [orgA, `pkt-${orgA}`, `Port Kinsey Transit ${orgA}`, orgB, `cpl-${orgB}`, `Copperline Library ${orgB}`]);
    await client.query(
      `insert into public.chapters(id,name,slug,region,organization_id,order_index)
       values ($1,'Kinsey Central',$1,'proof',$4,9961), ($2,'East Yard',$2,'proof',$4,9962), ($3,'Main Library',$3,'proof',$5,9963)`,
      [main, east, other, orgA, orgB]);
    return { orgA, orgB, main, east, other };
  }

  async function person(t, chapter, { organization = t.orgA, role = null, name = null } = {}) {
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, name ?? `Proof ${id.slice(0, 8)}`]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [organization, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (role) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  }

  async function actAs(userId) {
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, userId]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session })]);
    await client.query("set local role authenticated");
  }

  async function asOwner() {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  }

  async function capture(statement, args = []) {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null, code: "", message: "", detail: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, value: null, code: error.code || "", message: error.message || "", detail: error.detail || "" };
    }
  }

  const as = async (userId, statement, args = []) => {
    await actAs(userId);
    const result = await capture(statement, args);
    await asOwner();
    return result;
  };
  const save = (staff, chapter, member, date, classification = null, tieBreak = null) =>
    as(staff, "select public.save_chapter_seniority_entry($1,$2,$3::date,$4,$5) as v", [chapter, member, date, classification, tieBreak]);
  const setting = (organization, key, value) => client.query(
    `insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, to_jsonb($3::text))
     on conflict (organization_id, setting_key) do update set value = excluded.value`, [organization, key, value]);

  // A chapter with a list (one tie), a steward, a member off the list and a
  // member of another chapter.
  async function chapter() {
    const t = await tenants();
    const steward = await person(t, t.main, { role: "steward", name: "Pat Steward" });
    const ana = await person(t, t.main, { name: "Ana Maria Senior" });
    const ben = await person(t, t.main, { name: "Ben Middle" });
    const dee = await person(t, t.main, { name: "Dee Member" });
    const eli = await person(t, t.main, { name: "Eli Same" });
    const cy = await person(t, t.main, { name: "Cy Junior" });
    const off = await person(t, t.main, { name: "Off List" });
    const east = await person(t, t.east, { name: "East Member" });
    const foreign = await person(t, t.other, { organization: t.orgB, name: "Foreign Member" });
    for (const [who, date, tie] of [[ana, "2008-01-15", null], [ben, "2012-06-29", null], [dee, "2015-03-02", "Badge 114"], [eli, "2015-03-02", "Badge 220"], [cy, "2019-04-01", null]]) {
      expect((await save(steward, t.main, who, date, "Operator", tie)).ok).toBe(true);
    }
    return { t, steward, ana, ben, dee, eli, cy, off, east, foreign };
  }

  it("shows a chapter member the whole list in order, with ties, their own place and names in the chosen style", async () => {
    await client.query("begin");
    try {
      const c = await chapter();
      const list = await as(c.dee, "select public.list_member_chapter_seniority($1) as v", [c.t.main]);
      expect(list.ok, list.message).toBe(true);
      expect(list.value).toMatchObject({ chapterId: c.t.main, chapterName: "Kinsey Central", nameStyle: "full", total: 5, nextCursor: null,
        me: { place: 3, tied: true, seniorityDate: "2015-03-02" } });
      const rows = list.value.items.map((row) => [row.name, row.place, row.tied, row.isMe]);
      expect(rows[0]).toEqual(["Ana Maria Senior", 1, false, false]);
      expect(rows[1]).toEqual(["Ben Middle", 2, false, false]);
      // The same date shares place 3, in either order; the next place is 5.
      expect(rows.slice(2, 4)).toEqual(expect.arrayContaining([["Dee Member", 3, true, true], ["Eli Same", 3, true, false]]));
      expect(rows[4]).toEqual(["Cy Junior", 5, false, false]);
      const text = JSON.stringify(list.value);
      for (const secret of ["Badge 114", "Badge 220", c.ana, c.dee, "userId", "tieBreak"]) expect(text).not.toContain(secret);

      // Paging continues in order.
      const first = await as(c.off, "select public.list_member_chapter_seniority($1, null, null, 2) as v", [c.t.main]);
      expect(first.value.me).toBeNull();
      expect(first.value.items.map((row) => row.place)).toEqual([1, 2]);
      const next = await as(c.off, "select public.list_member_chapter_seniority($1, $2::date, $3::uuid, 2) as v", [c.t.main, first.value.nextCursor.afterDate, first.value.nextCursor.afterId]);
      expect(next.value.items.map((row) => row.place)).toEqual([3, 3]);

      // The organization's name styles; the member always sees their own name.
      for (const [style, ana, dee] of [["last_name", "Senior", "Dee Member"], ["initials", "A. S.", "Dee Member"], ["none", null, "Dee Member"]]) {
        await setting(c.t.orgA, "limits.casework.seniority_member_names", style);
        const styled = (await as(c.dee, "select public.list_member_chapter_seniority($1) as v", [c.t.main])).value;
        expect(styled.nameStyle).toBe(style);
        expect(styled.items[0].name).toBe(ana);
        expect(styled.items.find((row) => row.isMe).name).toBe(dee);
      }

      // Refusals: another chapter's member, another organization's member; the staff list stays staff-only.
      for (const caller of [c.east, c.foreign]) {
        expect(await as(caller, "select public.list_member_chapter_seniority($1) as v", [c.t.main]), caller).toMatchObject({ ok: false, code: "42501" });
      }
      expect(await as(c.dee, "select public.list_chapter_seniority($1) as v", [c.t.main])).toMatchObject({ ok: false, code: "42501" });
      expect(await as(c.dee, "select public.list_member_chapter_seniority($1, '2010-01-01'::date, null) as v", [c.t.main])).toMatchObject({ ok: false, code: "22023" });

      // get_my_seniority names the chapters whose board the member can open.
      const mine = await as(c.off, "select public.get_my_seniority() as v");
      expect(mine.value.chapters).toEqual([{ chapterId: c.t.main, chapterName: "Kinsey Central" }]);
      expect((await as(c.east, "select public.get_my_seniority() as v")).value.chapters).toEqual([]);
    } finally {
      await client.query("rollback");
    }
  });

  it("asks for a reason to pass over a more senior bidder, never for a tie, and shows members who got what and why", async () => {
    await client.query("begin");
    try {
      const c = await chapter();
      const round = await as(c.steward, "select public.save_chapter_bid_window(null, $1, 'Night shift posts', now() - interval '1 day', now() + interval '3 days', 'open') as v", [c.t.main]);
      expect(round.ok, round.message).toBe(true);
      const windowId = round.value.id;
      for (const [who, choice] of [[c.ana, "Post 3"], [c.dee, "Post 3"], [c.eli, "Post 3"], [c.cy, "Post 3"], [c.off, "Post 9"]]) {
        expect((await as(c.steward, "select public.record_chapter_bid($1, $2, $3) as v", [windowId, who, choice])).ok).toBe(true);
      }

      // While the round is open and the organization shows bids after close, members see the round and their own bid only.
      const early = (await as(c.dee, "select public.list_member_chapter_bid_windows($1) as v", [c.t.main])).value;
      expect(early).toMatchObject({ resultsShown: "after_close", total: 1 });
      expect(early.windows[0]).toMatchObject({ subject: "Night shift posts", status: "open", bidsVisible: false, bidCount: 5, bids: [],
        mine: { choice: "Post 3", place: 3, tied: true, award: null, choiceWentTo: null } });
      await setting(c.t.orgA, "limits.casework.bid_results_shown", "while_open");
      const open = (await as(c.dee, "select public.list_member_chapter_bid_windows($1) as v", [c.t.main])).value;
      expect(open.windows[0].bidsVisible).toBe(true);
      expect(open.windows[0].bids.map((bid) => [bid.name, bid.place, bid.award])).toEqual([
        ["Ana Maria Senior", 1, null], expect.any(Array), expect.any(Array), ["Cy Junior", 5, null], ["Off List", null, null]]);
      expect(JSON.stringify(open)).not.toContain(c.ana);

      const bids = Object.fromEntries((await as(c.steward, "select public.list_chapter_bid_windows($1) as v", [c.t.main])).value.windows[0].bids.map((bid) => [bid.name, bid.id]));
      // Cy is junior to Ana, Dee and Eli, who all asked for Post 3: a reason is required.
      expect(await as(c.steward, "select public.award_chapter_bid($1, 'post 3') as v", [bids["Cy Junior"]])).toMatchObject({ ok: false, code: "22023", detail: "bid_award_reason_required" });
      // Ana is the most senior: no reason needed.
      expect((await as(c.steward, "select public.award_chapter_bid($1, 'Post 3') as v", [bids["Ana Maria Senior"]])).value).toEqual({ id: bids["Ana Maria Senior"], award: "Post 3" });
      // Dee and Eli share a date: neither passes over the other.
      expect((await as(c.steward, "select public.award_chapter_bid($1, 'Post 3') as v", [bids["Eli Same"]])).ok).toBe(true);
      // Cy still passes over Dee, who asked for Post 3 and has nothing.
      expect(await as(c.steward, "select public.award_chapter_bid($1, 'Post 3', '   ') as v", [bids["Cy Junior"]])).toMatchObject({ ok: false, detail: "bid_award_reason_required" });
      expect((await as(c.steward, "select public.award_chapter_bid($1, 'Post 3', 'Dee lacks the forklift certificate Post 3 requires.') as v", [bids["Cy Junior"]])).ok).toBe(true);
      // An unlisted bidder is junior to every listed one, and a different choice passes over no one.
      expect((await as(c.steward, "select public.award_chapter_bid($1, 'Post 9') as v", [bids["Off List"]])).ok).toBe(true);

      const staff = (await as(c.steward, "select public.list_chapter_bid_windows($1) as v", [c.t.main])).value.windows[0];
      expect(staff.bids.find((bid) => bid.name === "Cy Junior")).toMatchObject({ award: "Post 3", awardReason: "Dee lacks the forklift certificate Post 3 requires.", passedOver: 1, postedAward: null, correctedAt: null });
      expect(staff.bids.find((bid) => bid.name === "Ana Maria Senior")).toMatchObject({ passedOver: 0, awardReason: null });

      // Awards stay hidden from members until the round is posted.
      expect((await as(c.dee, "select public.list_member_chapter_bid_windows($1) as v", [c.t.main])).value.windows[0].bids.every((bid) => bid.award === null)).toBe(true);
      // A member cannot award or post.
      expect(await as(c.dee, "select public.award_chapter_bid($1, 'Post 3', 'mine') as v", [bids["Dee Member"]])).toMatchObject({ ok: false, code: "42501" });
      expect(await as(c.dee, "select public.save_chapter_bid_window($1, $2, 'Night shift posts', now() - interval '1 day', now() + interval '3 days', 'awarded') as v", [windowId, c.t.main])).toMatchObject({ ok: false, code: "42501" });

      // Clearing Ana's award leaves Eli's Post 3
      // passing over Ana with no reason, and posting refuses the round.
      expect((await as(c.steward, "select public.award_chapter_bid($1, null) as v", [bids["Ana Maria Senior"]])).ok).toBe(true);
      expect(await as(c.steward, "select public.save_chapter_bid_window($1, $2, 'Night shift posts', now() - interval '1 day', now() + interval '3 days', 'awarded') as v", [windowId, c.t.main]))
        .toMatchObject({ ok: false, code: "22023", detail: "bid_window_unexplained_pass_over" });
      expect((await as(c.steward, "select public.award_chapter_bid($1, 'Post 3') as v", [bids["Ana Maria Senior"]])).ok).toBe(true);

      // Posting.
      expect((await as(c.steward, "select public.save_chapter_bid_window($1, $2, 'Night shift posts', now() - interval '1 day', now() + interval '3 days', 'awarded') as v", [windowId, c.t.main])).ok).toBe(true);
      const posted = (await as(c.dee, "select public.list_member_chapter_bid_windows($1) as v", [c.t.main])).value.windows[0];
      expect(posted.postedAt).toEqual(expect.any(String));
      expect(posted.mine).toMatchObject({ choice: "Post 3", award: null });
      // Most senior first.
      expect(posted.mine.choiceWentTo.map((winner) => [winner.name, winner.place, winner.awardReason])).toEqual([
        ["Ana Maria Senior", 1, null], ["Eli Same", 3, null], ["Cy Junior", 5, "Dee lacks the forklift certificate Post 3 requires."]]);
      // How many were given Dee's choice, and how many of them sit strictly higher (a tie is not).
      expect(posted.mine).toMatchObject({ choiceWentToCount: 3, choiceWentToAboveCount: 1 });
      expect(posted.bids.find((bid) => bid.name === "Cy Junior")).toMatchObject({ award: "Post 3", passedOver: 1, awardReason: "Dee lacks the forklift certificate Post 3 requires." });
      expect(posted.bids.find((bid) => bid.isMe)).toMatchObject({ name: "Dee Member", award: null });
      // The page reader continues the round's order with the same fields.
      const page = await as(c.dee, "select public.list_member_chapter_bid_window_bids($1, 2, 2) as v", [windowId]);
      expect(page.ok, page.message).toBe(true);
      expect(page.value).toMatchObject({ windowId, total: 5, nextOffset: 4 });
      expect(page.value.bids).toEqual(posted.bids.slice(2, 4));
      expect(await as(c.east, "select public.list_member_chapter_bid_window_bids($1) as v", [windowId])).toMatchObject({ ok: false, code: "42501" });
      expect(await as(c.foreign, "select public.list_member_chapter_bid_window_bids($1) as v", [windowId])).toMatchObject({ ok: false, code: "42501" });
      // Each of the member's own bids names its chapter, so a bid in a chapter they left still shows.
      expect((await as(c.dee, "select public.get_my_seniority() as v")).value.bids).toEqual([expect.objectContaining({ chapterId: c.t.main, subject: "Night shift posts" })]);

      // A cancelled round shows its subject and no bids.
      const cancelled = await as(c.steward, "select public.save_chapter_bid_window(null, $1, 'Spare round', now() - interval '1 day', now() + interval '3 days', 'cancelled') as v", [c.t.main]);
      expect(cancelled.ok).toBe(true);
      const all = (await as(c.dee, "select public.list_member_chapter_bid_windows($1) as v", [c.t.main])).value;
      const spare = all.windows.find((round) => round.subject === "Spare round");
      expect(spare).toMatchObject({ status: "cancelled", bidsVisible: false, bids: [] });
      expect((await as(c.dee, "select public.list_member_chapter_bid_window_bids($1) as v", [spare.id])).value).toMatchObject({ bids: [], nextOffset: null });

      // Only the chapter's members read it.
      for (const caller of [c.east, c.foreign]) {
        expect(await as(caller, "select public.list_member_chapter_bid_windows($1) as v", [c.t.main])).toMatchObject({ ok: false, code: "42501" });
      }
    } finally {
      await client.query("rollback");
    }
  });

  it("makes a posted round final: no edit, reopen or cancel, and an award changes only as a correction with a reason", async () => {
    await client.query("begin");
    try {
      const c = await chapter();
      const windowId = (await as(c.steward, "select public.save_chapter_bid_window(null, $1, 'Day posts', now() - interval '1 day', now() + interval '3 days', 'open') as v", [c.t.main])).value.id;
      for (const [who, choice] of [[c.ana, "Post 1"], [c.ben, "Post 1"], [c.cy, "Post 5"]]) await as(c.steward, "select public.record_chapter_bid($1, $2, $3) as v", [windowId, who, choice]);
      const bids = Object.fromEntries((await as(c.steward, "select public.list_chapter_bid_windows($1) as v", [c.t.main])).value.windows[0].bids.map((bid) => [bid.name, bid.id]));
      await as(c.steward, "select public.award_chapter_bid($1, 'Post 1') as v", [bids["Ana Maria Senior"]]);
      await as(c.steward, "select public.award_chapter_bid($1, 'Post 5') as v", [bids["Cy Junior"]]);
      // Two Post 1 places: Ana and Ben both get one, so neither passes over the other.
      expect((await as(c.steward, "select public.award_chapter_bid($1, 'Post 1') as v", [bids["Ben Middle"]])).ok).toBe(true);
      expect((await as(c.steward, "select public.save_chapter_bid_window($1, $2, 'Day posts', now() - interval '1 day', now() + interval '3 days', 'awarded') as v", [windowId, c.t.main])).ok).toBe(true);

      for (const status of ["open", "cancelled", "awarded"]) {
        expect(await as(c.steward, "select public.save_chapter_bid_window($1, $2, 'Day posts renamed', now() - interval '1 day', now() + interval '3 days', $3) as v", [windowId, c.t.main, status]), status)
          .toMatchObject({ ok: false, code: "22023", detail: "bid_window_posted" });
      }
      expect(await as(c.steward, "select public.award_chapter_bid($1, 'Post 6') as v", [bids["Cy Junior"]])).toMatchObject({ ok: false, detail: "bid_award_correction_reason_required" });
      expect(await as(c.steward, "select public.award_chapter_bid($1, null) as v", [bids["Cy Junior"]])).toMatchObject({ ok: false, detail: "bid_award_correction_reason_required" });
      expect((await as(c.steward, "select public.award_chapter_bid($1, 'Post 6', 'Post 5 was closed by the employer after posting.') as v", [bids["Cy Junior"]])).ok).toBe(true);
      // Clearing Ana's posted award would leave Ben's Post 1
      // passing over Ana with no reason, so the correction is refused whole.
      expect(await as(c.steward, "select public.award_chapter_bid($1, null, 'Ana withdrew.') as v", [bids["Ana Maria Senior"]]))
        .toMatchObject({ ok: false, code: "22023", detail: "bid_award_creates_unexplained_pass_over" });

      const member = (await as(c.cy, "select public.list_member_chapter_bid_windows($1) as v", [c.t.main])).value.windows[0];
      expect(member.mine).toMatchObject({ choice: "Post 5", award: "Post 6", postedAward: "Post 5", awardReason: "Post 5 was closed by the employer after posting.", correctedAt: expect.any(String) });
      const staff = (await as(c.steward, "select public.list_chapter_bid_window_bids($1) as v", [windowId])).value.bids.find((bid) => bid.name === "Cy Junior");
      expect(staff).toMatchObject({ award: "Post 6", postedAward: "Post 5", correctedAt: expect.any(String) });
      // A changed choice cannot happen on a posted round; on an open one it clears the award's reason with the award.
      expect(await as(c.steward, "select public.record_chapter_bid($1, $2, 'Post 7') as v", [windowId, c.cy])).toMatchObject({ ok: false, detail: "bid_window_closed" });

      // The bidder's export carries the reason and the posted award.
      await asOwner();
      const exported = (await client.query("select private.account_lifecycle_export_chapter_bid_entries($1) as v", [c.cy])).rows[0].v;
      expect(exported).toEqual([expect.objectContaining({ award: "Post 6", posted_award: "Post 5", award_reason: "Post 5 was closed by the employer after posting.", award_corrected_at: expect.any(String) })]);
    } finally {
      await client.query("rollback");
    }
  });

  it("sends one posted notice to each bidder and sends corrections only to the bidder whose award changed", async () => {
    await client.query("begin");
    try {
      const c = await chapter();
      await client.query("update private.notification_controls set outbound_enabled = true where id");
      await client.query("update public.member_profiles set language='es', notification_prefs = jsonb_build_object('deadlines',false) where id=$1", [c.cy]);
      for (const user of [c.ana, c.cy]) {
        await client.query("insert into public.member_push_subscriptions(user_id,endpoint,p256dh,auth_key) values($1,$2,'proof','proof')",
          [user, `https://fcm.googleapis.com/fcm/send/bid-proof-${user}`]);
      }
      const createRound = "select public.save_chapter_bid_window(null, $1, $2, now()-interval '1 day', now()+$3::interval, 'open') as v";
      const { id: round } = (await as(c.steward, createRound, [c.t.main, "Bid notice proof", "1 day"])).value;
      await as(c.steward, createRound, [c.t.main, "Newer round", "2 days"]);
      const anaBid = (await as(c.steward, "select public.record_chapter_bid($1,$2,'Morning') as v", [round, c.ana])).value.id;
      await as(c.steward, "select public.record_chapter_bid($1,$2,'Evening') as v", [round, c.cy]);
      const award = "select public.award_chapter_bid($1,$2,$3) as v";
      expect((await as(c.steward, award, [anaBid, "Morning", null])).ok).toBe(true);
      const notices = async () => (await client.query(
        "select id, user_id, title, copy_key from public.member_notifications where notice_bid_window_id=$1", [round])).rows;
      expect(await notices()).toEqual([]);

      const post = "select public.save_chapter_bid_window($1,$2,'Bid notice proof',now()-interval '1 day',now()+interval '1 day','awarded') as v";
      expect((await as(c.steward, post, [round, c.t.main])).ok).toBe(true);
      expect(await as(c.steward, post, [round, c.t.main])).toMatchObject({ ok: false, detail: "bid_window_posted" });
      const posted = await notices();
      expect(posted).toHaveLength(2);
      expect(posted).toEqual(expect.arrayContaining([
        expect.objectContaining({ user_id: c.ana, title: "Bid results posted", copy_key: "bid.results.posted" }),
        expect.objectContaining({ user_id: c.cy, title: "Resultados de las pujas publicados", copy_key: "bid.results.posted" }),
      ]));

      const noticeID = posted.find((n) => n.user_id === c.ana).id;
      const delivery = (await client.query(`select d.id, d.user_id from public.member_notification_deliveries d
        join public.member_notifications n on n.id=d.notification_id
        where d.channel='push' and n.notice_bid_window_id=$1`, [round])).rows;
      expect(delivery).toEqual([{ id: expect.any(String), user_id: c.ana }]);
      const noticeRead = "select public.get_member_chapter_bid_window(p_notice_id => $1) as v";
      const pushRead = "select public.get_member_chapter_bid_window(p_delivery_id => $1) as v";
      for (const [statement, key] of [[noticeRead, noticeID], [pushRead, delivery[0].id]]) {
        expect(await as(c.ana, statement, [key])).toMatchObject({ ok: true, value: { chapterId: c.t.main, nextOffset: null, windows: [{ id: round, status: "awarded" }] } });
        expect(await as(c.cy, statement, [key])).toMatchObject({ ok: false, code: "42501" });
        expect(await as(c.off, statement, [key])).toMatchObject({ ok: false, code: "42501" });
      }

      expect((await as(c.steward, award, [anaBid, "Day", "The morning assignment was withdrawn."])).ok).toBe(true);
      expect((await as(c.steward, award, [anaBid, "Day", "The reason wording was corrected."])).ok).toBe(true);
      expect((await notices()).filter((n) => n.copy_key === "bid.results.corrected")).toEqual([
        expect.objectContaining({ user_id: c.ana, title: "Your bid award was corrected" }),
      ]);
      expect(await as(c.ana, noticeRead, [noticeID])).toMatchObject({ ok: true, value: { windows: [{ id: round, mine: { award: "Day", postedAward: "Morning" } }] } });
      await client.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [c.ana, c.t.main]);
      expect(await as(c.ana, noticeRead, [noticeID])).toMatchObject({ ok: false, code: "42501" });
    } finally {
      await client.query("rollback");
    }
  });
});
