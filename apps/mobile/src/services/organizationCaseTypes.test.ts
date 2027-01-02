// REQ-UNIONGROUND-CASE-TYPES-ARE-ONE-FIXED-LIST-OF-SIX-20261122 (#9496): the
// phone names a case's type the way the member's organization does, in the
// language on screen, from the same organization_case_types read as the
// website. Before this slice the phone translated the six starter types and
// showed any other type as its stored key.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { memberCaseLabels, memberCaseTypeLabel, neutralCaseLine } from '../lib/caseStepLabels';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';

const select = vi.fn();
const from = vi.fn(() => ({ select: (columns: string) => ({ eq: () => select(columns) }) }));
vi.mock('./supabase', () => ({ getSupabaseClient: vi.fn(() => ({ from })) }));

const { clearOrganizationCaseTypes, loadOrganizationCaseTypes } = await import('./organizationCaseTypes');

const ROWS = [
  { type_key: 'Evaluation', label_en: 'Evaluation', label_es: 'Evaluación', active: true },
  { type_key: 'Pay', label_en: 'Wages', label_es: 'Sueldos', active: true },
  { type_key: 'Telework', label_en: 'Telework', label_es: 'Teletrabajo', active: false },
];

afterEach(() => {
  clearOrganizationCaseTypes();
  select.mockReset();
  from.mockClear();
});

describe('the organization case-type read on the phone', () => {
  it('reads the catalog once per person and organization, starters first', async () => {
    select.mockResolvedValue({ data: ROWS, error: null });
    const first = await loadOrganizationCaseTypes('user-1', 'org-1');
    expect(from).toHaveBeenCalledWith('organization_case_types');
    expect(select).toHaveBeenCalledWith('type_key,label_en,label_es,active');
    expect(first?.map((row) => row.key)).toEqual(['Telework', 'Pay', 'Evaluation']);
    expect(await loadOrganizationCaseTypes('user-1', 'org-1')).toBe(first);
    expect(select).toHaveBeenCalledTimes(1);
    await loadOrganizationCaseTypes('user-1', 'org-2');
    expect(select).toHaveBeenCalledTimes(2);
  });

  it('gives up on a failed read so the next screen asks again', async () => {
    select.mockResolvedValueOnce({ data: null, error: { message: 'denied' } });
    await expect(loadOrganizationCaseTypes('user-2', 'org-1')).rejects.toThrow('issue types unavailable');
    select.mockResolvedValueOnce({ data: ROWS, error: null });
    expect((await loadOrganizationCaseTypes('user-2', 'org-1'))?.length).toBe(3);
    expect(select).toHaveBeenCalledTimes(2);
  });

  it('is null when the organization lists no usable type', async () => {
    select.mockResolvedValue({ data: [], error: null });
    expect(await loadOrganizationCaseTypes('user-3', 'org-1')).toBeNull();
  });
});

describe('case-type labels on the phone', () => {
  it.each<['en' | 'es', string, string, string, string, string]>([
    ['en', 'Evaluation', 'Wages', 'Telework', 'Discipline', 'Step 2'],
    ['es', 'Evaluación', 'Sueldos', 'Teletrabajo', 'Disciplina', 'Step 2'],
  ])('use the organization label in the language on screen (%s)', async (language, own, renamed, retired, starter, step) => {
    select.mockResolvedValue({ data: ROWS, error: null });
    const catalog = await loadOrganizationCaseTypes(`user-${language}`, 'org-1');
    const catalogLabel = (label: string) => nativeCatalogLabel(language, label);
    const options = { catalog, language };
    expect(memberCaseTypeLabel('Evaluation', catalogLabel, options)).toBe(own);
    expect(memberCaseTypeLabel('Pay', catalogLabel, options)).toBe(renamed);
    expect(memberCaseTypeLabel('Telework', catalogLabel, options)).toBe(retired);
    expect(memberCaseTypeLabel('Discipline', catalogLabel, options)).toBe(starter);
    expect(memberCaseTypeLabel('Hiring hall', catalogLabel, options)).toBe('Hiring hall');
    expect(memberCaseLabels({ caseType: 'Evaluation', step: step }, catalogLabel, options).type).toBe(own);
  });

  it('keep the catalogue words before the catalog loads', () => {
    const spanish = (label: string) => nativeCatalogLabel('es', label);
    expect(memberCaseTypeLabel('Pay', spanish)).toBe(nativeCatalogLabel('es', 'Pay'));
    expect(memberCaseTypeLabel('Pay', spanish, { catalog: null, language: 'es' })).not.toBe('Pay');
    expect(memberCaseTypeLabel('Evaluation', spanish, { catalog: null, language: 'es' })).toBe('Evaluation');
    expect(memberCaseLabels({ caseType: 'Safety', step: 'Intake' }, spanish).type).toBe(nativeCatalogLabel('es', 'Safety'));
  });
});

describe('the neutral issue line on staff desks', () => {
  const catalog = [{ key: 'Evaluation', labelEn: 'Performance evaluation', labelEs: 'Evaluación', active: true }];
  const english = (label: string) => nativeCatalogLabel('en', label);
  it('names the type the organization way and an app-known stage in the language on screen', () => {
    const spanish = (label: string) => nativeCatalogLabel('es', label);
    expect(neutralCaseLine({ caseType: 'Evaluation', step: 'Intake' }, english, { catalog, language: 'en' })).toBe('Performance evaluation · Intake');
    // Ledger 1176: a Spanish steward no longer sees the stored English stage.
    expect(nativeCatalogLabel('es', 'Intake')).not.toBe('Intake');
    expect(neutralCaseLine({ caseType: 'Evaluation', step: 'Intake' }, spanish, { catalog, language: 'es' })).toBe(`Evaluación · ${nativeCatalogLabel('es', 'Intake')}`);
    expect(neutralCaseLine({ caseType: 'Evaluation', step: 'Fact finding' }, spanish, { catalog, language: 'es' })).toBe('Evaluación · Fact finding');
    expect(neutralCaseLine({ caseType: 'Hiring hall', step: '' }, english, { catalog, language: 'en' })).toBe('Hiring hall');
    expect(neutralCaseLine({ caseType: '', step: 'Intake' }, english, { catalog, language: 'en' })).toBe('Issue · Intake');
    expect(neutralCaseLine({}, english)).toBe('Issue');
  });
});
