// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps, type ReactNode } from 'react';
import type { Alert } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, keyboardReveal, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { OUTCOME_LAYOUT_MS } from '../components/useOutcomeInView';
import { writeSpanishDatesAsAnIphone } from '../testing/iphoneSpanishDates';
import palette from '../theme/palette.json';

// BUG-UG-NATIVE-SEVEN-FEATURE-KEYS-OPEN-ONLY-THE-GENERIC-SCREEN-20261113:
// the live Forms screen on the shared
// stand-in. A Save that is still pending must not wipe answers typed after it
// started, and Start must open the member's open draft of that
// template when the recent list does not show it, instead of an empty form
// that save_form_draft would write over it.
const port = vi.hoisted(() => ({
  push: vi.fn(), templates: vi.fn(), forms: vi.fn(), openDraft: vi.fn(), save: vi.fn(), openAnswers: vi.fn(), sign: vi.fn(), submit: vi.fn(), filed: vi.fn(), stored: vi.fn(), files: vi.fn(), addFile: vi.fn(), pick: vi.fn(), cosigning: vi.fn(), respond: vi.fn(), withdraw: vi.fn(), invite: vi.fn(), filing: vi.fn(), openFile: vi.fn(), recheck: vi.fn(), removeFile: vi.fn(), listArchived: vi.fn(), deleteArchived: vi.fn(), unitLoad: vi.fn(), typedName: vi.fn(),
  app: {} as Record<string, unknown>,
  focused: true, navigation: { setOptions: vi.fn() }, backHandlers: new Set<() => boolean>(),
  announce: vi.fn(() => () => {}),
  success: vi.fn(),
  focusedInput: null as HTMLElement | null,
  // Ledger 1475 (d): the variant each Button was drawn with, by its accessible name.
  buttonVariants: new Map<string, unknown>(),
  // How often the page went to its top, and the sent form opened for reading.
  scrolls: 0, reading: [] as unknown[],
  alert: vi.fn<typeof Alert.alert>(),
}));
// The survey card, the unit editors (#9240 pull request D), the campaign draft and Be heard (pull request C) import the shared draft hook, whose attempt keys come from expo-crypto.
// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13433: Be heard draws the chapter desk's Pareto chart (react-native-svg).
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', async () => {
  const { reactNativeWithRevealBlocks, TextInputWithChangingRef } = await import('../testing/keyboardRevealStandIn');
  return {
    ...reactNativeWithRevealBlocks,
    TextInput: Object.assign(TextInputWithChangingRef, { State: { currentlyFocusedInput: () => port.focusedInput } }),
    Alert: { alert: port.alert },
    BackHandler: { addEventListener: (_event: string, handler: () => boolean) => {
      port.backHandlers.add(handler);
      return { remove: () => port.backHandlers.delete(handler) };
    } },
  };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
type KeyboardRevealContextModule = typeof import('../components/keyboardRevealContext');
vi.mock('../components/keyboardRevealContext', async (original) => ({
  ...await original<KeyboardRevealContextModule>(),
  ...(await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn,
}));
vi.mock('../components/ui', async () => {
  const { uiWithRevealScreen } = await import('../testing/keyboardRevealStandIn');
  const RealButton = uiWithRevealScreen.Button;
  return {
    ...uiWithRevealScreen,
    Screen: ({ scrollRef, ...props }: Parameters<typeof uiWithRevealScreen.Screen>[0] & { scrollRef?: { current: unknown } }) => {
      if (scrollRef) scrollRef.current = { scrollTo: (to: { y: number }) => { if (to.y === 0) port.scrolls += 1; } };
      return h(uiWithRevealScreen.Screen, props);
    },
    Button: (props: Parameters<typeof RealButton>[0]) => {
      port.buttonVariants.set(String(props.accessibilityLabel ?? props.label), props.variant);
      return h(RealButton, props);
    },
    StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action),
  };
});
// The read-only reader has its own suite (conversationItemSheets.screen.test.tsx).
vi.mock('./conversationItems/LazyConversationItemSheets', () => ({
  LazyConversationFormReader: ({ formID, own }: { formID: string; own?: boolean }) => { port.reading = [formID, own]; return null; },
}));
// One press on the pad draws a two-point stroke, the shape the server accepts.
vi.mock('../components/SignaturePad', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    SignaturePad: ({ label, onChange, disabled }: { label: string; onChange: (strokes: { x: number; y: number }[][]) => void; disabled?: boolean }) => h(native.Pressable, {
      accessibilityRole: 'button', accessibilityLabel: label, disabled, onPress: () => onChange([[{ x: 100, y: 100 }, { x: 300, y: 200 }]]),
    }),
  };
});
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: port.push }), useIsFocused: () => port.focused, useNavigation: () => port.navigation,
}));
vi.mock('../services/formFiles', async (original) => ({
  ...(await original() as typeof import('../services/formFiles')),
  listFormFiles: port.files, addFormFile: port.addFile, shareFilingCopy: port.filing, openFormFile: port.openFile, recheckFormFile: port.recheck, removeFormFile: port.removeFile,
  listArchivedFormFiles: port.listArchived, deleteArchivedFormFile: port.deleteArchived,
}));
vi.mock('../services/attachments', () => ({ pickAuthorizedDocument: port.pick }));
vi.mock('../services/formCosigners', async (original) => ({
  ...(await original() as typeof import('../services/formCosigners')),
  loadCosigning: port.cosigning, respondToCosign: port.respond, withdrawCosign: port.withdraw, inviteCosigner: port.invite,
}));
vi.mock('../services/privateFileAccess', () => ({ PrivateFileError: class extends Error {}, requestPrivateFileInspection: vi.fn(), downloadPrivateObjectToFile: vi.fn(), privateFileApiOrigin: () => 'https://sample.unionground.example' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: port.success } }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => port.announce }));
vi.mock('../lib/hatFunctions', async (importOriginal) => ({
  ...(await importOriginal() as typeof import('../lib/hatFunctions')),
  STAFF_HAT_FUNCTIONS: { steward: [] },
}));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({}), readStepDeadlinePages: vi.fn() }));
vi.mock('../services/unitSettings', () => ({ loadNativeUnitSettings: port.unitLoad, loadNativeUnitEditor: vi.fn(),
  saveNativeUnitWorkload: vi.fn(), saveNativeUnitOverrides: vi.fn(), saveNativeChapterUnitSettings: vi.fn() }));
vi.mock('../services/memberForms', async (original) => ({
  ...(await original() as typeof import('../services/memberForms')),
  loadFormTemplates: port.templates,
  loadMyForms: async (userID: string, before?: MemberFormCursor) => {
    const result = (before ? await port.forms(userID, before) : await port.forms(userID)) as unknown;
    return Array.isArray(result) ? { forms: result, earlierCursor: null } : result;
  },
  loadMyOpenFormDraft: port.openDraft, saveMyFormDraft: port.save,
  openFormAnswers: port.openAnswers, signMyForm: port.sign, submitMyForm: port.submit, myFormWasFiled: port.filed, readStoredFormAnswers: port.stored, loadTypedSignatureName: port.typedName,
}));

import { haptics } from '../services/haptics';
import { cleanFormAnswers, FormActionError, formTemplateFromRow, type FormAnswers, type FormSaveLane, type FormTemplate, type MemberFormCursor } from '../services/memberForms';
import { LiveFormsScreen, newFormSignatures, type FormEdit, type FormOutcome } from './LiveFeatureScreens';
import { useKeptFormEditor, type KeptFormEditor } from './forms/keptFormEditor';
import { useTypedSignatureNames } from './forms/sentFormSignature';
import { LiveCosignRequests } from './forms/LiveCosignRequests';
import { LiveFormFiling } from './forms/LiveFormFiling';
import { groupMoment } from '../lib/evidenceTimestamp';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { runScreenBackInterceptor } from '../lib/screenBack';
import { CosignChangedSincePreview, CosignInviteSignInError, CosignRefusal, type CosignRequest, type Cosigning } from '../services/formCosigners';

const grievance = formTemplateFromRow({
  key: 'grievance', version: 1, label_en: 'Issue', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
  field_schema: { steps: [{ title: 'What happened', fields: [{ key: 'summary', type: 'text', label: 'Summary', required: true }] }] },
}) as FormTemplate;

const serviceRequest = formTemplateFromRow({
  key: 'service_request', version: 1, label_en: 'Service request', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
  field_schema: { steps: [{ title: 'Request', fields: [{ key: 'summary', type: 'text', label: 'Summary', required: true }] }] },
}) as FormTemplate;
const savedForm = (id: string, templateKey: string, summary: string) => ({ id, templateKey, templateVersion: 1, status: 'draft', answers: { summary }, step: 0, reviewNote: '', updatedAt: '2026-11-01T15:00:00Z', signed: false, signatureCurrent: false, sealedMarker: false, sealedPlaintext: false });
const saved = (formID: string, dataVersion: string | null = null) => ({ formID, dataVersion });

