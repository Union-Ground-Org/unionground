// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveRegionOf } from '../testing/liveRegion';
import { AccessibilityInfo, getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';

const state = vi.hoisted(() => ({
  switchEnabled: false,
  country: 'US' as string | null,
  language: 'en' as 'en' | 'es',
  push: vi.fn(),
  guide: vi.fn<(href: string) => void>(),
  refresh: vi.fn().mockResolvedValue(undefined),
  openCase: vi.fn(),
  submitReport: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: state.push }), router: { push: state.guide } }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), light: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated',
    sessionRestricted: false,
    session: { access_token: 'tok-1', user: { id: 'member-1' } },
    dashboard: { member: { id: 'member-1', chapterID: 'ch-1', language: state.language } },
    refresh: state.refresh,
  }),
}));
vi.mock('../services/memberSwitches', () => ({
  useMemberOrganizationSwitchRead: () => state.switchEnabled,
}));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => ({
    primary: '#0f5c41',
    primaryForeground: '#fff',
    foreground: '#111',
    mutedForeground: '#555',
    card: '#fff',
    cardForeground: '#111',
    border: '#ccc',
    input: '#fff',
    muted: '#eee',
    secondary: '#e6f4ee',
    secondaryForeground: '#0f5c41',
    quietForeground: '#666',
    statusDanger: '#c62828',
    statusDue: '#b26a00',
    shadow: '#000',
    edgeHighlight: '#fff',
    surfaceTinted: '#f5f7f5',
    appearance: 'light',
  }),
}));
type NativeUiCopyModule = typeof import('../lib/nativeUiCopy');
type ShutOffIntakeModule = typeof import('../services/shutOffIntake');

vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = (await vi.importActual('../lib/nativeUiCopy')) as NativeUiCopyModule;
  return {
    useNativeUi: () => ({
      language: state.language,
      regionalFormats: state.country ? { country: state.country } : null,
      t: nativeUiText(state.language),
      catalogLabel: (value: string) => value,
    }),
  };
});
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => ({ rpc: state.rpc }),
  createCapturedSessionRpcClient: () => ({ rpc: state.rpc }),
}));
vi.mock('../services/shutOffIntake', async (importOriginal) => {
  const actual = (await importOriginal()) as ShutOffIntakeModule;
  return {
    ...actual,
    openShutOffOrLegalThreatCase: (...args: unknown[]) => state.openCase(...args),
    submitShutOffRetaliationReport: (...args: unknown[]) => state.submitReport(...args),
  };
});

import { aloud } from '../testing/uiStandIn';
import { ShutOffCaseIntakeCard } from './ShutOffCaseIntakeCard';
import { ShutOffResponseStepsCard } from '../components/ShutOffResponseStepsCard';

let screen: Rendered | null = null;

const heard: string[] = [];
beforeEach(() => {
  heard.length = 0;
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation((...args: unknown[]) => { heard.push(String(args[0])); });
  aloud.length = 0;
  state.switchEnabled = false;
  state.language = 'en';
  state.country = 'US';
  state.push.mockReset();
  state.refresh.mockClear();
  state.openCase.mockReset();
  state.submitReport.mockReset();
  state.rpc.mockReset();
});

afterEach(async () => {
  if (screen) {
    await screen.unmount();
    screen = null;
  }
});

