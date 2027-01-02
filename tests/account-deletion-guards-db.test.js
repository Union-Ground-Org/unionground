// @vitest-environment node
//
// Account deletion, step by step, on a migrated disposable database. Each case
// takes one guard of the flow and shows what happens to a person who does not
// meet it. Until December 24, 2026 only the typed phrase had such a case; the
// rest was proven by hand (scripts/verify-account-deletion-finalization-local.mjs)
// and by pinned function text, so a guard could be dropped with every test green.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";

const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;
const PHRASE = "select public.authorize_member_account_deletion('DELETE MY ACCOUNT') as value";
const sha = (text) => createHash("sha256").update(text).digest("hex");

live("account deletion guards on a disposable database", () => {
  let client;
  const q = async (text, values = []) => (await client.query(text, values)).rows;

  // One call as one role; a refused call leaves nothing behind.
  async function call(role, claims, text, values = []) {
    await q("savepoint one_call");
    try {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role, ...claims })]);
      await q(`set local role ${role}`);
      const value = (await q(text, values))[0]?.value;
      await q("reset role");
      await q("release savepoint one_call");
      return { value };
    } catch (error) {
      await q("rollback to savepoint one_call");
      await q("release savepoint one_call");
      return { code: error.code, message: error.message };
    }
  }
  const service = (text, values) => call("service_role", {}, text, values);
  const authorize = (person, claims = {}) => call("authenticated",
    { sub: person.id, session_id: person.session, aal: person.aal, ...claims }, PHRASE);
  const claim = (request, user, token) => service("select public.claim_member_account_deletion($1,$2,$3) as value", [request, user, token]);
  const finish = (request, token, ok = true, reason = null) => service("select public.finalize_member_account_deletion($1,$2,$3,$4) as value", [request, token, ok, reason]);
  const mark = (request) => service("select public.mark_member_account_deletion_auth_completed($1) as value", [request]);
  const audited = async (request) => (await service("select public.member_account_deletion_has_terminal_audit($1) as value", [request])).value;
  const row = async (request) => (await q("select * from private.member_account_deletions where id=$1", [request]))[0];
  const events = async (request) => (await q(`select audit.event_type from private.member_account_lifecycle_audit audit
    join private.member_account_deletions request on request.subject_hash = audit.subject_hash
    where request.id = $1 order by audit.id`, [request])).map((entry) => entry.event_type);

  async function signIn(id, { aal = "aal1", method = "password", minutesAgo = 0 } = {}) {
    const session = randomUUID();
    await q("insert into auth.sessions(id,user_id,created_at,updated_at,aal) values($1,$2,now(),now(),$3)", [session, id, aal]);
    await q(`insert into auth.mfa_amr_claims(id,session_id,authentication_method,created_at,updated_at)
      values($1,$2,$3,now()-make_interval(mins=>$4),now()-make_interval(mins=>$4))`, [randomUUID(), session, method, minutesAgo]);
    return session;
  }
  const factor = (id, type = "totp", status = "verified") => q(`insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,created_at,updated_at)
    values($1,$2,'Deletion proof',$3,$4,now(),now())`, [randomUUID(), id, type, status]);
  async function person({ twoStep = false, ...session } = {}) {
    const id = randomUUID();
    await q("insert into auth.users(id,email,email_confirmed_at,created_at) values($1,$2,now(),now())", [id, `${id}@example.invalid`]);
    if (twoStep) await factor(id);
    return { id, aal: session.aal ?? "aal1", session: await signIn(id, session) };
  }
  const lock = (id) => q("insert into private.member_mfa_recovery_locks(user_id,claim_token_hash) values($1,$2)", [id, sha(id)]);
  const ready = async () => {
    const member = await person();
    const { value } = await authorize(member);
    return { member, request: value.requestId, token: value.deletionToken };
  };

  beforeAll(async () => {
    client = new pg.Client({ connectionString: assertDisposableProofUrl(process.env.SUPABASE_DB_URL), ssl: false, application_name: "account-deletion-guards-proof" });
    await client.connect();
    await q("begin");
    await q("set local statement_timeout = '60s'");
    await q("set local lock_timeout = '15s'");
  }, 120_000);
  beforeEach(async () => { await q("savepoint one_case"); });
  afterEach(async () => { await q("rollback to savepoint one_case"); });
  afterAll(async () => {
    await client?.query("rollback").catch(() => {});
    await client?.end();
  });

  describe("asking for the deletion", () => {
    it("accepts a password sign-in on this session under ten minutes old, and stores only hashes", async () => {
      const member = await person();
      const { value } = await authorize(member);
      expect(value).toMatchObject({ userId: member.id, expiresInSeconds: 300, deletionToken: expect.stringMatching(/^[0-9a-f]{64}$/) });
      const stored = await row(value.requestId);
      expect(stored).toMatchObject({ status: "authorized", token_hash: sha(value.deletionToken) });
      expect(JSON.stringify(stored)).not.toContain(member.id);
      expect(JSON.stringify(stored)).not.toContain(value.deletionToken);
      expect(await events(value.requestId)).toEqual(["deletion_authorized"]);
    });

    it.each([
      ["a sign-in older than ten minutes", { minutesAgo: 11 }],
      ["a one-time code session, which a PIN sign-in is", { method: "otp" }],
      ["a magic link session", { method: "magiclink" }],
    ])("refuses %s", async (_name, session) => {
      expect(await authorize(await person(session))).toEqual({ code: "42501", message: "recent sign-in verification required" });
    });

    it("refuses somebody else's fresh session, a session that ended, and a missing or malformed one", async () => {
      const member = await person({ minutesAgo: 30 });
      const other = await person();
      const ended = await person();
      await q("delete from auth.sessions where id=$1", [ended.session]);
      expect(await authorize(member, { session_id: other.session })).toMatchObject({ code: "42501" });
      expect(await authorize(ended)).toMatchObject({ code: "42501" });
      for (const session_id of [undefined, "", "not-a-session"]) {
        expect(await authorize(member, { session_id })).toEqual({ code: "42501", message: "recent second-factor verification required" });
      }
      expect(await call("authenticated", {}, PHRASE)).toEqual({ code: "42501", message: "authentication required" });
      expect(await call("anon", {}, PHRASE)).toMatchObject({ code: "42501" });
    });

    it("does not take a fresh sign-in on another device for this session's own", async () => {
      const member = await person({ minutesAgo: 30 });
      await signIn(member.id);
      expect(await authorize(member)).toEqual({ code: "42501", message: "recent sign-in verification required" });
      const careful = await person({ twoStep: true, aal: "aal2", method: "totp", minutesAgo: 30 });
      await signIn(careful.id, { aal: "aal2", method: "totp" });
      expect(await authorize(careful)).toEqual({ code: "42501", message: "recent second-factor verification required" });
    });

    it("refuses while an account recovery holds the account, whatever the session says", async () => {
      for (const member of [await person(), await person({ twoStep: true, aal: "aal2", method: "totp" })]) {
        await lock(member.id);
        expect(await authorize(member)).toMatchObject({ code: "42501" });
      }
    });

    it("stops for everyone when the member hash can no longer be trusted", async () => {
      const member = await person();
      const refused = { code: "55000", message: "account lifecycle subject-hash contract unavailable or changed" };
      await q("savepoint changed_hash");
      await q("alter function private.member_lifecycle_subject_hash(uuid) volatile");
      expect(await authorize(member)).toEqual(refused);
      expect(await service("select public.reconcile_pending_account_deletions(25) as value")).toEqual(refused);
      await q("rollback to savepoint changed_hash");
      await q("savepoint changed_hash");
      await q("create or replace function private.member_lifecycle_subject_hash(p_user_id uuid) returns text language sql stable security definer set search_path = '' as $$ select 'same for everybody' $$");
      expect(await authorize(member)).toEqual(refused);
      expect(await service("select public.reconcile_pending_account_deletions(25) as value")).toEqual(refused);
      await q("rollback to savepoint changed_hash");
    });

    it("asks a member with two-step sign-in for a fresh code on this session, not for a password", async () => {
      const refused = { code: "42501", message: "recent second-factor verification required" };
      expect((await authorize(await person({ twoStep: true, aal: "aal2", method: "totp" }))).value).toBeTruthy();
      expect(await authorize(await person({ twoStep: true, aal: "aal2", method: "totp", minutesAgo: 11 }))).toEqual(refused);
      expect(await authorize(await person({ twoStep: true, aal: "aal2", method: "password" }))).toEqual(refused);
      expect(await authorize(await person({ twoStep: true, aal: "aal1", method: "password" }))).toEqual(refused);
      // The token says two-step, the stored session does not.
      const claimed = await person({ twoStep: true, aal: "aal1", method: "totp" });
      expect(await authorize(claimed, { aal: "aal2" })).toEqual(refused);
    });

    it("goes by the password when two-step sign-in was started but never finished, is of another kind, or is somebody else's", async () => {
      await person({ twoStep: true });
      const begun = await person();
      await factor(begun.id, "totp", "unverified");
      const phone = await person();
      await factor(phone.id, "phone");
      for (const member of [begun, phone, await person()]) expect((await authorize(member)).value).toBeTruthy();
    });

    it("keeps one open request per member and closes one that ran out", async () => {
      const { member, request } = await ready();
      expect(await authorize(member)).toEqual({ code: "55000", message: "deletion already in progress" });
      await q("update private.member_account_deletions set authorized_at=now()-interval '9 minutes', expires_at=now()-interval '1 minute' where id=$1", [request]);
      const next = (await authorize(member)).value;
      expect(next.requestId).not.toBe(request);
      expect(await row(request)).toMatchObject({ status: "failed", failure_code: "authorization-expired" });
      // Another member's request is not in the way, and is not closed, not even an expired one.
      const other = await ready();
      expect(await row(next.requestId)).toMatchObject({ status: "authorized" });
      await q("update private.member_account_deletions set authorized_at=now()-interval '9 minutes', expires_at=now()-interval '1 minute' where id=$1", [other.request]);
      await ready();
      expect(await row(other.request)).toMatchObject({ status: "authorized" });
    });

    it("gives up on a removal that hangs for ten minutes, but never on one whose sign-in is already gone", async () => {
      const { member, request, token } = await ready();
      await claim(request, member.id, token);
      expect(await authorize(member)).toMatchObject({ code: "55000" });
      await q("update private.member_account_deletions set claimed_at=now()-interval '11 minutes' where id=$1", [request]);
      await q("savepoint sign_in_gone");
      await mark(request);
      expect(await authorize(member)).toMatchObject({ code: "55000", message: "deletion already in progress" });
      await q("rollback to savepoint sign_in_gone");
      expect((await authorize(member)).value).toBeTruthy();
      expect(await row(request)).toMatchObject({ status: "failed", failure_code: "processing-timeout" });
    });
  });

  describe("claiming it for the removal", () => {
    const refused = { value: { claimed: false } };

    it("needs the right token, the right member and an open, unexpired request, and works once", async () => {
      const { member, request, token } = await ready();
      const other = await ready();
      expect(await claim(request, member.id, other.token)).toEqual(refused);
      expect(await claim(request, other.member.id, token)).toEqual(refused);
      expect(await claim(other.request, member.id, token)).toEqual(refused);
      for (const bad of [null, "", token.slice(1), token.toUpperCase().replace(/^./, "G"), `${token}0`]) {
        expect(await claim(request, member.id, bad)).toEqual(refused);
      }
      expect(await claim(null, member.id, token)).toEqual(refused);
      expect(await claim(randomUUID(), member.id, token)).toEqual(refused);
      expect(await claim(request, null, token)).toEqual(refused);
      expect(await row(request)).toMatchObject({ status: "authorized", claimed_at: null });
      expect(await claim(request, member.id, token)).toEqual({ value: { claimed: true } });
      expect(await claim(request, member.id, token)).toEqual(refused);
      expect(await events(request)).toEqual(["deletion_authorized", "deletion_claimed"]);
      expect(await row(other.request)).toMatchObject({ status: "authorized" });
    });

    it("refuses a request that ran out", async () => {
      const { member, request, token } = await ready();
      await q("update private.member_account_deletions set authorized_at=now()-interval '9 minutes', expires_at=now() where id=$1", [request]);
      expect(await claim(request, member.id, token)).toEqual(refused);
      expect(await row(request)).toMatchObject({ status: "authorized" });
    });
  });

  describe("recording the result", () => {
    it("needs a claimed request and its own token, and records the end once", async () => {
      const { member, request, token } = await ready();
      const refused = { value: { recorded: false } };
      expect(await finish(request, token)).toEqual(refused);
      await claim(request, member.id, token);
      const other = await ready();
      expect(await finish(request, other.token)).toEqual(refused);
      expect(await finish(request, null)).toEqual(refused);
      expect(await finish(null, token)).toEqual(refused);
      expect(await finish(randomUUID(), token)).toEqual(refused);
      expect(await row(request)).toMatchObject({ status: "processing" });
      expect(await audited(request)).toEqual({ audited: false });
      expect(await finish(request, token)).toEqual({ value: { recorded: true } });
      expect(await finish(request, token, false, "auth-delete-refused")).toEqual(refused);
      expect(await row(request)).toMatchObject({ status: "completed", failure_code: null });
      expect(await events(request)).toEqual(["deletion_authorized", "deletion_claimed", "deletion_completed"]);
      expect(await audited(request)).toEqual({ audited: true });
      expect(await audited(other.request)).toEqual({ audited: false });
      expect(await audited(null)).toEqual({ audited: false });
    });

    it("records a failure as a failure, keeps the two known reasons and no other text", async () => {
      for (const [given, kept] of [["auth-delete-refused", "auth-delete-refused"], ["auth-service-unavailable", "auth-service-unavailable"], ["someone@example.invalid", "unknown"]]) {
        const { member, request, token } = await ready();
        await claim(request, member.id, token);
        expect(await finish(request, token, false, given)).toEqual({ value: { recorded: true } });
        expect(await row(request)).toMatchObject({ status: "failed", failure_code: kept });
        expect((await events(request)).at(-1)).toBe("deletion_failed");
        expect(await audited(request)).toEqual({ audited: true });
      }
    });

    it("marks the sign-in as removed only for a claimed request, and only once", async () => {
      const { member, request, token } = await ready();
      const other = await ready();
      await claim(other.request, other.member.id, other.token);
      expect(await mark(request)).toEqual({ value: { marked: false } });
      await claim(request, member.id, token);
      expect(await mark(null)).toEqual({ value: { marked: false } });
      expect(await mark(request)).toEqual({ value: { marked: true } });
      expect(await mark(request)).toEqual({ value: { marked: false } });
      expect((await row(other.request)).auth_deleted_at).toBeNull();
    });

    it("does not call an end audited when its audit line is missing", async () => {
      const { member, request, token } = await ready();
      await claim(request, member.id, token);
      await finish(request, token);
      await q("savepoint audit_line");
      await q("alter table private.member_account_lifecycle_audit disable trigger user");
      await q(`delete from private.member_account_lifecycle_audit where event_type='deletion_completed'
        and subject_hash=(select subject_hash from private.member_account_deletions where id=$1)`, [request]);
      expect(await audited(request)).toEqual({ audited: false });
      await q("rollback to savepoint audit_line");
    });
  });

  describe("finishing what a lost answer left open", () => {
    const reconcile = () => service("select public.reconcile_pending_account_deletions(25) as value");

    it("completes a claimed request only when the sign-in is really gone", async () => {
      await reconcile();
      const living = await ready();
      await claim(living.request, living.member.id, living.token);
      const marked = await ready();
      await claim(marked.request, marked.member.id, marked.token);
      await mark(marked.request);
      const unclaimed = await ready();
      expect(await reconcile()).toEqual({ value: 1 });
      expect(await row(marked.request)).toMatchObject({ status: "completed" });
      expect((await events(marked.request)).at(-1)).toBe("deletion_completed");
      expect(await row(living.request)).toMatchObject({ status: "processing", auth_deleted_at: null });
      expect(await row(unclaimed.request)).toMatchObject({ status: "authorized" });
      expect(await reconcile()).toEqual({ value: 0 });
    });

    it("finds a sign-in that is gone although nobody could record it", async () => {
      await reconcile();
      const { member, request, token } = await ready();
      await claim(request, member.id, token);
      expect(await reconcile()).toEqual({ value: 0 });
      await q("delete from auth.users where id=$1", [member.id]);
      expect(await reconcile()).toEqual({ value: 1 });
      expect(await row(request)).toMatchObject({ status: "completed" });
      expect((await row(request)).auth_deleted_at).not.toBeNull();
    });

    it("leaves a request alone whose member hash was made with another key", async () => {
      await reconcile();
      const { member, request, token } = await ready();
      await claim(request, member.id, token);
      await q("update private.member_account_deletions set subject_hash=$2, subject_hash_key_fingerprint=$3 where id=$1", [request, sha(randomUUID()), sha(randomUUID())]);
      expect(await reconcile()).toEqual({ value: 0 });
      expect(await row(request)).toMatchObject({ status: "processing", finalized_at: null, failure_code: "subject-key-rotated" });
    });
  });

  it("lets nobody but the server take any step after the request", async () => {
    const { member, request, token } = await ready();
    for (const [text, values] of [
      ["select public.claim_member_account_deletion($1,$2,$3) as value", [request, member.id, token]],
      ["select public.finalize_member_account_deletion($1,$2,true,null) as value", [request, token]],
      ["select public.mark_member_account_deletion_auth_completed($1) as value", [request]],
      ["select public.member_account_deletion_has_terminal_audit($1) as value", [request]],
      ["select public.reconcile_pending_account_deletions(25) as value", []],
      ["select public.record_account_deletion_reconcile_job_run($1,'completed',null) as value", [`account-deletion-${randomUUID()}`]],
    ]) {
      const claims = { sub: member.id, session_id: member.session, aal: "aal1" };
      expect(await call("authenticated", claims, text, values), text).toMatchObject({ code: "42501" });
      expect(await call("anon", {}, text, values), text).toMatchObject({ code: "42501" });
      // The function itself refuses too, should a later grant slip.
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "authenticated", ...claims })]);
      await q("savepoint as_owner");
      await expect(q(text, values), text).rejects.toMatchObject({ code: "42501", message: "service role required" });
      await q("rollback to savepoint as_owner");
    }
    expect(await row(request)).toMatchObject({ status: "authorized" });
  });

  it("takes only its own run numbers and named failures into the job record, and keeps the first end", async () => {
    const record = (run, status, failure = null) => service("select public.record_account_deletion_reconcile_job_run($1,$2,$3) as value", [run, status, failure]);
    const run = `account-deletion-${randomUUID()}`;
    for (const args of [[null, "completed"], ["other-job", "completed"], [run, null], [run, "done"], [run, "failed"], [run, "completed", "contract_drift"], [run, "failed", "someone@example.invalid"]]) {
      expect(await record(...args), JSON.stringify(args)).toEqual({ code: "22023", message: "invalid account deletion reconciliation run" });
    }
    const stored = async () => (await q("select status, failure_code, finished_at is not null as finished from public.organization_job_runs where job_name='account-deletion-reconcile-tick' and run_id=$1", [run]));
    expect((await record(run, "in_progress")).code).toBeUndefined();
    expect(await stored()).toEqual([{ status: "in_progress", failure_code: null, finished: false }]);
    expect((await record(run, "failed", "contract_drift")).code).toBeUndefined();
    expect((await record(run, "completed")).code).toBeUndefined();
    const another = `account-deletion-${randomUUID()}`;
    expect((await record(another, "failed", "reconcile_unavailable")).code).toBeUndefined();
    expect((await q("select failure_code from public.organization_job_runs where run_id=$1", [another]))[0].failure_code).toBe("reconcile_unavailable");
    expect(await stored()).toEqual([{ status: "failed", failure_code: "contract_drift", finished: true }]);
  });
});
