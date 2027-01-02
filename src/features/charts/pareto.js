// The Pareto chart's figures, shared by the website and the phone
// apps. Bars are the categories sorted largest first; the
// line is the running share of the total. This module never adds a figure the
// caller did not supply and never reveals a category under the small-group
// floor: such a category is listed as Hidden, with its reason, and is left out
// of the total, so no shown percentage can be used to work out its count.

/** The small-group floor for what members see (2.11). */
export const PARETO_MEMBER_FLOOR = 10;
/** The small-group floor for what everyone else sees (2.11). */
export const PARETO_FLOOR = 25;
/** "Most of the total": the leading categories are named until they reach this share. */
const PARETO_LEAD_SHARE = 80;

/**
 * The floor a Pareto chart applies: ten for what members see, 25 for everyone
 * else, or the organization's own higher limit.
 * @param {{ audience?: string, floor?: number | null }} [options]
 * @returns {number}
 */
export function paretoFloor({ audience = "staff", floor = null } = {}) {
  const base = audience === "member" ? PARETO_MEMBER_FLOOR : PARETO_FLOOR;
  return Number.isSafeInteger(floor) && floor > base ? floor : base;
}

function label(value) {
  return typeof value === "string" ? value.trim() : "";
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Counts `items` by the key `pick` returns, as Pareto rows. `name` turns a
 * key into the words a person reads. Items with no key are left out.
 */
export function paretoRowsFromItems(items, pick, name = (key) => key) {
  const counts = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const key = pick(item);
    if (typeof key !== "string" || !key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()].map(([key, value]) => ({ key, label: name(key), value }));
}

/**
 * The chart's figures from rows of `{ key, label, value }`. A value of null
 * means the server withheld it; a value under the floor is withheld here. A
 * zero is no category at all. Returns the shown bars with their share and
 * running share (whole percents of the shown total), the hidden categories,
 * and the leading categories that reach PARETO_LEAD_SHARE.
 * @param {{ key?: string, label: string, value: number | null }[]} rows
 * With `withholdSmallGroups`, a chart that would hide any category is
 * withheld whole (`withheld`, no bars and no names): where the screen also
 * shows the total, the shown bars would let a lone hidden category be worked
 * out by subtraction.
 * @param {{ floor?: number, withholdSmallGroups?: boolean }} [options]
 */
export function buildPareto(rows, { floor = PARETO_FLOOR, withholdSmallGroups = false } = {}) {
  const merged = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = label(row?.label);
    if (!name) continue;
    const key = typeof row.key === "string" && row.key ? row.key : name;
    const value = count(row.value);
    const current = merged.get(key);
    if (!current) merged.set(key, { key, label: name, value });
    else current.value = current.value === null || value === null ? null : current.value + value;
  }
  const shown = [];
  const hidden = [];
  for (const row of merged.values()) {
    if (row.value === 0) continue;
    if (row.value === null || row.value < floor) hidden.push({ key: row.key, label: row.label });
    else shown.push(row);
  }
  if (withholdSmallGroups && hidden.length) return { floor, withheld: true, total: 0, bars: [], hidden: [], leaders: null };
  shown.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  hidden.sort((a, b) => a.label.localeCompare(b.label));
  const total = shown.reduce((sum, row) => sum + row.value, 0);
  let running = 0;
  let leaders = 0;
  const bars = shown.map((row, index) => {
    running += row.value;
    if (!leaders && running * 100 >= PARETO_LEAD_SHARE * total) leaders = index + 1;
    return {
      ...row,
      share: Math.round((row.value * 100) / total),
      cumulative: Math.round((running * 100) / total),
    };
  });
  return {
    floor,
    withheld: false,
    total,
    bars,
    hidden,
    leaders: bars.length
      ? { count: leaders, share: bars[leaders - 1].cumulative, labels: bars.slice(0, leaders).map((row) => row.label) }
      : null,
  };
}

/**
 * How high each shown category's bar and the line's point above it stand, in
 * percent of the shown total. Both charts draw both on this one scale, the one
 * their axis names, so the line starts at the first bar's top and rises by
 * each bar's own height.
 * @param {{ total: number, bars: { value: number }[] }} pareto
 * @returns {{ bar: number, line: number }[]}
 */
export function paretoHeights({ total, bars }) {
  let running = 0;
  return bars.map(({ value }) => {
    running += value;
    return { bar: (value * 100) / total, line: (running * 100) / total };
  });
}
