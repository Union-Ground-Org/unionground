// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginStepUpLogin, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { MobileSessionWriter } from '../services/supabase';
import type { mobilePayOfferRanges } from '../services/payProofLog';
import { forgetPasswordSignIn, passwordSignIn } from '../testing/passwordSignIn';
import { getExposed, press, render, setPlatform, type as typeInto, type Rendered } from '../testing/reactNativeStandIn';

const state = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  enabled: false,
  app: { mode: 'authenticated', session: { user: { id: 'u1' } }, organizationID: 'o1', sessionID: 'pin',
    dashboard: { member: { chapterID: 'ch1' } } },
  pack: false,
  sharePack: vi.fn(),
  ranges: false,
  compare: vi.fn<typeof mobilePayOfferRanges>(),
  filingEnabled: false,
  // undefined: what the app itself says. true: the buttons are back.
  filingButtons: undefined as boolean | undefined,
  shutOffEnabled: false,
  caseTypeCatalog: null as null | ReadonlyArray<{ key: string; labelEn: string; labelEs: string; active: boolean }>,
  filingRpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(async (_name: string, _args: Record<string, unknown>) => ({
    data: { enabled: true, applicable: true, pending: 1, incidentOn: '2026-12-14', timeZone: 'America/Chicago',
      windows: [{ jurisdiction: 'US', ruleKind: 'labor_retaliation', verificationStatus: 'verified',
        periodValue: 6, periodUnit: 'month', deadline: '2027-06-14' }] }, error: null,
  })),
  entries: [] as Record<string, unknown>[],
  sharedEntries: [] as Record<string, unknown>[],
  attachedEntries: [] as Record<string, unknown>[],
  alreadyAttached: false,
  cases: [{ id: 'c1', reference: 'GR-2026-1001', title: 'Wage dispute', status: 'open', caseType: 'Pay' }],
  hasMore: false,
  nextBefore: null as string | null,
  nextBeforeId: null as string | null,
  totalCount: 0,
  countsByKind: {} as Record<string, number>,
  failCreate: false,
  withoutKey: false,
  refuseCreate: false,
  createWait: null as Promise<void> | null,
  readWait: null as Promise<void> | null,
  lastLoadArgs: null as Record<string, unknown> | null,
  lastAttachInput: null as Record<string, unknown> | null,
}));

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, children, onClose }: { open: boolean; children: ReactNode; onClose: () => void }) =>
    open ? h('div', { role: 'dialog' }, h('button', { 'aria-label': 'Close', onClick: onClose }), children) : null,
}));
vi.mock('../components/StatusPill', () => ({
  StatusPill: ({ label }: { label: string }) => h('span', null, label),
}));
vi.mock('../theme/ThemeProvider', () => ({
  useTheme: () => ({ border: '#888888', card: '#ffffff', muted: '#eeeeee', foreground: '#111111', mutedForeground: '#555555' }),
}));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeCatalogLabel, nativeUiText } = await import('../lib/nativeUiCopy');
  return {
    useNativeUi: () => ({ language: state.language, t: nativeUiText(state.language), regionalFormats: undefined, catalogLabel: (label: string) => nativeCatalogLabel(state.language, label) }),
  };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => state.app }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => state.caseTypeCatalog }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));
vi.mock('../services/memberSwitches', () => ({
  useMemberOrganizationSwitchRead: (key: string) => {
    if (key === 'features.rights.pay_and_proof_log') return state.enabled;
    if (key === 'features.rights.evidence_pack') return state.pack;
    if (key === 'features.cases.wage_claim_deadlines') return state.filingEnabled;
    if (key === 'features.cases.shut_off_and_legal_threat') return state.shutOffEnabled;
    return key === 'features.rights.pay_offer_ranges' && state.ranges;
  },
}));
vi.mock('../lib/wageClaimDeadlines', async (original) => {
  const real: typeof import('../lib/wageClaimDeadlines') = await original();
  return { ...real, get PAY_LOG_FILING_BUTTONS() { return state.filingButtons ?? real.PAY_LOG_FILING_BUTTONS; } };
});
vi.mock('../services/evidencePack', () => ({ shareEvidencePack: state.sharePack }));
vi.mock('../lib/useBusinessWriter', () => ({
  useBusinessWriter: () => ({ client: async () => ({ rpc: state.filingRpc }), session: vi.fn() }),
}));
vi.mock('../services/attachments', () => ({
  pickAuthorizedDocument: vi.fn(async () => null),
}));
vi.mock('../services/payProofLog', () => ({
  mobilePayOfferRanges: state.compare,
  loadMobileEvidenceLog: vi.fn(async (opts?: Record<string, unknown>) => {
    state.lastLoadArgs = opts ?? null;
    if (state.readWait) await state.readWait;
    return {
      enabled: true,
      timeZone: 'America/Chicago',
      chapterId: 'ch1',
      entries: state.entries,
      cases: state.cases,
      hasMore: state.hasMore,
      nextBefore: state.nextBefore,
      nextBeforeId: state.nextBeforeId,
      totalCount: state.totalCount || state.entries.length,
      countsByKind: state.countsByKind,
    };
  }),
  loadMobileSharedEvidenceLogForSteward: vi.fn(async () => ({
    enabled: true,
    entries: state.sharedEntries,
    hasMore: false,
    nextBefore: null,
    nextBeforeId: null,
    totalCount: state.sharedEntries.length,
  })),
  loadMobileCaseAttachedEvidenceLog: vi.fn(async () => state.attachedEntries),
  createMobileEvidenceLogEntry: vi.fn(async (_writer: MobileSessionWriter, payload: Record<string, unknown>, requestKey: string) => {
    await state.createWait;
    if (state.refuseCreate) throw new Error('step-up required');
    if (state.failCreate) {
      // The real rule: a database without the key answers first, and the entry goes again without one.
      const { sendEntryOnce } = await import('../../../../src/features/payProofLog/payProofLog.js');
      const { withoutKey } = await sendEntryOnce(async (sent: Record<string, unknown>) => ({
        data: null, error: 'p_request_key' in sent && state.withoutKey ? { code: 'PGRST202' } : { message: 'network error' },
      }), payload, requestKey);
      throw Object.assign(new Error('network error'), { withoutKey });
    }
    const created = {
      id: 'e1',
      organizationId: 'o1',
      chapterId: 'ch1',
      userId: 'u1',
      entryKind: payload.p_entry_kind,
      title: payload.p_title,
      notes: payload.p_notes,
      occurredAt: null,
      timeZone: 'America/Chicago',
      recordedAt: '2026-12-14T22:20:00Z',
      hoursWorked: payload.p_hours_worked,
      workDate: payload.p_work_date,
      payOffer: payload.p_entry_kind === 'pay_offer'
        ? {
            facility: payload.p_pay_offer_facility,
            shiftDate: payload.p_pay_offer_shift_date,
            shiftStart: null,
            shiftEnd: null,
            role: payload.p_pay_offer_role,
            rateCents: payload.p_pay_offer_rate_cents,
            currency: payload.p_pay_offer_currency,
            agency: payload.p_pay_offer_agency,
          }
        : null,
      witnessName: null,
      witnessContact: null,
      sharedWithSteward: false,
      sharedAt: null,
      attachedCaseId: null,
      attachedAt: null,
      attachedCase: null,
      files: [],
    };
    state.entries = [created, ...state.entries];
    return created;
  }),
  setMobileEvidenceLogShare: vi.fn(async (_writer: MobileSessionWriter, id: string, shared: boolean) => {
    const entry = state.entries.find((e) => e.id === id)!;
    const updated = { ...entry, sharedWithSteward: shared, sharedAt: shared ? '2026-12-14T22:21:00Z' : null };
    state.entries = state.entries.map((e) => (e.id === id ? updated : e));
    return updated;
  }),
  attachMobileEvidenceLogToCase: vi.fn(async (_writer: MobileSessionWriter, input: { entryId: string; caseId?: string | null; includeNotes?: boolean }) => {
    state.lastAttachInput = input;
    const entry = state.entries.find((e) => e.id === input.entryId)!;
    const attachedCase = state.cases[0];
    if (!attachedCase) throw new Error('Missing issue fixture for attachment');
    const updated = { ...entry, attachedCaseId: attachedCase.id, attachedAt: '2026-12-14T22:22:00Z', attachedCase, ...(state.alreadyAttached ? { alreadyAttached: true } : {}) };
    state.entries = state.entries.map((e) => (e.id === input.entryId ? updated : e));
    return updated;
  }),
  detachMobileEvidenceLogFromCase: vi.fn(async (_writer: MobileSessionWriter, id: string) => {
    const entry = state.entries.find((row) => row.id === id)!;
    const updated = { ...entry, attachedCaseId: null, attachedAt: null, attachedCase: null };
    state.entries = state.entries.map((row) => row.id === id ? updated : row);
    return updated;
  }),
  archiveMobileEvidenceLogEntry: vi.fn(),
  uploadMobileEvidenceLogFile: vi.fn(),
  removeMobileEvidenceLogFile: vi.fn(),
  openMobileEvidenceLogFile: vi.fn(),
  openSharedMobileEvidenceLogFile: vi.fn(),
}));

