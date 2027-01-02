// @vitest-environment node
// REQ-UG-WAGE-CLAIM-DEADLINE-PROTECTION-20261214 (#14376):
// Offline migration/contract checks plus live disposable-Postgres proofs for
// the held switch, federal + state window resolution, null/not-verified
// preservation, and generic deadline reminders via casework_deadlines and
// private.casework_sweep_deadline_reminders.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { OPEN_STEWARD_READING_SQL } from "./helpers/steward-reading.js";

const migration = loadMigrationSql("fight_exploitation_rights_and_casework");
const code = stripComments(migration);
// #15384 re-points ten scrubbed source titles and the Nebraska retaliation row.
const releaseBlockers = loadMigrationSql("filing_windows_release_blockers");
// #15633 follows the texts read on December 23, 2026.
const decisions = loadMigrationSql("filing_deadline_decisions_and_strength");
const filing = JSON.parse(
  readFileSync(new URL("../data/reference/labor-rights/filing-jurisdictions.json", import.meta.url), "utf8"),
);
const contract = JSON.parse(
  readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"),
);

describe("wage claim deadline protection migration (offline)", () => {
  it("creates features.cases.wage_claim_deadlines held with release_at = 'infinity'", () => {
    expect(code).toMatch(
      /\('features\.cases\.wage_claim_deadlines', 'boolean',[\s\S]*?'true', null, null, null, 1536, 'casework', true, true, 'infinity'\)/,
    );
  });

  it("seeds every federal, 50-state, and DC filing window row matching filing-jurisdictions.json", () => {
    expect(code).toContain("create table private.reference_filing_windows");
    expect(code).toContain("constraint reference_filing_windows_provenance_complete check");
    expect(code).toContain("revoke all on table private.reference_filing_windows from public, anon, authenticated, service_role;");

    const expectedKinds = new Set(["wage_agency", "wage_court", "labor_retaliation", "fair_employment"]);
    let count = 0;
    for (const place of filing.jurisdictions) {
      const codeKey = place.subdivision ?? "US";
      for (const rule of place.rules) {
        if (!expectedKinds.has(rule.kind)) continue;
        count += 1;
        expect(migration).toContain(`('${codeKey}', '${rule.kind}',`);
        expect(`${migration}\n${releaseBlockers}\n${decisions}`).toContain(rule.provenance.provenance_id);
      }
    }
    expect(count).toBe(208);
  });

  it("mirrors each re-pointed row in the #15384 follow-up and keeps the switch held", () => {
    const followUp = stripComments(releaseBlockers);
    expect(followUp).toContain("features.cases.wage_claim_deadlines must stay held");
    expect(followUp).toMatch(/set period_value = null,\s+period_unit = null,\s+verification_status = 'not_verified',[\s\S]*?where jurisdiction = 'NE' and rule_kind = 'labor_retaliation'/);
    const ne = filing.jurisdictions.find((place) => place.subdivision === "NE").rules.find((rule) => rule.kind === "labor_retaliation");
    expect(ne).toMatchObject({ period: null, verification_status: "not_verified" });
    const updated = [...followUp.matchAll(/where jurisdiction = '([A-Z]{2})' and rule_kind = '([a-z_]+)'/g)].map((m) => `${m[1]}/${m[2]}`);
    expect(updated).toHaveLength(11);
    for (const key of updated) {
      const [state, kind] = key.split("/");
      const rule = filing.jurisdictions.find((place) => place.subdivision === state).rules.find((row) => row.kind === kind);
      // #15633 re-points New Mexico's wage row once more.
      expect(`${followUp}\n${decisions}`, key).toContain(rule.provenance.provenance_id);
    }
  });

  it("mirrors every row #15633 re-points, keeps court dates on the court row only, and keeps the switch held", () => {
    const repair = stripComments(decisions);
    expect(repair).toContain("features.cases.wage_claim_deadlines must stay held");
    expect(repair).not.toMatch(/release_at\s*=|create (?:unique )?index|alter table/i);
    const rule = (state, kind) => filing.jurisdictions.find((place) => place.subdivision === state).rules.find((row) => row.kind === kind);
    const updates = [...repair.matchAll(/update private\.reference_filing_windows\s+set ([\s\S]*?)\n where jurisdiction = '([A-Z]{2})' and rule_kind = '([a-z_]+)'/g)];
    expect(updates).toHaveLength(37);
    for (const [, set, state, kind] of updates) {
      const row = rule(state, kind);
      expect(set, `${state} ${kind}`).toContain(row.provenance.provenance_id);
      if (row.verification_status !== "verified") {
        expect(set, `${state} ${kind}`).toMatch(/period_value = null,\s+period_unit = null,\s+verification_status = 'not_verified'/);
        expect(row.period, `${state} ${kind}`).toBeNull();
      } else if (/agency_name/.test(set)) expect(set).toContain(`agency_name = '${row.agency}'`);
    }
    // The member still gets one reminder: the court row keeps the date.
    for (const state of ["CO", "DE", "MA", "MN", "NC", "OH", "OR", "RI", "SD", "VA"]) {
      expect(rule(state, "wage_agency").verification_status, state).toBe("not_verified");
      expect(rule(state, "wage_court"), state).toMatchObject({ verification_status: "verified", period: { unit: "year" } });
    }
    expect(rule("TX", "wage_agency")).toMatchObject({ period: { value: 180, unit: "day" }, verification_status: "verified" });
    expect(rule("WY", "wage_agency")).toMatchObject({ period: null, verification_status: "not_verified" });
    // New York's two routes differ: three years at the labor department, six in court.
    expect(rule("NY", "wage_agency").period).toEqual({ value: 3, unit: "year" });
    expect(rule("NY", "wage_agency").provenance.review.note).toContain("Are owed wages from more than three years since the date you earned the wages");
    expect(rule("NY", "wage_court").period).toEqual({ value: 6, unit: "year" });
    // Montana's text names a complaint, not a lawsuit: the agency row keeps the date.
    expect(rule("MT", "wage_agency").period).toEqual({ value: 180, unit: "day" });
    expect(rule("MT", "wage_court")).toMatchObject({ period: null, verification_status: "not_verified" });
  });

  it("pins the new table grants, constraints, and functions in scripts/db-contract.json", () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(contract.tableGrants).toContainEqual({
        table: "private.reference_filing_windows",
        role,
        privileges: "",
      });
    }
    expect(contract.functions.map((f) => f.sig)).toEqual(expect.arrayContaining([
      "public.get_case_filing_windows(p_case_id uuid, p_state text)",
      "public.get_filing_windows_for_kind(p_kind text, p_incident_on date, p_state text)",
      "public.casework_sync_case_filing_deadlines(p_case_id uuid, p_state text)",
      "private.casework_sync_wage_filing_deadlines_sweep(p_limit integer)",
      "private.account_lifecycle_export_case_filing_states(p_caller uuid)",
    ]));
    expect(code).toContain("create table private.case_filing_states");
    expect(code).not.toContain("add column filing_state");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("wage claim deadline protection on a disposable database", () => {
  let db;
  const orgId = randomUUID();
  const chapterId = `wage-proof-${randomUUID().slice(0, 8)}`;
  const memberId = randomUUID();
  const memberSession = randomUUID();
  const stewardId = randomUUID();
  const stewardSession = randomUUID();
  const readOnlyStewardId = randomUUID();
  const readOnlyStewardSession = randomUUID();
  const officerId = randomUUID();
  const officerSession = randomUUID();
  const payCaseId = randomUUID();
  const shutOffCaseId = randomUUID();
  const teleworkCaseId = randomUUID();
  const noIncidentCaseId = randomUUID();

  async function asUser(userId, sessionId, sql, params = []) {
    await db.query("savepoint as_user");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        role: "authenticated",
        sub: userId,
        session_id: sessionId,
        aal: "aal2",
      })]);
      await db.query("set local role authenticated");
      const res = await db.query(sql, params);
      await db.query("reset role");
      await db.query("release savepoint as_user");
      return res;
    } catch (error) {
      await db.query("rollback to savepoint as_user");
      await db.query("release savepoint as_user");
      throw error;
    }
  }

  const asMember = (sql, params = []) => asUser(memberId, memberSession, sql, params);
  const asSteward = (sql, params = []) => asUser(stewardId, stewardSession, sql, params);
  const asReadOnlySteward = (sql, params = []) => asUser(readOnlyStewardId, readOnlyStewardSession, sql, params);
  const asOfficer = (sql, params = []) => asUser(officerId, officerSession, sql, params);

  beforeAll(async () => {
    db = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      application_name: "wage-claim-deadlines-proof",
    });
    await db.connect();
    await db.query("begin");

    await db.query(
      "insert into public.organizations (id, slug, name, status, country) values ($1, $2, $3, 'active', 'US')",
      [orgId, `wage-proof-${orgId.slice(0, 8)}`, `Wage Proof Org ${orgId.slice(0, 8)}`],
    );
    await db.query(
      "insert into public.chapters (id, slug, name, organization_id, order_index) values ($1, $1, $2, $3, 900)",
      [chapterId, `Wage Proof Chapter ${chapterId}`, orgId],
    );
    await db.query(OPEN_STEWARD_READING_SQL, [[orgId]]);
    for (const [uid, sid] of [
      [memberId, memberSession],
      [stewardId, stewardSession],
      [readOnlyStewardId, readOnlyStewardSession],
      [officerId, officerSession],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [uid, `${uid}@example.invalid`]);
      await db.query(
        "insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())",
        [randomUUID(), uid],
      );
      await db.query(
        "insert into auth.sessions (id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())",
        [sid, uid],
      );
      await db.query(
        "insert into public.organization_memberships (organization_id, user_id, status) values ($1, $2, 'active')",
        [orgId, uid],
      );
      await db.query(
        "insert into public.member_chapter_memberships (user_id, chapter_id, status) values ($1, $2, 'active')",
        [uid, chapterId],
      );
      await db.query(
        "update public.member_profiles set chapter_id = $2 where id = $1",
        [uid, chapterId],
      );
    }
    for (const sid of [stewardId, readOnlyStewardId]) {
      await db.query(
        "insert into public.member_roles (user_id, role, chapter_id) values ($1, 'steward', $2) on conflict do nothing",
        [sid, chapterId],
      );
      await db.query(
        "insert into public.member_role_chapters (user_id, chapter_id, role) values ($1, $2, 'steward') on conflict do nothing",
        [sid, chapterId],
      );
    }
    await db.query(
      "insert into public.organization_role_grants (organization_id, user_id, role, granted_by) values ($1, $2, 'advisor', $2) on conflict do nothing",
      [orgId, officerId],
    );
    await db.query(
      "insert into public.organization_case_types (organization_id, type_key, label_en, label_es, active) values ($1, 'Account shut off', 'Account shut off', 'Cuenta desactivada', true) on conflict do nothing",
      [orgId],
    );

    const incident = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    await db.query(
      `insert into public.member_cases (id, user_id, steward_user_id, organization_id, chapter_id, reference, title, case_type, status, step, incident_date)
       values
         ($1, $5, $6, $7, $8, 'WAGE-PROOF-1', 'Unpaid overtime shift differential', 'Pay', 'active', 'Intake', $9::date),
         ($2, $5, $6, $7, $8, 'WAGE-PROOF-2', 'App account deactivated after comparing pay', 'Account shut off', 'active', 'Intake', $9::date),
         ($3, $5, $6, $7, $8, 'WAGE-PROOF-3', 'Telework schedule question', 'Telework', 'active', 'Intake', $9::date),
         ($4, $5, $6, $7, $8, 'WAGE-PROOF-4', 'Pay question without incident date yet', 'Pay', 'active', 'Intake', null)`,
      [payCaseId, shutOffCaseId, teleworkCaseId, noIncidentCaseId, memberId, stewardId, orgId, chapterId, incident],
    );
  });

  afterAll(async () => {
    if (db) {
      await db.query("rollback").catch(() => {});
      await db.end();
    }
  });

  it("honors the release hold: server reads report off, sync refuses, sweep writes nothing, private table is unreadable", async () => {
    await expect(asMember("select count(*) from private.reference_filing_windows")).rejects.toMatchObject({ code: "42501" });

    const { rows: [heldCase] } = await asMember("select public.get_case_filing_windows($1, 'CA') as data", [payCaseId]);
    expect(heldCase.data).toEqual({ enabled: false, windows: [] });

    const { rows: [heldKind] } = await asMember("select public.get_filing_windows_for_kind('wage', current_date, 'CA') as data");
    expect(heldKind.data).toEqual({ enabled: false, windows: [] });

    await expect(asMember("select public.casework_sync_case_filing_deadlines($1, 'CA')", [payCaseId]))
      .rejects.toMatchObject({ code: "55000" });

    const { rows: [swept] } = await db.query("select private.casework_sync_wage_filing_deadlines_sweep(200) as n");
    expect(swept.n).toBe(0);
  });

  it("tracks unlinked pay and retaliation privately on the entry clock, once per due day", async () => {
    await db.query("savepoint standalone");
    try {
      const pay = randomUUID();
      const incident = randomUUID();
      await db.query(`insert into public.member_evidence_log_entries
        (id, user_id, organization_id, chapter_id, entry_kind, title, time_zone, occurred_at, work_date)
        values ($1,$3,$4,$5,'hours','private pay','America/Denver',null,private.local_day('America/Denver',now()) - 2),
               ($2,$3,$4,$5,'incident','private incident','America/Denver',now() - interval '1 day',null)`,
      [pay, incident, memberId, orgId, chapterId]);
      const read = "select public.evidence_log_filing_windows($1,'retaliation','IA',false) data";
      const save = "select public.evidence_log_filing_windows($1,'retaliation','IA',true) data";
      const sweep = () => db.query("select private.casework_sweep_deadline_reminders(200)");
      const reminders = async (id) => (await db.query(
        "select * from private.evidence_filing_reminders where entry_id = $1", [id])).rows;
      const release = (key) => db.query("update public.platform_setting_definitions set release_at = null where key = $1", [key]);
      await release("features.rights.pay_and_proof_log");
      expect((await asMember(read, [incident])).rows[0].data.enabled).toBe(false);
      await expect(asMember(save, [incident])).rejects.toMatchObject({ code: "42501" });
      await sweep();
      expect(await reminders(pay)).toHaveLength(0);
      const invalid = randomUUID();
      await db.query(`insert into public.member_evidence_log_entries
        (id, user_id, organization_id, chapter_id, entry_kind, title, time_zone, work_date)
        values ($1,$2,$3,$4,'hours','out of range','America/Denver','-infinity')`,
      [invalid, memberId, orgId, chapterId]);
      await release("features.cases.wage_claim_deadlines");
      await sweep();
      expect(await reminders(invalid)).toHaveLength(0);
      await expect(asMember(save, [invalid])).rejects.toMatchObject({ code: "22023" });
      expect((await reminders(pay))[0]).toMatchObject({ topic: "wage", work_state: null });
      expect(await reminders(incident)).toHaveLength(0);
      await expect(asSteward(save, [incident])).rejects.toMatchObject({ code: "42501" });
      await expect(asMember("select * from private.evidence_filing_reminders")).rejects.toMatchObject({ code: "42501" });
      const preview = (await asMember(read, [incident])).rows[0].data;
      expect(preview.timeZone).toBe("America/Denver");
      expect(preview.windows).toContainEqual(expect.objectContaining({ jurisdiction: "IA", ruleKind: "labor_retaliation" }));
      expect(await reminders(incident)).toHaveLength(0);
      const scheduled = (await asMember(save, [incident])).rows[0].data;
      expect(scheduled.pending).toBeGreaterThan(0);
      expect(await reminders(incident)).toHaveLength(scheduled.pending);
      // Delivery was held beyond the sweep's 24-hour window. A fresh save
      // restores the next lead time on the entry clock, not a stale promise.
      await db.query(`update private.evidence_filing_reminders set reminder_at = now() - interval '25 hours'
        where entry_id = $1`, [incident]);
      const restored = (await asMember(save, [incident])).rows[0].data;
      expect(restored.pending).toBe(scheduled.pending);
      const refreshed = (await db.query(`select reminder_at >= now() fresh,
        (reminder_at at time zone 'America/Denver')::time = time '17:00' local_time
        from private.evidence_filing_reminders where entry_id = $1`, [incident])).rows;
      expect(refreshed).toHaveLength(restored.pending);
      expect(refreshed.every((row) => row.fresh && row.local_time)).toBe(true);
      await db.query(`update private.evidence_filing_reminders set reminder_at = now() - interval '1 minute'
        where entry_id = $1 and due_on = (select min(due_on) from private.evidence_filing_reminders where entry_id = $1)`, [incident]);
      await db.query("update public.platform_setting_definitions set release_at = 'infinity' where key = 'features.rights.pay_and_proof_log'");
      await sweep();
      expect((await reminders(incident)).every((r) => !r.processed_at)).toBe(true);
      await release("features.rights.pay_and_proof_log");
      await db.query("savepoint linked");
      await db.query(`update public.member_evidence_log_entries set
        shared_with_steward=true, shared_at=now(), attached_case_id=$2, attached_at=now() where id=$1`,
      [incident, payCaseId]);
      await expect(asMember(save, [incident])).rejects.toMatchObject({ code: "42501" });
      await sweep();
      expect((await reminders(incident)).every((r) => !r.processed_at)).toBe(true);
      await db.query("rollback to savepoint linked");
      await sweep();
      await asMember(save, [incident]);
      await sweep();
      const delivered = (await reminders(incident)).find((r) => r.processed_at);
      expect(delivered).toBeDefined();
      const reset = "select public.evidence_log_filing_windows($1,'retaliation','',$2) data";
      const omitted = "select public.evidence_log_filing_windows($1,'retaliation') data";
      await expect(asSteward(reset, [incident, true])).rejects.toMatchObject({ code: "42501" });
      await db.query(`insert into public.civic_member_addresses (user_id, full_name, line1, city, state, postal_code, consent_version)
        values ($1, 'Proof Member', '100 Main St', 'Boston', 'MA', '02109', 'v1')`, [memberId]);
      const federal = (await asMember(reset, [incident, false])).rows[0].data;
      expect(federal.state).toBeNull();
      expect(federal.windows.every((w) => w.jurisdiction === "US")).toBe(true);
      expect((await asMember(omitted, [incident])).rows[0].data.state).toBe("IA");
      const cleared = (await asMember(reset, [incident, true])).rows[0].data;
      expect(cleared.windows).toEqual(federal.windows);
      expect(cleared.state).toBeNull();
      expect((await reminders(incident)).every((r) => r.work_state === null)).toBe(true);
      await db.query(`insert into public.organization_setting_values (organization_id, setting_key, value)
        values ($1, 'limits.casework.ulp_jurisdiction', '"OR"'::jsonb)
        on conflict (organization_id, setting_key) do update set value = excluded.value`, [orgId]);
      await asMember(save, [incident]);
      const orgPreview = (await asMember(reset, [incident, false])).rows[0].data;
      expect(orgPreview).toMatchObject({ state: "OR", stateSource: "organization_jurisdiction" });
      expect((await reminders(incident)).every((r) => r.work_state === "IA")).toBe(true);
      const orgSaved = (await asMember(reset, [incident, true])).rows[0].data;
      expect(orgSaved).toMatchObject(orgPreview);
      const orgRows = await reminders(incident);
      expect(orgRows.every((r) => r.work_state === "OR")).toBe(true);
      expect(orgRows.filter((r) => !r.processed_at)).toHaveLength(orgSaved.pending);
      await asMember(save, [incident]);
      expect(await reminders(incident)).toContainEqual(delivered);
      await sweep();
      const notices = (await db.query(`select user_id, body from public.member_notifications
        where title = 'A deadline is approaching' and user_id in ($1,$2)`, [memberId, stewardId])).rows;
      expect(notices).toEqual([{ user_id: memberId, body: "Open Union Ground to review your deadlines." }]);
      await asMember("select public.archive_member_evidence_log_entry($1)", [incident]);
      expect(await reminders(incident)).toHaveLength(0);
      await expect(asMember(save, [incident])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await db.query("rollback to savepoint standalone");
    }
  });

  it("removes both pool consent and private filing reminders when an offer is archived", async () => {
    await db.query("savepoint archive_offer");
    try {
      await db.query(`update public.platform_setting_definitions set release_at = null where key in
        ('features.rights.pay_and_proof_log', 'features.rights.pay_offer_ranges', 'features.cases.wage_claim_deadlines')`);
      const { rows: [{ entry }] } = await asMember(`select public.create_member_evidence_log_entry(
        'pay_offer','Night shift',null,null,null,null,'Test facility',
        $1::date, null,null,'RN',4850,'USD','Test agency',null,null
      ) entry`, [(await db.query(
        "select private.local_day('America/Denver', now())::text as day")).rows[0].day]);
      const params = [entry.id];
      await asMember("select public.member_pay_offer_ranges($1,true)", params);
      await asMember("select public.evidence_log_filing_windows($1,'wage','IA',true)", params);
      const state = async () => (await db.query(`select
        exists(select from private.pay_offer_pool_consents where entry_id = $1) consent,
        exists(select from private.evidence_filing_reminders where entry_id = $1) reminders`, params)).rows[0];
      expect(await state()).toEqual({ consent: true, reminders: true });
      await expect(asSteward("select public.archive_member_evidence_log_entry($1)", params))
        .rejects.toMatchObject({ code: "42501" });
      expect(await state()).toEqual({ consent: true, reminders: true });
      await asMember("select public.archive_member_evidence_log_entry($1)", params);
      await db.query("select private.casework_sweep_deadline_reminders(200)");
      expect(await state()).toEqual({ consent: false, reminders: false });
    } finally {
      await db.query("rollback to savepoint archive_offer");
    }
  });

  // #15633: the writer's own decisions and a person's, told apart. Every step
  // goes through the functions the apps and the minute task call.
  describe("decisions on filing deadlines", () => {
    const SYNC = "select public.casework_sync_case_filing_deadlines($1, $2) as data";
    const sync = async (state, caseId = shutOffCaseId) => (await asMember(SYNC, [caseId, state])).rows[0].data;
    const sweep = async () => (await db.query("select private.casework_sync_wage_filing_deadlines_sweep(200) as n")).rows[0].n;
    const setStatus = (id, status) => asSteward("select public.casework_set_deadline_status($1, $2)", [id, status]);
    const row = async (label, caseId = shutOffCaseId) => (await db.query(
      "select id, status, due_at, reminder_at from public.casework_deadlines where case_id = $1 and label = $2", [caseId, label])).rows[0];
    const active = async (prefix, caseId = shutOffCaseId) => (await db.query(
      "select label from public.casework_deadlines where case_id = $1 and status = 'active' and label like $2 order by label", [caseId, `${prefix} filing window:%`])).rows.map((r) => r.label);
    const reasons = async (id) => (await db.query(
      "select metadata ->> 'decision' as decision, metadata ->> 'reason' as reason from public.casework_audit_events where entity_id = $1 and event_type = 'deadline_decided' order by id", [id])).rows;
    const marks = async (id) => (await db.query("select reminder_at, reminder_disposition from public.casework_deadlines where id = $1", [id])).rows[0];
    const extend = async (id, days) => {
      const { rows: [{ due_at: due }] } = await db.query("select due_at from public.casework_deadlines where id = $1", [id]);
      const later = new Date(due.getTime() + days * 86_400_000).toISOString();
      const { rows: [asked] } = await asSteward(
        "select (public.casework_request_deadline_extension($1, $2, 'The agency agreed to more time.', $3)).id", [id, later, randomUUID()]);
      await asSteward("select public.casework_decide_deadline_extension($1, 'approved', null)", [asked.id]);
      return later;
    };
    const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const moveIncident = (days, caseId = shutOffCaseId) => db.query("update public.member_cases set incident_date = $2::date where id = $1", [caseId, daysAgo(days)]);
    beforeEach(async () => {
      await db.query("savepoint decisions");
      await db.query("update public.platform_setting_definitions set release_at = null where key = 'features.cases.wage_claim_deadlines'");
      // The first pass gives the suite's other pay case its own two federal
      // rows, so a later count of 0 means this test's case has settled.
      await sweep();
      expect(await sweep()).toBe(0);
    });
    afterEach(async () => {
      await db.query("rollback to savepoint decisions");
      await db.query("release savepoint decisions");
    });

    it.each(["met", "waived"])("retires a current-state row a Steward marked %s by mistake and reopened, once the member changes state", async (mistake) => {
      await sync("NJ");
      const nj = await row("NJ filing window: Labor retaliation");
      await setStatus(nj.id, mistake);
      await setStatus(nj.id, "active");
      expect(await sweep()).toBe(0);
      expect((await row("NJ filing window: Labor retaliation")).status).toBe("active");
      await sync("NY");
      expect(await active("NJ")).toEqual([]);
      expect((await active("NY")).length).toBeGreaterThan(0);
      expect(await sweep()).toBe(0);
      // Exactly one state's dates are left, whatever state the row was in.
      const { rows } = await db.query(
        "select distinct left(label, 2) as state from public.casework_deadlines where case_id = $1 and status in ('active', 'extended') and label ~ '^[A-Z]{2} filing window: '", [shutOffCaseId]);
      expect(rows).toEqual([{ state: "NY" }]);
    });

    it("keeps another state's row a Steward reopened after the change, through met and reopened again", async () => {
      await sync("NJ");
      await sync("NY");
      const nj = await row("NJ filing window: Labor retaliation");
      expect(nj.status).toBe("waived");
      await setStatus(nj.id, "active");
      expect(await sweep()).toBe(0);
      await sync(null);
      expect(await active("NJ")).toEqual(["NJ filing window: Labor retaliation"]);
      await setStatus(nj.id, "met");
      await setStatus(nj.id, "active");
      expect(await sweep()).toBe(0);
      expect(await active("NJ")).toEqual(["NJ filing window: Labor retaliation"]);
      // Reopened, but the member's choice of a third state adds only that state.
      await sync("NC");
      expect(await active("NJ")).toEqual(["NJ filing window: Labor retaliation"]);
      expect(await active("NY")).toEqual([]);
    });

    it("records that a waived row stays waived, once, and honors it", async () => {
      await sync("NJ");
      await sync("NY");
      const kept = await row("NJ filing window: Labor retaliation");
      await setStatus(kept.id, "waived");
      await setStatus(kept.id, "waived");
      expect(await reasons(kept.id)).toEqual([
        { decision: "waived", reason: "filing_state_changed" }, { decision: "waived", reason: null },
      ]);
      // The mark the screens read to offer Keep waived is gone with the answer.
      expect(await marks(kept.id)).toEqual({ reminder_at: null, reminder_disposition: null });
      const { rows: [actor] } = await db.query(
        "select actor_user_id from public.casework_audit_events where entity_id = $1 order by id desc limit 1", [kept.id]);
      expect(actor.actor_user_id).toBe(stewardId);
      await sync("NJ");
      await sweep();
      expect((await row("NJ filing window: Labor retaliation")).status).toBe("waived");
      expect((await active("NJ")).length).toBeGreaterThan(0);
      // A Steward may still change their mind, and the reopened row stays.
      await setStatus(kept.id, "active");
      await sweep();
      expect((await row("NJ filing window: Labor retaliation")).status).toBe("active");
    });

    it("records nothing for a repeated status on any other deadline", async () => {
      await sync("NJ");
      const nj = await row("NJ filing window: Labor retaliation");
      await setStatus(nj.id, "active");
      await setStatus(nj.id, "waived");
      await setStatus(nj.id, "waived");
      expect(await reasons(nj.id)).toEqual([{ decision: "waived", reason: null }]);
    });

    it("refuses a member and an unknown status, and leaves the stored deadline as it was", async () => {
      await sync("NJ");
      const before = await row("NJ filing window: Labor retaliation");
      await expect(asMember("select public.casework_set_deadline_status($1, 'waived')", [before.id])).rejects.toMatchObject({ code: "P0002" });
      await expect(setStatus(before.id, "missed")).rejects.toMatchObject({ code: "22023" });
      expect(await row("NJ filing window: Labor retaliation")).toEqual(before);
      expect(await reasons(before.id)).toEqual([]);
    });

    it("brings a missed row back when the incident date moves forward again, and only then", async () => {
      const nc = "NC filing window: Labor retaliation";
      await sync("NC");
      const first = await row(nc);
      await moveIncident(400);
      expect(await sweep()).toBeGreaterThan(0);
      await db.query("select private.casework_sweep_deadline_reminders(1000)");
      const missed = await row(nc);
      expect(missed.status).toBe("missed");
      expect(await sweep()).toBe(0);
      expect((await row(nc)).status).toBe("missed");
      await moveIncident(10);
      expect(await sweep()).toBeGreaterThan(0);
      const back = await row(nc);
      expect(back).toMatchObject({ id: first.id, status: "active", due_at: first.due_at });
      expect(back.reminder_at).not.toBeNull();
      expect((await reasons(first.id)).at(-1)).toEqual({ decision: "active", reason: "filing_window_restored" });
      expect(await sweep()).toBe(0);
      // A deadline a Steward marked met is not reopened by the same change.
      await setStatus(first.id, "met");
      await moveIncident(5);
      await sweep();
      expect((await row(nc)).status).toBe("met");
      // Restored, it still follows the member's next change of state.
      await setStatus(first.id, "active");
      await sync("NY");
      expect(await active("NC")).toEqual([]);
    });

    it("stops the reminders of a claim the case no longer makes, and restores them with it", async () => {
      const { rows: [flag] } = await db.query(
        `insert into public.casework_retaliation_flags (organization_id, chapter_id, case_id, source, incident_on, ulp_window_days, status)
         select organization_id, chapter_id, id, 'staff', incident_date, 180, 'open' from public.member_cases where id = $1 returning id`, [teleworkCaseId]);
      expect(await sweep()).toBeGreaterThan(0);
      const flagged = await active("Federal", teleworkCaseId);
      expect(flagged).toContain("Federal filing window: Fair employment");
      await db.query("update public.casework_retaliation_flags set status = 'dismissed' where id = $1", [flag.id]);
      expect(await sweep()).toBe(flagged.length);
      expect(await active("Federal", teleworkCaseId)).toEqual([]);
      const gone = await row("Federal filing window: Fair employment", teleworkCaseId);
      expect(gone).toMatchObject({ status: "waived", reminder_at: null });
      expect((await reasons(gone.id)).at(-1)).toEqual({ decision: "waived", reason: "claim_kind_changed" });
      expect(await sweep()).toBe(0);
      await db.query("update public.casework_retaliation_flags set status = 'open' where id = $1", [flag.id]);
      await sweep();
      expect(await active("Federal", teleworkCaseId)).toEqual(flagged);
    });

    const label = "NJ filing window: Labor retaliation";
    const expectOneState = async (state) => {
      const { rows } = await db.query(
        "select distinct left(label, 2) as state from public.casework_deadlines where case_id = $1 and status in ('active', 'extended', 'missed') and label ~ '^[A-Z]{2} filing window: '", [shutOffCaseId]);
      expect(rows).toEqual([{ state }]);
    };

    it.each([
      ["reopened under another state, whose own state then comes back", async (id) => { await setStatus(id, "active"); await sync("NJ"); }],
      ["kept waived, then reopened once its own state is back", async (id) => { await setStatus(id, "waived"); await sync("NJ"); await setStatus(id, "active"); expect(await sweep()).toBe(0); }],
    ])("ends a Steward's exemption when the row applies again: %s (#15705)", async (_name, decide) => {
      await sync("NJ");
      await sync("NY");
      const { id } = await row(label);
      await decide(id);
      const back = await row(label);
      expect(back.status).toBe("active");
      expect(back.reminder_at).not.toBeNull();
      // The entry is no reopening by anybody: the row did not change.
      expect((await reasons(id)).at(-1)).toEqual({ decision: "applies_again", reason: "filing_window_restored" });
      const { rows: [entry] } = await db.query("select actor_user_id from public.casework_audit_events where entity_id = $1 order by id desc limit 1", [id]);
      expect(entry.actor_user_id).toBeNull();
      // Recorded once, whoever asks next.
      const recorded = (await reasons(id)).length;
      await sync("NJ");
      expect(await sweep()).toBe(0);
      expect(await reasons(id)).toHaveLength(recorded);
      await sync("NC");
      expect((await row(label)).status).toBe("waived");
      await expectOneState("NC");
    });

    it("retires an extended row with its state, and brings the extension back with it (#15705)", async () => {
      await sync("NJ");
      const before = await row(label);
      const later = await extend(before.id, 14);
      expect((await row(label)).status).toBe("extended");
      expect(await sweep()).toBe(0);
      await sync("NY");
      expect(await row(label)).toMatchObject({ status: "waived", reminder_at: null });
      const { rows: [event] } = await db.query(
        "select metadata from public.casework_audit_events where entity_id = $1 order by id desc limit 1", [before.id]);
      expect(event.metadata).toEqual({ decision: "waived", previousStatus: "extended", reason: "filing_state_changed" });
      await expectOneState("NY");
      await sync("NJ");
      const back = await row(label);
      expect(back.status).toBe("extended");
      expect(back.due_at.toISOString()).toBe(later);
      expect(back.reminder_at).not.toBeNull();
      expect(await sweep()).toBe(0);
    });

    it.each([["marks missed deadlines", true], ["does not", false]])("brings a past row back without calling it missed itself, where the organization %s (#15705)", async (_name, marksMissed) => {
      const nc = "NC filing window: Labor retaliation";
      const remind = () => db.query("select private.casework_sweep_deadline_reminders(1000)");
      if (!marksMissed) {
        await db.query(
          "insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, 'features.casework.mark_missed_deadlines', 'false'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value", [orgId]);
      }
      const expected = marksMissed ? "missed" : "active";
      await sync("NC");
      await moveIncident(400);
      expect(await sweep()).toBeGreaterThan(0);
      await remind();
      const past = await row(nc);
      expect(past.status).toBe(expected);
      await sync("NY");
      expect((await row(nc)).status).toBe("waived");
      expect(await sweep()).toBe(0);
      await sync("NC");
      expect(await row(nc)).toMatchObject({ status: "active", due_at: past.due_at, reminder_at: null });
      expect((await reasons(past.id)).at(-1)).toEqual({ decision: "active", reason: "filing_window_restored" });
      expect(await sweep()).toBe(0);
      await remind();
      expect((await row(nc)).status).toBe(expected);
      expect(await sweep()).toBe(0);
    });

    it("gives a window a Steward reopens its reminder back, also where it does not apply (#15705)", async () => {
      await sync("NJ");
      const before = await row(label);
      await sync("NY");
      expect(await marks(before.id)).toEqual({ reminder_at: null, reminder_disposition: "expired" });
      const { rows: [answer] } = await setStatus(before.id, "active");
      expect(answer).toBeDefined();
      expect(await row(label)).toMatchObject({ status: "active", due_at: before.due_at, reminder_at: before.reminder_at });
      expect((await marks(before.id)).reminder_disposition).toBeNull();
    });

    it("replaces a reminder that came due while the window was settled, and never repeats one that was sent (#15830)", async () => {
      await sync("NJ");
      const { id } = await row(label);
      const set = (values) => db.query(`update public.casework_deadlines set ${values} where id = $1`, [id]);
      await setStatus(id, "met");
      await set("reminder_at = now() - interval '2 days'");
      await setStatus(id, "active");
      const { rows: [{ ahead }] } = await db.query("select reminder_at >= now() as ahead from public.casework_deadlines where id = $1", [id]);
      expect(ahead).toBe(true);
      await set("reminder_at = now() - interval '2 days', reminder_disposition = 'sent', reminder_sent_at = now() - interval '2 days'");
      const sent = await marks(id);
      await setStatus(id, "met");
      await setStatus(id, "active");
      expect(await marks(id)).toEqual(sent);
    });

    it("reopens a window whose undone practice action left a sent mark without a reminder (#15830)", async () => {
      await sync("NJ");
      await sync("NY");
      const { id } = await row(label);
      await db.query("update public.casework_deadlines set reminder_disposition = 'sent', reminder_sent_at = now() where id = $1", [id]);
      await setStatus(id, "active");
      expect((await row(label)).status).toBe("active");
      expect((await marks(id)).reminder_at).not.toBeNull();
      expect((await marks(id)).reminder_disposition).toBeNull();
    });

    it("keeps what the writer settles beside a reopened window out of the Steward's practice action (#15830)", async () => {
      await sync("NJ");
      await sync("NY");
      const { id } = await row(label);
      const sibling = "NJ filing window: Fair employment";
      expect((await row(sibling)).status).toBe("waived");
      // The state is New Jersey again, and no sweep has run since.
      await db.query("update private.case_filing_states set filing_state = 'NJ' where case_id = $1", [shutOffCaseId]);
      await db.query(
        "insert into private.organization_learning_periods (organization_id, length_days, starts_at, ends_at, started_by) values ($1, 7, now(), now() + interval '168 hours', $2)", [orgId, stewardId]);
      await setStatus(id, "active");
      expect((await row(sibling)).status).toBe("active");
      const { rows: entries } = await db.query(
        "select id, parent_entry_id, target_id from private.learning_action_journal where actor_user_id = $1 order by parent_entry_id nulls first", [stewardId]);
      expect(entries).toHaveLength(2);
      expect(entries[1]).toMatchObject({ parent_entry_id: entries[0].id, target_id: id });
      await asSteward("select public.undo_my_learning_action($1, 1)", [entries[0].id]);
      expect((await row(label)).status).toBe("waived");
      expect((await row(sibling)).status).toBe("active");
      expect(await sweep()).toBe(0);
    });

    const reminder = async (id) => (await db.query(
      "select reminder_at, reminder_disposition, reminder_sent_at from public.casework_deadlines where id = $1", [id])).rows[0];
    const practice = () => db.query(
      "insert into private.organization_learning_periods (organization_id, length_days, starts_at, ends_at, started_by) values ($1, 7, now(), now() + interval '168 hours', $2)", [orgId, stewardId]);
    const undoLast = async () => {
      const { rows: [action] } = await db.query(
        "select id from private.learning_action_journal where actor_user_id = $1 and action_kind = 'casework_deadline_status' order by created_at desc limit 1", [stewardId]);
      return asSteward("select public.undo_my_learning_action($1, 1)", [action.id]);
    };

    it("sends no second reminder for a window reopened after its state changed (#15830 final, first point)", async () => {
      await sync("NJ");
      const { id } = await row(label);
      await db.query("update public.casework_deadlines set reminder_at = now() - interval '2 hours', reminder_disposition = 'sent', reminder_sent_at = now() - interval '2 hours' where id = $1", [id]);
      const sent = await reminder(id);
      await setStatus(id, "waived");
      await sync("NY");
      await setStatus(id, "active");
      expect((await row(label)).status).toBe("active");
      expect(await reminder(id)).toEqual(sent);
      await db.query("select private.casework_sweep_deadline_reminders(1000)");
      expect(await reminder(id)).toEqual(sent);
    });

    it("sends no second reminder when the program had waived the window first, and Keep waived stays offered until then (#15633)", async () => {
      await sync("NJ");
      const { id } = await row(label);
      await db.query("update public.casework_deadlines set reminder_at = now() - interval '2 hours', reminder_disposition = 'sent', reminder_sent_at = now() - interval '2 hours' where id = $1", [id]);
      const sent = await reminder(id);
      await sync("NY");
      expect(await reminder(id)).toEqual({ reminder_at: null, reminder_disposition: "expired", reminder_sent_at: null });
      await setStatus(id, "active");
      expect((await row(label)).status).toBe("active");
      expect(await reminder(id)).toEqual(sent);
      await db.query("select private.casework_sweep_deadline_reminders(1000)");
      expect(await reminder(id)).toEqual(sent);
    });

    it("gives a new reminder when the one that went out was for another date (#15633)", async () => {
      await sync("NJ");
      const { id } = await row(label);
      await db.query("update public.casework_deadlines set reminder_at = now() - interval '2 hours', reminder_disposition = 'sent', reminder_sent_at = now() - interval '2 hours' where id = $1", [id]);
      await moveIncident(3);
      expect(await sweep()).toBeGreaterThan(0);
      await sync("NY");
      await setStatus(id, "active");
      const now = await reminder(id);
      expect(now.reminder_at).not.toBeNull();
      expect(now).toMatchObject({ reminder_disposition: null, reminder_sent_at: null });
    });

    it("gives the date of an approved extension its own reminder after a reopening, and only once (#15633)", async () => {
      await sync("NJ");
      const { id } = await row(label);
      const send = () => db.query("update public.casework_deadlines set reminder_at = now() - interval '2 hours', reminder_disposition = 'sent', reminder_sent_at = now() - interval '2 hours' where id = $1", [id]);
      await send();
      await extend(id, 60);
      // The approval itself already gives the new date its reminder.
      const own = await reminder(id);
      expect(own.reminder_at).not.toBeNull();
      expect(own).toMatchObject({ reminder_disposition: null, reminder_sent_at: null });
      await sync("NY");
      await setStatus(id, "active");
      expect((await row(label)).status).toBe("extended");
      const fresh = await reminder(id);
      expect(fresh.reminder_at).not.toBeNull();
      expect(fresh).toMatchObject({ reminder_disposition: null, reminder_sent_at: null });
      // Its own reminder goes out, the program waives it once more, a Steward reopens it.
      await send();
      const sent = await reminder(id);
      await db.query("update public.casework_deadlines set status = 'waived', reminder_at = null, reminder_disposition = 'expired', reminder_sent_at = null where id = $1", [id]);
      await setStatus(id, "active");
      expect(await reminder(id)).toEqual(sent);
    });

    it("puts the sent mark back with the date when a reopening is undone, so no second reminder follows (#15633)", async () => {
      await sync("NJ");
      const before = await row(label);
      await db.query("update public.casework_deadlines set reminder_at = now() - interval '2 hours', reminder_disposition = 'sent', reminder_sent_at = now() - interval '2 hours' where id = $1", [before.id]);
      const sent = await reminder(before.id);
      await setStatus(before.id, "met");
      const { rows: [{ day }] } = await db.query("select incident_date::text as day from public.member_cases where id = $1", [shutOffCaseId]);
      await moveIncident(3);
      await practice();
      await setStatus(before.id, "active");
      expect((await reminder(before.id)).reminder_disposition).toBeNull();
      await undoLast();
      expect(await row(label)).toMatchObject({ status: "met", due_at: before.due_at });
      expect(await reminder(before.id)).toEqual(sent);
      await db.query("update public.member_cases set incident_date = $2::date where id = $1", [shutOffCaseId, day]);
      await setStatus(before.id, "active");
      expect(await reminder(before.id)).toEqual(sent);
    });

    it("undoes an approved extension with the old date's sent mark, and reminds nobody twice when it is approved again (#15633)", async () => {
      await sync("NJ");
      const before = await row(label);
      const mark = () => db.query("update public.casework_deadlines set reminder_disposition = 'sent', reminder_sent_at = now() where id = $1", [before.id]);
      await mark();
      const old = await reminder(before.id);
      const later = new Date(before.due_at.getTime() + 60 * 86_400_000).toISOString();
      const { rows: [asked] } = await asSteward(
        "select (public.casework_request_deadline_extension($1, $2, 'The agency agreed to more time.', $3)).id", [before.id, later, randomUUID()]);
      await practice();
      const approve = () => asSteward("select public.casework_decide_deadline_extension($1, 'approved', null)", [asked.id]);
      await approve();
      expect(await reminder(before.id)).toMatchObject({ reminder_disposition: null, reminder_sent_at: null });
      await mark();
      const sent = await reminder(before.id);
      const { rows: [action] } = await db.query(
        "select id from private.learning_action_journal where actor_user_id = $1 and action_kind = 'casework_extension_decide' order by created_at desc limit 1", [stewardId]);
      await asSteward("select public.undo_my_learning_action($1, 1)", [action.id]);
      expect(await row(label)).toMatchObject({ status: before.status, due_at: before.due_at });
      expect(await reminder(before.id)).toEqual(old);
      await approve();
      expect((await row(label)).due_at.toISOString()).toBe(later);
      expect(await reminder(before.id)).toEqual(sent);
    });

    it("keeps a reminder sent between a change and its undo (#15633)", async () => {
      await sync("NJ");
      const { id } = await row(label);
      await setStatus(id, "met");
      await practice();
      await setStatus(id, "active");
      // As the minute job does it: only the two marks. Undo refuses when the reminder's time itself was changed.
      await db.query("update public.casework_deadlines set reminder_disposition = 'sent', reminder_sent_at = now() where id = $1", [id]);
      const { reminder_sent_at: sentAt } = await reminder(id);
      await undoLast();
      expect((await row(label)).status).toBe("met");
      expect(await reminder(id)).toMatchObject({ reminder_disposition: "sent", reminder_sent_at: sentAt });
    });

    it("undoes a reopening whose check corrected the deadline's own date, and leaves the others corrected (#15830 final, second point)", async () => {
      await sync("NJ");
      const before = await row(label);
      const sibling = "NJ filing window: Fair employment";
      const other = await row(sibling);
      await setStatus(before.id, "met");
      await moveIncident(3);
      await practice();
      await setStatus(before.id, "active");
      expect((await row(label)).due_at).not.toEqual(before.due_at);
      const corrected = await row(sibling);
      expect(corrected.due_at).not.toEqual(other.due_at);
      await undoLast();
      expect(await row(label)).toMatchObject({ status: "met", due_at: before.due_at });
      expect(await row(sibling)).toEqual(corrected);
    });

    it("undoes a reopening the check had waived in between, back to the Steward's own waiver (#15830 final, second point)", async () => {
      await sync("NJ");
      const { id } = await row(label);
      await db.query("update public.casework_deadlines set reminder_at = now() - interval '2 hours', reminder_disposition = 'sent', reminder_sent_at = now() - interval '2 hours' where id = $1", [id]);
      await setStatus(id, "waived");
      await sync("NY");
      await practice();
      await setStatus(id, "active");
      expect((await row(label)).status).toBe("active");
      await undoLast();
      expect((await row(label)).status).toBe("waived");
      expect(await sweep()).toBe(0);
    });

    it("keeps an approved extension through a reopening and the return of its state (#15705)", async () => {
      await sync("NJ");
      const { id } = await row(label);
      const later = await extend(id, 14);
      await sync("NY");
      await setStatus(id, "active");
      const kept = async () => {
        const now = await row(label);
        expect(now.status).toBe("extended");
        expect(now.due_at.toISOString()).toBe(later);
        expect(now.reminder_at).not.toBeNull();
      };
      await kept();
      await sync("NJ");
      await kept();
      expect(await sweep()).toBe(0);
      await setStatus(id, "met");
      await setStatus(id, "active");
      expect(await sweep()).toBe(0);
      await kept();
    });

    it("ends the exemption at the reopening itself, before any sweep (#15705)", async () => {
      await sync("NJ");
      await sync("NY");
      const { id } = await row(label);
      await setStatus(id, "waived");
      await sync("NJ");
      await setStatus(id, "active");
      await sync("NC");
      expect((await row(label)).status).toBe("waived");
      await expectOneState("NC");
    });

    it("opens a window a Steward had waived and wants back after the state changed", async () => {
      await sync("NJ");
      const { id } = await row(label);
      await setStatus(id, "waived");
      await sync("NY");
      await setStatus(id, "active");
      expect((await row(label)).status).toBe("active");
      expect((await row(label)).reminder_at).not.toBeNull();
      expect(await sweep()).toBe(0);
      await sync(null);
      expect(await active("NJ")).toEqual([label]);
      expect(await reasons(id)).toEqual([
        { decision: "waived", reason: null }, { decision: "active", reason: null },
        { decision: "waived", reason: "filing_state_changed" }, { decision: "active", reason: null },
      ]);
    });

    it("leaves the reminder and the date of any other deadline alone", async () => {
      const { rows: [own] } = await db.query(
        `insert into public.casework_deadlines (case_id, organization_id, chapter_id, kind, label, due_at, status, reminder_disposition, created_by)
         select id, organization_id, chapter_id, 'filing', 'Step 1 filing', now() + interval '60 days', 'waived', 'expired', $2 from public.member_cases where id = $1 returning id, due_at`, [shutOffCaseId, stewardId]);
      await setStatus(own.id, "active");
      expect(await marks(own.id)).toEqual({ reminder_at: null, reminder_disposition: "expired" });
      expect(await reasons(own.id)).toEqual([{ decision: "active", reason: null }]);
    });

    it("follows the claim of a case without an incident date, and adds no row to one (#15705)", async () => {
      await db.query("update public.member_cases set incident_date = null where id = $1", [teleworkCaseId]);
      const { rows: [flag] } = await db.query(
        `insert into public.casework_retaliation_flags (organization_id, chapter_id, case_id, source, incident_on, ulp_window_days, status)
         select organization_id, chapter_id, id, 'staff', current_date, 180, 'open' from public.member_cases where id = $1 returning id`, [teleworkCaseId]);
      expect(await sweep()).toBe(0);
      expect(await active("Federal", teleworkCaseId)).toEqual([]);
      await sync(null, teleworkCaseId);
      const scheduled = await active("Federal", teleworkCaseId);
      expect(scheduled).toContain("Federal filing window: Fair employment");
      expect(await sweep()).toBe(0);
      await db.query("update public.casework_retaliation_flags set status = 'dismissed' where id = $1", [flag.id]);
      expect(await sweep()).toBe(scheduled.length);
      expect(await active("Federal", teleworkCaseId)).toEqual([]);
      expect(await sweep()).toBe(0);
      await db.query("update public.casework_retaliation_flags set status = 'open' where id = $1", [flag.id]);
      expect(await sweep()).toBe(scheduled.length);
      expect(await active("Federal", teleworkCaseId)).toEqual(scheduled);
      expect(await sweep()).toBe(0);
    });

    it("lets the owner, and nobody else, clear the saved state", async () => {
      await sync("NJ");
      const saved = async () => (await db.query("select filing_state from private.case_filing_states where case_id = $1", [shutOffCaseId])).rows;
      await asSteward(SYNC, [shutOffCaseId, ""]);
      await sync(null);
      expect(await saved()).toEqual([{ filing_state: "NJ" }]);
      const read = async (state) => (await asMember("select public.get_case_filing_windows($1, $2) as data", [shutOffCaseId, state])).rows[0].data;
      expect(await read(null)).toMatchObject({ state: "NJ", stateSource: "case_selected" });
      const preview = await read("");
      expect(preview).toMatchObject({ state: null, stateSource: null, savedFilingState: "NJ" });
      expect(preview.windows.every((w) => w.jurisdiction === "US")).toBe(true);
      expect(await saved()).toEqual([{ filing_state: "NJ" }]);
      expect(await sync("")).toMatchObject({ state: null, federalOnly: true });
      expect(await saved()).toEqual([]);
      expect(await active("NJ")).toEqual([]);
      expect((await active("Federal")).length).toBeGreaterThan(0);
      expect(await read(null)).toMatchObject({ state: null });
      expect(await sweep()).toBe(0);
      expect(await sync("NJ")).toMatchObject({ state: "NJ" });
      expect((await active("NJ")).length).toBeGreaterThan(0);
    });

    it("reads a deadline's history through the case index", { timeout: 90_000 }, async () => {
      await db.query(
        `insert into public.casework_audit_events (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
         select $1, $2, case when n % 400 = 0 then $3::uuid else $4::uuid end, null, 'deadline_decided', 'deadline', extensions.gen_random_uuid(), '{"decision":"met"}'
         from generate_series(1, 20000) n`, [orgId, chapterId, payCaseId, teleworkCaseId]);
      await db.query("analyze public.casework_audit_events");
      const body = (await db.query("select prosrc from pg_proc where oid = 'private.casework_filing_row_decision(uuid,uuid)'::regprocedure")).rows[0].prosrc;
      const plan = (await db.query(`explain (analyze, buffers, format json) ${body.replaceAll("p_case_id", `'${payCaseId}'::uuid`).replaceAll("p_deadline_id", `'${randomUUID()}'::uuid`)}`)).rows[0]["QUERY PLAN"][0];
      const nodes = [];
      (function walk(node) { nodes.push(node); node.Plans?.forEach(walk); })(plan.Plan);
      const scans = nodes.filter((node) => node["Relation Name"] === "casework_audit_events");
      expect(scans.length).toBeGreaterThan(0);
      for (const scan of scans) expect(scan["Node Type"]).not.toBe("Seq Scan");
      expect(nodes.some((node) => node["Index Name"] === "casework_audit_events_case_created_idx")).toBe(true);
      expect(plan.Plan["Shared Hit Blocks"] + plan.Plan["Shared Read Blocks"]).toBeLessThan(200);
      for (const name of ["private.casework_sync_wage_filing_deadlines_sweep(integer)", "private.casework_upsert_wage_filing_deadlines_for_case(uuid,text,boolean,uuid)"]) {
        const { rows: [fn] } = await db.query("select prosrc from pg_proc where oid = $1::regprocedure", [name]);
        expect(fn.prosrc, name).not.toMatch(/from public\.casework_audit_events/);
      }
    });
  });

  it("returns federal + state windows once released, preserves null/not_verified, and delivers generic reminders via casework_sweep_deadline_reminders", async () => {
    // Release the switch inside this rolled-back proof transaction only.
    await db.query("update public.platform_setting_definitions set release_at = null where key = 'features.cases.wage_claim_deadlines'");

    // 1. Unknown member state -> returns Federal windows + state: null (for state picker)
    const { rows: [unknownState] } = await asMember("select public.get_case_filing_windows($1, null) as data", [payCaseId]);
    expect(unknownState.data.enabled).toBe(true);
    expect(unknownState.data.applicable).toBe(true);
    expect(unknownState.data.state).toBeNull();
    expect(unknownState.data.windows.every((w) => w.jurisdiction === "US")).toBe(true);
    expect(unknownState.data.windows.map((w) => w.ruleKind)).toEqual(["wage_agency", "wage_court"]);

    // 2. Selected state CA on Account shut off -> Federal + CA, with CA fair_employment period null/not_verified
    //    and federal EEOC fair_employment marked deferral_agency (not willful).
    const { rows: [caShutOff] } = await asMember("select public.get_case_filing_windows($1, 'CA') as data", [shutOffCaseId]);
    expect(caShutOff.data.state).toBe("CA");
    expect(caShutOff.data.stateSource).toBe("selected");
    const caFe = caShutOff.data.windows.find((w) => w.jurisdiction === "CA" && w.ruleKind === "fair_employment");
    expect(caFe.periodValue).toBeNull();
    expect(caFe.deadline).toBeNull();
    expect(caFe.verificationStatus).toBe("not_verified");
    expect(caFe.provenance.provenance_id).toMatch(/^prov-[0-9a-f]{64}$/);
    const usFe = caShutOff.data.windows.find((w) => w.jurisdiction === "US" && w.ruleKind === "fair_employment");
    expect(usFe.extendedPeriodValue).toBe(300);
    expect(usFe.extendedPeriodKind).toBe("deferral_agency");

    // Zero authored/unfetched rows are stored as verified.
    const { rows: [badAuthored] } = await db.query(
      `select count(*)::int as n from private.reference_filing_windows
       where provenance -> 'capture' ->> 'method' = 'authored' and verification_status = 'verified'`,
    );
    expect(badAuthored.n).toBe(0);

    // 3. Unrelated case type (Telework) -> applicable: false, no windows
    const { rows: [telework] } = await asMember("select public.get_case_filing_windows($1, 'CA') as data", [teleworkCaseId]);
    expect(telework.data.applicable).toBe(false);
    expect(telework.data.windows).toEqual([]);

    // 4. Shared wage log entry helper RPC
    const { rows: [logWin] } = await asMember("select public.get_filing_windows_for_kind('pay_offer', '2026-12-01'::date, 'NY') as data");
    expect(logWin.data.enabled).toBe(true);
    expect(logWin.data.windows.some((w) => w.jurisdiction === "NY" && w.ruleKind === "wage_agency" && w.deadline === "2029-12-01")).toBe(true);

    // 5. Privacy: consented member civic address resolves for the member ONLY —
    //    never returned to staff readers and never persisted into casework_deadlines labels by sweep/sync.
    await db.query(
      `insert into public.civic_member_addresses (user_id, full_name, line1, city, state, postal_code, consent_version)
       values ($1, 'Proof Member', '100 Main St', 'Boston', 'MA', '02109', 'v1')`,
      [memberId],
    );
    const { rows: [maAuto] } = await asMember("select public.get_case_filing_windows($1, null) as data", [payCaseId]);
    expect(maAuto.data.state).toBe("MA");
    expect(maAuto.data.stateSource).toBe("member_address");

    const { rows: [staffView] } = await asSteward("select public.get_case_filing_windows($1, null) as data", [payCaseId]);
    expect(staffView.data.enabled).toBe(true);
    expect(staffView.data.state).toBeNull();
    expect(staffView.data.stateSource).toBeNull();
    expect(staffView.data.windows.every((w) => w.jurisdiction === "US")).toBe(true);

    // Unassigned chapter steward can read (without seeing home state) but cannot sync deadlines.
    const { rows: [roStaffView] } = await asReadOnlySteward("select public.get_case_filing_windows($1, null) as data", [payCaseId]);
    expect(roStaffView.data.state).toBeNull();
    await expect(asReadOnlySteward("select public.casework_sync_case_filing_deadlines($1, 'TX')", [payCaseId]))
      .rejects.toMatchObject({ code: "P0002" });

    // 6. Minute sweep seeds Federal (never private MA home address), skips cases without incident_date.
    const { rows: [sweep1] } = await db.query("select private.casework_sync_wage_filing_deadlines_sweep(200) as n");
    expect(sweep1.n).toBeGreaterThanOrEqual(2);
    const { rows: payDeadlinesAfterSweep } = await db.query(
      "select label, due_at, reminder_at from public.casework_deadlines where case_id = $1 and kind = 'filing' order by label",
      [payCaseId],
    );
    expect(payDeadlinesAfterSweep.every((d) => d.label.startsWith("Federal filing window:"))).toBe(true);
    expect(payDeadlinesAfterSweep.some((d) => d.label.startsWith("MA filing window:"))).toBe(false);

    const { rows: noIncidentDeadlines } = await db.query(
      "select id from public.casework_deadlines where case_id = $1 and kind = 'filing'",
      [noIncidentCaseId],
    );
    expect(noIncidentDeadlines).toHaveLength(0);

    // 7. Recomputing due_at/reminder_at when incident_date moves earlier.
    const beforeDue = payDeadlinesAfterSweep.find((d) => d.label === "Federal filing window: Unpaid wages (agency)").due_at;
    const earlierIncident = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
    await db.query("update public.member_cases set incident_date = $2::date where id = $1", [payCaseId, earlierIncident]);

    const { rows: [resynced] } = await asMember("select public.casework_sync_case_filing_deadlines($1, null) as data", [payCaseId]);
    expect(resynced.data.created).toBeGreaterThanOrEqual(2);
    expect(resynced.data.federalOnly).toBe(true);
    expect(resynced.data.state).toBeNull();
    const { rows: [afterRow] } = await db.query(
      "select due_at, reminder_at, reminder_disposition from public.casework_deadlines where case_id = $1 and kind = 'filing' and label = 'Federal filing window: Unpaid wages (agency)'",
      [payCaseId],
    );
    expect(new Date(afterRow.due_at).getTime()).toBeLessThan(new Date(beforeDue).getTime());
    expect(afterRow.reminder_disposition).toBeNull();

    // 7b. Address-sourced MA schedule saves MA rows ONLY when the owner explicitly passes 'MA'.
    //     Staff calling sync with null never derives MA from civic_member_addresses, and saved state lives
    //     in private.case_filing_states (unreadable by staff; never returned in staff get_case_filing_windows).
    const { rows: [staffNullSync] } = await asSteward("select public.casework_sync_case_filing_deadlines($1, null) as data", [payCaseId]);
    expect(staffNullSync.data.federalOnly).toBe(true);
    expect(staffNullSync.data.state).toBeNull();
    const { rows: maRowsBeforeOwner } = await db.query(
      "select label from public.casework_deadlines where case_id = $1 and kind = 'filing' and label like 'MA filing window:%'",
      [payCaseId],
    );
    expect(maRowsBeforeOwner).toHaveLength(0);

    const { rows: [ownerMaSync] } = await asMember("select public.casework_sync_case_filing_deadlines($1, 'MA') as data", [payCaseId]);
    expect(ownerMaSync.data.federalOnly).toBe(false);
    expect(ownerMaSync.data.state).toBe("MA");
    expect(ownerMaSync.data.created).toBeGreaterThanOrEqual(1);
    const { rows: maRowsAfterOwner } = await db.query(
      "select label from public.casework_deadlines where case_id = $1 and kind = 'filing' and label like 'MA filing window:%'",
      [payCaseId],
    );
    expect(maRowsAfterOwner.length).toBeGreaterThanOrEqual(1);

    // Privacy: private.case_filing_states has no client grant; staff never receive savedFilingState.
    await expect(asSteward("select count(*) from private.case_filing_states")).rejects.toMatchObject({ code: "42501" });
    await expect(asMember("select count(*) from private.case_filing_states")).rejects.toMatchObject({ code: "42501" });
    const { rows: [ownerSavedView] } = await asMember("select public.get_case_filing_windows($1, null) as data", [payCaseId]);
    expect(ownerSavedView.data.state).toBe("MA");
    expect(ownerSavedView.data.stateSource).toBe("case_selected");
    expect(ownerSavedView.data.savedFilingState).toBe("MA");
    const { rows: [staffSavedView] } = await asSteward("select public.get_case_filing_windows($1, null) as data", [payCaseId]);
    expect(staffSavedView.data.state).toBeNull();
    expect(staffSavedView.data.stateSource).toBeNull();
    expect(staffSavedView.data.savedFilingState).toBeNull();

    // Staff (assigned steward and org officer) calling casework_sync_case_filing_deadlines
    // with p_state always receive state: null, federalOnly derived strictly from org jurisdiction,
    // and never write or overwrite private.case_filing_states or waive/create state rows for p_state.
    const { rows: [stewardSyncAttempt] } = await asSteward(
      "select public.casework_sync_case_filing_deadlines($1, 'TX') as data",
      [payCaseId],
    );
    expect(stewardSyncAttempt.data.state).toBeNull();
    expect(stewardSyncAttempt.data.federalOnly).toBe(true);
    // An organization officer who does not work the case changes none of its deadlines (#16125).
    await expect(asOfficer(
      "select public.casework_sync_case_filing_deadlines($1, 'CA') as data",
      [payCaseId],
    )).rejects.toMatchObject({ code: "P0002", message: "case not found" });
    const { rows: [stillMaAfterStaff] } = await db.query(
      "select filing_state from private.case_filing_states where case_id = $1",
      [payCaseId],
    );
    expect(stillMaAfterStaff.filing_state).toBe("MA");
    const { rows: bogusStaffRows } = await db.query(
      "select label from public.casework_deadlines where case_id = $1 and kind = 'filing' and (label like 'TX filing window:%' or label like 'CA filing window:%')",
      [payCaseId],
    );
    expect(bogusStaffRows).toHaveLength(0);

    // Even when an organization has a workplace jurisdiction, staff calls still return state: null
    // and derive federalOnly (false) solely from the organization jurisdiction without altering MA.
    await db.query("savepoint org_jurisdiction_staff_sync");
    await db.query(
      "insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, 'limits.casework.ulp_jurisdiction', '\"OR\"'::jsonb) on conflict (organization_id, setting_key) do update set value = excluded.value",
      [orgId],
    );
    const { rows: [stewardWithOrgState] } = await asSteward(
      "select public.casework_sync_case_filing_deadlines($1, 'TX') as data",
      [payCaseId],
    );
    expect(stewardWithOrgState.data.state).toBeNull();
    expect(stewardWithOrgState.data.federalOnly).toBe(false);
    await expect(asOfficer("select public.casework_sync_case_filing_deadlines($1, 'CA') as data", [payCaseId]))
      .rejects.toMatchObject({ code: "P0002", message: "case not found" });
    const { rows: [stillMaWithOrgState] } = await db.query(
      "select filing_state from private.case_filing_states where case_id = $1",
      [payCaseId],
    );
    expect(stillMaWithOrgState.filing_state).toBe("MA");
    // #15384 (#35): staff syncs compute rows from the
    // member's saved state, so no organization-jurisdiction (OR) rows sit beside
    // the member's MA rows, and the MA rows stay active.
    const { rows: orgStateRows } = await db.query(
      "select label from public.casework_deadlines where case_id = $1 and kind = 'filing' and status = 'active' and label like 'OR filing window:%'",
      [payCaseId],
    );
    expect(orgStateRows).toHaveLength(0);
    const { rows: maActiveAfterStaff } = await db.query(
      "select label from public.casework_deadlines where case_id = $1 and kind = 'filing' and status = 'active' and label like 'MA filing window:%'",
      [payCaseId],
    );
    expect(maActiveAfterStaff.length).toBeGreaterThanOrEqual(1);
    // A row a staff sync added before the repair is retired (with an audit
    // reason) by the next sync; a Steward's own filing deadline is untouched.
    const { rows: [{ owner_id: payOwnerId, chapter_id: payChapterId }] } = await db.query(
      "select user_id as owner_id, chapter_id from public.member_cases where id = $1",
      [payCaseId],
    );
    const { rows: [staleRow] } = await db.query(
      `insert into public.casework_deadlines (case_id, organization_id, chapter_id, kind, label, due_at, reminder_at, created_by)
       values ($1, $2, $3, 'filing', 'OR filing window: Unpaid wages (agency)', now() + interval '200 days', now() + interval '170 days', $4)
       returning id`,
      [payCaseId, orgId, payChapterId, payOwnerId],
    );
    const { rows: [stewardOwnRow] } = await db.query(
      `insert into public.casework_deadlines (case_id, organization_id, chapter_id, kind, label, due_at, reminder_at, created_by)
       values ($1, $2, $3, 'filing', 'OR filing window: Unpaid wages (agency)', now() + interval '210 days', now() + interval '180 days', $4)
       returning id`,
      [payCaseId, orgId, payChapterId, stewardId],
    );
    await asSteward("select public.casework_sync_case_filing_deadlines($1, null) as data", [payCaseId]);
    const { rows: [staleAfter] } = await db.query("select status, reminder_at from public.casework_deadlines where id = $1", [staleRow.id]);
    expect(staleAfter).toEqual({ status: "waived", reminder_at: null });
    const { rows: [staleAudit] } = await db.query(
      "select metadata from public.casework_audit_events where entity_id = $1 and event_type = 'deadline_decided' order by id desc limit 1",
      [staleRow.id],
    );
    expect(staleAudit.metadata).toMatchObject({ decision: "waived", reason: "filing_state_changed" });
    // #15420: a Steward who sets that row active again keeps it active;
    // neither the minute sweep nor another sync waives it a second time.
    await db.query("update public.casework_deadlines set status = 'active' where id = $1", [staleRow.id]);
    await db.query(
      `insert into public.casework_audit_events (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
       values ($1, $2, $3, $4, 'deadline_decided', 'deadline', $5, '{"decision":"active"}'::jsonb)`,
      [orgId, payChapterId, payCaseId, stewardId, staleRow.id],
    );
    await db.query("select private.casework_sync_wage_filing_deadlines_sweep(200)");
    await asSteward("select public.casework_sync_case_filing_deadlines($1, null) as data", [payCaseId]);
    const { rows: [stewardKept] } = await db.query("select status from public.casework_deadlines where id = $1", [staleRow.id]);
    expect(stewardKept.status).toBe("active");
    const { rows: [stewardOwnAfter] } = await db.query("select status from public.casework_deadlines where id = $1", [stewardOwnRow.id]);
    expect(stewardOwnAfter.status).toBe("active");
    await db.query("rollback to savepoint org_jurisdiction_staff_sync");
    await db.query("release savepoint org_jurisdiction_staff_sync");

    // #15420: when the organization's jurisdiction is removed and then
    // restored, the minute sweep waives that state's rows and later restores
    // them (no member choice involved). An active row for a window that
    // is no longer verified (Nebraska labor retaliation) is retired.
    await db.query("savepoint org_jurisdiction_toggle");
    const activeLabels = async (prefix) => (await db.query(
      "select label, reminder_at from public.casework_deadlines where case_id = $1 and kind = 'filing' and status = 'active' and label like $2",
      [payCaseId, `${prefix} filing window:%`],
    )).rows;
    const setOrgState = (code) => (code
      ? db.query(
        "insert into public.organization_setting_values (organization_id, setting_key, value) values ($1, 'limits.casework.ulp_jurisdiction', to_jsonb($2::text)) on conflict (organization_id, setting_key) do update set value = excluded.value",
        [orgId, code],
      )
      : db.query("delete from public.organization_setting_values where organization_id = $1 and setting_key = 'limits.casework.ulp_jurisdiction'", [orgId]));
    const sweep = () => db.query("select private.casework_sync_wage_filing_deadlines_sweep(200)");
    await db.query("delete from private.case_filing_states where case_id = $1", [payCaseId]);
    await db.query("update public.member_cases set incident_date = coalesce(incident_date, current_date - 10) where id = $1", [payCaseId]);
    await setOrgState("OR");
    await sweep();
    expect((await activeLabels("OR")).length).toBeGreaterThanOrEqual(1);
    expect(await activeLabels("MA")).toHaveLength(0);
    await setOrgState(null);
    await sweep();
    expect(await activeLabels("OR")).toHaveLength(0);
    await setOrgState("OR");
    await sweep();
    const restored = await activeLabels("OR");
    expect(restored.length).toBeGreaterThanOrEqual(1);
    expect(restored.every((row) => row.reminder_at !== null)).toBe(true);
    const { rows: [{ owner_id: neOwnerId, chapter_id: neChapterId }] } = await db.query(
      "select user_id as owner_id, chapter_id from public.member_cases where id = $1",
      [payCaseId],
    );
    await db.query(
      "insert into private.case_filing_states (case_id, user_id, filing_state, updated_at) values ($1, $2, 'NE', now())",
      [payCaseId, neOwnerId],
    );
    const { rows: [neRow] } = await db.query(
      `insert into public.casework_deadlines (case_id, organization_id, chapter_id, kind, label, due_at, reminder_at, created_by)
       values ($1, $2, $3, 'filing', 'NE filing window: Labor retaliation', now() + interval '3 years', now() + interval '1 year', $4)
       returning id`,
      [payCaseId, orgId, neChapterId, neOwnerId],
    );
    await sweep();
    const { rows: [neAfter] } = await db.query("select status from public.casework_deadlines where id = $1", [neRow.id]);
    expect(neAfter.status).toBe("waived");
    const { rows: [neAudit] } = await db.query(
      "select metadata from public.casework_audit_events where entity_id = $1 and event_type = 'deadline_decided' order by id desc limit 1",
      [neRow.id],
    );
    expect(neAudit.metadata).toMatchObject({ decision: "waived", reason: "reference_window_withdrawn" });
    expect(await activeLabels("OR")).toHaveLength(0);
    await db.query("rollback to savepoint org_jurisdiction_toggle");
    await db.query("release savepoint org_jurisdiction_toggle");

    // 7c. State switch & restore NJ -> NY -> NJ plus sweep recompute on incident_date change.
    const { rows: [njSync1] } = await asMember("select public.casework_sync_case_filing_deadlines($1, 'NJ') as data", [shutOffCaseId]);
    expect(njSync1.data.state).toBe("NJ");
    expect(njSync1.data.created).toBeGreaterThanOrEqual(1);
    const { rows: njActive1 } = await db.query(
      "select label, status from public.casework_deadlines where case_id = $1 and kind = 'filing' and label like 'NJ filing window:%'",
      [shutOffCaseId],
    );
    expect(njActive1.length).toBeGreaterThanOrEqual(1);
    expect(njActive1.every((r) => r.status === "active")).toBe(true);

    // Switch to NY -> NJ rows waived, NY rows active.
    const { rows: [nySync] } = await asMember("select public.casework_sync_case_filing_deadlines($1, 'NY') as data", [shutOffCaseId]);
    expect(nySync.data.state).toBe("NY");
    const { rows: njWaived } = await db.query(
      "select label, status from public.casework_deadlines where case_id = $1 and kind = 'filing' and label like 'NJ filing window:%'",
      [shutOffCaseId],
    );
    expect(njWaived.every((r) => r.status === "waived")).toBe(true);
    const { rows: nyActive } = await db.query(
      "select label, status from public.casework_deadlines where case_id = $1 and kind = 'filing' and label like 'NY filing window:%'",
      [shutOffCaseId],
    );
    expect(nyActive.length).toBeGreaterThanOrEqual(1);
    expect(nyActive.every((r) => r.status === "active")).toBe(true);

    // Switch BACK to NJ -> NY rows waived, NJ rows restored to active with non-null reminder_at!
    const { rows: [njRestore] } = await asMember("select public.casework_sync_case_filing_deadlines($1, 'NJ') as data", [shutOffCaseId]);
    expect(njRestore.data.state).toBe("NJ");
    expect(njRestore.data.created).toBeGreaterThanOrEqual(1);
    const { rows: njRestoredRows } = await db.query(
      "select label, status, reminder_at, reminder_disposition from public.casework_deadlines where case_id = $1 and kind = 'filing' and label like 'NJ filing window:%'",
      [shutOffCaseId],
    );
    expect(njRestoredRows.length).toBeGreaterThanOrEqual(1);
    expect(njRestoredRows.every((r) => r.status === "active" && r.reminder_at !== null && r.reminder_disposition === null)).toBe(true);

    // #15384: a Steward's own waiver stands
    // when the member switches state away and back; only rows the sync waived
    // for a state change are restored.
    const { rows: [stewardWaived] } = await db.query(
      `with picked as (
         select id from public.casework_deadlines
         where case_id = $1 and kind = 'filing' and status = 'active' and label like 'NJ filing window:%'
         order by label limit 1
       ), waived as (
         update public.casework_deadlines d set status = 'waived', reminder_at = null
         from picked where d.id = picked.id
         returning d.id, d.organization_id, d.chapter_id, d.case_id
       )
       insert into public.casework_audit_events (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
       select organization_id, chapter_id, case_id, $2, 'deadline_decided', 'deadline', id, '{"decision":"waived","reason":"steward_decision"}'::jsonb
       from waived
       returning entity_id as id`,
      [shutOffCaseId, stewardId],
    );
    await asMember("select public.casework_sync_case_filing_deadlines($1, 'NY') as data", [shutOffCaseId]);
    await asMember("select public.casework_sync_case_filing_deadlines($1, 'NJ') as data", [shutOffCaseId]);
    const { rows: [stewardWaivedAfter] } = await db.query("select status from public.casework_deadlines where id = $1", [stewardWaived.id]);
    expect(stewardWaivedAfter.status).toBe("waived");
    const { rows: njOthers } = await db.query(
      "select status from public.casework_deadlines where case_id = $1 and kind = 'filing' and label like 'NJ filing window:%' and id <> $2",
      [shutOffCaseId, stewardWaived.id],
    );
    expect(njOthers.every((r) => r.status === "active")).toBe(true);

    // Switch to NC, verify private.case_filing_states + export + sweep recompute on incident_date change.
    const { rows: [ncSync] } = await asMember("select public.casework_sync_case_filing_deadlines($1, 'NC') as data", [shutOffCaseId]);
    expect(ncSync.data.state).toBe("NC");
    expect(ncSync.data.federalOnly).toBe(false);
    const { rows: [ncCaseRow] } = await db.query("select filing_state from private.case_filing_states where case_id = $1", [shutOffCaseId]);
    expect(ncCaseRow.filing_state).toBe("NC");

    const { rows: [ncBefore] } = await db.query(
      "select due_at, reminder_at from public.casework_deadlines where case_id = $1 and kind = 'filing' and label = 'NC filing window: Labor retaliation'",
      [shutOffCaseId],
    );
    expect(ncBefore).toBeTruthy();

    // Move incident_date 30 days earlier and run the minute sweep (p_state = null).
    const earlierNcIncident = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
    await db.query("update public.member_cases set incident_date = $2::date where id = $1", [shutOffCaseId, earlierNcIncident]);
    const { rows: [ncSweep] } = await db.query("select private.casework_sync_wage_filing_deadlines_sweep(200) as n");
    expect(ncSweep.n).toBeGreaterThanOrEqual(1);
    const { rows: [ncAfter] } = await db.query(
      "select due_at, reminder_at, reminder_disposition from public.casework_deadlines where case_id = $1 and kind = 'filing' and label = 'NC filing window: Labor retaliation'",
      [shutOffCaseId],
    );
    expect(new Date(ncAfter.due_at).getTime()).toBeLessThan(new Date(ncBefore.due_at).getTime());
    expect(new Date(ncAfter.reminder_at).getTime()).toBeLessThan(new Date(ncBefore.reminder_at).getTime());
    expect(ncAfter.reminder_disposition).toBeNull();

    // Export covers persisted case_filing_states for the member.
    const { rows: [exported] } = await asMember("select public.get_member_data_export() as data");
    expect(exported.data.additionalDomains.case_filing_states).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ case_id: payCaseId, filing_state: "MA" }),
        expect.objectContaining({ case_id: shutOffCaseId, filing_state: "NC" }),
      ]),
    );

    // 7d. Moving incident_date far enough back that an active deadline is now in the past
    //     updates due_at and expires its reminder instead of leaving a stale future date.
    const oldIncident = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    await db.query("update public.member_cases set incident_date = $2::date where id = $1", [shutOffCaseId, oldIncident]);
    const { rows: [pastSweep] } = await db.query("select private.casework_sync_wage_filing_deadlines_sweep(200) as n");
    expect(pastSweep.n).toBeGreaterThanOrEqual(1);
    const { rows: [ncPast] } = await db.query(
      "select due_at, reminder_at, reminder_disposition from public.casework_deadlines where case_id = $1 and kind = 'filing' and label = 'NC filing window: Labor retaliation'",
      [shutOffCaseId],
    );
    expect(new Date(ncPast.due_at).getTime()).toBeLessThan(Date.now());
    expect(ncPast.reminder_at).toBeNull();
    expect(ncPast.reminder_disposition).toBe("expired");

    // Idempotent once up to date.
    const { rows: [synced2] } = await asMember("select public.casework_sync_case_filing_deadlines($1, null) as data", [payCaseId]);
    expect(synced2.data.created).toBe(0);

    // Audit event recorded for interactive sync.
    const { rows: auditRows } = await db.query(
      "select event_type, actor_user_id from public.casework_audit_events where case_id = $1 and entity_type = 'deadline'",
      [payCaseId],
    );
    expect(auditRows.some((r) => r.actor_user_id === memberId && (r.event_type === "reminder_changed" || r.event_type === "deadline_created"))).toBe(true);

    // 8. Move one scheduled reminder_at into the past (1 minute ago) so the existing sweep delivers generic notice
    await db.query(
      `update public.casework_deadlines
          set reminder_at = now() - interval '1 minute'
        where case_id = $1 and kind = 'filing' and label = 'Federal filing window: Unpaid wages (agency)'`,
      [payCaseId],
    );
    const { rows: [sweptCount] } = await db.query("select private.casework_sweep_deadline_reminders(200) as n");
    expect(sweptCount.n).toBeGreaterThanOrEqual(1);

    const { rows: notices } = await db.query(
      "select title, body, kind from public.member_notifications where user_id = $1 and kind = 'deadlines'",
      [memberId],
    );
    expect(notices.length).toBeGreaterThanOrEqual(1);
    for (const n of notices) {
      expect(n.title).toBe("An issue deadline reminder is due");
      // Strictly generic — no case title, no case reference, no employer name
      expect(`${n.title} ${n.body}`).not.toContain("Unpaid overtime");
      expect(`${n.title} ${n.body}`).not.toContain("WAGE-PROOF-1");
    }
  });
});
