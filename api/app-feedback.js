import { authenticateCaller, bearerToken, json, methodGuard, requestHostname, supabaseHeaders, supabaseRpc, validateMutationOrigin } from "./_lib/http.js";
import { resolveSupabaseBackend } from "./_lib/backend.js";
import { loadLegalReleaseContext, verifiedLegalDeployment } from "./_lib/legalReleaseGate.js";
import { feedbackPackMatches } from "../src/features/appFeedback/appFeedbackPublication.js";
import { isDemoHost, isSaasHost } from "../src/lib/demoOrigin.js";

const OPERATIONS = new Set(["get_my_app_feedback_context", "get_my_app_feedback", "send_app_feedback",
  "get_operator_app_feedback", "mark_operator_app_feedback_read"]);

// Only forward known statement refusals. Never echo raw PostgREST errors,
// tickets, tokens or submitted words. An ambiguous send must keep its key.
function refusal(response, code = "42501", message = "feedback unavailable", details = null) {
  return json(response, code === "42501" ? 403 : 400, { error: { code, message, details, hint: null } });
}

export default async function handler(request, response) {
  // A browser posts from this deployment's own origin; the phone app sends a
  // bearer alone. Refused before any session, proof or ticket is read.
  if (!validateMutationOrigin(request)) return json(response, 403, { error: { code: "42501", message: "feedback unavailable", details: null, hint: null } });
  if (methodGuard(request, ["POST"], () => json(response, 405, { error: "method-not-allowed" }))) return;
  const token = bearerToken(request);
  const host = requestHostname(request);
  const { action, args, release, content } = request.body ?? {};
  if (!token || (!isDemoHost(host) && !isSaasHost(host)) || !OPERATIONS.has(action)
    || !args || typeof args !== "object" || Array.isArray(args)) return refusal(response);
  const backend = resolveSupabaseBackend(request);
  const { url, publishableKey, serviceRoleKey } = backend;
  if (!url || !publishableKey || !serviceRoleKey || isDemoHost(host) !== (backend.surface === "demo")) return refusal(response);
  const caller = await authenticateCaller(url, publishableKey, token);
  if (caller.outcome !== "resolved" || !caller.user?.id) return refusal(response);

  let ticket;
  try {
    // Capture once, before either publication read. Never refresh a stale
    // admission under proof from another opening, even for the same pack.
    const generation = await supabaseRpc(url, serviceRoleKey, serviceRoleKey, "begin_feedback_verification", {});
    if (typeof generation !== "string"
      || !/^[1-9]\d{0,18}:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(generation)) {
      return refusal(response);
    }
    const context = loadLegalReleaseContext(process.cwd());
    const proof = await verifiedLegalDeployment({ supabaseUrl: url, serviceKey: serviceRoleKey });
    if (!proof || !feedbackPackMatches(context, proof)) return refusal(response);
    const approved = JSON.parse(proof.stampJson).release;
    if (approved.migrationId !== release || approved.contentSha256 !== content) return refusal(response);
    // Only the verifier can ask for a single-operation ticket, not even the
    // operator. Never give this ticket to the browser or log it.
    ticket = await supabaseRpc(url, serviceRoleKey, serviceRoleKey, "issue_feedback_dispatch", {
      p_operation: action, p_pack: { release, content, versions: approved.versions }, p_generation: generation,
    });
    if (!ticket || typeof ticket !== "string") return refusal(response);
  } catch {
    return refusal(response);
  }

  try {
    const result = await fetch(`${url}/rest/v1/rpc/dispatch_app_feedback`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: supabaseHeaders(publishableKey, token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ p_ticket: ticket, p_operation: action, p_args: args }),
    });
    const answer = await result.json();
    if (result.ok) return json(response, 200, answer);
    if (answer?.code === "42501") return refusal(response);
    if (answer?.code === "22023") {
      const known = ["account reply contact is unavailable", "feedback key belongs to a different request"];
      return refusal(response, "22023", known.includes(answer.message) ? answer.message : "invalid feedback");
    }
    if (answer?.code === "54000" && answer.message === "demo feedback limit reached") {
      return refusal(response, "54000", answer.message, /^\d{4}-\d\d-\d\dT[\d:.+Z-]+$/.test(answer.details) ? answer.details : null);
    }
  } catch { // swallow-ok: transport loss after dispatch is always unconfirmed below.
    return json(response, 503, { error: "unconfirmed" });
  }
  return json(response, 503, { error: "unconfirmed" });
}
