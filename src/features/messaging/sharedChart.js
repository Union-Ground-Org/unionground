// A Pulse chart shared from a phone is a message that holds only the chart's
// code (share_pulse_chart). It never carries a figure: whoever opens it reads
// the chart again, with their own access.
const REFERENCE = /^\[pulse-chart:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]$/i;

export function chartReference(body) {
  return typeof body === "string" ? REFERENCE.exec(body)?.[1] ?? null : null;
}

// A message in words, for a list line or a quote, where a chart's code says nothing.
export function messageWords(body, t) {
  return chartReference(body) ? t("inbox.sharedChart") : body;
}
