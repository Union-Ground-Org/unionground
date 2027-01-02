import type { ThemeTokens } from './tokens';

// The status state ramp required by the triage and the visual-language
// brief §C: "aubergine = active/in-progress, copper/gold = needs attention,
// lavender = queued/new, muted ink = done/closed — same hue for row dot, column
// header dot, chart segment."
//
// The four hues are palette tokens rather than component literals, so a chart
// segment and a row dot can never drift apart. They are their own tokens (not
// aliases of `primary`/`accent`) because the ramp has to stay legible as a 6px
// dot on the tinted-neutral pill body: raw `accent` gold computes 1.83:1 there
// and the `secondary` lavender fill computes 1.03:1, which is the same class of
// defect the Activity icon-role audit already repaired. The light values are
// drawn from the shipped families — aubergine `primary`, the palette's dark
// copper (`compass` in light), the lavender ladder, and `mutedForeground`.
//
// Dark mode is a derived scheme with no purple family at all, so its active
// state takes the gold that stands in for aubergine there. Attention cannot
// also live in that family: the two shipped gold steps computed 1.43:1 apart
// ( finding F6), which is one hue at two lightnesses —
// unreadable as two states. Dark attention is therefore the copper the brief
// names ("copper/gold = needs attention"), a step darker and 12.5° off the
// gold (39.1° → 26.6° in HSL, measured from the shipped values, not the 18°
// this comment first claimed), still clearing the 3:1 non-text floor on the
// charcoal pill body.
export type StatusState = 'active' | 'attention' | 'queued' | 'done';

/** Palette key that carries each state's hue, for audits and chart migrations. */
export const STATUS_RAMP_TOKENS = {
  active: 'statusActive',
  attention: 'statusAttention',
  queued: 'statusQueued',
  done: 'statusDone',
} as const satisfies Record<StatusState, keyof ThemeTokens>;

/** Resolves the ramp against the active theme. */
export function statusRamp(theme: ThemeTokens): Record<StatusState, string> {
  return {
    active: theme.statusActive,
    attention: theme.statusAttention,
    queued: theme.statusQueued,
    done: theme.statusDone,
  };
}

// States only (BUG-UG-NATIVE-CHART-RAMP-DARK-SEPARATION-20261031):
// the ramp colors a state chip, a row dot or a badge. A chart series takes its
// hue from chartPalette.ts instead. Run through the palette validator the ramp
// fails as a series: dark done against queued is ΔE 13.8 under normal vision
// (floor 15), and the light steps leave the lightness band and the chroma
// floor. CHART_SERIES_ORDER and chartSeries() below stay only until the Pulse
// screens move to chartPalette(); nothing new may read them.

/**
 * @deprecated Series hues come from chartPalette() (chartPalette.ts).
 * The order a chart draws unrelated categories in (b02b-3/10/15/24).
 *
 * Campaign pulse used to mix five families across fourteen cards, so gold labeled
 * a period bar, an organizing ring, a "Trainings" area layer, a poll bar and an
 * "Open" record inside one scroll — four different meanings for one hue, which
 * is exactly what the brief §C ramp forbids. A series that *is* a state resolves
 * by name (`statusRamp(theme).done` for a resolved issue); a series that is only
 * a category walks this order instead, so the four approved hues appear in one
 * fixed sequence and gold occupies exactly one position in it.
 */
// Stack order per the iab review, corrected. The order is chosen by its
// weakest adjacent seam, not by any one pair: putting active between done and
// queued fixed the done|queued seam but left queued|attention touching at
// 1.243:1 in light, which is worse than the seam it repaired. This order's
// light boundaries are done|queued 1.554:1, queued|active 3.343:1 and
// active|attention 2.690:1 — every adjacency clears 1.554:1, the highest floor
// any permutation of the four shipped inks can reach.
export const CHART_SERIES_ORDER: readonly StatusState[] = ['done', 'queued', 'active', 'attention'];

/** @deprecated Use chartPalette(theme). The ramp resolved into the category order above. */
export function chartSeries(theme: ThemeTokens): string[] {
  const ramp = statusRamp(theme);
  return CHART_SERIES_ORDER.map((state) => ramp[state]);
}

// Record vocabularies are small and closed, so the mapping is an explicit word
// list rather than a substring match: "Preview" contains "review", and a
// substring rule would file it as needing attention.
const DONE_LABELS = new Set([
  'resolved', 'closed', 'settled', 'done', 'complete', 'completed', 'archived',
  'declined', 'withdrawn', 'read-only', 'ended',
  // A decided record is finished work: an approved or countersigned handshake
  // is not still in progress, and filing it as active would keep it emphasised
  // on a board it has already left.
  'approved', 'confirmed',
]);

const ATTENTION_LABELS = new Set([
  'overdue', 'urgent', 'blocked', 'escalated', 'flagged', 'committee member review', 'committee review',
  'needs attention', 'action needed', 'at risk', 'expiring',
  // The bare word a record can carry on its own, and the deadline phrasing
  // that reads as pressure but is not yet overdue.
  'attention', 'due soon',
  // The Campaign pulse contributor vocabulary (b02b-3): a contributor row that
  // says "Pay attention" is the one row on that list that has to read as
  // attention, and it is the same word the ramp already files under this state.
  'pay attention',
]);

