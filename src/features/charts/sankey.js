// The Sankey chart's
// figures and layout, shared by the website and the phone apps (standards
// list 2.11). Flows run from one group to another (a case type to where its
// cases stand); each flow's width is in proportion to its count. A flow under
// the small-group floor is listed as Hidden, with its reason, and never drawn
// as zero or left out silently; it stays out of every total drawn, so no shown
// width can be used to work out its count.

/** The small-group floor for what members see (2.11). */
export const SANKEY_MEMBER_FLOOR = 10;
/** The small-group floor for what everyone else sees (2.11). */
export const SANKEY_FLOOR = 25;

/**
 * The floor a Sankey chart applies: ten for what members see, 25 for everyone
 * else, or the organization's own higher limit.
 * @param {{ audience?: string, floor?: number | null }} [options]
 * @returns {number}
 */
export function sankeyFloor({ audience = "staff", floor = null } = {}) {
  const base = audience === "member" ? SANKEY_MEMBER_FLOOR : SANKEY_FLOOR;
  return Number.isSafeInteger(floor) && floor > base ? floor : base;
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Whether rows have a from-and-to shape: at least one flow from one named
 * group to another. The Sankey choice is offered only then.
 * @param {{ from?: string, to?: string }[] | null | undefined} flows
 */
export function sankeyFits(flows) {
  return Array.isArray(flows) && flows.some((flow) => text(flow?.from) && text(flow?.to) && text(flow.from) !== text(flow.to));
}

function sideTotals(links, side) {
  const totals = new Map();
  for (const link of links) totals.set(link[side], (totals.get(link[side]) || 0) + link.value);
  return [...totals].map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

/**
 * The chart's figures from flows of `{ from, to, value }`. A value of null
 * means the server withheld it; a value under the floor is withheld here; a
 * zero is no flow. Returns the groups on each side (largest first, totals of
 * shown flows only), the shown links, the hidden flows and the shown total.
 * With `withholdSmallFlows`, a chart that would hide any flow is withheld
 * whole (`withheld`, no flows and no names): where the screen also shows the
 * totals the flows add up to, the shown flows would let a lone hidden flow be
 * worked out by subtraction.
 * @param {{ from: string, to: string, value: number | null }[]} flows
 * @param {{ floor?: number, withholdSmallFlows?: boolean }} [options]
 */
export function buildSankey(flows, { floor = SANKEY_FLOOR, withholdSmallFlows = false } = {}) {
  const merged = new Map();
  for (const flow of Array.isArray(flows) ? flows : []) {
    const from = text(flow?.from);
    const to = text(flow?.to);
    if (!from || !to || from === to) continue;
    const key = JSON.stringify([from, to]);
    const value = count(flow.value);
    const current = merged.get(key);
    if (!current) merged.set(key, { from, to, value });
    else current.value = current.value === null || value === null ? null : current.value + value;
  }
  const shown = [];
  const hidden = [];
  for (const flow of merged.values()) {
    if (flow.value === 0) continue;
    if (flow.value === null || flow.value < floor) hidden.push({ from: flow.from, to: flow.to });
    else shown.push(flow);
  }
  if (withholdSmallFlows && hidden.length) return { floor, withheld: true, total: 0, sources: [], targets: [], links: [], hidden: [] };
  const sources = sideTotals(shown, "from");
  const targets = sideTotals(shown, "to");
  const sourceIndex = new Map(sources.map((node, index) => [node.label, index]));
  const targetIndex = new Map(targets.map((node, index) => [node.label, index]));
  const links = shown
    .map((flow) => ({ ...flow, source: sourceIndex.get(flow.from), target: targetIndex.get(flow.to) }))
    .sort((a, b) => a.source - b.source || a.target - b.target);
  hidden.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  return { floor, withheld: false, total: shown.reduce((sum, flow) => sum + flow.value, 0), sources, targets, links, hidden };
}

/**
 * Where each group and flow sits in a drawing `height` tall: groups stacked
 * down each side with `gap` between them, each side centred, and each flow a
 * band leaving its source and reaching its target in group order. Widths are
 * in proportion to the counts on both sides.
 * @param {ReturnType<typeof buildSankey>} model
 * @param {{ height?: number, gap?: number }} [options]
 */
export function layoutSankey(model, { height = 200, gap = 16 } = {}) {
  const most = Math.max(model.sources.length, model.targets.length, 1);
  const scale = model.total ? Math.max(0, height - gap * (most - 1)) / model.total : 0;
  const column = (nodes) => {
    const span = nodes.reduce((sum, node) => sum + node.value * scale, 0) + gap * Math.max(0, nodes.length - 1);
    let y = (height - span) / 2;
    return nodes.map((node) => {
      const placed = { ...node, y0: y, y1: y + node.value * scale };
      y = placed.y1 + gap;
      return placed;
    });
  };
  const sources = column(model.sources);
  const targets = column(model.targets);
  const out = sources.map((node) => node.y0);
  const into = targets.map((node) => node.y0);
  const byTarget = [...model.links].sort((a, b) => a.target - b.target || a.source - b.source);
  const targetY = new Map();
  for (const link of byTarget) {
    targetY.set(link, into[link.target]);
    into[link.target] += link.value * scale;
  }
  const links = model.links.map((link) => {
    const width = link.value * scale;
    const sy0 = out[link.source];
    out[link.source] += width;
    const ty0 = targetY.get(link);
    return { ...link, sy0, sy1: sy0 + width, ty0, ty1: ty0 + width };
  });
  return { height, sources, targets, links };
}

/** The ribbon of one flow between x0 and x1, as an SVG path. */
export function sankeyRibbon(link, x0, x1) {
  const mid = (x0 + x1) / 2;
  const round = (value) => Math.round(value * 100) / 100;
  return `M${round(x0)},${round(link.sy0)}C${round(mid)},${round(link.sy0)} ${round(mid)},${round(link.ty0)} ${round(x1)},${round(link.ty0)}`
    + `L${round(x1)},${round(link.ty1)}C${round(mid)},${round(link.ty1)} ${round(mid)},${round(link.sy1)} ${round(x0)},${round(link.sy1)}Z`;
}
