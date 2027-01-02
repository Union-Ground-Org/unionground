import { stubSessionWriter } from '../testing/stubSessionWriter';
// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';

// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 3b: on the
// phone's chapter settings a chapter's managers set the chapter's zone and its
// units', an organization Admin confirms the organization's zone, and nothing
// draws while the switch is held. The stand-in backend answers the website's
// own get_group_time_zones and set_group_time_zone.

const backend = vi.hoisted(() => ({
  released: true,
  confirmed: true,
  canChange: true,
  organizationZone: 'America/Chicago',
  chapterZone: 'Pacific/Honolulu' as string | null,
  unitZone: null as string | null,
  holdChapterSave: null as Promise<void> | null,
  refuse: null as null | { code: string; message: string },
  language: 'en' as 'en' | 'es',
  savedLanguage: undefined as 'en' | 'es' | undefined,
  calls: [] as { name: string; args: Record<string, unknown> }[],
}));

function payload() {
  if (!backend.released) return { released: false };
  const chapterTime = backend.chapterZone ?? backend.organizationZone;
  return {
    released: true,
    organization: { timeZone: backend.organizationZone, confirmed: backend.confirmed, confirmedAt: null, canChange: backend.canChange },
    chapters: [{ chapterId: 'fleet', name: 'Fleet Maintenance', ownTimeZone: backend.chapterZone, timeZone: chapterTime, canChange: backend.canChange }],
    units: [{ unitId: 'garage', chapterId: 'fleet', name: 'Garage 4', ownTimeZone: backend.unitZone, timeZone: backend.unitZone ?? chapterTime }],
  };
}

async function rpc(name: string, args: Record<string, unknown> = {}) {
  backend.calls.push({ name, args });
  if (name === 'get_group_time_zones') return { data: payload(), error: null };
  if (name === 'set_group_time_zone') {
    if (backend.refuse) return { data: null, error: backend.refuse };
    const zone = typeof args.p_time_zone === 'string' ? args.p_time_zone : null;
    if (args.p_unit_id) backend.unitZone = zone;
    else if (args.p_chapter_id === 'fleet') backend.chapterZone = zone;
    else if (zone) { backend.organizationZone = zone; backend.confirmed = true; }
    const data = payload();
    if (args.p_chapter_id === 'fleet' && !args.p_unit_id) await backend.holdChapterSave;
    return { data, error: null };
  }
  return { data: null, error: { code: 'PGRST202', message: `unexpected ${name}` } };
}

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated', memberLanguage: backend.savedLanguage, session: { user: { id: 'admin-fixture' }, access_token: 'token' },
    dashboard: { member: { id: 'admin-fixture', chapterID: 'fleet', language: backend.language } },
  }),
}));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({ rpc }), session?.user?.id ?? 'admin-fixture'),
}));

import { matchingZones, NativeChapterTimeZones } from './NativeGroupTimeZones';

let view: Rendered | null = null;
beforeEach(() => {
  Object.assign(backend, {
    released: true, confirmed: true, canChange: true, organizationZone: 'America/Chicago', chapterZone: 'Pacific/Honolulu',
    unitZone: null, holdChapterSave: null, refuse: null, language: 'en', savedLanguage: undefined, calls: [],
  });
});
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); vi.restoreAllMocks(); });

async function open() {
  view = await render(h(NativeChapterTimeZones, { chapterId: 'fleet' }));
  for (let round = 0; round < 4; round += 1) await act(async () => { await Promise.resolve(); });
  return view;
}

