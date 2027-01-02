import { stubSessionWriter } from '../../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessibilityEscape, getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';
import type { loadMobileCollectiveActions, saveMobileCollectiveAction } from '../../services/supabase';

// BUG-UG-COLLECTIVE-ACTION-GOAL-FIXED-AT-100-20261111 (#8220),
// executed on the shared stand-in (#8319): the phone's Create action form
// asked for no goal and saved every new collective action with 100.
const api = vi.hoisted(() => ({ load: vi.fn<typeof loadMobileCollectiveActions>(), save: vi.fn<typeof saveMobileCollectiveAction>() }));
// #9166: the signed-in person's roles, per test (an organization admin by default).
const app = vi.hoisted(() => ({ authorizedRoles: ['admin'], organizationRoles: ['admin'], chapterID: 'chapter-1', language: 'en' as 'en' | 'es' }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', async () => ({ ...await import('../../testing/uiStandIn'), ...await import('../../components/optionPicker') }));
const picker = vi.hoisted(() => ({ instant: 0 }));
vi.mock('../../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Los_Angeles' }) }));
vi.mock('../../lib/nativeDateTimePicker', async () => {
  const { Pressable } = await import('../../testing/reactNativeStandIn');
  return {
    loadNativeDateTimePicker: () => ({ mode, timeZoneName, onChange }: import('../../lib/nativeDateTimePicker').NativeDateTimePickerProps) =>
      h(Pressable, { accessibilityLabel: `${mode} ${timeZoneName}`, onPress: () => onChange({ type: 'set', nativeEvent: { timestamp: picker.instant } }) }),
  };
});
vi.mock('../../lib/windowInsets', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => undefined, queueAccessibilityAnnouncement: () => () => undefined }));
vi.mock('./ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: app.language, dashboard: { member: { id: 'admin-1', chapterID: 'chapter-1' } }, previewHat: null, authorizedRoles: app.authorizedRoles,
  chapterMemberships: [{ chapterID: app.chapterID, organizationID: 'org-1', selected: true }], organizationID: 'org-1', organizationRoles: app.organizationRoles,
}) }));
vi.mock('../../services/supabase', () => ({ captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => null, session?.user?.id ?? 'member-a'),
  loadMobileCollectiveActions: api.load, saveMobileCollectiveAction: api.save,
  loadMobileOrganizationIntelligenceSnapshot: vi.fn(), requestMobileCollectiveActionExport: vi.fn(), saveMobileOrganizationChartNode: vi.fn(),
  saveMobileOrganizationRelationship: vi.fn(), saveMobileOrganizationTimelineEvent: vi.fn(), saveMobileOrganizationTopicProgress: vi.fn(),
  toggleMobileCollectiveActionParticipation: vi.fn(),
}));

import { CollectiveActionsScreen } from './OrganizationIntelligenceScreens';
import { KeptDraftsContext, useKeptDrafts } from '../../lib/keptDrafts';
import { useApp } from '../../state/AppProvider';
import { nativeUiText } from '../../lib/nativeUiCopy';

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount(); screen = null; setPlatform('ios'); api.load.mockReset(); api.save.mockReset();
  app.authorizedRoles = ['admin']; app.organizationRoles = ['admin']; app.chapterID = 'chapter-1'; app.language = 'en';
});

it.each<{ language: 'en' | 'es'; labels: string[] }>([
  { language: 'en', labels: ['Petition', 'Published', 'Rally', 'Draft', 'Picket', 'Closed', 'Meeting', 'Cancelled'] },
  { language: 'es', labels: ['Petición', 'Publicada', 'Concentración', 'Borrador', 'Piquete', 'Cerrada', 'Reunión', 'Cancelada'] },
])('shows collective action types and statuses in $language', async ({ language, labels }) => {
  app.language = language;
  api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [
    { id: '1', kind: 'petition', status: 'published', title: 'Safe staffing' },
    { id: '2', kind: 'rally', status: 'draft', title: 'Fair pay' },
    { id: '3', kind: 'picket', status: 'closed', title: 'Workplace safety' },
    { id: '4', kind: 'meeting', status: 'cancelled', title: 'Contract meeting' },
    { id: '5', kind: 'other', status: 'published', title: 'Volunteer day' },
  ].map((action) => ({ ...action, summary: '', targetCount: 50, participantCount: 0, viewerCanJoin: false })) });
  screen = await render(h(CollectiveActionsScreen));
  await act(async () => { await Promise.resolve(); });
  const contents = screen.container.textContent ?? '';
  for (const label of labels) expect.soft(contents).toContain(label);
  expect(contents).not.toMatch(/petitionpublished|rallydraft|picketclosed|meetingcancelled|otherpublished/);
  // Record 12808: the catch-all type is left out rather than shown on most cards.
  expect(contents).not.toMatch(/Other action|Otra acción/);
});

