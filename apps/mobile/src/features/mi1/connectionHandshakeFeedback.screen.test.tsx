// @vitest-environment jsdom
import { type PropsWithChildren } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WriterSessionChanged } from '../../../../../src/lib/sessionBoundWriter.js';
import { nativeConnectionCopy, type ConnectionActor, type ConnectionMatch, type ConnectionWorkspace } from '../../lib/connectionSuggestionsShared';
import { createMobileConnectionAdapter } from '../../services/chapterConnections';
import { getExposed, press, render, type, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import palette from '../../theme/palette.json';
import { ConnectionHandshakeRequest } from './ConnectionHandshakeRequest';
import { ConnectionProfileEditor } from './ConnectionProfileEditor';

const announce = vi.hoisted(() => vi.fn<(message: string) => void>());
const profile = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: profile.language }) }));
vi.mock('../../components/ui', async () => {
  const native = await import('../../testing/reactNativeStandIn');
  return {
    ...await import('../../testing/uiStandIn'),
    Body: ({ children, accessibilityRole }: PropsWithChildren<{ accessibilityRole?: 'alert' }>) =>
      <native.Text accessibilityRole={accessibilityRole}>{children}</native.Text>,
  };
});
vi.mock('../../components/PressableScale', async () => ({ PressableScale: (await import('../../testing/reactNativeStandIn')).Pressable }));
vi.mock('../../components/pinnedHeaderContext', () => ({ OutsidePinnedHeader: ({ children }: PropsWithChildren) => children }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => announce }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '12345678-1234-4123-8123-123456789abc' }));

const actor: ConnectionActor = {
  userId: 'staff-a', organizationId: 'org-a', chapterId: 'chapter-a',
  selectedHat: 'steward', organizationRoles: [], chapterRoles: ['steward'],
  membershipStatus: 'active', mfaSatisfied: true,
};
const target: ConnectionMatch = {
  id: 'chapter-b', kind: 'chapter', displayName: 'Fictional Campaign B', discoverable: true,
  location: { country: 'US', state: null, metro: null },
  sectorKeys: [], issuePriorities: [], assistanceNeeds: [], expertiseOffered: [],
  localKey: null, unionFamilyKey: null, publishedAt: null, profileRevision: null,
  handshake: { eligible: true, partnerOrgId: 'partner-b' },
  score: 1, coverage: 1, diversityPenalty: 0, missingDimensions: [], contributions: [],
};
type Outcome = 'practice' | 'unconfirmed' | 'target' | 'access' | 'refused' | 'notSent' | 'signInRefused';
const messages: Record<'en' | 'es', Record<Outcome, string>> = {
  en: {
    unconfirmed: "We couldn't confirm the agreement request was sent. Check Campaign agreements before retrying.",
    target: 'This campaign is unavailable for this request. Go back to connections to choose another.',
    practice: 'Practice only. The demo did not keep this.',
    access: 'The request was refused. Check your sign-in and access to the campaign you are sending from.',
    refused: 'The request was refused. Review the details and check Campaign agreements before trying again.',
    notSent: 'The app couldn’t verify your sign-in. This attempt wasn’t sent. Check that you’re signed in and try again.',
    signInRefused: 'The service couldn’t verify your sign-in. Sign in again to send the agreement request.',
  },
  es: {
    unconfirmed: 'No pudimos confirmar el envío de la solicitud de acuerdo. Revisa Acuerdos entre campañas antes de volver a intentarlo.',
    target: 'Esta campaña no está disponible para esta solicitud. Vuelve a Conexiones para elegir otra.',
    practice: 'Solo para practicar. La demostración no guardó esto.',
    access: 'La solicitud fue rechazada. Revisa tu inicio de sesión y tu acceso a la campaña desde la que haces la solicitud.',
    refused: 'La solicitud fue rechazada. Revisa los datos y consulta Acuerdos entre campañas antes de volver a intentarlo.',
    notSent: 'La aplicación no pudo verificar tu inicio de sesión. Este intento no se envió. Comprueba que hayas iniciado sesión y vuelve a intentarlo.',
    signInRefused: 'El servicio no pudo verificar tu inicio de sesión. Vuelve a iniciar sesión para enviar la solicitud de acuerdo.',
  },
};

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; profile.language = 'en'; announce.mockClear(); });

