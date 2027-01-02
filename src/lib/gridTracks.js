// The number of column tracks in a resolved grid-template-columns value, as
// getComputedStyle reports it ("650px 360px" is 2). "none" or an empty value
// is one column. Shared layouts.
export function gridTrackCount(template) {
  const value = String(template || "").trim();
  if (!value || value === "none") return 1;
  let depth = 0;
  let count = 0;
  let inTrack = false;
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth === 0 && /\s/.test(char)) { inTrack = false; continue; }
    if (!inTrack) { count += 1; inTrack = true; }
  }
  return Math.max(1, count);
}
