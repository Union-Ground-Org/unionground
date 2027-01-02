// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { ProfilePhoto } from './ProfilePhoto';
import { ProfilePhotoEditor } from './ProfilePhotoEditor';

const port = vi.hoisted(() => ({ fetch: vi.fn(), pick: vi.fn(), chapter: 'north', language: 'en', covered: false, restricted: false, focused: true, demo: false, announce: vi.fn() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => ({ ...await import('../testing/uiStandIn'), useOutcomeAnnouncement: port.announce }));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ children, open }: { children: ReactNode; open: boolean }) => open ? children : null }));
vi.mock('../services/attachments', () => ({ pickProfilePhoto: port.pick }));
vi.mock('../lib/portalApiOrigin', () => ({ resolvePortalApiOrigin: () => 'https://sample.unionground.example' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useIsFocused: () => port.focused }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: port.language, session: { user: { id: 'me' }, access_token: 'token' },
  dashboard: { member: { id: 'me', chapterID: port.chapter } }, staffScopeAvailable: true, organizationID: 'org',
  confirmedMembershipScope: [{ organizationID: 'org', chapterID: port.chapter }],
  privacyCovered: port.covered, sessionRestricted: port.restricted, sharedDemoVisit: port.demo,
}) }));

let screen: Rendered;
const face = 'data:image/jpeg;base64,/9j/2Q==';
const reply = (photo: string | null = null, skipped = false) => ({ ok: true, json: async () => ({ ok: true, photo, skipped }) });
const editor = () => h(ProfilePhotoEditor);
const pressLabel = (label: string) => press(getExposed(screen.container, label));
const portrait = () => h(ProfilePhoto, { conversationId: 'thread', size: 52, name: 'Rosa' }, 'RD');

beforeEach(() => {
  port.fetch.mockReset().mockResolvedValue(reply());
  port.pick.mockReset().mockResolvedValue('/9j/2Q==');
  Object.assign(port, { chapter: 'north', language: 'en', covered: false, restricted: false, focused: true });
  vi.stubGlobal('fetch', port.fetch);
});
afterEach(async () => { await screen?.unmount(); vi.unstubAllGlobals(); setPlatform('ios'); });

describe.each(['ios', 'android'] as const)('Campaign photo on %s', (platform) => {
  it('preserves a failed crop for retry and removes just the selected campaign photo', async () => {
    setPlatform(platform);
    screen = await render(editor());
    await pressLabel('Add photo');
    expect(getExposed(screen.container, 'Photo preview')).toBeTruthy();
    port.fetch.mockRejectedValueOnce(new Error('offline'));
    await pressLabel('Save photo');
    expect(screen.container.textContent).toContain('Check your connection');
    expect(getExposed(screen.container, 'Photo preview')).toBeTruthy();
    port.fetch.mockResolvedValueOnce(reply(face, true));
    await pressLabel('Save photo');
    expect(port.pick).toHaveBeenCalledTimes(1);
    expect(port.fetch).toHaveBeenLastCalledWith('https://sample.unionground.example/api/profile-photo', expect.objectContaining({
      cache: 'no-store', redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      body: JSON.stringify({ viewerId: 'me', chapterId: 'north', action: 'save', image: '/9j/2Q==' }),
    }));
    await pressLabel('Remove photo');
    expect(screen.container.textContent).toContain('Remove the photo for this campaign?');
    const posts = port.fetch.mock.calls.length;
    await pressLabel('Keep photo');
    expect(port.fetch).toHaveBeenCalledTimes(posts);
    await pressLabel('Remove photo');
    await pressLabel('Remove photo now');
    expect(screen.container.textContent).toContain('Profile photo removed.');
    expect(port.announce).toHaveBeenLastCalledWith('Profile photo removed.');
    expect(getExposed(screen.container, 'Add photo')).toBeTruthy();
  });

  it('keeps a shared demo account practice only and never calls the photo API', async () => {
    setPlatform(platform);
    port.demo = true;
    try {
      screen = await render(editor());
      await pressLabel('Add photo');
      expect(screen.container.textContent).toContain("Practice only. Photos can't be saved on a shared demo account");
      expect(port.fetch).not.toHaveBeenCalled();
      expect(port.pick).not.toHaveBeenCalled();
    } finally {
      port.demo = false;
    }
  });

  it('drops the preview on campaign change and never posts it to the new campaign', async () => {
    setPlatform(platform);
    port.language = 'es';
    screen = await render(editor());
    await pressLabel('Agregar foto');
    expect(getExposed(screen.container, 'Guardar foto')).toBeTruthy();
    port.chapter = 'south';
    await screen.rerender(editor());
    expect(exposedNames(screen.container)).not.toContain('Guardar foto');
    expect(port.fetch).toHaveBeenCalledTimes(2);
  });

  it('enlarges only an authorized peer portrait and retires it on restriction', async () => {
    setPlatform(platform);
    port.fetch.mockResolvedValue(reply(face));
    screen = await render(portrait());
    await pressLabel('View larger photo of Rosa');
    expect(getExposed(screen.container, 'Rosa')).toBeTruthy();
    port.restricted = true;
    await screen.rerender(portrait());
    expect(screen.container.querySelector('img')).toBeNull();
    expect(screen.container.textContent).toBe('RD');
    expect(port.fetch).toHaveBeenCalledTimes(2);
  });
});

it('drops a thumbnail when the peer can no longer be seen at enlargement', async () => {
  port.fetch.mockResolvedValueOnce(reply(face)).mockResolvedValueOnce({ ok: false, json: async () => ({ code: 'scope' }) });
  screen = await render(portrait());
  await pressLabel('View larger photo of Rosa');
  expect(screen.container.querySelector('img')).toBeNull();
  expect(screen.container.textContent).toBe('RD');
});

it('does not reuse a late read across campaigns and refuses an external image URL', async () => {
  let finish!: (r: ReturnType<typeof reply>) => void;
  port.fetch.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValueOnce(reply('https://example.org/photo.jpg'));
  screen = await render(portrait());
  port.chapter = 'south';
  await screen.rerender(portrait());
  await act(async () => finish(reply(face)));
  expect(screen.container.textContent).toBe('RD');
  expect(screen.container.querySelector('img')).toBeNull();
});

it('persists a committee member dismissal and does not ask again', async () => {
  port.announce.mockClear();
  screen = await render(h(ProfilePhotoEditor, { invitation: true }));
  port.fetch.mockResolvedValue(reply(null, true));
  await pressLabel('Not now');
  expect(port.fetch).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
    body: JSON.stringify({ viewerId: 'me', chapterId: 'north', action: 'skip' }),
  }));
  expect(screen.container.textContent).toBe('');
  expect(port.announce).toHaveBeenLastCalledWith('You can add a photo later in Account.');
  expect(port.announce).not.toHaveBeenCalledWith('Profile photo saved.');
});
