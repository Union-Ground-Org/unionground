// @vitest-environment node
// Full migrated disposable database only; the stack is destroyed afterwards.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PROOF_FILES, assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { scopeFixtureSteward } from "./helpers/steward-unit-fixtures.js";

// REQ-UG-FORMS-DISCARD-DRAFT-AND-TEMPLATE-SIGNATURE-20261111 (#8281): discard only.
const migration = readFileSync(new URL("../supabase/migrations/20261120020852_forms_discard_draft.sql", import.meta.url), "utf8");
// #12411 (saved form drafts line): a discarded draft is archived, listed for
// its author and restored as a draft.
const archive = readFileSync(new URL("../supabase/migrations/20261206093700_archive_member_form_drafts.sql", import.meta.url), "utf8");
const runner = readFileSync(new URL("../scripts/run-required-db-proofs.mjs", import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));

describe("discarding a saved form draft (static)", () => {
  it("lets a member delete only their own never-submitted draft", () => {
    expect(migration).toContain("if not found or rec.user_id <> caller or rec.status <> 'draft'\n     or rec.submitted_at is not null or rec.case_id is not null then\n    raise exception 'form not found' using errcode = '22023';");
    expect(migration).toContain("perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);");
    expect(migration).toContain("revoke all on function public.discard_form_draft(uuid) from public, anon, service_role;");
    expect(migration).toContain("grant execute on function public.discard_form_draft(uuid) to authenticated;");
  });

  // Rebuilt on the newest bodies (stamp 20261113135000): each replaced
  // function keeps the reviewed-content check its newer migration added, the
  // dropped two-argument approve_form is not recreated, and save_form_draft is
  // left to 20261113114500, whose save naming its form is refused once that
  // form is no longer the caller's open draft.
  it("archives instead of deleting, and keeps every writer's draft-only rule", () => {
    expect(archive).toContain("set status = 'archived', archived_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.now()");
    // The one delete left is the fallback for a draft the per-unit trigger
    // refuses to re-stamp (a chapter or unit its author has left).
    expect(archive.match(/delete from public\.member_forms/gu)).toHaveLength(1);
    expect(archive.indexOf("delete from public.member_forms")).toBeGreaterThan(archive.indexOf("exception when insufficient_privilege then"));
    expect(archive).toContain("using (public.form_is_owned_by_caller(form_id) or not private.member_form_is_archived(form_id));");
    expect(archive).toContain("check (status in ('draft', 'submitted', 'in_review', 'approved', 'returned', 'archived'))");
    expect(archive).toContain("using (status <> 'archived' or user_id = (select auth.uid()))");
    expect(archive).toContain("raise exception 'form restore not authorized' using errcode = '42501';");
    for (const name of ["list_my_archived_member_forms(timestamptz, uuid)", "restore_member_form_draft(uuid)"]) {
      expect(archive).toContain(`revoke all on function public.${name} from public, anon, authenticated, service_role;`);
      expect(archive).toContain(`grant execute on function public.${name} to authenticated;`);
    }
  });

  it("is in the proof lane and the contract", () => {
    expect(PROOF_FILES).toContain("tests/forms-discard-draft-db.test.js");
    expect(runner).toContain('RUN_FORMS_DISCARD_DB_TESTS: "1"');
    expect(contract.functions.find((fn) => fn.sig === "public.discard_form_draft(p_form_id uuid)")?.exec).toBe("authenticated");
  });
});

const live = process.env.RUN_FORMS_DISCARD_DB_TESTS === "1" ? describe : describe.skip;

