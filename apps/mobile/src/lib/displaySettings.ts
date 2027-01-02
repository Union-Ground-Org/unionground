// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570):
// the one model behind every list's Display sheet. A list names the choices it
// really has (a list with no board names one view, and the sheet hides that
// section, W1); the person's saved choice is read back through normalize, so a
// value a later build drops, or a damaged store, falls back to the list's own
// default instead of breaking the screen.

export type DisplaySpec<V extends string, G extends string, O extends string, P extends string> = {
  /** List, Board and the like; one entry means the list has no second view. */
  views: readonly V[];
  /** How the list is grouped; one entry hides the section. */
  groupings: readonly G[];
  /** The views grouping applies to (a board groups by its columns); every view when absent. */
  groupedViews?: readonly V[];
  /** How the list is ordered; one entry hides the section. */
  orderings: readonly O[];
  /** What a row can show besides its title, in the order rows show them. */
  properties: readonly P[];
  /** Whether the list has done items that can be hidden. */
  hasDone: boolean;
  defaults: DisplaySettings<V, G, O, P>;
};

export type DisplaySettings<V extends string, G extends string, O extends string, P extends string> = {
  view: V;
  grouping: G;
  ordering: O;
  showDone: boolean;
  /** Always in the spec's order, never repeated. */
  properties: readonly P[];
};

function pick<K extends string>(allowed: readonly K[], value: unknown, fallback: K): K {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as K : fallback;
}

export function normalizeDisplaySettings<V extends string, G extends string, O extends string, P extends string>(
  spec: DisplaySpec<V, G, O, P>,
  value: unknown,
): DisplaySettings<V, G, O, P> {
  const record = value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
  const { defaults } = spec;
  const saved = Array.isArray(record.properties) ? record.properties : null;
  return {
    view: pick(spec.views, record.view, defaults.view),
    grouping: pick(spec.groupings, record.grouping, defaults.grouping),
    ordering: pick(spec.orderings, record.ordering, defaults.ordering),
    showDone: spec.hasDone ? (typeof record.showDone === 'boolean' ? record.showDone : defaults.showDone) : true,
    properties: spec.properties.filter((key) => (saved ?? defaults.properties).includes(key)),
  };
}

/** The settings with one property turned on or off, kept in the spec's order. */
export function toggleDisplayProperty<V extends string, G extends string, O extends string, P extends string>(
  spec: DisplaySpec<V, G, O, P>,
  settings: DisplaySettings<V, G, O, P>,
  property: P,
): DisplaySettings<V, G, O, P> {
  const on = settings.properties.includes(property);
  return {
    ...settings,
    properties: spec.properties.filter((key) => (key === property ? !on : settings.properties.includes(key))),
  };
}

export function sameDisplaySettings<V extends string, G extends string, O extends string, P extends string>(
  left: DisplaySettings<V, G, O, P>,
  right: DisplaySettings<V, G, O, P>,
): boolean {
  return left.view === right.view && left.grouping === right.grouping && left.ordering === right.ordering
    && left.showDone === right.showDone && left.properties.join('\u0000') === right.properties.join('\u0000');
}
