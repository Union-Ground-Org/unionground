import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  formatNativeFilingPeriod,
  matchingFilingRuleKinds,
  nativeFilingWindowDays,
  nativeFilingWindowDaysText,
  normalizeFilingState,
  parseCaseFilingWindowsPayload,
  planFilingScheduleState,
} from './wageClaimDeadlines';

describe('native wageClaimDeadlines helpers (#14376)', () => {
  it('matches wage, pay, retaliation, account shut-off, legal threat, and shared wage log kinds', () => {
    expect(matchingFilingRuleKinds('Pay')).toEqual(['wage_agency', 'wage_court']);
    expect(matchingFilingRuleKinds('Account shut off')).toEqual(['labor_retaliation', 'wage_agency', 'wage_court', 'fair_employment']);
    expect(matchingFilingRuleKinds('Legal threat')).toEqual(['labor_retaliation', 'wage_agency', 'wage_court', 'fair_employment']);
    expect(matchingFilingRuleKinds('wage', { shared: true })).toEqual(['wage_agency', 'wage_court']);
    expect(matchingFilingRuleKinds('wage', { shared: false })).toEqual([]);
    expect(matchingFilingRuleKinds('Scheduling')).toEqual([]);
  });

  it('normalizes US state codes and refuses invalid or federal codes', () => {
    expect(normalizeFilingState(' ca ')).toBe('CA');
    expect(normalizeFilingState('US')).toBeNull();
    expect(normalizeFilingState('')).toBeNull();
    expect(normalizeFilingState('123')).toBeNull();
  });

  it('honors held/disabled payloads and preserves null periods as Check with the agency', () => {
    expect(parseCaseFilingWindowsPayload({ enabled: false, windows: [] })).toEqual({ enabled: false, windows: [] });
    const parsed = parseCaseFilingWindowsPayload({
      enabled: true,
      applicable: true,
      caseId: 'c1',
      incidentOn: '2026-12-01',
      timeZone: 'America/Los_Angeles',
      state: 'CA',
      stateSource: 'selected',
      windows: [
        {
          jurisdiction: 'US',
          ruleKind: 'fair_employment',
          periodValue: 180,
          periodUnit: 'day',
          extendedPeriodValue: 300,
          extendedPeriodUnit: 'day',
          extendedPeriodKind: 'deferral_agency',
          deadline: '2027-05-30',
          extendedDeadline: '2027-09-27',
          agencyName: 'U.S. Equal Employment Opportunity Commission (EEOC)',
          statute: '42 U.S.C. § 2000e-5(e)(1)',
          verificationStatus: 'verified',
          provenance: { provenance_id: 'prov-0', capture: { method: 'http-get' } },
        },
        {
          jurisdiction: 'CA',
          ruleKind: 'fair_employment',
          periodValue: 3,
          periodUnit: 'year',
          deadline: '2029-12-01',
          agencyName: 'California Civil Rights Department',
          statute: 'Cal. Gov. Code § 12960',
          verificationStatus: 'verified',
          provenance: { provenance_id: 'prov-1', capture: { method: 'authored' } },
        },
      ],
    });
    expect(parsed.enabled).toBe(true);
    expect(parsed.windows).toHaveLength(2);
    expect(parsed.windows[0]!.extendedPeriodKind).toBe('deferral_agency');
    // Authored rows are never treated as verified.
    expect(parsed.windows[1]!.verificationStatus).toBe('not_verified');
    expect(parsed.windows[1]!.deadline).toBeNull();
    expect(formatNativeFilingPeriod(null, null, 'en')).toBe('Check with the agency');
    expect(formatNativeFilingPeriod(null, null, 'es')).toBe('Consulta con la agencia');
    expect(formatNativeFilingPeriod(2, 'year', 'es')).toBe('2 años');
    // Case time-zone day count: 2026-06-02T05:30:00Z is June 1 in Los Angeles and June 2 in New York.
    const rollover = new Date('2026-06-02T05:30:00Z');
    expect(nativeFilingWindowDays('2026-06-01', 'America/Los_Angeles', rollover)).toBe(0);
    expect(nativeFilingWindowDays('2026-06-01', 'America/New_York', rollover)).toBe(-1);
    expect(nativeFilingWindowDaysText(nativeFilingWindowDays('2026-12-20', 'America/Los_Angeles', new Date('2026-12-14T15:00:00Z')), 'en')).toBe('6 days left');
  });

  it('never implicitly saves member_address when picker is empty and requires an explicit pick with consent', () => {
    expect(planFilingScheduleState(null, 'TX', 'member_address')).toEqual({
      stateToSend: null,
      effectiveState: null,
      explicitPickConsent: false,
      addressNotSavedHint: true,
    });
    expect(planFilingScheduleState('CA', 'TX', 'member_address')).toEqual({
      stateToSend: 'CA',
      effectiveState: 'CA',
      explicitPickConsent: true,
      addressNotSavedHint: false,
    });
    expect(planFilingScheduleState(null, 'MA', 'organization_jurisdiction')).toEqual({
      stateToSend: null,
      effectiveState: 'MA',
      explicitPickConsent: false,
      addressNotSavedHint: false,
    });
    expect(planFilingScheduleState(null, 'NC', 'case_selected')).toEqual({
      stateToSend: null,
      effectiveState: 'NC',
      explicitPickConsent: false,
      addressNotSavedHint: false,
    });
    // #15633: Use default is sent as '', which clears the saved state.
    expect(planFilingScheduleState('', 'MA', 'organization_jurisdiction')).toEqual({
      stateToSend: '',
      effectiveState: 'MA',
      explicitPickConsent: false,
      addressNotSavedHint: false,
    });
    expect(planFilingScheduleState('', 'TX', 'member_address').effectiveState).toBeNull();
    expect(planFilingScheduleState(null, null, null)).toEqual({
      stateToSend: null,
      effectiveState: null,
      explicitPickConsent: false,
      addressNotSavedHint: false,
    });
  });

  it('uses the settled C1634 case-reader wording in English and Spanish for state-pick consent', () => {
    const cardSource = readFileSync(fileURLToPath(new URL('../components/WageClaimDeadlinesCard.tsx', import.meta.url)), 'utf8');
    expect(cardSource).toContain('Your saved state stays private to you, but the issue deadlines created with it are labelled with {state} (for example, "{code} filing window").');
    expect(cardSource).toContain('You, the committee member assigned to your issue and campaign leads who cover you can see those issue deadlines.');
    expect(cardSource).toContain("People with the Advisor, Admin or campaign chair role in the organization can see the issue\\'s details, deadlines and history, even when it is restricted (the Advisor role only while it is not restricted).");
    expect(cardSource).toContain("A campaign lead who covers you keeps it only as the issue\\'s campaign lead, with the Admin or campaign chair role, or with access given to this issue.");
    expect(cardSource).toContain('Tu estado guardado sigue siendo privado para ti, pero los plazos del asunto creados con él llevan la etiqueta de {state} (por ejemplo, "{code} filing window").');
    expect(cardSource).toContain('Tú, quien sea miembro del comité de tu asunto y quienes son líderes de campaña y te cubren pueden ver esos plazos del asunto.');
    expect(cardSource).toContain('Las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización pueden ver los datos, los plazos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido).');
    expect(cardSource).toContain('Quien sea líder de campaña y te cubra solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.');
    expect(cardSource).not.toContain('can see the state saved on your issue');
    expect(cardSource).not.toContain('pueden ver el estado guardado en tu asunto');
    expect(cardSource).not.toContain('anyone granted access to this issue');
    expect(cardSource).not.toContain('cualquier persona con acceso otorgado a este asunto');
  });
});
