// REQ-UNIONGROUND-WAGE-CLAIM-DEADLINE-PROTECTION-20261214 (#14376):
// Native helpers for federal and state wage, retaliation, and fair-employment
// filing windows. Mirrors src/lib/wageClaimDeadlines.js and reuses
// apps/mobile/src/lib/ulpDeadline.ts patterns.
import { referencePeriod } from './rightsReference';
import { groupTimeZone, zoneDay } from '../../../../src/lib/zoneTime.js';

export const WAGE_CLAIM_DEADLINES_SWITCH = 'features.cases.wage_claim_deadlines';

/**
 * The pay log's "Wage filing deadlines" and "Retaliation filing deadlines" stay
 * hidden for everybody, also with the feature switched on, until a filing period
 * can be counted again (#15633 lists the conditions). true brings them back.
 */
export const PAY_LOG_FILING_BUTTONS: boolean = false;

export type FilingRuleKind = 'wage_agency' | 'wage_court' | 'labor_retaliation' | 'fair_employment';
export type FilingVerificationStatus = 'verified' | 'not_verified' | 'no_state_agency' | 'no_statutory_limit';
export type FilingExtendedPeriodKind = 'willful' | 'deferral_agency';

export type FilingWindowRow = {
  jurisdiction: string;
  ruleKind: FilingRuleKind;
  periodValue: number | null;
  periodUnit: string | null;
  extendedPeriodValue: number | null;
  extendedPeriodUnit: string | null;
  extendedPeriodKind: FilingExtendedPeriodKind | null;
  deadline: string | null;
  extendedDeadline: string | null;
  agencyName: string | null;
  statute: string | null;
  verificationStatus: FilingVerificationStatus;
  provenance: unknown;
};

export type CaseFilingWindowsPayload = {
  enabled: boolean;
  applicable?: boolean;
  caseId?: string;
  incidentOn?: string | null;
  timeZone?: string | null;
  country?: string | null;
  state?: string | null;
  stateSource?: string | null;
  savedFilingState?: string | null;
  windows: FilingWindowRow[];
};

export type ScheduleFilingStatePlan = {
  stateToSend: string | null;
  effectiveState: string | null;
  explicitPickConsent: boolean;
  addressNotSavedHint: boolean;
};

export type FilingScheduleFailure = 'off' | 'caseGone' | 'failed';

/** Why the server refused a schedule; it changes nothing when it refuses. */
export function filingScheduleFailure(error: unknown): FilingScheduleFailure {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  if (code === '55000') return 'off';
  return code === 'P0002' ? 'caseGone' : 'failed';
}

/** The label the server gives the statutory windows it adds to a case. */
function isFilingWindowDeadline(deadline: { kind: string; label: string }): boolean {
  return deadline.kind === 'filing' && /^(?:Federal|[A-Z]{2}) filing window: /u.test(deadline.label);
}

/** Union Ground waived this window by itself: its reminder is gone and marked expired. A person's own waiver, or Keep waived, clears that mark. */
export function waivedByUnionGround(row: Record<string, unknown>): boolean {
  return row.status === 'waived' && !row.reminder_at && row.reminder_disposition === 'expired'
    && isFilingWindowDeadline({ kind: String(row.kind), label: String(row.label) });
}

// selectedState: null recalls the saved choice, '' is Use default, which
// clears it when reminders are scheduled.
export function planFilingScheduleState(
  selectedState: string | null | undefined,
  payloadState: string | null | undefined,
  stateSource: string | null | undefined,
): ScheduleFilingStatePlan {
  if (selectedState === '') {
    return {
      stateToSend: '',
      effectiveState: stateSource === 'member_address' ? null : normalizeFilingState(payloadState),
      explicitPickConsent: false,
      addressNotSavedHint: false,
    };
  }
  const picked = normalizeFilingState(selectedState);
  if (picked) {
    return {
      stateToSend: picked,
      effectiveState: picked,
      explicitPickConsent: true,
      addressNotSavedHint: false,
    };
  }
  const active = normalizeFilingState(payloadState);
  if (stateSource === 'member_address' && active) {
    // Privacy: never implicitly save a home-address state when the
    // picker is empty; schedule federal-only unless the member picks a state.
    return {
      stateToSend: null,
      effectiveState: null,
      explicitPickConsent: false,
      addressNotSavedHint: true,
    };
  }
  if (active && stateSource !== 'member_address') {
    return {
      stateToSend: null,
      effectiveState: active,
      explicitPickConsent: false,
      addressNotSavedHint: false,
    };
  }
  return {
    stateToSend: null,
    effectiveState: null,
    explicitPickConsent: false,
    addressNotSavedHint: false,
  };
}

