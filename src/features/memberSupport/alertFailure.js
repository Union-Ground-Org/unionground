// What became of an alert to a Steward that failed. A refusal proves that nobody
// was told; an answer that never came proves nothing (the phones
// decide the same way in apps/mobile/src/features/memberSupportNotice.ts, and
// tests/member-alert-failure-words.test.jsx holds the two together).
const SERVER_CODE = /^(?:[0-9A-Z]{5}|PGRST\d+)$/u;
// The connection to the database broke: the write may still have landed.
const BROKEN_CONNECTION = /^(?:08|57P|PGRST001)/u;

/**
 * @param {unknown} error
 * @returns {"signIn" | "twoStep" | "access" | "details" | "notSent" | "notConfirmed"}
 */
export function alertFailureKind(error) {
  const { code, message } = /** @type {{ code?: unknown, message?: unknown }} */ (error ?? {});
  if ((typeof code === "string" && /^PGRST30[1-3]$/u.test(code)) || (code === "42501" && (message === "authentication required" || message === "step-up required"))) return "signIn";
  if (code === "42501") return message === "mfa required" ? "twoStep" : "access";
  if (code === "22023" && message === "invalid emergency alert") return "details";
  return typeof code === "string" && SERVER_CODE.test(code) && !BROKEN_CONNECTION.test(code) ? "notSent" : "notConfirmed";
}
