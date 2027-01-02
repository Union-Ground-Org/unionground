import type { NativeLanguage } from './nativeUiCopy';
import { workloadFieldLabel } from './workloadEntryText';

// Record #14665, area 1: the Steward desk's
// Workload intelligence and Assignment review, read from the same server
// function the website's panel reads (get_steward_workload_intelligence,
// src/views/StewardView.jsx WorkloadIntelligencePanel). Read only: the website
// offers no action on this panel either.

// The website's names for the eight categories (workload.cat.* in
// src/lib/i18n/locales/{en,es}/workload.js).
export const STEWARD_WORKLOAD_CATEGORY_NAMES: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  priority: ['Priority', 'Prioridad'],
  pending: ['Pending', 'Pendientes'],
  unread_docs: ['Unread docs', 'Docs sin leer'],
  todos: ['To-dos', 'Tareas'],
  referrals: ['Referrals', 'Referencias'],
  ce_activities: ['CE activities', 'Actividades CE'],
  assistance_requests: ['Assistance requests', 'Solicitudes de ayuda'],
  aged_cases: ['Aged issues', 'Asuntos antiguos'],
});
const CATEGORY_KEYS = Object.keys(STEWARD_WORKLOAD_CATEGORY_NAMES);

export type StewardWorkloadReason = 'history_unavailable' | 'anonymity_floor' | 'insufficient_weeks' | 'chapter_unavailable' | 'read_error';
export type StewardWorkloadTrend = { key: string; name: string; latest: number; forecast: number; slope: number };
export type StewardWorkloadSteward = { key: string; name: string; active: number; dueSoon: number; overdue: number };
export type StewardWorkloadSuggestion = { key: string; fromName: string; toName: string; count: number };
export type StewardWorkload = {
  available: boolean;
  reason: StewardWorkloadReason;
  eligibleWeeks: number;
  trends: StewardWorkloadTrend[];
  stewards: StewardWorkloadSteward[];
  suggestions: StewardWorkloadSuggestion[];
  // The server's adjusted-period block, for workloadPeriodNote.
  period: unknown;
};

// A field of the organization's workload form, as the phone reads it
// (services/unitSettings.ts UnitField).
export type WorkloadConfigurationField = { key: string; label: string; kind: string; visible: boolean; retired: boolean };
export type WorkloadConfiguration = { version: number; definition: { fields: readonly WorkloadConfigurationField[] } } | null;

const REASONS: readonly StewardWorkloadReason[] = ['history_unavailable', 'anonymity_floor', 'insufficient_weeks', 'chapter_unavailable', 'read_error'];
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const rows = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const count = (value: unknown): number => { const n = finite(value); return n !== null && n >= 0 ? Math.round(n) : 0; };

// The website's configuredWorkloadCategories (src/lib/workloadConfiguration.js):
// an applied configuration (version above 0) keeps, orders and names the
// categories by its visible, current category fields.
export function configuredWorkloadCategories(configuration: WorkloadConfiguration, language: NativeLanguage): { key: string; name: string }[] | null {
  if (!configuration || !(configuration.version > 0) || !Array.isArray(configuration.definition?.fields)) return null;
  return configuration.definition.fields
    .filter((field: WorkloadConfigurationField) => field.visible && !field.retired && field.kind === 'category' && CATEGORY_KEYS.includes(field.key))
    .map((field: WorkloadConfigurationField) => ({ key: field.key, name: catalogueCategoryName(field.label, language) ?? workloadFieldLabel(field, language) }));
}

// The website resolves a label that is a catalogue key (workload.cat.*) to the
// catalogue's own name, so an applied form that keeps the stock key reads
// "CE activities", not the phone log's "Continuing education" (#14818).
function catalogueCategoryName(label: string, language: NativeLanguage): string | null {
  const key = /^workload\.cat\.([a-z_]+)$/u.exec(label)?.[1];
  const names = key ? STEWARD_WORKLOAD_CATEGORY_NAMES[key] : undefined;
  return names ? names[language === 'es' ? 1 : 0] : null;
}

export function normalizeStewardWorkload(raw: unknown, configuration: WorkloadConfiguration, language: NativeLanguage): StewardWorkload {
  const data = record(raw);
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || typeof data.available !== 'boolean') {
    return { available: false, reason: 'read_error', eligibleWeeks: 0, trends: [], stewards: [], suggestions: [], period: undefined };
  }
  const reason = REASONS.find((entry) => entry === data.reason) ?? 'read_error';
  const serverRows = rows(data.categories).flatMap((row) => {
    const key = text(row.key);
    const latest = finite(row.latest), forecast = finite(row.forecast4Weeks), slope = finite(row.slope);
    if (!key || latest === null || forecast === null || slope === null) return [];
    const known = STEWARD_WORKLOAD_CATEGORY_NAMES[key];
    const name = text(row.name) || (known ? known[language === 'es' ? 1 : 0] : key.replace(/_/gu, ' '));
    return [{ key, name, latest, forecast, slope }];
  });
  const configured = configuredWorkloadCategories(configuration, language);
  const trends = configured
    ? configured.flatMap(({ key, name }) => serverRows.filter((row) => row.key === key).map((row) => ({ ...row, name })))
    : serverRows;
  const rebalancing = record(data.rebalancing);
  const stewards = rows(rebalancing.stewards).flatMap((row, index) => {
    const name = text(row.name);
    if (!name) return [];
    return [{ key: text(row.userId) || text(row.id) || `steward-${index}`, name, active: count(row.activeCases), dueSoon: count(row.dueSoon), overdue: count(row.overdue) }];
  });
  const suggestions = rows(rebalancing.suggestions).flatMap((row, index) => {
    const fromName = text(row.fromName), toName = text(row.toName);
    if (!fromName || !toName) return [];
    return [{ key: `${text(row.fromUserId) || text(row.fromId) || index}-${text(row.toUserId) || text(row.toId) || index}`, fromName, toName, count: count(row.reviewCount) }];
  });
  return { available: data.available, reason, eligibleWeeks: count(data.eligibleWeeks), trends, stewards, suggestions, period: data };
}
