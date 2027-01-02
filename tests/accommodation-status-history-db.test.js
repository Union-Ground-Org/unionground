// @vitest-environment node
// REQ-UNIONGROUND-ACCOMMODATION-STATUS-REASON-HISTORY-AND-NOTICE-20261210 (#13840):
// through the real sealed write path, a recorded denial needs a written reason,
// every status set or change is kept with the earlier status and the role, a
// staff change sends the member one generic notice, and the history read gives
// the owner and the stewards who cover them no reason text.
// REQ-UNIONGROUND-ACCOMMODATION-EARLIER-STATUS-REASONS-IN-WORDS-20261211
// (#14122): each change's sealed reason opens through the protected reveal
// path, for the owner and the stewards who cover them only.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { protectArguments, revealRow } from "../api/_lib/sensitiveContent.js";
import { sensitiveKeyring } from "../api/_lib/sensitiveDataCrypto.js";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

const databaseIt = process.env.RUN_ACCOMMODATION_HISTORY_DB_TESTS === "1" ? it : it.skip;

databaseIt("keeps an accommodation request's reasons, history and notices (#13840)", async () => {
  const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
  const org = randomUUID(), otherOrg = randomUUID();
  const member = randomUUID(), staff = randomUUID(), otherMember = randomUUID(), otherStaff = randomUUID();
  const sessions = new Map([member, staff, otherMember, otherStaff].map((id) => [id, randomUUID()]));
  const chapter = `acc-history-${randomUUID()}`, otherChapter = `acc-history-${randomUUID()}`;
  const ring = sensitiveKeyring("saas", { SENSITIVE_DATA_KEYS: JSON.stringify({ v1: randomBytes(32).toString("base64") }), SENSITIVE_DATA_ACTIVE_KEY: "v1" });
  await client.connect();
  const as = async (actor, sql, values = []) => {
    await client.query("savepoint acc_history_probe");
    try {
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor, role: "authenticated", session_id: sessions.get(actor), aal: "aal2" })]);
      await client.query("set local role authenticated");
      const result = await client.query(sql, values);
      await client.query("reset role"); await client.query("release savepoint acc_history_probe");
      return { rows: result.rows };
    } catch (error) {
      await client.query("rollback to savepoint acc_history_probe");
      return { code: error.code, message: error.message, rows: [] };
    }
  };
  const write = async (actor, organization, operation, args) => {
    const value = protectArguments(operation, args, organization, ring);
    const ticket = await client.query("select public.stage_sensitive_write($1,$2,$3,$4) id", [actor, value.p_operation, value.p_arguments, value.p_envelopes]);
    return as(actor, "select public.write_sensitive_content($1,$2,$3,$4) value", [value.p_operation, value.p_arguments, value.p_envelopes, ticket.rows[0].id]);
  };
  const create = async (description) => {
    const id = randomUUID();
    const created = await write(member, org, "create_member_accommodation_request", { p_idempotency_key: id, p_request_type: "schedule", p_description: description });
    expect(created.code, created.message).toBeUndefined();
    return id;
  };
  const transition = (actor, id, status, note, key = randomUUID()) => write(actor, org, "transition_member_accommodation_request", {
    p_request_id: id, p_status: status, p_staff_note: note, p_idempotency_key: key,
  });
  const history = (actor, id) => as(actor, "select public.list_member_accommodation_history($1) result", [id]);
  const steps = (result) => result.rows[0].result.map(({ fromStatus, toStatus, role }) => [fromStatus, toStatus, role]);
  const notices = async () => (await client.query(
    "select title, body, kind, organization_id from public.member_notifications where user_id=$1 and copy_key='support.accommodation.updated' order by created_at, id", [member],
  )).rows;

  try {
    await client.query("begin");
    for (const [id] of sessions) {
      await client.query("insert into auth.users(id,email) values($1,$2)", [id, `${id}@example.invalid`]);
      await client.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [sessions.get(id), id]);
      await client.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic history factor','totp','verified',now(),now())", [randomUUID(), id]);
    }
    await client.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,'Synthetic history proof',$3),($4,$5,'Synthetic foreign history proof',$6)",
      [org, `acc-history-${org}`, member, otherOrg, `acc-history-${otherOrg}`, otherMember]);
    await client.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9921),($3,$3,$3,$4,false,9922)", [chapter, org, otherChapter, otherOrg]);
    for (const [id, organization, home] of [[member, org, chapter], [staff, org, chapter], [otherMember, otherOrg, otherChapter], [otherStaff, otherOrg, otherChapter]]) {
      await client.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [organization, id]);
      await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [id, home]);
      await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [id, home]);
    }
    await client.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,false),(true,$2,false)", [org, otherOrg]);
    await client.query("insert into public.organization_role_grants(organization_id,user_id,role,granted_by) values($1,$2,'steward',$2),($3,$4,'steward',$4)", [org, staff, otherOrg, otherStaff]);
    // #13841: the history/outcome actor actually covers this member.
    await client.query("insert into public.member_roles(user_id,role,chapter_id) values($1,'steward',$2)", [staff, chapter]);
    await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,'steward',$2)", [staff, chapter]);
    const unit = await scopeFixtureSteward(client, staff, chapter);
    await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values($1,$2,$3)", [unit, chapter, member]);

    // A recorded denial needs a written reason (blank or missing is refused).
    const desk = await create("Synthetic standing desk");
    for (const note of ["", "   "]) {
      const refused = await transition(staff, desk, "denied", note);
      expect(refused.code).toBe("22023");
      expect(refused.message).toContain("accommodation denial needs a reason");
    }
    expect((await transition(staff, desk, "under_review", "")).code).toBeUndefined();
    expect((await transition(staff, desk, "denied", "Synthetic: no budget this quarter.")).code).toBeUndefined();
    expect((await transition(staff, desk, "approved", "Synthetic: budget found.")).code).toBeUndefined();

    // Every set or change is kept, with the earlier status and the role.
    const own = await history(member, desk);
    expect(own.code, own.message).toBeUndefined();
    expect(steps(own)).toEqual([
      ["submitted", "under_review", "steward"],
      ["under_review", "denied", "steward"],
      ["denied", "approved", "steward"],
    ]);
    expect(own.rows[0].result.map((entry) => entry.hasReason)).toEqual([false, true, true]);
    expect(own.rows[0].result.every((entry) => typeof entry.changedAt === "string")).toBe(true);
    // No reason text and no sealed envelope leave the database.
    expect(JSON.stringify(own.rows[0].result)).not.toMatch(/budget|payload|wrappedKey|encrypted/i);
    // The kept reason is the change's sealed envelope, bound to this request.
    const kept = (await client.query("select reason_envelope from private.member_accommodation_status_history where request_id=$1 order by position", [desk])).rows;
    expect(kept[0].reason_envelope).toBeNull();
    expect(kept[1].reason_envelope).toMatchObject({ record: desk, field: "staff_note", purpose: "member_accommodation_requests" });
    expect(kept[1].reason_envelope.dataVersion).not.toBe(kept[2].reason_envelope.dataVersion);

    expect(steps(await history(staff, desk))).toHaveLength(3);
    expect((await history(otherMember, desk)).code).toBe("22023");
    expect((await history(otherStaff, desk)).code).toBe("22023");

    // One generic notice per staff change, naming no request.
    const sent = await notices();
    expect(sent).toHaveLength(3);
    for (const notice of sent) {
      expect(notice.kind).toBe("general");
      // It names the request's organization (#13908), so
      // the website opens it only while that organization is selected.
      expect(notice.organization_id).toBe(org);
      expect(`${notice.title} ${notice.body}`).not.toMatch(/desk|budget|schedule|denied|approved|accommodation/i);
    }

    // A replayed key records nothing twice; a member's withdrawal is kept
    // without a notice.
    const room = await create("Synthetic quiet room");
    const key = randomUUID();
    expect((await transition(staff, room, "under_review", "", key)).code).toBeUndefined();
    expect((await transition(staff, room, "under_review", "", key)).code).toBeUndefined();
    const before = (await notices()).length;
    expect((await transition(member, room, "withdrawn", "")).code).toBeUndefined();
    expect(steps(await history(member, room))).toEqual([
      ["submitted", "under_review", "steward"],
      ["under_review", "withdrawn", "member"],
    ]);
    expect((await notices()).length).toBe(before);

    // A retry after a lost response changes
    // nothing once the request has moved on. The request, its history and the
    // notices stay as the later change left them, and the retry answers the
    // request as it stands.
    const chair = await create("Synthetic chair");
    const lost = randomUUID();
    expect((await transition(staff, chair, "under_review", "", lost)).code).toBeUndefined();
    expect((await transition(staff, chair, "approved", "Synthetic: chair ordered.")).code).toBeUndefined();
    const beforeRetry = (await notices()).length;
    const retried = await transition(staff, chair, "under_review", "", lost);
    expect(retried.code, retried.message).toBeUndefined();
    expect(JSON.stringify(retried.rows[0])).toContain('"status":"approved"');
    expect((await client.query("select status from public.member_accommodation_requests where id=$1", [chair])).rows[0].status).toBe("approved");
    expect(steps(await history(member, chair))).toEqual([
      ["submitted", "under_review", "steward"],
      ["under_review", "approved", "steward"],
    ]);
    expect((await notices()).length).toBe(beforeRetry);
    // A key belongs to its caller's change of that one request: on another
    // request, or from another person, it is refused and changes nothing.
    for (const [actor, id, status] of [[staff, desk, "under_review"], [member, chair, "withdrawn"]]) {
      const reused = await transition(actor, id, status, "", lost);
      expect(reused.code).toBe("22023");
      expect(reused.message).toContain("idempotency key already used");
    }
    expect((await client.query("select status from public.member_accommodation_requests where id=$1", [desk])).rows[0].status).toBe("approved");
    expect((await client.query("select status from public.member_accommodation_requests where id=$1", [chair])).rows[0].status).toBe("approved");
    expect((await notices()).length).toBe(beforeRetry);

    // #14122: the history names each change by id, and the reasons read gives
    // each change's sealed reason (only the changes that have one), bound to
    // this request, to the member who owns it and the stewards who
    // cover that member. Anyone else, and a restricted PIN session (the
    // card's own rule, policy member_pin_step_up), is refused as not found.
    const reasons = (actor, id) => as(actor, "select public.list_member_accommodation_history_reasons($1) result", [id]);
    const words = (result) => result.rows[0].result.map(({ id, envelope }) => [id,
      revealRow("member_accommodation_requests", { id: desk, organization_id: org, encrypted_content: { staff_note: envelope } }, ring).staff_note]);
    const named = (await history(member, desk)).rows[0].result;
    expect(named.map((entry) => entry.id)).toEqual((await client.query(
      "select id::text from private.member_accommodation_status_history where request_id=$1 order by position", [desk])).rows.map((row) => row.id));
    const opened = [[named[1].id, "Synthetic: no budget this quarter."], [named[2].id, "Synthetic: budget found."]];
    for (const actor of [member, staff]) {
      const read = await reasons(actor, desk);
      expect(read.code, read.message).toBeUndefined();
      expect(words(read)).toEqual(opened);
    }
    expect((await reasons(member, room)).rows[0].result).toEqual([]);
    for (const actor of [otherMember, otherStaff]) {
      const refused = await reasons(actor, desk);
      expect(refused.code).toBe("22023");
      expect(refused.message).toContain("request not found");
    }
    await client.query("insert into private.member_pin_sessions(session_id,user_id) values($1,$2)", [sessions.get(member), member]);
    expect((await reasons(member, desk)).code).toBe("22023");
    expect((await as(member, "select count(*)::int n from public.member_accommodation_requests where id=$1", [desk])).rows[0].n).toBe(0);
    await client.query("delete from private.member_pin_sessions where session_id=$1", [sessions.get(member)]);
    expect(words(await reasons(member, desk))).toEqual(opened);

    // The history table is closed to every Data API role.
    expect((await as(staff, "select count(*) from private.member_accommodation_status_history")).code).toBe("42501");
  } finally {
    await client.query("rollback").catch(() => {});
    await client.end();
  }
}, 60_000);

// Ledger 1629 (20261211040000): the transition's contract lists authenticated
// alone, so anon and service_role (kept by hosted default privileges) cannot
// call it directly.
databaseIt("lets only signed-in callers run the accommodation transition (ledger 1629)", async () => {
  const client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL) });
  await client.connect();
  try {
    const fn = "public.transition_member_accommodation_request(uuid, text, text, uuid)";
    const { rows } = await client.query(
      "select r.role, pg_catalog.has_function_privilege(r.role, $1, 'EXECUTE') allowed from unnest(array['authenticated','anon','service_role']) r(role) order by r.role",
      [fn],
    );
    expect(rows).toEqual([
      { role: "anon", allowed: false },
      { role: "authenticated", allowed: true },
      { role: "service_role", allowed: false },
    ]);
  } finally {
    await client.end();
  }
});