describe('the zone search', () => {
  it('finds a region by every word typed, from the full list', () => {
    const choices = ['America/Los_Angeles', 'America/New_York', 'Asia/Kathmandu', 'Australia/Lord_Howe'];
    expect(matchingZones(choices, 'lord howe')).toEqual(['Australia/Lord_Howe']);
    expect(matchingZones(choices, 'america')).toEqual(['America/Los_Angeles', 'America/New_York']);
    expect(matchingZones(choices, '  ')).toEqual([]);
  });

  // #9446 part 5: an engine without the world list offers a name typed in
  // full when it knows that zone, so the picker still works there.
  it('offers a zone typed in full when the engine has no list', () => {
    expect(matchingZones([], ' Asia/Tokyo ')).toEqual(['Asia/Tokyo']);
    expect(matchingZones([], 'Nowhere/Atlantis')).toEqual([]);
    expect(matchingZones([], 'tokyo')).toEqual([]);
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('time zones on the campaign settings on %s', (os) => {
  beforeEach(() => setPlatform(os));

  it('draws nothing while the switch is held', async () => {
    backend.released = false;
    const screen = await open();
    expect(screen.container.textContent).toBe('');
    expect(backend.calls.map((call) => call.name)).toEqual(['get_group_time_zones']);
  });

  it("puts a campaign back on the organization's zone", async () => {
    const screen = await open();
    expect(screen.container.textContent).toContain('Pacific/Honolulu');
    await press(getExposed(screen.container, 'Same as the organization (America/Chicago)'));
    await press(getExposed(screen.container, 'Save'));
    for (let round = 0; round < 4; round += 1) await act(async () => { await Promise.resolve(); });
    expect(backend.calls.at(-1)).toEqual({ name: 'set_group_time_zone', args: { p_chapter_id: 'fleet', p_unit_id: null, p_time_zone: null } });
    expect(screen.container.textContent).toContain('Same as the organization (America/Chicago)');
    // The Save button leaves with the change, so the row itself says it is saved,
    // until something is chosen again.
    expect(screen.container.textContent?.split('Time zone saved.')).toHaveLength(2);
    await type(getExposed(screen.container, 'Time zone for Fleet Maintenance'), 'berlin');
    await press(getExposed(screen.container, 'Europe/Berlin'));
    expect(screen.container.textContent).not.toContain('Time zone saved.');
  });

  it('does not say it again when the Admin comes back to the campaign', async () => {
    const screen = await open();
    await press(getExposed(screen.container, 'Same as the organization (America/Chicago)'));
    await press(getExposed(screen.container, 'Save'));
    for (let round = 0; round < 4; round += 1) await act(async () => { await Promise.resolve(); });
    expect(screen.container.textContent).toContain('Time zone saved.');
    await screen.rerender(h(NativeChapterTimeZones, { chapterId: null }));
    await screen.rerender(h(NativeChapterTimeZones, { chapterId: 'fleet' }));
    expect(screen.container.textContent).not.toContain('Time zone saved.');
  });

  it('sets a unit zone found by searching the world list', async () => {
    const screen = await open();
    const searches = [...screen.container.querySelectorAll('input')];
    const unitSearch = searches.at(-1);
    if (!unitSearch) throw new Error('no zone search on the unit row');
    await type(unitSearch, 'kathmandu');
    await press(getExposed(screen.container, 'Asia/Kathmandu'));
    await press(getExposed(screen.container, 'Save'));
    for (let round = 0; round < 4; round += 1) await act(async () => { await Promise.resolve(); });
    expect(backend.calls.at(-1)).toEqual({ name: 'set_group_time_zone', args: { p_chapter_id: 'fleet', p_unit_id: 'garage', p_time_zone: 'Asia/Kathmandu' } });
  });

  it('asks an Admin to confirm an unconfirmed organization zone', async () => {
    backend.confirmed = false;
    const screen = await open();
    expect(screen.container.textContent).toContain("Confirm your organization's time zone");
    await press(getExposed(screen.container, 'Confirm time zone'));
    for (let round = 0; round < 4; round += 1) await act(async () => { await Promise.resolve(); });
    const confirm = backend.calls.at(-1);
    expect(confirm?.name).toBe('set_group_time_zone');
    expect(confirm?.args).toMatchObject({ p_chapter_id: null, p_unit_id: null });
    expect(typeof confirm?.args.p_time_zone).toBe('string');
    expect(screen.container.textContent).not.toContain("Confirm your organization's time zone");
  });

  it('lets an Admin edit a confirmed organization zone', async () => {
    const screen = await open();
    const search = getExposed(screen.container, 'Time zone for Organization');
    await type(search, 'berlin');
    await press(getExposed(screen.container, 'Europe/Berlin'));
    await press(getExposed(screen.container, 'Save'));
    expect(backend.calls.at(-1)).toEqual({ name: 'set_group_time_zone', args: {
      p_chapter_id: null, p_unit_id: null, p_time_zone: 'Europe/Berlin',
    } });
    expect(search.parentElement?.textContent).toContain('Europe/Berlin');
  });

  it('uses the saved language and saves a typed zone when the engine has no list', async () => {
    vi.spyOn(Intl, 'supportedValuesOf').mockImplementation(() => { throw new Error('Zone list unavailable'); });
    backend.savedLanguage = 'es';
    const screen = await open();
    const input = getExposed(screen.container, 'Zona horaria de Fleet Maintenance');
    await type(input, 'Asia/Kathmandu');
    await press(getExposed(screen.container, 'Guardar'));
    expect(backend.calls.at(-1)).toEqual({ name: 'set_group_time_zone', args: {
      p_chapter_id: 'fleet', p_unit_id: null, p_time_zone: 'Asia/Kathmandu',
    } });
  });

  it('ignores an earlier zone save response that arrives after a later one', async () => {
    let releaseChapterSave!: () => void;
    backend.holdChapterSave = new Promise<void>((resolve) => { releaseChapterSave = resolve; });
    const screen = await open();
    await press(getExposed(screen.container, 'Same as the organization (America/Chicago)'));
    await press(getExposed(screen.container, 'Save'));
    const search = getExposed(screen.container, 'Time zone for Garage 4');
    await type(search, 'kathmandu');
    await press(getExposed(screen.container, 'Asia/Kathmandu'));
    await press(getExposed(screen.container, 'Save'));
    expect(search.parentElement?.textContent).toContain('Asia/Kathmandu');
    await act(async () => { releaseChapterSave(); });
    expect(search.parentElement?.textContent).toContain('Asia/Kathmandu');
  });

  it("names the server's refusal and keeps the choice", async () => {
    backend.refuse = { code: '42501', message: 'time zone role required' };
    const screen = await open();
    await press(getExposed(screen.container, 'Same as the organization (America/Chicago)'));
    await press(getExposed(screen.container, 'Save'));
    for (let round = 0; round < 4; round += 1) await act(async () => { await Promise.resolve(); });
    expect(screen.container.textContent).toContain("You can't change this group's time zone.");
    expect(getExposed(screen.container, 'Save')).toBeTruthy();
  });

  it('shows the zones without a control to someone who cannot change them, in Spanish', async () => {
    backend.canChange = false;
    backend.language = 'es';
    const screen = await open();
    const text = screen.container.textContent ?? '';
    expect(text).toContain('Zonas horarias');
    expect(text).toContain('Igual que la campaña (Pacific/Honolulu)');
    expect(text).toContain('Solo quien sea Administrador/a de la organización');
    expect(screen.container.querySelector('input')).toBeNull();
  });
});