describe('ShutOffCaseIntakeCard (native)', () => {
  it('renders nothing while the release switch is held/off', async () => {
    state.switchEnabled = false;
    screen = await render(h(ShutOffCaseIntakeCard));
    expect(screen.container.textContent).toBe('');
  });

  // #14158 (A5): the rights guide on retaliation, before the report is filed.
  it.each<['en' | 'es', string]>([['en', 'Read what the rights guide says about retaliation'], ['es', 'Lee lo que dice la guía de derechos sobre las represalias']])('opens the guide on retaliation before the report in %s', async (language, label) => {
    state.switchEnabled = true;
    state.language = language;
    screen = await render(h(ShutOffCaseIntakeCard));
    await press(getExposed(screen.container, language === 'es' ? 'Reportar cuenta desactivada o amenaza legal' : 'Report account shut off or legal threat'));
    await press(getExposed(screen.container, label));
    await vi.waitFor(() => expect(state.guide).toHaveBeenCalledWith('/feature/rights?source=rights%3Aretaliation'));
    expect(state.openCase).not.toHaveBeenCalled();
    expect(state.submitReport).not.toHaveBeenCalled();
  });

  it('shows no guide link where the guides are not offered', async () => {
    state.switchEnabled = true;
    state.country = null;
    screen = await render(h(ShutOffCaseIntakeCard));
    await press(getExposed(screen.container, 'Report account shut off or legal threat'));
    expect(screen.container.textContent).not.toContain('Read what the rights guide says about retaliation');
  });

  it('shows calm steps, validates fields, and retries report submission without opening a second issue', async () => {
    state.switchEnabled = true;
    state.openCase.mockResolvedValue({ caseId: 'case-native-1', reference: 'GR-2026-88801' });
    state.submitReport
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined);

    screen = await render(h(ShutOffCaseIntakeCard));
    await press(getExposed(screen.container, 'Report account shut off or legal threat'));

    expect(screen.container.textContent).toContain('What to do right now');
    expect(screen.container.textContent).toContain('Save the notice');
    expect(screen.container.textContent).toContain('Write down what happened');
    expect(screen.container.textContent).toContain('Tell your committee member before replying');

    // Empty submit names refused fields and calls neither server write.
    await press(getExposed(screen.container, 'Open issue and retaliation report'));
    expect(state.openCase).not.toHaveBeenCalled();
    expect(screen.container.textContent).toContain('Title is required (1 to 200 characters).');
    expect(screen.container.textContent).toContain('Add the day it happened. Reminders in the app count from it.');

    // Fill fields with a specific past incident date and choose Legal threat.
    await press(getExposed(screen.container, 'Legal threat'));
    await type(getExposed(screen.container, 'Short title'), 'Legal letter after pay chat');
    await type(getExposed(screen.container, 'Date it happened'), '2099-01-01');
    await type(getExposed(screen.container, 'Who shut off the account or sent the threat'), 'App legal team');
    await type(getExposed(screen.container, 'What happened before this'), 'Compared shift rates with coworkers');
    await type(getExposed(screen.container, 'What the notice or threat says'), 'Threatened legal action for talking about pay');

    // Future incident date is refused inline without calling either server write.
    await press(getExposed(screen.container, 'Open issue and retaliation report'));
    expect(state.openCase).not.toHaveBeenCalled();
    expect(state.submitReport).not.toHaveBeenCalled();
    expect(screen.container.textContent).toContain('Choose the day it happened: today or earlier.');

    // Correct to a valid past date: sent as incidentDate (with description: null)
    // and as incidentAt on the retaliation report.
    await type(getExposed(screen.container, 'Date it happened'), '2026-12-01');
    await press(getExposed(screen.container, 'Open issue and retaliation report'));
    expect(state.openCase).toHaveBeenCalledTimes(1);
    expect(state.openCase.mock.calls[0]?.[1]).toEqual({
      title: 'Legal letter after pay chat',
      caseType: 'Legal threat',
      incidentDate: '2026-12-01',
      description: null,
    });
    expect(state.submitReport).toHaveBeenCalledTimes(1);
    expect(state.submitReport.mock.calls[0]?.[1]).toMatchObject({
      caseId: 'case-native-1',
      incidentAt: '2026-12-01T12:00:00.000Z',
    });
    expect(screen.container.textContent).toContain('GR-2026-88801');
    // The case number is drawn, never said by itself.
    expect(aloud).toContain('The issue was opened, but the retaliation report could not be saved yet. Try again to save the report without opening a second issue.');
    expect(aloud.filter((words) => words.includes('GR-'))).toEqual([]);

    // Unedited retry submits ONLY the report with the exact same idempotency key.
    const firstKey = (state.submitReport.mock.calls[0]?.[1] as { idempotencyKey: string }).idempotencyKey;
    await press(getExposed(screen.container, 'Retry saving retaliation report'));
    expect(state.openCase).toHaveBeenCalledTimes(1);
    expect(state.submitReport).toHaveBeenCalledTimes(2);
    expect((state.submitReport.mock.calls[1]?.[1] as { idempotencyKey: string }).idempotencyKey).toBe(firstKey);
    expect(state.refresh).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('Issue GR-2026-88801 opened and retaliation report saved.');
    // The receipt holds the case number: no live region says it, the queue says the rest.
    const receipt = [...screen.container.querySelectorAll('*')].filter((element) => element.textContent === 'Issue GR-2026-88801 opened and retaliation report saved.').pop();
    expect(liveRegionOf(receipt) ?? liveRegionOf(receipt?.parentElement)).toBeUndefined();
    await vi.waitFor(() => expect(heard).toContain('Issue opened and retaliation report saved.'));
    expect(heard.filter((words) => words.includes('GR-'))).toEqual([]);
  });

  it('allocates a fresh idempotency key if the worker edits a field before retrying', async () => {
    state.switchEnabled = true;
    state.openCase.mockResolvedValue({ caseId: 'case-native-2', reference: 'GR-2026-88802' });
    state.submitReport
      .mockRejectedValueOnce(new Error('rejected'))
      .mockResolvedValueOnce(undefined);

    screen = await render(h(ShutOffCaseIntakeCard));
    await press(getExposed(screen.container, 'Report account shut off or legal threat'));
    await type(getExposed(screen.container, 'Short title'), 'Deactivated after shift question');
    await type(getExposed(screen.container, 'Date it happened'), '2026-12-02');
    await type(getExposed(screen.container, 'Who shut off the account or sent the threat'), 'Fleet dispatch');
    await type(getExposed(screen.container, 'What happened before this'), 'Asked coworkers about unpaid wait time');
    await type(getExposed(screen.container, 'What the notice or threat says'), 'Account deactivated effective immediately');

    await press(getExposed(screen.container, 'Open issue and retaliation report'));
    expect(state.submitReport).toHaveBeenCalledTimes(1);
    const firstKey = (state.submitReport.mock.calls[0]?.[1] as { idempotencyKey: string }).idempotencyKey;

    await type(getExposed(screen.container, 'Who shut off the account or sent the threat'), 'Fleet dispatch regional manager');
    await press(getExposed(screen.container, 'Retry saving retaliation report'));
    expect(state.openCase).toHaveBeenCalledTimes(1);
    expect(state.submitReport).toHaveBeenCalledTimes(2);
    const retryPayload = state.submitReport.mock.calls[1]?.[1] as { idempotencyKey: string; managementPerson: string };
    expect(retryPayload.idempotencyKey).not.toBe(firstKey);
    expect(retryPayload.managementPerson).toBe('Fleet dispatch regional manager');
  });

  it('renders Spanish calm response steps on ShutOffResponseStepsCard', async () => {
    screen = await render(h(ShutOffResponseStepsCard, { language: 'es' }));
    expect(screen.container.textContent).toContain('Qué hacer ahora mismo');
    expect(screen.container.textContent).toContain('Guarda el aviso');
    expect(screen.container.textContent).toContain('Anota qué pasó');
    expect(screen.container.textContent?.replaceAll('\u2060', '')).toContain('Habla con tu miembro del comité antes de responder');
  });
});
