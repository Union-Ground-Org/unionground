import { formatZoneInstant, groupTimeZone } from "./zoneTime.js";

/**
 * @param {unknown} expiresAt
 * @param {string | undefined} timeZone
 * @param {string} language
 */
export function uploadExpiryStatus(expiresAt, timeZone, language, now = Date.now()) {
  const deadline = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(deadline)) return null;
  return deadline <= now
    ? { expired: true, deadline: null }
    : { expired: false, deadline: formatZoneInstant(deadline, language, groupTimeZone(timeZone)) };
}
