import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';

// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 5: a person has
// no zone of their own. On the phone's notification choices, quiet hours lead
// with the person's group's zone (their home chapter's here), which saves no
// zone (null); a zone the person chose stays chosen; every zone in the world
// can be found by searching; and no zone is shown or written as New York in
// place of their group's.

const backend = vi.hoisted(() => ({
  released: true,
  language: 'en' as 'en' | 'es',
  quietZone: null as string | null,
  saves: [] as Record<string, unknown>[],
}));

function zones() {
  if (!backend.released) return { released: false };
  return {
    released: true,
    personTimeZone: 'Asia/Tokyo',
    organization: { timeZone: 'America/Chicago', confirmed: true, confirmedAt: null, canChange: false },
    chapters: [{ chapterId: 'fleet', name: 'Fleet Maintenance', ownTimeZone: 'Pacific/Honolulu', timeZone: 'Pacific/Honolulu', canChange: false }],
    units: [],
  };
}

function preferences() {
  return {
    topics: { deadlines: true, cases: true, forms: true, votes: true, events: true, tasks: true, appointments: true, workload: true, dues: true, messages: true },
    engagementEmail: { announcements: true, surveys: true, welcome: true },
    dndEnabled: false, quietHoursStart: '22:00', quietHoursEnd: '07:00',
    quietHoursTimezone: backend.quietZone ?? '', urgentNotificationsEnabled: true,
  };
}

async function rpc(name: string) {
  if (name === 'get_group_time_zones') return { data: zones(), error: null };
  return { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } };
}

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated', memberLanguage: backend.language, session: { user: { id: 'member-fixture' }, access_token: 'token' },
    dashboard: { member: { id: 'member-fixture', chapterID: 'fleet', language: backend.language } },
    chosenStaffRole: null, authorizedRoles: [], duesContext: null,
  }),
}));
vi.mock('./guideLayers/staffGuidesData', () => ({ finishStaffGuide: vi.fn(async () => undefined), liveStaffGuideHat: () => null }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({ rpc }), session?.user?.id ?? 'member-fixture'),
  loadMemberNotificationPreferences: vi.fn(async () => preferences()),
  saveMemberNotificationPreferences: vi.fn(async (_userID: string, patch: Record<string, unknown>) => {
    backend.saves.push(patch);
    if ('quiet_hours_timezone' in patch) backend.quietZone = (patch.quiet_hours_timezone as string | null) ?? null;
    return preferences();
  }),
}));

import { NotificationPreferencesCard } from './NotificationPreferencesCard';
import { zonePlaceLabel } from '../../../../src/lib/groupTimeZoneModel.js';

// The engine's own names, so a different ICU version names the same place.
const place = (zone: string, lang: 'en' | 'es' = 'en'): string => zonePlaceLabel(zone, lang) as string;

let view: Rendered | null = null;
beforeEach(() => {
  Object.assign(backend, { released: true, language: 'en', quietZone: null, saves: [] });
});
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });

async function settle() {
  for (let round = 0; round < 6; round += 1) await act(async () => { await Promise.resolve(); });
}

async function open() {
  view = await render(h(NotificationPreferencesCard));
  await settle();
  return view;
}

describe.each<'ios' | 'android'>(['ios', 'android'])("quiet hours on the person's group's zone on %s", (os) => {
  beforeEach(() => setPlatform(os));

  it("shows no zone of their own as their group's zone and saves it as null", async () => {
    const screen = await open();
    const text = screen.container.textContent ?? '';
    expect(text).toContain(`Your group's zone (${place('Asia/Tokyo')})`);
    expect(text).not.toContain('New York');
    await press(getExposed(screen.container, 'Save quiet hours'));
    await settle();
    expect(backend.saves.at(-1)).toMatchObject({ quiet_hours_timezone: null });
  });

  it('keeps a zone the person chose, and goes back to the group zone when asked', async () => {
    backend.quietZone = 'America/Juneau';
    const screen = await open();
    expect(screen.container.textContent).toContain(place('America/Juneau'));
    await press(getExposed(screen.container, `Your group's zone (${place('Asia/Tokyo')})`));
    await press(getExposed(screen.container, 'Save quiet hours'));
    await settle();
    expect(backend.saves.at(-1)).toMatchObject({ quiet_hours_timezone: null });
  });

  it('finds any zone in the world by searching and saves it', async () => {
    const screen = await open();
    const search = screen.container.querySelector('input[placeholder="Search time zones"]') ?? [...screen.container.querySelectorAll('input')].at(-1);
    if (!search) throw new Error('no zone search');
    await type(search as HTMLInputElement, 'kathmandu');
    await press(getExposed(screen.container, place('Asia/Kathmandu')));
    await press(getExposed(screen.container, 'Save quiet hours'));
    await settle();
    expect(backend.saves.at(-1)).toMatchObject({ quiet_hours_timezone: 'Asia/Kathmandu' });
  });

  it("keeps the existing choices while the switch is held", async () => {
    backend.released = false;
    backend.language = 'es';
    const screen = await open();
    expect(screen.container.textContent).toContain('Este — Nueva York');
    expect(screen.container.textContent).not.toContain('La zona de tu grupo');
    await press(getExposed(screen.container, 'Guardar horario de silencio'));
    await settle();
    expect(backend.saves.at(-1)).toMatchObject({ quiet_hours_timezone: null });
  });

  it('offers free text even with a saved zone if the engine has no list', async () => {
    const enumeration = vi.spyOn(Intl, 'supportedValuesOf').mockReturnValue([]);
    try {
      backend.quietZone = 'Europe/Lisbon';
      const screen = await open();
      const input = screen.container.querySelector<HTMLInputElement>('input[aria-label="Time zone"]');
      expect(input?.value).toBe('Europe/Lisbon');
      if (!input) throw new Error('no text entry for the time zone');
      await type(input, 'Asia/Kathmandu');
      await press(getExposed(screen.container, 'Save quiet hours'));
      await settle();
      expect(backend.saves.at(-1)).toMatchObject({ quiet_hours_timezone: 'Asia/Kathmandu' });
    } finally {
      enumeration.mockRestore();
    }
  });
});
