import { eventTimingStatus } from "./eventModel.js";

export function memberEventTiming(event, nowMs, t) {
  if (event.cancelledAt != null || event.eventDate || (event.eventKind ?? "meeting") !== "meeting") {
    return { status: null, label: null };
  }
  // The member read sets timingStatus and isPast together. A projected null is authoritative.
  const status = event.timingStatus === undefined ? eventTimingStatus(event, nowMs) : event.timingStatus;
  return { status, label: status ? t(`admin.eventTiming.${status}`) : null };
}

export function memberEventTimingLabel(event, nowMs, t) {
  return memberEventTiming(event, nowMs, t).label;
}
