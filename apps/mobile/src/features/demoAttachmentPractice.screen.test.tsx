// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import type { AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal } from '../testing/keyboardRevealStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { AttachmentError, FILE_OPENING_REFUSED, FILE_OPENING_UNRECORDED, type AttachmentCandidate, type AttachmentTarget, type AuthorizedAttachment } from '../services/attachments';
import type { FormFile } from '../services/formFiles';
import palette from '../theme/palette.json';

type AttachmentModule = typeof import('../services/attachments');

const port = vi.hoisted(() => ({
  app: {
    mode: 'authenticated', session: { user: { id: 'fixture-member' } },
    authorizedRoles: [], locked: false, privacyCovered: false,
    memberLanguage: 'en', sharedDemoVisit: null as { key: string; practised: string[]; practise: (key: string) => void } | null,
  },
  pick: vi.fn(), scan: vi.fn(), cleanup: vi.fn(), copy: vi.fn(),
  listAttachments: vi.fn(), open: vi.fn(), upload: vi.fn(), reconcile: vi.fn(),
  caseFileRpc: vi.fn(),
  listForm: vi.fn(), addForm: vi.fn(), finishForm: vi.fn(),
  recovery: vi.fn(), reconcileShare: vi.fn(), shareDiscard: vi.fn(), shareBoundaryDiscard: vi.fn(),
  shareAcknowledge: vi.fn(),
  shareRead: vi.fn(), shareTargets: vi.fn(), shareUpload: vi.fn(), shareAllowsReshare: vi.fn(), replace: vi.fn(),
  announce: vi.fn(),
  caseTypes: null as null | { key: string; labelEn: string; labelEs: string; active: boolean }[],
  appStateListeners: new Set<(state: AppStateStatus) => void>(),
}));