describe.each(['ios', 'android'] as const)('Create action on %s', (os) => {
  it('saves a non-petition draft without publishing it', async () => {
    setPlatform(os);
    api.load.mockResolvedValue({ organizationId: 'org-1', actions: [], hasMore: false });
    screen = await render(h(CollectiveActionsScreen));
    await press(getExposed(screen.container, 'Create action'));
    await press(getExposed(screen.container, 'Action type: Rally'));
    await type(getExposed(screen.container, 'Title'), 'Staffing rally');
    await type(getExposed(screen.container, 'Summary'), 'Meet outside');
    await type(getExposed(screen.container, /^Participation goal/), '61');
    await press(getExposed(screen.container, 'Save draft'));
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]?.[2]).toEqual({
      p_id: null, p_chapter_id: null, p_action_kind: 'rally', p_title: 'Staffing rally', p_summary: 'Meet outside',
      p_status: 'draft', p_target_count: 61, p_starts_at: null, p_ends_at: null,
    });
  });

  it('saves the participation goal the person typed', async () => {
    setPlatform(os);
    api.load.mockResolvedValue({ organizationId: 'org-1', actions: [], hasMore: false });
    api.save.mockResolvedValue(undefined);
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    await press(getExposed(screen.container, 'Create action'));
    await press(getExposed(screen.container, 'Status: Published'));
    await type(getExposed(screen.container, 'Title'), 'Staffing pledge');
    await type(getExposed(screen.container, 'Summary'), 'Sign the staffing pledge');
    // No goal, or one the server would refuse, publishes nothing.
    for (const goal of ['', '0', '1000001', 'sixty']) {
      await type(getExposed(screen.container, /^Participation goal/), goal);
      await press(getExposed(screen.container, 'Publish action'));
    }
    expect(api.save).not.toHaveBeenCalled();
    await type(getExposed(screen.container, /^Participation goal/), '61');
    await press(getExposed(screen.container, 'Publish action'));
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]?.[2]).toMatchObject({ p_title: 'Staffing pledge', p_target_count: 61 });
  });

  it("lets the action's editor change its goal, resending the action as it is", async () => {
    setPlatform(os);
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [{
      id: 'a-1', kind: 'petition', status: 'published', title: 'Safe staffing', summary: 'Sign by Friday.', chapterId: 'chapter-1',
      targetCount: 100, participantCount: 12, viewerCanEdit: true, startsAt: '2026-11-12T14:00:00Z', endsAt: null,
    }] });
    api.save.mockResolvedValue(undefined);
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    await press(getExposed(screen.container, 'Change goal'));
    for (const goal of ['', '-5', '6.5']) {
      await type(getExposed(screen.container, 'Participation goal'), goal);
      await press(getExposed(screen.container, 'Save goal'));
    }
    expect(api.save).not.toHaveBeenCalled();
    await type(getExposed(screen.container, 'Participation goal'), '75');
    await press(getExposed(screen.container, 'Save goal'));
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]?.[2]).toEqual({
      p_id: 'a-1', p_chapter_id: 'chapter-1', p_action_kind: 'petition', p_title: 'Safe staffing', p_summary: 'Sign by Friday.',
      p_status: 'published', p_target_count: 75, p_starts_at: '2026-11-12T14:00:00Z', p_ends_at: null,
    });
  });
});