live("discarding a saved form draft (live)", () => {
  let admin, member, other, steward;
  const ids = {
    member: randomUUID(), other: randomUUID(), steward: randomUUID(), org: randomUUID(),
    memberSession: randomUUID(), otherSession: randomUUID(), stewardSession: randomUUID(),
  };
  const chapter = `fdts-${ids.org.slice(0, 8)}`;
  const strokes = JSON.stringify([[{ x: 0, y: 0 }, { x: 1, y: 1 }]]);
  const asUser = async (client, user, session) => {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated", session_id: session, aal: "aal2" })]);
    await client.query("set local role authenticated");
  };
  const call = async (client, user, session, sql, values = []) => {
    await asUser(client, user, session);
    try {
      const result = await client.query(sql, values);
      await client.query("commit");
      return { rows: result.rows };
    } catch (error) {
      await client.query("rollback");
      return { code: error.code, message: error.message, hint: error.hint ?? null };
    }
  };
  async function authUser(user, session) {
    await admin.query("insert into auth.users(id,email) values($1,$2)", [user, `${user}@forms-discard-proof.invalid`]);
    await admin.query("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),'aal2')", [session, user]);
    await admin.query("insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at) values($1,$2,'Synthetic factor','totp','verified',now(),now())", [randomUUID(), user]);
  }
  async function enroll(user, role) {
    await admin.query("insert into public.organization_memberships(organization_id,user_id,status) values($1,$2,'active')", [ids.org, user]);
    await admin.query("insert into public.member_chapter_memberships(user_id,chapter_id,status,pinned,last_selected_at) values($1,$2,'active',true,now())", [user, chapter]);
    await admin.query("update public.member_profiles set chapter_id=$2 where id=$1", [user, chapter]);
    if (role) {
      await admin.query("insert into public.member_roles(user_id,role,chapter_id) values($1,$2,$3)", [user, role, chapter]);
      await admin.query("insert into public.member_role_chapters(user_id,role,chapter_id) values($1,$2,$3)", [user, role, chapter]);
      // Every steward has a unit (20261113115000); the grant commits with it.
      if (role === "steward") await scopeFixtureSteward(admin, user, chapter);
    }
  }
  // A complete draft of `templateKey` saved through save_form_draft.
  async function completeDraft(client, user, session, templateKey) {
    const keys = (await admin.query(
      "select private.form_required_keys(t.key, t.version) k from public.form_templates t where t.key=$1 and t.active order by t.version desc limit 1",
      [templateKey],
    )).rows[0].k;
    const answers = Object.fromEntries(keys.map((key) => [key, "proof answer"]));
    const saved = await call(client, user, session, "select public.save_form_draft($1,$2::jsonb,0) as id", [templateKey, JSON.stringify(answers)]);
    expect(saved.code, saved.message).toBeUndefined();
    return saved.rows[0].id;
  }
  const row = async (formId) => (await admin.query("select status from public.member_forms where id=$1", [formId])).rows[0] ?? null;
  const filingStatus = async (formId) => (await call(member, ids.member, ids.memberSession, "select public.get_form_filing_status($1) s", [formId])).rows?.[0]?.s;

  beforeAll(async () => {
    const url = assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    [admin, member, other, steward] = [0, 1, 2, 3].map(() => new pg.Client({ connectionString: url }));
    await Promise.all([admin, member, other, steward].map((client) => client.connect()));
    await admin.query("begin");
    await authUser(ids.member, ids.memberSession);
    await admin.query("insert into public.organizations(id,slug,name,created_by) values($1,$2,$2,$3)", [ids.org, chapter, ids.member]);
    await admin.query("insert into public.chapters(id,name,slug,organization_id,is_default,order_index) values($1,$1,$1,$2,false,9908)", [chapter, ids.org]);
    await admin.query("insert into public.org_security_policy(id,organization_id,require_staff_mfa) values(true,$1,false)", [ids.org]);
    await enroll(ids.member, null);
    await authUser(ids.other, ids.otherSession);
    await enroll(ids.other, null);
    await authUser(ids.steward, ids.stewardSession);
    await enroll(ids.steward, "steward");
    await admin.query("commit");
  });
  afterAll(async () => {
    try {
      await admin.query("delete from public.member_forms where user_id = any($1::uuid[])", [[ids.member, ids.other]]);
    } finally {
      await Promise.all([admin, member, other, steward].map((client) => client?.end()));
    }
  });

  it("discards the member's own draft with its signature, and refuses anyone else's the same way as a missing one", async () => {
    const formId = await completeDraft(member, ids.member, ids.memberSession, "grievance");
    expect((await call(member, ids.member, ids.memberSession, "select public.sign_member_form($1,$2::jsonb,true)", [formId, strokes])).code).toBeUndefined();
    const foreign = await call(other, ids.other, ids.otherSession, "select public.discard_form_draft($1)", [formId]);
    expect(foreign.code).toBe("22023");
    expect(foreign.message).toContain("form not found");
    const missing = await call(other, ids.other, ids.otherSession, "select public.discard_form_draft($1)", [randomUUID()]);
    expect([missing.code, missing.message]).toEqual([foreign.code, foreign.message]);
    expect(await row(formId)).toEqual({ status: "draft" });

    const own = await call(member, ids.member, ids.memberSession, "select public.discard_form_draft($1) r", [formId]);
    expect(own.code, own.message).toBeUndefined();
    // #12411: archived with its signature, not deleted.
    expect(own.rows[0].r).toEqual({ formId, discarded: true, archived: true });
    expect(await row(formId)).toEqual({ status: "archived" });
    expect((await admin.query("select count(*)::int n from private.member_form_signatures where form_id=$1", [formId])).rows[0].n).toBe(1);
    const again = await call(member, ids.member, ids.memberSession, "select public.discard_form_draft($1)", [formId]);
    expect([again.code, again.message]).toEqual(["22023", "form not found"]);
  });

  it("never discards a form once it was submitted", async () => {
    const formId = await completeDraft(member, ids.member, ids.memberSession, "grievance");
    expect((await call(member, ids.member, ids.memberSession, "select public.sign_member_form($1,$2::jsonb,true)", [formId, strokes])).code).toBeUndefined();
    const submitted = await call(member, ids.member, ids.memberSession, "select public.submit_form($1)", [formId]);
    expect(submitted.code, submitted.message).toBeUndefined();
    const late = await call(member, ids.member, ids.memberSession, "select public.discard_form_draft($1)", [formId]);
    expect([late.code, late.message]).toEqual(["22023", "form not found"]);
    expect(await row(formId)).toEqual({ status: "submitted" });
  });

  it("refuses a save naming a discarded draft, while an unbound save still starts a new one", async () => {
    const bound = (formId, answers, client = member, user = ids.member, session = ids.memberSession, templateKey = "grievance") =>
      call(client, user, session, "select public.save_form_draft($1,$2::jsonb,1,$3) as id", [templateKey, JSON.stringify(answers), formId]);
    const inProgress = async () => (await admin.query(
      "select id from public.member_forms where user_id=$1 and template_key='grievance' and status in ('draft','returned')", [ids.member])).rows.map((r) => r.id);
    const formId = await completeDraft(member, ids.member, ids.memberSession, "grievance");

    const kept = await bound(formId, { narrative: "Edited in tab A" });
    expect(kept.code, kept.message).toBeUndefined();
    expect(kept.rows[0].id).toBe(formId);
    expect((await admin.query("select answers->>'narrative' n from public.member_forms where id=$1", [formId])).rows[0].n).toBe("Edited in tab A");

    // Tab B discards (archives) it; tab A's pending autosave arrives afterwards.
    expect((await call(member, ids.member, ids.memberSession, "select public.discard_form_draft($1)", [formId])).code).toBeUndefined();
    const late = await bound(formId, { narrative: "Discarded answers" });
    expect([late.code, late.message]).toEqual(["PT409", "form no longer editable"]);
    expect(await inProgress()).toEqual([]);

    // A new, unbound draft still saves, and is not anyone else's to write.
    const fresh = await call(member, ids.member, ids.memberSession, "select public.save_form_draft('grievance','{}'::jsonb,0) as id");
    expect(fresh.code, fresh.message).toBeUndefined();
    expect(fresh.rows[0].id).not.toBe(formId);
    expect(await inProgress()).toEqual([fresh.rows[0].id]);
    const foreign = await bound(fresh.rows[0].id, { narrative: "Not mine" }, other, ids.other, ids.otherSession);
    // Someone else's form reads exactly like a discarded one.
    expect([foreign.code, foreign.message]).toEqual(["PT409", "form no longer editable"]);
    const wrongTemplate = await bound(fresh.rows[0].id, {}, member, ids.member, ids.memberSession, "service_request");
    expect(wrongTemplate.code).toBe("PT409");
    expect((await admin.query("select answers from public.member_forms where id=$1", [fresh.rows[0].id])).rows[0].answers).toEqual({});
  });

  // #12411: the author lists the archived draft and restores it as a draft.
  // Nobody else sees or restores it, nothing writes into it while archived,
  // and a restore checks the author's chapter membership and open drafts.
  it("lists an archived draft for its author only and restores it as a draft after checking again", async () => {
    const list = async (client = member, user = ids.member, session = ids.memberSession) =>
      call(client, user, session, "select public.list_my_archived_member_forms() v");
    const restore = (formId, client = member, user = ids.member, session = ids.memberSession) =>
      call(client, user, session, "select public.restore_member_form_draft($1) v", [formId]);
    const formId = await completeDraft(member, ids.member, ids.memberSession, "service_request");
    expect((await call(member, ids.member, ids.memberSession, "select public.sign_member_form($1,$2::jsonb,true)", [formId, strokes])).code).toBeUndefined();
    expect((await call(member, ids.member, ids.memberSession, "select public.discard_form_draft($1)", [formId])).code).toBeUndefined();

    const listed = await list();
    expect(listed.code, listed.message).toBeUndefined();
    expect(listed.rows[0].v.forms).toContainEqual(expect.objectContaining({ id: formId, templateKey: "service_request" }));
    expect(listed.rows[0].v.forms.find((form) => form.id === formId)).not.toHaveProperty("answers");
    expect((await list(other, ids.other, ids.otherSession)).rows[0].v.forms.map((form) => form.id)).not.toContain(formId);
    // The table itself shows the archived row to its author only.
    expect((await call(other, ids.other, ids.otherSession, "select count(*)::int n from public.member_forms where id=$1", [formId])).rows[0].n).toBe(0);
    expect((await call(steward, ids.steward, ids.stewardSession, "select count(*)::int n from public.member_forms where id=$1", [formId])).rows[0].n).toBe(0);
    expect((await call(member, ids.member, ids.memberSession, "select status from public.member_forms where id=$1", [formId])).rows).toEqual([{ status: "archived" }]);

    // Nothing saves, signs or submits into an archived draft.
    const save = await call(member, ids.member, ids.memberSession, "select public.save_form_draft('service_request','{}'::jsonb,1,$1) id", [formId]);
    expect([save.code, save.message]).toEqual(["PT409", "form no longer editable"]);
    const sign = await call(member, ids.member, ids.memberSession, "select public.sign_member_form($1,$2::jsonb,true)", [formId, strokes]);
    expect(sign.code).toBe("22023");
    const submit = await call(member, ids.member, ids.memberSession, "select public.submit_form($1)", [formId]);
    expect(submit.code).toBe("22023");
    // The action log is closed to members here, so an archived draft is never counted as filed.
    expect((await call(member, ids.member, ids.memberSession,
      "insert into public.member_action_log(user_id,action_key,action_kind) values($1,$2,'form')", [ids.member, `form-${formId}`])).code).toBe("42501");
    expect((await admin.query("select count(*)::int n from public.member_action_log where user_id=$1 and action_key=$2", [ids.member, `form-${formId}`])).rows[0].n).toBe(0);
    expect((await admin.query("select count(*)::int n from public.member_point_events where user_id=$1 and action_key=$2", [ids.member, `form-${formId}`])).rows[0].n).toBe(0);

    // Someone else's restore reads like a missing form.
    const foreign = await restore(formId, other, ids.other, ids.otherSession);
    const missing = await restore(randomUUID(), other, ids.other, ids.otherSession);
    expect([foreign.code, foreign.message]).toEqual(["22023", "form not found"]);
    expect([missing.code, missing.message]).toEqual([foreign.code, foreign.message]);

    // A new draft of the same form may start; the archived one waits for it.
    const fresh = await call(member, ids.member, ids.memberSession, "select public.save_form_draft('service_request','{}'::jsonb,0) id");
    expect(fresh.code, fresh.message).toBeUndefined();
    const blocked = await restore(formId);
    expect([blocked.code, blocked.message]).toEqual(["22023", "another draft of this form is open"]);
    expect((await call(member, ids.member, ids.memberSession, "select public.discard_form_draft($1)", [fresh.rows[0].id])).code).toBeUndefined();

    // A draft started in a chapter is not restored once the author's
    // membership of that chapter lapsed. While per-unit settings are held a
    // new draft carries no chapter, so the fixture stamps one directly.
    await admin.query("update public.member_forms set settings_scope=$2::jsonb where id=$1", [formId, JSON.stringify({ chapterId: chapter })]);
    await admin.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [ids.member, chapter]);
    const lapsed = await restore(formId);
    await admin.query("update public.member_chapter_memberships set status='active', revoked_at=null where user_id=$1 and chapter_id=$2", [ids.member, chapter]);
    await admin.query("update public.member_forms set settings_scope='{}'::jsonb where id=$1", [formId]);
    expect([lapsed.code, lapsed.message]).toEqual(["42501", "form restore not authorized"]);

    const restored = await restore(formId);
    expect(restored.code, restored.message).toBeUndefined();
    expect(restored.rows[0].v).toEqual({ formId, restored: true });
    expect((await admin.query("select status, archived_at from public.member_forms where id=$1", [formId])).rows).toEqual([{ status: "draft", archived_at: null }]);
    expect((await admin.query("select count(*)::int n from private.member_form_signatures where form_id=$1", [formId])).rows[0].n).toBe(1);
    expect((await list()).rows[0].v.forms.map((form) => form.id)).not.toContain(formId);
    const twice = await restore(formId);
    expect([twice.code, twice.message]).toEqual(["22023", "form not found"]);
  });

  // #12411: an invitation on an archived draft is
  // read by the draft's author only, so an invitee never holds a request they
  // cannot preview or answer; it returns with the draft.
  it("hides co-signer invitations on an archived draft from the invitee until it is restored", async () => {
    const invitee = `${ids.other}@forms-discard-proof.invalid`;
    const seenByInvitee = async (formId) => {
      await other.query("begin");
      await other.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: ids.other, email: invitee, role: "authenticated", session_id: ids.otherSession, aal: "aal2" })]);
      await other.query("set local role authenticated");
      const rows = (await other.query("select count(*)::int n from public.member_form_cosigners where form_id=$1", [formId])).rows[0].n;
      await other.query("commit");
      return rows;
    };
    const formId = await completeDraft(member, ids.member, ids.memberSession, "alliance_grievance");
    const invited = await call(member, ids.member, ids.memberSession, "select public.invite_cosigner($1,$2) v", [formId, invitee]);
    expect(invited.code, invited.message).toBeUndefined();
    expect(await seenByInvitee(formId)).toBe(1);
    expect((await call(member, ids.member, ids.memberSession, "select public.discard_form_draft($1)", [formId])).code).toBeUndefined();
    expect(await seenByInvitee(formId)).toBe(0);
    expect((await call(member, ids.member, ids.memberSession, "select count(*)::int n from public.member_form_cosigners where form_id=$1", [formId])).rows[0].n).toBe(1);
    expect((await call(member, ids.member, ids.memberSession, "select public.restore_member_form_draft($1) v", [formId])).code).toBeUndefined();
    expect(await seenByInvitee(formId)).toBe(1);
  });
});
