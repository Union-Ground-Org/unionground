import { resolveSupabaseBackend } from "./_lib/backend.js";
import { json, methodGuard, requireEnv, supabaseRpc } from "./_lib/http.js";
import { runVerifiedServerLegalOperation } from "./_lib/legalReleaseGate.js";
import {
  INVITE_REQUEST_STORE_PATH, inviteRequestAnswerFloorMs, inviteRequestFields, scheduleInviteRequestEmail,
} from "./_lib/inviteRequest.js";
import { publicInterestEmailScope, publicInterestScope } from "./_lib/publicInterest.js";
import { publicContact } from "../src/lib/publicContact.js";

function safeParse(value) {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function reply(response, status, payload) {
  response.setHeader("Referrer-Policy", "no-referrer");
  return json(response, status, payload);
}

const DELIVERY_UNCONFIRMED = { outcome: "unconfirmed" };

function exactOrigin(value) {
  try {
    return new URL(value).origin === value;
  } catch { // swallow-ok: an unparseable origin is no origin, and the caller refuses it
    return false;
  }
}

// The store runs only on the INVITE_REQUEST_STORE_PATH legal path, with the
// server key and the landing form's rate secret. Those two also carry the
// limits every support email passes, so without them nothing is sent.

function storeConfig(backend) {
  const config = {
    supabaseUrl: backend?.url || "",
    serviceKey: backend?.serviceRoleKey || "",
    rateKey: String(process.env.PUBLIC_INTEREST_RATE_LIMIT_SECRET || ""),
  };
  if (!config.supabaseUrl || !config.serviceKey || config.rateKey.length < 32 || !exactOrigin(config.supabaseUrl)) return null;
  return config;
}

// POST /api/invite-request — a person without an invitation asks the Union
// Ground team for one. The request is stored for the platform operator's
// intake queue by the service-only public.submit_invite_request (the landing
// form's limits and suppression check; a confirmed stop deletes it), then
// emailed to the support mailbox with the requester as Reply-To. Nothing is
// sent to the requester's address. The browser gets the same accepted answer
// whether or not a row was stored. Until the privacy release that discloses
// the store is live, the email alone carries it, as before November 18, 2026,
// after public.consume_invite_request_email_limit: the same network window and
// per-address cap, and a total for the route (#9538). When the store or that
// check cannot run, nothing is sent and the visitor is told to try later.
// A full network window or route total gives the same refusal for every
// address. Send and quiet both charge those shared counters and return the
// same neutral answer after the response floor. Provider work runs outside
// the response so neither its result nor its latency reveals an address cap.
export default async function handler(request, response) {
  if (methodGuard(request, ["POST"], () => reply(response, 405, { error: "method-not-allowed" }))) return;

  // Production-only, like the public-interest form: the SAMPLE demo origin
  // never stores or sends real requests.
  const backend = resolveSupabaseBackend(request);
  if (backend.surface === "demo") return reply(response, 404, { error: "not-available" });
  const support = publicContact("support");
  if (!support) return reply(response, 503, { error: "request-unavailable" });
  const config = {
    appOrigin: String(process.env.PUBLIC_SITE_APP_ORIGIN || "").replace(/\/$/, ""),
    resendKey: process.env.RESEND_API_KEY,
    from: process.env.NOTIFY_FROM_ADDRESS,
    supabaseUrl: backend.url,
    serviceKey: backend.serviceRoleKey,
  };
  if (requireEnv(Object.values(config), () => reply(response, 503, { error: "request-unavailable" }))) return;
  if (!exactOrigin(config.appOrigin)) return reply(response, 503, { error: "request-unavailable" });
  if (String(request.url || "").includes("?")) return reply(response, 400, { error: "invalid-request" });
  if (String(request.headers?.origin || "") !== config.appOrigin) return reply(response, 403, { error: "not-permitted" });

  const body = safeParse(request.body);
  // Honeypot: a filled hidden field gets the ordinary answer and sends nothing.
  if (body && String(body.website || "").trim()) return reply(response, 202, DELIVERY_UNCONFIRMED);
  const fields = body && inviteRequestFields(body);
  if (!fields) return reply(response, 400, { error: "invalid-request" });
  const mail = { resendKey: config.resendKey, from: config.from, to: support.email, request: fields };

  const store = storeConfig(backend);
  const scopeHash = store && publicInterestScope(request, store.rateKey);
  if (!store || !scopeHash) return reply(response, 503, { error: "request-unavailable" });
  const emailScopeHash = publicInterestEmailScope(fields.email, "request_invite", store.rateKey);
  let held = false;
  let result = null;
  try {
    const gate = await runVerifiedServerLegalOperation(store, INVITE_REQUEST_STORE_PATH, () => supabaseRpc(store.supabaseUrl, store.serviceKey, store.serviceKey, "submit_invite_request", {
      p_email: fields.email,
      p_name: fields.name,
      p_organization_name: fields.organization,
      p_note: fields.note,
      p_locale: fields.locale,
      p_website: "",
      p_scope_hash: scopeHash,
      p_email_scope_hash: emailScopeHash,
    }));
    if (gate.ran) result = await gate.result;
    else held = true;
  } catch { /* swallow-ok: a store that ran and failed is refused below */ }
  if (result?.accepted === true) {
    // notify is false once the address has had three support emails today;
    // the correction itself is already stored and shows in the queue.
    if (result.stored === true && result.notify === true) scheduleInviteRequestEmail(mail);
    return reply(response, 202, { accepted: true });
  }
  if (!held) return reply(response, 503, { error: "request-unavailable" });

  // A limiter that cannot answer refuses rather than sending unlimited mail.
  let limit = null;
  try {
    limit = await supabaseRpc(store.supabaseUrl, store.serviceKey, store.serviceKey, "consume_invite_request_email_limit", {
      p_scope_hash: scopeHash,
      p_email_scope_hash: emailScopeHash,
    });
  } catch { /* swallow-ok: no verdict is refused below */ }
  const verdict = limit?.verdict;
  if (verdict === "limited") return reply(response, 429, { error: "rate-limited" });
  if (verdict !== "send" && verdict !== "quiet") return reply(response, 503, { error: "request-unavailable" });

  const floor = new Promise((resolve) => { setTimeout(resolve, inviteRequestAnswerFloorMs()); });
  if (verdict === "send") {
    scheduleInviteRequestEmail({
      ...mail,
      // A definite refusal releases the slot in the charged window. A
      // transport error leaves it spent because the email may have gone out.
      onRefusal: () => supabaseRpc(store.supabaseUrl, store.serviceKey, store.serviceKey, "release_invite_request_email_limit", {
        p_email_scope_hash: emailScopeHash,
        p_window_started_at: limit.window,
      }),
    });
  }
  await floor;
  return reply(response, 202, DELIVERY_UNCONFIRMED);
}
