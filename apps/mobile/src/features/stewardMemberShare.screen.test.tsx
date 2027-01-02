// @vitest-environment jsdom
// #14158 (AS2, AS5): on the case they hold, a Steward sees what
// the case has before a meeting, starts a note on what was agreed, and sends
// the member only the parts they choose, word for word as previewed.
import { createElement as h, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agreedNoteOutline, stewardMeetingGuide } from '../../../../src/lib/stewardMeetingGuide.js';
import { fillShareWords, stewardMemberShare } from '../../../../src/lib/stewardMemberShare.js';
import type { NativeLanguage } from '../lib/nativeUiCopy';
import type { MemberCaseDetail } from '../models/member';
import { liveRegionOf } from '../testing/liveRegion';
import { AccessibilityInfo, exposedNames, getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { aloud } from '../testing/uiStandIn';
import { clearHeldDrafts, signIn } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import palette from '../theme/palette.json';
import { StewardCaseNoteCard, type StewardNoteReread } from './StewardCaseNoteCard';

type Reply = { data: unknown; error: unknown; status?: number };
const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  keys: 0,
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<Reply>>(),
}));
vi.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: vi.fn() }), router: { push: vi.fn() } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `key-${++port.keys}` }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => [] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../testing/retainedDraftHarness');
  return { useApp: () => ({ ...appProviderStandIn.useApp(), memberLanguage: port.language, regionalFormats: { country: 'US', dateOrder: 'MDY', clock: 'h12' } }) };
});
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.rpc })), getSupabaseClient: () => ({ rpc: port.rpc }) }));
vi.mock('../services/peerConversations', () => ({ peerConversationsChanged: vi.fn() }));

const note = async (): Promise<StewardNoteReread> => 'saved';
const agreed = `${agreedNoteOutline('en')}\nThe shift moves back on Monday.`;
const detail: MemberCaseDetail = {
  item: { id: 'case-1', ownerID: 'member-a', reference: 'GR-1', title: 'Overtime', deadline: '2999-02-01', caseType: 'Pay', step: 'Step 1', status: 'active', updatedAt: '2026-12-10T12:00:00Z', timeZone: 'America/New_York' },
  articles: 'Article 12',
  deadlines: [{ id: 'd1', kind: 'procedure', label: 'Step 2', due_at: '2999-01-08T17:00:00Z', status: 'active', time_zone: 'America/New_York' }],
  updates: [
    { id: 'n1', caseID: 'case-1', body: 'PRIVATE-LOOKING NOTE about strategy', createdAt: '2026-12-20T15:00:00Z' },
    { id: 'n2', caseID: 'case-1', body: agreed, createdAt: '2026-12-22T15:00:00Z' },
  ],
};
const ok = (data: unknown): Reply => ({ data, error: null, status: 200 });
const refused = (code: string, fields: { details?: string; hint?: string; message?: string } = {}, status = 403): Reply =>
  ({ data: null, status, error: { code, message: fields.message ?? 'refused', details: fields.details ?? null, hint: fields.hint ?? null } });
const recipients = ok({ recipients: [{ userId: 'member-a', name: 'Lena O.', initials: 'LO', named: true }] });
let list: () => Promise<Reply>;
let send: () => Promise<Reply>;
const sent = () => port.rpc.mock.calls.filter(([name]) => name === 'send_steward_message').map(([, args]) => args);

function CaseScreen({ shown = detail, files = [{ id: 'f1', filename: 'warning.pdf' }] }: { shown?: MemberCaseDetail; files?: { id: string; filename: string }[] | null }) {
  const [asked, setAsked] = useState(0);
  return h('div', null,
    h('button', { onClick: () => setAsked((count) => count + 1) }, 'Record what was agreed'),
    h(StewardCaseNoteCard, { caseID: 'case-1', agreedRequest: asked, onSaved: note, onRefresh: note }));
}
let view: Rendered | null = null;
const show = async (props: Parameters<typeof CaseScreen>[0] = {}) => { view = await render(h(CaseScreen, props)); };
const seen = () => view!.container.textContent ?? '';
const names = () => exposedNames(view!.container);
const get = (name: string) => getExposed(view!.container, name);
const tap = (name: string) => press(get(name));
const words = (language: NativeLanguage = port.language) => stewardMemberShare(language);
const say = (text: string) => fillShareWords(text, { name: 'Lena O.' });
// The page names the member; what is said aloud does not.
const announced: string[] = [];
const heard = async (text: string) => {
  await vi.waitFor(() => expect([...aloud, ...announced]).toContain(fillShareWords(text, { name: port.language === 'es' ? 'esta persona' : 'this person' })));
  expect([...aloud, ...announced].filter((line) => line.includes('Lena'))).toEqual([]);
};
const preview = () => view!.container.querySelector('[data-testid="member-share-preview"]')?.textContent ?? '';

beforeEach(() => {
  aloud.length = 0; announced.length = 0;
  vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation((...args: unknown[]) => { announced.push(String(args[0])); });
  signIn('chapter');
  port.language = 'en';
  port.keys = 0;
  list = async () => recipients;
  send = async () => ok({ via: 'steward', conversationId: 'c1', messageId: 'm1' });
  port.rpc.mockReset().mockImplementation(async (name) => (name === 'list_steward_message_recipients' ? list() : name === 'send_steward_message' ? send() : ok({ id: 'n3' })));
});
afterEach(async () => { await view?.unmount(); view = null; clearHeldDrafts(); });

it('does not start the outline again when the note card comes back', async () => {
  view = await render(h(StewardCaseNoteCard, { caseID: 'case-1', agreedRequest: 1, onSaved: note, onRefresh: note }));
  expect(view.container.querySelector('textarea')!.value).toBe('');
});
