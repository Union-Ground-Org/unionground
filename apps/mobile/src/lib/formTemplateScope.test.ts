import { describe, expect, it, vi } from 'vitest';
import {
  formTemplateScopeField,
  missingTemplateScopeColumn,
  PLATFORM_TEMPLATE_SCOPE,
  readWithTemplateScope,
  registryTemplateScope,
  savedFormName,
  shownTemplateVersion,
  templateMatchesForm,
} from './formTemplateScope';

describe('form template scope (#9300)', () => {
  it('names a registry row’s scope from the server column, else from its organization', () => {
    expect(registryTemplateScope({ template_scope: 'org-b', organization_id: 'org-a' })).toBe('org-b');
    expect(registryTemplateScope({ organization_id: 'org-a' })).toBe('org-a');
    expect(registryTemplateScope({ organization_id: null, is_platform_seed: true })).toBe(PLATFORM_TEMPLATE_SCOPE);
    // A row read without its organization cannot be told apart.
    expect(registryTemplateScope({ key: 'grievance', version: 1 })).toBeNull();
  });

  it('keeps a form from today’s server in its exact shape', () => {
    expect(formTemplateScopeField({ template_scope: 'org-a' })).toEqual({ templateScope: 'org-a' });
    expect(formTemplateScopeField({})).toEqual({});
    expect(formTemplateScopeField({ template_scope: '' })).toEqual({});
  });

  it('matches the scope a form names, and key and version alone when it names none', () => {
    const a = { key: 'custom_intake', version: 1, scope: 'org-a' };
    const b = { key: 'custom_intake', version: 1, scope: 'org-b' };
    const unknown = { key: 'custom_intake', version: 1 };
    const form = { templateKey: 'custom_intake', templateVersion: 1 };
    expect(templateMatchesForm(b, { ...form, templateScope: 'org-b' })).toBe(true);
    expect(templateMatchesForm(a, { ...form, templateScope: 'org-b' })).toBe(false);
    expect(templateMatchesForm(unknown, { ...form, templateScope: 'org-b' })).toBe(false);
    expect(templateMatchesForm(a, form)).toBe(true);
    expect(templateMatchesForm(a, { ...form, templateVersion: 2 })).toBe(false);
    expect(templateMatchesForm(a, { ...form, templateKey: 'other' })).toBe(false);
  });

  it('names a scoped form only after its exact template, and an unscoped one as today', () => {
    const own = { key: 'custom_intake', version: 1, scope: 'org-a', label: 'Our intake', ownedByOrganization: true };
    const foreign = { key: 'custom_intake', version: 1, scope: 'org-b', label: 'Their intake' };
    const form = { templateKey: 'custom_intake', templateVersion: 1 };
    expect(savedFormName({ ...form, templateScope: 'org-b' }, [own, foreign])).toBe('Their intake');
    expect(savedFormName({ ...form, templateScope: 'org-b' }, [own])).toBeUndefined();
    expect(savedFormName(form, [foreign, own])).toBe('Our intake');
    expect(savedFormName({ ...form, templateVersion: 7 }, [own])).toBe('Our intake');
    expect(savedFormName({ ...form, templateVersion: 7 }, [own], [])).toBeUndefined();
  });

  it('shows the version a person counts, without the code behind it', () => {
    expect([1, 2, 41, 1_004_217, 3_004_217, 2_146_999_999].map(shownTemplateVersion)).toEqual([1, 2, 41, 1, 3, 2146]);
  });

  it('retries once without the column only when the server says the column is missing', async () => {
    expect(missingTemplateScopeColumn({ code: '42703', message: 'column member_forms.template_scope does not exist' })).toBe(true);
    expect(missingTemplateScopeColumn({ code: 'PGRST204', message: 'x', details: "Could not find the 'template_scope' column" })).toBe(true);
    expect(missingTemplateScopeColumn({ code: '42703', message: 'column member_forms.settings_scope does not exist' })).toBe(false);
    expect(missingTemplateScopeColumn({ code: '42501', message: 'permission denied for template_scope' })).toBe(false);
    expect(missingTemplateScopeColumn(null)).toBe(false);

    const missing = { data: null, error: { code: '42703', message: 'column member_forms.template_scope does not exist' } };
    const rows = { data: [{ id: 'f1' }], error: null };
    const read = vi.fn((columns: string) => Promise.resolve(columns.includes('template_scope') ? missing : rows));
    await expect(readWithTemplateScope('id,template_key', read)).resolves.toBe(rows);
    expect(read.mock.calls.map(([columns]) => columns)).toEqual(['id,template_key,template_scope', 'id,template_key']);

    const denied = { data: null, error: { code: '42501', message: 'permission denied' } };
    const refused = vi.fn(() => Promise.resolve(denied));
    await expect(readWithTemplateScope('id', refused)).resolves.toBe(denied);
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