let screen: Rendered | null = null;
beforeEach(() => {
  vi.clearAllMocks();
  newFormSignatures.clear();
  port.focusedInput = null;
  port.focused = true;
  port.app = { memberLanguage: 'en', session: { user: { id: 'member-a' } }, dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' } }, duesContext: null };
  port.templates.mockResolvedValue([grievance]);
  port.forms.mockResolvedValue([]);
  port.openDraft.mockResolvedValue(null);
  port.filed.mockResolvedValue(false);
  port.stored.mockRejectedValue(new FormActionError('unavailable'));
  port.files.mockResolvedValue([]);
  port.cosigning.mockResolvedValue({ cosigners: {}, requests: [] });
  port.unitLoad.mockResolvedValue({ actorId: '', chapterId: '', organizationId: '', units: [], unitId: null, needsChoice: false, effective: null, canManage: false, legacy: true });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

function discardPrompt() {
  const [title, message, buttons, options] = port.alert.mock.lastCall!;
  expect(options?.cancelable).toBe(true);
  const cancel = buttons!.find(button => button.style === 'cancel')!;
  const discard = buttons!.find(button => button.style === 'destructive')!;
  return {
    title, message, choices: [cancel.text, discard.text],
    cancel: () => act(async () => { cancel.onPress!(); }),
    discard: () => act(async () => { discard.onPress!(); }),
    dismiss: () => act(async () => { options!.onDismiss!(); }),
  };
}

it.each<[NativeLanguage, string, string]>([
  ['en', 'Form name unavailable', 'Download the filing copy of this form'],
  ['es', 'Nombre del formulario no disponible', 'Descargar la copia de presentación de este formulario'],
])('keeps a missing template key out of personal form history in %s', async (language, fallback, filingLabel) => {
  port.app = { ...port.app, memberLanguage: language };
  port.forms.mockResolvedValue([
    savedForm('known-form', 'grievance', 'Shift question'),
    { ...savedForm('unknown-form', 'retired_custom_template_key', ''), status: 'approved' },
  ]);
  screen = await render(h(LiveFormsScreen));
  await settle();

  expect(screen.container.textContent).toContain(fallback);
  expect(screen.container.textContent).not.toMatch(/retired[_ ]custom[_ ]template[_ ]key/i);
  expect(getExposed(screen.container, nativeUiText(language)('Continue {form}', { form: 'Issue' }))).toBeTruthy();
  expect(getExposed(screen.container, filingLabel)).toBeTruthy();
});

// Record 15626: on an iPhone the Forms list wrote "Actualizado ago 3, 2026".
it.each<[NativeLanguage, string]>([
  ['en', 'Updated Aug 3, 2026, 12:31 PM EDT'],
  ['es', 'Actualizado 3 ago 2026, 12:31 p. m. EDT'],
])('dates each form as the other screens do on an iPhone in %s', async (language, updated) => {
  vi.stubEnv('TZ', 'America/New_York');
  writeSpanishDatesAsAnIphone();
  try {
    port.app = { ...port.app, memberLanguage: language };
    port.forms.mockResolvedValue([{ ...savedForm('dated-form', 'grievance', 'Shift question'), updatedAt: '2026-08-03T16:31:00Z' }]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(screen.container.textContent).toContain(updated);
  } finally {
    vi.unstubAllEnvs();
    vi.mocked(Intl.DateTimeFormat).mockRestore();
    vi.mocked(Date.prototype.toLocaleDateString).mockRestore();
  }
});

it.each<[NativeLanguage, string, string]>([
  ['en', 'Load older forms', 'Older forms could not be loaded.'],
  ['es', 'Cargar formularios anteriores', 'No se pudieron cargar los formularios anteriores.'],
])('opens the next page of personal forms and preserves the list on retry (%s)', async (language, label, error) => {
  port.app = { ...port.app, memberLanguage: language };
  port.templates.mockResolvedValue([grievance, serviceRequest]);
  const recent = Array.from({ length: 100 }, (_, index) => savedForm(`form-${index}`, 'grievance', 'Shift question'));
  const earlierCursor = { id: 'form-99', updatedAt: '2026-11-01T15:00:00Z' };
  port.forms.mockResolvedValueOnce({ forms: recent, earlierCursor }).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ forms: [recent[99], { ...savedForm('older-form', 'service_request', ''), status: 'approved', updatedAt: '2025-12-03T15:00:00Z' }], earlierCursor: null });
  screen = await render(h(LiveFormsScreen));
  await settle();
  expect(port.forms).toHaveBeenCalledExactlyOnceWith('member-a');
  await press(getExposed(screen.container, label));
  await settle();
  expect(screen.container.textContent).toContain(error);
  const draftLabel = nativeUiText(language)('Continue {form}', { form: 'Issue' });
  expect(exposedNames(screen.container).filter((name) => name === draftLabel)).toHaveLength(100);

  await press(getExposed(screen.container, label));
  await settle();
  expect(port.forms).toHaveBeenLastCalledWith('member-a', earlierCursor);
  expect(screen.container.textContent).not.toContain(error);
  expect(exposedNames(screen.container).filter((name) => name === draftLabel)).toHaveLength(100);
  expect(getExposed(screen.container, nativeUiText(language)('Download the filing copy of {form}', { form: 'Service request' }))).toBeTruthy();
  expect(exposedNames(screen.container)).not.toContain(label);
});

it('does not render an older forms page from the previous worker', async () => {
  const newest = savedForm('recent-a', 'grievance', 'Recent A');
  let finish: (value: unknown) => void = () => {};
  const pending = new Promise<unknown>((resolve) => { finish = resolve; });
  port.forms.mockResolvedValueOnce({ forms: [newest], earlierCursor: { id: newest.id, updatedAt: newest.updatedAt } })
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce([savedForm('recent-b', 'grievance', '')]);
  screen = await render(h(LiveFormsScreen));
  await settle();
  await press(getExposed(screen.container, 'Load older forms'));
  expect(getExposed(screen.container, 'Loading older forms…')).toBeTruthy();
  port.app = { ...port.app, session: { user: { id: 'member-b' } }, dashboard: { member: { id: 'member-b', chapterID: 'chapter-b', language: 'en' } } };
  await screen.rerender(h(LiveFormsScreen));
  await settle();
  finish({ forms: [{ ...savedForm('older-a', 'service_request', ''), status: 'approved' }], earlierCursor: null });
  await settle();

  expect(port.forms).toHaveBeenLastCalledWith('member-b');
  expect(screen.container.textContent).not.toContain('service request');
  expect(exposedNames(screen.container)).not.toContain('Load older forms');
  expect(exposedNames(screen.container).filter((name) => name === 'Continue Issue')).toHaveLength(1);
});

describe.each<NativeLanguage>(['en', 'es'])('starting a form when its draft check fails in %s', (language) => {
  const tr = nativeUiText(language);
  const message = language === 'es'
    ? 'No pudimos comprobar si ya tienes un borrador. Intenta abrir el formulario de nuevo.'
    : 'We couldn’t check for an existing draft. Try opening the form again.';

  it.each<[string, unknown]>([
    ['no reply', new TypeError('Network request failed')],
    ['rate limit', { status: 429, message: 'Too Many Requests' }],
    ['server fault', { code: 'PGRST000', message: 'Database connection error' }],
    ['refused access', { code: '42501', message: 'permission denied for table member_forms' }],
  ])('explains the failed draft check beside Start after %s', async (_case, error) => {
    port.app = { ...port.app, memberLanguage: language };
    port.templates.mockResolvedValue([grievance, serviceRequest]);
    port.openDraft.mockRejectedValueOnce(error);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const label = tr('Start {form}', { form: 'Issue' });
    await press(getExposed(screen.container, label));
    await settle();
    const button = getExposed(screen.container, label);
    const alert = screen.container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(message);
    expect(button.parentElement?.contains(alert)).toBe(true);
    expect(screen.container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(port.openDraft).toHaveBeenCalledExactlyOnceWith('member-a', 'grievance');
    expect(port.save).not.toHaveBeenCalled();
    expect(port.openAnswers).not.toHaveBeenCalled();
    expect(() => getExposed(screen!.container, 'Summary')).toThrow();
    port.openDraft.mockResolvedValueOnce(savedForm('kept-draft', 'grievance', 'Original answer'));
    await press(button);
    await settle();
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Original answer');
    expect(screen.container.querySelector('[role="alert"]')).toBeNull();
  });
});

// #15876: a step turn starts the next step at its top, so the answer to its save stands there too.
it('says at the top that a step turn could not save, and beside Save that Save could not', async () => {
  const answers = { summary: 'Overtime on the 12th' };
  port.save.mockRejectedValue(new FormActionError('failed', answers));
  screen = await render(h(LiveFormsScreen));
  await settle();
  const { container } = screen;
  await press(getExposed(container, 'Start Issue'));
  await settle();
  await type(getExposed(container, 'Summary') as HTMLInputElement, answers.summary);
  const alertBefore = (name: string) => {
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe('We couldn’t confirm your form was saved. Try saving again.');
    return Boolean(alert.compareDocumentPosition(getExposed(container, name)) & Node.DOCUMENT_POSITION_FOLLOWING);
  };
  await press(getExposed(container, 'Review & submit'));
  await settle();
  expect(alertBefore('Save')).toBe(true);
  await press(getExposed(container, 'Save'));
  await settle();
  expect(alertBefore('Save')).toBe(false);
});

describe.each(['ios', 'android'] as const)('live Forms on %s', (os) => {
  it.each<NativeLanguage>(['en', 'es'])('explains an unchanged practice draft without confirming a save in %s', async (language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language, sampleHat: 'member' };
    const t = nativeUiText(language);
    const practice = language === 'es' ? 'Solo para practicar. La demostración no guardó esto.' : 'Practice only. The demo did not keep this.';
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, t('Continue {form}', { form: 'Issue' })));
    for (const count of [1, 2]) {
      await press(getExposed(container, t('Save')));
      expect(port.save).not.toHaveBeenCalled();
      expect.soft(port.success).not.toHaveBeenCalled();
      expect.soft(container.textContent).not.toContain(t('Saved.'));
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(practice);
      expect(port.announce).toHaveBeenNthCalledWith(count, practice);
      expect((getExposed(container, 'Summary') as HTMLInputElement).value).toBe('Overtime');
    }
  });

  it('keeps an ordinary worker’s unchanged signature and confirms a real edit', async () => {
    setPlatform(os);
    port.app = { ...port.app, liveSampleBackend: true, sampleHat: null };
    port.forms.mockResolvedValue([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }]);
    port.save.mockResolvedValue({ ...saved('form-g'), answers: { summary: 'Overtime on Monday' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, 'Continue Issue'));
    await press(getExposed(container, 'Save'));
    expect(port.save).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Saved.');
    await press(getExposed(container, 'Review & submit'));
    expect(disabled(getExposed(container, 'Submit for committee member review'))).toBe(false);
    await press(getExposed(container, 'Back'));
    await type(getExposed(container, 'Summary'), 'Overtime on Monday');
    port.success.mockClear();
    await press(getExposed(container, 'Save'));
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(port.success).toHaveBeenCalledTimes(1);
    expect(port.announce).toHaveBeenLastCalledWith('Saved.');
  });

  it.each<[NativeLanguage, number]>([['en', 1], ['es', 1], ['en', 2], ['es', 2]])('reveals the deadline at the end of a refused submission in %s at scale %s', async (language, fontScale) => {
    setPlatform(os);
    const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ ...Dimensions.get(), fontScale });
    port.app = { ...port.app, memberLanguage: language };
    const t = nativeUiText(language);
    port.forms.mockResolvedValue([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }]);
    port.save.mockResolvedValue(saved('form-g'));
    port.submit.mockRejectedValue(new FormActionError('union-left'));
    try {
      screen = await render(h(LiveFormsScreen));
      await settle();
      const { container } = screen;
      await press(getExposed(container, t('Continue {form}', { form: 'Issue' })));
      const previous = getExposed(container, 'Summary');
      await press(getExposed(container, t('Review & submit')));
      // On retry React Native can still name the field on the previous step.
      for (const attempt of [1, 2]) {
        port.focusedInput = attempt === 1 ? null : previous;
        await press(getExposed(container, t('Submit for committee member review')));
        await settle();
        const alert = container.querySelector('[role="alert"]');
        expect(alert?.textContent).toContain(language === 'es' ? 'fecha límite, contacta ahora' : 'deadline, contact');
        expect(port.announce).toHaveBeenNthCalledWith(attempt, alert?.textContent);
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, OUTCOME_LAYOUT_MS + 20)); });
        expect(keyboardReveal.bringIntoView).toHaveBeenCalledTimes(attempt);
        expect(keyboardReveal.bringIntoView.mock.lastCall?.[0]).toBe(alert?.lastElementChild);
        expect(disabled(getExposed(container, t('Submit for committee member review')))).toBe(false);
      }
    } finally {
      dimensions.mockRestore();
    }
  });

  it.each<NativeLanguage>(['en', 'es'])('keeps Save, step navigation and save feedback above the keyboard in %s', async (language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    const t = nativeUiText(language);
    const answers = { summary: 'Overtime on the 12th' };
    const saveLabel = t('Save');
    const reviewLabel = t('Review & submit');
    port.save.mockResolvedValue({ ...saved('form-1'), answers })
      .mockRejectedValueOnce(new FormActionError('failed', answers));
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, t('Start {form}', { form: 'Issue' })));
    await settle();
    const summary = getExposed(container, 'Summary') as HTMLInputElement;
    resetKeyboardReveal();
    await focusField(summary);
    const block = lastRevealedBlock();
    expect(block.contains(getExposed(container, saveLabel))).toBe(true);
    expect(block.contains(getExposed(container, reviewLabel))).toBe(true);
    await liftLeavesCovered();
    const dock = keyboardActionDock(container);
    expect(dock).not.toBeNull();
    expect(exposedNames(container).filter((name) => name === saveLabel)).toEqual([saveLabel]);
    await type(summary, answers.summary);
    await press(getExposed(dock!, saveLabel));
    await settle();
    expect(dock?.textContent).toContain(t('We couldn’t confirm your form was saved. Try saving again.'));
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(summary.value).toBe(answers.summary);

    await press(getExposed(dock!, reviewLabel));
    await settle();
    expect(keyboardActionDock(container)).toBeNull();
    expect(container.textContent).toContain(t('Step {current} of {total}', { current: 2, total: 2 }));
  });

  it('returns from the first form step to the list without popping the route', async () => {
    setPlatform(os);
    port.templates.mockResolvedValue([serviceRequest]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Service request'));
    await settle();
    expect(screen.container.textContent).toContain('Step 1 of 2');
    const back = () => os === 'ios' ? runScreenBackInterceptor() : [...port.backHandlers].some(handler => handler());
    await act(async () => { expect(back()).toBe(true); });
    expect(screen.container.textContent).not.toContain('Step 1 of 2');
    expect(getExposed(screen.container, 'Start Service request')).toBeTruthy();
    expect(port.alert).not.toHaveBeenCalled();
    if (os === 'ios') expect(port.navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
    expect(back()).toBe(false);
  });

  it('asks before leaving the first step with an unsaved answer', async () => {
    setPlatform(os);
    port.templates.mockResolvedValue([serviceRequest]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Service request'));
    await settle();
    await type(getExposed(screen.container, 'Summary'), 'Shift question');
    const back = () => os === 'ios' ? runScreenBackInterceptor() : [...port.backHandlers].some(handler => handler());
    await act(async () => {
      expect(back()).toBe(true);
      expect(back()).toBe(true);
    });
    expect(port.alert).toHaveBeenCalledOnce();
    await act(async () => { port.alert.mock.lastCall?.[2]?.find(button => button.style === 'cancel')?.onPress?.(); });
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Shift question');
    await act(async () => { expect(back()).toBe(true); });
    expect(port.alert).toHaveBeenCalledTimes(2);
    const oldDiscard = port.alert.mock.lastCall?.[2]?.find(button => button.style === 'destructive')?.onPress;
    port.focused = false;
    await screen.rerender(h(LiveFormsScreen));
    port.focused = true;
    await screen.rerender(h(LiveFormsScreen));
    await act(async () => { oldDiscard?.(); expect(back()).toBe(true); });
    expect(port.alert).toHaveBeenCalledTimes(3);
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Shift question');
    await act(async () => { port.alert.mock.lastCall?.[2]?.find(button => button.style === 'destructive')?.onPress?.(); });
    expect(getExposed(screen.container, 'Start Service request')).toBeTruthy();
    expect(port.save).not.toHaveBeenCalled();
    expect(port.submit).not.toHaveBeenCalled();
  });

  it.each<NativeLanguage>(['en', 'es'])('All forms asks before dropping an answer in %s', async (language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    const t = nativeUiText(language);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    const start = t('Start {form}', { form: 'Issue' });
    await press(getExposed(container, start));
    await settle();
    await type(getExposed(container, 'Summary'), 'Shift question');
    const leave = () => press(getExposed(container, t('All forms')));
    await leave();
    expect(port.alert).toHaveBeenCalledOnce();
    const prompt = discardPrompt();
    // Android's native title can ellipsize. The whole question must scroll.
    expect(os === 'android' ? prompt.message : prompt.title).toBe(t('Discard unsaved changes to this form?'));
    expect(prompt.choices).toEqual([t('Cancel'), os === 'android' ? t('Discard') : t('Discard my changes')]);
    await prompt.cancel();
    expect((getExposed(container, 'Summary') as HTMLInputElement).value).toBe('Shift question');
    await leave();
    const old = discardPrompt();
    await type(getExposed(container, 'Summary'), 'Corrected');
    await old.discard();
    expect((getExposed(container, 'Summary') as HTMLInputElement).value).toBe('Corrected');
    await leave();
    await discardPrompt().discard();
    expect(getExposed(container, start)).toBeTruthy();
    expect(port.save).not.toHaveBeenCalled();
  });

  it.each<NativeLanguage>(['en', 'es'])('protects rejected answers across steps and ignores a stale discard in %s', async (language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    const t = nativeUiText(language);
    const first = { title: 'Contact', fields: [{ ...grievance.steps[0]!.fields[0]!, key: 'name', label: 'Name' }] };
    port.templates.mockResolvedValue([{ ...grievance, steps: [first, ...grievance.steps] }]);
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Before')]);
    port.save.mockRejectedValueOnce(new FormActionError('form-changed'));
    port.stored.mockResolvedValue({ answers: { summary: 'Another device' }, dataVersion: null, stored: { summary: 'Another device' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, t('Continue {form}', { form: 'Issue' })));
    await press(getExposed(container, t('Next')));
    await type(getExposed(container, 'Summary'), 'My answer');
    await press(getExposed(container, t('All forms')));
    await discardPrompt().dismiss();
    expect(container.textContent).toContain(t('Step {current} of {total}', { current: 2, total: 3 }));
    expect((getExposed(container, 'Summary') as HTMLInputElement).value).toBe('My answer');
    expect(port.save).not.toHaveBeenCalled();
    await press(getExposed(container, t('Review & submit')));
    await settle();
    await press(getExposed(container, t('All forms')));
    expect(port.alert).toHaveBeenCalledTimes(2);
    await discardPrompt().cancel();
    expect(container.textContent).toContain(t('Step {current} of {total}', { current: 3, total: 3 }));
    // The rejected answers stay the same while navigating without another save.
    await press(getExposed(container, t('Back')));
    await press(getExposed(container, t('All forms')));
    expect(port.alert).toHaveBeenCalledTimes(3);
    const stale = discardPrompt();
    await press(getExposed(container, t('Back')));
    await stale.discard();
    expect(container.textContent).toContain(t('Step {current} of {total}', { current: 1, total: 3 }));
    await press(getExposed(container, t('Next')));
    await press(getExposed(container, t('Review & submit')));
    await press(getExposed(container, t('Use my answers')));
    expect(container.textContent).toContain('My answer');
    await press(getExposed(container, t('All forms')));
    await discardPrompt().discard();
    expect(getExposed(container, t('Continue {form}', { form: 'Issue' }))).toBeTruthy();
    expect(port.save).toHaveBeenCalledOnce();
  });

  it('protects a number left out of an otherwise successful step save', async () => {
    setPlatform(os);
    const hours = { ...grievance.steps[0]!.fields[0]!, key: 'hours', type: 'number', label: 'Hours' };
    port.templates.mockResolvedValue([{ ...grievance, steps: [{ title: 'Time', fields: [hours] }] }]);
    port.save.mockResolvedValueOnce({ ...saved('form-g'), answers: {} });
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, 'Start Issue'));
    await settle();
    await type(getExposed(container, 'Hours'), '1.2.3');
    await press(getExposed(container, 'Review & submit'));
    await settle();
    expect(container.textContent).toContain('These fields weren’t saved: Hours. Correct the format and save again.');
    expect(container.textContent).not.toContain('Saved.');
    expect(haptics.success).not.toHaveBeenCalled();
    await press(getExposed(container, 'All forms'));
    await discardPrompt().cancel();
    await press(getExposed(container, 'Back'));
    expect((getExposed(container, 'Hours') as HTMLInputElement).value).toBe('1.2.3');
  });

  it.each<NativeLanguage>(['en', 'es'])('keeps the drawing and consent through Cancel and dismissal in %s', async (language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    port.save.mockResolvedValue(saved('form-g'));
    port.sign.mockResolvedValue(undefined);
    const t = nativeUiText(language);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    const resume = t('Continue {form}', { form: 'Issue' });
    await press(getExposed(container, resume));
    await press(getExposed(container, t('Review & submit')));
    await settle();
    const leave = () => press(getExposed(container, t('All forms')));
    await press(getExposed(container, t('Draw your signature')));
    await leave();
    const old = discardPrompt();
    await press(getExposed(container, t(CONSENT)));
    await old.discard();
    await leave();
    await discardPrompt().cancel();
    await leave();
    await discardPrompt().dismiss();
    expect(port.alert).toHaveBeenCalledTimes(3);
    expect(container.textContent).toContain('Overtime');
    expect(getExposed(container, t(CONSENT)).getAttribute('aria-checked')).toBe('true');
    await press(getExposed(container, t('Save signature')));
    await settle();
    expect(port.sign).toHaveBeenCalledWith('grievance', [[{ x: 100, y: 100 }, { x: 300, y: 200 }]], true, 'member-a', expect.anything());
    await leave();
    expect(getExposed(container, resume)).toBeTruthy();
    expect(port.alert).toHaveBeenCalledTimes(3);
  });

  it('asks before either Back drops a drawing, and ignores a delayed answer on another form', async () => {
    setPlatform(os);
    port.templates.mockResolvedValue([grievance, serviceRequest]);
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, 'Continue Issue'));
    await press(getExposed(container, 'Review & submit'));
    await settle();
    await press(getExposed(container, 'Draw your signature'));
    await act(async () => {
      if (os === 'ios') runScreenBackInterceptor();
      else [...port.backHandlers].some(handler => handler());
    });
    expect(port.alert).toHaveBeenCalledOnce();
    const stale = discardPrompt();
    await stale.dismiss();
    await press(getExposed(container, CONSENT));
    await press(getExposed(container, 'Back'));
    await discardPrompt().cancel();
    expect(disabled(getExposed(container, 'Save signature'))).toBe(false);
    await press(getExposed(container, 'Back'));
    await discardPrompt().discard();
    expect((getExposed(container, 'Summary') as HTMLInputElement).value).toBe('Overtime');
    await press(getExposed(container, 'All forms'));
    await press(getExposed(container, 'Start Service request'));
    await settle();
    await type(getExposed(container, 'Summary'), 'Other form');
    await press(getExposed(container, 'All forms'));
    const fresh = discardPrompt();
    await stale.discard();
    expect((getExposed(container, 'Summary') as HTMLInputElement).value).toBe('Other form');
    await fresh.discard();
    expect(getExposed(container, 'Start Service request')).toBeTruthy();
    expect(port.sign).not.toHaveBeenCalled();
  });

  it('ignores a pending discard after switching accounts and opening another form', async () => {
    setPlatform(os);
    port.templates.mockResolvedValue([serviceRequest, grievance]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, 'Start Issue'));
    await settle();
    await type(getExposed(container, 'Summary'), 'First');
    await press(getExposed(container, 'All forms'));
    const old = discardPrompt();
    port.app = { ...port.app, session: { user: { id: 'member-b' } }, dashboard: { member: { id: 'member-b', chapterID: 'chapter-b', language: 'en' } } };
    await screen.rerender(h(LiveFormsScreen));
    await settle();
    await press(getExposed(container, 'Start Service request'));
    await settle();
    await type(getExposed(container, 'Summary'), 'Second');
    await press(getExposed(container, 'All forms'));
    const fresh = discardPrompt();
    await old.discard();
    expect((getExposed(container, 'Summary') as HTMLInputElement).value).toBe('Second');
    await fresh.discard();
    expect(getExposed(container, 'Start Service request')).toBeTruthy();
  });

  it('uses native Back to return from form review to the answers', async () => {
    setPlatform(os);
    port.templates.mockResolvedValue([serviceRequest]);
    port.save.mockResolvedValue({ ...saved('request-1'), answers: { summary: 'Shift question' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Service request'));
    await settle();
    await type(getExposed(screen.container, 'Summary'), 'Shift question');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(screen.container.textContent).toContain('Step 2 of 2');

    const back = () => os === 'ios' ? runScreenBackInterceptor() : [...port.backHandlers].some(handler => handler());
    port.focused = false;
    await screen.rerender(h(LiveFormsScreen));
    expect(back()).toBe(false);
    port.focused = true;
    await screen.rerender(h(LiveFormsScreen));
    await act(async () => { expect(back()).toBe(true); });
    expect(screen.container.textContent).toContain('Step 1 of 2');
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Shift question');
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(port.submit).not.toHaveBeenCalled();
    if (os === 'ios') {
      expect(port.navigation.setOptions).toHaveBeenCalledWith({ gestureEnabled: false });
      expect(port.navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });
    } else {
      expect(port.navigation.setOptions).not.toHaveBeenCalled();
    }
  });

  it.each<NativeLanguage>(['en', 'es'])('keeps answers and explains why All forms waits during a save in %s', async (language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    const t = nativeUiText(language);
    let finish: (result: { formID: string; dataVersion: string | null }) => void = () => {};
    port.save.mockImplementation(() => new Promise<{ formID: string; dataVersion: string | null }>((resolve) => { finish = resolve; }));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, t('Start {form}', { form: 'Issue' })));
    await settle();
    await type(getExposed(screen.container, 'Summary'), 'Overtime');
    await press(getExposed(screen.container, t('All forms')));
    const old = discardPrompt();
    await press(getExposed(screen.container, t('Save')));
    expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ key: 'grievance' }), { summary: 'Overtime' }, 0, expect.objectContaining({ formID: null, dataVersion: null }));
    // Leaving the editor waits for the save.
    const leave = getExposed(screen.container, t('All forms'));
    expect(disabled(leave)).toBe(true);
    expect(hint(leave)).toBe(t('Wait for the current action to finish.'));
    await press(leave);
    await old.discard();
    expect(port.alert).toHaveBeenCalledOnce();
    await type(getExposed(screen.container, 'Summary'), 'Overtime not paid on the 12th');
    await act(async () => { finish(saved('form-1')); await Promise.resolve(); });
    await settle();
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Overtime not paid on the 12th');
    expect(port.announce).toHaveBeenLastCalledWith(language === 'es'
      ? 'Se guardaron las respuestas anteriores. Vuelve a guardar para incluir los últimos cambios.'
      : 'Earlier answers saved. Save again to include your latest changes.');
    expect(haptics.success).not.toHaveBeenCalled();
  });

  it.each<NativeLanguage>(['en', 'es'])('names omitted answers on Save and confirms only a corrected retry in %s', async (language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    const t = nativeUiText(language);
    const label = language === 'es' ? 'Horas' : 'Hours';
    const expected = language === 'es'
      ? 'No se guardaron estos campos: Horas. Corrige el formato y vuelve a guardar.'
      : 'These fields weren’t saved: Hours. Correct the format and save again.';
    const summary = serviceRequest.steps[0]!.fields[0]!;
    const hours = { ...summary, key: 'hours', type: 'number', label };
    port.templates.mockResolvedValue([{ ...serviceRequest, steps: [{ title: 'Time', fields: [summary, hours] }] }]);
    port.save.mockImplementation(async (template: FormTemplate, answers: FormAnswers) => ({
      ...saved('request-1'), answers: cleanFormAnswers(template, answers),
    }));
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, t('Start {form}', { form: 'Service request' })));
    await settle();
    await type(getExposed(container, 'Summary'), 'Private text');
    await type(getExposed(container, label), '1.2.3');
    await press(getExposed(container, t('Save')));
    expect(port.announce).toHaveBeenLastCalledWith(expected);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(expected);
    expect(container.textContent).not.toContain(t('Saved.'));
    expect(haptics.success).not.toHaveBeenCalled();
    expect((getExposed(container, label) as HTMLInputElement).value).toBe('1.2.3');

    // No edit raced the save: only the omitted number should still need protection.
    const back = os === 'ios' ? runScreenBackInterceptor : () => [...port.backHandlers].some(handler => handler());
    await act(async () => { expect(back()).toBe(true); });
    expect(port.alert).toHaveBeenCalledOnce();
    expect(os === 'android' ? discardPrompt().message : discardPrompt().title).toBe(t('Discard unsaved changes to this form?'));
    await discardPrompt().cancel();
    await press(getExposed(container, t('All forms')));
    expect(port.alert).toHaveBeenCalledTimes(2);
    expect(os === 'android' ? discardPrompt().message : discardPrompt().title).toBe(t('Discard unsaved changes to this form?'));
    await discardPrompt().dismiss();
    expect((getExposed(container, label) as HTMLInputElement).value).toBe('1.2.3');
    expect(port.save).toHaveBeenCalledOnce();

    await type(getExposed(container, label), '1.25');
    await press(getExposed(container, t('Save')));
    expect(port.save).toHaveBeenLastCalledWith(expect.anything(), { summary: 'Private text', hours: '1.25' }, 0,
      expect.objectContaining({ formID: 'request-1', baseAnswers: { summary: 'Private text' } }));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).not.toContain(expected);
    expect(container.textContent).toContain(t('Saved.'));
    expect(haptics.success).toHaveBeenCalledOnce();
    await press(getExposed(container, t('All forms')));
    expect(port.alert).toHaveBeenCalledTimes(2);
    expect(getExposed(container, t('Start {form}', { form: 'Service request' }))).toBeTruthy();
  });

  it('keeps a rejected number even when the stored form also has no number', async () => {
    setPlatform(os);
    const summary = serviceRequest.steps[0]!.fields[0]!;
    const hours = { ...summary, key: 'hours', type: 'number', label: 'Hours' };
    port.templates.mockResolvedValue([{ ...serviceRequest, steps: [{ title: 'Time', fields: [summary, hours] }] }]);
    port.forms.mockResolvedValue([savedForm('request-1', 'service_request', 'Shift')]);
    port.save.mockRejectedValueOnce(new FormActionError('form-changed'));
    port.stored.mockResolvedValue({ answers: { summary: 'Shift' }, dataVersion: null, stored: { summary: 'Shift' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, 'Continue Service request'));
    await type(getExposed(container, 'Hours'), '1.2.3');
    await press(getExposed(container, 'Save'));
    await settle();
    expect(container.textContent).toContain('This form was changed on another device.');
    await press(getExposed(container, 'Use my answers'));
    expect((getExposed(container, 'Hours') as HTMLInputElement).value).toBe('1.2.3');
    expect(haptics.success).not.toHaveBeenCalled();
  });

  it('names every field omitted by the pending save even after a correction', async () => {
    setPlatform(os);
    const hours = { ...grievance.steps[0]!.fields[0]!, key: 'hours', type: 'number', label: 'Hours' };
    const rate = { ...hours, key: 'rate', label: 'Rate' };
    port.templates.mockResolvedValue([{ ...grievance, steps: [{ title: 'Time', fields: [hours, rate] }] }]);
    let finish!: () => void;
    port.save.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ ...saved('form-g'), answers: {} });
    }));
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, 'Start Issue'));
    await settle();
    await type(getExposed(container, 'Hours'), '1.2.3');
    await type(getExposed(container, 'Rate'), '4.5.6');
    await press(getExposed(container, 'Save'));
    await type(getExposed(container, 'Hours'), '1.25');
    await act(async () => { finish(); });
    expect(port.announce).toHaveBeenLastCalledWith('These fields weren’t saved: Hours, Rate. Correct the format and save again.');
    expect(haptics.success).not.toHaveBeenCalled();
    expect((getExposed(container, 'Hours') as HTMLInputElement).value).toBe('1.25');
    expect((getExposed(container, 'Rate') as HTMLInputElement).value).toBe('4.5.6');
    const back = os === 'ios' ? runScreenBackInterceptor : () => [...port.backHandlers].some(handler => handler());
    await act(async () => { expect(back()).toBe(true); });
    expect(port.alert).toHaveBeenCalledOnce();
  });

  it('reports an unconfirmed draft save and keeps the answers available to retry', async () => {
    setPlatform(os);
    const language = os === 'ios' ? 'en' : 'es';
    const tr = nativeUiText(language);
    port.app = { ...port.app, memberLanguage: language };
    const answers = { summary: 'Overtime on the 12th' };
    port.save.mockResolvedValue({ ...saved('form-1'), answers })
      .mockRejectedValueOnce(new FormActionError('failed', answers));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, tr('Start {form}', { form: 'Issue' })));
    await type(getExposed(screen.container, 'Summary'), answers.summary);
    await press(getExposed(screen.container, tr('Save')));
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(language === 'es'
      ? 'No pudimos confirmar que se guardara tu formulario. Intenta guardarlo de nuevo.'
      : 'We couldn’t confirm your form was saved. Try saving again.');
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe(answers.summary);
    await press(getExposed(screen.container, tr('Save')));
    expect(port.save).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'grievance' }), answers, 0,
      expect.objectContaining({ unconfirmed: [answers] }));
    expect(screen.container.textContent).toContain(tr('Saved.'));
  });

  it.each<'sent' | 'conflict-refused' | 'read-back-changed' | undefined>([undefined, 'sent', 'conflict-refused', 'read-back-changed'])('explains draft-save sign-in loss with outcome %s', async (outcome) => {
    setPlatform(os);
    const language = os === 'ios' ? 'en' : 'es';
    const tr = nativeUiText(language);
    port.app = { ...port.app, memberLanguage: language };
    port.save.mockRejectedValueOnce(new FormActionError('session-changed', null, null, outcome));
    const copy = {
      en: {
        stopped: 'We couldn’t verify your sign-in, so your form answers weren’t sent.',
        sent: 'We couldn’t verify your sign-in after sending your answers. Check the form before saving again.',
        'conflict-refused': 'The form changed, so this save was refused. We couldn’t verify your sign-in to check the latest answers.',
        'read-back-changed': 'The stored form has changed. We couldn’t verify your sign-in to confirm this save. Check the form before saving again.',
      },
      es: {
        stopped: 'No pudimos verificar tu sesión, así que no se enviaron las respuestas de tu formulario.',
        sent: 'No pudimos verificar tu sesión después de enviar tus respuestas. Revisa el formulario antes de volver a guardarlo.',
        'conflict-refused': 'El formulario cambió, así que se rechazó este guardado. No pudimos verificar tu sesión para revisar las respuestas más recientes.',
        'read-back-changed': 'Cambió el formulario guardado. No pudimos verificar tu sesión para confirmar este guardado. Revisa el formulario antes de volver a guardarlo.',
      },
    }[language];
    const expected = copy[outcome ?? 'stopped'];

    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, tr('Start {form}', { form: 'Issue' })));
    await type(getExposed(screen.container, 'Summary'), 'Overtime on the 12th');
    await press(getExposed(screen.container, tr('Save')));
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(expected);
    expect(port.announce).toHaveBeenCalledExactlyOnceWith(expected);
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Overtime on the 12th');
  });

  it('opens the worker’s open draft of the template when the recent list does not show it', async () => {
    setPlatform(os);
    port.openDraft.mockResolvedValue({ ...savedForm('form-old', 'grievance', 'Written last spring'), updatedAt: '2026-04-01T15:00:00Z' });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    expect(port.openDraft).toHaveBeenCalledWith('member-a', 'grievance');
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Written last spring');
  });

  // Ledger 1527 (#9300): a draft that names its template scope opens only under
  // its exact template. With that row unreadable it stays closed and says so,
  // never opening under the startable template of the same key; an unscoped
  // draft keeps today's fallback.
  it('keeps a scoped draft closed when its exact template is unreadable, and opens an unscoped one under today\u2019s template', async () => {
    setPlatform(os);
    port.openDraft.mockResolvedValue({ ...savedForm('form-scoped', 'grievance', 'Filed under another schema'), templateVersion: 3, templateScope: 'org-a' });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    expect(screen.container.textContent).toContain("This form can't be opened until its template is available.");
    expect(screen.container.querySelector('input')).toBeNull();
    await screen.unmount();

    port.openDraft.mockResolvedValue({ ...savedForm('form-legacy', 'grievance', 'Written before scopes'), templateVersion: 3 });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Written before scopes');
  });

  // #8668: a Start lookup that finishes after the
  // member opened another form from their history does not replace it.
  it('ignores a Start lookup that finishes after the worker opened another form', async () => {
    setPlatform(os);
    port.templates.mockResolvedValue([grievance, serviceRequest]);
    port.forms.mockResolvedValue([savedForm('form-sr', 'service_request', 'Parking pass')]);
    let finish: (draft: unknown) => void = () => {};
    port.openDraft.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await press(getExposed(screen.container, 'Continue Service request'));
    await type(getExposed(screen.container, 'Summary'), 'Parking pass for the night shift');
    await act(async () => { finish(savedForm('form-old', 'grievance', 'Written last spring')); await Promise.resolve(); });
    await settle();
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Parking pass for the night shift');
  });

  // Ledger 1466 (a): while one form opens, every other row is unavailable and
  // says why, on screen and to a screen reader, as the old Start button did.
  it('marks the other rows unavailable, with the reason, while one form opens', async () => {
    setPlatform(os);
    port.templates.mockResolvedValue([grievance, serviceRequest]);
    port.forms.mockResolvedValue([]);
    port.openDraft.mockImplementation(() => new Promise(() => {}));
    screen = await render(h(LiveFormsScreen));
    await settle();
    const reason = 'Wait until the form that is opening has loaded.';
    expect(screen.container.textContent).not.toContain(reason);
    expect(getExposed(screen.container, 'Start Service request').getAttribute('aria-disabled')).toBeNull();
    await press(getExposed(screen.container, 'Start Issue'));
    const other = getExposed(screen.container, 'Start Service request');
    expect(other.getAttribute('aria-disabled')).toBe('true');
    expect(other.getAttribute('aria-description')).toBe(reason);
    expect(getExposed(screen.container, 'Start Issue').getAttribute('aria-disabled')).toBeNull();
    expect(screen.container.textContent).toContain(reason);
    await press(other);
    expect(port.openDraft).toHaveBeenCalledTimes(1);
  });

  // #8668: after a Save, Continue reopens the saved
  // answers, not the copy the history read before the save.
  const savedBases = (): unknown[] => (port.save.mock.calls as unknown[][]).map((call) => (call[3] as FormSaveLane).baseAnswers);
  //: an ordinary save names the answers last known to be stored, as
  // the website does: the row as stored when the form opens, then what each
  // save stored, and the stored form after a refusal shows it.
  it('names as base the stored row, then each save\'s answers, then the stored form after a refusal', async () => {
    port.forms.mockResolvedValue([{ ...savedForm('form-1', 'grievance', 'Before'), storedAnswers: { summary: 'Before', hours: 6 } }]);
    port.save.mockResolvedValueOnce({ formID: 'form-1', dataVersion: null, answers: { summary: 'First edit' } })
      .mockRejectedValueOnce(new FormActionError('form-changed'))
      .mockResolvedValue({ formID: 'form-1', dataVersion: null, answers: { summary: 'Third edit' } });
    port.stored.mockResolvedValue({ answers: { summary: 'Another device' }, dataVersion: null, stored: { summary: 'Another device' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    for (const text of ['First edit', 'Second edit', 'Third edit']) {
      await type(getExposed(screen.container, 'Summary'), text);
      await press(getExposed(screen.container, 'Save'));
      await settle();
    }
    expect(savedBases()).toEqual([
      { summary: 'Before', hours: 6 },
      { summary: 'First edit' },
      { summary: 'Another device' },
    ]);
  });

  // As on the website, a refused first save knew no
  // form, so the phone binds the member's open draft of the template, shows its
  // stored answers, and saves against them next.
  it('binds the other session\'s draft after a refused first save, and saves against it next', async () => {
    port.forms.mockResolvedValue([]);
    port.openDraft.mockResolvedValueOnce(null).mockResolvedValue({ ...savedForm('form-theirs', 'grievance', 'Saved elsewhere'), storedAnswers: { summary: 'Saved elsewhere' } });
    port.save.mockRejectedValueOnce(new FormActionError('form-changed'))
      .mockResolvedValue({ formID: 'form-theirs', dataVersion: null, answers: { summary: 'Saved elsewhere' } });
    port.stored.mockResolvedValue({ answers: { summary: 'Saved elsewhere' }, dataVersion: null, stored: { summary: 'Saved elsewhere' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    await type(getExposed(screen.container, 'Summary'), 'Typed here');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Saved elsewhere');
    await type(getExposed(screen.container, 'Summary'), 'Reviewed and corrected');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    const second = (port.save.mock.calls as unknown[][])[1];
    expect((second?.[3] as FormSaveLane).formID).toBe('form-theirs');
    expect((second?.[3] as FormSaveLane).baseAnswers).toEqual({ summary: 'Saved elsewhere' });
  });

  it('names {} as the base of a new form\'s first save', async () => {
    port.forms.mockResolvedValue([]);
    port.openDraft.mockResolvedValue(null);
    port.save.mockResolvedValue({ formID: 'form-n', dataVersion: null, answers: { summary: 'New' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    await type(getExposed(screen.container, 'Summary'), 'New');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(savedBases()[0]).toEqual({});
  });

  //  review G7-2: reopening a just-saved form before the list is read
  // again names what that save stored as its base, not the row's older copy.
  // An ordinary save refused as changed elsewhere keeps
  // what the member typed beside the stored answers, for an explicit choice.
  it('keeps the typing a refusal did not save, and lets the worker use it or keep the stored answers', async () => {
    port.forms.mockResolvedValue([{ ...savedForm('form-1', 'grievance', 'Before'), storedAnswers: { summary: 'Before' } }]);
    port.save.mockRejectedValueOnce(new FormActionError('form-changed'))
      .mockResolvedValue({ formID: 'form-1', dataVersion: null, answers: { summary: 'Typed on this phone' } });
    port.stored.mockResolvedValue({ answers: { summary: 'Another device' }, dataVersion: null, stored: { summary: 'Another device' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await type(getExposed(screen.container, 'Summary'), 'Typed on this phone');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Another device');
    expect(screen.container.textContent).toContain('The answers you typed on this phone were not saved.');
    await press(getExposed(screen.container, 'Use my answers'));
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Typed on this phone');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    const last = (port.save.mock.calls as unknown[][]).at(-1);
    expect(last?.[1]).toEqual({ summary: 'Typed on this phone' });
    expect((last?.[3] as FormSaveLane).baseAnswers).toEqual({ summary: 'Another device' });
    expect(screen.container.textContent).not.toContain('The answers you typed on this phone were not saved.');
  });

  it('drops the unsaved typing when the worker keeps the stored answers', async () => {
    port.forms.mockResolvedValue([{ ...savedForm('form-1', 'grievance', 'Before'), storedAnswers: { summary: 'Before' } }]);
    port.save.mockRejectedValueOnce(new FormActionError('form-changed'));
    port.stored.mockResolvedValue({ answers: { summary: 'Another device' }, dataVersion: null, stored: { summary: 'Another device' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await type(getExposed(screen.container, 'Summary'), 'Typed on this phone');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    await press(getExposed(screen.container, 'Keep the stored answers'));
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('Another device');
    expect(screen.container.textContent).not.toContain('The answers you typed on this phone were not saved.');
  });

  it('names the just-saved answers as base when the form is reopened before the history reloads', async () => {
    port.forms.mockResolvedValueOnce([{ ...savedForm('form-1', 'grievance', 'Before'), storedAnswers: { summary: 'Before' } }]);
    port.forms.mockImplementation(() => new Promise(() => {}));
    port.save.mockResolvedValueOnce({ formID: 'form-1', dataVersion: null, answers: { summary: 'First edit' } })
      .mockResolvedValue({ formID: 'form-1', dataVersion: null, answers: { summary: 'Second edit' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await type(getExposed(screen.container, 'Summary'), 'First edit');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    await press(getExposed(screen.container, 'All forms'));
    await press(getExposed(screen.container, 'Continue Issue'));
    await type(getExposed(screen.container, 'Summary'), 'Second edit');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(savedBases()).toEqual([{ summary: 'Before' }, { summary: 'First edit' }]);
  });

  it('reopens the saved answers after a Save, before the history has reloaded', async () => {
    setPlatform(os);
    port.forms.mockResolvedValueOnce([savedForm('form-1', 'grievance', 'Before')]);
    port.forms.mockImplementation(() => new Promise(() => {}));
    port.save.mockResolvedValue(saved('form-1'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await type(getExposed(screen.container, 'Summary'), 'After the meeting');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    await press(getExposed(screen.container, 'All forms'));
    await press(getExposed(screen.container, 'Continue Issue'));
    expect((getExposed(screen.container, 'Summary') as HTMLInputElement).value).toBe('After the meeting');
  });
});

// REQ-UG-NATIVE-FMLA-FORMS-SHOW-GINA-NOTICE-AND-NO-DIAGNOSIS-HINT-20261113
//: the live Forms screen shows the GINA notice and the no-diagnosis
// hint on the FMLA forms it lists, in the member's language, and the no-dues
// service request description in an organization that runs no dues.
const fmlaFamily = formTemplateFromRow({
  key: 'fmla_family', version: 1, label_en: 'FMLA family care', label_es: 'FMLA cuidado familiar', blurb_en: 'Request leave to care for a family member.', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
  field_schema: { steps: [{ title: 'Leave', fields: [{ key: 'reason', type: 'text', label: 'Leave needed', required: true }] }] },
}) as FormTemplate;
const GINA_EN = 'The Genetic Information Nondiscrimination Act of 2008 (GINA) prohibits employers';
const HINT_EN = 'Do not enter a diagnosis, a family member';
const GINA_ES = 'La Ley de No Discriminación por Información Genética de 2008 (GINA';
const HINT_ES = 'No escribas un diagnóstico';
const NO_DUES_EN = 'Ask the campaign for help with benefits, training, or anything else.';
const NO_DUES_ES = 'Pide ayuda a la campaña con beneficios, capacitación o cualquier otra cosa.';
const DUES_EN = 'Ask the campaign for help with dues, benefits, or training.';
const DUES_ES = 'Pide ayuda a la campaña con cuotas, beneficios o capacitación.';
const withBlurb = (template: FormTemplate, blurb: string): FormTemplate => ({ ...template, blurb });
const dated = formTemplateFromRow({
  key: 'leave_dates', version: 1, label_en: 'Leave dates', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
  field_schema: { steps: [{ title: 'Dates', fields: [{ key: 'start_date', type: 'date', label: 'Start date', required: true }] }] },
}) as FormTemplate;

describe('live Forms health notice and no-dues description', () => {
  // #12813: the forms to start are rows that
  // carry no notice; the notice is on each FMLA form's first screen, in full.
  it('shows the GINA notice and the no-diagnosis hint on an FMLA form in English, and on no other form', async () => {
    port.templates.mockResolvedValue([fmlaFamily, grievance]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(screen.container.textContent).not.toContain(GINA_EN);
    expect(screen.container.querySelectorAll('[data-testid="form-health-notice-toggle"]')).toHaveLength(0);
    await press(getExposed(screen.container, 'Start FMLA family care'));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain(GINA_EN);
    expect(text).toContain(HINT_EN);
    expect(text).not.toContain(GINA_ES);
    expect(text.split(GINA_EN)).toHaveLength(2);
    expect(text.split(HINT_EN)).toHaveLength(2);
    // #12884: both texts sit on the one inner tile (no bordered box).
    const tiles = screen.container.querySelectorAll('[data-testid="form-health-notice"]');
    expect(tiles).toHaveLength(1);
    expect(tiles.item(0).textContent).toContain(GINA_EN);
    expect(tiles.item(0).textContent).toContain(HINT_EN);
  });

  it('shows both texts in Spanish for a worker whose saved language is Spanish', async () => {
    port.app = { ...port.app, memberLanguage: 'es' };
    port.templates.mockResolvedValue([fmlaFamily, grievance]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(port.templates).toHaveBeenCalledWith('es');
    await press(getExposed(screen.container, 'Empezar FMLA family care'));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain(GINA_ES);
    expect(text).toContain(HINT_ES);
    expect(text).not.toContain(GINA_EN);
    expect(text).not.toContain(HINT_EN);
  });

  it('groups the forms to start as rows under Issues, Leave, and Requests and reports', async () => {
    port.templates.mockResolvedValue([serviceRequest, fmlaFamily, grievance]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    const order = ['Issues', 'Issue', 'Leave', 'FMLA family care', 'Requests and reports', 'Service request'].map((part) => text.indexOf(part, text.indexOf('Start a form')));
    expect(order.every((at) => at > -1)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('shows the notice on the worker’s unfinished FMLA form, and not on a submitted one', async () => {
    // The form's pinned version, no longer offered to start.
    port.templates.mockResolvedValue([grievance, { ...fmlaFamily, startable: false }]);
    port.forms.mockResolvedValue([savedForm('form-fmla', 'fmla_family', '')]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    // Since  the phone continues an FMLA form itself.
    expect(screen.container.textContent).not.toContain('Finish this form on the website.');
    getExposed(screen.container, 'Continue FMLA family care');
    await press(getExposed(screen.container, 'Read the health information notice (GINA)'));
    expect(screen.container.textContent).toContain(GINA_EN);
    await screen.unmount();
    port.forms.mockResolvedValue([{ ...savedForm('form-fmla', 'fmla_family', ''), status: 'submitted' }]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(screen.container.textContent).not.toContain(GINA_EN);
    expect(screen.container.querySelectorAll('[data-testid="form-health-notice-toggle"]')).toHaveLength(0);
  });

  // #12847, #13317: the list folds the notice, so a draft that
  // resumes past step 0 shows it in full on the step it opens at.
  it('shows the GINA notice in full when a saved FMLA draft resumes at a later step', async () => {
    const fmlaSelf = formTemplateFromRow({
      key: 'fmla_self', version: 1, label_en: 'FMLA my own health', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
      field_schema: { steps: [
        { title: 'Leave', fields: [{ key: 'reason', type: 'text', label: 'Leave needed', required: true }] },
        { title: 'Condition', fields: [{ key: 'care', type: 'text', label: 'Care needed', required: true }] },
      ] },
    }) as FormTemplate;
    port.templates.mockResolvedValue([grievance, { ...fmlaSelf, startable: false }]);
    port.forms.mockResolvedValue([{ ...savedForm('form-self', 'fmla_self', ''), step: 1 }]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(screen.container.textContent).not.toContain(GINA_EN);
    await press(getExposed(screen.container, 'Continue FMLA my own health'));
    await settle();
    expect(screen.container.textContent).toContain('Care needed');
    expect(screen.container.textContent).toContain(GINA_EN);
    expect(screen.container.textContent).toContain(HINT_EN);
    expect(screen.container.querySelectorAll('[data-testid="form-health-notice-toggle"]')).toHaveLength(0);
  });

  // Both Start a form buttons that reopen a saved
  // FMLA draft ("Continue your draft" and, for a returned form, "Fix and
  // resubmit", #13377) land on its saved step with the full notice shown.
  it.each<[string, string]>([
    ['draft', 'Continue your draft of FMLA my own health'],
    ['returned', 'Fix and resubmit FMLA my own health'],
  ])('shows the full GINA notice when a %s FMLA form reopens from Start a form at a later step', async (status, button) => {
    const fmlaSelf = formTemplateFromRow({
      key: 'fmla_self', version: 1, label_en: 'FMLA my own health', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
      field_schema: { steps: [
        { title: 'Leave', fields: [{ key: 'reason', type: 'text', label: 'Leave needed', required: true }] },
        { title: 'Condition', fields: [{ key: 'care', type: 'text', label: 'Care needed', required: true }] },
      ] },
    }) as FormTemplate;
    port.templates.mockResolvedValue([fmlaSelf]);
    port.forms.mockResolvedValue([{ ...savedForm('form-self', 'fmla_self', ''), status, step: 1, ...(status === 'returned' ? { reviewNote: 'Add the dates.' } : {}) }]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(screen.container.textContent).not.toContain(GINA_EN);
    await press(getExposed(screen.container, button));
    await settle();
    expect(screen.container.textContent).toContain('Care needed');
    expect(screen.container.textContent).toContain(GINA_EN);
    expect(screen.container.textContent).toContain(HINT_EN);
  });

  // #13317, second pass: a submitted form the steward returns
  // reopens at review; the notice shows there and on each step Back reaches.
  it('shows the full GINA notice at review and on every step Back reaches when a returned FMLA form reopens', async () => {
    const fmlaSelf = formTemplateFromRow({
      key: 'fmla_self', version: 1, label_en: 'FMLA my own health', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
      field_schema: { steps: [
        { title: 'Leave', fields: [{ key: 'reason', type: 'text', label: 'Leave needed', required: true }] },
        { title: 'Condition', fields: [{ key: 'care', type: 'text', label: 'Care needed', required: true }] },
      ] },
    }) as FormTemplate;
    port.templates.mockResolvedValue([fmlaSelf]);
    port.forms.mockResolvedValue([{ ...savedForm('form-self', 'fmla_self', ''), status: 'returned', reviewNote: 'Add the dates.', step: 2 }]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Fix and resubmit FMLA my own health'));
    await settle();
    expect(screen.container.textContent).toContain('Step 3 of 3');
    expect(screen.container.textContent).toContain(GINA_EN);
    await press(getExposed(screen.container, 'Back'));
    await settle();
    expect(screen.container.textContent).toContain('Care needed');
    expect(screen.container.textContent).toContain(GINA_EN);
    await press(getExposed(screen.container, 'Back'));
    await settle();
    expect(screen.container.textContent).toContain('Leave needed');
    expect(screen.container.textContent).toContain(GINA_EN);
  });

  // language, runsDues, the seeded description, the description shown.
  const duesCases: ['en' | 'es', boolean | null, string, string][] = [
    ['en', false, DUES_EN, NO_DUES_EN],
    ['es', false, DUES_ES, NO_DUES_ES],
    ['en', true, DUES_EN, DUES_EN],
    ['en', null, DUES_EN, DUES_EN],
    ['es', null, DUES_ES, DUES_ES],
  ];
  it.each(duesCases)('in %s with runsDues %s, the service request reads its matching description', async (language, runsDues, seeded, shown) => {
    port.app = { ...port.app, memberLanguage: language, duesContext: runsDues === null ? null : { runsDues } };
    port.templates.mockResolvedValue([withBlurb(serviceRequest, seeded)]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const text = screen.container.textContent ?? '';
    expect(text).toContain(shown);
    if (shown !== seeded) expect(text).not.toContain(seeded);
    await press(getExposed(screen.container, language === 'es' ? 'Empezar Service request' : 'Start Service request'));
    await settle();
    expect(screen.container.textContent).toContain(shown);
  });

  it('keeps a description the organization wrote itself in an organization that runs no dues', async () => {
    port.app = { ...port.app, duesContext: { runsDues: false } };
    port.templates.mockResolvedValue([withBlurb(serviceRequest, 'Ask the Westside campaign for anything at all.')]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(screen.container.textContent).toContain('Ask the Westside campaign for anything at all.');
    expect(screen.container.textContent).not.toContain(NO_DUES_EN);
  });
});

// REQ-UG-PER-UNIT-SETTINGS-20261109:
// a member of two units picks the unit before the new-form picker shows that
// unit's forms, and the draft saves for that unit.
describe('live Forms for a worker of two units', () => {
  const units = [{ id: 'north', name: 'North' }, { id: 'south', name: 'South' }];
  const unitContext = (unitId: string | null) => ({ actorId: 'member-a', chapterId: 'chapter-a', organizationId: 'org-a', units, unitId,
    needsChoice: !unitId, canManage: false, effective: unitId ? { workload: [], forms: unitId === 'south' ? ['grievance'] : [], templates: [], capabilities: {} } : null });

  it('asks for the unit first, shows only that unit\'s forms, and saves for it', async () => {
    port.app = { ...port.app, mode: 'authenticated', organizationID: 'org-a' };
    port.templates.mockResolvedValue([grievance, serviceRequest]);
    port.unitLoad.mockImplementation(async (unitId: string | null) => unitContext(unitId));
    port.save.mockResolvedValue({ formID: 'form-9', dataVersion: null, answers: { summary: 'Overtime' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(screen.container.textContent).toContain('Choose the unit for this work to see its forms.');
    expect(screen.container.textContent).not.toContain('Start Issue');
    await press(getExposed(screen.container, 'South'));
    await settle();
    expect(screen.container.textContent).not.toContain('Service request');
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    await type(getExposed(screen.container, 'Summary'), 'Overtime');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ key: 'grievance' }), { summary: 'Overtime' }, 0,
      expect.objectContaining({ unit: { unitId: 'south', actorId: 'member-a', chapterId: 'chapter-a', organizationId: 'org-a' } }));
  });

  it('keeps a new draft on the unit of its first save and stops offering the unit choice (ledger 231)', async () => {
    port.app = { ...port.app, mode: 'authenticated', organizationID: 'org-a' };
    port.templates.mockResolvedValue([grievance]);
    port.unitLoad.mockImplementation(async (unitId: string | null) => ({ ...unitContext(unitId), effective: unitId ? { workload: [], forms: ['grievance'], templates: [], capabilities: {} } : null }));
    port.save.mockResolvedValue({ formID: 'form-7', dataVersion: null, answers: { summary: 'Overtime' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'South'));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    expect(screen.container.textContent).toContain('Choose the unit for this work');
    await type(getExposed(screen.container, 'Summary'), 'Overtime');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    // The saved draft belongs to South now: no unit choice in its editor.
    expect(screen.container.textContent).not.toContain('Choose the unit for this work');
    await type(getExposed(screen.container, 'Summary'), 'Overtime, again');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(port.save).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'grievance' }), { summary: 'Overtime, again' }, 0,
      expect.objectContaining({ formID: 'form-7', unit: { unitId: 'south', actorId: 'member-a', chapterId: 'chapter-a', organizationId: 'org-a' } }));
  });

  it('saves a resumed draft under the unit it was made for, without asking again', async () => {
    port.app = { ...port.app, mode: 'authenticated', organizationID: 'org-a' };
    port.templates.mockResolvedValue([grievance]);
    port.forms.mockResolvedValue([{ ...savedForm('form-n', 'grievance', 'Overtime'), boundUnit: { unitId: 'north' } }]);
    port.unitLoad.mockImplementation(async (unitId: string | null) => unitContext(unitId));
    port.save.mockResolvedValue({ formID: 'form-n', dataVersion: null, answers: { summary: 'Overtime, again' } });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await settle();
    await type(getExposed(screen.container, 'Summary'), 'Overtime, again');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ key: 'grievance' }), { summary: 'Overtime, again' }, 0,
      expect.objectContaining({ formID: 'form-n', unit: { unitId: 'north', actorId: 'member-a', chapterId: 'chapter-a', organizationId: 'org-a' } }));
  });
});

// REQ-UG-NATIVE-FORMS-FULL-PARITY-WITH-THE-WEBSITE-20261113:
// the phone opens the sealed FMLA forms through the sensitive-content path,
// steps through a form to Review & submit, signs it with a drawn signature and
// consent, and submits it; a returned form is signed again and resubmitted.
const CONSENT = 'I intend this drawing to be my signature on this version of the form.';
const STROKES = [[{ x: 100, y: 100 }, { x: 300, y: 200 }]];
const disabled = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
//: a held signature button names what is missing.
const hint = (element: HTMLElement) => element.getAttribute('aria-description');
const DRAW_FIRST = 'Draw your signature in the box above, then tick the box to confirm it.';
const TICK_FIRST = 'Tick the box above to confirm this drawing is your signature.';
const DRAW_ONLY = 'Draw your signature in the box above.';

async function signHere(container: Element) {
  await press(getExposed(container, 'Draw your signature'));
  await press(getExposed(container, CONSENT));
  await press(getExposed(container, 'Save signature'));
  await settle();
}

// One page holds the list, the editor and every step: each starts at its top,
// and the outcome of a submission is where the person looks.
describe('the Forms page starts each new view at its top', () => {
  it('after opening a form, on every step and after a submission, and never while typing', async () => {
    port.save.mockResolvedValue(saved('form-1'));
    port.sign.mockResolvedValue(undefined);
    port.submit.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    port.scrolls = 0;
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    expect(port.scrolls).toBe(1);
    await type(getExposed(screen.container, 'Summary'), 'Overtime');
    expect(port.scrolls).toBe(1);
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(port.scrolls).toBe(2);
    await signHere(screen.container);
    expect(port.scrolls).toBe(2);
    await press(getExposed(screen.container, 'Submit for committee member review'));
    await settle();
    expect(port.scrolls).toBe(3);
    expect(screen.container.textContent).toContain('Form submitted — in review');
  });
});

describe.each<NativeLanguage>(['en', 'es'])('a form that was sent, in %s', (language: NativeLanguage) => {
  it('can be read by the person who sent it, and a draft offers no such button', async () => {
    port.app = { ...port.app, memberLanguage: language };
    const tr = nativeUiText(language);
    port.forms.mockResolvedValue([{ ...savedForm('form-sent', 'grievance', 'Overtime'), status: 'submitted' }]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, tr('Read the submitted form {form}', { form: 'Issue' })));
    await settle();
    expect(port.reading).toEqual(['form-sent', true]);
    await screen.unmount();
    port.forms.mockResolvedValue([savedForm('form-draft', 'grievance', 'Overtime')]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    expect(screen.container.textContent).not.toContain(tr('Read submitted form'));
  });

  // #15990: the row says that the signature went along, with date, time and zone.
  it('says Signed with date, time and zone, and the typed name, only on a sent form', async () => {
    port.app = { ...port.app, memberLanguage: language };
    const signed = { signed: true, signatureCurrent: true, signedAt: '2026-12-24T12:12:00Z' };
    port.forms.mockResolvedValue([
      { ...savedForm('form-unclear', 'grievance', 'Unclear'), ...signed, status: 'submitted' },
      { ...savedForm('form-typed', 'grievance', 'Typed'), ...signed, status: 'submitted' },
      { ...savedForm('form-unread', 'grievance', 'Unread'), ...signed, status: 'approved' },
      { ...savedForm('form-later', 'grievance', 'Later'), ...signed, status: 'in_review' },
      { ...savedForm('form-back', 'grievance', 'Returned'), ...signed, status: 'returned' },
      { ...savedForm('form-plain', 'grievance', 'No signature'), status: 'submitted' },
    ]);
    port.typedName.mockImplementation(async (formID: string) => {
      if (formID === 'form-unclear') return undefined;
      if (formID === 'form-typed') return 'Hoa Dinh';
      throw new FormActionError('unavailable');
    });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await settle();
    const when = groupMoment('2026-12-24T12:12:00Z', 'America/New_York', language === 'es' ? 'es-US' : 'en-US');
    expect(when).toMatch(/2026.*\d:12.*(?:[A-Z]{3}|GMT)/u);
    const said = language === 'es' ? `Firmado el ${when}` : `Signed ${when}`;
    const text = screen.container.textContent ?? '';
    // The one the server is unclear about, the typed one, the one without an answer, and the one after it.
    expect(text.split(said)).toHaveLength(5);
    expect(text).toContain(language === 'es' ? `${said}. Nombre escrito: «Hoa Dinh».` : `${said}. Typed name: “Hoa Dinh”.`);
    expect(text.split('Hoa Dinh')).toHaveLength(2);
    // Each signature is asked for once. An unclear answer holds up no other form; no answer ends the round.
    expect(port.typedName.mock.calls).toEqual([['form-unclear', 'member-a'], ['form-typed', 'member-a'], ['form-unread', 'member-a']]);
  });

  it('draws a typed name that arrives after the list was read again', async () => {
    type SentForm = NonNullable<Parameters<typeof useTypedSignatureNames>[0]>[number];
    const signedForm = (id: string): SentForm => ({ ...savedForm(id, 'grievance', id), storedAnswers: {}, signed: true, signatureCurrent: true, signedAt: '2026-12-24T12:12:00Z', status: 'submitted' });
    const answer = new Map<string, (name: string | null) => void>();
    port.typedName.mockImplementation((formID: string) => new Promise<string | null>((resolve) => { answer.set(formID, resolve); }));
    const first = signedForm('form-first');
    const Names = ({ forms }: { forms: SentForm[] }) => h('p', null, useTypedSignatureNames(forms, 'member-a')(first) ?? 'no name');
    screen = await render(h(Names, { forms: [first] }));
    await screen.rerender(h(Names, { forms: [signedForm('form-newer'), first] }));
    // The new pass is still busy with the newer form when the first name comes.
    await act(async () => { answer.get('form-first')?.('Hoa Dinh'); });
    expect(screen.container.textContent).toBe('Hoa Dinh');
    await act(async () => { answer.get('form-newer')?.(null); });
    expect(port.typedName).toHaveBeenCalledTimes(2);
  });
});

describe.each<NativeLanguage>(['en', 'es'])('signature save feedback in %s', (language: NativeLanguage) => {
  it.each<'preparation' | 'signature'>(['preparation', 'signature'])('describes a failure during %s without blaming the connection', async (stage: 'preparation' | 'signature') => {
    port.app = { ...port.app, memberLanguage: language };
    const tr = nativeUiText(language);
    const answers = { summary: 'Overtime for the last shift' };
    port.save.mockResolvedValue({ ...saved('form-1'), answers });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, tr('Start {form}', { form: 'Issue' })));
    await type(getExposed(screen.container, 'Summary'), answers.summary);
    await press(getExposed(screen.container, tr('Review & submit')));
    await settle();
    if (stage === 'preparation') port.save.mockRejectedValueOnce(new FormActionError('failed', answers));
    else port.sign.mockRejectedValueOnce(new FormActionError('failed'));

    await press(getExposed(screen.container, tr('Draw your signature')));
    await press(getExposed(screen.container, tr(CONSENT)));
    await press(getExposed(screen.container, tr('Save signature')));
    await settle();

    const expected = {
      en: {
        preparation: 'Your signature was not saved. The form could not be prepared for signing. Try again.',
        signature: 'We couldn’t confirm your signature was saved. Check the form before signing again.',
      },
      es: {
        preparation: 'Tu firma no se guardó. No se pudo preparar el formulario para firmarlo. Vuelve a intentarlo.',
        signature: 'No pudimos confirmar que se guardó tu firma. Revisa el formulario antes de volver a firmar.',
      },
    };
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(expected[language][stage]);
    expect(screen.container.textContent).toContain(answers.summary);
    expect(port.sign).toHaveBeenCalledTimes(stage === 'signature' ? 1 : 0);
    expect(disabled(getExposed(screen.container, tr('Save signature')))).toBe(false);
    expect(disabled(getExposed(screen.container, tr('Submit for committee member review')))).toBe(true);
    expect(port.submit).not.toHaveBeenCalled();
  });
});

describe('live Forms parity with the website', () => {
  it('opens an FMLA form on the phone with the GINA notice and hint before its first step, in English and Spanish', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start FMLA family care'));
    await settle();
    getExposed(screen.container, 'Leave needed');
    expect(screen.container.textContent).toContain(GINA_EN);
    expect(screen.container.textContent).toContain(HINT_EN);
    await screen.unmount();
    port.app = { ...port.app, memberLanguage: 'es' };
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Empezar FMLA family care'));
    await settle();
    expect(screen.container.textContent).toContain(GINA_ES);
    expect(screen.container.textContent).toContain(HINT_ES);
    expect(screen.container.textContent).toContain('Paso 1 de 2');
  });

  it('opens a sealed draft through the sensitive-content path and saves it naming its form and data version', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    port.forms.mockResolvedValue([{ ...savedForm('form-s', 'fmla_family', ''), answers: {}, sealedMarker: true }]);
    port.openAnswers.mockResolvedValue({ answers: { reason: 'Leave in March' }, dataVersion: 'v-2' });
    port.save.mockResolvedValue(saved('form-s', 'v-3'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue FMLA family care'));
    await settle();
    expect(port.openAnswers).toHaveBeenCalledWith(expect.objectContaining({ id: 'form-s', sealedMarker: true }), 'member-a');
    expect((getExposed(screen.container, 'Leave needed') as HTMLInputElement).value).toBe('Leave in March');
    await type(getExposed(screen.container, 'Leave needed'), 'Leave in April');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ key: 'fmla_family' }), { reason: 'Leave in April' }, 0, expect.objectContaining({ ownerID: 'member-a', formID: 'form-s', dataVersion: 'v-2' }));
  });

  it('never opens a sealed form whose answers cannot be read', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    port.forms.mockResolvedValue([{ ...savedForm('form-s', 'fmla_family', ''), answers: {}, sealedMarker: true }]);
    port.openAnswers.mockRejectedValue(new FormActionError('unavailable'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue FMLA family care'));
    await settle();
    expect(screen.container.textContent).toContain('This form’s answers can’t be opened right now.');
    expect(() => getExposed(screen!.container, 'Leave needed')).toThrow();
    expect(port.save).not.toHaveBeenCalled();
  });

  it('saves, then signs with consent, then submits, and Submit waits for a current signature', async () => {
    port.save.mockResolvedValue(saved('form-1'));
    port.sign.mockResolvedValue(undefined);
    port.submit.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await settle();
    await type(getExposed(screen.container, 'Summary'), 'Overtime');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('Summary: Overtime');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
    // Consent is required before the signature can be saved.
    expect(hint(getExposed(screen.container, 'Save signature'))).toBe(DRAW_FIRST);
    // Ticked with a blank pad: only the drawing is missing.
    await press(getExposed(screen.container, CONSENT));
    expect(disabled(getExposed(screen.container, 'Save signature'))).toBe(true);
    expect(hint(getExposed(screen.container, 'Save signature'))).toBe(DRAW_ONLY);
    await press(getExposed(screen.container, CONSENT));
    expect(hint(getExposed(screen.container, 'Save signature'))).toBe(DRAW_FIRST);
    await press(getExposed(screen.container, 'Draw your signature'));
    expect(disabled(getExposed(screen.container, 'Save signature'))).toBe(true);
    expect(hint(getExposed(screen.container, 'Save signature'))).toBe(TICK_FIRST);
    await press(getExposed(screen.container, CONSENT));
    await press(getExposed(screen.container, 'Save signature'));
    await settle();
    expect(port.sign).toHaveBeenCalledWith('grievance', STROKES, true, 'member-a', { saved: { formID: 'form-1', dataVersion: null }, attachmentIDs: [] });
    // Signing saves first even with nothing changed.
    expect(port.save).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain('Filer signature saved');
    // The used pad, its tick and its button are gone.
    for (const used of ['Draw your signature', CONSENT, 'Save signature']) expect(() => getExposed(screen!.container, used)).toThrow();
    await press(getExposed(screen.container, 'Submit for committee member review'));
    await settle();
    expect(port.submit).toHaveBeenCalledWith('grievance', 'member-a', { saved: { formID: 'form-1', dataVersion: null }, attachmentIDs: [] });
    expect(screen.container.textContent).toContain('Form submitted — in review');
    expect(() => getExposed(screen!.container, 'Submit for committee member review')).toThrow();
  });

  it('asks for a fresh signature when the answers change after signing', async () => {
    port.save.mockResolvedValue(saved('form-1'));
    port.sign.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await type(getExposed(screen.container, 'Summary'), 'Overtime');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await signHere(screen.container);
    await press(getExposed(screen.container, 'Back'));
    await type(getExposed(screen.container, 'Summary'), 'Overtime on the 12th');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(screen.container.textContent).toContain('Answers or attachments changed. Draw and save your signature again.');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
  });

  // #12846: the Start a form catalogue tells a returned form from a draft.
  it('offers "Fix and resubmit" for a returned form in the Start a form list, and "Continue your draft" for a draft', async () => {
    port.forms.mockResolvedValue([{ ...savedForm('form-r', 'grievance', 'Overtime'), status: 'returned', reviewNote: 'Add the date.', signed: true }]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    getExposed(screen.container, 'Fix and resubmit Issue');
    expect(screen.container.textContent).not.toContain('Continue your draft');
    await screen.unmount();
    port.forms.mockResolvedValue([savedForm('form-d', 'grievance', 'Overtime')]);
    screen = await render(h(LiveFormsScreen));
    await settle();
    getExposed(screen.container, 'Continue your draft of Issue');
    expect(screen.container.textContent).not.toContain('Fix and resubmit');
  });

  it('shows a returned form’s committee member note, signs it again and resubmits it', async () => {
    port.forms.mockResolvedValue([{ ...savedForm('form-r', 'grievance', 'Overtime'), status: 'returned', reviewNote: 'Add the date.', signed: true }]);
    port.save.mockResolvedValue(saved('form-r'));
    port.sign.mockResolvedValue(undefined);
    port.submit.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await settle();
    expect(screen.container.textContent).toContain('Returned — Add the date.');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(screen.container.textContent).toContain('Answers or attachments changed. Draw and save your signature again.');
    await signHere(screen.container);
    await press(getExposed(screen.container, 'Submit for committee member review'));
    await settle();
    // The signature and the resubmission each save first, naming the returned form.
    expect(port.save).toHaveBeenCalledTimes(2);
    expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ key: 'grievance' }), { summary: 'Overtime' }, 1, expect.objectContaining({ formID: 'form-r' }));
    expect(port.sign).toHaveBeenCalledWith('grievance', STROKES, true, 'member-a', expect.objectContaining({ saved: expect.objectContaining({ formID: 'form-r' }), attachmentIDs: [] }));
    expect(port.submit).toHaveBeenCalledWith('grievance', 'member-a', expect.objectContaining({ saved: expect.objectContaining({ formID: 'form-r' }), attachmentIDs: [] }));
  });

  it('keeps the editor open and says why when the server refuses the submission', async () => {
    port.save.mockResolvedValue(saved('form-1'));
    port.sign.mockResolvedValue(undefined);
    port.submit.mockRejectedValue(new FormActionError('signature-required'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await type(getExposed(screen.container, 'Summary'), 'Overtime');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await signHere(screen.container);
    await press(getExposed(screen.container, 'Submit for committee member review'));
    await settle();
    expect(screen.container.textContent).toContain('Draw and save your signature before submitting.');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
  });
});

// R1: an editor belongs to the member it was opened
// for. When another member signs in it closes, and a save that finishes late
// opens nothing on the new member's screen.
it('closes the editor when another worker signs in, and a late save changes nothing', async () => {
  let finish: (result: { formID: string; dataVersion: string | null }) => void = () => {};
  port.save.mockImplementation(() => new Promise<{ formID: string; dataVersion: string | null }>((resolve) => { finish = resolve; }));
  screen = await render(h(LiveFormsScreen));
  await settle();
  await press(getExposed(screen.container, 'Start Issue'));
  await type(getExposed(screen.container, 'Summary'), 'Worker A’s account of the shift');
  await press(getExposed(screen.container, 'Save'));
  expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ key: 'grievance' }), { summary: 'Worker A’s account of the shift' }, 0, expect.objectContaining({ ownerID: 'member-a' }));
  port.app = { ...port.app, session: { user: { id: 'member-b' } }, dashboard: { member: { id: 'member-b', chapterID: 'chapter-a', language: 'en' } } };
  await screen.rerender(h(LiveFormsScreen));
  await settle();
  expect(() => getExposed(screen!.container, 'Summary')).toThrow();
  await act(async () => { finish(saved('form-a')); await Promise.resolve(); });
  await settle();
  expect(() => getExposed(screen!.container, 'Summary')).toThrow();
  expect(screen.container.textContent).not.toContain('Worker A’s account of the shift');
});

// Gate stage 136 on, round 1.
describe('live Forms review and signing after round 1', () => {
  // A clean sealed draft is still saved, naming the version the
  // editor opened, before it is signed; a refusal (the website changed it)
  // stops the signature.
  it('saves a clean sealed draft against its opened version before signing, and signs nothing when that save is refused', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    port.forms.mockResolvedValue([{ ...savedForm('form-s', 'fmla_family', ''), answers: {}, sealedMarker: true }]);
    port.openAnswers.mockResolvedValue({ answers: { reason: 'Leave in March' }, dataVersion: 'v-2' });
    port.save.mockRejectedValue(new FormActionError('failed'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue FMLA family care'));
    await settle();
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(port.save).not.toHaveBeenCalled();
    await signHere(screen.container);
    expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ key: 'fmla_family' }), { reason: 'Leave in March' }, 1, expect.objectContaining({ formID: 'form-s', dataVersion: 'v-2' }));
    expect(port.sign).not.toHaveBeenCalled();
    expect(screen.container.textContent).toContain('Your signature was not saved.');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
  });

  // The review shows what the save stores, names answers it
  // leaves out, and Submit waits until they are corrected.
  it('reviews the answers the save stores and holds Submit while one does not parse', async () => {
    port.templates.mockResolvedValue([dated]);
    port.save.mockResolvedValue(saved('form-d'));
    port.sign.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Leave dates'));
    await settle();
    await type(getExposed(screen.container, 'Start date'), '01/31/2027');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(screen.container.textContent).not.toContain('Start date: 01/31/2027');
    expect(port.announce).toHaveBeenLastCalledWith('These fields weren’t saved: Start date. Correct the format and save again.');
    expect(haptics.success).not.toHaveBeenCalled();
    expect(screen.container.textContent).toContain('These answers are not in a form that can be saved. Go back and correct them: Start date.');
    expect(screen.container.textContent).toContain('Start date');
    await signHere(screen.container);
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
  });

  // A signature saved here reopens as saved.
  it('reopens a form signed here as signed', async () => {
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    port.forms.mockResolvedValueOnce([savedForm('form-g', 'grievance', 'Overtime')]).mockImplementation(() => new Promise(() => {}));
    port.save.mockResolvedValue(saved('form-g'));
    port.sign.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await signHere(screen.container);
    await press(getExposed(screen.container, 'All forms'));
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(screen.container.textContent).toContain('Filer signature saved');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(false);
  });
});

describe.each<NativeLanguage>(['en', 'es'])('form submission feedback in %s', (language: NativeLanguage) => {
  it.each<'preparation' | 'unconfirmed' | 'read-failed'>(['preparation', 'unconfirmed', 'read-failed'])('shows the right alert for %s', async (outcome: 'preparation' | 'unconfirmed' | 'read-failed') => {
    port.app = { ...port.app, memberLanguage: language };
    const tr = nativeUiText(language);
    const answers = { summary: 'Overtime for the last shift' };
    port.save.mockResolvedValue({ ...saved('form-1'), answers });
    port.sign.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, tr('Start {form}', { form: 'Issue' })));
    await type(getExposed(screen.container, 'Summary'), answers.summary);
    await press(getExposed(screen.container, tr('Review & submit')));
    await settle();
    await press(getExposed(screen.container, tr('Draw your signature')));
    await press(getExposed(screen.container, tr(CONSENT)));
    await press(getExposed(screen.container, tr('Save signature')));
    await settle();

    if (outcome === 'preparation') port.save.mockRejectedValueOnce(new FormActionError('failed', answers));
    else port.submit.mockRejectedValueOnce(new FormActionError('failed'));
    if (outcome === 'read-failed') port.filed.mockRejectedValueOnce(new FormActionError('failed'));
    await press(getExposed(screen.container, tr('Submit for committee member review')));
    await settle();

    const expected = language === 'en'
      ? ['We couldn’t prepare your form for submission. Try again.', 'We couldn’t confirm your form was submitted. Check All forms before trying again.']
      : ['No pudimos preparar tu formulario para enviarlo. Vuelve a intentarlo.', 'No pudimos confirmar que se envió tu formulario. Revisa Todos los formularios antes de volver a intentarlo.'];
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(expected[outcome === 'preparation' ? 0 : 1]);
    expect(screen.container.textContent).toContain(answers.summary);
    expect(port.filed).toHaveBeenCalledWith('form-1', 'member-a');
    expect(port.submit).toHaveBeenCalledTimes(outcome === 'preparation' ? 0 : 1);
    expect(disabled(getExposed(screen.container, tr('Submit for committee member review')))).toBe(false);
  });
});

// Gate stage 138 on, the final.
describe('live Forms after the final', () => {
  // A submission whose reply was lost is read back by its own form id,
  // so a retry closes the editor instead of filing a second copy.
  it('reads a lost submission back and files nothing twice', async () => {
    port.save.mockResolvedValue(saved('form-1'));
    port.sign.mockResolvedValue(undefined);
    port.submit.mockRejectedValue(new FormActionError('failed'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await type(getExposed(screen.container, 'Summary'), 'Overtime');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await signHere(screen.container);
    await press(getExposed(screen.container, 'Submit for committee member review'));
    await settle();
    expect(port.filed).toHaveBeenCalledWith('form-1', 'member-a');
    expect(screen.container.textContent).toContain('We couldn’t confirm your form was submitted.');
    // The retry: the submission had in fact been filed. The bound save refuses
    // to follow it into a new draft, and the read-back closes the editor.
    port.save.mockRejectedValue(new FormActionError('closed'));
    port.filed.mockResolvedValue(true);
    await press(getExposed(screen.container, 'Submit for committee member review'));
    await settle();
    expect(port.submit).toHaveBeenCalledTimes(1);
    // The lost reply may have said that nobody can read it yet, so it claims no review.
    expect(screen.container.textContent).toContain('Your form was submitted.');
    expect(screen.container.textContent).not.toContain('in review');
    expect(() => getExposed(screen!.container, 'Submit for committee member review')).toThrow();
  });

  it('says the form was submitted or replaced when a plain Save finds it closed, and never sends that editor’s save again', async () => {
    port.forms.mockResolvedValue([savedForm('form-1', 'grievance', 'Overtime')]);
    port.save.mockRejectedValue(new FormActionError('closed'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await type(getExposed(screen.container, 'Summary'), 'Overtime on the 12th');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(screen.container.textContent).toContain('This form was already submitted or replaced, so nothing was saved.');
    // form_not_editable is final: another Save sends nothing.
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('This form was already submitted or replaced, so nothing was saved.');
  });

  // The answers of a sealed save with no reply ride on the next save,
  // so it can recognise them as stored; a confirmed save clears them.
  it('carries the answers of an unanswered sealed save into the next one', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    port.forms.mockResolvedValue([{ ...savedForm('form-s', 'fmla_family', ''), answers: {}, sealedMarker: true }]);
    port.openAnswers.mockResolvedValue({ answers: { reason: 'Leave in March' }, dataVersion: 'v-1' });
    port.save.mockRejectedValueOnce(new FormActionError('failed', { reason: 'Leave in April' }));
    port.save.mockResolvedValue(saved('form-s', 'v-3'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue FMLA family care'));
    await settle();
    await type(getExposed(screen.container, 'Leave needed'), 'Leave in April');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    await type(getExposed(screen.container, 'Leave needed'), 'Leave in April and May');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(port.save).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'fmla_family' }), { reason: 'Leave in April and May' }, 0,
      expect.objectContaining({ formID: 'form-s', dataVersion: 'v-1', unconfirmed: [{ reason: 'Leave in April' }] }));
    await type(getExposed(screen.container, 'Leave needed'), 'Leave in April and June');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(port.save).toHaveBeenLastCalledWith(expect.anything(), { reason: 'Leave in April and June' }, 0, expect.objectContaining({ dataVersion: 'v-3', unconfirmed: [] }));
  });

  // A list read started before the signature, answered after it,
  // does not reopen the form unsigned.
  it('keeps a signature saved here when an older list read answers late', async () => {
    let late: (forms: unknown) => void = () => {};
    port.forms.mockResolvedValueOnce([savedForm('form-g', 'grievance', 'Overtime')])
      .mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }))
      .mockImplementation(() => new Promise(() => {}));
    port.save.mockResolvedValue(saved('form-g'));
    port.sign.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await signHere(screen.container);
    await act(async () => { late([savedForm('form-g', 'grievance', 'Overtime')]); await Promise.resolve(); });
    await settle();
    await press(getExposed(screen.container, 'All forms'));
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(screen.container.textContent).toContain('Filer signature saved');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(false);
  });
});

// The signature call signs whatever the form
// holds when it runs (server fix). The phone reads the form back, and
// answers changed on another device are shown for review and signed again
// before Submit.
describe('live Forms signature read-back', () => {
  it('shows answers changed on another device for review and holds Submit until they are signed again', async () => {
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    port.save.mockResolvedValue(saved('form-g'));
    port.sign.mockResolvedValue(undefined);
    port.stored.mockResolvedValue({ answers: { summary: 'Overtime on the 12th' }, dataVersion: null });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await signHere(screen.container);
    await settle();
    expect(port.stored).toHaveBeenCalledWith('grievance', 'form-g', 'member-a');
    expect(screen.container.textContent).toContain('This form was changed on another device. Review the answers below, then sign again.');
    expect(screen.container.textContent).toContain('Summary: Overtime on the 12th');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
    // The pad cleared: the consent is given again for the answers now shown.
    expect(disabled(getExposed(screen.container, 'Save signature'))).toBe(true);
    await signHere(screen.container);
    await settle();
    expect(port.save).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'grievance' }), { summary: 'Overtime on the 12th' }, 1, expect.objectContaining({ formID: 'form-g' }));
    expect(screen.container.textContent).toContain('Filer signature saved');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(false);
  });

  it('treats a sealed form saved again elsewhere with the same answers as changed', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    port.forms.mockResolvedValue([{ ...savedForm('form-s', 'fmla_family', ''), answers: {}, sealedMarker: true }]);
    port.openAnswers.mockResolvedValue({ answers: { reason: 'Leave in March' }, dataVersion: 'v-2' });
    port.save.mockResolvedValue(saved('form-s', 'v-2'));
    port.sign.mockResolvedValue(undefined);
    port.stored.mockResolvedValue({ answers: { reason: 'Leave in March' }, dataVersion: 'v-4' });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue FMLA family care'));
    await settle();
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await signHere(screen.container);
    await settle();
    expect(screen.container.textContent).toContain('This form was changed on another device.');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
  });
});

// A signature covers every confirmed
// attachment and the phone cannot show them yet, so a form with any is signed
// and submitted on the website. A stored earlier save found by a failed
// one becomes the baseline at once.
describe('live Forms after the second final', () => {
  const file = (id: string, confirmed = true) => ({ id, formID: 'form-g', bucketID: 'member-form-files', objectName: `member-a/form-g/${id}`, filename: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 2048, confirmed, createdAt: '2026-11-14T05:00:00Z', scanCurrent: true });
  const CHANGED = 'The attachments changed on another device. Review them below, then sign again.';
  async function openSignedReview(forms = [savedForm('form-g', 'grievance', 'Overtime')]) {
    port.forms.mockResolvedValue(forms);
    port.save.mockResolvedValue(saved('form-g'));
    port.sign.mockResolvedValue(undefined);
    port.submit.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    return screen;
  }

  // Part 2 of: the files are shown in the filing step, the signature
  // covers them, and Submit goes through.
  it('shows the form’s attachments, signs over them and submits', async () => {
    port.files.mockResolvedValue([file('file-1')]);
    await openSignedReview();
    expect(port.files).toHaveBeenCalledWith({ formID: 'form-g', templateKey: 'grievance', ownerID: 'member-a' });
    expect(screen!.container.textContent).toContain('file-1.pdf · 2 KB · Checked');
    await signHere(screen!.container);
    await settle();
    // The signature names the attachment ids the member was shown .
    expect(port.sign).toHaveBeenCalledWith('grievance', STROKES, true, 'member-a', expect.objectContaining({ attachmentIDs: ['file-1'] }));
    expect(disabled(getExposed(screen!.container, 'Submit for committee member review'))).toBe(false);
    await press(getExposed(screen!.container, 'Submit for committee member review'));
    await settle();
    // The submission names the same shown files .
    expect(port.submit).toHaveBeenCalledWith('grievance', 'member-a', expect.objectContaining({ attachmentIDs: ['file-1'] }));
  });

  it('says when no committee member can read the form that was sent, and when the form was not sent for that reason', async () => {
    await openSignedReview();
    await signHere(screen!.container);
    await settle();
    port.submit.mockRejectedValueOnce(new FormActionError('union-left')).mockResolvedValue('2026-12-28T15:00:00Z');
    await press(getExposed(screen!.container, 'Submit for committee member review'));
    await settle();
    expect(screen!.container.textContent).toContain('This form was not submitted. You are not an active member of the union it belongs to');
    await press(getExposed(screen!.container, 'Submit for committee member review'));
    await settle();
    expect(screen!.container.textContent).toMatch(/Your form was received on .*2026.*\. Nobody is assigned to read it yet\. To reach someone now, contact your campaign’s officers/);
    expect(screen!.container.textContent).not.toContain('Form submitted — in review');
  });

  // A file attached on another device after the list was shown is put
  // on screen, and nothing is signed over it unseen.
  it('signs nothing when the attachments changed since they were shown', async () => {
    port.files.mockResolvedValueOnce([]).mockResolvedValue([file('file-1')]);
    await openSignedReview();
    await signHere(screen!.container);
    await settle();
    expect(port.sign).not.toHaveBeenCalled();
    expect(screen!.container.textContent).toContain(CHANGED);
    expect(screen!.container.textContent).toContain('file-1.pdf');
    expect(disabled(getExposed(screen!.container, 'Submit for committee member review'))).toBe(true);
  });

  // One that arrives while the signature is on its way holds Submit.
  it('holds Submit when an attachment arrives while the signature is on its way', async () => {
    port.files.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([file('file-1')]);
    await openSignedReview();
    await signHere(screen!.container);
    await settle();
    expect(port.sign).toHaveBeenCalledTimes(1);
    expect(screen!.container.textContent).toContain(CHANGED);
    expect(disabled(getExposed(screen!.container, 'Submit for committee member review'))).toBe(true);
  });

  it('submits nothing while an upload or its check is unfinished, or when the files changed', async () => {
    port.files.mockResolvedValue([file('file-1', false)]);
    await openSignedReview([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }]);
    expect(screen!.container.textContent).toContain('file-1.pdf · 2 KB · Upload pending');
    expect(disabled(getExposed(screen!.container, 'Submit for committee member review'))).toBe(true);
    await screen!.unmount();
    port.files.mockReset();
    port.files.mockResolvedValueOnce([file('file-1')]).mockResolvedValue([file('file-1'), file('file-2')]);
    await openSignedReview([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }]);
    await press(getExposed(screen!.container, 'Submit for committee member review'));
    await settle();
    expect(port.submit).not.toHaveBeenCalled();
    expect(screen!.container.textContent).toContain(CHANGED);
  });

  it('adds a picked file to the saved form and clears the signature it no longer covers', async () => {
    const picked = { uri: 'file:///picked/a.pdf', filename: 'file-2.pdf', mimeType: 'application/pdf', sizeBytes: 2048, cacheOwned: true };
    port.pick.mockResolvedValue(picked);
    port.addFile.mockResolvedValue(file('file-2'));
    port.files.mockResolvedValueOnce([file('file-1')]).mockResolvedValue([file('file-1'), file('file-2')]);
    await openSignedReview([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }]);
    expect(screen!.container.textContent).toContain('Filer signature saved');
    await press(getExposed(screen!.container, 'Add a file'));
    await settle();
    expect(port.addFile).toHaveBeenCalledWith({ formID: 'form-g', templateKey: 'grievance', ownerID: 'member-a' }, picked, expect.any(Function));
    expect(screen!.container.textContent).toContain('file-2.pdf · 2 KB · Checked');
    expect(screen!.container.textContent).toContain('Answers or attachments changed. Draw and save your signature again.');
    expect(disabled(getExposed(screen!.container, 'Submit for committee member review'))).toBe(true);
  });

  it('adopts a stored earlier save found by a failed one, and keeps a repeated retry once', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    port.forms.mockResolvedValue([{ ...savedForm('form-s', 'fmla_family', ''), answers: {}, sealedMarker: true }]);
    port.openAnswers.mockResolvedValue({ answers: { reason: 'Leave in March' }, dataVersion: 'v-1' });
    port.save.mockRejectedValueOnce(new FormActionError('failed', { reason: 'Leave in April' }))
      .mockRejectedValueOnce(new FormActionError('failed', { reason: 'Leave in May' }, 'v-2'))
      .mockRejectedValueOnce(new FormActionError('failed', { reason: 'Leave in May' }))
      .mockResolvedValue(saved('form-s', 'v-3'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue FMLA family care'));
    await settle();
    await type(getExposed(screen.container, 'Leave needed'), 'Leave in April');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    await type(getExposed(screen.container, 'Leave needed'), 'Leave in May');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    await press(getExposed(screen.container, 'Save'));
    await settle();
    await press(getExposed(screen.container, 'Save'));
    await settle();
    // The April save was found stored at v-2 by the second attempt: v-2 is the
    // baseline from then on, and the May retry is kept once.
    expect(port.save).toHaveBeenLastCalledWith(expect.anything(), { reason: 'Leave in May' }, 0,
      expect.objectContaining({ dataVersion: 'v-2', unconfirmed: [{ reason: 'Leave in May' }] }));
  });
});

//: the server refuses a signature, signing nothing, when the form holds
// other answers than the member reviewed.
it('puts the stored answers up for review when the server refuses a signature over a changed form', async () => {
  port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
  port.save.mockResolvedValue({ formID: 'form-g', dataVersion: null, answers: { summary: 'Overtime' } });
  port.sign.mockRejectedValue(new FormActionError('form-changed'));
  port.stored.mockResolvedValue({ answers: { summary: 'Overtime on the 12th' }, dataVersion: null });
  screen = await render(h(LiveFormsScreen));
  await settle();
  await press(getExposed(screen.container, 'Continue Issue'));
  await press(getExposed(screen.container, 'Review & submit'));
  await settle();
  await signHere(screen.container);
  await settle();
  expect(port.sign).toHaveBeenCalledWith('grievance', STROKES, true, 'member-a', { saved: { formID: 'form-g', dataVersion: null, answers: { summary: 'Overtime' } }, attachmentIDs: [] });
  expect(screen.container.textContent).toContain('This form was changed on another device. Review the answers below, then sign again.');
  expect(screen.container.textContent).toContain('Summary: Overtime on the 12th');
  expect(disabled(getExposed(screen.container, 'Save signature'))).toBe(true);
  expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
});

// A save that changes a signed form's answers
// clears the cached signature too, so reopening before the list refresh
// answers asks for a new signature.
it('reopens a signed form whose answers were changed and saved as needing a new signature', async () => {
  port.forms.mockResolvedValueOnce([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }])
    .mockImplementation(() => new Promise(() => {}));
  port.save.mockResolvedValue(saved('form-g'));
  screen = await render(h(LiveFormsScreen));
  await settle();
  await press(getExposed(screen.container, 'Continue Issue'));
  await type(getExposed(screen.container, 'Summary'), 'Overtime on the 12th');
  await press(getExposed(screen.container, 'Save'));
  await settle();
  await press(getExposed(screen.container, 'All forms'));
  await press(getExposed(screen.container, 'Continue Issue'));
  await press(getExposed(screen.container, 'Review & submit'));
  await settle();
  expect(screen.container.textContent).not.toContain('Filer signature saved');
  expect(screen.container.textContent).toContain('Answers or attachments changed. Draw and save your signature again.');
  expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
});

// The server refuses a submission,
// filing nothing, when the form holds other content than the member reviewed,
// even a version signed again elsewhere.
it('puts the stored answers up for review and holds Submit when the server refuses a submission over a changed form', async () => {
  port.forms.mockResolvedValue([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }]);
  port.save.mockResolvedValue({ formID: 'form-g', dataVersion: null, answers: { summary: 'Overtime' } });
  port.submit.mockRejectedValue(new FormActionError('form-changed'));
  port.stored.mockResolvedValue({ answers: { summary: 'Overtime in February' }, dataVersion: null });
  screen = await render(h(LiveFormsScreen));
  await settle();
  await press(getExposed(screen.container, 'Continue Issue'));
  await press(getExposed(screen.container, 'Review & submit'));
  await settle();
  await press(getExposed(screen.container, 'Submit for committee member review'));
  await settle();
  expect(port.submit).toHaveBeenCalledWith('grievance', 'member-a', { saved: { formID: 'form-g', dataVersion: null, answers: { summary: 'Overtime' } }, attachmentIDs: [] });
  expect(port.filed).not.toHaveBeenCalled();
  expect(screen.container.textContent).toContain('This form was changed on another device. Review the answers below, then sign again.');
  expect(screen.container.textContent).toContain('Summary: Overtime in February');
  expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
  expect(port.submit).toHaveBeenCalledTimes(1);
});

// Part 2 of: alliance grievance co-signers on the phone.
describe('live Forms co-signers', () => {
  const alliance = formTemplateFromRow({
    key: 'alliance_grievance', version: 1, label_en: 'Group workplace issue', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
    field_schema: { steps: [{ title: 'What happened', fields: [{ key: 'summary', type: 'text', label: 'Summary', required: true }] }] },
  }) as FormTemplate;
  const invited = { formID: 'other-1', status: 'invited', summary: 'Unsafe staffing on 4 West', filerName: 'Jordan R.', reviewDigest: 'digest-1', previewUnavailable: false, grievance: null } satisfies CosignRequest;

  it.each<['ios' | 'android', NativeLanguage]>([
    ['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es'],
  ])('does not scroll away from new typing while Submit is pending on %s in %s', async (os, language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    const t = nativeUiText(language);
    port.templates.mockResolvedValue([alliance]);
    port.forms.mockResolvedValue([{ ...savedForm('form-a', 'alliance_grievance', 'Unsafe staffing'), signed: true, signatureCurrent: true }]);
    port.save.mockResolvedValue(saved('form-a'));
    let refuse!: () => void;
    port.submit.mockImplementationOnce(() => new Promise((_, reject) => {
      refuse = () => reject(new FormActionError('union-left'));
    }));
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, t('Continue {form}', { form: 'Group workplace issue' })));
    port.focusedInput = getExposed(container, 'Summary');
    await press(getExposed(container, t('Review & submit')));
    await press(getExposed(container, t('Submit for committee member review')));
    expect(port.submit).toHaveBeenCalledOnce();
    const email = getExposed(container, t('Worker email')) as HTMLInputElement;
    port.focusedInput = email;
    await focusField(email);
    await type(email, 'member@example.org');
    const scrolls = port.scrolls;
    await act(async () => { refuse(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, OUTCOME_LAYOUT_MS + 20)); });
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(language === 'es' ? 'fecha límite' : 'deadline');
    expect(port.announce).toHaveBeenLastCalledWith(alert?.textContent);
    expect(email.value).toBe('member@example.org');
    expect(keyboardReveal.bringIntoView).not.toHaveBeenCalled();
    expect(port.scrolls).toBe(scrolls);
  });

  it.each<['ios' | 'android', NativeLanguage]>([
    ['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es'],
  ])('keeps Send invite and its feedback above the keyboard on %s in %s', async (os, language) => {
    setPlatform(os);
    port.app = { ...port.app, memberLanguage: language };
    const t = nativeUiText(language);
    const label = t('Send invite');
    port.templates.mockResolvedValue([alliance]);
    port.forms.mockResolvedValue([savedForm('form-a', 'alliance_grievance', 'Unsafe staffing')]);
    port.invite.mockRejectedValueOnce(new CosignRefusal('limit'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    const { container } = screen;
    await press(getExposed(container, t('Continue {form}', { form: 'Group workplace issue' })));
    await press(getExposed(container, t('Review & submit')));
    await settle();

    const email = getExposed(container, t('Worker email')) as HTMLInputElement;
    resetKeyboardReveal();
    await focusField(email);
    expect(lastRevealedBlock().contains(getExposed(container, label))).toBe(true);
    await liftLeavesCovered();
    const dock = keyboardActionDock(container);
    expect(dock).not.toBeNull();
    expect(exposedNames(container).filter(name => name === label)).toEqual([label]);
    await type(email, 'not-an-email');
    await press(getExposed(dock!, label));
    expect(dock?.textContent).toContain(t('Enter a valid email address.'));
    expect(port.invite).not.toHaveBeenCalled();

    await type(email, 'kim@example.org');
    await press(getExposed(dock!, label));
    await settle();
    expect(port.invite).toHaveBeenCalledExactlyOnceWith('form-a', 'kim@example.org', 'member-a');
    expect(dock?.textContent).toContain(t('This issue report already has 10 co-signers.'));
    expect(email.value).toBe('kim@example.org');
  });

  it.each([false, true])('keeps a pending invitation read when the page or co-signing refresh fails (page loaded: %s)', async (pageLoaded) => {
    const newest = savedForm('recent', 'grievance', '');
    let finish: (value: Cosigning) => void = () => {};
    const initial = new Promise<Cosigning>((resolve) => { finish = resolve; });
    port.forms.mockResolvedValueOnce({ forms: [newest], earlierCursor: { id: newest.id, updatedAt: newest.updatedAt } });
    port.cosigning.mockReturnValueOnce(initial);
    if (pageLoaded) {
      port.forms.mockResolvedValueOnce({ forms: [savedForm('older', 'grievance', '')], earlierCursor: null });
      port.cosigning.mockRejectedValueOnce(new Error('could not refresh co-signing'));
    } else {
      port.forms.mockRejectedValueOnce(new Error('could not load the older page'));
    }
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Load older forms'));
    await settle();
    finish({ cosigners: {}, requests: [invited] });
    await settle();
    expect(screen.container.textContent).toContain('Jordan R. invited you to co-sign a group workplace issue.');
  });

  it('shows an invitation with only its summary, accepts it with a drawn signature, or declines it', async () => {
    port.templates.mockResolvedValue([alliance]);
    port.cosigning.mockResolvedValue({ cosigners: {}, requests: [invited] });
    port.respond.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await settle();
    expect(port.cosigning).toHaveBeenCalledWith('member-a', new Set());
    expect(screen.container.textContent).toContain('Jordan R. invited you to co-sign a group workplace issue.');
    expect(screen.container.textContent).toContain('Issue: Unsafe staffing on 4 West');
    expect(screen.container.textContent).toContain('You’ll see the full issue report only after you accept.');
    await press(getExposed(screen.container, 'Accept'));
    expect(disabled(getExposed(screen.container, 'Sign and accept'))).toBe(true);
    expect(hint(getExposed(screen.container, 'Sign and accept'))).toBe(DRAW_FIRST);
    // Ticked with a blank pad: only the drawing is missing.
    await press(getExposed(screen.container, 'I intend this drawing to be my signature on this version of the issue report.'));
    expect(disabled(getExposed(screen.container, 'Sign and accept'))).toBe(true);
    expect(hint(getExposed(screen.container, 'Sign and accept'))).toBe(DRAW_ONLY);
    await press(getExposed(screen.container, 'I intend this drawing to be my signature on this version of the issue report.'));
    expect(hint(getExposed(screen.container, 'Sign and accept'))).toBe(DRAW_FIRST);
    await press(getExposed(screen.container, 'Draw your co-signature'));
    expect(hint(getExposed(screen.container, 'Sign and accept'))).toBe(TICK_FIRST);
    await press(getExposed(screen.container, 'I intend this drawing to be my signature on this version of the issue report.'));
    await press(getExposed(screen.container, 'Sign and accept'));
    await settle();
    expect(port.respond).toHaveBeenCalledWith('other-1', true, STROKES, 'member-a', 'digest-1');
    await press(getExposed(screen.container, 'Decline'));
    await settle();
    expect(port.respond).toHaveBeenLastCalledWith('other-1', false, null, 'member-a');
  });

  it('reviews an accepted issue and withdraws the co-signature', async () => {
    port.templates.mockResolvedValue([alliance]);
    port.cosigning.mockResolvedValue({ cosigners: {}, requests: [{ ...invited, status: 'accepted', grievance: { templateKey: 'alliance_grievance', templateVersion: 1, answers: { summary: 'Unsafe staffing, three nights running' } } }] });
    port.withdraw.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await settle();
    expect(screen.container.textContent).toContain('You co-signed Jordan R.’s group workplace issue.');
    await press(getExposed(screen.container, 'Review issue report'));
    expect(screen.container.textContent).toContain('Summary: Unsafe staffing, three nights running');
    await press(getExposed(screen.container, 'Withdraw'));
    await settle();
    expect(port.withdraw).toHaveBeenCalledWith('other-1', 'member-a');
  });

  it('starts a group workplace issue on the phone, lists its co-signers, invites one and warns before an edit', async () => {
    port.templates.mockResolvedValue([alliance]);
    port.forms.mockResolvedValue([savedForm('form-a', 'alliance_grievance', 'Unsafe staffing')]);
    port.cosigning.mockResolvedValue({ cosigners: { 'form-a': [
      { id: 'c1', email: 'lee@example.org', status: 'accepted', invitedAt: '' },
      { id: 'c2', email: 'sam@example.org', status: 'invited', invitedAt: '' },
    ] }, requests: [] });
    port.save.mockResolvedValue(saved('form-a'));
    port.invite.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await settle();
    expect(screen.container.textContent).not.toContain('on the website');
    await press(getExposed(screen.container, 'Continue Group workplace issue'));
    expect(screen.container.textContent).toContain('1 co-signed this issue report as written.');
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(screen.container.textContent).toContain('lee@example.org · Accepted');
    expect(screen.container.textContent).toContain('sam@example.org · Invited');
    await type(getExposed(screen.container, 'Worker email'), 'not-an-email');
    await press(getExposed(screen.container, 'Send invite'));
    expect(screen.container.textContent).toContain('Enter a valid email address.');
    expect(port.invite).not.toHaveBeenCalled();
    await type(getExposed(screen.container, 'Worker email'), 'Kim@Example.org');
    await press(getExposed(screen.container, 'Send invite'));
    await settle();
    expect(port.invite).toHaveBeenCalledWith('form-a', 'Kim@Example.org', 'member-a');
  });
});

// Part 2 of: an approved form's official filing copy, as the website
// offers it.
it('shares an approved form’s filing copy in the worker’s language', async () => {
  port.forms.mockResolvedValue([{ ...savedForm('form-ok', 'grievance', 'Overtime'), status: 'approved' }]);
  port.filing.mockResolvedValue(undefined);
  screen = await render(h(LiveFormsScreen));
  await settle();
  expect(() => getExposed(screen!.container, 'Continue Issue')).toThrow();
  await press(getExposed(screen.container, 'Download the filing copy of Issue'));
  await settle();
  expect(port.filing).toHaveBeenCalledWith('form-ok', 'member-a', 'en');
  const { FormFileError } = await import('../services/formFiles');
  port.filing.mockRejectedValue(new FormFileError('unavailable'));
  await press(getExposed(screen.container, 'Download the filing copy of Issue'));
  await settle();
  expect(screen.container.textContent).toContain('Could not prepare the filing copy. Try again.');
});

//  device run, ruled for  part 2.
describe('live Forms when another session changed the form', () => {
  const CHANGED = 'This form was changed on another device. Review the answers below, then sign again.';

  // Ruling item 1: the versioned save before Submit was refused because the
  // website saved a newer version. The stored form goes on screen, Submit is
  // off, nothing is sent again, and the member is not told to check the
  // connection.
  it('shows the stored sealed form and holds Submit when the save before Submit is refused as changed', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    port.forms.mockResolvedValue([{ ...savedForm('form-s', 'fmla_family', ''), answers: {}, sealedMarker: true, signed: true, signatureCurrent: true }]);
    port.openAnswers.mockResolvedValue({ answers: { reason: 'Leave until January 29' }, dataVersion: 'v-4' });
    port.save.mockRejectedValue(new FormActionError('form-changed'));
    port.stored.mockResolvedValue({ answers: { reason: 'Leave until February 12' }, dataVersion: 'v-5' });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue FMLA family care'));
    await settle();
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await press(getExposed(screen.container, 'Submit for committee member review'));
    await settle();
    expect(port.submit).not.toHaveBeenCalled();
    expect(port.filed).not.toHaveBeenCalled();
    expect(screen.container.textContent).toContain(CHANGED);
    expect(screen.container.textContent).not.toContain('Check your connection');
    expect(screen.container.textContent).toContain('Leave needed: Leave until February 12');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
    expect(port.save).toHaveBeenCalledTimes(1);
  });

  // A refused signature whose recovery read also fails
  // keeps no current signature, so Submit stays off.
  it('holds Submit when a signature is refused as changed and the stored form cannot be read', async () => {
    port.forms.mockResolvedValue([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }]);
    port.save.mockResolvedValue({ formID: 'form-g', dataVersion: null, answers: { summary: 'Overtime' } });
    port.sign.mockRejectedValue(new FormActionError('form-changed'));
    port.stored.mockRejectedValue(new FormActionError('unavailable'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(false);
    // A saved signature puts the pad away until another one is asked for.
    expect(() => getExposed(screen!.container, 'Draw your signature')).toThrow();
    await press(getExposed(screen.container, 'Draw a new signature'));
    await signHere(screen.container);
    await settle();
    expect(screen.container.textContent).toContain(CHANGED);
    expect(screen.container.textContent).not.toContain('Filer signature saved');
    expect(disabled(getExposed(screen.container, 'Submit for committee member review'))).toBe(true);
  });

  it('shows the stored form when a plain Save is refused as changed', async () => {
    port.templates.mockResolvedValue([fmlaFamily]);
    port.forms.mockResolvedValue([{ ...savedForm('form-s', 'fmla_family', ''), answers: {}, sealedMarker: true }]);
    port.openAnswers.mockResolvedValue({ answers: { reason: 'Leave until January 29' }, dataVersion: 'v-4' });
    port.save.mockRejectedValue(new FormActionError('form-changed'));
    port.stored.mockResolvedValue({ answers: { reason: 'Leave until February 12' }, dataVersion: 'v-5' });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue FMLA family care'));
    await settle();
    await type(getExposed(screen.container, 'Leave needed'), 'Leave until January 30');
    await press(getExposed(screen.container, 'Save'));
    await settle();
    expect(screen.container.textContent).toContain(CHANGED);
    expect((getExposed(screen.container, 'Leave needed') as HTMLInputElement).value).toBe('Leave until February 12');
  });
});

// A confirmed file whose safety verdict
// lapsed is offered Re-check, after a stale open or when the list says so,
// and Submit waits for it.
describe('live Forms attachment re-check', () => {
  const file = (fields: Record<string, unknown> = {}) => ({ id: 'file-1', formID: 'form-g', bucketID: 'member-form-files', objectName: 'member-a/form-g/file-1', filename: 'provider.pdf', mimeType: 'application/pdf', sizeBytes: 2048, confirmed: true, createdAt: '', scanCurrent: true, ...fields });
  async function openReview() {
    port.forms.mockResolvedValue([{ ...savedForm('form-g', 'grievance', 'Overtime'), signed: true, signatureCurrent: true }]);
    port.save.mockResolvedValue(saved('form-g'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
  }

  it('offers Re-check after an open finds the safety check lapsed, and runs it', async () => {
    port.files.mockResolvedValue([file()]);
    const { FormFileError } = await import('../services/formFiles');
    port.openFile.mockRejectedValue(new FormFileError('stale'));
    port.recheck.mockResolvedValue(undefined);
    await openReview();
    expect(() => getExposed(screen!.container, 'Re-check provider.pdf')).toThrow();
    await press(getExposed(screen!.container, 'Open provider.pdf'));
    await settle();
    expect(screen!.container.textContent).toContain('This file needs a fresh safety check before it can open.');
    await press(getExposed(screen!.container, 'Re-check provider.pdf'));
    await settle();
    expect(port.recheck).toHaveBeenCalledWith({ formID: 'form-g', templateKey: 'grievance', ownerID: 'member-a' }, 'file-1');
    expect(() => getExposed(screen!.container, 'Re-check provider.pdf')).toThrow();
  });

  it('marks a file whose check lapsed, offers Re-check and holds Submit until it is current', async () => {
    port.files.mockResolvedValue([file({ scanCurrent: false })]);
    await openReview();
    expect(screen!.container.textContent).toContain('provider.pdf · 2 KB · Needs a fresh safety check');
    getExposed(screen!.container, 'Re-check provider.pdf');
    expect(disabled(getExposed(screen!.container, 'Submit for committee member review'))).toBe(true);
  });
});

// An approved grievance takes no withdrawal, and a
// refusal is worded as one.
describe('live Forms co-signers after the final', () => {
  const alliance = formTemplateFromRow({
    key: 'alliance_grievance', version: 1, label_en: 'Group workplace issue', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
    field_schema: { steps: [{ title: 'What happened', fields: [{ key: 'summary', type: 'text', label: 'Summary', required: true }] }] },
  }) as FormTemplate;
  const accepted = (status: string) => ({ formID: 'other-1', status: 'accepted', summary: 'Unsafe staffing on 4 West', filerName: 'Jordan R.', grievance: { templateKey: 'alliance_grievance', templateVersion: 1, answers: { summary: 'Unsafe staffing' }, status } });

  it('offers no Withdraw on an approved issue and says why', async () => {
    port.templates.mockResolvedValue([alliance]);
    port.cosigning.mockResolvedValue({ cosigners: {}, requests: [accepted('approved')] });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await settle();
    expect(screen.container.textContent).toContain('You co-signed Jordan R.’s group workplace issue.');
    expect(() => getExposed(screen!.container, 'Withdraw')).toThrow();
    expect(screen.container.textContent).toContain('This issue was approved, so your co-signature can no longer be withdrawn.');
  });

  it('words a refused withdrawal or answer as the server’s answer and reads the list again', async () => {
    const { CosignRefusal } = await import('../services/formCosigners');
    port.templates.mockResolvedValue([alliance]);
    port.cosigning.mockResolvedValue({ cosigners: {}, requests: [accepted('submitted'), { formID: 'other-2', status: 'invited', summary: 'Heat in the garage', filerName: 'Sam P.', grievance: null }] });
    port.withdraw.mockRejectedValue(new CosignRefusal('not-withdrawable'));
    port.respond.mockRejectedValue(new CosignRefusal('not-open'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await settle();
    const reads = port.cosigning.mock.calls.length;
    await press(getExposed(screen.container, 'Withdraw'));
    await settle();
    expect(screen.container.textContent).toContain('This co-signature can no longer be withdrawn, so nothing changed.');
    expect(screen.container.textContent).not.toContain('Check your connection');
    await press(getExposed(screen.container, 'Decline'));
    await settle();
    expect(screen.container.textContent).toContain('This invitation is no longer open, so nothing changed.');
    expect(port.cosigning.mock.calls.length).toBeGreaterThan(reads);
  });

  it.each<[NativeLanguage, 'Decline' | 'Withdraw', string]>([
    ['en', 'Decline', 'We couldn’t confirm your co-sign answer. Reopen Forms to check it before trying again.'],
    ['es', 'Decline', 'No pudimos confirmar tu respuesta a la solicitud de cofirma. Vuelve a abrir Formularios para comprobarla antes de intentarlo de nuevo.'],
    ['en', 'Withdraw', 'We couldn’t confirm that your co-signature was withdrawn. Reopen Forms to check before trying again.'],
    ['es', 'Withdraw', 'No pudimos confirmar que se retiró tu cofirma. Vuelve a abrir Formularios para comprobarlo antes de intentarlo de nuevo.'],
  ])('explains the unconfirmed %s outcome beside %s', async (language, action, expected) => {
    port.app = { ...port.app, memberLanguage: language };
    const preview = { reviewDigest: null, previewUnavailable: false };
    const requests: CosignRequest[] = [
      { ...preview, ...accepted('submitted'), status: 'accepted' },
      { ...preview, formID: 'other-2', status: 'invited', summary: 'Heat in the garage', filerName: 'Sam P.', grievance: null },
    ];
    const write = action === 'Withdraw' ? port.withdraw : port.respond;
    write.mockRejectedValueOnce(new TypeError('Network request failed'));
    const onChanged = vi.fn();
    screen = await render(h(LiveCosignRequests, { requests, templateFor: () => null, ownerID: 'member-a', drawingChange: () => {}, onChanged }));
    const button = getExposed(screen.container, nativeUiText(language)(action));

    await press(button);
    await settle();
    const alert = screen.container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(expected);
    expect(alert?.parentElement?.contains(button)).toBe(true);
    expect(port.announce.mock.calls.map((call: unknown[]) => call[0])).toEqual([expected]);
    expect(write).toHaveBeenCalledOnce();
    expect(onChanged).not.toHaveBeenCalled();
  });

  async function sendInvite(language: NativeLanguage, error: Error) {
    port.app = { ...port.app, memberLanguage: language };
    port.templates.mockResolvedValue([alliance]);
    port.forms.mockResolvedValue([savedForm('form-a', 'alliance_grievance', 'Unsafe staffing')]);
    port.cosigning.mockResolvedValue({ cosigners: { 'form-a': [] }, requests: [] });
    port.save.mockResolvedValue(saved('form-a'));
    port.invite.mockRejectedValueOnce(error);
    screen = await render(h(LiveFormsScreen));
    await settle();
    const es = language === 'es';
    await press(getExposed(screen.container, es ? 'Continuar Group workplace issue' : 'Continue Group workplace issue'));
    await press(getExposed(screen.container, es ? 'Revisar y enviar' : 'Review & submit'));
    await settle();
    const input = getExposed(screen.container, es ? 'Correo del trabajador' : 'Worker email') as HTMLInputElement;
    await type(input, 'kim@example.org');
    await press(getExposed(screen.container, es ? 'Enviar invitación' : 'Send invite'));
    await settle();
    return { container: screen.container, input };
  }

  it('words a refused invitation by its reason', async () => {
    const { CosignRefusal } = await import('../services/formCosigners');
    const { container } = await sendInvite('en', new CosignRefusal('limit'));
    expect(container.textContent).toContain('This issue report already has 10 co-signers.');
    expect(container.textContent).not.toContain('Check your connection');
  });

  it.each<[NativeLanguage, CosignInviteSignInError['reason'], string]>([
    ['en', 'not-sent', 'We couldn’t verify your sign-in on this device. The co-sign invitation wasn’t sent. Try again.'],
    ['es', 'not-sent', 'No pudimos verificar tu sesión en este dispositivo. No se envió la invitación para cofirmar. Inténtalo de nuevo.'],
    ['en', 'sign-in', 'The service couldn’t verify your sign-in. Sign in again to send the co-sign invitation.'],
    ['es', 'sign-in', 'El servicio no pudo verificar tu sesión. Vuelve a iniciar sesión para enviar la invitación para cofirmar.'],
  ])('explains the %s co-sign invitation result for %s and keeps the address', async (language, reason, message) => {
    const { container, input } = await sendInvite(language, new CosignInviteSignInError(reason));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(input.value).toBe('kim@example.org');
    expect(port.invite).toHaveBeenCalledOnce();
  });

  it.each<[NativeLanguage, Error, string]>([
    ['en', new FormActionError('failed'), 'We couldn’t confirm that the co-sign invitation was sent. Reopen Forms to check the co-signer list before trying again.'],
    ['es', new Error('Reply lost'), 'No pudimos confirmar si se envió la invitación para cofirmar. Vuelve a abrir Formularios y revisa la lista de cofirmantes antes de intentarlo de nuevo.'],
    ['en', new FormActionError('session-changed'), 'We couldn’t confirm that the co-sign invitation was sent. Reopen Forms to check the co-signer list before trying again.'],
  ])('reports an unconfirmed co-sign invitation and keeps the address (%s)', async (language, error, message) => {
    const { container, input } = await sendInvite(language, error);
    expect(container.textContent).toContain(message);
    expect(input.value).toBe('kim@example.org');
    expect(port.invite).toHaveBeenCalledTimes(1);
  });
});

it('words a failed removal as a removal, not as a file that was not attached', async () => {
  const { FormFileError } = await import('../services/formFiles');
  port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
  port.save.mockResolvedValue(saved('form-g'));
  port.files.mockResolvedValue([{ id: 'file-1', formID: 'form-g', bucketID: 'b', objectName: 'o', filename: 'provider.pdf', mimeType: 'application/pdf', sizeBytes: 2048, confirmed: true, createdAt: '', scanCurrent: true }]);
  port.removeFile.mockRejectedValue(new FormFileError('failed'));
  screen = await render(h(LiveFormsScreen));
  await settle();
  await press(getExposed(screen.container, 'Continue Issue'));
  await press(getExposed(screen.container, 'Review & submit'));
  await settle();
  await press(getExposed(screen.container, 'Remove provider.pdf'));
  await settle();
  expect(screen.container.textContent).toContain('The file was not removed. Nothing changed; try again.');
  expect(screen.container.textContent).not.toContain('The file was not attached.');
});

// REQ-UNIONGROUND-ARCHIVED-FORM-FILE-DELETE-FOR-GOOD-20261208 (#13116): the
// form's archived files offer Delete for good behind the platform's
// destructive confirmation, and the 60-file bound points to them.
describe('Delete for good in a form\u2019s archived files', () => {
  const ARCHIVED = { id: 'archived-1', filename: 'old-proof.pdf', sizeBytes: 4096 };
  async function openArchive(language: 'en' | 'es' = 'en') {
    const es = language === 'es';
    port.app = { ...port.app, memberLanguage: language };
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    port.save.mockResolvedValue(saved('form-g'));
    port.listArchived.mockResolvedValue({ files: [ARCHIVED], nextCursor: null });
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, es ? 'Continuar Issue' : 'Continue Issue'));
    await press(getExposed(screen.container, es ? 'Revisar y enviar' : 'Review & submit'));
    await settle();
    await press(getExposed(screen.container, nativeUiText(language)('Archived files')));
    await settle();
  }
  // The platform dialog's destructive button, as Alert.alert received it.
  function confirmation() {
    const [title, message, buttons] = port.alert.mock.calls.at(-1) ?? [];
    return { title, message, confirm: buttons?.find((button) => button.style === 'destructive'), cancel: buttons?.find((button) => button.style === 'cancel') };
  }

  it('asks first, says the file cannot be restored, then deletes it and drops it from the list', async () => {
    port.deleteArchived.mockResolvedValue(undefined);
    await openArchive();
    expect(screen?.container.textContent).toContain('old-proof.pdf');
    await press(getExposed(screen!.container, 'Delete old-proof.pdf for good'));
    expect(port.deleteArchived).not.toHaveBeenCalled();
    const asked = confirmation();
    expect(asked.title).toBe('Delete old-proof.pdf for good?');
    expect(asked.message).toBe('It cannot be restored afterwards.');
    await act(async () => { asked.confirm?.onPress?.(); });
    await settle();
    expect(port.deleteArchived).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ formID: 'form-g' }), 'archived-1');
    expect(screen?.container.textContent).not.toContain('old-proof.pdf');
    expect(screen?.container.textContent).toContain('File deleted for good.');
  });

  it('deletes nothing when the worker cancels', async () => {
    await openArchive();
    await press(getExposed(screen!.container, 'Delete old-proof.pdf for good'));
    await act(async () => { confirmation().cancel?.onPress?.(); });
    await settle();
    expect(port.deleteArchived).not.toHaveBeenCalled();
    expect(screen?.container.textContent).toContain('old-proof.pdf');
  });

  it('keeps a file whose deletion failed and says it is still archived, in Spanish', async () => {
    const { FormFileError } = await import('../services/formFiles');
    port.deleteArchived.mockRejectedValue(new FormFileError('failed'));
    await openArchive('es');
    await press(getExposed(screen!.container, 'Eliminar old-proof.pdf definitivamente'));
    const asked = confirmation();
    expect(asked.title).toBe('¿Eliminar old-proof.pdf definitivamente?');
    expect(asked.message).toBe('No se podrá restaurar después.');
    await act(async () => { asked.confirm?.onPress?.(); });
    await settle();
    expect(screen?.container.textContent).toContain('No se pudo eliminar el archivo. Sigue archivado. Inténtalo de nuevo.');
    expect(screen?.container.textContent).toContain('old-proof.pdf');
    expect(getExposed(screen!.container, 'Eliminar old-proof.pdf definitivamente')).toBeTruthy();
  });

  // Ledger 1475 (b): a deletion recorded but not finished holds Restore, says
  // why, and a second Delete for good finishes it.
  it('says a started deletion did not finish, holds Restore with its reason, and finishes on a retry, in Spanish', async () => {
    const { FormFileError } = await import('../services/formFiles');
    port.deleteArchived.mockRejectedValueOnce(new FormFileError('deletion-pending')).mockResolvedValueOnce(undefined);
    await openArchive('es');
    await press(getExposed(screen!.container, 'Eliminar old-proof.pdf definitivamente'));
    await act(async () => { confirmation().confirm?.onPress?.(); });
    await settle();
    expect(screen?.container.textContent).toContain('La eliminación del archivo empezó pero no terminó, así que ya no se puede restaurar. Pulsa Eliminar definitivamente otra vez para terminarla.');
    expect(getExposed(screen!.container, 'Restaurar old-proof.pdf').getAttribute('aria-disabled')).toBe('true');
    // A press on the held Restore says why, and restores nothing.
    await press(getExposed(screen!.container, 'Restaurar old-proof.pdf'));
    expect(screen?.container.textContent).toContain('Se empezó a eliminar este archivo, así que no se puede restaurar. Pulsa Eliminar definitivamente para terminar.');
    expect(screen?.container.textContent).toContain('old-proof.pdf');
    await press(getExposed(screen!.container, 'Eliminar old-proof.pdf definitivamente'));
    await act(async () => { confirmation().confirm?.onPress?.(); });
    await settle();
    expect(port.deleteArchived).toHaveBeenCalledTimes(2);
    expect(screen?.container.textContent).not.toContain('old-proof.pdf');
  });

  // Ledger 1475 (d): Delete for good is the destructive kind of button system B.
  it('draws Delete for good as the destructive button', async () => {
    await openArchive();
    expect(getExposed(screen!.container, 'Delete old-proof.pdf for good')).toBeTruthy();
    expect(port.buttonVariants.get('Delete old-proof.pdf for good')).toBe('destructive');
    expect(port.buttonVariants.get('Restore old-proof.pdf')).toBe('secondary');
  });

  it.each<['en' | 'es', string]>([
    ['en', 'Attachment limit reached (max 60 including archived files). Open Archived files below and delete one for good to add another.'],
    ['es', 'Se alcanzó el límite de archivos adjuntos (máximo 60, incluidos los archivados). Abre Archivos archivados más abajo y elimina uno definitivamente para añadir otro.'],
  ])('points a form at its 60-file bound to its archived files (%s)', async (language, line) => {
    const { FormFileError } = await import('../services/formFiles');
    const es = language === 'es';
    port.app = { ...port.app, memberLanguage: language };
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    port.save.mockResolvedValue(saved('form-g'));
    port.pick.mockResolvedValue({ uri: 'file:///proof.pdf', filename: 'proof.pdf', mimeType: 'application/pdf', sizeBytes: 10 });
    port.addFile.mockRejectedValue(new FormFileError('archived-limit'));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, es ? 'Continuar Issue' : 'Continue Issue'));
    await press(getExposed(screen.container, es ? 'Revisar y enviar' : 'Review & submit'));
    await settle();
    await press(getExposed(screen.container, es ? 'Agregar un archivo' : 'Add a file'));
    await settle();
    expect(screen.container.textContent).toContain(line);
  });
});

// BUG-UNIONGROUND-ONE-CATCH-ALL-LINE-FOR-EVERY-REFUSAL-20261122 (#9464, M1-9):
// the limits show before the picker opens, and a refused file names why.
describe('a file the phone refuses', () => {
  async function addRefused(language: 'en' | 'es', message: string) {
    const es = language === 'es';
    port.app = { ...port.app, memberLanguage: language };
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    port.save.mockResolvedValue(saved('form-g'));
    port.pick.mockRejectedValue(Object.assign(new Error(message), { name: 'AttachmentError', code: 'validation' }));
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, es ? 'Continuar Issue' : 'Continue Issue'));
    await press(getExposed(screen.container, es ? 'Revisar y enviar' : 'Review & submit'));
    await settle();
    const limits = screen.container.textContent;
    await press(getExposed(screen.container, es ? 'Agregar un archivo' : 'Add a file'));
    await settle();
    return { limits, text: screen.container.textContent };
  }

  it('states the limits and names a too-large file', async () => {
    const { limits, text } = await addRefused('en', 'Choose a file up to 10 MB that is not empty.');
    expect(limits).toContain('Attach a PDF, JPG/JPEG, PNG, WebP, TXT, CSV, DOCX or XLSX file of up to 10 MiB;');
    expect(text).toContain('Choose a file that has content and is 10 MiB or smaller.');
    expect(text).not.toContain('Nothing was saved; try again.');
  });

  it('names a wrong file type in Spanish', async () => {
    const { limits, text } = await addRefused('es', 'Choose a PDF, image, text, CSV, Word, or Excel file.');
    expect(limits).toContain('Adjunta un archivo PDF, JPG/JPEG, PNG, WebP, TXT, CSV, DOCX o XLSX de hasta 10 MiB');
    expect(text).toContain('no se adjuntó. Elige un archivo PDF, JPG/JPEG, PNG, WebP, TXT, CSV, DOCX o XLSX.');
    expect(text).not.toContain('no se guardó nada');
  });

  // Ledger 728: the line can follow a saved form, so it never says nothing was saved.
  it('keeps the neutral line for an unknown refusal', async () => {
    const { text } = await addRefused('en', 'The selected file could not be copied into protected app storage.');
    expect(text).toContain('The file may not have been attached. If it is not in the list, try again.');
    expect(text).not.toContain('Nothing was saved');
    expect(text).not.toContain('protected app storage');
  });

  it('keeps the neutral line for an unknown refusal in Spanish', async () => {
    const { text } = await addRefused('es', 'The selected file could not be copied into protected app storage.');
    expect(text).toContain('Puede que el archivo no se haya adjuntado. Si no aparece en la lista, inténtalo de nuevo.');
    expect(text).not.toContain('No se guardó nada');
    expect(text).not.toContain('protected app storage');
  });
});

