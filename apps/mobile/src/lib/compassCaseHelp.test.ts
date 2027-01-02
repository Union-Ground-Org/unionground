import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { CASE_HELP_QUESTIONS, caseHelpEnabled, caseHelpIncludesNarrative, caseHelpRefusalMessage } from './compassCaseHelp';
import { nativeCatalogLabel } from './nativeUiCopy';

const component = readFileSync(fileURLToPath(new URL('../components/CompassCaseHelp.tsx', import.meta.url)), 'utf8');
const screen = readFileSync(fileURLToPath(new URL('../../app/issue/[id].tsx', import.meta.url)), 'utf8');
const service = readFileSync(fileURLToPath(new URL('../services/supabase.ts', import.meta.url)), 'utf8');

describe('native Guide issue help (REQ-UG-COMPASS-PAGE-AND-CASE-AWARE-HELP-20261001)', () => {
  it('offers the three fixed questions only while both organization switches allow it', () => {
    expect(CASE_HELP_QUESTIONS.map((question) => question.key)).toEqual(['next', 'prepare', 'rights']);
    expect(caseHelpEnabled({ switches: {} })).toBe(false);
    expect(caseHelpEnabled({ switches: { 'features.ai_assistant.case_help': true } })).toBe(true);
    expect(caseHelpEnabled({ switches: { 'features.ai_assistant.case_help': true, 'features.ai_assistant.enabled': false } })).toBe(false);
    expect(caseHelpEnabled(null)).toBe(false);
    expect(caseHelpIncludesNarrative({ switches: { 'features.ai_assistant.case_context_includes_narrative': true } })).toBe(true);
  });

  it('maps refusals to plain copy', () => {
    expect(caseHelpRefusalMessage('feature_disabled')).toMatch(/turned off/);
    expect(caseHelpRefusalMessage('case_unavailable')).toMatch(/can’t open/);
    expect(caseHelpRefusalMessage('anything')).toMatch(/Try again/);
  });

  it.each([
    ['feature_disabled', 'Tu organización ha desactivado la ayuda de la Guía para asuntos.'],
    ['case_unavailable', 'La Guía no puede abrir este asunto ahora.'],
    ['compass_paused', 'Union Ground o quien es Administrador/a de tu organización pausó la Guía.'],
    ['role_rate_limit', 'La Guía alcanzó su límite por hora. Inténtalo de nuevo más tarde.'],
    ['shared_rate_limit', 'La Guía alcanzó su límite por hora. Inténtalo de nuevo más tarde.'],
    ['governance_unavailable', 'La Guía no pudo responder ahora. Inténtalo de nuevo en breve.'],
  ])('says the %s refusal in English and in Spanish', (code, spanish) => {
    const english = caseHelpRefusalMessage(code);
    expect(nativeCatalogLabel('en', english)).toBe(english);
    expect(nativeCatalogLabel('es', english)).toBe(spanish);
  });

  it('sends only the issue id and question key, and renders only on a live authenticated issue', () => {
    expect(service).toContain("body: JSON.stringify({ mode: 'case_help', caseId: caseID, questionKey }),");
    expect(screen).toContain("{mode === 'authenticated' && session && detail ? <CompassCaseHelp caseID={item.id} session={session} /> : null}");
    expect(component).toContain('if (!caseHelpEnabled(configuration)) return null;');
    expect(component).toContain('This answer is not saved to your Guide history.');
  });
});