vi.mock('react-native', async () => {
  const standIn: typeof import('../testing/keyboardRevealStandIn') = await import('../testing/keyboardRevealStandIn');
  const native = standIn.reactNativeWithRevealBlocks;
  return {
    ...native,
    AppState: {
      ...native.AppState,
      addEventListener: (_event: 'change', listener: (state: AppStateStatus) => void) => {
        port.appStateListeners.add(listener);
        return { remove: () => { port.appStateListeners.delete(listener); } };
      },
    },
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: () => null }));
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', async (original) => {
  const actual: typeof import('../components/ui') = await original();
  return {
    ...(await import('../testing/keyboardRevealStandIn')).uiWithRevealScreen,
    StateMessage: (props: Parameters<typeof actual.StateMessage>[0]) => h('section', null, h(actual.StateMessage, props)),
  };
});
vi.mock('../components/PinnedHeader', () => ({
  PinnedHeaderScreen: ({ children }: { children?: ReactNode }) => h('div', null, children),
  useScreenNameAlreadySpoken: () => ({ duplicate: false }),
}));
vi.mock('../components/Text', async () => {
  const { Text, TextInput } = await import('../testing/reactNativeStandIn');
  return { Text, TextInput };
});
vi.mock('expo-router', () => ({
  Redirect: () => null, Stack: { Screen: () => null }, useFocusEffect: () => {},
  useRouter: () => ({ replace: port.replace }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../lib/config', () => ({ mobileConfig: {} }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.caseFileRpc })) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => port.caseTypes }));
vi.mock('../services/lifecycleDiagnostics', () => ({ recordLifecycleEvent: vi.fn() }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('../lib/announce', () => ({
  queueAccessibilityAnnouncement: port.announce, useAccessibilityAnnouncementQueue: () => port.announce,
}));
vi.mock('../services/attachments', async (original) => {
  const actual = await original<AttachmentModule>();
  return {
    ...actual,
    pickAuthorizedDocument: port.pick, captureAuthorizedScan: port.scan,
    cleanupAttachmentCandidate: port.cleanup, copyStagedAttachmentCandidate: port.copy,
    listAuthorizedAttachments: port.listAttachments, readStagedTextPreview: async () => null,
    openAuthorizedAttachment: port.open, uploadAuthorizedAttachment: port.upload, reconcileAuthorizedAttachmentUpload: port.reconcile,
  };
});
vi.mock('../services/formFiles', () => ({
  FormFileError: class extends Error {},
  listFormFiles: port.listForm, addFormFile: port.addForm, finishFormFile: port.finishForm,
}));
vi.mock('../services/secureShareIntake', () => ({
  getPendingSharedAttachmentUpload: () => null,
  captureSecureShareCleanupBoundary: () => 'local-boundary',
  createShareUploadPresentationGate: () => ({
    setReady: () => {}, waitUntilReady: async () => {}, waitForSettlement: async (work: Promise<unknown>) => work,
  }),
  acknowledgePendingSharedAttachmentUpload: port.shareAcknowledge,
  discardPendingSharedAttachment: port.shareDiscard,
  discardPendingSharedAttachmentCreatedAtOrBefore: port.shareBoundaryDiscard,
  loadAuthorizedShareTargets: port.shareTargets, readPendingSharedAttachment: port.shareRead,
  readPendingSharedAttachmentUploadRecovery: port.recovery,
  reconcilePendingSharedAttachmentUploadRecovery: port.reconcileShare,
  beginPendingSharedAttachmentUpload: port.shareUpload,
  shareUploadAllowsReshare: port.shareAllowsReshare,
  withDistinctGuidance: (message: string, guidance: string) => message.includes(guidance) ? message : `${message} ${guidance}`,
  ShareIntakeError: class extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
}));

import ShareIntakeScreen from '../../app/share-intake';
import { AttachmentPanel } from '../components/AttachmentPanel';
import { ShareIntakeError } from '../services/secureShareIntake';
import { LiveFormAttachments } from './forms/LiveFormAttachments';

const file: AttachmentCandidate = {
  uri: 'file:///fixture/candidate.pdf', filename: 'Fixture.pdf',
  mimeType: 'application/pdf', sizeBytes: 23, cacheOwned: true,
};
const copy: AttachmentCandidate = { ...file, uri: 'file:///fixture/upload-copy.pdf' };
const complete = 'Practice complete. The demo did not keep your file.';
const completeEs = 'Práctica completada. La demostración no guardó tu archivo.';
const form = { formID: 'form-a', ownerID: 'fixture-member', templateKey: 'grievance' };
let screen: Rendered;
let onChanged: () => void;

function demo(language = 'en') {
  const practised: string[] = [];
  port.app.sharedDemoVisit = { key: 'fixture-visit', practised, practise: (key) => practised.push(key) };
  port.app.memberLanguage = language;
}

async function click(name: string | RegExp) {
  await press(getExposed(screen.container, name));
}

function panel(kind: AttachmentTarget['kind']) {
  return h(AttachmentPanel, { target: { kind, id: 'record-a' }, canWrite: true, onChanged });
}

function formFiles(files: FormFile[] = []) {
  return h(LiveFormAttachments, { target: form, files, busy: false, onFiles: () => {} });
}

beforeEach(() => {
  port.caseTypes = null;
  resetKeyboardReveal();
  vi.clearAllMocks();
  port.app.sharedDemoVisit = null;
  port.app.memberLanguage = 'en';
  onChanged = vi.fn();
  port.pick.mockResolvedValue(file);
  port.scan.mockResolvedValue({ status: 'selected', candidate: file });
  port.copy.mockResolvedValue(copy);
  port.cleanup.mockResolvedValue(undefined);
  port.listAttachments.mockResolvedValue([]);
  port.caseFileRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
  port.listForm.mockResolvedValue([]);
  port.recovery.mockResolvedValue(null);
  port.shareRead.mockResolvedValue({ token: 'fixture-share', candidate: file });
  port.shareTargets.mockResolvedValue([{ kind: 'case', id: 'record-a', label: 'GR-1', title: 'Fixture issue', meta: 'Active' }]);
  port.shareDiscard.mockResolvedValue(undefined);
  port.shareBoundaryDiscard.mockResolvedValue(undefined);
  port.shareAcknowledge.mockResolvedValue(true);
  port.shareUpload.mockImplementation(() => { throw new Error('Unexpected fixture writer call'); });
  port.shareAllowsReshare.mockReturnValue(true);
});

afterEach(async () => { await screen?.unmount(); setPlatform('ios'); });

it.each([true, false])('only offers committee member file writes when the hosted database supports them (%s)', async (supported) => {
  port.app.memberLanguage = 'es';
  const t = nativeUiText('es');
  const base: AuthorizedAttachment = {
    id: 'file-own', targetID: 'record-a', bucketID: 'case-files', objectName: 'private',
    filename: 'Mine.pdf', mimeType: 'application/pdf', sizeBytes: 9, createdAt: '2026-12-17T12:00:00Z', uploadedBy: 'fixture-member',
  };
  port.listAttachments.mockResolvedValue([
    base, { ...base, id: 'file-other', filename: 'Member.pdf', uploadedBy: 'other-member' },
    { ...base, id: 'file-unknown', filename: 'Unknown.pdf', uploadedBy: undefined },
  ]);
  if (supported) port.caseFileRpc.mockResolvedValue({ data: true, error: null });
  screen = await render(h(AttachmentPanel, { target: { kind: 'case', id: 'record-a' }, canWrite: true, ownCaseUploadsOnly: true, onChanged }));
  const actions = exposedNames(screen.container);
  expect(actions).toContain(t('Open securely: {filename}', { filename: 'Member.pdf' }));
  expect(actions.includes(t('Choose document'))).toBe(supported);
  expect(actions.includes(t('Archive file: {filename}', { filename: 'Mine.pdf' }))).toBe(supported);
  expect(actions).not.toContain(t('Archive file: {filename}', { filename: 'Member.pdf' }));
  expect(actions).not.toContain(t('Archive file: {filename}', { filename: 'Unknown.pdf' }));
  expect(port.caseFileRpc).toHaveBeenCalledWith('can_write_assigned_steward_case_files', { p_case_id: 'record-a' });
});

// #15959: a member's file opens for staff only after its entry in the member's
// access history. One that could not be written is offered again; a refusal is not.
it.each<'en' | 'es'>(['en', 'es'])('offers an issue file again when its opening could not be recorded, in %s', async (language: 'en' | 'es') => {
  port.app.memberLanguage = language;
  const t = nativeUiText(language);
  const row: AuthorizedAttachment = {
    id: 'file-other', targetID: 'record-a', bucketID: 'case-files', objectName: 'private',
    filename: 'Member.pdf', mimeType: 'application/pdf', sizeBytes: 9, createdAt: '2026-12-17T12:00:00Z', uploadedBy: 'other-member',
  };
  port.listAttachments.mockResolvedValue([row]);
  port.open.mockRejectedValueOnce(new AttachmentError('open', FILE_OPENING_UNRECORDED, { openAgain: true })).mockRejectedValueOnce(new AttachmentError('open', FILE_OPENING_REFUSED));
  screen = await render(h(AttachmentPanel, { target: { kind: 'case', id: 'record-a' }, canWrite: false, onChanged }));
  await click(t('Open securely: {filename}', { filename: 'Member.pdf' }));
  expect(screen.container.textContent).toContain(t(FILE_OPENING_UNRECORDED));
  const again = `${t('Try again')}: Member.pdf`;
  await click(again);
  expect(port.open).toHaveBeenCalledTimes(2);
  expect(port.open.mock.calls.map((call: unknown[]) => call[4])).toEqual([false, false]);
  expect(screen.container.textContent).toContain(t(FILE_OPENING_REFUSED));
  expect(exposedNames(screen.container)).not.toContain(again);
  await screen.rerender(h(AttachmentPanel, { target: { kind: 'case', id: 'record-a' }, canWrite: false, ownCase: true, onChanged }));
  await click(t('Open securely: {filename}', { filename: 'Member.pdf' }));
  expect(port.open.mock.calls[2]?.[4]).toBe(true);
});

// #15531: these reasons arrive as English sentences on an error, so the screen
// looks them up; they used to print in English to a Spanish reader.
it('gives the reason for a failed attachment read and upload in Spanish', async () => {
  port.app.memberLanguage = 'es';
  const t = nativeUiText('es');
  port.listAttachments.mockRejectedValueOnce(new AttachmentError('load', 'The full attachment list could not be verified.'));
  screen = await render(panel('case'));
  expect(screen.container.textContent).toContain('No se pudo verificar la lista completa de archivos adjuntos.');
  await click(t('Choose document'));
  expect(screen.container.textContent).toContain('El archivo adjunto está listo. Revisa el nombre y elige Subir archivo adjunto.');
  port.upload.mockRejectedValueOnce(new AttachmentError('upload', 'The attachment was not uploaded. Nothing was saved; try again.'));
  await click(t('Upload attachment'));
  const reason = 'El archivo adjunto no se subió. No se guardó nada; vuelve a intentarlo.';
  expect(screen.container.textContent).toContain(reason);
  expect(port.announce).toHaveBeenCalledWith(reason);
  expect(screen.container.textContent).not.toMatch(/attachment|upload/i);
});

// #15549: Android prints this title on its file chooser.
it('names the Android file chooser in Spanish', async () => {
  port.app.memberLanguage = 'es';
  port.listAttachments.mockResolvedValue([{
    id: 'file-a', targetID: 'record-a', bucketID: 'case-files', objectName: 'private',
    filename: 'Mine.pdf', mimeType: 'application/pdf', sizeBytes: 9, createdAt: '2026-12-17T12:00:00Z', uploadedBy: 'fixture-member',
  }]);
  screen = await render(panel('case'));
  await click(nativeUiText('es')('Open securely: {filename}', { filename: 'Mine.pdf' }));
  expect(port.open).toHaveBeenCalledExactlyOnceWith({ kind: 'case', id: 'record-a' }, 'file-a', expect.anything(), 'Abrir archivo adjunto autorizado', false);
});

it('gives the reason a shared item did not open in Spanish', async () => {
  port.app.memberLanguage = 'es';
  port.shareRead.mockRejectedValueOnce(new ShareIntakeError('expired', 'That shared item expired. Share it to Union Ground again.'));
  screen = await render(h(ShareIntakeScreen));
  expect(screen.container.textContent).toContain('Ese elemento compartido caducó. Compártelo de nuevo con Union Ground.');
  expect(screen.container.textContent).not.toContain('That shared item');
});

describe.each<'ios' | 'android'>(['ios', 'android'])('shared attachment on %s', (os) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps disposition actions reachable in %s', async (language) => {
    port.app.memberLanguage = language;
    setPlatform(os);
    const t = nativeUiText(language);
    screen = await render(h(ShareIntakeScreen));
    await focusField(getExposed(screen.container, t('Filter authorized attachment destinations')));
    expect(lastRevealedBlock().contains(getExposed(screen.container, t('Upload attachment')))).toBe(true);
    await liftLeavesCovered();
    const dock = keyboardActionDock(screen.container);
    expect(dock).not.toBeNull();
    expect(getExposed(dock!, t('Upload attachment'))).toBeTruthy();
    expect(getExposed(dock!, t('Discard'))).toBeTruthy();
    expect(port.shareUpload).not.toHaveBeenCalled();
  });
});

// #17019: a keyboard passes a greyed button by, so what Upload waits for stands under it with nothing pressed.
const SHARE_READERS: ['ios' | 'android', 'en' | 'es', string][] = [
  ['ios', 'en', 'Choose a destination first.'], ['android', 'en', 'Choose a destination first.'],
  ['ios', 'es', 'Elige primero un destino.'], ['android', 'es', 'Elige primero un destino.'],
];
describe.each<['ios' | 'android', 'en' | 'es', string]>(SHARE_READERS)('why Upload waits (%s, %s)', (os, language, words) => {
  const t = nativeUiText(language);
  const times = () => (screen.container.textContent ?? '').split(words).length - 1;
  const upload = () => getExposed(screen.container, t('Upload attachment'));
  const open = async () => { port.app.memberLanguage = language; setPlatform(os); screen = await render(h(ShareIntakeScreen)); };

  it('asks for a destination until one is chosen, and uploads nothing before that', async () => {
    await open();
    expect(upload().nextElementSibling?.textContent).toBe(words);
    expect(upload().getAttribute('aria-description')).toBe(words);
    await press(upload());
    expect(times()).toBe(1);
    expect(port.shareUpload).not.toHaveBeenCalled();
    await click(/GR-1.*Fixture issue/);
    expect(times()).toBe(0);
    const button = upload();
    await act(async () => { button.click(); button.click(); });
    expect(port.shareUpload).toHaveBeenCalledTimes(1);
  });

  it('keeps Discard beside Upload in the row above the keyboard, with the line over both', async () => {
    await open();
    await focusField(getExposed(screen.container, t('Filter authorized attachment destinations')));
    await liftLeavesCovered();
    const dock = keyboardActionDock(screen.container)!;
    expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')?.textContent).toBe(words);
    expect(getExposed(dock, t('Upload attachment')).nextElementSibling).toBe(getExposed(dock, t('Discard')));
    await press(getExposed(dock, t('Upload attachment')));
    expect(times()).toBe(1);
    await click(/GR-1.*Fixture issue/);
    expect(times()).toBe(0);
    expect(dock.querySelector('[data-testid="keyboard-action-dock-notice"]')).toBeNull();
  });

  it('leaves it to their own words when the filter finds nothing, the list is empty or could not be read', async () => {
    await open();
    expect(times()).toBe(1);
    const filter = getExposed(screen.container, t('Filter authorized attachment destinations'));
    await type(filter, 'zzz');
    expect(screen.container.textContent).toContain(t('No matching destinations'));
    expect(times()).toBe(0);
    await type(filter, '');
    expect(times()).toBe(1);
    await screen.unmount();
    port.shareTargets.mockResolvedValueOnce([]);
    await open();
    expect(screen.container.textContent).toContain(t('No writable destinations'));
    expect(upload().getAttribute('aria-disabled')).toBe('true');
    expect(times()).toBe(0);
    await screen.unmount();
    port.shareTargets.mockRejectedValueOnce(new Error('Fixture destinations unavailable'));
    await open();
    expect(screen.container.textContent).toContain(t('Shared item unavailable'));
    expect(times()).toBe(0);
  });
});

// #9529: a destination's status reads in the member's language, never as stored.
it.each<['en' | 'es', string, string]>([
  ['en', 'Active', 'Status unavailable'],
  ['es', 'Activo', 'Estado no disponible'],
])('shows destination statuses as words in %s', async (language, active, unavailable) => {
  port.app.memberLanguage = language;
  port.shareTargets.mockResolvedValue([
    { kind: 'case', id: 'record-a', label: 'GR-1', title: 'Fixture issue', meta: 'Active' },
    { kind: 'task', id: 'record-b', label: 'HB-2', title: 'Fixture task', meta: 'Status unavailable' },
  ]);
  screen = await render(h(ShareIntakeScreen));
  expect(screen.container.textContent).toContain(active);
  expect(screen.container.textContent).toContain(unavailable);
  await type(getExposed(screen.container, nativeUiText(language)('Filter authorized attachment destinations')), unavailable.slice(0, 6));
  expect(screen.container.textContent).toContain('Fixture task');
  expect(screen.container.textContent).not.toContain('Fixture issue');
});

describe.each<'en' | 'es'>(['en', 'es'])('Share intake registration feedback in %s', (language) => {
  it.each([
    { code: 'upload', markerCleanupPending: false, reason: 'Verify your sign-in before uploading this attachment.',
      spanish: 'Verifica tu inicio de sesión antes de subir este archivo adjunto.' },
    { code: 'remote-cleanup', markerCleanupPending: false, reason: 'The connection was lost before the attachment could upload. Try again.',
      spanish: 'Se perdió la conexión antes de que se pudiera subir el archivo adjunto. Vuelve a intentarlo.' },
    { code: 'remote-cleanup', markerCleanupPending: true, reason: 'Verify your sign-in before uploading this attachment.',
      spanish: 'Verifica tu inicio de sesión antes de subir este archivo adjunto.' },
    { code: 'remote-cleanup', markerCleanupPending: true, reason: undefined, spanish: undefined },
  ] satisfies { code: 'upload' | 'remote-cleanup'; markerCleanupPending: boolean; reason?: string; spanish?: string }[])('shows $code guidance (marker pending: $markerCleanupPending, registration cause: $reason)', async ({ code, markerCleanupPending, reason, spanish }) => {
    port.app.memberLanguage = language;
    const reShareAllowed = code === 'upload';
    port.shareAllowsReshare.mockReturnValue(reShareAllowed);
    const error = Object.assign(new ShareIntakeError(code, 'Fixture registration outcome'), { registrationFailure: reason, markerCleanupPending });
    port.shareUpload.mockReturnValueOnce({
      attachmentID: 'reserved-share-id', target: { kind: 'case', id: 'record-a' },
      settlement: Promise.resolve({ status: 'failed', error }),
    });
    screen = await render(h(ShareIntakeScreen));
    await click(/GR-1.*Fixture issue/);
    await click(nativeUiText(language)('Upload attachment'));

    const copy = {
      en: {
        reshare: 'Share the item to Union Ground again before retrying.',
        check: 'Before sharing the file again, return to the issue or task and check its attachments.',
        marker: 'The file was not attached. This phone could not clear its recovery record. Check recovery again before sharing another copy.',
      },
      es: {
        reshare: 'Vuelve a compartir el archivo con Union Ground antes de intentarlo de nuevo.',
        check: 'Antes de volver a compartir el archivo, regresa al asunto o a la tarea y revisa sus archivos adjuntos.',
        marker: 'El archivo no se adjuntó. Este teléfono no pudo borrar el registro de recuperación. Vuelve a comprobar la recuperación antes de compartir otra copia.',
      },
    }[language];
    const guidance = reShareAllowed ? copy.reshare : markerCleanupPending ? copy.marker : copy.check;
    const message = [language === 'es' ? spanish : reason, guidance].filter(Boolean).join(' ');
    expect(screen.container.textContent).toContain(message);
    expect(port.announce).toHaveBeenCalledWith(expect.stringContaining(message), expect.any(String), expect.any(Function));
    if (markerCleanupPending) getExposed(screen.container, nativeUiText(language)('Check recovery again'));
    expect(port.shareAcknowledge).toHaveBeenCalledTimes(reShareAllowed ? 1 : 0);
    expect(port.shareUpload).toHaveBeenCalledOnce();
  });
});

// #9496: a member's own case, which the share list reads without a server
// title, names its type the organization's way in the language on screen.
it.each([
  ['en', 'Performance evaluation · Fact finding'],
  ['es', 'Evaluación · Fact finding'],
])('names an own issue by the organization type in the share list (%s)', async (language, line) => {
  port.app.memberLanguage = language;
  port.caseTypes = [{ key: 'Evaluation', labelEn: 'Performance evaluation', labelEs: 'Evaluación', active: true }];
  port.shareTargets.mockResolvedValue([{ kind: 'case', id: 'record-b', label: 'GR-2', title: 'Evaluation · Fact finding', meta: 'Active',
    neutralTitle: true, caseType: 'Evaluation', step: 'Fact finding' }]);
  screen = await render(h(ShareIntakeScreen));
  await act(async () => { await Promise.resolve(); });
  expect(screen.container.textContent).toContain(line);
});

describe('Share intake when an upload cannot be confirmed', () => {
  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Upload not confirmed', 'Before sharing the file again, return to the issue or task and check its attachments.', 'Discard'],
    ['es', 'Subida sin confirmar', 'Antes de volver a compartir el archivo, regresa al asunto o a la tarea y revisa sus archivos adjuntos.', 'Descartar'],
  ])('announces the next step and keeps only Discard (%s)', async (language, title, guidance, discard) => {
    port.app.memberLanguage = language;
    const uploadLabel = nativeUiText(language)('Upload attachment');
    port.shareAllowsReshare.mockReturnValue(false);
    port.shareUpload.mockImplementationOnce(() => { throw new Error('Fixture upload status unknown'); });
    screen = await render(h(ShareIntakeScreen));
    await click(/GR-1.*Fixture issue/);
    await click(uploadLabel);

    const notice = Array.from(screen.container.querySelectorAll('section')).find(section => section.textContent === title + guidance);
    expect(notice).toBeDefined(); // StateMessage announces the combined title and body.
    expect(screen.container.textContent).not.toContain('Refresh record before retry');
    expect(screen.container.textContent).not.toContain(uploadLabel);
    expect(port.shareUpload).toHaveBeenCalledTimes(1);
    await click(discard);
    expect(port.shareDiscard).toHaveBeenCalledExactlyOnceWith('fixture-share');
    expect(port.shareUpload).toHaveBeenCalledTimes(1);
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Earlier upload still pending', 'Resolve the earlier upload before sharing another file.', 'Discard'],
    ['es', 'Hay una carga anterior pendiente', 'Resuelve la carga anterior antes de compartir otro archivo.', 'Descartar'],
  ])('points to the earlier upload without exposing its destination (%s)', async (language, title, guidance, discard) => {
    const earlierDestination = 'Different fixture record';
    port.app.memberLanguage = language;
    const uploadLabel = nativeUiText(language)('Upload attachment');
    port.shareAllowsReshare.mockReturnValue(false);
    port.shareUpload.mockImplementationOnce(() => {
      throw new ShareIntakeError('remote-cleanup', `Another shared attachment is still being reconciled at ${earlierDestination}.`);
    });
    screen = await render(h(ShareIntakeScreen));
    await click(/GR-1.*Fixture issue/);
    await click(uploadLabel);

    const notice = Array.from(screen.container.querySelectorAll('section')).find(section => section.textContent === title + guidance);
    expect(notice).toBeDefined();
    expect(screen.container.textContent).not.toContain(earlierDestination);
    expect(screen.container.textContent).not.toContain(uploadLabel);
    await click(discard);
    expect(port.shareDiscard).toHaveBeenCalledExactlyOnceWith('fixture-share');
    expect(port.shareUpload).toHaveBeenCalledTimes(1);
  });
});

it.each([
  ['en', 'This upload expired; upload the file again.', 'This upload expires on'],
  ['es', 'Esta carga caducó; vuelve a subir el archivo.', 'Esta carga caduca el'],
])('shows native Forms cutoff and expiry in %s', async (language, expired, deadline) => {
  port.app.memberLanguage = language;
  const pending: FormFile = {
    id: 'expired-file', formID: form.formID, bucketID: '', objectName: '',
    filename: 'Expired.pdf', mimeType: 'application/pdf', sizeBytes: 23, createdAt: '',
    confirmed: false, scanCurrent: false, uploadExpiresAt: '2000-01-01T00:00:00Z', uploadTimeZone: 'America/Chicago',
  };
  const fresh = { ...pending, id: 'fresh-file', filename: 'Fresh.pdf', uploadExpiresAt: '2099-02-01T00:00:00Z' };
  const files = [pending, fresh];
  port.listForm.mockResolvedValue(files);
  screen = await render(formFiles(files));
  expect(screen.container.textContent).toContain(expired);
  expect(screen.container.textContent).toContain(deadline);
  expect(screen.container.textContent).toContain('CST');
  expect(screen.container.textContent).not.toMatch(/(?:Retry|Reintentar) Expired\.pdf/);
  expect(port.finishForm).not.toHaveBeenCalled();
});

describe('native demo attachment practice', () => {
  it.each([
    { kind: 'case', entry: 'Choose document', language: 'en', notice: complete },
    { kind: 'task', entry: 'Scan document', language: 'es', notice: completeEs },
  ] satisfies { kind: AttachmentTarget['kind']; entry: string; language: string; notice: string }[])(
    'clears a $kind selection without making it evidence', async ({ kind, entry, language, notice }) => {
      demo(language);
      screen = await render(panel(kind));
      await click(language === 'es' ? 'Escanear documento' : entry);
      expect(screen.container.querySelector('input')?.value).toBe('Fixture');
      await click(language === 'es' ? 'Subir archivo adjunto' : 'Upload attachment');

      expect(port.upload).not.toHaveBeenCalled();
      expect(port.copy).not.toHaveBeenCalled();
      expect(port.reconcile).not.toHaveBeenCalled();
      expect(onChanged).not.toHaveBeenCalled();
      expect(port.cleanup).toHaveBeenCalledExactlyOnceWith(file);
      expect(screen.container.textContent).toContain(notice);
      expect(screen.container.querySelector('input')).toBeNull();
      port.app.sharedDemoVisit = null;
      await screen.rerender(panel(kind));
      expect(screen.container.textContent).not.toContain(notice);
    },
  );

  it('practises a form attachment without changing the form file list', async () => {
    demo('es');
    screen = await render(formFiles());
    await click('Agregar un archivo');

    expect(port.addForm).not.toHaveBeenCalled();
    expect(port.cleanup).toHaveBeenCalledExactlyOnceWith(file);
    expect(port.listForm).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain(completeEs);
    expect(screen.container.textContent).not.toContain(file.filename);
    port.app.sharedDemoVisit = null;
    await screen.rerender(formFiles());
    expect(screen.container.textContent).not.toContain(completeEs);
  });

  it('keeps a pending form file out of demo confirmation', async () => {
    demo();
    const pending: FormFile = { id: 'old-pending', formID: form.formID, bucketID: '', objectName: '',
      filename: 'Earlier.pdf', mimeType: 'application/pdf', sizeBytes: 23, createdAt: '', confirmed: false, scanCurrent: false };
    screen = await render(formFiles([pending]));
    expect(screen.container.textContent).toContain('The demo cannot finish a pending upload.');
    expect(screen.container.textContent).not.toContain('Retry Earlier.pdf');
    expect(port.finishForm).not.toHaveBeenCalled();
  });

  it('discards a confirmed Share intake selection instead of starting an upload', async () => {
    demo();
    screen = await render(h(ShareIntakeScreen));
    await click(/GR-1.*Fixture issue/);
    await click('Upload attachment');

    expect(port.shareUpload).not.toHaveBeenCalled();
    expect(port.recovery).not.toHaveBeenCalled();
    expect(port.reconcileShare).not.toHaveBeenCalled();
    expect(port.shareDiscard).toHaveBeenCalledExactlyOnceWith('fixture-share');
    expect(port.replace).not.toHaveBeenCalled();
    expect(screen.container.textContent).toContain(complete);
    expect(screen.container.textContent).not.toContain(file.filename);
  });

  it.each([['en', 'Discard'], ['es', 'Descartar']])('discards a shared file using the %s control', async (language, discard) => {
    demo(language);
    screen = await render(h(ShareIntakeScreen));
    await click(discard);
    expect(port.shareDiscard).toHaveBeenCalledExactlyOnceWith('fixture-share');
    expect(port.shareUpload).not.toHaveBeenCalled();
    expect(port.replace).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('opens a later Share on the same screen and replaces the prior practice result', async () => {
    demo();
    port.shareRead.mockResolvedValue(null).mockResolvedValueOnce({ token: 'first-share', candidate: file });
    screen = await render(h(ShareIntakeScreen));
    await click(/GR-1.*Fixture issue/);
    await click('Upload attachment');
    expect(screen.container.textContent).toContain(complete);

    const foreground = async () => {
      await act(async () => { for (const listener of port.appStateListeners) listener('background'); });
      await act(async () => { for (const listener of port.appStateListeners) listener('active'); });
    };
    await foreground();
    expect(screen.container.textContent).toContain(complete);

    const laterFile = { ...file, filename: 'Later.pdf' };
    port.shareRead.mockResolvedValueOnce({ token: 'second-share', candidate: laterFile });
    await foreground();
    expect(screen.container.textContent).toContain(laterFile.filename);
    expect(screen.container.textContent).not.toContain(complete);

    await click(/GR-1.*Fixture issue/);
    await click('Upload attachment');
    expect(screen.container.textContent).toContain(complete);
    expect(port.shareDiscard.mock.calls).toEqual([['first-share'], ['second-share']]);
    expect(port.shareUpload).not.toHaveBeenCalled();
    expect(port.recovery).not.toHaveBeenCalled();
    expect(port.replace).not.toHaveBeenCalled();
  });

  it('shows a later practice Share refresh failure and retries the staged item on the same screen', async () => {
    demo();
    port.shareRead.mockResolvedValue({ token: 'first-share', candidate: file });
    screen = await render(h(ShareIntakeScreen));
    await click(/GR-1.*Fixture issue/);
    await click('Upload attachment');
    expect(screen.container.textContent).toContain(complete);

    const laterFile = { ...file, filename: 'Later.pdf' };
    port.shareRead.mockResolvedValue({ token: 'second-share', candidate: laterFile });
    port.shareTargets.mockRejectedValueOnce(new Error('Fixture destinations unavailable'));
    await act(async () => { for (const listener of port.appStateListeners) listener('background'); });
    await act(async () => { for (const listener of port.appStateListeners) listener('active'); });
    expect(screen.container.textContent).toContain('Fixture destinations unavailable');
    expect(screen.container.textContent).not.toContain(complete);
    expect(port.shareDiscard.mock.calls).toEqual([['first-share']]);
    expect(port.shareBoundaryDiscard).not.toHaveBeenCalled();

    await click('Refresh shared item');
    expect(screen.container.textContent).toContain(laterFile.filename);
    await click(/GR-1.*Fixture issue/);
    await click('Upload attachment');
    expect(screen.container.textContent).toContain(complete);
    expect(port.shareDiscard.mock.calls).toEqual([['first-share'], ['second-share']]);
    expect(port.shareUpload).not.toHaveBeenCalled();
    expect(port.recovery).not.toHaveBeenCalled();
    expect(port.replace).not.toHaveBeenCalled();
  });

  it('retries only local Share cleanup after it fails, without claiming success early', async () => {
    demo('es');
    port.shareDiscard.mockRejectedValueOnce(new Error('Fixture cleanup failure'));
    screen = await render(h(ShareIntakeScreen));
    await click(/GR-1.*Fixture issue/);
    await click('Subir archivo adjunto');

    expect(screen.container.textContent).toContain('La demostración no subió tu archivo.');
    expect(screen.container.textContent).not.toContain(completeEs);
    await click('Intenta borrar la copia temporal de nuevo');
    expect(screen.container.textContent).toContain(completeEs);
    expect(port.shareDiscard.mock.calls).toEqual([['fixture-share'], ['fixture-share']]);
    expect(port.shareUpload).not.toHaveBeenCalled();
  });

  it.each([
    { language: 'en', message: 'The service couldn’t start the attachment upload. Try again in a moment.',
      shown: 'The service couldn’t start the attachment upload. Try again in a moment.' },
    { language: 'es', message: 'The service couldn’t start the attachment upload. Try again in a moment.',
      shown: 'El servicio no pudo iniciar la carga del archivo adjunto. Vuelve a intentarlo en un momento.' },
    { language: 'en', message: 'Verify your sign-in before uploading this attachment.',
      shown: 'Verify your sign-in before uploading this attachment.' },
    { language: 'es', message: 'Verify your sign-in before uploading this attachment.',
      shown: 'Verifica tu inicio de sesión antes de subir este archivo adjunto.' },
  ] satisfies { language: 'en' | 'es'; message: string; shown: string }[])('keeps an issue attachment ready after $shown ($language)', async ({ language, message, shown }) => {
    port.app.memberLanguage = language;
    const t = nativeUiText(language);
    const stored: AuthorizedAttachment = {
      id: 'stored', targetID: 'record-a', bucketID: 'case-files', objectName: 'fixture/stored',
      filename: file.filename, mimeType: file.mimeType, sizeBytes: file.sizeBytes, createdAt: '2026-11-28T00:00:00Z',
    };
    port.upload.mockRejectedValueOnce(new AttachmentError('upload', message))
      .mockResolvedValueOnce(stored);
    port.listAttachments.mockResolvedValueOnce([]).mockResolvedValueOnce([stored]);
    screen = await render(panel('case'));
    await click(t('Choose document'));
    await click(t('Upload attachment'));

    expect(screen.container.textContent).toContain(shown);
    expect(port.announce).toHaveBeenCalledWith(shown);
    const name = getExposed(screen.container, t('File name, without its extension')) as HTMLInputElement;
    expect(name.value).toBe('Fixture');
    expect(port.cleanup).not.toHaveBeenCalledWith(expect.objectContaining({ uri: file.uri }));
    await click(t('Upload attachment'));
    expect(port.upload).toHaveBeenCalledTimes(2);
    expect(port.reconcile).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it.each([
    { language: 'en', reason: 'The connection was lost before the attachment could upload. Try again.',
      recovery: 'The upload did not complete and cleanup could not be confirmed. Refresh this record before trying again.' },
    { language: 'es', reason: 'Se perdió la conexión antes de que se pudiera subir el archivo adjunto. Vuelve a intentarlo.',
      recovery: 'La carga no se completó y no se pudo confirmar la eliminación de los archivos temporales. Actualiza este registro antes de volver a intentarlo.' },
  ] satisfies { language: 'en' | 'es'; reason: string; recovery: string }[])('explains the lost registration reply while retaining status recovery in $language', async ({ language, reason, recovery }) => {
    port.app.memberLanguage = language;
    const t = nativeUiText(language);
    const fileID = '00000000-0000-4000-8000-000000000000';
    const failureDetails = {
      pendingUploadID: fileID, registrationFailure: 'The connection was lost before the attachment could upload. Try again.',
    };
    port.upload.mockRejectedValueOnce(new AttachmentError('cleanup',
      'The upload did not complete and cleanup could not be confirmed. Refresh this record before trying again.', failureDetails));
    port.listAttachments.mockResolvedValueOnce([]);
    port.reconcile.mockResolvedValueOnce({ status: 'uncertain' });
    screen = await render(panel('case'));
    await click(t('Choose document'));
    await click(t('Upload attachment'));

    const message = `${reason} ${recovery}`;
    expect(screen.container.textContent).toContain(message);
    expect(port.announce).toHaveBeenCalledWith(message);
    const name = getExposed(screen.container, t('File name, without its extension')) as HTMLInputElement;
    expect(name.value).toBe('Fixture');
    await click(t('Check upload status'));
    expect(port.reconcile).toHaveBeenCalledOnce();
    expect(port.upload).toHaveBeenCalledOnce();
  });

  it('still attaches an ordinary issue file and updates evidence', async () => {
    const stored: AuthorizedAttachment = {
      id: 'stored', targetID: 'record-a', bucketID: 'case-files', objectName: 'fixture/stored',
      filename: file.filename, mimeType: file.mimeType, sizeBytes: file.sizeBytes, createdAt: '2026-11-28T00:00:00Z',
    };
    port.upload.mockResolvedValue(stored);
    port.listAttachments.mockResolvedValueOnce([]).mockResolvedValueOnce([stored]);
    screen = await render(panel('case'));
    await click('Choose document');
    await click('Upload attachment');

    expect(port.upload).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain(file.filename);
    expect(screen.container.textContent).not.toContain(complete);
  });

  it('still sends an ordinary form attachment to its uploader', async () => {
    screen = await render(formFiles());
    await click('Add a file');
    expect(port.addForm).toHaveBeenCalledExactlyOnceWith(form, file, expect.any(Function));
    expect(screen.container.textContent).not.toContain(complete);
  });
});
