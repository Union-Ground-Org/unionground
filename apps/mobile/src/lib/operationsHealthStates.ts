// REQ-UG-LOVABLE-AUDIT-NATIVE-FIXES-BALLOT-FIRST-20261103 (audit
// MOB-ADMIN-12; #7001): Operations health decides
// what its two panels say from the load itself, never from the derived job
// desk. buildJobHealthDesk returns the whole job catalog even with no recorded
// runs, so its length cannot tell loading, a failed read and "never run" apart.

import { AUDIT_LEDGER_DOMAINS, auditLedgerEventLabelKey, PREPARED_KNOWLEDGE_UPLOAD_LABEL } from '../../../../src/features/operations/auditEventLabel.js';
import auditLedgerCopy from './auditLedgerCopy.json';
import { nativeCatalogLabel, readableRecordKey, type NativeLanguage, type NativeUiKey } from './nativeUiCopy';
import { operationsHealthCopy } from './operationsHealthCopy';

export type OperationsLoadInput = {
  authorized: boolean;
  live: boolean;
  loading: boolean;
  // A failed read of the ledger and job health. An acknowledgement or retry
  // request that fails is a separate notice and never lands here.
  loadError: string | null;
};

export type OperationsPanelState = 'loading' | 'unavailable' | 'not_loaded' | 'ready';

export function operationsPanelState({ authorized, live, loading, loadError }: OperationsLoadInput): OperationsPanelState {
  if (!authorized || !live) return 'unavailable';
  if (loading) return 'loading';
  if (loadError) return 'not_loaded';
  return 'ready';
}

export function auditLedgerReason(state: OperationsPanelState): NativeUiKey | null {
  if (state === 'unavailable') return 'Active organization Admins can open the audit log after signing in with two-step verification.';
  if (state === 'not_loaded') return 'The audit log couldn’t load. Tap Try again below.';
  return null;
}

// Metro brings in entire dictionaries. Keep only the audit labels here and
// check this table against the website catalogue in the audit ledger test.
const AUDIT_TRANSLATIONS: Readonly<Record<string, Record<NativeLanguage, string> | undefined>> = auditLedgerCopy;

function auditTranslation(language: NativeLanguage, key: string): string | undefined {
  return Object.hasOwn(AUDIT_TRANSLATIONS, key) ? AUDIT_TRANSLATIONS[key]?.[language] : undefined;
}

const NATIVE_EVENT_LABELS = new Map([
  ['analytics_snapshot_read', 'Analytics snapshot read'],
  ['message.react', 'Message reaction'],
]);

const CATALOGUE_PLACEMENT_LABELS = {
  en: 'Organization directory listing changed',
  es: 'Se cambió la ficha de la organización en el directorio',
};

function auditKeyFallback(value: string): string | undefined {
  const label = readableRecordKey(value);
  return /^(?=.*\p{L})[\p{L}\p{M}\p{N} ]+$/u.test(label) ? label : undefined;
}

export function auditEventLabel(eventType: string, reviewStatus: string | null, language: NativeLanguage = 'en'): string {
  const key = auditLedgerEventLabelKey({ eventType, metadata: { reviewStatus } });
  // Keep the phone's sentence case and its existing translation for this state.
  if (key === PREPARED_KNOWLEDGE_UPLOAD_LABEL) return nativeCatalogLabel(language, 'Knowledge file upload started');
  if (key) {
    const label = auditTranslation(language, key);
    if (label) return label;
  }
  if (eventType === 'organization_catalog_placement_changed') return CATALOGUE_PLACEMENT_LABELS[language];
  return nativeCatalogLabel(language, NATIVE_EVENT_LABELS.get(eventType) ?? auditKeyFallback(eventType) ?? 'Unknown event');
}

export function auditDomainLabel(domain: string, language: NativeLanguage): string {
  if (AUDIT_LEDGER_DOMAINS.includes(domain)) {
    const label = auditTranslation(language, `operations.audit.domainName.${domain}`);
    if (label) return label;
  }
  return nativeCatalogLabel(language, auditKeyFallback(domain) ?? 'Unknown category');
}

// "No recent activity" is true only after a read that succeeded.
export function auditLedgerEmpty(state: OperationsPanelState, eventCount: number): boolean {
  return state === 'ready' && eventCount === 0;
}

export type JobsPanelMessage = { title: string; body: string } | null;

// The recorded-run count is the raw row count from list_organization_job_health,
// not the catalog: a successful read with no rows means no job has run yet.
export function jobsPanelMessage(state: OperationsPanelState, recordedRunRows: number, language: NativeLanguage = 'en'): JobsPanelMessage {
  const copy = operationsHealthCopy[language];
  if (state !== 'ready') return copy[state];
  return recordedRunRows === 0 ? copy.noRuns : null;
}

// Job cards are drawn only from a read that succeeded, so a pending or failed
// read never shows the catalog as if every job had simply never run.
export function showJobCards(state: OperationsPanelState): boolean {
  return state === 'ready';
}