vi.mock('expo-crypto', async () => ({ randomUUID: (await import('node:crypto')).randomUUID }));

import { attachMobileEvidenceLogToCase, createMobileEvidenceLogEntry, loadMobileEvidenceLog } from '../services/payProofLog';
import { MemberFileOpeningError } from '../../../../src/lib/memberFileOpening.js';
import { PayAndProofLogSection } from './PayAndProofLog';
import { MobileCaseAttachedPayProofSection, MobileStewardSharedPayProofSection } from './PayAndProofSharedSections';
import { CASE_READABLE_AUDIENCE_ROLES } from '../../../../src/features/payProofLog/payProofLog.js';

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  state.filingEnabled = false;
  state.filingButtons = undefined;
  state.shutOffEnabled = false;
  state.caseTypeCatalog = null;
  state.enabled = false;
  state.pack = false;
  state.ranges = false;
  state.language = 'en';
  state.entries = [];
  state.sharedEntries = [];
  state.attachedEntries = [];
  state.alreadyAttached = false;
  state.hasMore = false;
  state.nextBefore = null;
  state.nextBeforeId = null;
  state.totalCount = 0;
  state.countsByKind = {};
  state.lastLoadArgs = null;
  state.lastAttachInput = null;
  state.failCreate = false;
  state.withoutKey = false;
  state.refuseCreate = false;
  state.createWait = null;
  state.readWait = null;
  forgetPasswordSignIn();
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  state.app.sessionID = 'pin';
  state.app.dashboard.member.chapterID = 'ch1';
  setPlatform('ios');
  state.filingRpc.mockReset();
  vi.clearAllMocks();
});

const named = (label: string) =>
  Array.from(screen!.container.querySelectorAll<HTMLElement>('[aria-label]')).find((e) => e.getAttribute('aria-label') === label)!;