// #13866: exercise the real list, editor, scoped save and system date field.
const platforms: Array<'ios' | 'android'> = ['ios', 'android'];
const languages: Array<'en' | 'es'> = ['en', 'es'];
describe.each(platforms)('Action editor on %s', os => {
  const existing = {
    id: 'event', chapterId: 'chapter-1', kind: 'rally', title: 'West hall', summary: 'Meet by the main entrance.',
    status: 'published', targetCount: 42, participantCount: 7, viewerCanEdit: true,
    startsAt: '2026-12-15T02:30:00Z', endsAt: '2026-12-15T04:30:00Z',
  };
  async function mount(editable = true) {
    setPlatform(os);
    api.load.mockResolvedValue({ organizationId: 'org-1', actions: [{ ...existing, viewerCanEdit: editable }], hasMore: false });
    screen = await render(h(CollectiveActionsScreen));
    return screen.container;
  }

  it.each(languages)('edits, closes and cancels only the selected action in %s', async language => {
    app.language = language;
    const t = nativeUiText(language);
    const view = await mount();
    const tap = (name: string) => press(getExposed(view, name));
    const es = language === 'es';
    for (const status of ['closed', 'cancelled']) {
      await tap(t('Edit action'));
      expect(view.textContent).toContain('PST');
      await type(getExposed(view, t('Title')), 'East hall');
      await type(getExposed(view, t('Summary')), 'Bring a sign.');
      await type(getExposed(view, t('Participation goal (people)')), '83');
      await tap(es ? 'Tipo de acción: Piquete' : 'Action type: Picket');
      await tap(status === 'closed' ? (es ? 'Estado: Cerrada' : 'Status: Closed') : (es ? 'Estado: Cancelada' : 'Status: Cancelled'));
      await tap(t('Save action'));
      expect(api.save).toHaveBeenLastCalledWith(expect.anything(), 'admin', {
        p_id: 'event', p_chapter_id: 'chapter-1', p_title: 'East hall', p_summary: 'Bring a sign.',
        p_status: status, p_target_count: 83, p_action_kind: 'picket',
        p_starts_at: existing.startsAt, p_ends_at: existing.endsAt,
      });
    }
    expect(api.save).toHaveBeenCalledTimes(2);
  });

  it('uses the group zone for both picker steps, blocks reversed dates and keeps a failed draft for retry', async () => {
    const view = await mount();
    const tap = (name: string | RegExp) => press(getExposed(view, name));
    const choose = async (field: string, iso: string) => {
      picker.instant = Date.parse(iso);
      await tap(new RegExp('^' + field + ':'));
      if (os === 'android') {
        await tap('date America/Los_Angeles');
        await tap('time America/Los_Angeles');
      } else await tap('datetime America/Los_Angeles');
    };
    await tap('Create action');
    await type(getExposed(view, 'Title'), 'Winter drive');
    await type(getExposed(view, 'Summary'), 'Collect coats');
    await type(getExposed(view, 'Participation goal (people)'), '50');
    await tap('Action type: Other action');
    await choose('Starts', existing.endsAt);
    expect(getExposed(view, /^Starts: .*14.*8:30 PM PST/)).toBeTruthy();
    await choose('Ends', existing.startsAt);
    await tap('Save draft');
    expect(view.textContent).toContain('The end cannot be before the start.');
    expect(api.save).not.toHaveBeenCalled();
    await tap('Clear start');
    await tap('Clear end');
    await choose('Starts', existing.startsAt);
    await choose('Ends', existing.endsAt);
    api.save.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    await tap('Save draft');
    expect(view.textContent).toContain('The action could not be completed.');
    await tap('Save draft');
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1]?.[2]).toEqual({
      p_id: null, p_chapter_id: null, p_action_kind: 'other', p_title: 'Winter drive', p_summary: 'Collect coats',
      p_status: 'draft', p_target_count: 50, p_starts_at: '2026-12-15T02:30:00.000Z', p_ends_at: '2026-12-15T04:30:00.000Z',
    });
  });

  it('offers no edit without the row grant, and no authoring under worker', async () => {
    const view = await mount(false);
    expect(view.textContent).not.toContain('Edit action');
    await press(getExposed(view, 'Create action'));
    app.authorizedRoles = []; app.organizationRoles = [];
    await screen!.rerender(h(CollectiveActionsScreen));
    expect(view.textContent).not.toMatch(/Edit action|Create action|Save draft/);
    expect(api.save).not.toHaveBeenCalled();
  });
});

// BUG-UNIONGROUND-CHAPTER-PRESIDENT-CANNOT-START-A-PETITION-20261118 (#9166):
// the card offered Join on every published action, so once the server refuses
// a join from outside the action's chapter the button would only fail.
const JOIN_PLATFORMS: Array<'ios' | 'android'> = ['ios', 'android'];
describe.each(JOIN_PLATFORMS)('Join on %s', (os) => {
  it("offers Join only where the server allows it, and keeps Withdraw for a participant", async () => {
    setPlatform(os);
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [
      { id: 'a-other', kind: 'petition', status: 'published', title: 'Other campaign petition', summary: 'Campaign A only.', chapterId: 'chapter-a', targetCount: 50, participantCount: 3, viewerCanEdit: true, viewerCanJoin: false },
      { id: 'a-joined', kind: 'petition', status: 'published', title: 'Joined before', summary: 'Signed earlier.', chapterId: 'chapter-a', targetCount: 50, participantCount: 4, viewerParticipation: 'signature', viewerCanEdit: true, viewerCanJoin: false },
      { id: 'org-wide', kind: 'petition', status: 'published', title: 'Whole organization petition', summary: 'Everyone.', chapterId: null, targetCount: 50, participantCount: 9, viewerCanEdit: true, viewerCanJoin: true },
      { id: 'unstated', kind: 'petition', status: 'published', title: 'Older server petition', summary: 'No join rule sent.', chapterId: null, targetCount: 50, participantCount: 2, viewerCanEdit: true },
    ] });
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    const text = screen.container.textContent ?? '';
    expect(text.split("Only workers of this action's campaign can join it.")).toHaveLength(2);
    expect((text.match(/Join action/g) ?? []).length).toBe(2);
    expect((text.match(/Withdraw/g) ?? []).length).toBe(1);
  });
});

