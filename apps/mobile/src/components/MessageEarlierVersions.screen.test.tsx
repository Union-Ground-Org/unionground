// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// #12666: the earlier versions of an edited staff message in a phone
// conversation, read through public.list_member_message_revisions. The word Edited in the bubble opens them, and the
// list shows under the bubble.
vi.mock('react-native', async () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./Text', async () => ({ Text: (await import('../testing/reactNativeStandIn')).Text }));
const spoken = vi.hoisted(() => [] as string[]);
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => (message: string) => { spoken.push(message); return () => {}; } }));

const { EditedControl, MessageEarlierVersions, hasEarlierVersions } = await import('./MessageEarlierVersions');
const { useState } = await import('react');
const { nativeUiText } = await import('../lib/nativeUiCopy');

const staffReply: { id: string; senderKind: string; editedAt: string | null; redactedAt: string | null } = { id: 'msg-staff', senderKind: 'steward', editedAt: '2026-12-07T16:30:00Z', redactedAt: null };
const twoVersions = [
  { revision: 1, body: 'Your meeting is Tuesday.', replacedAt: '2026-12-07T15:10:00Z' },
  { revision: 2, body: 'Your meeting is Thursday.', replacedAt: '2026-12-07T16:30:00Z' },
];

let view: Rendered | null = null;
afterEach(async () => { await view?.unmount(); view = null; spoken.length = 0; setPlatform('ios'); vi.useRealTimers(); });

// The bubble's Edited word and the list under it, as the conversation screen
// wires them: one piece of open state, Edited as the control.
function Bubble({ message, load, language }: { message: typeof staffReply; load: (id: string) => Promise<typeof twoVersions>; language: 'en' | 'es' }) {
  const [open, setOpen] = useState(false);
  const t = nativeUiText(language);
  return <>
    {hasEarlierVersions(message) ? <EditedControl open={open} onToggle={() => setOpen((value) => !value)} t={t} align="start" /> : null}
    <MessageEarlierVersions message={message} open={open} load={load} t={t} align="start" formatMoment={(value) => `at ${value}`} />
  </>;
}

async function show(message: typeof staffReply, load: (id: string) => Promise<typeof twoVersions>, language: 'en' | 'es' = 'en') {
  view = await render(<Bubble message={message} load={load} language={language} />);
  return view.container;
}

async function pressEdited(container: HTMLElement) {
  const control = container.querySelector('[data-testid="edited-control"]');
  if (!control) throw new Error('no Edited control');
  await act(async () => { (control as HTMLElement).click(); await Promise.resolve(); });
}

async function press(container: HTMLElement, name: string) {
  const control = [...container.querySelectorAll('[role="button"]')].find((element) => element.getAttribute('aria-label') === name);
  if (!control) throw new Error(`no control named ${name}`);
  await act(async () => { (control as HTMLElement).click(); await Promise.resolve(); });
}

describe('earlier versions on the phone (#12666)', () => {
  it("opens a staff reply's two earlier versions, oldest first, with their times", async () => {
    const load = vi.fn(async () => twoVersions);
    const container = await show(staffReply, load);
    expect(load).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="edited-control"]')?.textContent).toBe('Edited ›');
    await pressEdited(container);
    expect(load).toHaveBeenCalledWith('msg-staff');
    const text = container.textContent ?? '';
    expect(text).toContain('Version 1, replaced at 2026-12-07T15:10:00Z');
    expect(text.indexOf('Your meeting is Tuesday.')).toBeLessThan(text.indexOf('Your meeting is Thursday.'));
    expect(container.querySelector('[data-testid="edited-control"]')?.textContent).toBe('Edited ⌃');
    await pressEdited(container);
    expect(container.textContent).not.toContain('Your meeting is Tuesday.');
  });

  it('speaks Spanish when the worker reads Spanish', async () => {
    const container = await show(staffReply, async () => twoVersions.slice(0, 1), 'es');
    await pressEdited(container);
    expect(container.textContent).toContain('Versión 1, reemplazada el at 2026-12-07T15:10:00Z');
  });

  it("never offers versions for a worker's own message or a removed one", async () => {
    const load = vi.fn(async () => twoVersions);
    let container = await show({ ...staffReply, senderKind: 'member' }, load);
    expect(container.querySelector('[data-testid="edited-control"]')).toBeNull();
    expect(container.textContent).toBe('');
    await view?.unmount();
    container = await show({ ...staffReply, redactedAt: '2026-12-08T10:00:00Z' }, load);
    expect(container.querySelector('[data-testid="edited-control"]')).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('says a refused read in place, with no list', async () => {
    const container = await show(staffReply, async () => { throw Object.assign(new Error('step-up required'), { code: '42501' }); });
    await pressEdited(container);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Sign in with your password to see earlier versions.');
    expect(container.querySelector('[aria-label="Try again"]')).toBeNull();
    expect(container.textContent).not.toContain('Version 1');
  });

  it('offers a retry after a failed load', async () => {
    const load = vi.fn<(id: string) => Promise<typeof twoVersions>>()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(twoVersions);
    const container = await show(staffReply, load);
    await pressEdited(container);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Earlier versions could not be loaded.');
    await press(container, 'Try again');
    expect(container.textContent).toContain('Your meeting is Thursday.');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  // A read that never answers reaches the retryable failure at
  // the app's 20 s read deadline instead of loading forever.
  it('turns a read that never answers into a failure with Try again at the read deadline', async () => {
    vi.useFakeTimers();
    const load = vi.fn<(id: string) => Promise<typeof twoVersions>>()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(twoVersions);
    const container = await show(staffReply, load);
    await pressEdited(container);
    expect(container.textContent).toContain('Loading earlier versions…');
    await act(async () => { await vi.advanceTimersByTimeAsync(19_999); });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Earlier versions could not be loaded.');
    await press(container, 'Try again');
    expect(container.textContent).toContain('Your meeting is Thursday.');
  });

  // Ledger 1567: VoiceOver has no live regions, so on iPhone the result is
  // spoken once when it lands; Android's live regions speak it themselves.
  it('speaks the loaded list and a failure once on iPhone, in the reader\'s language', async () => {
    let container = await show(staffReply, async () => twoVersions);
    await pressEdited(container);
    expect(spoken).toEqual(['Earlier versions shown: 2']);
    await view?.unmount();
    spoken.length = 0;
    container = await show(staffReply, async () => { throw Object.assign(new Error('step-up required'), { code: '42501' }); }, 'es');
    await pressEdited(container);
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toBe(container.querySelector('[role="alert"]')?.textContent);
  });

  it('leaves Android to its live regions', async () => {
    setPlatform('android');
    const container = await show(staffReply, async () => []);
    await pressEdited(container);
    expect(container.textContent).toContain('No earlier text was kept for this message.');
    expect(spoken).toEqual([]);
  });
});
