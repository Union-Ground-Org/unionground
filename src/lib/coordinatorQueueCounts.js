// The Coordinator desk's queue counts outside the figure tiles
// (the header line, the Dashboards tab count and the Resolution breakdown)
// take the same small-group floor as the tiles (2026; standards 2.11). get_coordinator_kpis returns
// null for a small total or a protected change. The
// browser also checks the supplied floor, so a count it is handed under the floor (an
// older read, a fixture) is never printed.

/** The smallest floor any organization can set (the server never goes lower). */
export const MIN_SMALL_GROUP_FLOOR = 25;

// A count is a number (shown), null (held back: the server returned null, or
// the count is under the floor, zero included) or undefined (not read, so
// the header and badge omit it without claiming it is small).
function released(value, floor) {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return value >= floor ? value : null;
}

/**
 * The counts the desk may print. The rate and the open-plus-resolved basis
 * need both of their counts released, since either would let the other be
 * worked out.
 */
export function releasedQueueCounts(kpis) {
  const source = kpis && typeof kpis === "object" ? kpis : {};
  const floor = Number.isInteger(source.floor) && source.floor > MIN_SMALL_GROUP_FLOOR ? source.floor : MIN_SMALL_GROUP_FLOOR;
  const openCases = released(source.openCases, floor);
  const resolved = released(source.resolved, floor);
  const basisHidden = openCases === null || resolved === null;
  const basisRead = typeof openCases === "number" && typeof resolved === "number";
  let resolutionRate;
  if (basisHidden || source.resolutionRate === null) resolutionRate = null;
  else if (basisRead && typeof source.resolutionRate === "number") resolutionRate = source.resolutionRate;
  return {
    floor,
    openCases,
    dueThisWeek: released(source.dueThisWeek, floor),
    resolved: basisHidden ? null : basisRead ? resolved : undefined,
    resolutionRate,
  };
}

/** The header's queue line from released counts; a hidden count says so and why; null until both are read. */
export function queueHeaderLine(counts, t) {
  const { openCases: open, dueThisWeek: due } = counts;
  if (open === undefined || due === undefined) return null;
  if (open != null && due != null) return t("gq.headerSub", { open, due });
  if (open == null && due == null) return t("gq.headerAllHidden");
  return [
    open != null ? t("gq.headerOpen", { open }) : t("gq.headerOpenHidden"),
    due != null ? t("gq.headerDue", { due }) : t("gq.headerDueHidden"),
    t("gq.headerHiddenReason"),
  ].join(" · ");
}
