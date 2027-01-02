// BUG-UG-NATIVE-CASE-STEP-KEYS-SHOWN-20261106 (#7197): when a grievance
// procedure applies, member_cases.step and casework_step_transitions hold step
// keys (filing, step_2_appeal, ...). Web names them through
// casework_get_case_procedure (CasesView procedureStep.label); native does the
// same here. A free-text step, a key the procedure does not define, or a failed
// procedure read shows the stored text unchanged, and never hides the case.

import { caseTypeTranslationKey } from '../../../../src/lib/caseTypes.js';
import { caseRowLine } from './caseRowLine';
import type { NativeLanguage, NativeUiKey } from './nativeUiCopy';
import { isReadRefusal } from './readRefusal';

export type StepLabels = ReadonlyMap<string, string>;

export type CaseProcedureRequest = (caseID: string) => PromiseLike<{ data: unknown; error: unknown }>;

// The procedure JSON's steps as key -> label; anything malformed is skipped.
export function procedureStepLabels(value: unknown): Map<string, string> {
  const labels = new Map<string, string>();
  const steps = value && typeof value === 'object' && !Array.isArray(value) ? (value as { steps?: unknown }).steps : null;
  if (!Array.isArray(steps)) return labels;
  const items: unknown[] = steps;
  for (const step of items) {
    const row = step && typeof step === 'object' && !Array.isArray(step) ? step as Record<string, unknown> : {};
    if (typeof row.key === 'string' && typeof row.label === 'string' && row.label.trim()) labels.set(row.key, row.label.trim());
  }
  return labels;
}

// The step as a person reads it: the procedure's label for a key it defines,
// otherwise the stored text as written.
export function caseStepText(step: unknown, labels?: StepLabels | null): string {
  const stored = typeof step === 'string' ? step.trim() : '';
  return (stored && labels?.get(stored)) || stored;
}

export type CaseProcedureRead = {
  labels: Map<string, string>;
  // The resolved procedure JSON, or null when none applies or the read failed.
  procedure: Record<string, unknown> | null;
  // The read failed (the procedure tree says so and offers Try again; #13236).
  failed: boolean;
};

// One case's procedure: its labels, the procedure itself and whether the read
// failed. A failed or refused read is an empty map and no procedure.
export async function loadCaseProcedureRead(request: CaseProcedureRequest, caseID: string): Promise<CaseProcedureRead> {
  if (!caseID) return { labels: new Map(), procedure: null, failed: false };
  try {
    const { data, error } = await request(caseID);
    // A refusal (a PIN session's step-up, an unmet MFA check, an expired or
    // rejected session: isReadRefusal) is not a failed load: Try again would
    // be refused the same way, so the tree stays away.
    // A missing function (an older server) means no procedure, not a failure.
    if (error) return { labels: new Map(), procedure: null, failed: !isReadRefusal(error) && (error as { code?: unknown }).code !== 'PGRST202' };
    const procedure = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null;
    return { labels: procedureStepLabels(data), procedure, failed: false };
  } catch {
    return { labels: new Map(), procedure: null, failed: true };
  }
}

// One case's procedure labels; a failed or refused read is an empty map.
export async function loadCaseStepLabels(request: CaseProcedureRequest, caseID: string): Promise<Map<string, string>> {
  return (await loadCaseProcedureRead(request, caseID)).labels;
}

export type StepScopeRow = {
  id: string;
  step: unknown;
  organization_id?: unknown;
  chapter_id?: unknown;
  case_type?: unknown;
};

// The server resolves a case's procedure from its organization, chapter and
// case type (private.casework_resolve_procedure), so one read per distinct
// scope labels every case in it. `labels` is case id -> label for the rows whose
// stored step is a key of their procedure; `unread` holds the ids of the rows a
// failed read leaves at "Step name unavailable", so the screen can say so (#16739).
export const MAX_STEP_LABEL_SCOPES = 20;

export async function loadCaseStepLabelsByScope(request: CaseProcedureRequest, rows: readonly StepScopeRow[]): Promise<{ labels: Map<string, string>; unread: Set<string> }> {
  const scopes = new Map<string, { probe: string; members: StepScopeRow[] }>();
  for (const row of rows) {
    if (!row.id || typeof row.step !== 'string' || !row.step.trim()) continue;
    const scope = JSON.stringify([row.organization_id ?? null, row.chapter_id ?? null, row.case_type ?? null]);
    const group = scopes.get(scope);
    if (group) group.members.push(row);
    else if (scopes.size < MAX_STEP_LABEL_SCOPES) scopes.set(scope, { probe: row.id, members: [row] });
  }
  const resolved = await Promise.all([...scopes.values()].map(async ({ probe, members }) => ({ members, read: await loadCaseProcedureRead(request, probe) })));
  const labels = new Map<string, string>();
  const unread = new Set<string>();
  for (const { members, read } of resolved) {
    for (const row of members) {
      const stored = String(row.step).trim();
      const label = read.labels.get(stored);
      if (label) labels.set(row.id, label);
      else if (read.failed && isUnnamedStepKey(stored)) unread.add(row.id);
    }
  }
  return { labels, unread };
}

