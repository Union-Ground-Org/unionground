// @vitest-environment node
// REQ-UG-SHUT-OFF-AND-LEGAL-THREAT-RESPONSE-20261214 (#14374)
// Proves on a disposable local PostgreSQL database:
// 1. features.cases.shut_off_and_legal_threat is created held (release_at = infinity).
// 2. While held (or turned off), organization_case_types hides "Account shut off"
//    and "Legal threat" from authenticated members, and create_member_case /
//    open_member_case refuse both with 22023 'invalid case type'.
// 3. Once released, existing and newly created organizations see both types in
//    English and Spanish, opening either immediately starts the ULP filing-window
//    clock in casework_retaliation_flags, surfaces it in get_my_case_ulp_summary(),
//    casework_list_ulp_deadlines() and list_unassigned_chapter_cases(), and
//    submitting a later or withdrawn retaliation report never pushes the
//    earliest filing-window clock later or removes the clock.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const SWITCH_KEY = "features.cases.shut_off_and_legal_threat";

describe.skipIf(!process.env.SUPABASE_DB_URL)("Account shut off and Legal threat case types on disposable PostgreSQL", () => {
  let db;
  const query = async (sql, values = []) => (await db.query(sql, values)).rows;

  async function person(org, role = null) {
    const id = randomUUID();
    const session = randomUUID();
    await query("insert into auth.users(id, email) values ($1, $2)", [id, `${id}@example.invalid`]);
    await query("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [session, id]);
    await query("insert into auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), id]);
    await query("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [org.id, id]);
    await query("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [id, org.chapter]);
    await query("update public.member_profiles set chapter_id = $2, full_name = $3 where id = $1", [id, org.chapter, role ? "Steward Rivera" : "Member Chen"]);
    if (role) {
      await query("insert into public.organization_role_grants(organization_id, user_id, role) values ($1, $2, $3)", [org.id, id, role]);
      await query("insert into public.member_roles(user_id, role, chapter_id) values ($1, $2, $3)", [id, role, org.chapter]);
      await query("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, $2, $3)", [id, role, org.chapter]);
    }
    return { id, session };
  }

  async function organization() {
    const id = randomUUID();
    const chapter = `shutoff-proof-${id.slice(0, 8)}`;
    await query("insert into public.organizations(id, slug, name) values ($1, $2, $2)", [id, chapter]);
    await query("insert into public.chapters(id, slug, name, organization_id, order_index) values ($1, $1, $1, $2, 14374)", [chapter, id]);
    await query(OPEN_STEWARD_READING_SQL, [[id]]);
    const org = { id, chapter };
    return { ...org, member: await person(org), steward: await person(org, "steward") };
  }

  async function asMember(actor, sql, values = []) {
    await query("savepoint actor_call");
    try {
      await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        role: "authenticated", sub: actor.id, session_id: actor.session, aal: "aal2",
      })]);
      await query("set local role authenticated");
      const rows = await query(sql, values);
      await query("reset role");
      await query("release savepoint actor_call");
      return rows;
    } catch (error) {
      await query("rollback to savepoint actor_call");
      await query("release savepoint actor_call");
      throw error;
    }
  }

  beforeAll(async () => {
    db = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      application_name: "shut-off-and-legal-threat-proof",
    });
    await db.connect();
    await query("begin");
  }, 30_000);

  afterAll(async () => {
    if (db) {
      await db.query("rollback");
      await db.end();
    }
  });

  it("holds the switch with release_at = infinity and hides/refuses both case types while held", async () => {
    const [def] = await query(
      "select key, value_kind, default_value, member_visible, organization_editable, release_at::text as release_at from public.platform_setting_definitions where key = $1",
      [SWITCH_KEY],
    );
    expect(def).toEqual({
      key: SWITCH_KEY,
      value_kind: "boolean",
      default_value: true,
      member_visible: true,
      organization_editable: true,
      release_at: "infinity",
    });

    const org = await organization();
    const visible = await asMember(org.member, "select type_key from public.organization_case_types order by type_key");
    expect(visible.map((row) => row.type_key)).not.toContain("Account shut off");
    expect(visible.map((row) => row.type_key)).not.toContain("Legal threat");

    for (const typeKey of ["Account shut off", "Legal threat"]) {
      await expect(asMember(org.member, "select public.create_member_case('Locked out', null, $1, '')", [typeKey]))
        .rejects.toMatchObject({ code: "22023", message: "invalid case type" });
      await expect(asMember(org.member, "select public.open_member_case(null, 'Locked out', $1, '', null, 'Details', null, null, null, false)", [typeKey]))
        .rejects.toMatchObject({ code: "22023", message: "invalid case type" });
      await expect(asMember(org.steward, "select public.open_member_case($1, 'Locked out', $2, '', null, 'Details', null, null, null, true)", [org.member.id, typeKey]))
        .rejects.toMatchObject({ code: "22023", message: "invalid case type" });
    }
    // While the switch is held, list_unassigned_chapter_cases keeps pre-release
    // behavior (ulpDeadline null, retaliationFlagged false) even if a normal case
    // carries a retaliation flag, and casework_submit_retaliation_report does
    // not immediately insert a member_report flag.
    const [{ result: heldCase }] = await asMember(
      org.member,
      "select public.open_member_case(null, 'Schedule dispute', 'Scheduling', '', null, 'Hours cut', null, null, null, false) as result",
    );
    const heldReportKey = randomUUID();
    await query("alter table public.casework_retaliation_reports disable trigger sensitive_envelopes");
    await asMember(
      org.member,
      "select public.casework_submit_retaliation_report($1, now() - interval '3 days', '[encrypted]', '[encrypted]', '[encrypted]', null, $2)",
      [heldCase.caseId, heldReportKey],
    );
    await query("alter table public.casework_retaliation_reports enable trigger sensitive_envelopes");
    const heldReportFlags = await query("select id from public.casework_retaliation_flags where case_id = $1 and source = 'member_report'", [heldCase.caseId]);
    expect(heldReportFlags).toEqual([]);

    await query(
      "insert into public.casework_retaliation_flags(case_id, organization_id, chapter_id, source, incident_on, ulp_window_days) values ($1, $2, $3, 'staff', current_date - 5, 180)",
      [heldCase.caseId, org.id, org.chapter],
    );
    const [{ unassigned: heldUnassigned }] = await asMember(org.steward, "select public.list_unassigned_chapter_cases() unassigned");
    expect(heldUnassigned.find((row) => row.id === heldCase.caseId)).toMatchObject({
      id: heldCase.caseId,
      ulpDeadline: null,
      retaliationFlagged: false,
    });
  });

  it("offers both starter types once released, starts the filing-window clock, preserves the earliest deadline across later/withdrawn reports, and surfaces it in steward queues", async () => {
    await query("savepoint released_shut_off");
    try {
      await query("update public.platform_setting_definitions set release_at = null where key = $1", [SWITCH_KEY]);
      const org = await organization();

      const visible = await asMember(org.member, "select type_key, label_en, label_es, active from public.organization_case_types where type_key in ('Account shut off', 'Legal threat') order by type_key");
      expect(visible).toEqual([
        { type_key: "Account shut off", label_en: "Account shut off", label_es: "Cuenta desactivada", active: true },
        { type_key: "Legal threat", label_en: "Legal threat", label_es: "Amenaza legal", active: true },
      ]);

      // Member opens an "Account shut off" case dated 20 days ago via open_member_case.
      const [{ result: opened }] = await asMember(
        org.member,
        "select public.open_member_case(null, 'App shut off my account', 'Account shut off', '', null, null, (now() at time zone 'America/New_York')::date - 20, null, null, false) as result",
      );
      expect(opened.caseId).toBeTruthy();

      // Filing-window clock starts immediately from the 20-day-old incident date.
      const flags = await query("select source, status, incident_on::text, ulp_deadline::text from public.casework_retaliation_flags where case_id = $1", [opened.caseId]);
      expect(flags).toHaveLength(1);
      expect(flags[0].source).toBe("case_type");
      expect(flags[0].status).toBe("open");
      expect(flags[0].ulp_deadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const caseTypeDeadline = flags[0].ulp_deadline;

      // Member summary carries the deadline immediately.
      const [{ summary }] = await asMember(org.member, "select public.get_my_case_ulp_summary() summary");
      expect(summary.find((row) => row.caseId === opened.caseId)).toMatchObject({
        caseId: opened.caseId,
        ulpDeadline: caseTypeDeadline,
        retaliationFlagged: true,
      });

      // Steward sees the unassigned case in list_unassigned_chapter_cases WITH the deadline.
      const [{ unassigned }] = await asMember(org.steward, "select public.list_unassigned_chapter_cases() unassigned");
      expect(unassigned.find((row) => row.id === opened.caseId)).toMatchObject({
        id: opened.caseId,
        caseType: "Account shut off",
        ulpDeadline: caseTypeDeadline,
        retaliationFlagged: true,
      });

      // Steward also sees it in casework_list_ulp_deadlines.
      const [{ deadlines }] = await asMember(org.steward, "select public.casework_list_ulp_deadlines(50) deadlines");
      expect(deadlines.filter((row) => row.caseId === opened.caseId)).toHaveLength(1);

      // Submitting a LATER retaliation report (2 days ago) keeps the case_type
      // flag intact beside the member_report flag so the earliest deadline NEVER
      // moves later.
      const laterReportKey = randomUUID();
      await query("alter table public.casework_retaliation_reports disable trigger sensitive_envelopes");
      await asMember(
        org.member,
        "select public.casework_submit_retaliation_report($1, now() - interval '2 days', '[encrypted]', '[encrypted]', '[encrypted]', null, $2)",
        [opened.caseId, laterReportKey],
      );

      const flagsAfterLater = await query(
        "select source, source_id, status, ulp_deadline::text from public.casework_retaliation_flags where case_id = $1 order by ulp_deadline asc, source asc",
        [opened.caseId],
      );
      expect(flagsAfterLater.map((row) => ({ source: row.source, status: row.status }))).toEqual([
        { source: "case_type", status: "open" },
        { source: "member_report", status: "open" },
      ]);
      expect(flagsAfterLater[0].ulp_deadline).toBe(caseTypeDeadline);
      expect(flagsAfterLater[1].ulp_deadline > caseTypeDeadline).toBe(true);

      const [{ summary: summaryAfterLater }] = await asMember(org.member, "select public.get_my_case_ulp_summary() summary");
      expect(summaryAfterLater.find((row) => row.caseId === opened.caseId)?.ulpDeadline).toBe(caseTypeDeadline);
      const [{ unassigned: unassignedAfterLater }] = await asMember(org.steward, "select public.list_unassigned_chapter_cases() unassigned");
      expect(unassignedAfterLater.find((row) => row.id === opened.caseId)?.ulpDeadline).toBe(caseTypeDeadline);
      // Staff deadline queue returns one row for the case (earliest deadline), no duplicate.
      const [{ deadlines: deadlinesAfterLater }] = await asMember(org.steward, "select public.casework_list_ulp_deadlines(50) deadlines");
      expect(deadlinesAfterLater.filter((row) => row.caseId === opened.caseId)).toMatchObject([
        { caseId: opened.caseId, source: "case_type", ulpDeadline: caseTypeDeadline },
      ]);

      // Submitting an EARLIER retaliation report (40 days ago) moves the active
      // earliest deadline earlier while still keeping the case_type flag.
      const earlierReportKey = randomUUID();
      await asMember(
        org.member,
        "select public.casework_submit_retaliation_report($1, now() - interval '40 days', '[encrypted]', '[encrypted]', '[encrypted]', null, $2)",
        [opened.caseId, earlierReportKey],
      );

      const [{ ulp_deadline: earlierReportDeadline }] = await query(
        "select ulp_deadline::text from public.casework_retaliation_flags where case_id = $1 and source = 'member_report' and source_id = $2",
        [opened.caseId, earlierReportKey],
      );
      expect(earlierReportDeadline < caseTypeDeadline).toBe(true);
      const [{ summary: summaryAfterEarlier }] = await asMember(org.member, "select public.get_my_case_ulp_summary() summary");
      expect(summaryAfterEarlier.find((row) => row.caseId === opened.caseId)?.ulpDeadline).toBe(earlierReportDeadline);
      const [{ deadlines: deadlinesAfterEarlier }] = await asMember(org.steward, "select public.casework_list_ulp_deadlines(50) deadlines");
      expect(deadlinesAfterEarlier.filter((row) => row.caseId === opened.caseId)).toMatchObject([
        { caseId: opened.caseId, source: "member_report", ulpDeadline: earlierReportDeadline },
      ]);

      // Withdrawing both retaliation reports and running the ULP sweep marks
      // both member_report flags 'withdrawn', but the case_type flag stays open
      // so the case is NEVER left without a filing-window clock.
      await asMember(org.member, "select public.casework_withdraw_retaliation_report($1, '[encrypted]')", [laterReportKey]);
      await asMember(org.member, "select public.casework_withdraw_retaliation_report($1, '[encrypted]')", [earlierReportKey]);
      await query("alter table public.casework_retaliation_reports enable trigger sensitive_envelopes");
      await query("select private.casework_sweep_ulp_deadlines(200)");

      const flagsAfterWithdraw = await query(
        "select source, status, ulp_deadline::text from public.casework_retaliation_flags where case_id = $1 order by source, status",
        [opened.caseId],
      );
      expect(flagsAfterWithdraw.filter((row) => row.source === "case_type")).toEqual([
        { source: "case_type", status: "open", ulp_deadline: caseTypeDeadline },
      ]);
      expect(flagsAfterWithdraw.filter((row) => row.source === "member_report").every((row) => row.status === "withdrawn")).toBe(true);

      const [{ summary: summaryAfterWithdraw }] = await asMember(org.member, "select public.get_my_case_ulp_summary() summary");
      expect(summaryAfterWithdraw.find((row) => row.caseId === opened.caseId)).toMatchObject({
        caseId: opened.caseId,
        ulpDeadline: caseTypeDeadline,
        retaliationFlagged: true,
      });
      const [{ unassigned: unassignedAfterWithdraw }] = await asMember(org.steward, "select public.list_unassigned_chapter_cases() unassigned");
      expect(unassignedAfterWithdraw.find((row) => row.id === opened.caseId)).toMatchObject({
        id: opened.caseId,
        ulpDeadline: caseTypeDeadline,
        retaliationFlagged: true,
      });
      const [{ deadlines: deadlinesAfterWithdraw }] = await asMember(org.steward, "select public.casework_list_ulp_deadlines(50) deadlines");
      expect(deadlinesAfterWithdraw.filter((row) => row.caseId === opened.caseId)).toMatchObject([
        { caseId: opened.caseId, ulpDeadline: caseTypeDeadline },
      ]);

      // Confirmed case_type flag before report arrival: steward confirms
      // case_type flag, member then submits report -> still one deadline row.
      const [{ result: confirmedCase }] = await asMember(
        org.member,
        "select public.open_member_case(null, 'Threat letter received', 'Legal threat', '', null, null, (now() at time zone 'America/New_York')::date - 10, null, null, false) as result",
      );
      const [confirmedFlag] = await query(
        "select id from public.casework_retaliation_flags where case_id = $1 and source = 'case_type'",
        [confirmedCase.caseId],
      );
      await asMember(org.steward, "select public.claim_member_case($1)", [confirmedCase.caseId]);
      await asMember(
        org.steward,
        "select public.casework_review_retaliation_flag($1, 'confirmed', 'Confirmed notice screenshot')",
        [confirmedFlag.id],
      );
      const confirmedReportKey = randomUUID();
      await query("alter table public.casework_retaliation_reports disable trigger sensitive_envelopes");
      await asMember(
        org.member,
        "select public.casework_submit_retaliation_report($1, now() - interval '10 days', '[encrypted]', '[encrypted]', '[encrypted]', null, $2)",
        [confirmedCase.caseId, confirmedReportKey],
      );
      await query("alter table public.casework_retaliation_reports enable trigger sensitive_envelopes");
      const [{ deadlines: confirmedDeadlines }] = await asMember(org.steward, "select public.casework_list_ulp_deadlines(50) deadlines");
      expect(confirmedDeadlines.filter((row) => row.caseId === confirmedCase.caseId)).toHaveLength(1);

      // features.casework.ulp_deadline = false when case opens, then turned on
      // before sweep: start_case_type_retaliation_clock creates no
      // case_type flag while off, and turning tracking on later produces one
      // member_report row after sweep without duplicates.
      await query(
        "insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, 'features.casework.ulp_deadline', 'false'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
        [org.id],
      );
      const [{ result: ulpOffCase }] = await asMember(
        org.member,
        "select public.open_member_case(null, 'Locked out while ULP off', 'Account shut off', '', null, null, (now() at time zone 'America/New_York')::date - 5, null, null, false) as result",
      );
      expect(await query("select id from public.casework_retaliation_flags where case_id = $1", [ulpOffCase.caseId])).toEqual([]);
      const ulpOffReportKey = randomUUID();
      await query("alter table public.casework_retaliation_reports disable trigger sensitive_envelopes");
      await asMember(
        org.member,
        "select public.casework_submit_retaliation_report($1, now() - interval '5 days', '[encrypted]', '[encrypted]', '[encrypted]', null, $2)",
        [ulpOffCase.caseId, ulpOffReportKey],
      );
      await query("alter table public.casework_retaliation_reports enable trigger sensitive_envelopes");
      await query("delete from public.organization_setting_values where organization_id = $1 and setting_key = 'features.casework.ulp_deadline'", [org.id]);
      await query("select private.casework_sweep_ulp_deadlines(200)");
      const [{ deadlines: afterUlpOnDeadlines }] = await asMember(org.steward, "select public.casework_list_ulp_deadlines(50) deadlines");
      expect(afterUlpOnDeadlines.filter((row) => row.caseId === ulpOffCase.caseId)).toHaveLength(1);

      // Turning the switch off for the organization hides and refuses both types again.
      await query(
        "insert into public.organization_setting_values(organization_id, setting_key, value) values ($1, $2, 'false'::jsonb)",
        [org.id, SWITCH_KEY],
      );
      const afterOff = await asMember(org.member, "select type_key from public.organization_case_types order by type_key");
      expect(afterOff.map((row) => row.type_key)).not.toContain("Legal threat");
      await expect(asMember(org.member, "select public.create_member_case('Threat letter', null, 'Legal threat', '')"))
        .rejects.toMatchObject({ code: "22023", message: "invalid case type" });
    } finally {
      await query("rollback to savepoint released_shut_off");
      await query("release savepoint released_shut_off");
    }
  });
});