describe.each(['ios', 'android'] as const)('PayAndProofLogSection on %s', (platform) => {
  it('drops a pending referral when the log reopens before handoff', async () => {
    setPlatform(platform);
    const sheet = await import('../components/BottomSheet');
    const actual = await vi.importActual<typeof sheet>('../components/BottomSheet');
    const realSheet = vi.spyOn(sheet, 'BottomSheet').mockImplementation(actual.BottomSheet);
    vi.useFakeTimers();
    try {
      state.enabled = true;
      state.entries = [{ id: 'e1', title: 'Pay', entryKind: 'pay_stub', files: [], timeZone: 'UTC', recordedAt: '2026-12-14T22:20:00Z' }];
      const refer = vi.fn();
      screen = await render(h(PayAndProofLogSection, { onOpenWhereToFile: refer }));
      const open = () => press(named('Open Pay and proof log'));
      await open();
      await press(named('Where to file in your state'));
      await open();
      await act(async () => { vi.advanceTimersToNextFrame(); });
      expect(refer).not.toHaveBeenCalled();
      await press(named('Close'));
      await act(async () => { vi.advanceTimersToNextFrame(); });
      expect(refer).not.toHaveBeenCalled();
      await open();
      await press(named('Where to file in your state'));
      await act(async () => { vi.advanceTimersToNextFrame(); });
      expect(refer).toHaveBeenCalledExactlyOnceWith('wages');
    } finally {
      realSheet.mockRestore();
      vi.useRealTimers();
    }
  });

  it('keeps the private selection on a failed share and retries only the selected entry', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.pack = true;
    state.language = 'es';
    state.entries = ['Elegida', 'Otra'].map(title => ({
      id: title, title, files: [], entryKind: 'other', timeZone: 'UTC', recordedAt: '2026-12-14T22:20:00Z',
    }));
    state.sharePack.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    screen = await render(h(PayAndProofLogSection));
    await act(async () => { await press(named('Abrir registro de pago y pruebas')); });
    await press(named('Paquete de pruebas'));
    const choice = Array.from(screen.container.querySelectorAll<HTMLElement>('[aria-label]'))
      .find(el => el.getAttribute('aria-label')?.startsWith('Elegida ·'))!;
    await press(choice);
    await act(async () => { await press(named('Guardar o compartir ZIP')); });
    expect(screen.container.textContent).toContain('No se pudo preparar el paquete');
    await act(async () => { await press(named('Guardar o compartir ZIP')); });
    expect(state.sharePack).toHaveBeenCalledTimes(2);
    expect(state.sharePack.mock.calls[1]?.[0]).toEqual([state.entries[0]]);
    expect(screen.container.textContent).not.toContain('No se pudo preparar el paquete');
  });

  it('compares only when separately enabled and withdraws one offer in Spanish', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.language = 'es';
    state.entries = [{ id: 'own', title: 'Mi oferta', entryKind: 'pay_offer', files: [],
      recordedAt: '2026-12-14T22:15:00Z', payOffer: { facility: 'Clínica', shiftDate: '2026-12-14',
        role: 'RN', agency: 'Agency', currency: 'USD', rateCents: 4300 } }];
    state.compare.mockImplementation(async (_writer, _id, include) => ({
      included: include === true, shift: null, week: { lowCents: 3500, highCents: 5500, middle: false },
    }));
    screen = await render(h(PayAndProofLogSection));
    await press(named('Abrir registro de pago y pruebas'));
    expect(named('Comparar el pago por hora')).toBeUndefined();
    await screen.unmount();
    state.ranges = true;
    screen = await render(h(PayAndProofLogSection));
    await press(named('Abrir registro de pago y pruebas'));
    await press(named('Comparar el pago por hora'));
    expect(screen.container.textContent).toContain('Oculto porque falta la hora');
    expect(screen.container.textContent).toContain('Rango redondeado');
    await press(named('Añadir a los rangos de pago anónimos'));
    expect(screen.container.textContent).toContain('Se incluyó esta oferta.');
    await press(named('Retirar de los rangos de pago anónimos'));
    expect(screen.container.textContent).toContain('Oferta retirada.');
    expect(state.compare.mock.calls.map(([, id, include]) => [id, include])).toEqual([
      ['own', null], ['own', true], ['own', false],
    ]);
  });

  // Until a filing period can be counted again, nobody gets the two filing buttons (#15633).
  it('hides the filing buttons, restores no open card and asks no filing question with the switch on', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.filingEnabled = true;
    state.filingButtons = true;
    state.entries = [{ id: 'own', entryKind: 'incident', title: 'Incident', files: [],
      recordedAt: '2026-12-14T18:00:00Z', sharedWithSteward: false, attachedCaseId: null }];
    const filingWords = () => Array.from(screen!.container.querySelectorAll('[aria-label]'))
      .map((e) => e.getAttribute('aria-label') ?? '').filter((label) => /filing deadlines|private reminders/i.test(label));
    const sheet = await import('../components/BottomSheet');
    const actual = await vi.importActual<typeof sheet>('../components/BottomSheet');
    const realSheet = vi.spyOn(sheet, 'BottomSheet').mockImplementation(actual.BottomSheet);
    screen = await render(h(PayAndProofLogSection));
    await act(async () => { await press(named('Open Pay and proof log')); });
    await act(async () => { await press(named('Wage filing deadlines')); });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(filingWords()).toContain('Schedule private reminders');
    await press(named('Close'));
    // The app as it ships, with that card still chosen.
    state.filingButtons = undefined;
    state.filingRpc.mockClear();
    await act(async () => { await press(named('Open Pay and proof log')); });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.container.textContent).toContain('Incident');
    expect(filingWords()).toEqual([]);
    expect(state.filingRpc).not.toHaveBeenCalled();
    realSheet.mockRestore();
  });

  it('schedules a private retaliation reminder in Spanish without sharing or creating an issue', async () => {
    setPlatform(platform);
    state.language = 'es';
    state.enabled = true;
    state.filingEnabled = true;
    state.filingButtons = true;
    state.entries = [{ id: 'own', entryKind: 'incident', title: 'Incidente', files: [],
      recordedAt: '2026-12-14T18:00:00Z', sharedWithSteward: false, attachedCaseId: null }];
    screen = await render(h(PayAndProofLogSection));
    await act(async () => { await press(named('Abrir registro de pago y pruebas')); });
    await act(async () => { await press(named('Plazos para denunciar represalias')); });
    await act(async () => { await press(named('Programar recordatorios privados')); });
    expect(state.filingRpc).toHaveBeenLastCalledWith('evidence_log_filing_windows', {
      p_entry_id: 'own', p_topic: 'retaliation', p_state: null, p_schedule: true,
    });
    expect(screen.container.textContent).toContain('Solo tú recibirás estos recordatorios');
  });

  it('previews Use default, keeps it on failure and displays the server schedule after retry', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.filingEnabled = true;
    state.filingButtons = true;
    state.entries = [{ id: 'own', entryKind: 'incident', title: 'Incident', files: [],
      recordedAt: '2026-12-14T18:00:00Z', sharedWithSteward: false, attachedCaseId: null }];
    const preview = { enabled: true, applicable: true, incidentOn: '2026-12-14', timeZone: 'America/Denver',
      windows: [{ jurisdiction: 'US', ruleKind: 'labor_retaliation', verificationStatus: 'verified',
        periodValue: 6, periodUnit: 'month', deadline: '2027-06-14' }] };
    state.filingRpc
      .mockResolvedValueOnce({ data: { ...preview, state: 'IA', stateSource: 'selected' }, error: null })
      .mockResolvedValueOnce({ data: { ...preview, state: 'OR', stateSource: 'organization_jurisdiction' }, error: null })
      .mockResolvedValueOnce({ data: { pending: -1 }, error: null })
      .mockResolvedValueOnce({ data: { ...preview, state: null, stateSource: null, pending: 1 }, error: null });
    screen = await render(h(PayAndProofLogSection));
    await press(named('Open Pay and proof log'));
    await press(named('Retaliation filing deadlines'));
    await act(async () => { await vi.dynamicImportSettled(); });
    await press(named('Change work state (Iowa)'));
    await press(named('Use default (federal only if unknown)'));
    expect(screen.container.textContent).toContain('Oregon (from your organization)');
    await press(named('Schedule private reminders'));
    expect(screen.container.textContent).toContain('Could not schedule deadline reminders');
    expect(screen.container.textContent).not.toContain('Only you will receive');
    await press(named('Try again'));
    expect(screen.container.textContent).toContain('Only you will receive');
    expect(screen.container.textContent).toContain('Federal windows are shown');
    expect(state.filingRpc.mock.calls.map(([, args]) => [args.p_state, args.p_schedule])).toEqual([
      [null, false], ['', false], ['', true], ['', true],
    ]);
  });

  // Seven choices side by side left no room for a word: seen on Android as
  // seven tall empty bars. A group of choices is laid out to fit its words.
  it('names its rows of choices as one group each, which fits them to their words', async () => {
    setPlatform(platform);
    state.enabled = true;
    screen = await render(h(PayAndProofLogSection));
    await press(named('Open Pay and proof log'));
    for (const label of ['Entry kind', 'Filter by kind']) expect(named(label).getAttribute('role'), label).toBe('radiogroup');
  });

  // #15526: the password sign-in a PIN session is asked for takes this screen
  // away and brings it back.
  const signInWithPassword = async (stepUp = true) => {
    await passwordSignIn(async () => { await screen!.unmount(); screen = null; }, stepUp);
    screen = await render(h(PayAndProofLogSection));
  };
  const save = async () => {
    await press(named('Save entry'));
    await act(async () => { await vi.dynamicImportSettled(); });
  };
  const typeEntry = async () => {
    setPlatform(platform);
    state.enabled = true;
    screen = await render(h(PayAndProofLogSection));
    await press(named('Open Pay and proof log'));
    await fillEntry();
  };
  const fillEntry = async () => {
    await typeInto(named('Short summary') as HTMLInputElement, 'Night shift offer');
    await typeInto(named('Facility or worksite') as HTMLInputElement, 'Mercy General');
    await typeInto(named('App or agency') as HTMLInputElement, 'ShiftApp');
    await typeInto(named('Role or job title') as HTMLInputElement, 'RN');
    await typeInto(named('Offered hourly rate') as HTMLInputElement, '48.50');
    await typeInto(named('Shift date') as HTMLInputElement, '2026-12-14');
  };

  it('has the refused entry back after the password sign-in, once, and saves it only when asked', async () => {
    await typeEntry();
    state.refuseCreate = true;
    await save();
    state.refuseCreate = false;
    await signInWithPassword();
    expect((named('Short summary') as HTMLInputElement).value).toBe('Night shift offer');
    expect((named('Facility or worksite') as HTMLInputElement).value).toBe('Mercy General');
    expect(state.entries).toHaveLength(0);
    await save();
    expect(state.entries).toHaveLength(1);
    await signInWithPassword();
    expect(named('Short summary')).toBeUndefined();
  });

  it('tells an entry with another rate from the one whose save had no answer', async () => {
    await typeEntry();
    state.failCreate = true;
    await save();
    state.failCreate = false;
    state.refuseCreate = true;
    await typeInto(named('Offered hourly rate') as HTMLInputElement, '52.00');
    await save();
    await signInWithPassword();
    expect((named('Offered hourly rate') as HTMLInputElement).value).toBe('52.00');
  });

  it('gives no entry back to another sign-in, and none whose save was never answered', async () => {
    await typeEntry();
    await signInWithPassword(false);
    expect(named('Short summary')).toBeUndefined();
    await press(named('Open Pay and proof log'));
    expect((named('Short summary') as HTMLInputElement).value).toBe('');
    await screen!.unmount();

    await typeEntry();
    state.createWait = new Promise<void>(() => {});
    await save();
    await signInWithPassword();
    expect(named('Short summary')).toBeUndefined();
  });

  // #15633: the key belongs to the exact words, so a lost answer stores one entry.
  const keysSent = () => vi.mocked(createMobileEvidenceLogEntry).mock.calls.map(([, , key]) => key);
  it('sends the same words again with their first key, and other words with a new one', async () => {
    await typeEntry();
    state.failCreate = true;
    await save();
    expect(screen!.container.textContent).toContain('Saving it again without changes won’t make a second entry.');
    await typeInto(named('Offered hourly rate') as HTMLInputElement, '52.00');
    await typeInto(named('Offered hourly rate') as HTMLInputElement, '48.50');
    await save();
    await typeInto(named('Offered hourly rate') as HTMLInputElement, '52.00');
    state.failCreate = false;
    await save();
    const [first, second, third] = keysSent();
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    // Saved: the same words typed once more in the same form are a new entry.
    expect((named('Short summary') as HTMLInputElement).value).toBe('');
    await fillEntry();
    await typeInto(named('Offered hourly rate') as HTMLInputElement, '52.00');
    await save();
    expect(keysSent()[3]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keysSent()[3]).not.toBe(third);
  });

  it.each([[true, false], [false, true, false]])('never promises again once a try of these words went without its key (%s, %s)', async (...tries) => {
    await typeEntry();
    state.failCreate = true;
    for (const withoutKey of tries) {
      state.withoutKey = withoutKey;
      await save();
    }
    expect(screen!.container.textContent).toContain('Check your entries before you try again.');
    expect(screen!.container.textContent).not.toContain('won’t make a second entry');
    expect(new Set(keysSent()).size).toBe(1);
  });

  it('promises nothing when the database took no key, and says a refusal saved nothing', async () => {
    await typeEntry();
    state.failCreate = true;
    state.withoutKey = true;
    await save();
    expect(screen!.container.textContent).toContain('Check your entries before you try again.');
    vi.mocked(createMobileEvidenceLogEntry).mockRejectedValueOnce(new Error('entry unavailable', { cause: { code: '42501' } }));
    await save();
    expect(screen!.container.textContent).toContain('Could not save your entry. Your text is still here — try again. Check your entries first: an earlier try may have been saved.');
    state.failCreate = false;
    await save();
    // The deleted entry's key is not used again.
    const [first, second, third] = keysSent();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('stays completely invisible while the switch is held/off', async () => {
    setPlatform(platform);
    state.enabled = false;
    screen = await render(h(PayAndProofLogSection));
    expect(screen.container.textContent).toBe('');
  });

  it('validates input, preserves draft on save failure, records timestamped entry and shares with committee member', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.language = 'en';
    screen = await render(h(PayAndProofLogSection));
    expect(screen.container.textContent).toContain('Pay and proof');

    await act(async () => {
      await press(named('Open Pay and proof log'));
    });

    // Empty submit refuses with plain-word field guidance.
    await press(named('Save entry'));
    expect(screen.container.textContent).toContain('Enter a short summary');
    expect(screen.container.textContent).toContain('Enter the facility or worksite');

    // Fill pay-offer fields.
    await typeInto(named('Short summary') as HTMLInputElement, 'Night shift offer');
    await typeInto(named('Facility or worksite') as HTMLInputElement, 'Mercy General');
    await typeInto(named('App or agency') as HTMLInputElement, 'ShiftApp');
    await typeInto(named('Role or job title') as HTMLInputElement, 'RN');
    await typeInto(named('Offered hourly rate') as HTMLInputElement, '48.50');
    await typeInto(named('Shift date') as HTMLInputElement, '2026-12-14');

    // Failed save keeps typed input and shows Retry.
    state.failCreate = true;
    await act(async () => {
      await press(named('Save entry'));
    });
    expect(screen.container.textContent).toContain('Your text is still here');
    expect((named('Short summary') as HTMLInputElement).value).toBe('Night shift offer');

    // Retry succeeds and shows privacy + share control.
    state.failCreate = false;
    await act(async () => {
      await press(named('Try again'));
    });
    expect(screen.container.textContent).toContain('Entry saved with server timestamp');
    expect(screen.container.textContent).toContain('Only the committee members who cover you can see this entry if you share it');

    expect((named('Short summary') as HTMLInputElement).value).toBe('');
    expect(screen.container.textContent).not.toContain('What you typed since then');

    // Share with steward -> attach to case.
    await act(async () => {
      await press(named('Share with the committee members who cover you'));
    });
    expect(screen.container.textContent).toContain('Shared with the committee');
  });

  // #15631: the saved entry clears its own words and nothing typed since.
  it('keeps what was typed for the next entry while one was saving', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.language = 'en';
    screen = await render(h(PayAndProofLogSection));
    await act(async () => { await press(named('Open Pay and proof log')); });
    const value = (label: string) => (named(label) as HTMLInputElement).value;
    await typeInto(named('Short summary') as HTMLInputElement, 'Night shift offer');
    await typeInto(named('Facility or worksite') as HTMLInputElement, 'Mercy General');
    await typeInto(named('App or agency') as HTMLInputElement, 'ShiftApp');
    await typeInto(named('Role or job title') as HTMLInputElement, 'RN');
    await typeInto(named('Offered hourly rate') as HTMLInputElement, '48.50');
    await typeInto(named('Shift date') as HTMLInputElement, '2026-12-14');
    let answer!: () => void;
    state.createWait = new Promise((resolve) => { answer = resolve; });
    await act(async () => { await press(named('Save entry')); });
    await typeInto(named('Short summary') as HTMLInputElement, 'Day shift offer');
    await act(async () => { answer(); await Promise.resolve(); });
    state.createWait = null;
    expect(screen.container.textContent).toContain('Entry saved with server timestamp');
    expect(screen.container.textContent).toContain('What you typed since then is not in the saved entry.');
    expect(value('Short summary')).toBe('Day shift offer');
    expect(value('Facility or worksite')).toBe('');
  });

  it('renders complete Spanish copy when language is es', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.language = 'es';
    screen = await render(h(PayAndProofLogSection));
    expect(screen.container.textContent).toContain('Pago y pruebas');
    await act(async () => {
      await press(named('Abrir registro de pago y pruebas'));
    });
    expect(screen.container.textContent).toContain('Privado por defecto');
    expect(screen.container.textContent).toContain('Registrar una entrada nueva');
  });

  it('pages older entries, shows case-visibility disclosure with default includeNotes=false, and says delete permanently', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.hasMore = true;
    state.nextBefore = '2026-12-14T19:00:00Z';
    state.nextBeforeId = 'e-1';
    state.totalCount = 55;
    state.countsByKind = { hours: 50, pay_stub: 5 };
    state.entries = [{
      id: 'e-1',
      organizationId: 'o1',
      chapterId: 'ch1',
      userId: 'u1',
      entryKind: 'hours',
      title: 'Overtime shift',
      notes: 'Private coworker name',
      occurredAt: null,
      timeZone: 'America/Chicago',
      recordedAt: '2026-12-14T19:00:00Z',
      hoursWorked: 10,
      workDate: '2026-12-14',
      payOffer: null,
      witnessName: null,
      witnessContact: null,
      sharedWithSteward: true,
      sharedAt: '2026-12-14T19:05:00Z',
      attachedCaseId: null,
      attachedAt: null,
      attachedCase: null,
      files: [],
    }];
    screen = await render(h(PayAndProofLogSection));
    await act(async () => {
      await press(named('Open Pay and proof log'));
    });

    expect(screen.container.textContent).toContain('All kinds (55)');
    expect(screen.container.textContent).toContain('Pay stub (5)');
    expect(screen.container.textContent).toContain('Show older entries');

    await act(async () => {
      await press(named('Show older entries'));
    });
    expect(state.lastLoadArgs).toMatchObject({ before: '2026-12-14T19:00:00Z', beforeId: 'e-1' });

    await act(async () => {
      await press(named('Attach to an issue'));
    });
    expect(screen.container.textContent).toContain("visible to the issue's readers");
    await act(async () => {
      await press(named('Create issue and attach'));
    });
    expect(state.lastAttachInput).toMatchObject({ includeNotes: false });

    await act(async () => {
      await press(named('Delete entry'));
    });
    expect(screen.container.textContent).toContain('Delete this entry permanently? Its notes and any attached files will be deleted');
  });

  describe.each<'en' | 'es'>(['en', 'es'])('pay log issue title (%s)', (language) => {
    const es = language === 'es';
    const open = es ? 'Abrir registro de pago y pruebas' : 'Open Pay and proof log';
    const attach = es ? 'Vincular a un asunto' : 'Attach to an issue';
    const hide = es ? 'Ocultar las opciones del asunto' : 'Hide issue options';
    const title = es ? 'Título del asunto nuevo' : 'New issue title';
    const create = es ? 'Crear asunto y vincular' : 'Create issue and attach';
    const check = es ? 'Volver a consultar la entrada' : 'Check entry again';
    const detach = es ? 'Desvincular del asunto' : 'Detach from issue';
    const unknown = es ? 'No se pudo confirmar' : 'Could not confirm';
    const notesOff = () => getExposed(screen!.container, es ? /^No copiar detalles/ : /^Do not copy details/);
    const linkFirst = () => {
      state.entries[0] = { ...state.entries[0], attachedCaseId: 'c1', attachedCase: state.cases[0] };
    };
    const typed = es ? 'Horas extras del domingo' : 'Sunday overtime';
    const field = () => named(title) as HTMLInputElement;
    const mount = async () => {
      syncResumeDraftContext(state.app);
      screen = await render(h(PayAndProofLogSection));
      await press(named(open));
      await act(async () => { await vi.dynamicImportSettled(); });
      await press(named(attach));
    };
    const start = async () => {
      setPlatform(platform);
      state.enabled = true;
      state.language = language;
      state.entries = ['One', 'Two'].map((name) => ({
        id: name, title: name, chapterId: 'ch1', organizationId: 'o1', userId: 'u1',
        entryKind: 'pay_stub', timeZone: 'UTC', recordedAt: '2026-12-14T22:20:00Z',
        sharedWithSteward: true, attachedCaseId: null, files: [], notes: 'Private',
      }));
      await mount();
      await typeInto(field(), typed);
    };
    const back = async () => { await screen!.unmount(); screen = null; };

    it('keeps separate titles through Hide, Close, Back and the requested password only', async () => {
      await start();
      await press(named(hide));
      const other = Array.from(screen!.container.querySelectorAll('[aria-label]')).filter(el => el.getAttribute('aria-label') === attach)[1]!;
      await press(other);
      expect(field().value).toBe('Two');
      await typeInto(field(), 'Different');
      await press(named(attach));
      expect(field().value).toBe(typed);
      await press(named('Close'));
      await press(named(open));
      if (!named(title)) await press(named(attach));
      expect(field().value).toBe(typed);
      await back();
      await mount();
      expect(field().value).toBe(typed);
      beginStepUpLogin('u1', 'pin').finish('password');
      await back();
      state.app.sessionID = 'password';
      await mount();
      expect(field().value).toBe(typed);
      expect(state.lastAttachInput).toBeNull();
      await back();
      state.app.sessionID = 'unrelated';
      await mount();
      expect(field().value).toBe('One');
    });

    it('does not bring a title to another campaign or back after sign-out', async () => {
      await start();
      await back();
      state.app.dashboard.member.chapterID = 'ch2';
      await mount();
      expect(field().value).toBe('One');
      await typeInto(field(), 'Other campaign');
      await back();
      syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
      await mount();
      expect(field().value).toBe('One');
    });

    it('ends notes consent when a check finds the link, even after a failed read', async () => {
      const send = attachMobileEvidenceLogToCase;
      const read = loadMobileEvidenceLog;
      await start();
      await press(notesOff());
      vi.mocked(send).mockRejectedValueOnce(new Error('Lost reply'));
      await press(named(create));
      expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ entryId: 'One', includeNotes: true }));
      vi.mocked(read).mockRejectedValueOnce(new Error('Offline'));
      await press(named(check));
      expect(named(create)).toBeUndefined();
      expect(field().value).toBe(typed);
      linkFirst();
      await press(named(check));
      expect(screen!.container.textContent).toContain('GR-2026-1001');
      expect(named(create)).toBeUndefined();
      expect(send).toHaveBeenCalledTimes(1);
      await press(named(detach));
      expect(named(title)).toBeUndefined();
      await press(named(attach));
      expect(notesOff()).toBeTruthy();
      await typeInto(field(), 'Different issue');
      await press(named(create));
      expect(state.lastAttachInput).toMatchObject({ entryId: 'One', newCaseTitle: 'Different issue', includeNotes: false });
    });

    it('retires the warning and title when a later read finds the link after an empty check', async () => {
      const send = attachMobileEvidenceLogToCase;
      await start();
      vi.mocked(send).mockRejectedValueOnce(new Error('Lost reply'));
      await press(named(create));
      await press(named(check));
      expect(screen!.container.textContent).toContain(unknown);
      expect(field().value).toBe(typed);
      await press(named('Close'));
      linkFirst();
      await press(named(open));
      expect(screen!.container.textContent).toContain('GR-2026-1001');
      expect(screen!.container.textContent).not.toContain(unknown);
      await press(named(detach));
      await press(named(attach));
      expect(field().value).toBe('One');
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('keeps a newer title and another entry’s open choices when the check comes back late', async () => {
      const send = attachMobileEvidenceLogToCase;
      await start();
      vi.mocked(send).mockRejectedValueOnce(new Error('Lost reply'));
      await press(named(create));
      let answer!: () => void;
      state.readWait = new Promise<void>((resolve) => { answer = resolve; });
      await press(named(check));
      await typeInto(field(), 'Newer title');
      await press(named(attach));
      expect(field().value).toBe('Two');
      await press(notesOff());
      linkFirst();
      await act(async () => { answer(); });
      expect(field().value).toBe('Two');
      expect(getExposed(screen!.container, es ? /^Sí: copiar detalles/ : /^Yes: copy details/)).toBeTruthy();
      await press(named(detach));
      await press(named(attach));
      expect(field().value).toBe('Newer title');
      expect(notesOff()).toBeTruthy();
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('checks the entry before another send after a lost answer and clears a confirmed title', async () => {
      const send = attachMobileEvidenceLogToCase;
      await start();
      vi.mocked(send).mockRejectedValueOnce(new Error('Lost reply'));
      await press(named(create));
      expect(screen!.container.textContent).toContain(es ? 'No se pudo confirmar' : 'Could not confirm');
      expect(named(create)).toBeUndefined();
      await back();
      await mount();
      expect(field().value).toBe(typed);
      expect(screen!.container.textContent).toContain(es ? 'No se pudo confirmar' : 'Could not confirm');
      expect(send).toHaveBeenCalledTimes(1);
      await press(named(create));
      expect(send).toHaveBeenCalledTimes(2);
      expect(state.lastAttachInput).toMatchObject({ entryId: 'One', newCaseTitle: typed, includeNotes: false });
      await back();
      state.entries[0] = { ...state.entries[0], attachedCaseId: null, attachedCase: null };
      await mount();
      expect(field().value).toBe('One');
    });
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Open Pay and proof log', 'Attach to an issue', 'Create issue and attach', 'This entry already has an issue, so no second one was opened. Check that issue to see if it has what you typed.'],
    ['es', 'Abrir registro de pago y pruebas', 'Vincular a un asunto', 'Crear asunto y vincular', 'Esta entrada ya tiene un asunto, así que no se abrió otro. Revisa ese asunto para ver si tiene lo que escribiste.'],
  ])('says when the entry already had an issue and none was opened (#15633, %s)', async (language, openLog, attach, create, said) => {
    setPlatform(platform);
    state.enabled = true;
    state.language = language;
    state.alreadyAttached = true;
    state.entries = [{
      id: 'e-1', organizationId: 'o1', chapterId: 'ch1', userId: 'u1', entryKind: 'hours', title: 'Overtime shift',
      notes: null, occurredAt: null, timeZone: 'America/Chicago', recordedAt: '2026-12-14T19:00:00Z', hoursWorked: 10,
      workDate: '2026-12-14', payOffer: null, witnessName: null, witnessContact: null, sharedWithSteward: true,
      sharedAt: '2026-12-14T19:05:00Z', attachedCaseId: null, attachedAt: null, attachedCase: null, files: [],
    }];
    screen = await render(h(PayAndProofLogSection));
    for (const press_ of [openLog, attach, create]) {
      await act(async () => {
        await press(named(press_));
      });
    }
    expect(screen.container.textContent).toContain(said);
    expect(screen.container.textContent).not.toContain(language === 'es' ? 'Entrada vinculada a tu asunto.' : 'Entry attached to your issue.');
  });

  it('offers Account shut off and Legal threat as new-case types only once their switch is released (#14575)', async () => {
    setPlatform(platform);
    state.enabled = true;
    const unattached = {
      id: 'e-1', organizationId: 'o1', chapterId: 'ch1', userId: 'u1', entryKind: 'hours', title: 'Overtime shift',
      notes: 'Private coworker name', occurredAt: null, timeZone: 'America/Chicago', recordedAt: '2026-12-14T19:00:00Z', hoursWorked: 10,
      workDate: '2026-12-14', payOffer: null, witnessName: null, witnessContact: null, sharedWithSteward: true,
      sharedAt: '2026-12-14T19:05:00Z', attachedCaseId: null, attachedAt: null, attachedCase: null, files: [],
    };
    for (const released of [false, true]) {
      // The attach mock marks the entry attached; each pass starts unattached.
      state.entries = [{ ...unattached }];
      state.shutOffEnabled = released;
      screen = await render(h(PayAndProofLogSection));
      await act(async () => {
        await press(named('Open Pay and proof log'));
      });
      await act(async () => {
        await press(named('Attach to an issue'));
      });
      expect(Boolean(named('Account shut off'))).toBe(released);
      expect(Boolean(named('Legal threat'))).toBe(released);
      expect(named('Pay')).toBeTruthy();
      if (released) {
        await act(async () => {
          await press(named('Legal threat'));
        });
      }
      await act(async () => {
        await press(named('Create issue and attach'));
      });
      expect(state.lastAttachInput).toMatchObject({ newCaseType: released ? 'Legal threat' : 'Pay' });
      await screen.unmount();
      screen = null;
    }
    state.shutOffEnabled = false;
  });

  it('names new-case types from the organization catalog in Spanish and never sends a retired type', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.language = 'es';
    state.caseTypeCatalog = [
      { key: 'Pay', labelEn: 'Pay', labelEs: 'Pago', active: false },
      { key: 'Gig rates', labelEn: 'Gig rates', labelEs: 'Tarifas de plataforma', active: true },
      { key: 'Legal threat', labelEn: 'Legal threat', labelEs: 'Amenaza legal', active: true },
    ];
    state.entries = [{
      id: 'e-2', organizationId: 'o1', chapterId: 'ch1', userId: 'u1', entryKind: 'hours', title: 'Overtime shift',
      notes: 'Private coworker name', occurredAt: null, timeZone: 'America/Chicago', recordedAt: '2026-12-14T19:00:00Z', hoursWorked: 10,
      workDate: '2026-12-14', payOffer: null, witnessName: null, witnessContact: null, sharedWithSteward: true,
      sharedAt: '2026-12-14T19:05:00Z', attachedCaseId: null, attachedAt: null, attachedCase: null, files: [],
    }];
    screen = await render(h(PayAndProofLogSection));
    await act(async () => {
      await press(named('Abrir registro de pago y pruebas'));
    });
    await act(async () => {
      await press(named('Vincular a un asunto'));
    });
    expect(named('Tarifas de plataforma')).toBeTruthy();
    expect(named('Amenaza legal')).toBeFalsy();
    expect(named('Pago')).toBeFalsy();
    await act(async () => {
      await press(named('Crear asunto y vincular'));
    });
    expect(state.lastAttachInput).toMatchObject({ newCaseType: 'Gig rates' });
    state.caseTypeCatalog = null;
  });

  it('renders MobileStewardSharedPayProofSection and MobileCaseAttachedPayProofSection only when switch is enabled', async () => {
    setPlatform(platform);
    state.sharedEntries = [{
      id: 'e-shared',
      organizationId: 'o1',
      chapterId: 'ch1',
      userId: 'u1',
      entryKind: 'pay_offer',
      title: 'Shared night shift',
      notes: 'Shared notes',
      memberName: 'Jordan Lee',
      occurredAt: null,
      timeZone: 'America/Chicago',
      recordedAt: '2026-12-14T18:00:00Z',
      hoursWorked: null,
      workDate: null,
      payOffer: { facility: 'Mercy', shiftDate: '2026-12-14', shiftStart: null, shiftEnd: null, role: 'RN', rateCents: 4800, currency: 'USD', agency: 'ShiftApp' },
      witnessName: null,
      witnessContact: null,
      sharedWithSteward: true,
      sharedAt: '2026-12-14T18:10:00Z',
      attachedCaseId: 'c1',
      attachedAt: '2026-12-14T18:15:00Z',
      attachedCase: { id: 'c1', reference: 'GR-2026-1001', title: 'Wage dispute', status: 'open', caseType: 'Pay' },
      files: [{ id: 'f1', entryId: 'e-shared', filename: 'stub.pdf', mimeType: 'application/pdf', sizeBytes: 1024, createdAt: '2026-12-14T18:00:00Z', confirmedAt: '2026-12-14T18:01:00Z' }],
    }];
    state.attachedEntries = state.sharedEntries;

    state.enabled = false;
    screen = await render(h('div', null, h(MobileStewardSharedPayProofSection), h(MobileCaseAttachedPayProofSection, { caseID: 'c1' })));
    expect(screen.container.textContent).toBe('');
    await screen.unmount();

    state.enabled = true;
    screen = await render(h('div', null, h(MobileStewardSharedPayProofSection), h(MobileCaseAttachedPayProofSection, { caseID: 'c1' })));
    expect(screen.container.textContent).toContain('Shared pay and proof entries');
    expect(screen.container.textContent).toContain('Attached pay and proof entries');
    expect(screen.container.textContent).toContain('Shared by Jordan Lee');
    expect(screen.container.textContent).toContain('stub.pdf');
    await screen.unmount();

    // #15959: a shared file opens through the call that writes the entry first.
    const service = await import('../services/payProofLog');
    const opened = vi.mocked(service.openSharedMobileEvidenceLogFile);
    opened.mockRejectedValueOnce(new MemberFileOpeningError('unrecorded')).mockRejectedValueOnce(new MemberFileOpeningError('refused')).mockRejectedValueOnce(new MemberFileOpeningError('unionless'));
    screen = await render(h(MobileStewardSharedPayProofSection));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await press(getExposed(screen.container, 'Open file'));
    expect(screen.container.textContent).toContain('could not be written to the worker’s access history');
    await press(named('Try again: stub.pdf'));
    expect(opened).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain('you do not have access to it');
    expect(named('Try again: stub.pdf')).toBeUndefined();
    await press(getExposed(screen.container, 'Open file'));
    expect(screen.container.textContent).toContain('no union is recorded for the issue or form it belongs to');
    expect(named('Try again: stub.pdf')).toBeUndefined();
    expect(service.openMobileEvidenceLogFile).not.toHaveBeenCalled();
  });

  it('pins mobile EN and ES attach-to-case confirmation and notes opt-in copy to every reader class in CASE_READABLE_AUDIENCE_ROLES', async () => {
    setPlatform(platform);
    state.enabled = true;
    state.entries = [{
      id: 'e-pin-mobile',
      organizationId: 'o1',
      chapterId: 'ch1',
      userId: 'u1',
      entryKind: 'pay_stub',
      title: 'Missing overtime pay',
      notes: 'Supervisor admitted the error',
      occurredAt: null,
      timeZone: 'America/Chicago',
      recordedAt: '2026-12-14T19:00:00Z',
      hoursWorked: null,
      workDate: null,
      payOffer: null,
      witnessName: null,
      witnessContact: null,
      sharedWithSteward: true,
      sharedAt: '2026-12-14T19:05:00Z',
      attachedCaseId: null,
      attachedAt: null,
      attachedCase: null,
      files: [],
    }];
    state.attachedEntries = [{ ...state.entries[0], attachedCaseId: 'c1', memberName: 'Jordan Lee' }];

    for (const lang of ['en', 'es'] as const) {
      state.language = lang;
      screen = await render(
        h('div', null, h(PayAndProofLogSection), h(MobileCaseAttachedPayProofSection, { caseID: 'c1' })),
      );
      await act(async () => {
        await press(named(lang === 'es' ? 'Abrir registro de pago y pruebas' : 'Open Pay and proof log'));
      });
      await act(async () => {
        await press(named(lang === 'es' ? 'Vincular a un asunto' : 'Attach to an issue'));
      });

      const dialog = screen.container.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      const notesToggle = Array.from(dialog!.querySelectorAll<HTMLElement>('[aria-label]')).find((el) =>
        (el.getAttribute('aria-label') || '').includes(
          lang === 'es' ? 'No copiar detalles en la descripción del asunto nuevo' : 'Do not copy details into the new issue description',
        ),
      );
      expect(notesToggle).toBeTruthy();

      const forbiddenPhrases = /all campaign committee members|todos los miembros del comité(?:\/as)? de la campaña|vice campaign chair|vicepresidente|issue work access grant|permiso activo de acceso al asunto/i;
      const expectedOfficerNotAttached = lang === 'es'
        ? 'Las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización pueden ver los datos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido), pero no sus notas, documentos ni entradas vinculadas. Si la organización permite que la Guía lea las notas de los asuntos, también pueden ver las tres notas más recientes del asunto, con el mismo límite para el rol de Asesor/a.'
        : "People with the Advisor, Admin or campaign chair role in the organization can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted), but not its notes, documents or attached entries. If the organization lets Guide read issue notes, they can also see the issue's three latest notes, with the same limit for the Advisor role.";
      const expectedRestrictionRule = lang === 'es'
        ? 'Si cualquier líder de campaña restringe el asunto, quienes te cubren como miembros del comité pierden el acceso. Quien sea líder de campaña y te cubra solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.'
        : "If a campaign lead restricts the issue, those committee members lose access. A campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue.";
      const expectedOfficerCaseDetails = lang === 'es'
        ? 'las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización también pueden ver los datos y el historial del asunto, aunque esté restringido; con el rol de Asesor/a, solo mientras no lo esté'
        : "people with the Advisor, Admin or campaign chair role in the organization can also see the issue's details and history, even when it is restricted, the Advisor role only while it is not";

      for (const role of CASE_READABLE_AUDIENCE_ROLES) {
        const expectedPhrase = lang === 'es' ? role.es : role.en;
        expect(dialog!.textContent || '').toContain(expectedPhrase);
        expect(notesToggle!.getAttribute('aria-label') || '').toContain(expectedPhrase);
        expect(screen.container.textContent || '').toContain(expectedPhrase);
      }
      expect(dialog!.textContent || '').toContain(expectedOfficerNotAttached);
      expect(dialog!.textContent || '').toContain(expectedRestrictionRule);
      expect(notesToggle!.getAttribute('aria-label') || '').toContain(expectedOfficerCaseDetails);
      expect(screen.container.textContent || '').toContain(expectedOfficerNotAttached);
      expect(dialog!.textContent || '').not.toMatch(forbiddenPhrases);
      expect(notesToggle!.getAttribute('aria-label') || '').not.toMatch(forbiddenPhrases);
      expect(screen.container.textContent || '').not.toMatch(forbiddenPhrases);

      await screen.unmount();
      screen = null;
    }
  });
});