// A loaded case's step for display: its procedure label when the dashboard or
// detail read found one, otherwise the stored text.
export function memberCaseStep(item: { step: string; stepLabel?: string }): string {
  return item.stepLabel || item.step;
}

// Use the same product labels on the list and detail. An organization-authored
// label can match unrelated catalog copy, such as "Open"; keep it as written.
const MEMBER_CASE_STAGE_LABELS: ReadonlySet<string> = new Set<NativeUiKey>([
  'Intake', 'Intake and investigation', 'Step 1', 'Step 2', 'Step 3',
  'Step 1 — Supervisor meeting', 'Step 2 — Department head', 'Step 3 — County Labor Relations',
  'Step 1 — Site director', 'Step 2 — Brightwater Human Resources',
  'Arbitration', 'Arbitration referral', 'Investigatory interview (Weingarten)',
  'Loudermill hearing', 'Mediation', 'Closed',
]);

// #11607: one step text in the language on screen. An app-known stage is
// named through the catalogue; any other text (an organization's own step
// name) is shown exactly as stored. Home's Next-up and What-matters cards and
// the Work board read this, like the case list and detail read
// memberCaseLabels, so a Spanish visitor never sees the stored English stage.
export function caseStageLabel(step: string, catalogLabel: (label: string) => string): string {
  return MEMBER_CASE_STAGE_LABELS.has(step) ? catalogLabel(step) : step;
}

const UNNAMED_STEP: NativeUiKey = 'Step name unavailable';

// #15869: a stored step without a name. A case keeps its step as a key
// ("filing", "step_1", "department-meeting"), and a key says nothing about the
// name the union gives the step today, so it is never shown and never turned
// into a number. Typed text stays; capitals count only with an underscore, so
// "PRE-ARB" is text (as on the website, src/lib/caseStepName.js).
function isUnnamedStepKey(stored: string): boolean {
  return stored === 'filing' || /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/.test(stored) || /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(stored);
}

function storedStepWords(stored: string, catalogLabel: (label: string) => string): string {
  if (stored === 'arbitration') return catalogLabel('Arbitration');
  return isUnnamedStepKey(stored) ? catalogLabel(UNNAMED_STEP) : caseStageLabel(stored, catalogLabel);
}

// A step in a case's moves, in the language on screen.
export function caseMoveStepLabel(step: string, labels: StepLabels | null | undefined, catalogLabel: (label: string) => string): string {
  const stored = step.trim();
  return labels?.get(stored) ? caseStageLabel(caseStepText(stored, labels), catalogLabel) : storedStepWords(stored, catalogLabel);
}

// The step of a row of cases: its procedure's name when the row carries one.
export function caseRowStepLabel(item: { step?: string | null; stepLabel?: string }, catalogLabel: (label: string) => string): string {
  return item.stepLabel ? caseStageLabel(item.stepLabel, catalogLabel) : storedStepWords((item.step ?? '').trim(), catalogLabel);
}

// #9496: a case's type in the language on screen. The organization's own label
// comes first (useOrganizationCaseTypes); before that catalog loads, a starter
// type goes through the catalogue and any other type shows as stored.
export type CaseTypeCatalog = ReadonlyArray<{ readonly key: string; readonly labelEn: string; readonly labelEs: string; readonly active: boolean }>;
export type CaseTypeLabelOptions = { catalog?: CaseTypeCatalog | null; language?: NativeLanguage };

export function memberCaseTypeLabel(caseType: string, catalogLabel: (label: string) => string, { catalog = null, language = 'en' }: CaseTypeLabelOptions = {}): string {
  const row = catalog?.find((entry) => entry.key === caseType.trim());
  if (row) return language === 'es' ? row.labelEs : row.labelEn;
  // The server stores the type of an issue opened from a form under its older name.
  if (caseType === 'Grievance') return catalogLabel('Issue');
  return caseTypeTranslationKey(caseType) ? catalogLabel(caseType) : caseType;
}

// #9496: the neutral row line (type · step, as the server's
// private.case_row_line writes it) with the organization's own type label.
// An app-known stage goes through the catalogue, like the case list's
// (ledger 1176); any other step shows as stored. Rows whose server title is the
// case's topic keep that title instead.
export function neutralCaseLine(item: { caseType?: string; step?: string; stepLabel?: string }, catalogLabel: (label: string) => string, options: CaseTypeLabelOptions = {}): string {
  const type = (item.caseType ?? '').trim();
  return caseRowLine(type ? memberCaseTypeLabel(type, catalogLabel, options) : '', caseRowStepLabel(item, catalogLabel));
}

export function memberCaseLabels(item: { caseType: string; step: string; stepLabel?: string }, catalogLabel: (label: string) => string, options: CaseTypeLabelOptions = {}) {
  return {
    type: memberCaseTypeLabel(item.caseType, catalogLabel, options),
    step: caseRowStepLabel(item, catalogLabel),
  };
}

// Screens that pick out cases "in review" read the word in either the stored
// step or its procedure label.
export function caseStepInReview(item: { step: string; stepLabel?: string }): boolean {
  return `${item.step} ${item.stepLabel ?? ''}`.toLowerCase().includes('review');
}