// BUG-UG-CHAPTER-PRESIDENT-CANNOT-START-A-PETITION-20261118 (#9166):
// a President granted for the chapter only wore Member on this screen, so the
// server answered no manage scope, and every new action was saved for the
// whole organization, which save_digital_action refuses a chapter grant.
const CHAPTER_PLATFORMS: Array<'ios' | 'android'> = ['ios', 'android'];
const CHAPTER_NOTE = 'Actions you create here are for your campaign.';
describe.each(CHAPTER_PLATFORMS)('Collective actions for a Campaign chair on %s', (os) => {
  it('wears the campaign hat, says the action is for the campaign, and saves it for the campaign', async () => {
    setPlatform(os);
    app.authorizedRoles = ['vp']; app.organizationRoles = [];
    api.load.mockResolvedValue({ organizationId: 'org-1', manageScope: 'chapter', manageChapterId: 'chapter-1', authoringHats: ['vp'], actions: [], hasMore: false });
    api.save.mockResolvedValue(undefined);
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    expect(api.load).toHaveBeenCalledWith('vp');
    expect(screen.container.textContent).toContain(CHAPTER_NOTE);
    await press(getExposed(screen.container, 'Create action'));
    await press(getExposed(screen.container, 'Status: Published'));
    await type(getExposed(screen.container, 'Title'), 'Safer break room');
    await type(getExposed(screen.container, 'Summary'), 'Sign for a safer break room');
    await type(getExposed(screen.container, /^Participation goal/), '40');
    await press(getExposed(screen.container, 'Publish action'));
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]?.[1]).toBe('vp');
    expect(api.save.mock.calls[0]?.[2]).toMatchObject({ p_id: null, p_chapter_id: 'chapter-1', p_action_kind: 'petition', p_title: 'Safer break room', p_status: 'published', p_target_count: 40 });
  });

  it("edits its campaign's action under the campaign hat and keeps the action in the campaign", async () => {
    setPlatform(os);
    app.authorizedRoles = ['vp']; app.organizationRoles = [];
    api.load.mockResolvedValue({ organizationId: 'org-1', manageScope: 'chapter', manageChapterId: 'chapter-1', hasMore: false, actions: [{
      id: 'a-1', kind: 'petition', status: 'published', title: 'Safer break room', summary: 'Sign by Friday.', chapterId: 'chapter-1',
      targetCount: 40, participantCount: 6, viewerCanEdit: true, viewerCanJoin: true, startsAt: null, endsAt: null,
    }] });
    api.save.mockResolvedValue(undefined);
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    await press(getExposed(screen.container, 'Change goal'));
    await type(getExposed(screen.container, 'Participation goal'), '60');
    await press(getExposed(screen.container, 'Save goal'));
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]?.[1]).toBe('vp');
    expect(api.save.mock.calls[0]?.[2]).toMatchObject({ p_id: 'a-1', p_chapter_id: 'chapter-1', p_target_count: 60 });
  });

  it('keeps an organization-wide officer on the organization hat, saving for the whole organization', async () => {
    setPlatform(os);
    app.authorizedRoles = ['vp', 'steward']; app.organizationRoles = ['vp'];
    api.load.mockResolvedValue({ organizationId: 'org-1', manageScope: 'organization', manageChapterId: null, actions: [], hasMore: false });
    api.save.mockResolvedValue(undefined);
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    expect(api.load).toHaveBeenCalledWith('vp');
    expect(screen.container.textContent).not.toContain(CHAPTER_NOTE);
    await press(getExposed(screen.container, 'Create action'));
    await press(getExposed(screen.container, 'Status: Published'));
    await type(getExposed(screen.container, 'Title'), 'Staffing pledge');
    await type(getExposed(screen.container, 'Summary'), 'Sign the staffing pledge');
    await type(getExposed(screen.container, /^Participation goal/), '61');
    await press(getExposed(screen.container, 'Publish action'));
    expect(api.save.mock.calls[0]?.[2]).toMatchObject({ p_chapter_id: null, p_target_count: 61 });
  });

  it('offers no form when the server gives the campaign hat no scope', async () => {
    setPlatform(os);
    app.authorizedRoles = ['steward']; app.organizationRoles = [];
    api.load.mockResolvedValue({ organizationId: 'org-1', manageScope: null, manageChapterId: null, authoringHats: [], actions: [], hasMore: false });
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    expect(api.load).toHaveBeenCalledWith('steward');
    expect(screen.container.textContent).not.toContain('Create action');
  });

  it('reads the list again after a campaign switch under the same hat, and offers the form for the new campaign', async () => {
    setPlatform(os);
    app.authorizedRoles = ['vp']; app.organizationRoles = [];
    api.load.mockResolvedValueOnce({ organizationId: 'org-1', manageScope: 'chapter', manageChapterId: 'chapter-1', actions: [], hasMore: false });
    api.save.mockResolvedValue(undefined);
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    expect(screen.container.textContent).toContain(CHAPTER_NOTE);
    // The person switches to a second chapter where they are also President.
    app.chapterID = 'chapter-2';
    api.load.mockResolvedValue({ organizationId: 'org-1', manageScope: 'chapter', manageChapterId: 'chapter-2', actions: [], hasMore: false });
    await screen.rerender(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    expect(api.load).toHaveBeenCalledTimes(2);
    expect(api.load.mock.calls[1]?.[0]).toBe('vp');
    expect(screen.container.textContent).toContain(CHAPTER_NOTE);
    await press(getExposed(screen.container, 'Create action'));
    await press(getExposed(screen.container, 'Status: Published'));
    await type(getExposed(screen.container, 'Title'), 'Second campaign pledge');
    await type(getExposed(screen.container, 'Summary'), 'Sign for the second campaign');
    await type(getExposed(screen.container, /^Participation goal/), '25');
    await press(getExposed(screen.container, 'Publish action'));
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]?.[2]).toMatchObject({ p_chapter_id: 'chapter-2', p_target_count: 25 });
  });

  it('offers no form when the campaign the server names is not the selected campaign', async () => {
    setPlatform(os);
    app.authorizedRoles = ['vp']; app.organizationRoles = [];
    api.load.mockResolvedValue({ organizationId: 'org-1', manageScope: 'chapter', manageChapterId: 'chapter-2', actions: [], hasMore: false });
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    expect(screen.container.textContent).not.toContain('Create action');
    expect(api.save).not.toHaveBeenCalled();
  });
});

