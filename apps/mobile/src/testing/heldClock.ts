import { groupTimeZone } from '../../../../src/lib/zoneTime.js';
import type { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';

type SessionClock = ReturnType<typeof useSessionViewerTimeZone>;

const zone: string = groupTimeZone(null);

/** The group clock as the server answers it while group zones are held: read, and the starting zone for everyone. */
export const heldClock: SessionClock = {
  zones: { released: false }, viewerZone: zone, resolvedViewerZone: zone, clockReading: false,
};
