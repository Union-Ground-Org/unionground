import { resolveSupabaseBackend } from "./_lib/backend.js";
import { cronAuthorization, cronRefusalBody } from "./_lib/cronAuth.js";
import { json, methodGuard, requireEnv, supabaseRpc, validateMutationOrigin } from "./_lib/http.js";
import { postAnnouncementAlert } from "./_lib/announcementAlerts.js";
import { beginOptionalScheduledRun } from "./_lib/optionalScheduledRun.js";

// One bounded RPC per tick: one job, at most 100 organization consents, no
// member enumeration. Database retries have a five-failure ceiling.
export default async function handler(request, response) {
  if (!validateMutationOrigin(request)) return json(response, 403, { error: "untrusted-origin" });
  if (methodGuard(request, ["GET", "POST"], () => json(response, 405, { ok: false }))) return;
  const cron = cronAuthorization(request);
  if (!cron.ok) return json(response, cron.status, cronRefusalBody(cron, { ok: false }));
  const backend = resolveSupabaseBackend(request);
  if (requireEnv([backend.url, backend.serviceRoleKey], () => json(response, 503, { ok: false }))) return;
  response.setHeader("Cache-Control", "no-store");
  // Record each Production tick as platform-announcements-dispatch-tick
  // (#12637), so the central monitor sees a failed or missing run. Idle,
  // complete and pending ticks complete; the alerted states fail.
  const settleRun = process.env.VERCEL_ENV === "production" && backend.surface === "saas"
    ? await beginOptionalScheduledRun(backend, "record_platform_announcements_dispatch_run", (status) => console.error("[platform-announcements-dispatch]", { kind: "run_record_unconfirmed", status }))
    : null;
  let state;
  try {
    const result = await supabaseRpc(backend.url, backend.serviceRoleKey, backend.serviceRoleKey,
      "dispatch_platform_announcements", { p_batch_limit: 100 });
    state = ["idle", "complete", "pending", "retry", "failed"].includes(result?.state) ? result.state : "unavailable";
  } catch { state = "unavailable"; }
  const ok = ["idle", "complete", "pending"].includes(state);
  if (!ok) await postAnnouncementAlert(state);
  if (settleRun) await settleRun(ok ? "completed" : "failed");
  // Operational progress and failure details are never a product API response.
  return json(response, ok ? 200 : 502, { ok });
}
