// @vitest-environment node
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { protectArguments } from "../api/_lib/sensitiveContent.js";
import { sensitiveKeyring } from "../api/_lib/sensitiveDataCrypto.js";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

// A required database proof (scripts/run-required-db-proofs.mjs plans it):
// it runs whenever the proof runner hands it a disposable database, and the
// URL is refused unless it is one.
const runLive = Boolean(process.env.SUPABASE_DB_URL);
const IDS = {
  orgA: "50907900-0000-4000-8000-000000000001",
  orgB: "50907900-0000-4000-8000-000000000002",
  staffA: "50907900-0000-4000-8000-000000000101",
  memberA: "50907900-0000-4000-8000-000000000102",
  staffB: "50907900-0000-4000-8000-000000000201",
  memberB: "50907900-0000-4000-8000-000000000202",
  // BUG-UG-MEMBER-SUPPORT-RPCS-REQUIRE-HOME-CHAPTER-FOR-CHAPTERLESS-STAFF-20260921.
  // Organization-only staff: an active organization membership and an admin
  // grant, no chapter membership, no home chapter on the profile.
  chapterlessStaffA: "50907900-0000-4000-8000-000000000301",
  // The same persona in two organizations, which must stay fail-closed.
  chapterlessMultiOrg: "50907900-0000-4000-8000-000000000302",
};

// The test's own two chapters. It used the agency chapters 'wor' and 'bos',
// which migration 20261018060300 retired and now forbids, so its setup failed
// on member_profiles' chapter foreign key from then on (shared red test #8477).
const CHAPTER_A = "support-db-chapter-a";
const CHAPTER_B = "support-db-chapter-b";

// One authenticated session per fixture user. private.mfa_satisfied() requires
// the session_id claim to resolve to a live auth.sessions row for that user.
const SESSIONS = Object.fromEntries(Object.entries(IDS)
  .filter(([key]) => !key.startsWith("org"))
  .map(([key, userId], index) => [userId, `50907900-0000-4000-8000-0000009000${String(index + 10).padStart(2, "0")}`]));

