// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown> }));
vi.mock('react-native', async () => ({ ...await import('../testing/reactNativeStandIn') }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', async () => ({ ...await import('../testing/uiStandIn') }));

import { AccessibilityInfo } from 'react-native';
import { HeldWorkArchiveCard, HeldWorkKeptPanel } from './HeldWorkKeptPanel';
import { beginNoticeSend, forgetNoticeSend, updateNoticeSend } from '../features/noticePendingSend';
import {
  noteResumeDraftReadFailure, readResumeDraft, resumeDraftKey, retireNoticeResumeDrafts, settleResumeDraft,
  syncResumeDraftContext, writeResumeDraft, type InvitationResumeDraft, type NoticeResumeDraft,
} from '../lib/resumeDraftHolder';

const confirmed = () => ({ mode: 'authenticated', session: { user: { id: 'person-a' } },
  sessionID: '11111111-1111-4111-8111-111111111111', organizationID: 'org-a',
  dashboard: { member: { chapterID: 'chapter-a' } }, chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
  authorizedRoles: [], chapterRoles: [], organizationRoles: [], resumeDraftReads: { dashboard: true, memberships: true, staff: true } });
let screen: Rendered | null = null;
const text = () => screen!.container.textContent ?? '';
const directAnnouncement = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
const queuedAnnouncement = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
const flushAnnouncements = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

beforeEach(() => {
  directAnnouncement.mockClear();
  queuedAnnouncement.mockClear();
  port.app = { session: { user: { id: 'person-a' } }, locked: false, privacyCovered: false, memberLanguage: 'en', dashboard: null };
  syncResumeDraftContext({ ...confirmed(), mode: 'signedOut', session: null });
  syncResumeDraftContext(confirmed());
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

// #9369 on both phone platforms: after a no-answer read the shell panel shows
// only the person's own typed words, read-only, with Discard and no Send.
describe.each<'ios' | 'android'>(['ios', 'android'])('held-work panel on %s', (os) => {
  beforeEach(() => {
    setPlatform(os);
    const key = resumeDraftKey(confirmed(), 'notice', 'chapter-notices')!;
    writeResumeDraft(key, { title: 'Picnic plan', body: 'Bring the banner', locale: 'en', audienceValue: 'chapter:chapter-a', warning: null,
      attempt: { title: 'Picnic plan', body: 'Bring the banner', locale: 'en', operationKey: 'hidden-operation-key' } });
  });

  it('shows the typed words with Discard and no Send after status 0, and discard removes them', async () => {
    screen = await render(h(HeldWorkKeptPanel));
    expect(text()).not.toContain('Bring the banner');
    noteResumeDraftReadFailure({ status: 0, message: 'Failed to fetch' });
    syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    screen = await render(h(HeldWorkKeptPanel));
    expect(text()).toContain('Picnic plan');
    expect(text()).toContain('Bring the banner');
    expect(text()).toContain('This may already have been sent.');
    expect(text()).not.toContain('hidden-operation-key');
    expect(text()).not.toContain('chapter:chapter-a');
    expect(screen.container.querySelector('textarea')).toBeNull();
    await press(getExposed(screen.container, 'Discard'));
    expect(text()).not.toContain('Bring the banner');
    const key = resumeDraftKey(confirmed(), 'notice', 'chapter-notices')!;
    syncResumeDraftContext(confirmed());
    expect(readResumeDraft(key)).toBeNull();
  });

  // Ledger 681: a visible Discard the holder will refuse must read disabled.
  it('disables Discard while the item\u2019s send is pending, with the uncertainty line showing', async () => {
    const key = resumeDraftKey(confirmed(), 'workflowReminder', 'task:task-a')!;
    const sendKey = resumeDraftKey(confirmed(), 'workflowReminderSend', 'task:task-a')!;
    writeResumeDraft(key, { open: true, date: 0, chosen: true, note: 'Call the committee member', step: null });
    writeResumeDraft(sendKey, { failed: false, saved: false }, true);
    noteResumeDraftReadFailure({ status: 0, message: 'Failed to fetch' });
    syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    screen = await render(h(HeldWorkKeptPanel));
    expect(text()).toContain('Call the committee member');
    expect(text()).toContain('This may already have been sent.');
    const discards = [...screen.container.querySelectorAll('[aria-label="Discard"]')];
    expect(discards.some(node => node.getAttribute('aria-disabled') === 'true')).toBe(true);
    // #9460: and says why.
    expect(discards.find(node => node.getAttribute('aria-disabled') === 'true')!.getAttribute('aria-description'))
      .toBe('Still sending. You can discard this once the send finishes or fails.');
    await press(discards.find(node => node.getAttribute('aria-disabled') === 'true')!);
    expect(text()).toContain('Call the committee member');
    expect(text()).toContain('Still sending. You can discard this once the send finishes or fails.');
  });

  it('stays empty after a real refusal', async () => {
    noteResumeDraftReadFailure({ status: 403, code: '42501' });
    syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    screen = await render(h(HeldWorkKeptPanel));
    expect(text()).not.toContain('Bring the banner');
  });
});

it('archives confirmed-unsent words only after confirmation and restores them without a send', async () => {
  const key = resumeDraftKey(confirmed(), 'notice', 'chapter-notices')!;
  const draft: NoticeResumeDraft = { title: 'Picnic plan', body: 'Bring the banner', locale: 'en',
    audienceValue: 'chapter:chapter-a', warning: null, attempt: null };
  const originalEntry = writeResumeDraft(key, draft)!;
  noteResumeDraftReadFailure({ status: 0, message: 'Failed to fetch' });
  syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
  screen = await render(h(HeldWorkKeptPanel));
  await press(getExposed(screen.container, 'Archive'));
  await press(getExposed(screen.container, 'Cancel'));
  expect(text()).toContain(draft.body);
  await press(getExposed(screen.container, 'Archive'));
  await press(getExposed(screen.container, 'Confirm archive'));
  expect(text()).not.toContain(draft.body);
  await press(getExposed(screen.container, 'Archived drafts'));
  expect(text()).toContain(draft.body);
  expect(text()).not.toContain(draft.audienceValue);
  await press(getExposed(screen.container, 'Restore'));
  expect(text()).toContain(draft.body);
  expect(readResumeDraft(key)).toBeNull();
  syncResumeDraftContext(confirmed());
  expect(readResumeDraft(key)?.value).toEqual(draft);
  expect(settleResumeDraft(originalEntry, null)).toBe(false);
  expect(readResumeDraft(key)?.value).toEqual(draft);
});

async function archiveReminderInSpanish() {
  port.app.memberLanguage = 'es';
  const key = resumeDraftKey(confirmed(), 'workflowReminder', 'task:task-a')!;
  const draft = { open: true, date: 0, chosen: true, note: 'Llamar al representante', step: null };
  writeResumeDraft(key, draft);
  noteResumeDraftReadFailure({ status: 0 });
  syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
  screen = await render(h(HeldWorkKeptPanel));
  await press(getExposed(screen.container, 'Archivar'));
  expect(text()).toContain('¿Archivar este borrador?');
  await press(getExposed(screen.container, 'Confirmar archivo'));
  expect(text()).not.toContain(draft.note);
  await screen.unmount();
  screen = null;
  return { key, draft };
}

it('offers the Spanish archive in Account only after the original scope is confirmed', async () => {
  const { key, draft } = await archiveReminderInSpanish();
  screen = await render(h(HeldWorkArchiveCard));
  expect(text()).not.toContain('Borradores archivados');
  syncResumeDraftContext(confirmed());
  await screen.rerender(h(HeldWorkArchiveCard));
  await press(getExposed(screen.container, 'Mostrar borradores archivados'));
  expect(text()).toContain(draft.note);
  expect(readResumeDraft(key)).toBeNull();
  port.app.locked = true;
  await screen.rerender(h(HeldWorkArchiveCard));
  expect(text()).not.toContain(draft.note);
  port.app.locked = false;
  await screen.rerender(h(HeldWorkArchiveCard));
  await press(getExposed(screen.container, 'Mostrar borradores archivados'));
  await press(getExposed(screen.container, 'Restaurar'));
  expect(readResumeDraft(key)?.value).toEqual(draft);
  expect(text()).not.toContain('Borradores archivados');
});

it('does not replace a newer draft, and retires the archive after a campaign switch', async () => {
  const { key, draft } = await archiveReminderInSpanish();
  syncResumeDraftContext(confirmed());
  const newer = writeResumeDraft(key, { ...draft, note: 'Otra nota' })!;
  screen = await render(h(HeldWorkArchiveCard));
  await press(getExposed(screen.container, 'Mostrar borradores archivados'));
  const restore = getExposed(screen.container, 'Restaurar');
  expect(restore.getAttribute('aria-disabled')).toBe('true');
  await press(restore);
  expect(readResumeDraft(key)).toBe(newer);
  syncResumeDraftContext({ ...confirmed(), chapterMemberships: [{ chapterID: 'chapter-b', selected: true }] });
  await screen.rerender(h(HeldWorkArchiveCard));
  expect(text()).not.toContain(draft.note);
  syncResumeDraftContext(confirmed());
  await screen.rerender(h(HeldWorkArchiveCard));
  expect(text()).not.toContain('Borradores archivados');
});

it('keeps the archive across token refresh but clears it for another login by the same person', async () => {
  const { draft } = await archiveReminderInSpanish();
  const samePerson = confirmed();
  syncResumeDraftContext({ ...samePerson, session: { user: { id: 'person-a' } } });
  screen = await render(h(HeldWorkArchiveCard));
  await press(getExposed(screen.container, 'Mostrar borradores archivados'));
  expect(text()).toContain(draft.note);
  syncResumeDraftContext({ ...samePerson, sessionID: '22222222-2222-4222-8222-222222222222' });
  await screen.rerender(h(HeldWorkArchiveCard));
  expect(text()).not.toContain(draft.note);
});

async function archiveFirstHeldDraft() {
  noteResumeDraftReadFailure({ status: 0 });
  syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
  screen = await render(h(HeldWorkKeptPanel));
  await press(getExposed(screen.container, 'Archive'));
  await press(getExposed(screen.container, 'Confirm archive'));
  await screen.unmount();
  screen = null;
  syncResumeDraftContext(confirmed());
}

it('keeps an archived notice when cleanup retires a different composer draft', async () => {
  const key = resumeDraftKey(confirmed(), 'notice', 'chapter-notices')!;
  const original: NoticeResumeDraft = { title: 'Older notice', body: 'Keep these words', locale: 'en',
    audienceValue: 'chapter:chapter-a', warning: null, attempt: null };
  writeResumeDraft(key, original);
  await archiveFirstHeldDraft();
  writeResumeDraft(key, { ...original, title: 'New notice', body: 'New words' });
  retireNoticeResumeDrafts('person-a', 'chapter-a');
  expect(readResumeDraft(key)).toBeNull();
  screen = await render(h(HeldWorkArchiveCard));
  await press(getExposed(screen.container, 'Show archived drafts'));
  expect(text()).toContain(original.body);
  await press(getExposed(screen.container, 'Restore'));
  expect(readResumeDraft(key)?.value).toEqual(original);
});

it('restores an archived keyword after a successful keyword save clears the newer draft', async () => {
  const key = resumeDraftKey(confirmed(), 'channelSettings', 'room-a')!;
  const sendKey = resumeDraftKey(confirmed(), 'channelSettingSend', 'room-a')!;
  writeResumeDraft(key, { keyword: 'Old keyword', duration: '8h' });
  await archiveFirstHeldDraft();
  writeResumeDraft(key, { keyword: 'New keyword', duration: '1h' });
  screen = await render(h(HeldWorkArchiveCard));
  await press(getExposed(screen.container, 'Show archived drafts'));
  expect(getExposed(screen.container, 'Restore').getAttribute('aria-disabled')).toBe('true');
  await act(async () => {
    writeResumeDraft(sendKey, { failed: false, saved: null, keywordOperation: true }, true);
    writeResumeDraft(key, { keyword: '', duration: '1h', attempted: false });
  });
  expect(getExposed(screen.container, 'Restore').getAttribute('aria-disabled')).toBe('true');
  await act(async () => { const sending = readResumeDraft(sendKey)!; settleResumeDraft(sending, null); });
  await press(getExposed(screen.container, 'Restore'));
  expect(readResumeDraft(key)?.value).toEqual({ keyword: 'Old keyword', duration: '1h' });
});

// #11120: the invitation card keeps an idle entry after both fields
// are cleared and has no Cancel, so that blank entry must not hold Restore.
it('restores an archived invitation over the blank entry the cleared card leaves behind', async () => {
  const key = resumeDraftKey(confirmed(), 'invitation', 'member-invitation')!;
  const original: InvitationResumeDraft = { fullName: 'Rosa Diaz', email: 'rosa@example.test', locale: 'en', notice: null };
  writeResumeDraft(key, original);
  await archiveFirstHeldDraft();
  writeResumeDraft(key, { ...original, fullName: 'Typing', email: '' });
  screen = await render(h(HeldWorkArchiveCard));
  await press(getExposed(screen.container, 'Show archived drafts'));
  expect(getExposed(screen.container, 'Restore').getAttribute('aria-disabled')).toBe('true');
  await act(async () => { writeResumeDraft(key, { ...original, fullName: '  ', email: '' }); });
  await press(getExposed(screen.container, 'Restore'));
  expect(readResumeDraft(key)?.value).toEqual(original);
});

// #11120: a held send from another notice in the same chapter
// retires every active notice draft when consumed, so Restore waits for it.
it('holds an archived notice while another notice of the campaign has a held send', async () => {
  const key = resumeDraftKey(confirmed(), 'notice', 'chapter-notices')!;
  const original: NoticeResumeDraft = { title: 'Older notice', body: 'Keep these words', locale: 'en',
    audienceValue: 'chapter:chapter-a', warning: null, attempt: null };
  writeResumeDraft(key, original);
  await archiveFirstHeldDraft();
  const owner = 'person-a|chapter-a';
  const held = beginNoticeSend(owner, { title: 'Other', body: 'Other words', locale: 'en', postingRole: null },
    { value: 'chapter', kind: 'chapter', chapterId: 'chapter-a', name: '' },
    { title: 'Other', body: 'Other words', locale: 'en', operationKey: 'other-operation' },
    { userID: 'person-a', isCurrent: () => true })!;
  screen = await render(h(HeldWorkArchiveCard));
  await press(getExposed(screen.container, 'Show archived drafts'));
  const restore = getExposed(screen.container, 'Restore');
  expect(restore.getAttribute('aria-disabled')).toBe('true');
  await act(async () => { updateNoticeSend(held, { busy: false, confirmed: true }); });
  await press(getExposed(screen.container, 'Restore'));
  expect(readResumeDraft(key)).toBeNull();
  await act(async () => { forgetNoticeSend(owner, held.ticket); });
  expect(getExposed(screen.container, 'Restore').getAttribute('aria-disabled')).not.toBe('true');
  await press(getExposed(screen.container, 'Restore'));
  expect(readResumeDraft(key)?.value).toEqual(original);
});

const invitationOutcomes: ReadonlyArray<{ code: string | null; uncertain: boolean }> = [
  { code: 'service-unavailable', uncertain: true },
  { code: 'failed', uncertain: true },
  { code: 'unexpected-reply', uncertain: true },
  { code: 'not-configured', uncertain: false },
  { code: 'not-permitted', uncertain: false },
  { code: 'rate-limited', uncertain: false },
  { code: null, uncertain: false },
];

const invitationLanguages: ReadonlyArray<{ platform: 'ios' | 'android'; language: 'en' | 'es' }> = [
  { platform: 'android', language: 'en' }, { platform: 'android', language: 'es' },
  { platform: 'ios', language: 'en' }, { platform: 'ios', language: 'es' },
];

describe.each(invitationLanguages)('held worker invitations on $platform in $language', ({ platform, language }) => {
  it.each(invitationOutcomes)('shows uncertainty=$uncertain for $code', async ({ code, uncertain }) => {
    setPlatform(platform);
    port.app.memberLanguage = language;
    const key = resumeDraftKey(confirmed(), 'invitation', 'member-invitation')!;
    writeResumeDraft(key, {
      fullName: 'Sam worker', email: 'sam@example.org', locale: language,
      notice: code === null ? null : { code, retryAt: null },
    });
    noteResumeDraftReadFailure({ status: 0, message: 'Failed to fetch' });
    syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });

    port.app.privacyCovered = true;
    screen = await render(h(HeldWorkKeptPanel));
    await flushAnnouncements();
    expect(text()).not.toContain('Sam worker');
    expect(directAnnouncement).not.toHaveBeenCalled();
    expect(queuedAnnouncement).not.toHaveBeenCalled();
    port.app.privacyCovered = false;
    await screen.rerender(h(HeldWorkKeptPanel));

    expect(text()).toContain(language === 'es' ? 'Invitación sin enviar' : 'Unsent invitation');
    expect(text()).toContain('Sam worker');
    expect(text()).toContain('sam@example.org');
    const warning = language === 'es' ? 'Es posible que esto ya se haya enviado.' : 'This may already have been sent.';
    expect(text().includes(warning)).toBe(uncertain);
    await flushAnnouncements();
    const spoken = platform === 'ios' ? queuedAnnouncement : directAnnouncement;
    expect(spoken.mock.calls.map(([message]) => message)).toEqual(uncertain ? [warning] : []);
    expect(platform === 'ios' ? directAnnouncement : queuedAnnouncement).not.toHaveBeenCalled();

    await screen.rerender(h(HeldWorkKeptPanel));
    await flushAnnouncements();
    expect(spoken.mock.calls.map(([message]) => message)).toEqual(uncertain ? [warning] : []);
  });
});
