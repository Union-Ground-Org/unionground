import { zoneDay } from '../../../../src/lib/zoneTime.js';
import type { NativeUiText } from '../lib/nativeUiCopy';
import type { LiveSearchRow } from '../services/memberSearch';

export function eventSearchDay(row: LiveSearchRow, viewerZone: string): string | null {
  if (row.eventDay) return row.eventDay;
  if (row.eventStartsAtMs == null) return null;
  try {
    return zoneDay(row.eventStartsAtMs, viewerZone);
  } catch { // swallow-ok: keep the result usable without a date on an engine that cannot resolve the zone
    return null;
  }
}

export type SearchRowItem = {
  id: string;
  title: string;
  body: string;
  href?: string;
  /** Which source the result came from; the row says what kind it is. */
  scope?: 'tools' | 'cases' | 'forms' | 'events' | 'rights' | 'ballots';
  /** A case's number ("GR-2026-92042"), shown once in the grey line, not in the title. */
  reference?: string;
};

export type SearchRowPresentation =
  | {
      kind: 'pressable';
      href: string;
      accessibilityRole: 'button';
      accessibilityLabel: string;
    }
  | {
      kind: 'static';
      accessibilityRole: undefined;
      accessibilityLabel: string;
    };

function staticVoiceOverLabel(item: SearchRowItem): string {
  return item.body ? `${item.title}. ${item.body}` : item.title;
}

/**
 * Decide whether a search result is a real destination or a static reading.
 * `spoken`, when given, is the row's whole spoken name (searchRowParts).
 */
export function presentSearchRow(item: SearchRowItem, spoken?: string): SearchRowPresentation {
  if (item.href) {
    return {
      kind: 'pressable',
      href: item.href,
      accessibilityRole: 'button',
      accessibilityLabel: spoken ?? item.title,
    };
  }
  return {
    kind: 'static',
    accessibilityRole: undefined,
    accessibilityLabel: spoken ?? staticVoiceOverLabel(item),
  };
}

export type SearchRowParts = {
  /** The letter in the kind mark: T, C, F, E, R or B (Spanish: H, C, F, E, D, B). */
  mark: string;
  /** The one grey line under the title. */
  meta: string;
  /** What a screen reader says for the row; a case's number comes first. */
  spoken: string;
};

/**
 * Record #12812 (android-admin-307, android-member-274, android-steward-317,
 * ios-admin-096): a result is My
 * work's row: a kind mark, the title on one line, one grey line saying what it
 * is (a case's number and type, "Form · Submitted", "Event · Thu Dec 17", the
 * rights guide's own title, "Ballot · Closes..."), a case's stage pill and an
 * arrow.
 */
export function searchRowParts(item: SearchRowItem, t: NativeUiText, caseStage?: { type: string; step: string }): SearchRowParts {
  // Record #14728: a tool's grey line says only that it is a tool; a screen
  // reader hears the kind, then its name.
  if (item.scope === 'tools') {
    const kind = t('Tool');
    return { mark: initial(kind), meta: kind, spoken: [kind, item.title].join(', ') };
  }
  if (item.scope === 'cases') {
    const kind = t('Issue');
    const type = caseStage?.type ?? item.body;
    const reference = item.reference ?? '';
    return {
      mark: initial(kind),
      meta: [reference, type].filter(Boolean).join(' · '),
      spoken: [reference ? `${kind} ${reference}` : kind, item.title, type, caseStage?.step].filter(Boolean).join(', '),
    };
  }
  if (item.scope === 'rights') {
    return { mark: initial(t('Rights')), meta: t('Organizing rights'), spoken: [t('Organizing rights'), item.title].join(', ') };
  }
  const kind = item.scope === 'forms' ? t('Form') : item.scope === 'events' ? t('Meeting') : item.scope === 'ballots' ? t('Vote') : '';
  const meta = [kind, item.body].filter(Boolean).join(' · ');
  return { mark: kind ? initial(kind) : '', meta, spoken: [kind, item.title, item.body].filter(Boolean).join(', ') };
}

function initial(word: string): string {
  return word.slice(0, 1).toLocaleUpperCase();
}

/** Push only when the row actually has a destination. Hrefless rows no-op. */
export function pressSearchRow(
  row: SearchRowPresentation,
  push: (href: string) => void,
): void {
  if (row.kind !== 'pressable') return;
  push(row.href);
}