const QUEUED_LABELS = new Set([
  'queued', 'new', 'draft', 'planned', 'preview', 'pending', 'scheduled',
  'requested', 'waiting', 'not started', 'sample', 'unassigned',
]);

/**
 * Best-effort state for a record whose status arrives as free text (issue rows,
 * campaign cards). Anything unrecognised is treated as live work, which is the
 * state that carries no special emphasis beyond the aubergine dot.
 */
export function statusStateForLabel(label: string): StatusState {
  const value = label.trim().toLowerCase();
  if (DONE_LABELS.has(value)) return 'done';
  if (ATTENTION_LABELS.has(value)) return 'attention';
  if (QUEUED_LABELS.has(value)) return 'queued';
  return 'active';
}

// Record #12808 (UX-UNIONGROUND-AUDIT-APPS-STATUS-CHIP-UNCLEAR-20261207) and
// standards 2.8: "Status is a word on its soft colour (ok, due, danger, info).
// Red means late or wrong and nothing else. Never colour alone." Every status
// pill used to share one khaki body with a 6px dot, so Confirmed, Cancelled,
// Completed and No-show read alike. A pill now takes one of the promo
// package's four soft tones (kit/brand/theme/tokens.json ok, due, danger,
// info) or, for a record that simply ended, the neutral body.
export type StatusTone = 'ok' | 'due' | 'danger' | 'info' | 'neutral';

/** Palette keys for each tone: the soft surface and the ink drawn on it. */
export const STATUS_TONE_TOKENS = {
  ok: { surface: 'statusOkSoft', ink: 'statusOk' },
  due: { surface: 'statusDueSoft', ink: 'statusDue' },
  danger: { surface: 'statusDangerSoft', ink: 'statusDanger' },
  info: { surface: 'statusInfoSoft', ink: 'statusInfo' },
  // Grey is the fifth named tone, drawn as the theme's muted ink
  // on its page colour, the exact pair of his drawing in the Union green light
  // theme, and the same named tokens in every other theme (no new colour
  // values); not the khaki `muted` body the Dec 7 check called
  // disabled-looking. Its edge is the theme's light line, as
  // drawn; decoration only, the word carries the meaning.
  neutral: { surface: 'background', ink: 'mutedForeground', edge: 'line' },
} as const satisfies Record<StatusTone, { surface: keyof ThemeTokens; ink: keyof ThemeTokens; edge?: keyof ThemeTokens }>;

/** The tone a ramp state takes when nothing more specific is known. */
export const STATUS_STATE_TONES = {
  done: 'ok',
  attention: 'due',
  queued: 'neutral',
  active: 'info',
} as const satisfies Record<StatusState, StatusTone>;

// Late or wrong: the only words that turn a pill red (2.8). "Overdue" stays an
// attention state for the dot and chart ramp; only its pill turns red.
const DANGER_LABELS = new Set([
  'overdue', 'late', 'past due', 'missed', 'failed', 'expired', 'deadline passed',
  'vencido', 'vencida', 'atrasado', 'atrasada', 'fallido', 'fallida', 'plazo vencido',
]);

// Ended without being done: these recede to the neutral body instead of the
// done green, so a cancelled meeting never reads like a completed one.
const NEUTRAL_LABELS = new Set([
  'cancelled', 'canceled', 'declined', 'withdrawn', 'archived', 'ended', 'read-only',
  'outcome not recorded',
  'cancelada', 'cancelado', 'rechazada', 'rechazado', 'retirada', 'retirado', 'archivada', 'archivado',
  'resultado sin registrar',
]);

/**
 * The pill tone for a status word, given the ramp state its caller chose (or
 * the one the word resolves to). Late or wrong words are always danger, and an
 * ended-but-not-done word is always neutral, whatever the caller's state.
 */
export function statusToneFor(label: string, state?: StatusState): StatusTone {
  const value = label.trim().toLowerCase();
  if (DANGER_LABELS.has(value)) return 'danger';
  if (NEUTRAL_LABELS.has(value)) return 'neutral';
  return STATUS_STATE_TONES[state ?? statusStateForLabel(label)];
}

/**
 * Resolves a tone against the active theme: the pill body, its word and its
 * 1pt edge. Only grey draws a visible edge (the light line); every other tone,
 * and grey in a theme with no line, edges in its own surface so every pill
 * keeps one size.
 */
export function statusTonePair(theme: ThemeTokens, tone: StatusTone): { surface: string; ink: string; edge: string } {
  const tokens: { surface: keyof ThemeTokens; ink: keyof ThemeTokens; edge?: keyof ThemeTokens } = STATUS_TONE_TOKENS[tone];
  const surface = theme[tokens.surface] as string;
  const edge = tokens.edge ? theme[tokens.edge] : undefined;
  return { surface, ink: theme[tokens.ink] as string, edge: typeof edge === 'string' ? edge : surface };
}

/** The pill edge's width: one point, inside the pill's own height. */
export const STATUS_PILL_EDGE_WIDTH = 1;