const VALID_RULE_KINDS: readonly FilingRuleKind[] = [
  'wage_agency',
  'wage_court',
  'labor_retaliation',
  'fair_employment',
];
const VALID_STATUSES: readonly FilingVerificationStatus[] = [
  'verified',
  'not_verified',
  'no_state_agency',
  'no_statutory_limit',
];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATE_CODE = /^[A-Z]{2}$/;

export function normalizeFilingState(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toUpperCase();
  if (!STATE_CODE.test(clean) || clean === 'US') return null;
  return clean;
}

export function matchingFilingRuleKinds(
  kind: string | null | undefined,
  options: { retaliationFlagged?: boolean; shared?: boolean } = {},
): FilingRuleKind[] {
  const { retaliationFlagged = false, shared = true } = options;
  const out = new Set<FilingRuleKind>();
  if (shared !== false) {
    const normalized = String(kind ?? '').trim().toLowerCase();
    if (normalized) {
      const isRetaliation =
        normalized === 'retaliation'
        || normalized === 'represalia'
        || normalized === 'represalias'
        || normalized === 'account shut off'
        || normalized === 'account_shut_off'
        || normalized === 'deactivation'
        || normalized === 'cuenta desactivada'
        || normalized === 'legal threat'
        || normalized === 'legal_threat'
        || normalized === 'amenaza legal'
        || normalized.includes('retaliat')
        || normalized.includes('represal')
        || normalized.includes('shut off')
        || normalized.includes('shut_off')
        || normalized.includes('deactivat')
        || normalized.includes('desactiv')
        || normalized.includes('legal threat')
        || normalized.includes('legal_threat')
        || normalized.includes('amenaza legal');
      const isWage =
        normalized === 'pay'
        || normalized === 'wage'
        || normalized === 'wages'
        || normalized === 'unpaid_wage'
        || normalized === 'unpaid wages'
        || normalized === 'pay_offer'
        || normalized === 'pay_discrepancy'
        || normalized === 'deduction'
        || normalized === 'overtime'
        || normalized === 'salario'
        || normalized === 'salarios'
        || normalized === 'pago'
        || normalized.includes('wage')
        || normalized.includes('pay')
        || normalized.includes('salario');
      if (isRetaliation) {
        out.add('labor_retaliation');
        out.add('fair_employment');
        out.add('wage_agency');
        out.add('wage_court');
      } else if (isWage) {
        out.add('wage_agency');
        out.add('wage_court');
      }
    }
  }
  if (retaliationFlagged) {
    out.add('labor_retaliation');
    out.add('fair_employment');
  }
  return (['labor_retaliation', 'wage_agency', 'wage_court', 'fair_employment'] as const).filter((k) => out.has(k));
}

const ISO_DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function utcDayNumber(year: number, monthIndex: number, day: number): number {
  return Math.round(Date.UTC(year, monthIndex, day) / DAY_MS);
}

function captureMethodOf(provenance: unknown): string | null {
  if (!provenance || typeof provenance !== 'object') return null;
  const capture = (provenance as Record<string, unknown>).capture;
  if (!capture || typeof capture !== 'object') return null;
  const method = (capture as Record<string, unknown>).method;
  return typeof method === 'string' ? method : null;
}

export function filingWindowIsVerified(row: FilingWindowRow): boolean {
  return row.verificationStatus === 'verified' && captureMethodOf(row.provenance) !== 'authored';
}

export function filingWindowIsUnreviewed(row: FilingWindowRow): boolean {
  if (!row.provenance || typeof row.provenance !== 'object') return true;
  const review = (row.provenance as Record<string, unknown>).review;
  if (!review || typeof review !== 'object') return true;
  return (review as Record<string, unknown>).status !== 'reviewed';
}