const profileWorkspace = {
  organizationId: 'org-a', chapterId: 'chapter-a', chapterName: 'Fixture campaign', profile: null, draft: null,
  canPublish: true, canRequestHandshake: false, hiddenChapterIds: [],
  analysis: { nextPeriodKey: null, nextPeriodFrozen: true, latest: null },
} satisfies ConnectionWorkspace;

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Up to 80 characters. Pasted text beyond the limit is cut.', '64 of 80 characters', 'Limit reached: 80 characters.'],
  ['es', 'Hasta 80 caracteres. Si pegas más, se recorta lo que sobra.', '64 de 80 caracteres', 'Llegó al límite de 80 caracteres.'],
])('explains the profile city field limit alongside the location rule in %s', async (language, hint, near, full) => {
  profile.language = language;
  const tr = nativeConnectionCopy(language);
  const onPublish = vi.fn();
  screen = await render(<ConnectionProfileEditor workspace={profileWorkspace} busy={false} onPublish={onPublish} onWithdraw={vi.fn()} tr={tr} />);
  const { container } = screen;
  const metro = getExposed(container, tr('metroLabel'));
  expect(metro.getAttribute('aria-description')).toBe(`${tr('locationFormat')} ${hint}`);
  expect(container.textContent).toContain(hint);
  expect(metro.getAttribute('maxlength')).toBe('80');
  expect(getExposed(container, tr('stateLabel')).getAttribute('aria-description')).toBe(tr('locationFormat'));
  expect(container.textContent).not.toContain(near);
  await type(metro, 'a'.repeat(64));
  expect(container.textContent).toContain(near);
  await type(metro, 'a'.repeat(80));
  expect(getExposed(container, full).getAttribute('role')).toBe('alert');
  expect(onPublish).not.toHaveBeenCalled();
});

it.each<'en' | 'es'>(['en', 'es'])('explains the agreement title and purpose caps before typing in %s', async (language) => {
  profile.language = language;
  const tr = nativeConnectionCopy(language);
  const submit = vi.fn<() => Promise<void>>();
  screen = await render(<ConnectionHandshakeRequest target={target} preview={false} tr={tr} onClose={() => undefined} onSubmit={submit} />);
  const { container } = screen;
  const fields: [string, number, number][] = [['handshakeTitle', 160, 128], ['handshakePurpose', 4000, 3200]];
  for (const [key, max, threshold] of fields) {
    const input = getExposed(container, tr(key));
    const hint = language === 'es' ? `Hasta ${max} caracteres. Si pegas más, se recorta lo que sobra.`
      : `Up to ${max} characters. Pasted text beyond the limit is cut.`;
    const near = language === 'es' ? `${threshold} de ${max} caracteres` : `${threshold} of ${max} characters`;
    const full = language === 'es' ? `Llegó al límite de ${max} caracteres.` : `Limit reached: ${max} characters.`;
    expect(input.getAttribute('aria-description')).toBe(hint);
    expect(container.textContent).toContain(hint);
    expect(input.getAttribute('maxlength')).toBe(String(max));
    expect(container.textContent).not.toContain(near);
    await type(input, 'a'.repeat(threshold));
    expect(container.textContent).toContain(near);
    await type(input, 'a'.repeat(max));
    expect(getExposed(container, full).getAttribute('role')).toBe('alert');
  }
  expect(submit).not.toHaveBeenCalled();
});