// BUG-UG-NATIVE-FORM-EDITOR-CLOSES-WHEN-THE-MEMBER-RETURNS-FROM-THE-FILE-PICKER-20261114
//: every return to the foreground (after the file picker or a share
// sheet) clears the dashboard while the session is re-checked. The editor
// follows the signed-in session, so it stays open for the same member and
// still closes on sign-out or when another member signs in.
describe('live Forms editor across a return to the foreground', () => {
  async function openEditor() {
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, 'Start Issue'));
    await type(getExposed(screen.container, 'Summary'), 'Overtime on the 12th');
  }

  it('stays open, with what was typed, while the dashboard is empty for a moment for the same worker', async () => {
    await openEditor();
    const signedIn = port.app;
    port.app = { ...signedIn, dashboard: null };
    await screen!.rerender(h(LiveFormsScreen));
    await settle();
    port.app = signedIn;
    await screen!.rerender(h(LiveFormsScreen));
    await settle();
    expect((getExposed(screen!.container, 'Summary') as HTMLInputElement).value).toBe('Overtime on the 12th');
  });

  it('closes on sign-out', async () => {
    await openEditor();
    port.app = { ...port.app, session: null, dashboard: null };
    await screen!.rerender(h(LiveFormsScreen));
    await settle();
    expect(() => getExposed(screen!.container, 'Summary')).toThrow();
    expect(screen!.container.textContent).not.toContain('Overtime on the 12th');
  });

  it('closes when another worker signs in, even before the dashboard has changed', async () => {
    await openEditor();
    port.app = { ...port.app, session: { user: { id: 'member-b' } } };
    await screen!.rerender(h(LiveFormsScreen));
    await settle();
    expect(() => getExposed(screen!.container, 'Summary')).toThrow();
  });
});

