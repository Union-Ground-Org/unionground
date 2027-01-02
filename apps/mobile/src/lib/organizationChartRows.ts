// Record 12818: on
// the phone the organization map's agency
// and union charts open as the website's card grid. The top units are cards;
// tapping a card opens that unit's chart, which shows a breadcrumb of where it
// sits and its own units as cards. The shared model already builds each chart
// as a forest (parent before children, in sort order); a node whose parent is
// missing from the chart is kept as a top-level card rather than dropped.

export type OrganizationChartNode = {
  id: string;
  label: string;
  nodeKind: string;
  children?: readonly OrganizationChartNode[];
};

export type OrganizationChartCard = {
  id: string;
  label: string;
  nodeKind: string;
  /** Units directly inside this one; a card with none opens nothing. */
  inside: number;
  /** 1 for a top unit. */
  level: number;
  parentLabel: string | null;
};

export type OrganizationChartLevel = {
  /** The labels from the top of the chart down to the open unit; empty at the top. */
  crumbs: string[];
  /** The path that was found; ids that no longer exist are dropped from the end. */
  path: string[];
  cards: OrganizationChartCard[];
};

/** The forest with every node the forest misses added as a top unit, each node once. */
export function organizationChartForest(forest: readonly OrganizationChartNode[], nodes: readonly OrganizationChartNode[]): OrganizationChartNode[] {
  const seen = new Set<string>();
  const mark = (node: OrganizationChartNode) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    for (const child of node.children ?? []) mark(child);
  };
  for (const root of forest) mark(root);
  return [...forest, ...nodes.filter((node) => !seen.has(node.id)).map((node) => ({ ...node, children: [] }))];
}

/** The cards shown for an open path: the top units, or the units inside the last unit on the path. */
export function organizationChartLevel(forest: readonly OrganizationChartNode[], path: readonly string[]): OrganizationChartLevel {
  let current: readonly OrganizationChartNode[] = forest;
  let parent: OrganizationChartNode | null = null;
  const crumbs: string[] = [];
  const found: string[] = [];
  for (const id of path) {
    const next = current.find((node) => node.id === id);
    if (!next || found.includes(id)) break;
    found.push(id);
    crumbs.push(next.label);
    parent = next;
    current = next.children ?? [];
  }
  const level = found.length + 1;
  return {
    crumbs,
    path: found,
    cards: current.map((node) => ({
      id: node.id,
      label: node.label,
      nodeKind: node.nodeKind,
      inside: node.children?.length ?? 0,
      level,
      parentLabel: parent?.label ?? null,
    })),
  };
}

/** Two cards to a row near the top; one full-width card per row from the third level down, so long names stay whole. */
export function organizationChartColumns(level: number): 1 | 2 {
  return level >= 3 ? 1 : 2;
}

/**
 * Tooling ledger 1433 (#13587): after a unit opens or Up
 * one level is pressed, the cards under the reader's focus are replaced, so
 * focus moves on purpose: to the breadcrumb inside a unit, or to the first card
 * back at the top of the chart.
 */
export function organizationChartFocusTarget(level: Pick<OrganizationChartLevel, 'crumbs' | 'cards'>): 'breadcrumb' | 'first-card' | null {
  if (level.crumbs.length) return 'breadcrumb';
  return level.cards.length ? 'first-card' : null;
}

