import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { caseRowStepLabel, caseStageLabel, caseStepInReview, caseStepText, loadCaseProcedureRead, loadCaseStepLabels, loadCaseStepLabelsByScope, memberCaseLabels, memberCaseStep, memberCaseTypeLabel, neutralCaseLine, procedureStepLabels } from './caseStepLabels';
import { nativeCatalogLabel } from './nativeUiCopy';

// BUG-UG-NATIVE-CASE-STEP-KEYS-SHOWN-20261106 (#7197): the starter
// procedure's keys and English labels
// (supabase/migrations/20261002159000_starter_procedure_and_new_member_items.sql).
const STARTER: [string, string][] = [
  ['filing', 'File the issue'],
  ['step_1', 'Step 1: management response'],
  ['step_2_appeal', 'Appeal to Step 2'],
  ['step_2', 'Step 2: management response'],
  ['step_3_appeal', 'Appeal to Step 3'],
  ['step_3', 'Step 3: management response'],
  ['arbitration_demand', 'Demand arbitration'],
  ['arbitration', 'Arbitration'],
];
const procedure = { id: 'proc-1', name: 'Starter', steps: STARTER.map(([key, label], position) => ({ key, label, position })), case_step: 'step_2_appeal', allowed_next_steps: ['step_2'] };
const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