describe.each<'en' | 'es'>(['en', 'es'])('agreement request feedback in %s', (language: 'en' | 'es') => {
  it.each<[string, number | 'not-sent', string, string, Outcome]>([
    ['a lost reply', 0, '', 'TypeError: Network request failed', 'unconfirmed'],
    ['a rate limit', 429, '', 'Too many requests', 'unconfirmed'],
    ['a gateway fault', 502, 'PGRST301', 'Upstream unavailable', 'unconfirmed'],
    ['an unfamiliar 401 reply', 401, '', 'Unauthorized', 'unconfirmed'],
    ['an unavailable target', 400, '22023', 'target chapter unavailable', 'target'],
    ['a source campaign refusal', 403, '42501', 'select the source chapter before requesting a handshake', 'access'],
    ['a demo visitor\'s practice (#16388)', 403, '42501', 'Practice only', 'practice'],
    ['a different validation refusal', 400, '22023', 'idempotency key already used', 'refused'],
    ['a sign-in check that stopped dispatch', 'not-sent', '', '', 'notSent'],
    ['an invalid token', 401, 'PGRST301', 'JWT expired', 'signInRefused'],
    ['a missing token', 401, 'PGRST302', 'Anonymous access is disabled', 'signInRefused'],
    ['invalid token claims', 401, 'PGRST303', 'JWT claims are invalid', 'signInRefused'],
  ])('gives the right outcome for %s and keeps the draft', async (_case, status, code, message, outcome) => {
    const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<{
      data: null; status: number; error: { code: string; message: string };
    }>>().mockResolvedValue({ data: null, status: typeof status === 'number' ? status : 0,
      error: { code, message, ...(outcome === 'practice' ? { hint: 'shared-demo-practice-only' } : {}) } });
    const writer = stubSessionWriter(() => ({ rpc }), 'staff-a');
    if (status === 'not-sent') vi.spyOn(writer, 'client').mockRejectedValueOnce(new WriterSessionChanged());
    const adapter = createMobileConnectionAdapter(writer, { rpc }, actor);
    const close = vi.fn<() => void>();
    const tr = nativeConnectionCopy(language);
    screen = await render(<ConnectionHandshakeRequest target={target} preview={false} tr={tr} onClose={close}
      onSubmit={async (fields) => { await adapter.requestHandshake('chapter-a', target.id, fields); }} />);
    const title = getExposed(screen.container, tr('handshakeTitle')) as HTMLInputElement;
    const purpose = getExposed(screen.container, tr('handshakePurpose')) as HTMLTextAreaElement;
    await type(title, 'Training exchange');
    await type(purpose, 'Share approved lessons');
    await press(getExposed(screen.container, tr('handshakeSend')));
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(messages[language][outcome]);
    expect(announce).toHaveBeenLastCalledWith(messages[language][outcome]);
    expect(title.value).toBe('Training exchange');
    expect(purpose.value).toBe('Share approved lessons');
    expect(close).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(status === 'not-sent' ? 0 : 1);
    if (status !== 'not-sent') expect(rpc.mock.calls[0]?.[0]).toBe('request_chapter_connection_handshake');
    if (outcome === 'unconfirmed') {
      await press(getExposed(screen.container, tr('handshakeSend')));
      expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    }
  });

  it.each<'notSent' | 'signInRefused'>(['notSent', 'signInRefused'])('preserves the first unconfirmed send after a %s retry', async (outcome) => {
    const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<{
      data: null; status: number; error: { code: string; message: string };
    }>>();
    rpc.mockResolvedValueOnce({ data: null, status: 0, error: { code: '', message: 'Network request failed' } });
    const writer = stubSessionWriter(() => ({ rpc }), 'staff-a');
    const captureClient = vi.spyOn(writer, 'client');
    const adapter = createMobileConnectionAdapter(writer, { rpc }, actor);
    const tr = nativeConnectionCopy(language);
    const close = vi.fn();
    screen = await render(<ConnectionHandshakeRequest target={target} preview={false} tr={tr} onClose={close}
      onSubmit={async (fields) => { await adapter.requestHandshake('chapter-a', target.id, fields); }} />);
    const title = getExposed(screen.container, tr('handshakeTitle')) as HTMLInputElement;
    const purpose = getExposed(screen.container, tr('handshakePurpose')) as HTMLTextAreaElement;
    await type(title, 'Training exchange');
    await type(purpose, 'Share approved lessons');
    await press(getExposed(screen.container, tr('handshakeSend')));
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(messages[language].unconfirmed);

    if (outcome === 'notSent') captureClient.mockRejectedValueOnce(new WriterSessionChanged());
    else rpc.mockResolvedValueOnce({ data: null, status: 401, error: { code: 'PGRST301', message: 'JWT expired' } });
    await press(getExposed(screen.container, tr('handshakeSend')));
    const earlier = language === 'es'
      ? 'Aún no pudimos confirmar el envío anterior. Consulta Acuerdos entre campañas antes de volver a intentarlo.'
      : 'We still couldn’t confirm the earlier send. Check Campaign agreements before retrying.';
    const latest = messages[language][outcome];
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(`${latest} ${earlier}`);
    expect(announce).toHaveBeenLastCalledWith(`${latest} ${earlier}`);
    expect(title.value).toBe('Training exchange');
    expect(purpose.value).toBe('Share approved lessons');
    expect(close).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(outcome === 'notSent' ? 1 : 2);
    if (outcome === 'signInRefused') expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);

    await type(title, 'December training exchange');
    captureClient.mockRejectedValueOnce(new WriterSessionChanged());
    await press(getExposed(screen.container, tr('handshakeSend')));
    const editedMessage = `${messages[language].notSent} ${earlier}`;
    expect(screen.container.querySelector('[role="alert"]')?.textContent).toBe(editedMessage);
    expect(announce).toHaveBeenLastCalledWith(editedMessage);
    expect(title.value).toBe('December training exchange');
    expect(rpc).toHaveBeenCalledTimes(outcome === 'notSent' ? 1 : 2);
  });
});
