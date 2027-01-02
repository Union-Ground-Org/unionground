import { inReaderLanguage } from '../../../../src/lib/bilingualContent.js';
import { DEFAULT_LANGUAGE, isShippedLanguage } from '../../../../src/lib/languages.js';
import type { StewardFormReviewRow, StewardRequestRow } from '../services/stewardDeskSections';
import { formatFormSubmittedAt, isAppTemplateTitle } from '../services/stewardFormReview';
import { nativeCatalogLabel, nativeUiText, type NativeLanguage, type NativeUiText } from '../lib/nativeUiCopy';
import { rightsCategoryLabel } from '../lib/rightsLessonLanguage';

// A11Y-UG-NATIVE-STEWARD-ROW-ACTIONS-OMIT-TARGET-20261109: every
// repeated Acknowledge, Close request and Review button is named with its
// visible action text first, then the member and the record it acts on, so a
// screen reader or speech control can tell two cards apart. When two cards
// would still read the same (one member, one topic), the name says which of
// them it is instead of leaving the reader to count rows.

function withOrdinals<T>(rows: readonly T[], base: (row: T) => string, t: NativeUiText): Map<T, string> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(base(row), (counts.get(base(row)) ?? 0) + 1);
  const seen = new Map<string, number>();
  const names = new Map<T, string>();
  for (const row of rows) {
    const name = base(row);
    const total = counts.get(name) ?? 1;
    if (total === 1) {
      names.set(row, name);
      continue;
    }
    const position = (seen.get(name) ?? 0) + 1;
    seen.set(name, position);
    names.set(row, t('{name}, {position} of {total}', { name, position, total }));
  }
  return names;
}

export function stewardRequestTargets(rows: readonly StewardRequestRow[], t: NativeUiText, language: NativeLanguage = 'en'): Map<StewardRequestRow, string> {
  return withOrdinals(rows, (row) => {
    // The topic is the rights lesson's app-owned label, shown in the reader's language.
    const topic = rightsCategoryLabel(row.topic.trim(), language);
    return t(topic ? 'request from {name}: {topic}' : 'request from {name}', { name: row.memberName, topic });
  }, t);
}

export function stewardRequestActionName(action: 'acknowledge' | 'close', target: string, t: NativeUiText): string {
  return t(action === 'acknowledge' ? 'Acknowledge {target}' : 'Close {target}', { target });
}

// Ledgers 1031 and 1034: a filed form's name for the reader. The registry's
// own Spanish name first. Otherwise the registry's mark decides: a known
// built-in gets the app's Spanish for its title; a known organization template
// keeps its name exactly as written, even when it equals a built-in's title.
// When the read that carries the mark failed (absent or null), the app's
// built-in titles are named in Spanish as before, so that path is unchanged.
export function stewardFormName(label: string, labelEs: string | undefined, language: NativeLanguage, builtIn?: boolean | null): string {
  if (language === DEFAULT_LANGUAGE || !isShippedLanguage(language)) return label;
  // The form's own name in the reader's language (the website's rule), else
  // the app's catalog name for a built-in title, else the name as written.
  const own = inReaderLanguage(language, undefined, labelEs) as string | undefined;
  if (own) return own;
  return builtIn !== false && isAppTemplateTitle(label) ? nativeCatalogLabel(language, label) : label;
}

export function stewardFormReviewNames(rows: readonly StewardFormReviewRow[], language: NativeLanguage = 'en', submittedLabel = (row: StewardFormReviewRow) => formatFormSubmittedAt(row.submittedAt, language)): Map<StewardFormReviewRow, string> {
  const t = nativeUiText(language);
  return withOrdinals(rows, (row) => t('Review {form} from {member}, {submitted}', {
    form: stewardFormName(row.templateLabel, row.templateLabelEs, language, row.templateBuiltIn),
    member: row.memberName,
    submitted: submittedLabel(row),
  }), t);
}
