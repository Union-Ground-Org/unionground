// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNativeGroupClock } from './useNativeGroupClock';
import { useSessionViewerTimeZone } from './useSessionViewerTimeZone';
import { render } from '../testing/reactNativeStandIn';

const fake = vi.hoisted(() => ({
  app: {
    mode: 'authenticated', organizationID: 'org-1', chapterMemberships: [{ selected: true, chapterID: 'chapter-1' }],
    session: { user: { id: 'member' }, access_token: 'active-token' },
  },
  writer: {},
  read: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => fake.app }));
vi.mock('./useBusinessWriter', () => ({ useBusinessWriter: () => fake.writer }));
vi.mock('./useNativeUi', () => ({ useNativeUi: () => ({ language: 'en', regionalFormats: null }) }));
vi.mock('../services/groupTimeZones', () => ({ HELD_ZONES: { released: false }, readGroupTimeZones: fake.read }));
vi.mock('../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: fake.rpc }) }));

describe('native group clock', () => {
  beforeEach(() => {
    fake.app.organizationID = 'org-1';
    fake.read.mockReset();
  });

  it('falls back to UTC when the phone does not recognize the delivered group zone', async () => {
    fake.read.mockResolvedValueOnce({
      released: true,
      memberClock: { chapterId: 'chapter-1', timeZone: 'Mars/Olympus' },
    });
    function Probe() {
      const { viewerZone, formatMoment } = useNativeGroupClock();
      return h('span', null, viewerZone, ' ', formatMoment('2026-11-20T03:17:43Z'));
    }
    const page = await render(h(Probe));
    try {
      expect(page.container.textContent).toBe('UTC Nov 20, 2026, 3:17 AM UTC');
    } finally {
      await page.unmount();
    }
  });

  it('labels the authorized unit clock and drops it as soon as the organization changes', async () => {
    let respond!: (zones: unknown) => void;
    fake.read.mockResolvedValueOnce({
      released: true,
      organization: { timeZone: 'America/Chicago' },
      chapters: [{ chapterId: 'chapter-1', timeZone: 'America/Denver' }],
      units: [],
      memberClock: { chapterId: 'chapter-1', timeZone: 'America/Los_Angeles' },
    }).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }));
    function Probe() {
      const { formatMoment } = useNativeGroupClock();
      return h('span', null, formatMoment('2026-11-20T03:17:43Z'), formatMoment('not a timestamp'));
    }
    const page = await render(h(Probe));
    try {
      expect(page.container.textContent).toBe('Nov 19, 2026, 7:17 PM PST');
      fake.app.organizationID = 'org-2';
      await page.rerender(h(Probe));
      expect(page.container.textContent).toBe('Nov 19, 2026, 10:17 PM EST');
      await act(async () => respond({ released: false }));
      expect(page.container.textContent).toBe('Nov 19, 2026, 10:17 PM EST');
    } finally {
      await page.unmount();
    }
  });
});

describe('verified session clock for issue writes', () => {
  function Clock({ attempt = 0 }: { attempt?: number }) {
    const { resolvedViewerZone } = useSessionViewerTimeZone(attempt);
    return h('span', null, resolvedViewerZone ?? 'unavailable');
  }

  beforeEach(() => { fake.rpc.mockReset(); });

  const released = {
    released: true,
    organization: { timeZone: 'America/Chicago' },
    chapters: [{ chapterId: 'chapter-1', timeZone: 'America/Denver' }],
    memberClock: { chapterId: 'chapter-1', timeZone: 'America/New_York' },
  };

  it.each([
    [{ ...released, personTimeZone: 'America/Los_Angeles' }, 'America/Los_Angeles'],
    [released, 'America/New_York'],
    [{ ...released, memberClock: undefined }, 'America/Denver'],
  ])('uses the lowest-group answer ahead of legacy unit and campaign clocks', async (data, zone) => {
    fake.rpc.mockResolvedValueOnce({ data, error: null });
    const page = await render(h(Clock));
    try {
      expect(page.container.textContent).toBe(zone);
    } finally {
      await page.unmount();
    }
  });

  it('resolves the server clock from an explicit held answer, but never from a failed retry', async () => {
    let reply!: (result: unknown) => void;
    fake.rpc.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
    const page = await render(h(Clock));
    try {
      expect(page.container.textContent).toBe('unavailable');
      await act(async () => reply({ data: { released: false }, error: null }));
      expect(page.container.textContent).toBe('America/New_York');

      fake.rpc.mockResolvedValueOnce({ data: { released: false }, error: new Error('No verified answer') });
      await page.rerender(h(Clock, { attempt: 1 }));
      expect(page.container.textContent).toBe('unavailable');
    } finally {
      await page.unmount();
    }
  });

  it.each([
    null, {}, { released: true }, { released: 'false' }, { released: false, organization: null },
    { ...released, personTimeZone: 'Mars/Olympus' }, { ...released, personTimeZone: '' }, { ...released, personTimeZone: null },
  ])('does not resolve a missing or malformed clock reply: %j', async data => {
    fake.rpc.mockResolvedValueOnce({ data, error: null });
    const page = await render(h(Clock));
    try {
      expect(page.container.textContent).toBe('unavailable');
    } finally {
      await page.unmount();
    }
  });
});
