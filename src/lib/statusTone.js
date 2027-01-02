// One map from a status word to its chip tone. A status that
// only says a thing ended (cancelled, declined, closed) stays neutral: its
// word says what happened, and it is neither late nor wrong.
const TONES = {
  ok: ["accepted", "active", "approved", "complete", "completed", "confirmed", "connected", "delivered", "done", "enabled", "fulfilled", "healthy", "included", "passed", "published", "reached", "resolved", "sent", "succeeded", "success", "verified"],
  due: ["awaiting", "awaiting_review", "due", "follow_up_due", "needs_review", "not_prepared", "not_set_up", "pending", "requested", "stale", "submitted", "unverified"],
  danger: ["bounced", "delivery_failed", "error", "expired", "failed", "late", "missed", "no_quorum", "overdue", "rejected_by_provider"],
  info: ["accepting", "acknowledged", "alerted", "in_progress", "in_review", "open", "processing", "queued", "review", "reviewing", "running", "scheduled", "started", "under_review"],
};

const TONE_BY_STATUS = new Map(Object.entries(TONES).flatMap(([tone, statuses]) => statuses.map((status) => [status, tone])));

// An appointment: a confirmed one still ahead is scheduled (info); one that
// was held is done (ok); a no-show needs a follow-up (due); a cancelled one,
// or a confirmed one whose time has passed with no outcome recorded, is
// neutral.
const APPOINTMENT_TONES = new Map([["confirmed", "info"], ["completed", "ok"], ["no_show", "due"]]);

export function appointmentTone(status, endsAt, now = Date.now()) {
  if (status === "confirmed" && Number.isFinite(Date.parse(endsAt ?? "")) && Date.parse(endsAt) <= now) return "neutral";
  return APPOINTMENT_TONES.get(status) ?? "neutral";
}

export function statusTone(status) {
  const key = String(status ?? "").trim().toLowerCase().replace(/[\s-]+/gu, "_");
  return TONE_BY_STATUS.get(key) ?? "neutral";
}
