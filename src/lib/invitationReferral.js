// Invitation acceptance and both clients recognize the same referral format.
/** @param {unknown} value */
export function referralCodeFrom(value) {
  if (typeof value !== "string" || value.length > 32) return null;
  const code = value.replace(/[\s-]/g, "").toUpperCase();
  return /^[0-9A-F]{12}$/.test(code) ? code : null;
}

/** @typedef {"attributed" | "declined" | "unconfirmed"} ReferralOutcome */

/**
 * Apply only to an accepted invitation. An older server or an unreadable
 * outcome cannot confirm attribution, and an empty field needs no message.
 * @param {unknown} outcome
 * @param {string} submittedCode
 * @returns {ReferralOutcome | undefined}
 */
export function referralOutcomeForCode(outcome, submittedCode) {
  if (!submittedCode.trim()) return undefined;
  return outcome === "attributed" || outcome === "declined" ? outcome : "unconfirmed";
}
