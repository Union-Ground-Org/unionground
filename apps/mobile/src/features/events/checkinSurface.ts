// REQ-UNIONGROUND-PHONE-EVENT-CHECK-IN-STATION-20261218 (#14589): which
// event's check-in station or camera Scan is open, held above the route.
//
// Every resume runs the session re-check (AppProvider `clearProtectedState`,
// mode 'booting'), which unmounts the route until the reader is authorized
// again. Android's camera prompt backgrounds the app, so state held on the
// events desk was lost the moment the phone asked for the camera: the station
// closed on its own first use, and a person who locked the phone at the
// station came back to the desk's list of names. The open surface lives here
// instead, keyed to the reader scope that opened it, so the desk that mounts
// after the re-check reopens it for the same reader (only once that reader's
// events load: a Scan only while the event still allows check-in, a station
// closed once it no longer does, #15017) and drops it for any other.
//
// The same holds for the camera question: the phone is asked once per app
// run when a camera window first opens, never again by itself after a
// remount, so a refusal is not followed by the same prompt on every return.

export type CheckinSurface = { scope: string; eventID: string; kind: 'station' | 'scan' };

let surface: CheckinSurface | null = null;
let cameraAsked = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeCheckinSurface(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function checkinSurface(): CheckinSurface | null {
  return surface;
}

/** Opens the station or Scan for one event, replacing any earlier one. */
export function openCheckinSurface(scope: string, eventID: string, kind: CheckinSurface['kind']): void {
  surface = { scope, eventID, kind };
  emit();
}

/** Closes what is open; only for this scope when one is given. */
export function closeCheckinSurface(scope?: string): void {
  if (!surface || (scope !== undefined && surface.scope !== scope)) return;
  surface = null;
  emit();
}

/** The surface open for this reader scope and kind, if any. */
export function checkinSurfaceFor(current: CheckinSurface | null, scope: string | null, kind: CheckinSurface['kind']): string | null {
  return current && scope !== null && current.scope === scope && current.kind === kind ? current.eventID : null;
}

/** True the first time in this app run; the camera window asks only then. */
export function takeCameraAsk(): boolean {
  if (cameraAsked) return false;
  cameraAsked = true;
  return true;
}

/** For tests: forget everything. */
export function resetCheckinSurface(): void {
  surface = null;
  cameraAsked = false;
  emit();
}