// UX-UG-PHONE-ACTION-AND-PAY-PUBLISH-HIDE-THEIR-RULE-20261125 (#9918,
// carved from #9468, M2-19): Publish action and Save goal went grey on a short
// title or summary, or a goal written "1,000" or "50 people", with no reason.
const REASON_LANGUAGES: Array<'en' | 'es'> = ['en', 'es'];
describe.each(REASON_LANGUAGES)('collective action rules said beside the button, in %s', (language) => {
  const t = nativeUiText(language);
  const goalRule = t('Enter the goal in digits only: a whole number from 1 to {max}, with no commas or words.', { max: 1_000_000 });
  const shown = () => screen?.container.textContent ?? '';

  it('names the short title, then the short summary, then the goal, and publishes nothing', async () => {
    app.language = language;
    api.load.mockResolvedValue({ organizationId: 'org-1', actions: [], hasMore: false });
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    await press(getExposed(screen.container, t('Create action')));
    await press(getExposed(screen.container, language === 'en' ? 'Status: Published' : 'Estado: Publicada'));
    const publish = () => getExposed(screen!.container, t('Publish action'));
    await type(getExposed(screen.container, t('Title')), 'No');
    await press(publish());
    expect(shown()).toContain(t('Use at least {count} characters for the title.', { count: 3 }));
    await type(getExposed(screen.container, t('Title')), 'Staffing pledge');
    expect(publish().getAttribute('aria-description')).toBe(t('Use at least {count} characters for the summary.', { count: 3 }));
    await type(getExposed(screen.container, t('Summary')), 'Sign the pledge');
    for (const goal of ['1,000', '50 people']) {
      await type(getExposed(screen.container, t('Participation goal (people)')), goal);
      await press(publish());
      expect(shown()).toContain(goalRule);
    }
    // The limit is written as the digits the field accepts.
    expect(goalRule).toContain('1000000');
    expect(api.save).not.toHaveBeenCalled();
    await type(getExposed(screen.container, t('Participation goal (people)')), '1000');
    expect(publish().getAttribute('aria-disabled')).toBeNull();
    // The complete form publishes once, with the goal as typed.
    api.save.mockResolvedValue(undefined);
    await press(publish());
    await act(async () => { await Promise.resolve(); });
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]?.[2]).toMatchObject({ p_title: 'Staffing pledge', p_summary: 'Sign the pledge', p_target_count: 1000 });
  });

  it('names the goal rule beside Save goal', async () => {
    app.language = language;
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [{
      id: 'a-1', kind: 'petition', status: 'published', title: 'Safe staffing', summary: 'Sign by Friday.', chapterId: 'chapter-1',
      targetCount: 100, participantCount: 12, viewerCanEdit: true, startsAt: null, endsAt: null,
    }] });
    screen = await render(h(CollectiveActionsScreen));
    await act(async () => { await Promise.resolve(); });
    await press(getExposed(screen.container, t('Change goal')));
    await type(getExposed(screen.container, t('Participation goal')), '50 people');
    await press(getExposed(screen.container, t('Save goal')));
    expect(shown()).toContain(goalRule);
    expect(api.save).not.toHaveBeenCalled();
  });
});

