// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraStandIn, resetCameraStandIn } from '../../testing/expoCameraStandIn';
import { keepAwakeStandIn } from '../../testing/expoKeepAwakeStandIn';
import { exposedNames as exposedNamesOf, getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';
import type { MobileEventScanResult } from '../../services/livedIn';

// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): the phone
// check-in station: the first name in a green card
// that clears after 3 seconds or on a tap; one vibration for a
// check-in and two for a refused code; an earlier check-in named in the
// event's zone with its label; still corner marks and the live dot, still
// under Reduce Motion; a quiet Leave, then Stay or Leave; no count.
// The screen stays awake, and a failed save keeps the code and offers a
// retry.
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', reduceMotion: false }));
const modal = vi.hoisted(() => ({ requestClose: null as null | (() => void), animation: null as unknown }));
const device = vi.hoisted(() => ({ openSettings: vi.fn(async () => undefined), announce: vi.fn() }));
vi.mock('react-native', async () => {
  const rn = await import('../../testing/reactNativeStandIn');
  return {
    ...rn,
    Modal: (props: Parameters<typeof rn.Modal>[0] & { animationType?: string }) => { modal.requestClose = props.onRequestClose ?? null; modal.animation = props.animationType; return rn.Modal(props); },
    Linking: { ...rn.Linking, openSettings: device.openSettings },
  };
});
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../components/Text', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: (_target, key) => `token:${String(key)}` }) }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: app.language }) }));
vi.mock('../../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => device.announce }));
vi.mock('../../lib/reduceMotion', () => ({ useReduceMotion: () => app.reduceMotion }));
const buzz = vi.hoisted(() => ({ success: vi.fn(async () => undefined), warning: vi.fn(async () => undefined), select: vi.fn(async () => undefined) }));
vi.mock('../../services/haptics', () => ({ haptics: buzz }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => null, captureSessionWriter: () => null }));

import { CAMERA_REFUSED } from './CheckinCamera';
import { resetCheckinSurface } from './checkinSurface';
import { CheckinScanSheet } from './CheckinScanSheet';
import { CheckinStation, STATION_CLOSED, STATION_RESULT_MS, STATION_RETRY_USED, STATION_UNSAVED, STATION_UNSAVED_CLOSED, refusedScan } from './CheckinStation';

function result(overrides: Partial<MobileEventScanResult> = {}): MobileEventScanResult {
  return {
    memberUserId: 'member-1', memberName: 'Rosa María Delgado', checkedIn: true, alreadyCheckedIn: false,
    checkedInAt: null, timeZone: null, memberAwardedPoints: 5, scannerAwardedPoints: 0,
    ...overrides,
  } as MobileEventScanResult;
}

function refusal(details: string) {
  return Object.assign(new Error('refused'), { details });
}

let view: Rendered | null = null;
const onLeave = vi.fn();
async function open(scan: (token: string) => Promise<MobileEventScanResult>, wrap: (node: ReactNode) => ReactNode = (node) => node, animated?: boolean) {
  view = await render(wrap(h(CheckinStation, { eventTitle: 'Winter committee member training', language: app.language, scan, onLeave, animated })));
  return view.container;
}
async function scanCode(data: string) {
  await act(async () => { cameraStandIn.scan?.({ data, type: 'qr' }); });
}
async function wait(ms: number) {
  await act(async () => { await new Promise((done) => setTimeout(done, ms)); });
}

beforeEach(() => {
  resetCameraStandIn();
  resetCheckinSurface();
  setPlatform('ios');
  app.language = 'en';
  app.reduceMotion = false;
  modal.requestClose = null;
  onLeave.mockReset();
  buzz.success.mockClear();
  buzz.warning.mockClear();
  device.announce.mockClear();
  device.openSettings.mockClear();
});
afterEach(async () => {
  vi.useRealTimers();
  await view?.unmount();
  view = null;
});

describe('phone check-in station', () => {
  it('keeps the screen awake only while it is on, and shows no count or other screens (9A)', async () => {
    const container = await open(vi.fn());
    expect(keepAwakeStandIn.active).toBe(1);
    expect(container.textContent).toContain('Winter committee member training');
    expect(container.textContent).not.toMatch(/\d+\s+(checked|of)\b/iu);
    expect(getExposed(container, 'Camera is reading')).toBeTruthy();
    expect(container.querySelector('[data-testid="camera-view"]')).not.toBeNull();
    await view?.unmount();
    view = null;
    expect(keepAwakeStandIn.active).toBe(0);
  });

  it('shows the first name in a green card with one vibration, then clears after 3 seconds (2A, 3A, 4A)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const scan = vi.fn(async () => result());
    const container = await open(scan);
    await scanCode('ab12cde');
    expect(scan).toHaveBeenCalledWith('AB12CDE');
    const card = getExposed(container, 'Clear and scan the next code');
    expect(card.textContent).toContain('Rosa');
    expect(card.textContent).not.toContain('Delgado');
    expect(card.textContent).toContain('Checked in');
    expect(buzz.success).toHaveBeenCalledTimes(1);
    expect(buzz.warning).not.toHaveBeenCalled();
    expect(device.announce).toHaveBeenCalledWith('This worker, checked in');
    await act(async () => { vi.advanceTimersByTime(STATION_RESULT_MS - 1); });
    expect(container.textContent).toContain('Rosa');
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(container.textContent).not.toContain('Rosa');
  });

  it('clears the card early on a tap and reads the next code', async () => {
    const scan = vi.fn(async () => result());
    const container = await open(scan);
    await scanCode('AB12CDE');
    await press(getExposed(container, 'Clear and scan the next code'));
    expect(container.textContent).not.toContain('Rosa');
    await scanCode('ZX98YWV');
    expect(scan).toHaveBeenLastCalledWith('ZX98YWV');
  });

  it('does not send a code again that is still held up when the card clears', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const scan = vi.fn(async () => result());
    const container = await open(scan);
    await scanCode('AB12CDE');
    // The camera keeps reporting the held code while the card shows.
    for (let step = 0; step < 6; step += 1) {
      await act(async () => { vi.advanceTimersByTime(500); });
      await scanCode('AB12CDE');
    }
    expect(container.textContent).not.toContain('Rosa');
    await scanCode('AB12CDE');
    expect(scan).toHaveBeenCalledTimes(1);
    // Another member's code goes through at once.
    await scanCode('ZX98YWV');
    expect(scan).toHaveBeenLastCalledWith('ZX98YWV');
  });

  it('holds back a code just sent while it stays in view, even after another code was read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const scan = vi.fn(async () => result());
    const container = await open(scan);
    await scanCode('AB12CDE');
    // The next member holds a code up beside it while the card shows.
    await scanCode('ZX98YWV');
    await press(getExposed(container, 'Clear and scan the next code'));
    await act(async () => { vi.advanceTimersByTime(1_000); });
    // The first code, still in view, is not sent again and refused as used.
    await scanCode('AB12CDE');
    expect(scan).toHaveBeenCalledTimes(1);
    await scanCode('ZX98YWV');
    expect(scan).toHaveBeenCalledTimes(2);
    expect(scan).toHaveBeenLastCalledWith('ZX98YWV');
  });

  it('says the worker is probably checked in when a retried code comes back used', async () => {
    const scan = vi.fn<(token: string) => Promise<MobileEventScanResult>>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockRejectedValueOnce(refusal('scan_code_used'));
    const container = await open(scan);
    await scanCode('AB12CDE');
    await press(getExposed(container, 'Try again'));
    expect(container.textContent).toContain(STATION_RETRY_USED);
    expect(container.textContent).not.toContain('That code has already been used.');
  });

  it('treats pressing Check in on the kept code as the retry too', async () => {
    const scan = vi.fn<(token: string) => Promise<MobileEventScanResult>>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockRejectedValueOnce(refusal('scan_code_used'));
    const container = await open(scan);
    await scanCode('AB12CDE');
    await press(getExposed(container, 'Check in'));
    expect(scan).toHaveBeenLastCalledWith('AB12CDE');
    expect(container.textContent).toContain(STATION_RETRY_USED);
  });

  it('slides in from a press and appears at once when restored', async () => {
    await open(vi.fn());
    expect(modal.animation).toBe('slide');
    await view?.unmount();
    await open(vi.fn(), undefined, false);
    expect(modal.animation).toBe('none');
  });

  it('ignores reads while a card shows, and a code held in view', async () => {
    const scan = vi.fn(async () => result());
    await open(scan);
    await scanCode('AB12CDE');
    await scanCode('ZX98YWV');
    expect(scan).toHaveBeenCalledTimes(1);
    await scanCode('https://example.test/not-a-code');
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('names an earlier check-in in the event zone with its label (5A)', async () => {
    const scan = vi.fn(async () => result({ alreadyCheckedIn: true, checkedInAt: '2026-12-19T05:15:00Z', timeZone: 'America/Los_Angeles' }));
    const container = await open(scan);
    await scanCode('AB12CDE');
    const card = getExposed(container, 'Clear and scan the next code');
    expect(card.textContent).toMatch(/Already checked in at 9:15\sPM PST/u);
    expect(buzz.success).toHaveBeenCalledTimes(1);
  });

  it('says "an earlier time" when the zone cannot be read', async () => {
    const scan = vi.fn(async () => result({ alreadyCheckedIn: true, checkedInAt: '2026-12-19T05:15:00Z', timeZone: null }));
    const container = await open(scan);
    await scanCode('AB12CDE');
    expect(container.textContent).toContain('Already checked in at an earlier time');
  });

  it('shows a refused code with its reason and two vibrations, no card (4A)', async () => {
    const scan = vi.fn(async () => { throw refusal('scan_code_used'); });
    const container = await open(scan);
    await scanCode('AB12CDE');
    await wait(250);
    expect(container.textContent).toContain('That code has already been used.');
    expect(buzz.warning).toHaveBeenCalledTimes(2);
    expect(buzz.success).not.toHaveBeenCalled();
    expect(() => getExposed(container, 'Try again')).toThrow();
    expect(() => getExposed(container, 'Clear and scan the next code')).toThrow();
  });

  it('keeps the code and offers a retry when a save does not get through', async () => {
    const scan = vi.fn<(token: string) => Promise<MobileEventScanResult>>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(result());
    const container = await open(scan);
    await scanCode('AB12CDE');
    expect(container.textContent).toContain(STATION_UNSAVED);
    expect((getExposed(container, 'Worker check-in code') as HTMLInputElement).value).toBe('AB12CDE');
    expect(buzz.warning).not.toHaveBeenCalled();
    await press(getExposed(container, 'Try again'));
    expect(scan).toHaveBeenLastCalledWith('AB12CDE');
    expect(container.textContent).not.toContain(STATION_UNSAVED);
    expect(container.textContent).toContain('Rosa');
  });

  it('does not resend an unsaved code still held in view by itself; Try again resends it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const scan = vi.fn<(token: string) => Promise<MobileEventScanResult>>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(result());
    const container = await open(scan);
    await scanCode('AB12CDE');
    // A failed save does not loop: the held code is not sent again on each read.
    for (let step = 0; step < 4; step += 1) {
      await act(async () => { vi.advanceTimersByTime(500); });
      await scanCode('AB12CDE');
    }
    expect(scan).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain(STATION_UNSAVED);
    await press(getExposed(container, 'Try again'));
    expect(scan).toHaveBeenCalledTimes(2);
    expect(scan).toHaveBeenLastCalledWith('AB12CDE');
  });

  it('retries a failed code read again after another code was sent, as its retry (#15053)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const scan = vi.fn<(token: string) => Promise<MobileEventScanResult>>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(result({ memberName: 'Ana Ruiz' }))
      .mockRejectedValueOnce(refusal('scan_code_used'));
    const container = await open(scan);
    await scanCode('AB12CDE');
    expect(container.textContent).toContain(STATION_UNSAVED);
    // The next member's code goes, which clears the failed code's notice.
    await scanCode('ZX98YWV');
    expect(scan).toHaveBeenLastCalledWith('ZX98YWV');
    await press(getExposed(container, 'Clear and scan the next code'));
    await act(async () => { vi.advanceTimersByTime(1_000); });
    // The failed code, read again within 4 seconds, is sent again as its retry.
    await scanCode('AB12CDE');
    expect(scan).toHaveBeenCalledTimes(3);
    expect(scan).toHaveBeenLastCalledWith('AB12CDE');
    expect(container.textContent).toContain(STATION_RETRY_USED);
  });

  it('never lets two failing codes in view resend each other without end (#15053)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const scan = vi.fn<(token: string) => Promise<MobileEventScanResult>>(async () => { throw new Error('network down'); });
    await open(scan);
    // Two members hold failing codes up side by side; the camera keeps reading both.
    for (let step = 0; step < 12; step += 1) {
      await scanCode(step % 2 === 0 ? 'AB12CDE' : 'ZX98YWV');
      await act(async () => { vi.advanceTimersByTime(250); });
    }
    // A goes and fails; B (not failed yet) goes and releases A for one more
    // try; A's retry fails and releases nothing. Then both stay held.
    expect(scan).toHaveBeenCalledTimes(3);
    // A code that has not failed releases both for one more try each.
    scan.mockResolvedValueOnce(result());
    await scanCode('QW34ERT');
    await press(getExposed(view!.container, 'Clear and scan the next code'));
    for (let step = 0; step < 6; step += 1) {
      await scanCode(step % 2 === 0 ? 'AB12CDE' : 'ZX98YWV');
      await act(async () => { vi.advanceTimersByTime(250); });
    }
    expect(scan).toHaveBeenCalledTimes(6);
  });

  it('says an unsaved check-in cannot be tried again on the closed station, with no Try again (#15053)', async () => {
    const scan = vi.fn<(token: string) => Promise<MobileEventScanResult>>().mockRejectedValueOnce(new Error('network down'));
    const props = { eventTitle: 'Winter committee member training', language: app.language, scan, onLeave };
    view = await render(h(CheckinStation, props));
    const container = view.container;
    await scanCode('AB12CDE');
    expect(getExposed(container, 'Try again')).toBeTruthy();
    await view.rerender(h(CheckinStation, { ...props, closed: true }));
    expect(container.textContent).toContain(STATION_UNSAVED_CLOSED);
    expect(container.textContent).not.toContain(STATION_UNSAVED);
    expect(exposedNamesOf(container)).not.toContain('Try again');
  });

  it('shows and speaks a save answered after check-in closed, then the closed line, once', async () => {
    let answer: (value: MobileEventScanResult) => void = () => undefined;
    const scan = vi.fn(() => new Promise<MobileEventScanResult>((done) => { answer = done; }));
    const props = { eventTitle: 'Winter committee member training', language: app.language, scan, onLeave };
    view = await render(h(CheckinStation, props));
    const container = view.container;
    await scanCode('AB12CDE');
    await view.rerender(h(CheckinStation, { ...props, closed: true }));
    // The answer is still pending: the closed line waits for it.
    expect(container.textContent).toContain(STATION_CLOSED);
    expect(device.announce).not.toHaveBeenCalled();
    await act(async () => { answer(result()); });
    expect(container.textContent).toContain('Rosa');
    expect(container.textContent).toContain('Checked in');
    expect(device.announce).toHaveBeenCalledTimes(1);
    expect(device.announce).toHaveBeenLastCalledWith(`This worker, checked in ${STATION_CLOSED}`);
    await view.rerender(h(CheckinStation, { ...props, closed: true }));
    expect(device.announce).toHaveBeenCalledTimes(1);
  });

  it('speaks the closed line once when nothing is in flight', async () => {
    const props = { eventTitle: 'Winter committee member training', language: app.language, scan: vi.fn(), onLeave };
    view = await render(h(CheckinStation, props));
    await view.rerender(h(CheckinStation, { ...props, closed: true }));
    await view.rerender(h(CheckinStation, { ...props, closed: true }));
    expect(device.announce).toHaveBeenCalledTimes(1);
    expect(device.announce).toHaveBeenLastCalledWith(STATION_CLOSED);
    expect(exposedNamesOf(view.container)).not.toContain('Worker check-in code');
  });

  it('checks in a typed code, cleaned as the website does', async () => {
    const scan = vi.fn(async () => result());
    const container = await open(scan);
    const field = getExposed(container, 'Worker check-in code');
    const button = getExposed(container, 'Check in');
    expect(button.getAttribute('aria-description')).toBe('Type the 7-character code first.');
    await type(field, 'ab-12 cd');
    await type(field, 'ab12cde');
    await press(getExposed(container, 'Check in'));
    expect(scan).toHaveBeenCalledWith('AB12CDE');
    expect((getExposed(container, 'Worker check-in code') as HTMLInputElement).value).toBe('');
  });

  it('sends a whole typed code from the keyboard Return key, and not a partial one', async () => {
    const scan = vi.fn(async () => result());
    const container = await open(scan);
    const field = () => getExposed(container, 'Worker check-in code');
    const submit = async () => { await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }); };
    await type(field(), 'ab12cd');
    await submit();
    expect(scan).not.toHaveBeenCalled();
    await type(field(), 'ab12cde');
    await submit();
    expect(scan).toHaveBeenCalledWith('AB12CDE');
  });

  it('asks before leaving, from the quiet button and from Android back (7A)', async () => {
    setPlatform('android');
    const container = await open(vi.fn());
    await press(getExposed(container, 'Leave the station'));
    expect(container.textContent).toContain('Leave the station?');
    await press(getExposed(container, 'Stay at the station'));
    expect(onLeave).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Leave the station?');
    await act(async () => { modal.requestClose?.(); });
    expect(container.textContent).toContain('Leave the station?');
    await press(getExposed(container, 'Leave the station'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('opens and closes the lock guide', async () => {
    const container = await open(vi.fn());
    await press(getExposed(container, 'How to lock this phone to the station'));
    expect(container.textContent).toContain('Guided Access');
    expect(container.textContent).toContain('screen pinning');
    await press(getExposed(container, 'Hide how to lock this phone'));
    expect(container.textContent).not.toContain('Guided Access');
  });

  it('reads in Spanish', async () => {
    app.language = 'es';
    const scan = vi.fn(async () => result());
    const container = await open(scan);
    expect(getExposed(container, 'Registrar asistencia')).toBeTruthy();
    await scanCode('AB12CDE');
    expect(getExposed(container, 'Borrar y escanear el siguiente código').textContent).toContain('Asistencia registrada');
    await press(getExposed(container, 'Borrar y escanear el siguiente código'));
    await press(getExposed(container, 'Salir de la estación'));
    expect(getExposed(container, 'Quedarse en la estación')).toBeTruthy();
  });
});

describe('the station camera', () => {
  it('asks for the camera once when it opens, and not when it is already allowed', async () => {
    await open(vi.fn());
    expect(cameraStandIn.requests).toBe(0);
    await view?.unmount();
    cameraStandIn.permission = { granted: false, canAskAgain: true, status: 'undetermined' };
    cameraStandIn.answer = { granted: true, canAskAgain: true, status: 'granted' };
    await open(vi.fn());
    expect(cameraStandIn.requests).toBe(1);
  });

  it('never asks again by itself when the window remounts after the prompt (resume re-check)', async () => {
    // Android's prompt backgrounds the app; the resume re-check remounts the
    // station. A refusal must not bring the same prompt back on every return.
    cameraStandIn.permission = { granted: false, canAskAgain: true, status: 'undetermined' };
    cameraStandIn.answer = { granted: false, canAskAgain: true, status: 'denied' };
    await open(vi.fn());
    expect(cameraStandIn.requests).toBe(1);
    await view?.unmount();
    const container = await open(vi.fn());
    expect(cameraStandIn.requests).toBe(1);
    await press(getExposed(container, 'Allow the camera'));
    expect(cameraStandIn.requests).toBe(2);
  });

  it('says how to turn a refused camera back on, and the typed field still works', async () => {
    cameraStandIn.permission = { granted: false, canAskAgain: false, status: 'denied' };
    const scan = vi.fn(async () => result());
    const container = await open(scan);
    expect(cameraStandIn.requests).toBe(0);
    expect(container.textContent).toContain(CAMERA_REFUSED);
    await press(getExposed(container, 'Open Settings'));
    expect(device.openSettings).toHaveBeenCalledTimes(1);
    await type(getExposed(container, 'Worker check-in code'), 'AB12CDE');
    await press(getExposed(container, 'Check in'));
    expect(scan).toHaveBeenCalledWith('AB12CDE');
  });

  it('says so when the camera cannot start', async () => {
    const container = await open(vi.fn());
    await act(async () => { cameraStandIn.mountError?.(); });
    expect(container.textContent).toContain('The camera could not start on this phone. Type the code below.');
  });
});

describe('refusedScan', () => {
  it('tells a server refusal from a save that did not get through', () => {
    expect(refusedScan(refusal('scan_code_expired'))).toBe(true);
    expect(refusedScan(refusal(' scan_not_steward '))).toBe(true);
    expect(refusedScan(new Error('fetch failed'))).toBe(false);
    expect(refusedScan(refusal('something_else'))).toBe(false);
    expect(refusedScan(null)).toBe(false);
  });
});

describe('the desk scan sheet', () => {
  it('hands one whole code to the desk and closes on Close', async () => {
    const onCode = vi.fn();
    const onClose = vi.fn();
    view = await render(h(CheckinScanSheet, { eventTitle: 'Winter committee member training', onCode, onClose }));
    expect(view.container.textContent).toContain('Scan a check-in code');
    await scanCode('not a code');
    expect(onCode).not.toHaveBeenCalled();
    await scanCode('ab12cde');
    expect(onCode).toHaveBeenCalledWith('AB12CDE');
    await press(getExposed(view.container, 'Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(keepAwakeStandIn.active).toBe(0);
  });
});
