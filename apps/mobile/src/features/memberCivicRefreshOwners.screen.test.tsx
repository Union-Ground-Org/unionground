// @vitest-environment jsdom
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { act, cloneElement, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeUiText } from '../lib/nativeUiCopy';
import palette from '../theme/palette.json';
import type * as CampaignRegistryModule from '../services/campaignRegistry';

const port = vi.hoisted(() => ({ chapter: 'chapter-a', auth: null as Promise<void> | null,
  read: null as Promise<void> | null, reads: 0, failHours: true }));
function app() { return { mode: 'authenticated', session: { user: { id: 'person-a' }, access_token: 'fixture-a' },
  organizationID: 'org-a', dashboard: { member: { id: 'person-a', chapterID: port.chapter, language: 'en' } },
  chapterMemberships: [{ chapterID: port.chapter, selected: true }], authorizedRoles: ['admin'], chapterRoles: ['admin'],
  organizationRoles: [], chosenStaffRole: 'admin', memberLanguage: 'en', resumeDraftReads: { dashboard: true, memberships: true, staff: true } }; }
async function read() { port.reads++; if (port.read) await port.read; }
// The survey card, the unit editors (#9240 pull request D), the campaign draft and Be heard (pull request C) import the shared draft hook, whose attempt keys come from expo-crypto.
// CaseRowOpens (#12816) draws a chevron; the icon set does not load under Node.
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
// #13433: Be heard draws the chapter desk's Pareto chart (react-native-svg).
vi.mock('react-native-svg', () => ({ default: () => null, Line: () => null, Polyline: () => null, Rect: () => null, Text: () => null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useIsFocused: () => true, useNavigation: () => ({ setOptions: vi.fn() }) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => vi.fn() }));
vi.mock('../services/attachments', () => ({ pickAuthorizedDocument: vi.fn() }));
vi.mock('../services/privateFileAccess', () => ({ PrivateFileError: class extends Error {}, requestPrivateFileInspection: vi.fn(), downloadPrivateObjectToFile: vi.fn(), privateFileApiOrigin: () => 'https://portal-test.invalid' }));
vi.mock('../lib/pulseFigures', () => ({ NativeStepUpPrompt: () => null }));
vi.mock('../components/SignaturePad', () => ({ SignaturePad: () => null }));
vi.mock('../services/unitSettings', () => ({ loadNativeUnitSettings: vi.fn(), loadNativeUnitEditor: vi.fn(), saveNativeUnitWorkload: vi.fn(), saveNativeUnitOverrides: vi.fn(), saveNativeChapterUnitSettings: vi.fn() }));
// The provider syncs the draft holder on every render; the campaign draft holds its work there (#9240 pull request C).
vi.mock('../state/AppProvider', async () => {
  const { syncResumeDraftContext } = await import('../lib/resumeDraftHolder');
  return { useApp: () => { const value = app(); syncResumeDraftContext(value); return value; } };
});
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(), select: vi.fn() } }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null,
  captureSessionWriter: () => ({ ...stubSessionWriter(() => null, 'person-a'),
    check: async (): Promise<'current'> => { if (port.auth) await port.auth; return 'current'; } }) }));
vi.mock('../services/livedIn', () => ({ loadMobileStewardAppointmentsDesk: async () => {
  await read(); if (port.failHours) { port.failHours = false; throw new Error('Transport unavailable'); }
  return { availability: { timezone: 'America/New_York', accepting: false, windows: [], blackouts: [], minNoticeMinutes: 240 } };
} }));
vi.mock('../services/campaignRegistry', async original => ({ ...await original<typeof CampaignRegistryModule>(),
  loadCampaignRegistryPage: async () => { await read(); return { campaigns: [], counts: { all: 0, draft: 0, open: 0, closed: 0 }, nextCursor: null, canManageChapter: false, canManageUnion: false }; },
  saveMobileCampaignDraft: async () => { throw new Error('Transport unavailable'); },
}));
import { AppointmentHoursCard } from './AppointmentHoursCard';
import { LiveCampaignsScreen } from './LiveFeatureScreens';
import { CampaignDraftCard } from './CampaignDraftCard';

let view: Rendered | null = null;
const releases = new Set<() => void>();
function held() { let release = () => {}; const promise = new Promise<void>(resolve => { release = resolve; }); releases.add(release); return { promise, release }; }
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
beforeEach(() => { Object.assign(port, { chapter: 'chapter-a', auth: null, read: null, reads: 0, failHours: true }); });
afterEach(async () => { await act(async () => { for (const release of releases) release(); }); releases.clear(); await view?.unmount(); view = null; setPlatform('ios'); syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null }); });

describe.each(['ios', 'android'] as const)('worker/civic read-only continuation on %s', platform => {
  it.each(['hours', 'campaigns'] as const)('%s keeps the newer workspace read when old Auth returns', async family => {
    setPlatform(platform);
    const element = family === 'hours' ? h(AppointmentHoursCard, { t: nativeUiText('en') }) : h(LiveCampaignsScreen);
    view = await render(element); await settle();
    const auth = held(); port.auth = auth.promise;
    await press(getExposed(view.container, family === 'hours' ? 'Try again' : 'Refresh')); await settle();
    const next = held(); port.read = next.promise; port.chapter = 'chapter-b';
    await view.rerender(cloneElement(element)); await settle(); const currentReads = port.reads;
    await act(async () => auth.release()); await settle();
    expect(port.reads).toBe(currentReads);
    await act(async () => next.release()); await settle();
    if (family === 'hours') expect(view.container.textContent).toContain('Paused');
    else expect(view.container.textContent).not.toContain('Loading campaigns');
  });
  it('does not call an old draft parent after its list-check Auth wait', async () => {
    setPlatform(platform); const saved = vi.fn(); const element = h(CampaignDraftCard, { canManageChapter: true, canManageUnion: false, onSaved: saved });
    view = await render(element); await press(getExposed(view.container, 'Write a draft'));
    await type(getExposed(view.container, 'Title in English'), 'A retained campaign'); await type(getExposed(view.container, 'Required quorum'), '25');
    await type(getExposed(view.container, 'Choice 1'), 'Yes'); await type(getExposed(view.container, 'Choice 2'), 'No');
    await press(getExposed(view.container, 'Save draft')); await settle();
    // The look after the lost answer has read the list again itself (#16114).
    saved.mockClear();
    const auth = held(); port.auth = auth.promise;
    await press(getExposed(view.container, 'Check the campaign list')); await settle();
    port.chapter = 'chapter-b'; await view.rerender(cloneElement(element)); await settle();
    await act(async () => auth.release()); await settle(); expect(saved).not.toHaveBeenCalled();
  });
});