// #15148: a return to the foreground re-checks the session, and FeatureScreen's
// gate unmounts the screen until it is back. The feature route keeps the typed
// participation goal (apps/mobile/src/lib/keptDrafts.ts); this host plays it.
describe('the participation goal through a return to the foreground (#15148)', () => {
  const goalAction = {
    id: 'a-1', kind: 'petition', status: 'published', title: 'Safe staffing', summary: 'Sign by Friday.', chapterId: 'chapter-1',
    targetCount: 100, participantCount: 12, viewerCanEdit: true, startsAt: '2026-11-12T14:00:00Z', endsAt: null,
  };
  function Route({ shown, scope }: { shown: boolean; scope: string }) {
    const { mode } = useApp();
    const kept = useKeptDrafts('admin-1', shown ? mode : 'booting', shown ? scope : null);
    return h(KeptDraftsContext.Provider, { value: kept }, shown ? h(CollectiveActionsScreen) : null);
  }
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const show = async (shown: boolean, scope = 'scope-1') => {
    if (screen) await screen.rerender(h(Route, { shown, scope }));
    else screen = await render(h(Route, { shown, scope }));
    await flush();
  };

  it('brings a typed goal back for the same action, and not in another scope', async () => {
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [goalAction] });
    await show(true);
    await press(getExposed(screen!.container, 'Change goal'));
    await type(getExposed(screen!.container, 'Participation goal'), '75');
    await show(false);
    await show(true);
    expect(getExposed(screen!.container, 'Participation goal')).toHaveProperty('value', '75');
    await show(false, 'scope-2');
    await show(true, 'scope-2');
    expect(() => getExposed(screen!.container, 'Participation goal')).toThrow(/Nothing exposed/);
  });

  it('does not take back a goal whose save is still in flight', async () => {
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [goalAction] });
    let finish: () => void = () => undefined;
    api.save.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    await show(true);
    await press(getExposed(screen!.container, 'Change goal'));
    await type(getExposed(screen!.container, 'Participation goal'), '75');
    await press(getExposed(screen!.container, 'Save goal'));
    expect(api.save).toHaveBeenCalledTimes(1);
    await show(false);
    await show(true);
    expect(() => getExposed(screen!.container, 'Participation goal')).toThrow(/Nothing exposed/);
    await act(async () => { finish(); await Promise.resolve(); });
  });
});

