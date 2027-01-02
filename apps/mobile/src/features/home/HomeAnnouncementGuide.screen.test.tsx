// @vitest-environment jsdom
// #14696: Home's announcement shows its decision guide under the takeover
// cards, from one read of that notice's guide; a notice with no guide adds
// nothing and a failed read says so without touching the announcement.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const port = vi.hoisted(() => ({ ids: [] as string[][], state: { status: 'loading' } as unknown }));
vi.mock('react-native', async () => import('../../testing/reactNativeStandIn'));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => null }));
// No type argument on importOriginal: Semgrep cannot parse that form (#13756).
vi.mock('../../services/decisionGuides', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  useNoticeDecisionGuides: (ids: string[]) => { port.ids.push(ids); return port.state; },
}));
vi.mock('../../components/DecisionGuideView', () => ({
  DecisionGuideSlot: ({ read }: { read: { status: string; guide?: { title: string } } }) => h('p', null, `${read.status}${read.guide ? `: ${read.guide.title}` : ''}`),
}));

const { render } = await import('../../testing/reactNativeStandIn');
const { HomeAnnouncementGuide } = await import('./HomeAnnouncementGuide');

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; port.ids = []; });

async function show(broadcastID: string | null) {
  const view = await render(h(HomeAnnouncementGuide, { broadcastID }));
  unmount = view.unmount;
  return view.container.textContent;
}

describe('the Home announcement guide', () => {
  it('reads only the shown announcement and draws its guide', async () => {
    port.state = { status: 'ready', guides: new Map([['b1', { version: 1, title: 'Meeting time', start: 'a', finish: 'b', steps: [] }]]) };
    expect(await show('b1')).toBe('ready: Meeting time');
    expect(port.ids.at(-1)).toEqual(['b1']);
  });

  it('adds nothing while reading, for no announcement, or for a notice with no guide', async () => {
    port.state = { status: 'loading' };
    expect(await show('b1')).toBe('');
    await unmount?.();
    port.state = { status: 'ready', guides: new Map() };
    expect(await show('b2')).toBe('');
    await unmount?.();
    expect(await show(null)).toBe('');
    expect(port.ids.at(-1)).toEqual([]);
  });

  it('says a failed read once, leaving the announcement as it was', async () => {
    port.state = { status: 'failed', retry: () => undefined };
    expect(await show('b1')).toBe('failed');
  });

  it('sits right after the takeover cards on worker and staff Home', () => {
    const home = readFileSync(join(__dirname, '../../../app/(tabs)/home.tsx'), 'utf8');
    expect(home).toContain('const announcementGuide = broadcast ? <HomeAnnouncementGuide broadcastID={shownBroadcastID} /> : null;');
    // Wide iPhones (the Duo unfolded) draw the updates inside the two-column
    // AdaptiveCards; narrow phones and Android keep the single column. The
    // guide follows the updates in both.
    expect(home).toContain('<AdaptiveCards>\n                  <HomeTakeoverUpdates message={message} broadcast={broadcast} />');
    expect(home).toContain('<>{!deskRole ? <HomeTakeoverUpdates message={message} broadcast={broadcast} /> : null}</>\n            )}\n            {!deskRole ? announcementGuide : null}');
    expect(home).toContain('<HomeTakeoverUpdates message={null} broadcast={broadcast} />\n                {announcementGuide}');
  });
});
