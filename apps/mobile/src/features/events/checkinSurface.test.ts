import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkinSurface, checkinSurfaceFor, closeCheckinSurface, openCheckinSurface, resetCheckinSurface, subscribeCheckinSurface, takeCameraAsk,
} from './checkinSurface';

// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): the open
// station or Scan outlives the resume re-check's remount for the reader who
// opened it, and only for that reader.
beforeEach(() => resetCheckinSurface());

describe('check-in surface held above the route', () => {
  it('reopens for the same reader scope and kind only', () => {
    openCheckinSurface('reader-a', 'event-1', 'station');
    const current = checkinSurface();
    expect(checkinSurfaceFor(current, 'reader-a', 'station')).toBe('event-1');
    expect(checkinSurfaceFor(current, 'reader-a', 'scan')).toBeNull();
    expect(checkinSurfaceFor(current, 'reader-b', 'station')).toBeNull();
    // The resume's booting read has no scope and shows nothing.
    expect(checkinSurfaceFor(current, null, 'station')).toBeNull();
  });

  it('closes only for the scope that opened it, and tells subscribers', () => {
    const listener = vi.fn();
    const stop = subscribeCheckinSurface(listener);
    openCheckinSurface('reader-a', 'event-1', 'scan');
    closeCheckinSurface('reader-b');
    expect(checkinSurface()).not.toBeNull();
    closeCheckinSurface('reader-a');
    expect(checkinSurface()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    openCheckinSurface('reader-a', 'event-2', 'station');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('lets the camera ask once per app run', () => {
    expect(takeCameraAsk()).toBe(true);
    expect(takeCameraAsk()).toBe(false);
  });
});