//: an accept names the preview the co-signer is reading, and a refusal
// because the filer changed the grievance after it stores and retries nothing.
describe.each<NativeLanguage>(['en', 'es'])('co-signing only the previewed version in %s', (language) => {
  const tr = nativeUiText(language);
  const request = (reviewDigest: string, summary: string): CosignRequest => ({ formID: 'other-1', status: 'invited', summary, filerName: 'Jordan R.', reviewDigest, previewUnavailable: false, grievance: null });
  // What the re-read gives when member_form_cosigners loads but the preview
  // read fails.
  const unloaded: CosignRequest = { formID: 'other-1', status: 'invited', summary: '', filerName: '', reviewDigest: null, previewUnavailable: true, grievance: null };
  const listOf = (requests: CosignRequest[], onChanged: () => void) => h(LiveCosignRequests, { requests, templateFor: () => null, ownerID: 'member-a', drawingChange: () => {}, onChanged });
  async function signFor(rendered: Rendered) {
    await press(getExposed(rendered.container, tr('Draw your co-signature')));
    await press(getExposed(rendered.container, tr('I intend this drawing to be my signature on this version of the issue report.')));
    await press(getExposed(rendered.container, tr('Sign and accept')));
    await settle();
  }

  it('sends the digest of the request on screen when the worker signs, not the one the sheet opened with', async () => {
    port.app = { ...port.app, memberLanguage: language };
    port.respond.mockResolvedValue(undefined);
    const onChanged = vi.fn();
    screen = await render(listOf([request('digest-1', 'Unsafe staffing on 4 West')], onChanged));
    await press(getExposed(screen.container, tr('Accept')));
    await screen.rerender(listOf([request('digest-2', 'Unsafe staffing on 4 West and 5 East')], onChanged));
    await signFor(screen);
    expect(port.respond).toHaveBeenCalledTimes(1);
    expect(port.respond).toHaveBeenCalledWith('other-1', true, STROKES, 'member-a', 'digest-2');
  });

  it('closes the sheet, clears the signature and consent, reads the requests again and says why when the issue changed', async () => {
    port.app = { ...port.app, memberLanguage: language };
    port.respond.mockRejectedValueOnce(new CosignChangedSincePreview());
    const onChanged = vi.fn();
    screen = await render(listOf([request('digest-1', 'Unsafe staffing on 4 West')], onChanged));
    await press(getExposed(screen.container, tr('Accept')));
    await signFor(screen);
    expect(port.respond).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(() => getExposed(screen!.container, tr('Sign and accept'))).toThrow();
    const reason = tr('{name} changed this issue report after you opened the request, so you did not co-sign it. The issue shown now is the current one. Read it again, then accept or decline.', { name: 'Jordan R.' });
    expect(screen.container.textContent).toContain(reason);
    await screen.rerender(listOf([request('digest-2', 'Unsafe staffing on 4 West and 5 East')], onChanged));
    expect(screen.container.textContent).toContain(reason);
    expect(screen.container.textContent).toContain(tr('Issue: {summary}', { summary: 'Unsafe staffing on 4 West and 5 East' }));
    await press(getExposed(screen.container, tr('Accept')));
    expect(disabled(getExposed(screen.container, tr('Sign and accept')))).toBe(true);
    expect(hint(getExposed(screen.container, tr('Sign and accept')))).toBe(language === 'es' ? 'Dibuja tu firma en el recuadro de arriba y luego marca la casilla para confirmarla.' : DRAW_FIRST);
    port.respond.mockResolvedValue(undefined);
    await signFor(screen);
    expect(port.respond).toHaveBeenLastCalledWith('other-1', true, STROKES, 'member-a', 'digest-2');
    expect(screen.container.textContent).not.toContain(reason);
  });

  it('never answers a request whose preview failed to load during the recovery, and offers a retry', async () => {
    port.app = { ...port.app, memberLanguage: language };
    port.respond.mockRejectedValueOnce(new CosignChangedSincePreview());
    const onChanged = vi.fn();
    screen = await render(listOf([request('digest-1', 'Unsafe staffing on 4 West')], onChanged));
    await press(getExposed(screen.container, tr('Accept')));
    await signFor(screen);
    expect(onChanged).toHaveBeenCalledTimes(1);
    await screen.rerender(listOf([unloaded], onChanged));
    expect(screen.container.textContent).toContain(tr('This invitation could not be loaded, so it cannot be answered yet. Try again.'));
    expect(() => getExposed(screen!.container, tr('Accept'))).toThrow();
    expect(() => getExposed(screen!.container, tr('Decline'))).toThrow();
    expect(() => getExposed(screen!.container, tr('Sign and accept'))).toThrow();
    await press(getExposed(screen.container, tr('Try again')));
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(port.respond).toHaveBeenCalledTimes(1);
  });

  it('closes an open sign sheet when the re-read preview did not load', async () => {
    port.app = { ...port.app, memberLanguage: language };
    const onChanged = vi.fn();
    screen = await render(listOf([request('digest-1', 'Unsafe staffing on 4 West')], onChanged));
    await press(getExposed(screen.container, tr('Accept')));
    await screen.rerender(listOf([unloaded], onChanged));
    expect(() => getExposed(screen!.container, tr('Sign and accept'))).toThrow();
    expect(port.respond).not.toHaveBeenCalled();
  });
});

