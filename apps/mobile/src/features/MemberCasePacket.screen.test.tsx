// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import type { MemberCaseDetail } from '../models/member';
import type { shareMemberCasePacket } from '../services/casePacket';
import type { MemberCaseScope } from '../services/memberCaseActions';
import { press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { MemberCasePacket } from './MemberCasePacket';

type SharePacket = typeof shareMemberCasePacket;
const port = vi.hoisted(() => ({
  language: 'en' as NativeLanguage,
  availability: vi.fn<() => Promise<boolean>>(),
  share: vi.fn<SharePacket>(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language, t: nativeUiText(port.language) }) }));
vi.mock('../services/casePacket', () => ({
  casePacketSharingAvailable: port.availability,
  shareMemberCasePacket: port.share,
}));

const scope: MemberCaseScope = {
  actorID: 'member-a', sessionID: 'session-a', chapterID: 'chapter-a', organizationID: 'org-a', caseID: 'case-a', practice: false,
};
const detail: MemberCaseDetail = {
  item: { id: scope.caseID, ownerID: scope.actorID, reference: 'GR-123', title: 'Schedule', deadline: null,
    status: 'active', caseType: 'Scheduling', step: 'intake', updatedAt: '2026-08-01T02:30:00Z' },
  updates: [],
  packetDetails: { articles: null, description: null, incidentDate: null, remedySought: null,
    filingStatus: null, stewardName: null, coordinatorName: null },
};
const writer = stubSessionWriter(() => null);
function card(overrides: Partial<Parameters<typeof MemberCasePacket>[0]> = {}, key = scope.caseID) {
  return h(MemberCasePacket, {
    key, scope, detail, writer, ready: true, covered: false, sameLogin: () => true,
    timeZone: 'America/Los_Angeles', typeLabel: () => 'Scheduling', ...overrides,
  });
}

let page: Rendered | undefined;
function button(name: string) {
  return page!.container.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
}
beforeEach(() => { vi.resetAllMocks(); port.availability.mockResolvedValue(true); port.share.mockResolvedValue('closed'); });
afterEach(async () => { await page?.unmount(); page = undefined; setPlatform('ios'); port.language = 'en'; });

describe.each([
  ['iOS', 'ios', 'en', 'Export issue packet', 'Sharing files is unavailable on this device.'],
  ['Android', 'android', 'es', 'Exportar expediente del asunto', 'Este dispositivo no permite compartir archivos.'],
] as const)('%s packet control', (_name, platform, language, label, blocked) => {
  beforeEach(() => { setPlatform(platform); port.language = language; });

  it('shows the device sharing refusal and the total limit before any attempt', async () => {
    port.availability.mockResolvedValueOnce(false);
    page = await render(card());
    expect(button(label).getAttribute('aria-disabled')).toBe('true');
    expect(page.container.textContent).toContain(blocked);
    expect(page.container.textContent).toContain('50 MiB');
    await press(button(label));
    expect(port.share).not.toHaveBeenCalled();
  });

  it('keeps the action retryable when verification cannot answer', async () => {
    port.share.mockResolvedValueOnce('verify');
    page = await render(card());
    await press(button(label));
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(nativeUiText(language)('Your issue access could not be verified. Try exporting again.'));
    await press(button(label));
    expect(port.share).toHaveBeenCalledTimes(2);
    expect(port.share).toHaveBeenLastCalledWith(expect.objectContaining({ language, timeZone: 'America/Los_Angeles' }));
    expect(page.container.querySelector('[role="alert"]')).toBeNull();
  });
});

it('explains the practice limit without opening the device or export service', async () => {
  page = await render(card({ scope: { ...scope, practice: true } }));
  expect(page.container.textContent).toContain('Issue packet export is unavailable in demo practice.');
  await press(button('Export issue packet'));
  expect(port.availability).not.toHaveBeenCalled();
  expect(port.share).not.toHaveBeenCalled();
});

it('retires the exporting issue callback when the route moves to another issue', async () => {
  let complete!: (result: 'share') => void;
  port.share.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  page = await render(card());
  await press(button('Export issue packet'));
  const old = port.share.mock.calls[0]![0];
  await page.rerender(card({ scope: { ...scope, caseID: 'case-b' } }, 'case-b'));
  expect(old.signal.aborted).toBe(true);
  expect(old.current()).toBe(false);
  await act(async () => complete('share'));
  expect(page.container.querySelector('[role="alert"]')).toBeNull();
  expect(button('Export issue packet').getAttribute('aria-disabled')).not.toBe('true');
});

it('keeps an already presented sheet alive through the system privacy cover', async () => {
  let complete!: (result: 'closed') => void;
  port.share.mockImplementationOnce(input => {
    input.onShareOpened?.();
    return new Promise(resolve => { complete = resolve; });
  });
  page = await render(card());
  await press(button('Export issue packet'));
  const active = port.share.mock.calls[0]![0];
  await page.rerender(card({ covered: true }));
  expect(active.signal.aborted).toBe(false);
  await act(async () => complete('closed'));
  expect(page.container.querySelector('[role="alert"]')).toBeNull();
});

// The case screen repeats a failed export above its sections while another
// section is open, so the card says what it shows.
it('tells the screen the failure it shows, and takes it back when it clears or the card goes', async () => {
  const onFailure = vi.fn<(message: string | null) => void>();
  port.share.mockResolvedValueOnce('attachments');
  page = await render(card({ onFailure }));
  await act(async () => { await Promise.resolve(); });
  expect(onFailure.mock.calls).toEqual([[null]]);
  await press(button('Export issue packet'));
  await act(async () => { await Promise.resolve(); });
  expect(onFailure).toHaveBeenLastCalledWith('Some issue documents could not be read. No packet was shared. Try again.');
  await press(button('Export issue packet'));
  await act(async () => { await Promise.resolve(); });
  expect(onFailure).toHaveBeenLastCalledWith(null);
  port.share.mockResolvedValueOnce('prepare');
  await press(button('Export issue packet'));
  await act(async () => { await Promise.resolve(); });
  expect(onFailure).toHaveBeenLastCalledWith('The issue packet could not be prepared. Try again.');
  await page.unmount(); page = undefined;
  expect(onFailure).toHaveBeenLastCalledWith(null);
});
