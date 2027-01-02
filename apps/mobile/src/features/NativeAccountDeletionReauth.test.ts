// BUG-UG-ACCOUNT-DELETION-REQUIRES-TWO-STEP-20261016: the native
// deletion card asks a member with no second factor for their password and
// tells each refusal apart instead of "complete two-step verification".
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import nativeUiSpanish from '../lib/nativeUiSpanish.json';

vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles }, TextInput: 'TextInput', View: 'View' }));
vi.mock('../components/ui', () => ({ Body: 'Body', Button: 'Button', Card: 'Card', Heading: 'Heading' }));
vi.mock('../components/SupportLink', () => ({ SupportLink: 'SupportLink' }));
vi.mock('../state/AppProvider', () => ({ useApp: vi.fn() }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: vi.fn() }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, portalBaseUrl: 'https://portal.example.test' } }));

const { deletionIssueCopy } = await import('./NativeAccountDeletion');
const { deleteMobileAccount } = await import('../services/accountDeletion');

describe('native account deletion re-authentication', () => {
  it('names a wrong password, the throttle and the right next step for each worker', () => {
    expect(deletionIssueCopy('reauth-failed', true)).toMatch(/password didn't match/);
    expect(deletionIssueCopy('try-later', true)).toMatch(/Too many password attempts. Wait up to an hour/);
    // Union Ground signs in with email and password only, so no copy may
    // point a worker to a provider or passkey sign-in it does not offer.
    for (const issue of ['reauth-failed', 'try-later', 'not-permitted'] as const) {
      expect(deletionIssueCopy(issue, true)).not.toMatch(/Apple|Google|passkey/);
    }
    expect(deletionIssueCopy('not-permitted', true)).toBe("We couldn't confirm it's you. Enter your password and try again.");
    expect(deletionIssueCopy('not-permitted', false)).toMatch(/two-step code/);
    expect(deletionIssueCopy('not-permitted', true)).not.toMatch(/two-step/);
    for (const passwordReauth of [true, false]) {
      expect(deletionIssueCopy('unavailable', passwordReauth)).toBe('Your account was not deleted because Union Ground could not be reached. Try again.');
      expect(deletionIssueCopy('in-progress', passwordReauth)).toBe('A request to delete your account is already in progress. Wait about 10 minutes, then try again.');
    }
  });

  it('offers the password field to every worker with no verified TOTP factor', () => {
    const source = readFileSync(new URL('./NativeAccountDeletion.tsx', import.meta.url), 'utf8');
    // A phone or WebAuthn factor cannot be challenged in the app, so it must
    // not hide the password field (#4620).
    expect(source).toContain("const passwordReauth = !(session?.user?.factors ?? []).some((factor) => factor.status === 'verified' && factor.factor_type === 'totp');");
    expect(source).toMatch(/passwordReauth \? <TextInput \{\.\.\.reveal\.fieldFor\('password'\)\} accessibilityLabel=\{t\("Your password"\)\}[\s\S]*?secureTextEntry/);
    expect(source).toContain('deleteAccount(confirmation, passwordReauth && password ? password : undefined)');
  });

  it('says before the confirm step that the committee members and the campaign leaders may be told (#15744)', () => {
    const source = readFileSync(new URL('./NativeAccountDeletion.tsx', import.meta.url), 'utf8');
    const sentence = "We may tell the committee and your campaign's leaders, such as its campaign chair, campaign lead and Admin, by name, that you deleted your account. Your name leaves that notice after 30 days.";
    expect(source).toContain(sentence);
    expect(source.indexOf(sentence)).toBeLessThan(source.indexOf('{!confirming ?'));
  });

  const namePlaces: ReadonlyArray<readonly [string, RegExp, readonly RegExp[], RegExp]> = [
    ['en', /name is removed from your posts/u, [/Records made for the campaign stay with the campaign/u, /the forms you filed, the direct messages you wrote as a worker with the replies in those conversations/u, /issues you handled for other workers and in their history/u, /issue forms you were asked to co-sign, with your email/u, /votes that name you/u, /removing an officer/u, /notifications other workers received and in what other people wrote/u], /Direct messages you sent as a committee member, officer or staff member stay/u],
    ['es', /nombre se quita de tus publicaciones/u, [/Los registros creados para la campaña se quedan con la campaña/u, /los formularios que presentaste, los mensajes directos que escribiste como trabajador con las respuestas de esas conversaciones/u, /asuntos que atendiste para otros trabajadores y en el historial de esos asuntos/u, /formularios de asunto que se te pidió cofirmar, con tu correo/u, /votaciones que te nombran/u, /destituir a un dirigente/u, /notificaciones que recibieron otros trabajadores y en lo que escribieron otras personas/u], /mensajes directos que enviaste como miembro del comité, dirigente o parte del personal quedan/u],
  ];
  it.each(namePlaces)('says before the confirm step what is deleted for good, where the name leaves and where it stays, in %s (#15884)', (language, leaves, stays, messages) => {
    const source = readFileSync(new URL('./NativeAccountDeletion.tsx', import.meta.url), 'utf8');
    const spanish: Readonly<Record<string, string>> = nativeUiSpanish;
    const read = [...source.slice(0, source.indexOf('{!confirming ?')).matchAll(/<Body>\{t\("([^"]+)"\)\}<\/Body>/gu)].map((match) => match[1]!);
    const words = read.map((sentence) => (language === 'es' ? spanish[sentence] : sentence)).join('\n');
    expect(words).toMatch(leaves);
    for (const record of stays) expect(words).toMatch(record);
    expect(words).toMatch(messages);
  });

  // #15979: the website's dialog and the phone say it in the same words, right after what is deleted.
  it('says like the website that a conversation under a preservation order stays without the name', () => {
    const source = readFileSync(new URL('./NativeAccountDeletion.tsx', import.meta.url), 'utf8');
    const spanish: Readonly<Record<string, string>> = nativeUiSpanish;
    const website = (language: 'en' | 'es', key: string) => readFileSync(new URL(`../../../../src/lib/i18n/locales/${language}/organize.js`, import.meta.url), 'utf8')
      .match(new RegExp(`"hub\\.lifecycle\\.${key}": "([^"]+)"`, 'u'))?.[1];
    const read = [...source.slice(0, source.indexOf('{!confirming ?')).matchAll(/<Body>\{t\("([^"]+)"\)\}<\/Body>/gu)].map((match) => match[1]!);
    for (const [at, key] of ['deleteWarning', 'deletePreserved'].entries()) {
      expect(read[at]).toBe(website('en', key));
      expect(spanish[read[at]!]).toBe(website('es', key));
    }
  });

  it('sends the re-entered password to the portal deletion route', async () => {
    const fetchSpy = vi.fn(async (_url: string, _init: { body: string }) => ({ ok: true, status: 200, json: async () => ({ deleted: true, audited: true }) }));
    vi.stubGlobal('fetch', fetchSpy);
    const session = { access_token: 'token', user: { id: 'member' } } as Parameters<typeof deleteMobileAccount>[0];
    await expect(deleteMobileAccount(session, 'DELETE MY ACCOUNT', 'worker password')).resolves.toEqual({ deleted: true, audited: true });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://portal.example.test/api/account-lifecycle');
    expect(JSON.parse(init.body)).toEqual({ confirmation: 'DELETE MY ACCOUNT', password: 'worker password', leadersNoticeShown: true });
    await deleteMobileAccount(session, 'DELETE MY ACCOUNT');
    expect(JSON.parse(fetchSpy.mock.calls[1]![1].body)).toEqual({ confirmation: 'DELETE MY ACCOUNT', leadersNoticeShown: true });
    vi.unstubAllGlobals();
  });
});