// Ledger 223: attachment lists read
// for one editor never land on another, or over a newer list, across a return
// to the foreground. The route keeps the editor (useKeptFormEditor), as
// FeatureScreen does, so work from the unmounted screen is relayed.
describe('live Forms attachment reads across a return to the foreground (ledger 223)', () => {
  const file = (id: string, formID: string) => ({ id, formID, bucketID: 'member-form-files', objectName: `member-a/${formID}/${id}`, filename: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 2048, confirmed: true, createdAt: '2026-11-14T05:00:00Z', scanCurrent: true });
  // The screen as FeatureScreen renders it, with the editor the route keeps.
  const KeptForms = LiveFormsScreen as (props: { kept: KeptFormEditor<FormEdit, FormOutcome> }) => ReturnType<typeof LiveFormsScreen>;
  function Route({ shown }: { shown: boolean }) {
    const kept = useKeptFormEditor<FormEdit, FormOutcome>('member-a', 'authenticated', 'scope-a');
    return shown ? h(KeptForms, { kept }) : null;
  }
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
  }

  it('never puts a closed form’s late attachment list on the form opened after a resume', async () => {
    port.templates.mockResolvedValue([grievance, serviceRequest]);
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime'), savedForm('form-s', 'service_request', 'Locker')]);
    const late = deferred<ReturnType<typeof file>[]>();
    port.files.mockImplementation(async (target: { formID: string }) => (target.formID === 'form-g' ? late.promise : [file('s-file', 'form-s')]));
    screen = await render(h(Route, { shown: true }));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    // All forms, then the app goes to the background and comes back.
    await press(getExposed(screen.container, 'All forms'));
    await screen.rerender(h(Route, { shown: false }));
    await screen.rerender(h(Route, { shown: true }));
    await settle();
    await press(getExposed(screen.container, 'Continue Service request'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    expect(screen.container.textContent).toContain('s-file.pdf');
    late.resolve([file('g-file', 'form-g')]);
    await settle();
    await settle();
    expect(screen.container.textContent).toContain('s-file.pdf');
    expect(screen.container.textContent).not.toContain('g-file.pdf');
  });

  it('keeps the newer list when the read made for a signature answers after a resume', async () => {
    port.forms.mockResolvedValue([savedForm('form-g', 'grievance', 'Overtime')]);
    port.save.mockResolvedValue(saved('form-g'));
    port.sign.mockReturnValue(new Promise(() => {}));
    const signTime = deferred<ReturnType<typeof file>[]>();
    port.files
      .mockResolvedValueOnce([file('file-1', 'form-g')])
      .mockReturnValueOnce(signTime.promise)
      .mockResolvedValue([file('file-1', 'form-g'), file('file-2', 'form-g')]);
    screen = await render(h(Route, { shown: true }));
    await settle();
    await press(getExposed(screen.container, 'Continue Issue'));
    await press(getExposed(screen.container, 'Review & submit'));
    await settle();
    await signHere(screen.container);
    // Back from the background: the kept editor's list is read again and now
    // holds a file added on another device.
    await screen.rerender(h(Route, { shown: false }));
    await screen.rerender(h(Route, { shown: true }));
    await settle();
    await settle();
    expect(screen.container.textContent).toContain('file-2.pdf');
    signTime.resolve([file('file-1', 'form-g')]);
    await settle();
    await settle();
    expect(screen.container.textContent).toContain('file-2.pdf');
  });
});

// Ledger 224: a sign sheet whose preview became
// unavailable is cleared, so the retry that loads it again starts empty.
describe.each<NativeLanguage>(['en', 'es'])('a co-sign sheet after an unavailable preview in %s (ledger 224)', (language) => {
  const tr = nativeUiText(language);
  const request = (reviewDigest: string, summary: string): CosignRequest => ({ formID: 'other-1', status: 'invited', summary, filerName: 'Jordan R.', reviewDigest, previewUnavailable: false, grievance: null });
  const unloaded: CosignRequest = { formID: 'other-1', status: 'invited', summary: '', filerName: '', reviewDigest: null, previewUnavailable: true, grievance: null };
  const listOf = (requests: CosignRequest[], onChanged: () => void) => h(LiveCosignRequests, { requests, templateFor: () => null, ownerID: 'member-a', drawingChange: () => {}, onChanged });

  it('clears the drawn signature and consent, so a successful retry starts the sheet empty', async () => {
    port.app = { ...port.app, memberLanguage: language };
    const onChanged = vi.fn();
    screen = await render(listOf([request('digest-1', 'Unsafe staffing on 4 West')], onChanged));
    await press(getExposed(screen.container, tr('Accept')));
    await press(getExposed(screen.container, tr('Draw your co-signature')));
    await press(getExposed(screen.container, tr('I intend this drawing to be my signature on this version of the issue report.')));
    expect(disabled(getExposed(screen.container, tr('Sign and accept')))).toBe(false);
    await screen.rerender(listOf([unloaded], onChanged));
    await press(getExposed(screen.container, tr('Try again')));
    await screen.rerender(listOf([request('digest-2', 'Unsafe staffing on 4 West and 5 East')], onChanged));
    // The old signature does not come back beside the new preview.
    expect(() => getExposed(screen!.container, tr('Sign and accept'))).toThrow();
    await press(getExposed(screen.container, tr('Accept')));
    expect(disabled(getExposed(screen.container, tr('Sign and accept')))).toBe(true);
    expect(getExposed(screen.container, tr('I intend this drawing to be my signature on this version of the issue report.')).getAttribute('aria-checked')).not.toBe('true');
    expect(port.respond).not.toHaveBeenCalled();
  });
});


describe.each<[NativeLanguage, string, string, string]>([
  ['en', 'Sep 17, 2026', 'Dec 30, 2011', 'Sep 17, 99'],
  ['es', '17 sept 2026', '30 dic 2011', '17 sept 99'],
])('date answers in the native previews in %s', (language, writtenDate, skippedLocalDay, earlyYear) => {
  const template: FormTemplate = {
    ...grievance,
    steps: [{ title: 'Report', fields: [
      { key: 'shift', type: 'date', label: 'Shift date', required: false, maxLength: null, options: [] },
      { key: 'invalid', type: 'date', label: 'Invalid date', required: false, maxLength: null, options: [] },
      { key: 'timestamp', type: 'date', label: 'Imported date', required: false, maxLength: null, options: [] },
      { key: 'calendarDay', type: 'date', label: 'Calendar day', required: false, maxLength: null, options: [] },
      { key: 'earlyYear', type: 'date', label: 'Early year', required: false, maxLength: null, options: [] },
      { key: 'summary', type: 'text', label: 'Summary', required: false, maxLength: null, options: [] },
    ] }],
  };
  const answers = { shift: '2026-09-17', invalid: '2026-02-30', timestamp: '2026-09-17T00:00:00Z', summary: '2026-09-17',
    calendarDay: '2011-12-30', earlyYear: '0099-09-17',
  };

  beforeEach(() => { port.app = { ...port.app, memberLanguage: language }; });

  it('shows a written date in Review & submit', async () => {
    screen = await render(h(LiveFormFiling, {
      template, answers, missing: [], unsaved: [], attachments: { target: null, files: [], onFiles: () => {} },
      signatureCurrent: false, signatureStale: false, replacing: false, onReplacing: () => {}, busy: false, submitting: false,
      onSign: async () => false, onSubmit: () => {}, onDrawingChange: () => {},
    }));
    expect(screen.container.textContent).toContain(`Shift date: ${writtenDate}`);
    expect(screen.container.textContent).toContain('Invalid date: 2026-02-30');
    expect(screen.container.textContent).toContain('Imported date: 2026-09-17T00:00:00Z');
    expect(screen.container.textContent).toContain(`Calendar day: ${skippedLocalDay}`);
    expect(screen.container.textContent).toContain(`Early year: ${earlyYear}`);
    expect(screen.container.textContent).toContain('Summary: 2026-09-17');
    expect(answers.shift).toBe('2026-09-17');
  });

  it('shows a written date when the co-signer reviews the accepted issue', async () => {
    const request: CosignRequest = {
      formID: 'form-date', status: 'accepted', summary: '', filerName: 'Jordan R.', reviewDigest: null,
      previewUnavailable: false, grievance: { templateKey: template.key, templateVersion: template.version, answers, status: 'submitted' },
    };
    screen = await render(h(LiveCosignRequests, {
      requests: [request], templateFor: () => template, ownerID: 'member-a', drawingChange: () => {}, onChanged: () => {},
    }));
    await press(getExposed(screen.container, nativeUiText(language)('Review issue report')));
    expect(screen.container.textContent).toContain(`Shift date: ${writtenDate}`);
    expect(screen.container.textContent).toContain('Invalid date: 2026-02-30');
    expect(screen.container.textContent).toContain('Imported date: 2026-09-17T00:00:00Z');
    expect(screen.container.textContent).toContain(`Calendar day: ${skippedLocalDay}`);
    expect(screen.container.textContent).toContain(`Early year: ${earlyYear}`);
    expect(screen.container.textContent).toContain('Summary: 2026-09-17');
  });
});

it.each<[NativeLanguage, string, string]>([
  ['en', 'Summary', 'Attachments must load before you can submit.'],
  ['es', 'Resumen', 'Los archivos adjuntos tienen que cargarse antes de que puedas enviar el formulario.'],
])('tells why Submit is disabled in %s without invoking the filing callback', async (language, field, attachmentsReason) => {
  port.app = { ...port.app, memberLanguage: language };
  const t = nativeUiText(language);
  const onSubmit = vi.fn();
  type Props = ComponentProps<typeof LiveFormFiling>;
  const props: Props = {
    template: grievance, answers: {}, missing: [], unsaved: [],
    attachments: { target: null, files: [], onFiles: () => {} },
    signatureCurrent: true, signatureStale: false, replacing: false, onReplacing: () => {}, busy: false, submitting: false,
    onSign: async () => false, onSubmit, onDrawingChange: () => {},
  };
  const pendingFile = {
    id: 'file-1', formID: 'form-g', bucketID: 'member-form-files',
    objectName: 'member-a/form-g/file-1', filename: 'provider.pdf', mimeType: 'application/pdf',
    sizeBytes: 2048, confirmed: true, createdAt: '', scanCurrent: false,
  };
  const states: Array<[Partial<Props>, string]> = [
    [{ unsaved: [field] }, t('These answers are not in a form that can be saved. Go back and correct them: {fields}.', { fields: field })],
    [{ missing: [field] }, t('Still needed before you can submit: {fields}.', { fields: field })],
    [{ attachments: { ...props.attachments, files: null } }, attachmentsReason],
    [{ attachments: { ...props.attachments, files: [pendingFile] } }, t('Wait until every attachment has finished uploading and its safety check, then submit again.')],
    [{ signatureCurrent: false }, t('Draw and save your signature before submitting.')],
    [{ replacing: true }, t('Your new signature is not saved yet. Save it or keep the earlier one before you submit.')],
  ];
  screen = await render(h(LiveFormFiling, props));
  const submit = () => getExposed(screen!.container, t('Submit for committee member review'));
  for (const [blocked, reason] of states) {
    await screen.rerender(h(LiveFormFiling, { ...props, ...blocked }));
    expect(disabled(submit())).toBe(true);
    expect(hint(submit())).toBe(reason);
    await press(submit());
    expect(submit().nextElementSibling?.textContent).toBe(reason);
  }
  expect(onSubmit).not.toHaveBeenCalled();

  await screen.rerender(h(LiveFormFiling, props));
  expect(disabled(submit())).toBe(false);
  expect(hint(submit())).toBeNull();
  await press(submit());
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

// #15949's readers: Submit after Draw a new signature sent the earlier one without a word.
const ALLIANCE = formTemplateFromRow({
  key: 'alliance_grievance', version: 1, label_en: 'Group workplace issue', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
  field_schema: { steps: [{ title: 'What happened', fields: [{ key: 'summary', type: 'text', label: 'Summary', required: true }] }] },
}) as FormTemplate;

describe.each<NativeLanguage>(['en', 'es'])('a new signature over a saved one in %s', (language: NativeLanguage) => {
  const tr = nativeUiText(language);
  const DECIDE = 'Your new signature is not saved yet. Save it or keep the earlier one before you submit.';
  const submitButton = () => getExposed(screen!.container, tr('Submit for committee member review'));
  async function openSigned(key = 'grievance', form = 'Issue') {
    port.app = { ...port.app, memberLanguage: language };
    port.forms.mockResolvedValue([{ ...savedForm('form-g', key, 'Overtime'), signed: true, signatureCurrent: true }]);
    port.save.mockResolvedValue(saved('form-g'));
    port.sign.mockResolvedValue(undefined);
    port.submit.mockResolvedValue(undefined);
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, tr('Continue {form}', { form })));
    await press(getExposed(screen.container, tr('Review & submit')));
    await settle();
    expect(disabled(submitButton())).toBe(false);
    await press(getExposed(screen.container, tr('Draw a new signature')));
  }

  it('holds Submit with the two choices until one is made, also after going back a step', async () => {
    await openSigned();
    const words = screen!.container.textContent ?? '';
    expect(words.indexOf(tr(DECIDE))).toBeGreaterThan(words.indexOf(tr('Filer signature saved')));
    expect(port.announce).toHaveBeenLastCalledWith(tr(DECIDE));
    await press(getExposed(screen!.container, tr('Draw your signature')));
    expect(disabled(submitButton())).toBe(true);
    // Read out with the button by a screen reader, and spoken when it is pressed.
    expect(hint(submitButton())).toBe(tr(DECIDE));
    await press(getExposed(screen!.container, tr('Back')));
    await discardPrompt().discard();
    await press(getExposed(screen!.container, tr('Review & submit')));
    await settle();
    expect(disabled(submitButton())).toBe(true);
    await press(submitButton());
    expect(port.submit).not.toHaveBeenCalled();
  });

  it('sends the new signature once it is saved', async () => {
    await openSigned();
    await press(getExposed(screen!.container, tr('Draw your signature')));
    await press(getExposed(screen!.container, tr(CONSENT)));
    await press(getExposed(screen!.container, tr('Save signature')));
    await settle();
    expect(port.sign).toHaveBeenCalledTimes(1);
    expect(screen!.container.textContent).not.toContain(tr(DECIDE));
    await press(submitButton());
    await settle();
    expect(port.submit).toHaveBeenCalledTimes(1);
  });

  it('says so again when the form is closed and opened', async () => {
    await openSigned();
    await press(getExposed(screen!.container, tr('Draw your signature')));
    await press(getExposed(screen!.container, tr('All forms')));
    await discardPrompt().discard();
    await press(getExposed(screen!.container, tr('Continue {form}', { form: 'Issue' })));
    await press(getExposed(screen!.container, tr('Review & submit')));
    await settle();
    expect(screen!.container.textContent).toContain(tr(DECIDE));
    expect(disabled(submitButton())).toBe(true);
    await press(getExposed(screen!.container, tr('Keep the earlier signature')));
    expect(disabled(submitButton())).toBe(false);
    await press(getExposed(screen!.container, tr('All forms')));
    await press(getExposed(screen!.container, tr('Continue {form}', { form: 'Issue' })));
    await press(getExposed(screen!.container, tr('Review & submit')));
    await settle();
    expect(disabled(submitButton())).toBe(false);
  });

  it('offers no earlier signature once the new one may have replaced it, until a save is confirmed', async () => {
    await openSigned();
    port.sign.mockRejectedValueOnce(new TypeError('Network request failed'));
    const drawAndSave = async () => {
      await press(getExposed(screen!.container, tr('Draw your signature')));
      const tick = getExposed(screen!.container, tr(CONSENT));
      if (tick.getAttribute('aria-checked') !== 'true') await press(tick);
      await press(getExposed(screen!.container, tr('Save signature')));
      await settle();
    };
    await drawAndSave();
    for (const stage of ['in place', 'after closing the form']) {
      expect(() => getExposed(screen!.container, tr('Keep the earlier signature'))).toThrow();
      expect(screen!.container.textContent).not.toContain(tr('Filer signature saved'));
      expect(hint(submitButton())).toBe(tr('Draw and save your signature before submitting.'));
      await press(getExposed(screen!.container, tr('All forms')));
      if (stage === 'in place') await discardPrompt().discard();
      expect(port.alert).toHaveBeenCalledOnce();
      await press(getExposed(screen!.container, tr('Continue {form}', { form: 'Issue' })));
      await press(getExposed(screen!.container, tr('Review & submit')));
      await settle();
    }
    await drawAndSave();
    expect(screen!.container.textContent).toContain(tr('Filer signature saved'));
    expect(disabled(submitButton())).toBe(false);
  });

  // Every return to the app builds the Forms screen again.
  it.each(['only asked for', 'sent without an answer'])('remembers a new signature %s when the page is built again', async (state) => {
    await openSigned();
    if (state === 'sent without an answer') {
      port.sign.mockRejectedValueOnce(new TypeError('Network request failed'));
      await press(getExposed(screen!.container, tr('Draw your signature')));
      await press(getExposed(screen!.container, tr(CONSENT)));
      await press(getExposed(screen!.container, tr('Save signature')));
      await settle();
    }
    await screen!.unmount();
    screen = await render(h(LiveFormsScreen));
    await settle();
    await press(getExposed(screen.container, tr('Continue {form}', { form: 'Issue' })));
    await press(getExposed(screen.container, tr('Review & submit')));
    await settle();
    expect(disabled(submitButton())).toBe(true);
    expect(hint(submitButton())).toBe(tr(state === 'only asked for' ? DECIDE : 'Draw and save your signature before submitting.'));
  });

  it('sends the earlier signature after Keep, and leaves a co-signature alone', async () => {
    port.cosigning.mockResolvedValue({ cosigners: { 'form-g': [{ id: 'cosign-1', email: 'marisol.vega@example.org', status: 'accepted', invitedAt: '2026-12-20T15:00:00Z' }] }, requests: [] });
    port.templates.mockResolvedValue([ALLIANCE]);
    await openSigned('alliance_grievance', 'Group workplace issue');
    expect(screen!.container.textContent).toContain('marisol.vega@example.org');
    await press(getExposed(screen!.container, tr('Draw your signature')));
    expect(disabled(submitButton())).toBe(true);
    await press(getExposed(screen!.container, tr('Keep the earlier signature')));
    expect(() => getExposed(screen!.container, tr('Draw your signature'))).toThrow();
    expect(port.announce).toHaveBeenLastCalledWith(tr('Filer signature saved'));
    expect(disabled(submitButton())).toBe(false);
    await press(submitButton());
    await settle();
    expect(port.sign).not.toHaveBeenCalled();
    expect(port.respond).not.toHaveBeenCalled();
    expect(port.submit).toHaveBeenCalledTimes(1);
  });
});
