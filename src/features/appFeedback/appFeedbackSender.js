// area 3: the website's side of feedback to Union Ground's developers.
// The server (migrations 20261211093000, 20261214121500, 20261218221000)
// decides everything: whether app feedback is released, which role and union
// the person may send under, and the name and email that go only with reply
// consent. While its release switch is off it answers `released: false`, and
// the website shows nothing. The phone's twin is
// apps/mobile/src/services/appFeedback.ts; the outcomes match it.
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { loadBundledLegalReleaseFiles } from "../../lib/legalReleaseLoader.js";
import { appFeedbackPublished } from "./appFeedbackPublication.js";
import { postFeedback } from "./feedbackTransport.js";

export async function webFeedbackRpc(client, action, args, isCurrent = () => true, onDispatch = () => {}) {
  let files;
  try {
    files = await withLoadDeadline(loadBundledLegalReleaseFiles);
    if (!await withLoadDeadline(() => appFeedbackPublished(files)) || !isCurrent()) return { error: { code: "42501" } };
  } catch { // swallow-ok: unverified publication refuses the operation before dispatch.
    return { error: { code: "42501" } };
  }
  return postFeedback(client, action, args, files, "", isCurrent, onDispatch);
}

export const APP_FEEDBACK_MAX_LENGTH = 4000;
/** A send with no answer by then is unconfirmed; sending again with its key cannot keep it twice. */
const SEND_DEADLINE_MS = 30_000;

/** The number of characters as the server counts them (code points). */
export function characterCount(value) {
  return Array.from(value ?? "").length;
}

function text(value, max) {
  return typeof value === "string" && value.trim() !== "" && characterCount(value) <= max ? value : null;
}

// A full timestamp with its zone, as the server writes one; a bare date is not a moment.
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/u;
const INSTANT = (value) => typeof value === "string" && STAMP.test(value) && Number.isFinite(Date.parse(value));
const COUNT = (value) => Number.isInteger(value) && value > 0;

/** The demo's limits as the server states them, or null when malformed. */
function demoLimit(value) {
  if (!value || !COUNT(value.perSession) || !COUNT(value.allSessions) || !COUNT(value.hours)
    || (value.retryAt !== null && !INSTANT(value.retryAt))) return null;
  return { perSession: value.perSession, allSessions: value.allSessions, hours: value.hours, retryAt: value.retryAt };
}

/** A read refusal or failure, named so the form never shows it as empty. */
function readFailure(error) {
  return error?.code === "42501" ? "refused" : "failed";
}

/**
 * What the server says goes with the words: { state: "ready", context } only
 * while released for this exact organization, chapter and role; "off" when
 * the switch is off; "refused" or "failed" otherwise.
 */
export async function readAppFeedbackContext(client, scope) {
  if (!client?.rpc || !scope?.organizationId || !scope.role) return { state: "failed" };
  try {
    const { data, error } = await withLoadDeadline(() => webFeedbackRpc(client, "get_my_app_feedback_context", {
      p_organization_id: scope.organizationId, p_chapter_id: scope.chapterId ?? null, p_role: scope.role,
    }));
    if (error) return { state: readFailure(error) };
    if (data?.released === false) return { state: "off" };
    const context = data?.released === true ? data.context : null;
    const role = text(context?.role, 40);
    const union = text(context?.union, 200);
    if (!context || role !== scope.role || !union) return { state: "failed" };
    // The demo never sends a name or an email.
    const demo = context.demo === true;
    // The demo states its limits before sending; without them it is not shown.
    const limit = demo ? demoLimit(context.limit) : null;
    if (demo && !limit) return { state: "failed" };
    return { state: "ready", context: { role, union, demo, limit, replyName: demo ? null : text(context.replyName, 200), replyEmail: demo ? null : text(context.replyEmail, 320) } };
  } catch {
    return { state: "failed" };
  }
}

/**
 * Sends the words with the details the form showed. Outcomes, as on the phone:
 * sent; refused (not released or the session no longer qualifies; nothing
 * kept); noContact; invalid; keyTaken (this key already holds feedback with
 * other details: a send with it was kept before); unconfirmed (no answer came
 * back, so it may have been kept, and sending again with the same key cannot
 * keep it twice); limited (the demo's sending limit; nothing kept).
 * onDispatch runs as the request leaves: before it, nothing was sent.
 */
export async function sendAppFeedback(client, { body, details, scope, replyAllowed, clientKey }, isCurrent = () => true, onDispatch = () => {}) {
  if (!isCurrent()) return { kind: "refused" };
  let result;
  let pending = true;
  try {
    result = await withLoadDeadline(() => webFeedbackRpc(client, "send_app_feedback", {
      p_body: body, p_screen: details.screen, p_platform: details.platform,
      p_app_version: details.appVersion, p_device: details.device, p_system: details.system,
      p_browser: details.browser, p_language: details.language,
      p_organization_id: scope.organizationId, p_chapter_id: scope.chapterId ?? null, p_role: scope.role,
      p_reply_allowed: replyAllowed, p_client_key: clientKey,
    }, () => pending && isCurrent(), onDispatch), SEND_DEADLINE_MS);
  } catch {
    return { kind: "unconfirmed" };
  } finally {
    pending = false;
  }
  const { data, error } = result ?? {};
  if (error) {
    // Only the database's own refusal (a five-character SQLSTATE) means the
    // call rolled back; anything else (no answer, a gateway page) may follow
    // a kept row.
    const code = typeof error.code === "string" ? error.code : "";
    if (code === "42501") return { kind: "refused" };
    if (code === "22023" && error.message === "account reply contact is unavailable") return { kind: "noContact" };
    if (code === "22023" && error.message === "feedback key belongs to a different request") return { kind: "keyTaken" };
    if (code === "22023") return { kind: "invalid" };
    // The demo's limit per visitor and per day; nothing was kept.
    if (code === "54000") return { kind: "limited", retryAt: INSTANT(error.details) ? error.details : null };
    return { kind: "unconfirmed" };
  }
  return typeof data?.id === "string" && data.id ? { kind: "sent" } : { kind: "unconfirmed" };
}

/**
 * The person's own feedback, newest first, 50 a page, and whether each was
 * read. `before` is the last row of the previous page.
 */
export async function readMyAppFeedback(client, before = null) {
  if (!client?.rpc) return { state: "failed" };
  try {
    const { data, error } = await withLoadDeadline(() => webFeedbackRpc(client, "get_my_app_feedback", {
      p_before_created_at: before?.createdAt ?? null, p_before_id: before?.id ?? null, p_client_key: null,
    }));
    if (error) return { state: readFailure(error) };
    if (data?.released === false) return { state: "off" };
    if (data?.released !== true || !Array.isArray(data.rows) || data.rows.length > 50 || typeof data.hasOlder !== "boolean") {
      return { state: "failed" };
    }
    const rows = [];
    for (const raw of data.rows) {
      const id = text(raw?.id, 64);
      const body = text(raw?.body, APP_FEEDBACK_MAX_LENGTH);
      if (!id || !body || !INSTANT(raw.createdAt) || (raw.readAt !== null && !INSTANT(raw.readAt))) return { state: "failed" };
      rows.push({ id, body, createdAt: raw.createdAt, read: raw.readAt !== null });
    }
    return { state: "ready", rows, hasOlder: data.hasOlder && rows.length > 0 };
  } catch {
    return { state: "failed" };
  }
}
