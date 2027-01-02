export const memberInvitationReplyStatuses: ReadonlyMap<string, number> = new Map([
  ['invalid-request', 400], ['request-unavailable', 400], ['email-domain-blocked', 400], ['unauthenticated', 401],
  ['not-permitted', 403], ['untrusted-origin', 403], ['not-available', 404], ['method-not-allowed', 405],
  ['rate-limited', 429], ['not-configured', 503], ['service-unavailable', 503],
]);

export function isMemberInvitationSendUnconfirmed(code: string): boolean {
  // The service can return unavailable without confirming the send outcome.
  // An unrecognized reply likewise gives no evidence that the send was refused.
  return code === 'service-unavailable' || !memberInvitationReplyStatuses.has(code);
}
