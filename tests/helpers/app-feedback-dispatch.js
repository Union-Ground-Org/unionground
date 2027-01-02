import { expect } from "vitest";
import { assertDisposableProofUrl } from "../../scripts/run-required-db-proofs.mjs";

// Callers open their own guarded transaction. Keep failures isolated,
// including a denied dispatch *after* a successful service-role issuance.
export async function feedbackQuery(db, text, values = [], as = null) {
  const role = as?.role ?? (as ? "authenticated" : "none");
  if (!["none", "authenticated", "anon", "service_role"].includes(role)) throw new Error("Unknown proof role");
  const claims = as?.id
    ? { sub: as.id, session_id: as.session, aal: as.aal ?? "aal2", role: "authenticated" }
    : as ? { role } : {};
  await db.query("savepoint feedback_call");
  let executing = false;
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
    await db.query(`set local role ${role}`);
    executing = true;
    const { rows } = await db.query(text, values);
    executing = false;
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims','{}',true)");
    return { ok: true, rows };
  } catch (error) {
    await db.query("rollback to savepoint feedback_call");
    if (!executing) throw error;
    // Keep only the exact raise site, never the raw context (SQL and values).
    // The checker also rejects pack/readiness changes; prove those separately.
    const packRefusal = /^PL\/pgSQL function private\.check_feedback_pack\(jsonb,text\) line \d+ at RAISE(?:\n|$)/u.test(error.where ?? "");
    return { ok: false, code: error.code, message: error.message, hint: error.hint, detail: error.detail,
      ...(packRefusal ? { packRefusal: true } : {}) };
  } finally {
    await db.query("release savepoint feedback_call");
  }
}

export function useFeedbackTicket(db, ticket, action, args, caller) {
  if (!caller || caller.role === "none") throw new Error("Dispatch requires an API role");
  return feedbackQuery(db, "select public.dispatch_app_feedback($1,$2,$3::jsonb) r", [ticket, action, args], caller);
}

// Exercise the DB's pack comparison and real version pin in disposable
// fixtures. The stamp supplies the gateway's three fields, not evidence that
// the four feedback paths are published or that deployment was verified.
export function createFeedbackFixture(stamp) {
  const { migrationId: release, contentSha256: content, versions } = stamp.release;
  const pack = { release, content, versions };
  const service = { role: "service_role" };

  async function enableFeedbackFixture(db) {
    const target = new URL(assertDisposableProofUrl(process.env.SUPABASE_DB_URL));
    const { host, port } = db.connectionParameters;
    if (host !== target.hostname || Number(port) !== Number(target.port)) throw new Error("Unexpected feedback fixture target");
    // The savepoint requires an outer transaction. Only the isolated
    // generation proof commits this change; ordinary suites roll it back.
    const ready = await feedbackQuery(db, "select public.legal_acceptance_pack_ready($1::jsonb) r", [versions], service);
    expect(ready).toEqual({ ok: true, rows: [{ r: true }] });
    const update = await db.query(`update private.app_feedback_release
      set chapter_retired=true, approved_pack=$1::jsonb, enabled=true
      where singleton and not enabled and not chapter_retired and approved_pack is null`, [pack]);
    expect(update.rowCount).toBe(1);
  }

  async function captureAdmission(db) {
    const admission = await feedbackQuery(db, "select public.begin_feedback_verification() generation", [], service);
    if (!admission.ok || admission.rows.length !== 1) throw new Error("Feedback admission setup failed");
    return admission.rows[0].generation;
  }

  function issueWithAdmission(db, action, generation, as = service, approved = pack) {
    return feedbackQuery(db, "select public.issue_feedback_dispatch($1,$2::jsonb,$3) ticket",
      [action, approved, generation], as);
  }

  async function issueFeedback(db, action, as = service, approved = pack) {
    // OFF returns null. Still exercise the issuer, including its own ACL and
    // null-generation refusal, rather than accepting a setup failure as proof.
    return issueWithAdmission(db, action, await captureAdmission(db), as, approved);
  }

  async function feedbackTicket(db, action) {
    const issued = await issueFeedback(db, action);
    // Never count a failure in setup/issuance as a caller's expected 42501.
    if (!issued.ok) throw new Error(`Feedback issuance failed for ${action}: ${issued.code}`);
    const ticket = issued.rows[0]?.ticket;
    if (!ticket) throw new Error("Missing feedback ticket");
    return ticket;
  }

  async function dispatchFeedback(db, caller, action, args) {
    const ticket = await feedbackTicket(db, action);
    const result = await useFeedbackTicket(db, ticket, action, args, caller);
    if (result.ok) {
      const remaining = await db.query("select 1 from private.feedback_dispatch where id=$1", [ticket]);
      expect(remaining.rowCount).toBe(0);
    }
    return result;
  }

  return { captureAdmission, issueWithAdmission, dispatchFeedback, enableFeedbackFixture, feedbackTicket, issueFeedback };
}
