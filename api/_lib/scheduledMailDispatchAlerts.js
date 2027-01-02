import { waitUntil } from "@vercel/functions";
import { ALERT_WEBHOOK_ENV_VAR, assertMetadataOnlyAlert, parseAlertWebhookUrl } from "./platformAlerts.js";

const JOBS = new Set(["engagement-delivery", "intake-topic-send-dispatch", "organization-exports", "constant-contact-sync", "calendar-sync", "google-activations"]);
const REASONS = new Map([
  ["backend-unavailable", "The job's backend is unavailable."],
  ["queue-unavailable", "The dispatcher could not read its delivery queue."],
  ["export-scheduler-unavailable", "The scheduler could not create the due exports."],
  ["export-delivery-unavailable", "The export worker could not read or settle its delivery queue."],
  ["delivery-incomplete", "At least one delivery failed, was not confirmed, or could not be recorded or released."],
  ["time-budget", "The dispatch run stopped before it could finish."],
  ["sync-enqueue-failed", "The sync could not queue its scheduled work."],
  ["sync-worker-failed", "The sync worker could not complete the scheduled job."],
  ["calendar-list-unavailable", "The calendar job could not list its connections."],
  ["calendar-cursor-unavailable", "The calendar job could not safely rotate through its connections."],
  ["sync-incomplete", "The scheduled sync ended with incomplete work."],
  ["sync-run-unconfirmed", "The scheduled sync run record could not be confirmed."],
  ["delivery-run-unconfirmed", "The scheduled delivery run record could not be confirmed."],
  ["export-run-unconfirmed", "The scheduled export run record could not be confirmed."],
  ["google-work-list-unavailable", "The Google calendar push job could not list its scheduled work."],
]);
const WINDOW_MS = 30 * 60_000;
const lastAttempt = new Map();

async function postAlert(job, reason) {
  const webhook = parseAlertWebhookUrl(process.env[ALERT_WEBHOOK_ENV_VAR]);
  if (!webhook) return;
  const now = new Date();
  if (now.getTime() - (lastAttempt.get(job) ?? -Infinity) < WINDOW_MS) return;
  lastAttempt.set(job, now.getTime());
  try {
    const text = assertMetadataOnlyAlert([
      "Union Ground scheduled job needs attention (production)",
      `job: ${job}`,
      REASONS.get(reason),
      `observed: ${now.toISOString()}`,
      "Inspect the scheduled invocation in Vercel.",
    ].join("\n"));
    const result = await fetch(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      redirect: "manual",
      credentials: "omit",
      signal: AbortSignal.timeout(5_000),
    });
    if (result.ok) return;
  } catch (error) {
    // A timeout might still have delivered. Keep the window in that case.
    if (error?.name === "TimeoutError" || error?.name === "AbortError") return;
  }
  lastAttempt.delete(job);
}

// The authenticated cron branches call this only for known failures. No
// job data enters the notice and posting never holds up the route reply.
export function scheduleMailDispatchAlert(job, reason, surface) {
  if (process.env.VERCEL_ENV !== "production" || surface !== "saas" || !JOBS.has(job) || !REASONS.has(reason)) return;
  const pending = postAlert(job, reason);
  try {
    waitUntil(pending);
  } catch { // swallow-ok: outside Vercel the post is already in flight
  }
}