describe('native issue step labels', () => {
  it('names every starter key by its procedure label', () => {
    const labels = procedureStepLabels(procedure);
    for (const [key, label] of STARTER) expect(caseStepText(key, labels)).toBe(label);
  });

  it('shows a free-text step exactly as stored', () => {
    const labels = procedureStepLabels(procedure);
    expect(caseStepText('Waiting on HR review', labels)).toBe('Waiting on HR review');
    expect(caseStepText('step_2_appeal', null)).toBe('step_2_appeal');
    expect(caseStepText(null, labels)).toBe('');
  });

  it('skips malformed procedure steps and reads a null procedure as no labels', () => {
    expect(procedureStepLabels(null).size).toBe(0);
    expect(procedureStepLabels([]).size).toBe(0);
    expect([...procedureStepLabels({ steps: [{ key: 'filing', label: '  ' }, { key: 7, label: 'x' }, null, { key: 'step_1', label: ' Step 1 ' }] })]).toEqual([['step_1', 'Step 1']]);
  });

  it('falls back to the stored step when the procedure read fails or is refused', async () => {
    expect((await loadCaseStepLabels(vi.fn().mockResolvedValue({ data: null, error: new Error('mfa required') }), 'case-1')).size).toBe(0);
    expect((await loadCaseStepLabels(vi.fn().mockRejectedValue(new Error('offline')), 'case-1')).size).toBe(0);
    expect((await loadCaseStepLabels(vi.fn().mockResolvedValue({ data: procedure, error: null }), 'case-1')).get('filing')).toBe('File the issue');
  });

  it('keeps the procedure for the tree and tells a failed read from a refusal (#13236)', async () => {
    const read = await loadCaseProcedureRead(vi.fn().mockResolvedValue({ data: procedure, error: null }), 'case-1');
    expect(read.procedure).toBe(procedure);
    expect(read.failed).toBe(false);
    expect(await loadCaseProcedureRead(vi.fn().mockResolvedValue({ data: null, error: null }), 'case-1')).toEqual({ labels: new Map(), procedure: null, failed: false });
    expect((await loadCaseProcedureRead(vi.fn().mockResolvedValue({ data: null, error: { code: '42501', message: 'step-up required' } }), 'case-1')).failed).toBe(false);
    expect((await loadCaseProcedureRead(vi.fn().mockResolvedValue({ data: null, error: { code: '57014', message: 'timeout' } }), 'case-1')).failed).toBe(true);
    expect((await loadCaseProcedureRead(vi.fn().mockRejectedValue(new Error('offline')), 'case-1')).failed).toBe(true);
    // An expired or rejected session is a refusal too (Try again
    // would be refused the same way), and an older server without the function
    // has no procedure to show.
    for (const error of [{ code: 'PGRST301', message: 'JWT expired' }, { code: 'unavailable', sqlState: 'PGRST303' }, { status: 401, message: 'unauthorized' }, { code: 'PGRST202', message: 'function not found' }]) {
      expect(await loadCaseProcedureRead(vi.fn().mockResolvedValue({ data: null, error }), 'case-1')).toEqual({ labels: new Map(), procedure: null, failed: false });
    }
  });

  it('reads one procedure per organization, campaign and issue type and labels only key steps', async () => {
    const request = vi.fn(async (caseID: string) => (caseID === 'broken' ? { data: null, error: new Error('nope') } : { data: procedure, error: null }));
    const { labels, unread } = await loadCaseStepLabelsByScope(request, [
      { id: 'a', step: 'filing', organization_id: 'org', chapter_id: 'ch-1', case_type: 'Issue' },
      { id: 'b', step: 'step_2_appeal', organization_id: 'org', chapter_id: 'ch-1', case_type: 'Issue' },
      { id: 'c', step: 'Waiting on HR', organization_id: 'org', chapter_id: 'ch-1', case_type: 'Issue' },
      { id: 'broken', step: 'step_1', organization_id: 'org', chapter_id: 'ch-2', case_type: 'Issue' },
      { id: 'd', step: 'step_1', organization_id: 'org', chapter_id: 'ch-2', case_type: 'Issue' },
      { id: 'typed', step: 'Waiting on HR', organization_id: 'org', chapter_id: 'ch-2', case_type: 'Issue' },
      { id: 'blank', step: '  ', organization_id: 'org', chapter_id: 'ch-3', case_type: 'Issue' },
    ]);
    expect(request.mock.calls.map(([id]) => id)).toEqual(['a', 'broken']);
    expect([...labels]).toEqual([['a', 'File the issue'], ['b', 'Appeal to Step 2']]);
    // #16739: the rows a failed read leaves without a name; typed text needs none.
    expect([...unread]).toEqual(['broken', 'd']);
  });

  // Asking again cannot help there: the row keeps "Step name unavailable".
  it.each([['a refusal', { code: '42501', message: 'step-up required' }], ['a server without the function', { code: 'PGRST202', message: 'function not found' }], ['a key the procedure does not have', null]])('counts no name as unread after %s', async (_label, error) => {
    const read = await loadCaseStepLabelsByScope(vi.fn().mockResolvedValue({ data: error ? null : procedure, error }), [{ id: 'a', step: 'step_9' }]);
    expect([read.labels.size, read.unread.size]).toEqual([0, 0]);
  });

  it('displays a loaded issue by its label and keeps review matching on either text', () => {
    expect(memberCaseStep({ step: 'step_2_appeal', stepLabel: 'Appeal to Step 2' })).toBe('Appeal to Step 2');
    expect(memberCaseStep({ step: 'Waiting on HR' })).toBe('Waiting on HR');
    expect(caseStepInReview({ step: 'step_9', stepLabel: 'Management review' })).toBe(true);
    expect(caseStepInReview({ step: 'review' })).toBe(true);
    expect(caseStepInReview({ step: 'filing', stepLabel: 'File the issue' })).toBe(false);
  });

  // A Steward's case opened from a submitted form is stored as 'Grievance'.
  it('names the type of an issue opened from a form in Spanish, and leaves an organization\'s own type alone', () => {
    const spanish = (label: string) => nativeCatalogLabel('es', label);
    expect(memberCaseTypeLabel('Grievance', spanish)).toBe('Asunto');
    expect(memberCaseTypeLabel('Pay', spanish)).toBe('Pago');
    expect(memberCaseTypeLabel('Lab coat policy', spanish)).toBe('Lab coat policy');
  });

  // #11607: an app-known stage is named in the language on screen on every
  // surface; an organization-authored step name is shown exactly as stored,
  // even one that matches unrelated catalogue copy such as "Open".
  it.each([
    ['Step 2', 'Paso 2'],
    ['Arbitration', 'Arbitraje'],
    ['Regional review', 'Regional review'],
    ['Open', 'Open'],
  ])('names the stage %s in Spanish only when the app owns the name', (step, spanish) => {
    expect(caseStageLabel(step, (label) => nativeCatalogLabel('es', label))).toBe(spanish);
    expect(caseStageLabel(step, (label) => nativeCatalogLabel('en', label))).toBe(step);
  });

  // #15869: a row of cases never prints a stored key.
  it.each<['en' | 'es', string, string]>([['en', 'Step name unavailable', 'Step 1'], ['es', 'Nombre del paso no disponible', 'Paso 1']])('names the step of a row in words in %s', (language, unnamed, typed) => {
    const catalog = (label: string) => nativeCatalogLabel(language, label);
    const words: [string, string][] = [['step_1', unnamed], ['STEP_1', unnamed], ['step-1', unnamed], ['filing', unnamed], ['Step 1', typed], ['step_2_appeal', unnamed], ['department-meeting', unnamed],
      ['PRE-ARB', 'PRE-ARB'], ['Follow-up', 'Follow-up'], ['Waiting on HR review', 'Waiting on HR review'], ['', '']];
    for (const [step, line] of words) {
      expect(caseRowStepLabel({ step }, catalog)).toBe(line);
      expect(memberCaseLabels({ caseType: 'Pay', step }, catalog).step).toBe(line);
    }
    expect(neutralCaseLine({ caseType: 'Other', step: 'step_1' }, catalog)).toContain(` · ${unnamed}`);
    // The name its row carries comes first, also one that looks like a key.
    expect(caseRowStepLabel({ step: 'step_1', stepLabel: 'fact-finding' }, catalog)).toBe('fact-finding');
    expect(caseRowStepLabel({ step: 'step_1', stepLabel: 'Department meeting' }, catalog)).toBe('Department meeting');
  });

  it('renders the label, never a capitalized key, on issue detail, its transitions and Home', () => {
    const detail = read('../../app/issue/[id].tsx');
    expect(detail).toContain('memberCaseLabels(item, catalogLabel)');
    expect(detail).toContain("<Detail label={t(statusKey === 'resolved' ? 'Step when resolved' : 'Current step')} value={step} />");
    expect(detail).not.toMatch(/value: \{[^}]*textTransform: 'capitalize'/);
    // Record 15003: a catalogue step then reads in the language on screen.
    const home = read('../../app/(tabs)/home.tsx');
    // #11607: the Next-up card names the stage in the language on screen.
    expect(home).toContain('{caseRowStepLabel(nextCase, catalogLabel)}');
    expect(home).toContain('dashboard.cases.find(caseStepInReview)');
    expect(home).not.toMatch(/\b(?:nextCase|reviewCase)\.step\b/);
    // Record 15653: its due day is day first in Spanish on an iPhone too.
    expect(home).toContain('mobileShortDay(new Date(`${nextUpDeadline}T12:00:00`), locale)');
  });
});
