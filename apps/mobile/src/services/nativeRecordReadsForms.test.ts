// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, phone reads of
// localized records, gate slice: the form registry reader takes the reader's
// language from the shared list (src/lib/languages.js) through the website's
// rule (src/lib/bilingualContent.js) instead of a Spanish yes/no flag. English
// and Spanish read as before; blank or spaces-only Spanish shows the English.
// The stub third language exists only inside this test.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as realLanguages from '../../../../src/lib/languages.js';
import { formTemplateFromRow } from './memberForms';

// The registry reader is pure; keep the phone's Supabase client and private
// file origin (which load React Native) out of this test.
vi.mock('./supabase', () => ({ getSupabaseClient: () => ({}), createCapturedSessionRpcClient: () => ({}) }));
vi.mock('./privateFileAccess', () => ({ privateFileApiOrigin: () => '' }));

afterEach(() => {
  vi.doUnmock('../../../../src/lib/languages.js');
  vi.resetModules();
});

const row = (spanish: string) => ({
  key: 'grievance', version: 2, label_en: 'Workplace issue report', label_es: spanish, label_xx: 'Stub issue',
  blurb_en: 'Report a contract violation.', blurb_es: spanish,
  field_schema: { steps: [{ title: { en: 'The issue', es: spanish }, fields: [{ key: 'summary', type: 'text', label: { en: 'Issue summary', es: spanish } }] }] },
});

const shown = (template: ReturnType<typeof formTemplateFromRow>) => template
  ? [template.label, template.blurb, template.steps[0]?.title, template.steps[0]?.fields[0]?.label]
  : [];

describe('phone form registry text', () => {
  it('reads English and Spanish as before', () => {
    expect(shown(formTemplateFromRow(row('Reporte de asunto')))).toEqual(['Workplace issue report', 'Report a contract violation.', 'The issue', 'Issue summary']);
    expect(shown(formTemplateFromRow(row('Reporte de asunto'), 'es'))).toEqual(['Reporte de asunto', 'Reporte de asunto', 'Reporte de asunto', 'Reporte de asunto']);
  });

  it('shows the English where the Spanish is blank or only spaces, and to a language outside the list', () => {
    for (const blank of ['', '   ']) {
      expect(shown(formTemplateFromRow(row(blank), 'es'))).toEqual(['Workplace issue report', 'Report a contract violation.', 'The issue', 'Issue summary']);
    }
    expect(shown(formTemplateFromRow(row('Reporte de asunto'), 'fr'))).toEqual(['Workplace issue report', 'Report a contract violation.', 'The issue', 'Issue summary']);
  });

  it('reads a further shipped language from its own column, never the Spanish', async () => {
    vi.resetModules();
    vi.doMock('../../../../src/lib/languages.js', () => {
      const languages = Object.freeze([...realLanguages.SHIPPED_LANGUAGES, 'xx']);
      return { ...realLanguages, SHIPPED_LANGUAGES: languages, isShippedLanguage: (code: unknown) => realLanguages.isShippedLanguage(code, languages) };
    });
    const forms = await import('./memberForms');
    const template = forms.formTemplateFromRow(row('Reporte de asunto'), 'xx');
    expect(template?.label).toBe('Stub issue');
    expect(template?.steps[0]?.title).toBe('The issue');
  });
});