// #16042: closing the editor set everything typed in it back to nothing.
describe.each(platforms)('an action editor that was closed on %s', (os) => {
  const saved = {
    id: 'a-1', kind: 'petition', status: 'published', title: 'Safe staffing', summary: 'Sign by Friday.', chapterId: 'chapter-1',
    targetCount: 100, participantCount: 12, viewerCanEdit: true, startsAt: null, endsAt: null,
  };
  const other = { ...saved, id: 'a-2', title: 'Fair pay' };
  function Route({ scope }: { scope: string | null }) {
    const kept = useKeptDrafts('admin-1', useApp().mode, scope);
    return h(KeptDraftsContext.Provider, { value: kept }, h(CollectiveActionsScreen));
  }
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const show = async (scope = 'scope-1') => {
    if (screen) await screen.rerender(h(Route, { scope })); else screen = await render(h(Route, { scope }));
    await flush();
  };
  const at = () => screen!.container;
  const tap = async (name: string) => {
    const found = [...at().querySelectorAll<HTMLElement>('[role="button"], button')].filter((node) => (node.getAttribute('aria-label') ?? node.textContent) === name);
    await press(found[0]!);
    await flush();
  };
  const value = (name: string) => (getExposed(at(), name) as HTMLInputElement).value;
  const putAway = async () => { await act(async () => { accessibilityEscape(); }); await flush(); };
  beforeEach(() => { setPlatform(os); api.save.mockResolvedValue(undefined); });

  it('has the words of a new action again, and drops them with Cancel or a finished save', async () => {
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [saved, other] });
    await show();
    await tap('Create action');
    await type(getExposed(at(), 'Title'), 'Winter drive');
    await type(getExposed(at(), 'Summary'), 'Collect coats');
    await putAway();
    expect(() => getExposed(at(), 'Title')).toThrow(/Nothing exposed/);
    // Another action's editor shows only that action.
    await tap('Edit action');
    expect(value('Title')).toBe('Fair pay');
    await putAway();
    await tap('Create action');
    expect([value('Title'), value('Summary')]).toEqual(['Winter drive', 'Collect coats']);
    await tap('Cancel');
    await tap('Create action');
    expect(value('Title')).toBe('');
    await type(getExposed(at(), 'Title'), 'Spring drive');
    await type(getExposed(at(), 'Summary'), 'Collect boots');
    await type(getExposed(at(), 'Participation goal (people)'), '50');
    await putAway();
    await tap('Create action');
    await tap('Save draft');
    expect(api.save).toHaveBeenCalledTimes(1);
    await tap('Create action');
    expect(value('Title')).toBe('');
  });

  it.each(languages)('keeps only what the person typed over a newer version, and says when both changed the same (%s)', async (language) => {
    app.language = language;
    const t = nativeUiText(language);
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [saved] });
    await show();
    const newer = async (change: Partial<typeof saved>) => {
      await putAway();
      api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [{ ...saved, ...change }] });
      // A saved goal reads the list again, with what somebody else changed meanwhile.
      await tap(t('Change goal'));
      await tap(t('Save goal'));
      await tap(t('Edit action'));
    };
    const warning = t('Someone else changed this action. What you typed is kept; check it before you save.');
    await tap(t('Edit action'));
    await type(getExposed(at(), t('Title')), 'Safer staffing now');
    await newer({ summary: 'Sign by Monday.' });
    expect([value(t('Title')), value(t('Summary'))]).toEqual(['Safer staffing now', 'Sign by Monday.']);
    expect(at().textContent).not.toContain(warning);
    await newer({ summary: 'Sign by Monday.', title: 'Staffing pledge' });
    expect(value(t('Title'))).toBe('Safer staffing now');
    expect(at().textContent).toContain(warning);
  });

  it.each(languages)('says after a lost answer that the action may be saved, and never calls that save somebody else\'s (%s)', async (language) => {
    app.language = language;
    const t = nativeUiText(language);
    const maybe = t('We could not confirm this action was saved. Check the actions on this page before you save again.');
    const listed = (change: Partial<typeof saved>) => api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [{ ...saved, ...change }] });
    listed({});
    await show();
    await tap(t('Edit action'));
    await type(getExposed(at(), t('Title')), 'Safer staffing');
    api.save.mockRejectedValueOnce(Object.assign(new Error('refused'), { code: '42501' }));
    await tap(t('Save action'));
    await putAway();
    await tap(t('Edit action'));
    expect(at().textContent).not.toContain(maybe);
    api.save.mockRejectedValueOnce(new TypeError('Network request failed'));
    await tap(t('Save action'));
    await type(getExposed(at(), t('Title')), 'Safer staffing now');
    await putAway();
    await tap(t('Edit action'));
    expect(value(t('Title'))).toBe('Safer staffing now');
    expect(at().textContent).toContain(maybe);
    // It had landed: the list, read again, shows it.
    await putAway();
    listed({ title: 'Safer staffing' });
    await tap(t('Change goal'));
    await tap(t('Save goal'));
    await tap(t('Edit action'));
    expect(value(t('Title'))).toBe('Safer staffing now');
    expect(at().textContent).not.toContain(maybe);
    expect(at().textContent).not.toContain(t('Someone else changed this action. What you typed is kept; check it before you save.'));
  });

  it.each([['its own goal again, typed as 060', 60, false], ['a goal that somebody else changed', 70, true]])('knows %s after a lost answer', async (_name, targetCount, changed) => {
    const listed = (change: object) => api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [{ ...saved, ...change }] });
    listed({});
    await show();
    await tap('Edit action');
    await type(getExposed(at(), 'Participation goal (people)'), '060');
    api.save.mockRejectedValueOnce(new TypeError('Network request failed'));
    await tap('Save action');
    await putAway();
    listed({ targetCount });
    await tap('Change goal');
    await tap('Save goal');
    await tap('Edit action');
    expect(Number(value('Participation goal (people)'))).toBe(60);
    expect(at().textContent!.includes('Someone else changed this action')).toBe(changed);
    expect(at().textContent!.includes('We could not confirm this action was saved')).toBe(changed);
  });

  // #16321: typing a field back to its old value after a lost answer that landed
  // keeps what the person typed, while still flagging a real change by someone else.
  it.each(languages)('keeps a field typed back to its old value after a lost answer, and still warns on a real change (%s)', async (language) => {
    app.language = language;
    const t = nativeUiText(language);
    const warning = t('Someone else changed this action. What you typed is kept; check it before you save.');
    const listed = (change: Partial<typeof saved>) => api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [{ ...saved, ...change }] });
    listed({ targetCount: 100 });
    await show();
    await tap(t('Edit action'));
    await type(getExposed(at(), t('Participation goal (people)')), '60');
    api.save.mockRejectedValueOnce(new TypeError('Network request failed'));
    await tap(t('Save action'));
    // Type 100 back and close the sheet; the lost save of 60 landed on the server.
    await type(getExposed(at(), t('Participation goal (people)')), '100');
    await putAway();
    listed({ targetCount: 60 });
    await tap(t('Change goal'));
    await tap(t('Save goal'));
    await tap(t('Edit action'));
    expect(value(t('Participation goal (people)'))).toBe('100');
    expect(at().textContent).not.toContain(warning);
    // A real change by somebody else (70) still warns while keeping 100.
    await putAway();
    listed({ targetCount: 70 });
    await tap(t('Change goal'));
    await tap(t('Save goal'));
    await tap(t('Edit action'));
    expect(value(t('Participation goal (people)'))).toBe('100');
    expect(at().textContent).toContain(warning);
  });

  // An untouched field updated by someone else across two
  // reopens after a lost save must never become "typed" or pin `sent` forever.
  it('rebases untouched fields in sent across multiple reopens after a lost save', async () => {
    const listed = (change: Partial<typeof saved>) => api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [{ ...saved, ...change }] });
    listed({ targetCount: 100 });
    await show();
    await tap('Edit action');
    await type(getExposed(at(), 'Title'), 'Safer staffing now');
    api.save.mockRejectedValueOnce(new TypeError('Network request failed'));
    await tap('Save action');
    await putAway();
    // Colleague changes untouched goal to 80 while lost title save has not landed yet.
    listed({ targetCount: 80 });
    await tap('Change goal');
    await tap('Save goal');
    await tap('Edit action');
    expect(value('Title')).toBe('Safer staffing now');
    expect(value('Participation goal (people)')).toBe('80');
    expect(at().textContent).not.toContain('Someone else changed this action');
    await putAway();
    // Colleague changes untouched goal again to 90; second reopen must show 90 without conflict.
    listed({ targetCount: 90 });
    await tap('Change goal');
    await tap('Save goal');
    await tap('Edit action');
    expect(value('Title')).toBe('Safer staffing now');
    expect(value('Participation goal (people)')).toBe('90');
    expect(at().textContent).not.toContain('Someone else changed this action');
    // Once the lost title save lands alongside the colleague's goal, sent clears and closing drops the draft.
    await putAway();
    listed({ title: 'Safer staffing now', targetCount: 90 });
    await tap('Change goal');
    await tap('Save goal');
    await tap('Edit action');
    expect(at().textContent).not.toContain('We could not confirm this action was saved');
    await putAway();
    listed({ title: 'Safer staffing now', targetCount: 95 });
    await tap('Change goal');
    await tap('Save goal');
    await tap('Edit action');
    expect(value('Participation goal (people)')).toBe('95');
    expect(at().textContent).not.toContain('Someone else changed this action');
  });

  it('knows its own start again when the list writes that moment another way', async () => {
    const listed = (change: object) => api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [{ ...saved, ...change }] });
    listed({});
    await show();
    await tap('Edit action');
    picker.instant = Date.parse('2026-12-15T02:30:00Z');
    await press(getExposed(at(), /^Starts:/));
    for (const step of os === 'android' ? ['date', 'time'] : ['datetime']) await press(getExposed(at(), `${step} America/Los_Angeles`));
    api.save.mockRejectedValueOnce(new TypeError('Network request failed'));
    await tap('Save action');
    await type(getExposed(at(), 'Title'), 'Safer staffing now');
    await putAway();
    listed({ startsAt: '2026-12-15T02:30:00+00:00' });
    await tap('Change goal');
    await tap('Save goal');
    await tap('Edit action');
    expect(value('Title')).toBe('Safer staffing now');
    expect(at().textContent).not.toMatch(/We could not confirm this action|Someone else changed this action/u);
  });

  it('is never shown in another place, nor after the way back', async () => {
    api.load.mockResolvedValue({ organizationId: 'org-1', hasMore: false, actions: [] });
    await show();
    await tap('Create action');
    await type(getExposed(at(), 'Title'), 'Only for this organization');
    await putAway();
    for (const place of ['2', '1']) {
      app.chapterID = `chapter-${place}`;
      await show(`scope-${place}`);
      await tap('Create action');
      expect(value('Title')).toBe('');
      await tap('Cancel');
    }
  });
});