describe.skipIf(!runLive)("member support live database behavior", () => {
  let client;

  async function callAs(userId, sql, values = []) {
    await client.query("savepoint member_support_probe");
    try {
      // private.mfa_satisfied() resolves the caller's auth.sessions row from the
      // session_id claim, so a claim set without one is refused before any
      // member-support authorization runs.
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: SESSIONS[userId] }),
      ]);
      await client.query("set local role authenticated");
      const result = await client.query(sql, values);
      await client.query("reset role");
      await client.query("release savepoint member_support_probe");
      return { code: "", rows: result.rows };
    } catch (error) {
      await client.query("rollback to savepoint member_support_probe");
      return { code: error.code || "?", message: error.message || "", rows: [] };
    }
  }

  // Accommodation text is sealed before it reaches the database (since Oct 18,
  // 2026, sensitive-data-encryption-required): the server stages the write,
  // then the caller runs it, exactly as tests/sensitive-content-db.test.js does.
  const ring = sensitiveKeyring("saas", { SENSITIVE_DATA_KEYS: JSON.stringify({ v1: randomBytes(32).toString("base64") }), SENSITIVE_DATA_ACTIVE_KEY: "v1" });
  async function writeSensitiveAs(userId, operation, args, organizationId) {
    const sealed = protectArguments(operation, args, organizationId, ring);
    const ticket = await client.query("select public.stage_sensitive_write($1,$2,$3,$4) id", [userId, sealed.p_operation, sealed.p_arguments, sealed.p_envelopes]);
    return callAs(userId, "select public.write_sensitive_content($1,$2,$3,$4) result", [sealed.p_operation, sealed.p_arguments, sealed.p_envelopes, ticket.rows[0].id]);
  }

  beforeAll(async () => {
    client = new pg.Client({
      connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL),
      ssl: false,
      application_name: "member-support-test",
    });
    await client.connect();
    await client.query("begin");
    await client.query(
      `insert into auth.users (id, email) values
       ($1, 'support-staff-a@example.test'), ($2, 'support-member-a@example.test'),
       ($3, 'support-staff-b@example.test'), ($4, 'support-member-b@example.test'),
       ($5, 'support-chapterless-a@example.test'), ($6, 'support-chapterless-multi@example.test')`,
      [IDS.staffA, IDS.memberA, IDS.staffB, IDS.memberB, IDS.chapterlessStaffA, IDS.chapterlessMultiOrg],
    );
    await client.query(
      `insert into public.organizations (id, slug, name, created_by) values
       ($1, 'support-org-a', 'Support Org A', $3),
       ($2, 'support-org-b', 'Support Org B', $4)`,
      [IDS.orgA, IDS.orgB, IDS.staffA, IDS.staffB],
    );
    await client.query(
      `insert into public.chapters (id, name, slug, organization_id, is_default, order_index)
       values ($1, 'Support Chapter A', $1, $3, false, 9981), ($2, 'Support Chapter B', $2, $4, false, 9982)`,
      [CHAPTER_A, CHAPTER_B, IDS.orgA, IDS.orgB],
    );
    await client.query(
      `update public.member_profiles set chapter_id = fixture.chapter_id, full_name = fixture.full_name
       from (values ($1::uuid, $5::text, 'Alex Staff'::text), ($2::uuid, $5::text, 'Morgan Member'::text),
                    ($3::uuid, $6::text, 'Blair Staff'::text), ($4::uuid, $6::text, 'Taylor Member'::text)) fixture(id, chapter_id, full_name)
       where member_profiles.id = fixture.id`,
      [IDS.staffA, IDS.memberA, IDS.staffB, IDS.memberB, CHAPTER_A, CHAPTER_B],
    );
    // member_profiles.chapter_id defaults to a chapter, so the organization-only
    // persona has to be made genuinely chapterless.
    await client.query(
      `update public.member_profiles set chapter_id = null, full_name = fixture.full_name
       from (values ($1::uuid, 'Rowan Organization'::text), ($2::uuid, 'Sky Twoorg'::text)) fixture(id, full_name)
       where member_profiles.id = fixture.id`,
      [IDS.chapterlessStaffA, IDS.chapterlessMultiOrg],
    );
    await client.query(
      `insert into public.member_chapter_memberships (user_id, chapter_id, status, pinned, last_selected_at)
       values ($1, $5, 'active', true, now()), ($2, $5, 'active', true, now()),
              ($3, $6, 'active', true, now()), ($4, $6, 'active', true, now())
       on conflict (user_id, chapter_id) do update set status = 'active', revoked_at = null, last_selected_at = now()`,
      [IDS.staffA, IDS.memberA, IDS.staffB, IDS.memberB, CHAPTER_A, CHAPTER_B],
    );
    await client.query(
      `insert into public.organization_memberships (organization_id, user_id)
       values ($1,$3),($1,$4),($2,$5),($2,$6),($1,$7),($1,$8),($2,$8)`,
      [IDS.orgA, IDS.orgB, IDS.staffA, IDS.memberA, IDS.staffB, IDS.memberB,
       IDS.chapterlessStaffA, IDS.chapterlessMultiOrg],
    );
    await client.query(
      `insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
       values ($1,$3,'admin',$3),($1,$3,'steward',$3),
              ($2,$4,'admin',$4),($2,$4,'steward',$4),
              ($1,$5,'admin',$3),($1,$6,'admin',$3),($2,$6,'admin',$4)`,
      [IDS.orgA, IDS.orgB, IDS.staffA, IDS.staffB, IDS.chapterlessStaffA, IDS.chapterlessMultiOrg],
    );
    await client.query(
      `insert into auth.mfa_factors
       (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
       values (gen_random_uuid(), $1, 'support-a-totp', 'totp', 'verified', now(), now()),
              (gen_random_uuid(), $2, 'support-b-totp', 'totp', 'verified', now(), now()),
              (gen_random_uuid(), $3, 'support-chapterless-a-totp', 'totp', 'verified', now(), now()),
              (gen_random_uuid(), $4, 'support-chapterless-multi-totp', 'totp', 'verified', now(), now())`,
      [IDS.staffA, IDS.staffB, IDS.chapterlessStaffA, IDS.chapterlessMultiOrg],
    );
    await client.query(
      `insert into auth.sessions (id, user_id, created_at, updated_at, aal)
       select (value ->> 'sessionId')::uuid, (value ->> 'userId')::uuid, now(), now(), 'aal2'
       from pg_catalog.jsonb_array_elements($1::jsonb) value`,
      [JSON.stringify(Object.entries(SESSIONS).map(([userId, sessionId]) => ({ userId, sessionId })))],
    );
    // #13841: only a steward who covers a member reads or acts on that
    // member's support records; an organization admin or steward grant alone
    // does not. staffA is memberA's unit steward in chapter A.
    await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [IDS.staffA, CHAPTER_A]);
    await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [IDS.staffA, CHAPTER_A]);
    const unitA = await scopeFixtureSteward(client, IDS.staffA, CHAPTER_A);
    await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unitA, CHAPTER_A, IDS.memberA]);
  }, 30_000);

  afterAll(async () => {
    if (!client) return;
    await client.query("rollback");
    await client.end();
  });

  it("saves emergency-rights progress and creates an urgent steward request", async () => {
    const saved = await callAs(
      IDS.memberA,
      "select public.save_member_emergency_checklist('disciplinary_meeting', array[0,1], 'Bring notes.', $1) result",
      [crypto.randomUUID()],
    );
    expect(saved, saved.message).toMatchObject({ code: "" });
    expect(saved.rows[0].result).toMatchObject({ status: "draft" });

    const alerted = await callAs(
      IDS.memberA,
      "select public.alert_member_emergency_steward('disciplinary_meeting', array[0,1,2], 'Meeting begins soon.', $1) result",
      [crypto.randomUUID()],
    );
    expect(alerted.rows[0].result).toMatchObject({ status: "alerted" });
    const workspace = await callAs(IDS.memberA, "select public.get_member_support_workspace() result");
    expect(workspace.rows[0].result.emergencyChecklists).toEqual([
      expect.objectContaining({ scenario: "disciplinary_meeting", status: "alerted", completedSteps: [0, 1, 2] }),
    ]);
    // #13841: the no-hat read is the Member view, and the admin hat sees
    // totals only; the covering steward's hat sees the alerted checklist.
    const noHat = await callAs(IDS.staffA, "select public.get_member_support_workspace() result");
    expect(noHat.rows[0].result.emergencyChecklists).toEqual([]);
    const adminHat = await callAs(IDS.staffA, "select public.get_member_support_workspace('admin') result");
    expect(adminHat.rows[0].result.emergencyChecklists).toEqual([]);
    const staffWorkspace = await callAs(IDS.staffA, "select public.get_member_support_workspace('steward') result");
    expect(staffWorkspace.rows[0].result.emergencyChecklists).toEqual([
      expect.objectContaining({
        memberUserId: IDS.memberA,
        memberLabel: "Morgan Member",
        scenario: "disciplinary_meeting",
        status: "alerted",
      }),
    ]);
    const draft = await callAs(
      IDS.memberA,
      "select public.save_member_emergency_checklist('unsafe_work', array[0], 'Draft member-only note.', $1) result",
      [crypto.randomUUID()],
    );
    expect(draft.code).toBe("");
    const staffDraftRead = await callAs(
      IDS.staffA,
      "select id from public.member_emergency_checklists where id = $1",
      [draft.rows[0].result.id],
    );
    expect(staffDraftRead.rows).toHaveLength(0);
    const foreignResolve = await callAs(
      IDS.staffB,
      "select public.resolve_member_emergency_checklist($1,$2)",
      [alerted.rows[0].result.id, crypto.randomUUID()],
    );
    expect(foreignResolve.code).toBe("22023");
    const resolved = await callAs(
      IDS.staffA,
      "select public.resolve_member_emergency_checklist($1,$2) result",
      [alerted.rows[0].result.id, crypto.randomUUID()],
    );
    expect(resolved.rows[0].result).toMatchObject({ id: alerted.rows[0].result.id, status: "resolved" });
    const afterResolve = await callAs(IDS.memberA, "select public.get_member_support_workspace() result");
    expect(afterResolve.rows[0].result.emergencyChecklists).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: alerted.rows[0].result.id, status: "resolved" }),
    ]));
  });

  // SEC-UG-EMERGENCY-STEWARD-ALERT-BOUNDS-20260921 refused a key that
  // already named an ordinary steward request, because the alert's request
  // insert would conflict silently and leave no steward notified. Since #9276
  // (20261203094230, scoped receipts) the alert mints its own steward request
  // id from the key, so such a key no longer collides: the alert goes through,
  // the existing request is left alone and the alert has its own request.
  it("alerts with its own steward request when the key names an existing one", async () => {
    // #13805 (20261211060000): an open alert is coalesced only when it
    // notified someone; a repeat of one that reached nobody is sent again, so
    // the member gets a definite answer. The flow runs twice: with a covering
    // steward for memberB (inside a savepoint, so later cases keep the
    // fixture), and as the fixture stands, where nobody covers memberB.
    async function alertTwice({ covered }) {
      // The ordinary request flow (requestSteward) returns the minted id.
      const request = await callAs(
        IDS.memberB,
        "insert into public.member_steward_requests (user_id, lesson_id) values ($1, null) returning id",
        [IDS.memberB],
      );
      expect(request, request.message).toMatchObject({ code: "" });
      const requestId = request.rows[0].id;

      const reused = await callAs(
        IDS.memberB,
        "select public.alert_member_emergency_steward('pre_discipline_response', array[0], 'Reused key.', $1) result",
        [requestId],
      );
      expect(reused, reused.message).toMatchObject({ code: "" });
      expect(reused.rows[0].result).toMatchObject({ status: "alerted", stewardsNotified: covered ? 1 : 0 });
      const requests = await client.query(
        "select id from public.member_steward_requests where user_id = $1 order by id",
        [IDS.memberB],
      );
      expect(requests.rows.map((row) => row.id)).toContain(requestId);
      expect(requests.rows).toHaveLength(2);

      // A second alert for the same open scenario, with a fresh key: a repeat
      // of an alert that notified someone is coalesced (no request); a repeat
      // of one that reached nobody is sent again with its own request.
      const repeated = await callAs(
        IDS.memberB,
        "select public.alert_member_emergency_steward('pre_discipline_response', array[0], 'Fresh key.', $1) result",
        [crypto.randomUUID()],
      );
      expect(repeated, repeated.message).toMatchObject({ code: "" });
      expect(repeated.rows[0].result).toMatchObject({ id: reused.rows[0].result.id, status: "alerted", stewardsNotified: covered ? 1 : 0 });
      const after = await client.query(
        "select count(*)::integer n from public.member_steward_requests where user_id = $1",
        [IDS.memberB],
      );
      expect(after.rows[0].n).toBe(covered ? 2 : 3);
    }

    // Covered: staffB (steward grant and two-step sign-in already) is made a
    // steward of memberB's chapter, so the first alert reaches staffB.
    await client.query("savepoint member_support_covered_steward");
    try {
      await client.query("insert into public.member_roles (user_id, role, chapter_id) values ($1, 'steward', $2) on conflict do nothing", [IDS.staffB, CHAPTER_B]);
      await client.query("insert into public.member_role_chapters (user_id, role, chapter_id) values ($1, 'steward', $2) on conflict do nothing", [IDS.staffB, CHAPTER_B]);
      await alertTwice({ covered: true });
    } finally {
      await client.query("rollback to savepoint member_support_covered_steward");
    }

    // Uncovered, as the fixture stands: nobody covers memberB's chapter.
    await alertTwice({ covered: false });
  });

  // BUG-UG-MEMBER-SUPPORT-RPCS-REQUIRE-HOME-CHAPTER-FOR-CHAPTERLESS-STAFF-20260921.
  // Before 20260924200000 every member-support RPC resolved the organization
  // through private.mi1_require_selected_organization(), which reads only the
  // organization behind a SELECTED CHAPTER. The organization-only staff persona
  // therefore got 42501 from get_member_support_workspace while
  // get_member_operations_workspace answered for the very same session.
  it("opens member support for chapterless single-organization staff and keeps two organizations closed", async () => {
    const operations = await callAs(IDS.chapterlessStaffA, "select public.get_member_operations_workspace() result");
    expect(operations, operations.message).toMatchObject({ code: "" });
    expect(operations.rows[0].result).toMatchObject({ state: "ready", organizationId: IDS.orgA });

    // #13841: staff read member support through the hat they wear.
    const support = await callAs(IDS.chapterlessStaffA, "select public.get_member_support_workspace('admin') result");
    expect(support, support.message).toMatchObject({ code: "" });
    expect(support.rows[0].result).toMatchObject({ state: "ready", organizationId: IDS.orgA, staff: true });

    // A staff write in the same scope must work too, not just the read.
    const directory = await callAs(
      IDS.chapterlessStaffA,
      "select public.save_organization_hr_directory('Org Only','HR partner','People','org-only@example.test','555-0199','Weekdays','',true,$1) result",
      [crypto.randomUUID()],
    );
    expect(directory, directory.message).toMatchObject({ code: "" });
    expect(directory.rows[0].result).toMatchObject({ id: IDS.orgA, enabled: true });

    // The web member snapshot reads the selected membership row; without an
    // organization-level row Member Support paints "Organization setup is still
    // empty" for an organization that exists.
    const memberships = await callAs(IDS.chapterlessStaffA, "select public.get_my_chapter_memberships() result");
    expect(memberships.rows[0].result).toEqual([
      expect.objectContaining({
        chapterId: null,
        organizationId: IDS.orgA,
        selected: true,
        organizationRoles: ["admin"],
        chapterRoles: [],
      }),
    ]);

    // A handoff writes chapter_id, so it still refuses — honestly.
    const handoff = await callAs(
      IDS.chapterlessStaffA,
      "select public.initiate_member_handoff($1,$2,'',$3)",
      [IDS.memberA, IDS.staffA, crypto.randomUUID()],
    );
    expect(handoff.code).toBe("42501");
    expect(handoff.message).toContain("Select a chapter before transferring responsibility");

    // Two active organizations and no chapter stay fail-closed.
    const ambiguous = await callAs(IDS.chapterlessMultiOrg, "select public.get_member_support_workspace()");
    expect(ambiguous.code).toBe("42501");
    expect(ambiguous.message).toContain("active organization membership required");
    const ambiguousMemberships = await callAs(IDS.chapterlessMultiOrg, "select public.get_my_chapter_memberships() result");
    expect(ambiguousMemberships.rows[0].result).toEqual([]);

    // A chapter-holding member keeps exactly the rows it had.
    const chaptered = await callAs(IDS.memberA, "select public.get_my_chapter_memberships() result");
    expect(chaptered.rows[0].result).toEqual([expect.objectContaining({ chapterId: CHAPTER_A, selected: true })]);
  });

  it("keeps accommodation transitions within the selected organization", async () => {
    const requestId = crypto.randomUUID();
    const created = await writeSensitiveAs(IDS.memberA, "create_member_accommodation_request",
      { p_idempotency_key: requestId, p_request_type: "schedule", p_description: "Temporary schedule adjustment" }, IDS.orgA);
    expect(created, created.message).toMatchObject({ code: "" });
    expect(created.rows[0].result).toMatchObject({ id: requestId, status: "submitted" });
    const foreign = await writeSensitiveAs(IDS.staffB, "transition_member_accommodation_request",
      { p_request_id: requestId, p_status: "approved", p_staff_note: "Cross-tenant attempt", p_idempotency_key: crypto.randomUUID() }, IDS.orgB);
    expect(foreign.code).toBe("22023");
    // #13841: an organization admin who does not cover the member records no outcome.
    const uncovered = await writeSensitiveAs(IDS.chapterlessStaffA, "transition_member_accommodation_request",
      { p_request_id: requestId, p_status: "approved", p_staff_note: "Uncovered attempt", p_idempotency_key: crypto.randomUUID() }, IDS.orgA);
    expect(uncovered.code).toBe("22023");
    const approved = await writeSensitiveAs(IDS.staffA, "transition_member_accommodation_request",
      { p_request_id: requestId, p_status: "approved", p_staff_note: "Approved locally", p_idempotency_key: crypto.randomUUID() }, IDS.orgA);
    expect(approved, approved.message).toMatchObject({ code: "" });
    expect(approved.rows[0].result).toMatchObject({ id: requestId, status: "approved" });
  });

  it("configures an HR directory and keeps member contact history private", async () => {
    const configured = await callAs(
      IDS.staffA,
      "select public.save_organization_hr_directory('People Support','HR partner','People','people@example.test','555-0100','Weekdays','',true,$1) result",
      [crypto.randomUUID()],
    );
    expect(configured.rows[0].result).toMatchObject({ id: IDS.orgA, enabled: true });
    // Since #9276 the last argument is the write's key; the stored contact
    // has its own id, which comes back. The privacy check must use that id,
    // or it reads a row that never existed and passes with row security off.
    const recorded = await callAs(
      IDS.memberA,
      "select public.record_member_hr_contact(null,'email','Schedule question','reached','Sent documents',now(),null,$1) result",
      [crypto.randomUUID()],
    );
    expect(recorded, recorded.message).toMatchObject({ code: "" });
    const contactId = recorded.rows[0].result.id;
    const ownerRead = await callAs(IDS.memberA, "select id from public.member_hr_contacts where id = $1", [contactId]);
    expect(ownerRead.rows).toEqual([{ id: contactId }]);
    const foreignRead = await callAs(IDS.memberB, "select id from public.member_hr_contacts where id = $1", [contactId]);
    expect(foreignRead, foreignRead.message).toMatchObject({ code: "" });
    expect(foreignRead.rows).toHaveLength(0);
  });

  it("limits copy eligibility to the Member's own writing without trimming ordinary history", async () => {
    await client.query("savepoint copy_history");
    await client.query(
      `insert into public.member_hr_contacts(id, organization_id, member_user_id, actor_user_id, channel, purpose, disposition, occurred_at)
       values (gen_random_uuid(),$1,$2,$2,'email','Mine','reached',now()),
              (gen_random_uuid(),$1,$2,$3,'email','Staff','reached',now()),
              (gen_random_uuid(),$1,$2,null,'email','Unknown','reached',now()),
              (gen_random_uuid(),$4,$2,$2,'email','Other org','reached',now())`,
      [IDS.orgA, IDS.memberA, IDS.staffA, IDS.orgB],
    );
    const read = async (who, args) => {
      const result = await callAs(who, `select public.get_member_support_workspace(${args}) result`);
      expect(result, result.message).toMatchObject({ code: "" });
      return result.rows[0].result;
    };
    for (const args of ["'member'", ""]) {
      const workspace = await read(IDS.memberA, args);
      expect(workspace).toMatchObject({
        memberCopyAvailable: true, memberUserId: IDS.memberA, memberDisplayName: "Morgan Member",
        organizationId: IDS.orgA, organizationName: "Support Org A",
      });
      const contacts = workspace.hrContacts;
      expect(Object.fromEntries(contacts.map((h) => [h.purpose, h.writtenByMe]))).toMatchObject({
        Mine: true, Staff: false, Unknown: false,
      });
      expect(contacts.some((h) => h.purpose === "Other org")).toBe(false);
      expect(JSON.stringify(contacts)).not.toContain(IDS.staffA);
      expect(JSON.stringify(contacts)).not.toMatch(/actor_?user_?id/i);
    }
    for (const [who, hat] of [[IDS.memberA, "admin"], [IDS.staffA, "steward"], [IDS.staffA, "admin"]]) {
      const workspace = await read(who, `'${hat}'`);
      expect(workspace).not.toHaveProperty("memberCopyAvailable");
      expect(workspace.hrContacts.every((h) => h.writtenByMe === false)).toBe(true);
      if (hat === "steward") expect(workspace.hrContacts.some((h) => h.purpose === "Staff")).toBe(true);
    }
    await client.query("rollback to savepoint copy_history");
  });

  it("enforces ordered post-provisioning onboarding without creating default plans", async () => {
    const empty = await client.query(
      "select count(*)::integer count from public.member_onboarding_plans where member_user_id = $1",
      [IDS.memberA],
    );
    expect(empty.rows[0].count).toBe(0);
    // Since #9276 the last argument is the write's key, not the step's id; the
    // step id comes back in the answer.
    const first = await callAs(IDS.staffA, "select public.save_organization_onboarding_step(null,'Welcome','Review the welcome guide',10,true,$1) result", [crypto.randomUUID()]);
    expect(first, first.message).toMatchObject({ code: "" });
    const second = await callAs(IDS.staffA, "select public.save_organization_onboarding_step(null,'Meet your steward','Schedule an introduction',20,true,$1) result", [crypto.randomUUID()]);
    expect(second, second.message).toMatchObject({ code: "" });
    const firstId = first.rows[0].result.id;
    const secondId = second.rows[0].result.id;
    const duplicatePosition = await callAs(
      IDS.staffA,
      "select public.save_organization_onboarding_step(null,'Duplicate position','Must be rejected',10,true,$1)",
      [crypto.randomUUID()],
    );
    expect(duplicatePosition).toMatchObject({ code: "22023" });
    expect(duplicatePosition.message).toContain("onboarding position already in use");
    expect((await callAs(IDS.memberA, "select public.start_member_onboarding_plan(null,$1)", [crypto.randomUUID()])).code).toBe("");
    const outOfOrder = await callAs(IDS.memberA, "select public.complete_member_onboarding_step($1,$2)", [secondId, crypto.randomUUID()]);
    expect(outOfOrder.code).toBe("22023");
    expect((await callAs(IDS.memberA, "select public.complete_member_onboarding_step($1,$2)", [firstId, crypto.randomUUID()])).code).toBe("");
    const completed = await callAs(IDS.memberA, "select public.complete_member_onboarding_step($1,$2) result", [secondId, crypto.randomUUID()]);
    expect(completed.rows[0].result).toMatchObject({ status: "completed" });
  });

  it("authorizes mentorship notes and goals only for pair participants and local staff", async () => {
    // Since #9276 the last argument is the write's key; the pair id comes back.
    const pair = await callAs(
      IDS.staffA,
      "select public.create_member_mentorship_pair($1,$2,current_date,$3) result",
      [IDS.staffA, IDS.memberA, crypto.randomUUID()],
    );
    expect(pair, pair.message).toMatchObject({ code: "" });
    expect(pair.rows[0].result).toMatchObject({ status: "active" });
    const pairId = pair.rows[0].result.id;
    expect((await callAs(IDS.memberA, "select public.add_member_mentorship_note($1,'Discussed the first month.',$2)", [pairId, crypto.randomUUID()])).code).toBe("");
    const goal = await callAs(IDS.staffA, "select public.save_member_mentorship_goal($1,null,'Complete orientation',false,$2) result", [pairId, crypto.randomUUID()]);
    expect(goal.rows[0].result).toMatchObject({ completed: false });
    const foreign = await callAs(IDS.staffB, "select public.add_member_mentorship_note($1,'Cross-tenant note',$2)", [pairId, crypto.randomUUID()]);
    expect(foreign.code).toBe("42501");
    const workspace = await callAs(IDS.memberA, "select public.get_member_support_workspace() result");
    expect(workspace.rows[0].result.mentorshipPairs).toEqual([
      expect.objectContaining({ id: pairId, mentorLabel: "Alex Staff", menteeLabel: "Morgan Member" }),
    ]);
  });
});