export function parseCaseFilingWindowsPayload(raw: unknown): CaseFilingWindowsPayload {
  if (!raw || typeof raw !== 'object') return { enabled: false, windows: [] };
  const obj = raw as Record<string, unknown>;
  if (obj.enabled !== true) return { enabled: false, windows: [] };
  const rawWindows = Array.isArray(obj.windows) ? obj.windows : [];
  const windows: FilingWindowRow[] = [];
  for (const item of rawWindows) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (typeof row.jurisdiction !== 'string' || !VALID_RULE_KINDS.includes(row.ruleKind as FilingRuleKind)) continue;
    const rawStatus = VALID_STATUSES.includes(row.verificationStatus as FilingVerificationStatus)
      ? (row.verificationStatus as FilingVerificationStatus)
      : 'not_verified';
    const provenance = row.provenance ?? null;
    const status: FilingVerificationStatus = rawStatus === 'verified' && captureMethodOf(provenance) === 'authored'
      ? 'not_verified'
      : rawStatus;
    const rawExtVal = row.extendedPeriodValue ?? row.willfulPeriodValue;
    const rawExtUnit = row.extendedPeriodUnit ?? row.willfulPeriodUnit;
    const rawExtDeadline = row.extendedDeadline ?? row.willfulDeadline;
    const rawExtKind = row.extendedPeriodKind;
    const extKind: FilingExtendedPeriodKind | null = rawExtKind === 'willful' || rawExtKind === 'deferral_agency'
      ? rawExtKind
      : (typeof rawExtVal === 'number' ? (row.ruleKind === 'fair_employment' ? 'deferral_agency' : 'willful') : null);
    const verified = status === 'verified';
    windows.push({
      jurisdiction: row.jurisdiction,
      ruleKind: row.ruleKind as FilingRuleKind,
      periodValue: verified && typeof row.periodValue === 'number' && Number.isInteger(row.periodValue) ? row.periodValue : null,
      periodUnit: verified && typeof row.periodUnit === 'string' ? row.periodUnit : null,
      extendedPeriodValue: verified && typeof rawExtVal === 'number' && Number.isInteger(rawExtVal) ? rawExtVal : null,
      extendedPeriodUnit: verified && typeof rawExtUnit === 'string' ? rawExtUnit : null,
      extendedPeriodKind: verified ? extKind : null,
      deadline: verified && typeof row.deadline === 'string' && ISO_DATE.test(row.deadline) ? row.deadline : null,
      extendedDeadline: verified && typeof rawExtDeadline === 'string' && ISO_DATE.test(rawExtDeadline) ? rawExtDeadline : null,
      agencyName: typeof row.agencyName === 'string' ? row.agencyName : null,
      statute: typeof row.statute === 'string' ? row.statute : null,
      verificationStatus: status,
      provenance,
    });
  }
  return {
    enabled: true,
    applicable: obj.applicable !== false,
    caseId: typeof obj.caseId === 'string' ? obj.caseId : undefined,
    incidentOn: typeof obj.incidentOn === 'string' && ISO_DATE.test(obj.incidentOn) ? obj.incidentOn : null,
    timeZone: typeof obj.timeZone === 'string' ? obj.timeZone : null,
    country: typeof obj.country === 'string' ? obj.country : null,
    state: typeof obj.state === 'string' ? obj.state : null,
    stateSource: typeof obj.stateSource === 'string' ? obj.stateSource : null,
    savedFilingState: typeof obj.savedFilingState === 'string' ? obj.savedFilingState : null,
    windows,
  };
}

export function formatNativeFilingPeriod(
  periodValue: number | null,
  periodUnit: string | null,
  language: 'en' | 'es',
): string {
  if (periodValue === null || !periodUnit) {
    return referencePeriod(null, language);
  }
  return referencePeriod({ value: periodValue, unit: periodUnit }, language);
}

export type FilingWindowSeverity = 'passed' | 'critical' | 'warning' | 'scheduled';

export function nativeFilingWindowDays(
  deadline: string | null,
  timeZone: string | null | undefined = null,
  now: Date = new Date(),
): number | null {
  const match = typeof deadline === 'string' ? ISO_DATE_PARTS.exec(deadline) : null;
  if (!match) return null;
  const todayIso = zoneDay(now, groupTimeZone(timeZone));
  const todayMatch = ISO_DATE_PARTS.exec(todayIso ?? '');
  if (!todayMatch) return null;
  const due = utcDayNumber(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = utcDayNumber(Number(todayMatch[1]), Number(todayMatch[2]) - 1, Number(todayMatch[3]));
  return due - today;
}

export function nativeFilingWindowSeverity(
  deadline: string | null,
  timeZone: string | null | undefined = null,
  now: Date = new Date(),
): FilingWindowSeverity | null {
  const days = nativeFilingWindowDays(deadline, timeZone, now);
  if (days === null) return null;
  if (days < 0) return 'passed';
  if (days <= 7) return 'critical';
  if (days <= 30) return 'warning';
  return 'scheduled';
}

export function nativeFilingWindowDaysText(days: number | null, language: 'en' | 'es'): string {
  if (days === null) return '';
  if (language === 'es') {
    if (days < 0) return 'Esta fecha ya pasó. Comunícate con el comité de inmediato.';
    if (days === 0) return 'Vence hoy';
    return days === 1 ? 'Queda 1 día' : `Quedan ${days} días`;
  }
  if (days < 0) return 'This date has passed. Contact the committee right away.';
  if (days === 0) return 'Due today';
  return days === 1 ? '1 day left' : `${days} days left`;
}

export function nativeFormatFilingDate(isoDate: string, language: 'en' | 'es'): string {
  const match = ISO_DATE_PARTS.exec(isoDate);
  if (!match) return '';
  const value = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  // Plain es, as the issue screen's other dates (#14910): on an iPhone es-US
  // puts the month first.
  return new Intl.DateTimeFormat(language === 'es' ? 'es' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(value);
}
