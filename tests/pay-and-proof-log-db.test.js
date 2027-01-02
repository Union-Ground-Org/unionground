// @vitest-environment node
// REQ-UG-RECORD-IT-NOW-EVIDENCE-LOG-20261214 (#14375).
// Offline migration invariants + live disposable DB proof for the member-private
// Pay and proof evidence log: held switch, immutable server timestamp, structured
// pay-offer fields, private-by-default RLS, covering-steward-only sharing,
// case attachment (existing & new), sealed file lifecycle, orphan-sweep safety,
// and member data export.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { loadMigrationSql, stripComments } from "./helpers/migration.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const sql = loadMigrationSql("fight_exploitation_rights_and_casework");
const code = stripComments(sql).replace(/\s+/g, " ");

describe("fight_exploitation_rights_and_casework migration (offline)", () => {
  it("creates the held switch, private tables, RLS policies, case-graph locks and export rows", () => {
    expect(code.trimStart().startsWith("begin;")).toBe(true);
    expect(code.trimEnd().endsWith("commit;")).toBe(true);
    expect(code).toContain("'features.rights.pay_and_proof_log'");
    expect(code).toContain("'infinity'");
    expect(code).toContain("create table public.member_evidence_log_entries");
    expect(code).toContain("create table public.member_evidence_log_files");
    expect(code).toContain("create table public.sensitive_evidence_log_chunks");
    expect(code).toContain("create policy mfa_assurance on public.member_evidence_log_entries");
    expect(code).toContain("create policy mfa_assurance on public.member_evidence_log_files");
    expect(code).toContain("create policy member_pin_step_up on public.member_evidence_log_entries");
    expect(code).toContain("public.staff_can_see_user(user_id, 'steward')");
    expect(code).toContain("insert into private.account_lifecycle_manifest");
    expect(code).toContain("private.account_lifecycle_export_member_evidence_log_entries");
    expect(code).toContain("private.account_lifecycle_export_member_evidence_log_files");
    expect(code).not.toContain("America/New_York");
  });
});

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("fight_exploitation_rights_and_casework on a disposable database", () => {
  let c;
  beforeAll(async () => {
    c = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      application_name: "pay-and-proof-log-proof",
    });
    await c.connect();
  });
  afterAll(async () => {
    await c?.end();
  });

  const q = async (text, values = []) => (await c.query(text, values)).rows;

  async function asUser(user, text, values = [], { aal = "aal2" } = {}) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
        role: "authenticated",
        sub: user.id,
        session_id: user.session,
        aal,
      })]);
      await c.query("set local role authenticated");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }

  async function asService(text, values = []) {
    await c.query("savepoint call");
    try {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
      await c.query("set local role service_role");
      const rows = (await c.query(text, values)).rows;
      await c.query("reset role");
      await c.query("release savepoint call");
      return { ok: true, rows };
    } catch (error) {
      await c.query("rollback to savepoint call");
      await c.query("release savepoint call");
      return { ok: false, code: error.code, message: error.message };
    }
  }

  async function seedOrgAndUsers() {
    const suffix = randomUUID().slice(0, 8);
    const orgId = randomUUID();
    const chapterA = `ch-a-${suffix}`;
    const chapterB = `ch-b-${suffix}`;
    await q("insert into public.organizations(id, name, slug, status) values ($1, $2, $3, 'active')", [
      orgId, `Proof Org ${suffix}`, `proof-org-${suffix}`,
    ]);
    await q("insert into public.chapters(id, organization_id, name, slug, order_index) values ($1, $2, $3, $4, 1), ($5, $2, $6, $7, 2)", [
      chapterA, orgId, `Chapter A ${suffix}`, `ca-${suffix}`,
      chapterB, `Chapter B ${suffix}`, `cb-${suffix}`,
    ]);

    const existingA = (await q("select id from private.chapter_units where chapter_id = $1 order by is_default desc, id limit 1", [chapterA]))[0]?.id;
    const unitA1 = existingA ?? (await q(
      "insert into private.chapter_units(organization_id, chapter_id, name, is_default) values ($1, $2, $3, true) returning id",
      [orgId, chapterA, `Unit A1 ${suffix}`],
    ))[0].id;
    const unitA2 = (await q(
      "insert into private.chapter_units(organization_id, chapter_id, name, is_default) values ($1, $2, $3, false) returning id",
      [orgId, chapterA, `Unit A2 ${suffix}`],
    ))[0].id;
    const existingB = (await q("select id from private.chapter_units where chapter_id = $1 order by is_default desc, id limit 1", [chapterB]))[0]?.id;
    const unitB1 = existingB ?? (await q(
      "insert into private.chapter_units(organization_id, chapter_id, name, is_default) values ($1, $2, $3, true) returning id",
      [orgId, chapterB, `Unit B1 ${suffix}`],
    ))[0].id;

    async function makeUser(chapter, unitId, role = null) {
      const user = { id: randomUUID(), session: randomUUID(), orgId, chapter, unitId };
      await q("insert into auth.users(id, email) values ($1, $2)", [user.id, `${user.id}@example.invalid`]);
      await q("insert into public.organization_memberships(organization_id, user_id, status) values ($1, $2, 'active')", [orgId, user.id]);
      await q("insert into public.member_chapter_memberships(user_id, chapter_id, status) values ($1, $2, 'active')", [user.id, chapter]);
      await q("insert into private.chapter_unit_members(user_id, chapter_id, unit_id) values ($1, $2, $3)", [user.id, chapter, unitId]);
      await q("insert into auth.sessions(id, user_id, aal, created_at, updated_at) values ($1, $2, 'aal2', now(), now())", [user.session, user.id]);
      await q("insert into auth.mfa_factors(id, user_id, factor_type, status, created_at, updated_at) values ($1, $2, 'totp', 'verified', now(), now())", [randomUUID(), user.id]);
      await q("update public.member_profiles set chapter_id = $2, full_name = $3 where id = $1", [
        user.id, chapter, `User ${user.id.slice(0, 6)}`,
      ]);
      if (role) {
        await q("insert into public.member_roles(user_id, role, chapter_id) values ($1, $2, $3)", [user.id, role, chapter]);
        await q("insert into public.member_role_chapters(user_id, role, chapter_id) values ($1, $2, $3)", [user.id, role, chapter]);
        if (role === "steward") {
          await scopeFixtureSteward(c, user.id, chapter, unitId);
        }
      }
      return user;
    }

    const member = await makeUser(chapterA, unitA1);
    const otherMember = await makeUser(chapterA, unitA1);
    const stewardA1 = await makeUser(chapterA, unitA1, "steward");
    const stewardA2 = await makeUser(chapterA, unitA2, "steward");
    const stewardB = await makeUser(chapterB, unitB1, "steward");
    const coordinatorA = await makeUser(chapterA, unitA1, "coordinator");
    return { orgId, chapterA, chapterB, unitA1, unitA2, member, otherMember, stewardA1, stewardA2, stewardB, coordinatorA, makeUser };
  }

  it("audits only complete, owner-only packs after both switches are released", async () => {
    await c.query("begin");
    try {
      const { member, otherMember, stewardA1 } = await seedOrgAndUsers();
      const release = key => q("update public.platform_setting_definitions set release_at = null where key = $1", [key]);
      const rpc = "select public.export_my_evidence_pack($1::uuid[], $2::uuid[]) v";
      const pack = (user, ids, files = []) => asUser(user, rpc, [ids, files]);
      const audit = () => q(`select record_count from private.member_account_lifecycle_audit
        where event_type = 'evidence_pack_generated' and subject_hash = private.member_lifecycle_subject_hash($1)`, [member.id]);
      await release("features.rights.pay_and_proof_log");
      const create = async user => (await asUser(user, "select public.create_member_evidence_log_entry('other', 'Proof') v")).rows[0].v.id;
      const id = await create(member);
      const other = await create(otherMember);
      expect(await pack(member, [id])).toMatchObject({ code: "42501" });
      await release("features.rights.evidence_pack");
      expect((await asUser(member, "select public.set_member_evidence_log_share($1, true)", [id])).ok).toBe(true);
      expect(await pack(stewardA1, [id])).toMatchObject({ code: "42501" });
      expect(await pack(member, [id, other])).toMatchObject({ code: "42501" });
      expect(await pack(member, [id], [randomUUID()])).toMatchObject({ code: "42501" });
      expect(await asUser(member, rpc, [[id], []], { aal: "aal1" })).toMatchObject({ code: "42501" });
      for (const ids of [[], [id, id], [null], Array.from({ length: 101 }, () => randomUUID())]) {
        expect(await pack(member, ids)).toMatchObject({ code: "22023" });
      }
      expect(await audit()).toEqual([]);
      const result = await pack(member, [id]);
      expect(result.ok, result.message).toBe(true);
      expect(result.rows[0].v.entries).toMatchObject([{ id, title: "Proof", files: [] }]);
      expect(result.rows[0].v.entries[0]).not.toHaveProperty("attachedCase");
      expect(result.rows[0].v.maker).toBe(`User ${member.id.slice(0, 6)}`);
      await asUser(member, "select public.archive_member_evidence_log_entry($1)", [id]);
      expect(await pack(member, [id])).toMatchObject({ code: "42501" });
      await q("update public.platform_setting_definitions set release_at = 'infinity' where key = 'features.rights.pay_and_proof_log'");
      expect(await pack(otherMember, [other])).toMatchObject({ code: "42501" });
      expect(await audit()).toEqual([{ record_count: 1 }]);
    } finally {
      await c.query("rollback");
    }
  });
  it.each([
    ["the file itself", "select public.request_member_evidence_log_file_removal($1) v", (file) => file],
    ["its entry", "select public.archive_member_evidence_log_entry($1) v", (_file, entry) => entry],
  ])("leaves its owner a receipt when the sweep finishes removing a file through %s, and repeats the answer (#15633 item 12)", async (_name, removal, target) => {
    await c.query("begin");
    try {
      const { member, otherMember, stewardA1 } = await seedOrgAndUsers();
      await q("update public.platform_setting_definitions set release_at = null where key = 'features.rights.pay_and_proof_log'");
      const entry = (await asUser(member, "select public.create_member_evidence_log_entry('other', 'Proof') v")).rows[0].v.id;
      const begun = await asUser(member, "select public.begin_member_evidence_log_file_upload($1, 'offer.png', 'image/png', 1024) v", [entry]);
      expect(begun.ok, begun.message).toBe(true);
      const { id, objectName } = begun.rows[0].v;
      await q("insert into storage.objects (bucket_id, name, owner, version, metadata, created_at) values ('case-files', $1, $2, $3, '{\"size\":1024,\"mimetype\":\"image/png\"}'::jsonb, now() - interval '2 hours')",
        [objectName, member.id, `ev-proof-${randomUUID()}`]);
      await q("update public.member_evidence_log_files set confirmed_at = now() where id = $1", [id]);
      const first = await asUser(member, removal, [target(id, entry)]);
      expect(first.ok, first.message).toBe(true);
      const again = (user) => asUser(user, "select public.request_member_evidence_log_file_removal($1) v", [id]);
      expect((await again(member)).rows[0].v).toEqual({ removed: true, id });
      const receipts = () => q("select file_kind, removal_id, requested_by from private.attachment_removal_receipts where file_id = $1", [id]);
      const rows = () => q("select removal_id from public.member_evidence_log_files where id = $1", [id]);
      const sweep = async () => {
        const swept = await asService("select public.reconcile_chapter_task_files(500, '[]'::jsonb) v");
        expect(swept.ok, swept.message).toBe(true);
        return swept.rows[0].v;
      };
      const [{ removal_id: removalId }] = await rows();
      // The object is still there: the sweep names it and keeps the row, without a receipt.
      await q("update public.member_evidence_log_files set removal_requested_at = now() - interval '20 minutes' where id = $1", [id]);
      expect((await sweep()).objectDeletes).toContainEqual({ bucketId: "case-files", objectName });
      expect(await rows()).toHaveLength(1);
      expect(await receipts()).toEqual([]);
      await c.query("select set_config('storage.allow_delete_query', 'true', true)");
      await q("delete from storage.objects where bucket_id = 'case-files' and name = $1", [objectName]);
      expect((await sweep()).removalRowsRetired).toBeGreaterThanOrEqual(1);
      expect(await rows()).toEqual([]);
      expect(await receipts()).toEqual([{ file_kind: "evidence_log", removal_id: removalId, requested_by: member.id }]);
      expect((await again(member)).rows[0].v).toEqual({ removed: true, id });
      // Nobody else learns that the file existed.
      for (const user of [otherMember, stewardA1]) expect(await again(user)).toMatchObject({ code: "42501", message: "file unavailable" });
      await q("update private.attachment_removal_receipts set deleted_at = now() - interval '31 days' where file_id = $1", [id]);
      await sweep();
      expect(await receipts()).toEqual([]);
      expect(await again(member)).toMatchObject({ code: "42501" });
    } finally {
      await c.query("rollback");
    }
  });

  it("pools only opted-in offers, counts workers once and protects both buckets through withdrawal", async () => {
    await c.query("begin");
    try {
      const { orgId, member, otherMember, makeUser, chapterA, unitA1, stewardA1 } = await seedOrgAndUsers();
      const call = async (user, sqlText, args) => {
        const result = await asUser(user, sqlText, args);
        expect(result.ok, result.message).toBe(true);
        return result.rows[0].v;
      };
      const rpc = "select public.member_pay_offer_ranges($1, $2) v";
      const offer = async (user, rate, start = "07:00", agency = "Agency") => (await call(user,
        `select public.create_member_evidence_log_entry('pay_offer', 'Private', 'Secret', null, null, null,
          'Clinic', '2026-12-14', ('2026-12-14 ' || $1 || '+00')::timestamptz, '2026-12-14 19:00+00',
          'Nurse', $2, 'USD', $3, null, null) v`, [start, rate, agency])).id;
      await q("update public.platform_setting_definitions set release_at = null where key = 'features.rights.pay_and_proof_log'");
      const id = await offer(member, 4500);
      expect(await asUser(member, rpc, [id, true])).toMatchObject({ code: "42501" });
      await q("update public.platform_setting_definitions set release_at = null where key = 'features.rights.pay_offer_ranges'");
      const read = () => call(member, rpc, [id, null]);
      expect(await asUser(member, rpc, [id, true], { aal: "aal1" })).toMatchObject({ code: "42501" });
      expect(await read()).toEqual({ included: false, shift: null, week: null });
      await call(member, "select public.set_member_evidence_log_share($1, true) v", [id]);
      expect(await asUser(stewardA1, rpc, [id, true])).toMatchObject({ code: "42501" });
      expect(await asUser(otherMember, rpc, [id, null])).toMatchObject({ code: "42501" });
      expect(await asUser(member, "select * from private.pay_offer_pool_consents")).toMatchObject({ code: "42501" });
      expect(await asService(rpc, [id, true])).toMatchObject({ code: "42501" });
      const add = async (user, rate, start, agency) => {
        const key = await offer(user, rate, start, agency);
        await call(user, rpc, [key, true]);
        return key;
      };
      const worker = () => makeUser(chapterA, unitA1);
      for (const rate of [3000, 3700, 4300, 6800]) await add(await worker(), rate);
      await add(await worker(), 3100, "07:00", "Other app");
      const foreign = await seedOrgAndUsers();
      await add(foreign.member, 4800);
      expect(await read()).toEqual({ included: false, shift: null, week: null });
      const middle = { lowCents: 4000, highCents: 5000, middle: true };
      expect(await call(member, rpc, [id, true])).toEqual({ included: true, shift: middle, week: middle });
      const late = await add(otherMember, 9900, "08:00");
      expect(await call(otherMember, rpc, [late, null])).toEqual({ included: true, shift: null, week: middle });
      const first = await add(otherMember, 9500);
      const repeat = await add(otherMember, 9800);
      expect(await read()).toEqual({ included: true, shift: middle, week: middle });
      const seventh = await worker();
      const last = await add(seventh, 5200);
      const range = { lowCents: 4000, highCents: 5500, middle: false };
      expect(await read()).toEqual({ included: true, shift: range, week: range });
      await call(seventh, "select public.archive_member_evidence_log_entry($1) v", [last]);
      expect(await q("select 1 from private.pay_offer_pool_consents where entry_id = $1", [last])).toEqual([]);
      const afterWithdrawal = { ...middle, highCents: 4500 };
      expect(await call(member, rpc, [id, false])).toEqual({ included: false, shift: afterWithdrawal, week: afterWithdrawal });
      for (const key of [late, first, repeat]) await call(otherMember, rpc, [key, false]);
      expect(await read()).toEqual({ included: false, shift: null, week: null });
      expect(await q("select notes, shared_with_steward from public.member_evidence_log_entries where id = $1", [id]))
        .toEqual([{ notes: "Secret", shared_with_steward: true }]);
      await q("update public.platform_setting_definitions set release_at = 'infinity' where key = 'features.rights.pay_and_proof_log'");
      expect(await asUser(member, rpc, [id, null])).toMatchObject({ code: "42501" });
      expect(orgId).not.toBe(foreign.orgId);
    } finally {
      await c.query("rollback");
    }
  }, 60000);

  it("stays held and invisible until released, then enforces privacy, sharing, case attachment, files and export", async () => {
    await c.query("begin");
    try {
      await c.query("set local statement_timeout = '30s'");
      await c.query("set local lock_timeout = '15s'");
      const env = await seedOrgAndUsers();

      // 1. Held by default (release_at = infinity): list answers enabled: false, create refuses.
      const heldList = await asUser(env.member, "select public.list_my_evidence_log_entries() v");
      expect(heldList.ok, heldList.message).toBe(true);
      expect(heldList.rows[0].v.enabled).toBe(false);
      expect(heldList.rows[0].v.entries).toEqual([]);

      const heldCreate = await asUser(
        env.member,
        "select public.create_member_evidence_log_entry('other', 'Blocked while held') v",
      );
      expect(heldCreate.ok).toBe(false);
      expect(heldCreate.code).toBe("42501");

      // 2. Release switch inside this rolled-back transaction.
      await q("update public.platform_setting_definitions set release_at = null where key = 'features.rights.pay_and_proof_log'");

      // 3. Create structured pay-offer entry with server timestamp.
      const created = await asUser(
        env.member,
        `select public.create_member_evidence_log_entry(
          'pay_offer', 'Night shift offer', 'Offered lower than coworker', null,
          null, null,
          'Mercy General', '2026-12-14'::date, '2026-12-15T00:00:00Z'::timestamptz, '2026-12-15T08:00:00Z'::timestamptz,
          'RN', 4850, 'USD', 'ShiftApp',
          null, null
        ) v`,
      );
      expect(created.ok, created.message).toBe(true);
      const entry = created.rows[0].v;
      expect(entry.entryKind).toBe("pay_offer");
      expect(entry.recordedAt).toBeTruthy();
      expect(entry.sharedWithSteward).toBe(false);
      expect(entry.payOffer).toMatchObject({
        facility: "Mercy General",
        shiftDate: "2026-12-14",
        role: "RN",
        rateCents: 4850,
        currency: "USD",
        agency: "ShiftApp",
      });

      // Server timestamp recorded_at is immutable even for direct SQL updates.
      await c.query("savepoint immut");
      let immutErr = null;
      try {
        await q("update public.member_evidence_log_entries set recorded_at = now() - interval '1 day' where id = $1", [entry.id]);
      } catch (error) {
        immutErr = error;
        await c.query("rollback to savepoint immut");
      }
      await c.query("release savepoint immut");
      expect(immutErr?.code).toBe("42501");

      // Missing required pay-offer fields refused with 22023.
      const badPayOffer = await asUser(
        env.member,
        "select public.create_member_evidence_log_entry('pay_offer', 'Incomplete') v",
      );
      expect(badPayOffer.ok).toBe(false);
      expect(badPayOffer.code).toBe("22023");

      // 4. Private by default: neither covering steward nor other steward nor other member can read.
      const rlsStewardBefore = await asUser(env.stewardA1, "select id from public.member_evidence_log_entries where id = $1", [entry.id]);
      expect(rlsStewardBefore.ok).toBe(true);
      expect(rlsStewardBefore.rows).toEqual([]);

      const rpcStewardBefore = await asUser(env.stewardA1, "select public.list_shared_evidence_log_entries_for_steward() v");
      expect(rpcStewardBefore.ok).toBe(true);
      expect(rpcStewardBefore.rows[0].v.entries).toEqual([]);

      const rlsOtherBefore = await asUser(env.otherMember, "select id from public.member_evidence_log_entries where id = $1", [entry.id]);
      expect(rlsOtherBefore.ok).toBe(true);
      expect(rlsOtherBefore.rows).toEqual([]);

      // Cannot attach an unshared entry to a case.
      const attachUnshared = await asUser(
        env.member,
        "select public.attach_member_evidence_log_to_case($1, null, 'Pay gap case', 'Pay') v",
        [entry.id],
      );
      expect(attachUnshared.ok).toBe(false);
      expect(attachUnshared.code).toBe("22023");

      // 5. Share with steward: ONLY covering steward (stewardA1) sees it; same-chapter other-unit steward (stewardA2), other-chapter steward (stewardB), and otherMember cannot.
      const shared = await asUser(env.member, "select public.set_member_evidence_log_share($1, true) v", [entry.id]);
      expect(shared.ok, shared.message).toBe(true);
      expect(shared.rows[0].v.sharedWithSteward).toBe(true);
      expect(shared.rows[0].v.sharedAt).toBeTruthy();

      const rlsStewardAfter = await asUser(env.stewardA1, "select id from public.member_evidence_log_entries where id = $1", [entry.id]);
      expect(rlsStewardAfter.ok).toBe(true);
      expect(rlsStewardAfter.rows).toHaveLength(1);

      const rpcStewardAfter = await asUser(env.stewardA1, "select public.list_shared_evidence_log_entries_for_steward() v");
      expect(rpcStewardAfter.ok).toBe(true);
      expect(rpcStewardAfter.rows[0].v.entries.map((r) => r.id)).toContain(entry.id);

      const rlsStewardA2 = await asUser(env.stewardA2, "select id from public.member_evidence_log_entries where id = $1", [entry.id]);
      expect(rlsStewardA2.ok).toBe(true);
      expect(rlsStewardA2.rows).toEqual([]);

      const rlsStewardB = await asUser(env.stewardB, "select id from public.member_evidence_log_entries where id = $1", [entry.id]);
      expect(rlsStewardB.ok).toBe(true);
      expect(rlsStewardB.rows).toEqual([]);

      const rlsOtherAfter = await asUser(env.otherMember, "select id from public.member_evidence_log_entries where id = $1", [entry.id]);
      expect(rlsOtherAfter.ok).toBe(true);
      expect(rlsOtherAfter.rows).toEqual([]);

      // 6. Attach shared entry to a new case, verify unshare is blocked until detached, then re-attach to existing case.
      const attachedNew = await asUser(
        env.member,
        "select public.attach_member_evidence_log_to_case($1, null, 'Pay offer disparity', 'Pay') v",
        [entry.id],
      );
      expect(attachedNew.ok, attachedNew.message).toBe(true);
      const caseId = attachedNew.rows[0].v.attachedCaseId;
      expect(caseId).toBeTruthy();
      expect(attachedNew.rows[0].v.attachedCase?.title).toBe("Pay offer disparity");

      const unshareWhileAttached = await asUser(
        env.member,
        "select public.set_member_evidence_log_share($1, false) v",
        [entry.id],
      );
      expect(unshareWhileAttached.ok).toBe(false);
      expect(unshareWhileAttached.code).toBe("22023");

      const detached = await asUser(env.member, "select public.detach_member_evidence_log_from_case($1) v", [entry.id]);
      expect(detached.ok, detached.message).toBe(true);
      expect(detached.rows[0].v.attachedCaseId).toBeNull();

      const reattached = await asUser(
        env.member,
        "select public.attach_member_evidence_log_to_case($1, $2) v",
        [entry.id, caseId],
      );
      expect(reattached.ok, reattached.message).toBe(true);
      expect(reattached.rows[0].v.attachedCaseId).toBe(caseId);

      // 7. File upload registration + orphan-sweep protection check in case-files bucket.
      const begun = await asUser(
        env.member,
        "select public.begin_member_evidence_log_file_upload($1, 'offer.png', 'image/png', 1024) v",
        [entry.id],
      );
      expect(begun.ok, begun.message).toBe(true);
      const fileMeta = begun.rows[0].v;
      expect(fileMeta.bucketId).toBe("case-files");
      expect(fileMeta.objectName).toMatch(/^evidence-log\//);

      await q(
        `insert into storage.objects (bucket_id, name, owner, version, metadata, created_at)
         values ('case-files', $1, $2, $3, '{"size":1024,"mimetype":"image/png"}'::jsonb, now() - interval '2 hours')`,
        [fileMeta.objectName, env.member.id, `ev-proof-${randomUUID()}`],
      );
      await q("update public.member_evidence_log_files set confirmed_at = now() where id = $1", [fileMeta.id]);

      await q("update public.platform_setting_definitions set release_at = null where key = 'features.rights.evidence_pack'");
      const packSql = "select public.export_my_evidence_pack($1::uuid[], $2::uuid[]) v";
      expect(await asUser(env.member, packSql, [[entry.id], []])).toMatchObject({ code: "42501" });
      const complete = await asUser(env.member, packSql, [[entry.id], [fileMeta.id]]);
      expect(complete.ok, complete.message).toBe(true);
      expect(complete.rows[0].v.entries[0].files).toMatchObject([{ id: fileMeta.id, filename: "offer.png" }]);
      expect(complete.rows[0].v.entries[0]).not.toHaveProperty("attachedCase");

      const sweep = await asService("select public.reconcile_chapter_task_files(500, '[]'::jsonb) v");
      expect(sweep.ok, sweep.message).toBe(true);
      const sweptTargets = (sweep.rows[0].v.objectDeletes ?? []).map((t) => `${t.bucketId}|${t.objectName}`);
      expect(sweptTargets).not.toContain(`case-files|${fileMeta.objectName}`);

      // 8. Member data export includes the member's own entries & files and never another member's.
      const exported = await asUser(env.member, "select public.get_member_data_export() v");
      expect(exported.ok, exported.message).toBe(true);
      const additional = exported.rows[0].v.additionalDomains;
      expect(additional.member_evidence_log_entries.map((r) => r.id)).toContain(entry.id);
      expect(additional.member_evidence_log_files.map((r) => r.id)).toContain(fileMeta.id);

      const otherExported = await asUser(env.otherMember, "select public.get_member_data_export() v");
      expect(otherExported.ok, otherExported.message).toBe(true);
      expect(otherExported.rows[0].v.additionalDomains.member_evidence_log_entries).toEqual([]);
      expect(otherExported.rows[0].v.additionalDomains.member_evidence_log_files).toEqual([]);

      // 9. Starting a new case does NOT copy private notes unless p_include_notes = true.
      const defaultCaseDesc = await q("select description from public.member_cases where id = $1", [caseId]);
      expect(defaultCaseDesc[0].description).toBeNull();

      // 10. Attached entry is readable on the case by authorized case readers (owner, steward, coordinator)
      // and its confirmed file is readable through RLS, storage object predicate, and verdict reader;
      // unauthorized members are refused.
      const caseListCoord = await asUser(env.coordinatorA, "select public.list_case_attached_evidence_log_entries($1) v", [caseId]);
      expect(caseListCoord.ok, caseListCoord.message).toBe(true);
      expect(caseListCoord.rows[0].v.entries.map((r) => r.id)).toContain(entry.id);
      const coordFileRls = await asUser(env.coordinatorA, "select id from public.member_evidence_log_files where id = $1", [fileMeta.id]);
      expect(coordFileRls.ok).toBe(true);
      expect(coordFileRls.rows).toHaveLength(1);
      const coordCanReadObj = await asUser(env.coordinatorA, "select private.can_read_member_evidence_log_object('case-files', $1) v", [fileMeta.objectName]);
      expect(coordCanReadObj.ok && coordCanReadObj.rows[0].v).toBe(true);

      const caseListOther = await asUser(env.otherMember, "select public.list_case_attached_evidence_log_entries($1) v", [caseId]);
      expect(caseListOther.ok).toBe(false);
      expect(caseListOther.code).toBe("42501");

      // 11. Restricted attached case metadata does NOT leak to a covering steward who cannot read it.
      await c.query("savepoint restrict_test");
      const preRestrictCase = await q("select steward_user_id from public.member_cases where id = $1", [caseId]);
      expect(preRestrictCase[0].steward_user_id).toBeNull();
      await q("update public.member_cases set is_restricted = true, restriction_reason = 'confidential proof test', restricted_by = $2, restricted_at = now() where id = $1", [caseId, env.coordinatorA.id]);
      const stewardRestricted = await asUser(env.stewardA1, "select public.list_shared_evidence_log_entries_for_steward() v");
      expect(stewardRestricted.ok, stewardRestricted.message).toBe(true);
      const restrictedEntry = stewardRestricted.rows[0].v.entries.find((r) => r.id === entry.id);
      expect(restrictedEntry).toBeTruthy();
      expect(restrictedEntry.attachedCase).toBeNull();
      expect(restrictedEntry.attachedCaseId).toBeNull();
      await c.query("rollback to savepoint restrict_test");
      await c.query("release savepoint restrict_test");

      // 12. Future work_date and future occurred_at are rejected in the entry's time zone.
      const futureWorkDate = await asUser(
        env.member,
        `select public.create_member_evidence_log_entry(
          'hours', 'Future shift', null, null, 8, (current_date + 3)::date
        ) v`,
      );
      expect(futureWorkDate.ok).toBe(false);
      expect(futureWorkDate.code).toBe("22023");

      const futureOccurredAt = await asUser(
        env.member,
        `select public.create_member_evidence_log_entry(
          'incident', 'Future incident', null, now() + interval '3 days'
        ) v`,
      );
      expect(futureOccurredAt.ok).toBe(false);
      expect(futureOccurredAt.code).toBe("22023");

      // 13. Cursor pagination + true server totalCount / countsByKind + p_kind filter.
      const hoursEntry = await asUser(
        env.member,
        "select public.create_member_evidence_log_entry('hours', 'Regular shift', 'Worked 8h', null, 8, current_date - 1) v",
      );
      expect(hoursEntry.ok, hoursEntry.message).toBe(true);
      const stubEntry = await asUser(
        env.member,
        "select public.create_member_evidence_log_entry('pay_stub', 'Biweekly stub', 'Missing OT') v",
      );
      expect(stubEntry.ok, stubEntry.message).toBe(true);

      const page1 = await asUser(env.member, "select public.list_my_evidence_log_entries(null, 1, null, null) v");
      expect(page1.ok, page1.message).toBe(true);
      expect(page1.rows[0].v.entries).toHaveLength(1);
      expect(page1.rows[0].v.hasMore).toBe(true);
      expect(page1.rows[0].v.totalCount).toBe(3);
      expect(page1.rows[0].v.countsByKind).toMatchObject({ pay_offer: 1, hours: 1, pay_stub: 1 });

      const page2 = await asUser(
        env.member,
        "select public.list_my_evidence_log_entries(null, 2, $1::timestamptz, $2::uuid) v",
        [page1.rows[0].v.nextBefore, page1.rows[0].v.nextBeforeId],
      );
      expect(page2.ok, page2.message).toBe(true);
      expect(page2.rows[0].v.entries).toHaveLength(2);
      expect(page2.rows[0].v.hasMore).toBe(false);

      const onlyHours = await asUser(env.member, "select public.list_my_evidence_log_entries('hours', 10, null, null) v");
      expect(onlyHours.ok).toBe(true);
      expect(onlyHours.rows[0].v.entries.map((r) => r.entryKind)).toEqual(["hours"]);

      // 14. Direct deletion of member_cases does not fail with 23514 on attached entries.
      const tempCase = await asUser(
        env.member,
        "select public.set_member_evidence_log_share($1, true) v",
        [hoursEntry.rows[0].v.id],
      );
      expect(tempCase.ok).toBe(true);
      const attachWithNotes = await asUser(
        env.member,
        "select public.attach_member_evidence_log_to_case($1, null, 'Case with opt-in notes', 'Pay', true) v",
        [hoursEntry.rows[0].v.id],
      );
      expect(attachWithNotes.ok, attachWithNotes.message).toBe(true);
      const tempCaseId = attachWithNotes.rows[0].v.attachedCaseId;
      const optInDesc = await q("select description from public.member_cases where id = $1", [tempCaseId]);
      expect(optInDesc[0].description).toBe("Worked 8h");
      await q("delete from public.member_cases where id = $1", [tempCaseId]);
      const afterCaseDelete = await q("select attached_case_id from public.member_evidence_log_entries where id = $1", [hoursEntry.rows[0].v.id]);
      expect(afterCaseDelete[0].attached_case_id).toBeNull();

      // 15. After release, turning the org switch OFF closes direct SELECT, storage object reads, and upload inspection.
      await q(
        `insert into public.organization_setting_values(organization_id, setting_key, value)
         values ($1, 'features.rights.pay_and_proof_log', 'false'::jsonb)
         on conflict (organization_id, setting_key) do update set value = 'false'::jsonb`,
        [env.orgId],
      );
      const rlsWhenOff = await asUser(env.member, "select id from public.member_evidence_log_entries where id = $1", [entry.id]);
      expect(rlsWhenOff.ok).toBe(true);
      expect(rlsWhenOff.rows).toEqual([]);
      const fileRlsWhenOff = await asUser(env.member, "select id from public.member_evidence_log_files where id = $1", [fileMeta.id]);
      expect(fileRlsWhenOff.ok).toBe(true);
      expect(fileRlsWhenOff.rows).toEqual([]);
      const storageWhenOff = await asUser(env.member, "select private.can_read_member_evidence_log_object('case-files', $1) v", [fileMeta.objectName]);
      expect(storageWhenOff.ok && storageWhenOff.rows[0].v).toBe(false);
      const inspectWhenOff = await asUser(env.member, "select public.authorize_private_upload_inspection('evidence_log', $1) v", [fileMeta.id]);
      expect(inspectWhenOff.ok).toBe(false);
      expect(inspectWhenOff.code).toBe("42501");

      // Re-enable to verify hard deletion of notes and files.
      await q(
        `update public.organization_setting_values set value = 'true'::jsonb
         where organization_id = $1 and setting_key = 'features.rights.pay_and_proof_log'`,
        [env.orgId],
      );

      // 16. archive_member_evidence_log_entry scrubs notes/fields and marks files for removal in the same transaction.
      const deleted = await asUser(env.member, "select public.archive_member_evidence_log_entry($1) v", [entry.id]);
      expect(deleted.ok, deleted.message).toBe(true);
      expect(deleted.rows[0].v.deleted).toBe(true);
      const scrubbedRow = (await q("select title, notes, pay_offer_facility, shared_with_steward, attached_case_id, archived_at from public.member_evidence_log_entries where id = $1", [entry.id]))[0];
      expect(scrubbedRow.notes).toBeNull();
      expect(scrubbedRow.pay_offer_facility).toBeNull();
      expect(scrubbedRow.shared_with_steward).toBe(false);
      expect(scrubbedRow.attached_case_id).toBeNull();
      expect(scrubbedRow.archived_at).not.toBeNull();
      const markedFile = (await q("select removal_requested_at, removal_id from public.member_evidence_log_files where id = $1", [fileMeta.id]))[0];
      expect(markedFile.removal_requested_at).not.toBeNull();
      expect(markedFile.removal_id).not.toBeNull();
      const exportAfterDelete = await asUser(env.member, "select public.get_member_data_export() v");
      expect(exportAfterDelete.rows[0].v.additionalDomains.member_evidence_log_entries.map((r) => r.id)).not.toContain(entry.id);
      expect(exportAfterDelete.rows[0].v.additionalDomains.member_evidence_log_files.map((r) => r.id)).not.toContain(fileMeta.id);
    } finally {
      await c.query("rollback").catch(() => {});
    }
  });
});
