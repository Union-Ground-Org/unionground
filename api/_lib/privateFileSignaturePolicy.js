import { supabaseRpc } from "./http.js";

const HOUR_MS = 3600000;
export const MAX_SIGNATURE_AGE_MS = 48 * HOUR_MS;
export const SIGNATURE_HARD_CAP_MS = 168 * HOUR_MS;
export const SIGNATURE_FUTURE_SKEW_MS = 5 * 60000;
const OBSERVATION_LEASE_MS = 10 * 60000;
const MAX_PUBLISHER_RECORD_AGE_MS = 12 * HOUR_MS;
export const SIGNATURE_DNS_NAME = "current.cvd.clamav.net";
const RESOLVERS = [
  `https://dns.google/resolve?name=${SIGNATURE_DNS_NAME}&type=TXT&do=1`,
  `https://cloudflare-dns.com/dns-query?name=${SIGNATURE_DNS_NAME}&type=TXT&do=true`,
];

export function signatureGapDisabled() {
  return process.env.PRIVATE_FILE_SIGNATURE_GAP_DISABLED === "1";
}

export function signatureFreshness(version, builtAt, now, observation, budget = 0) {
  if (!Number.isSafeInteger(version) || version < 1 || !Number.isFinite(now)
    || !Number.isFinite(builtAt) || builtAt > now + SIGNATURE_FUTURE_SKEW_MS) return "invalid";
  const projectedAge = now - builtAt + budget;
  if (projectedAge < MAX_SIGNATURE_AGE_MS) return "ordinary";
  if (projectedAge >= SIGNATURE_HARD_CAP_MS) return "over-cap";
  if (observation?.version !== version || !(Date.parse(observation.expiresAt) > now)) return "unverified";
  return "publishing-gap";
}

function parsePublisherAnswer(reply, now) {
  if (reply?.Status !== 0 || !Array.isArray(reply.Answer)) return null;
  const txt = reply.Answer.filter((answer) => answer?.type === 16);
  if (txt.length !== 1) return null;
  const [answer] = txt;
  if (typeof answer.name !== "string" || typeof answer.data !== "string"
    || answer.name.toLowerCase().replace(/\.$/, "") !== SIGNATURE_DNS_NAME
    || !Number.isSafeInteger(answer.TTL) || answer.TTL < 0) return null;
  const data = answer.data.replace(/^"([^"]+)"$/, "$1");
  const match = /^\d+\.\d+\.\d+:\d+:([1-9]\d*):([1-9]\d{0,10}):[0-9]+(?::[0-9]+)*$/.exec(data);
  if (!match) return null;
  const version = Number(match[1]);
  const publishedAt = Number(match[2]) * 1000;
  if (!Number.isSafeInteger(version) || publishedAt > now + SIGNATURE_FUTURE_SKEW_MS
    || now - publishedAt >= MAX_PUBLISHER_RECORD_AGE_MS) return null;
  return { version, publishedAt, ttl: answer.TTL };
}

async function resolverAnswer(url, fetchAnswer, now) {
  try {
    const response = await fetchAnswer(url, {
      headers: { accept: "application/dns-json", "cache-control": "no-cache" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3000),
    });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.byteLength;
      if (size > 4096) {
        void reader.cancel().catch(() => {}); // swallow-ok: the oversized answer is already refused
        return null;
      }
      chunks.push(chunk.value);
    }
    return parsePublisherAnswer(JSON.parse(Buffer.concat(chunks).toString("utf8")), now());
  } catch { // swallow-ok: an unreadable answer is reported as unavailable by the observer
    return null;
  }
}

/** The resolver transport lives outside the scanner host. A single validated
 * higher answer is relevant to revocation, even if the other resolver fails. */
export async function observePrivateFilePublisher({ fetchAnswer = fetch, now = Date.now } = {}) {
  const startedAt = now();
  const [first, second] = await Promise.all(RESOLVERS.map((url) => resolverAnswer(url, fetchAnswer, now)));
  const agreed = first && second && first.version === second.version;
  const publishedAt = agreed ? Math.min(first.publishedAt, second.publishedAt) : null;
  return {
    version: agreed ? first.version : null,
    highestReport: Math.max(first?.version ?? 0, second?.version ?? 0) || null,
    publishedAt: publishedAt === null ? null : new Date(publishedAt).toISOString(),
    expiresAt: publishedAt === null ? null : new Date(Math.min(
      startedAt + OBSERVATION_LEASE_MS, publishedAt + MAX_PUBLISHER_RECORD_AGE_MS,
    )).toISOString(),
    reason: agreed ? "agreed" : first && second ? "disagreement" : "unavailable",
  };
}

export async function readPrivateFileSignatureObservation({ url, serviceRoleKey }, options = {}) {
  return supabaseRpc(url, serviceRoleKey, serviceRoleKey, "private_upload_signature_observation", {},
    { timeoutMs: 3000, ...options });
}

export async function recordPrivateFileSignatureObservation({ url, serviceRoleKey }, startedAt, observation) {
  return supabaseRpc(url, serviceRoleKey, serviceRoleKey, "record_private_upload_signature_observation", {
    p_started_at: startedAt,
    p_agreed_version: observation?.version ?? null,
    p_highest_report: observation?.highestReport ?? null,
    p_published_at: observation?.publishedAt ?? null,
  }, { timeoutMs: 3000 });
}
