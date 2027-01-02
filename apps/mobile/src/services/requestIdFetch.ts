import { requestIdFetch } from '../../../../src/lib/requestIds.js';
import type { Session } from '@supabase/supabase-js';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { guardedFetch } from '../../../../src/lib/transportGuard.js';
import { nativeRandomUUID } from './nativeRandomUUID';
import { nativeObservationGeneration, nativeTroubleshootingTrail, noteNativeRequestResult } from './troubleshootingCapture';

export { nativeRandomUUID };

// The practice route guard rejects before fetch. Preserve the original error
// without classifying an actual network rejection by its message.
const localRefusals = new WeakSet<Error>();
export function localRequestRefusal(error: Error): Error {
  localRefusals.add(error);
  return error;
}

// REQ-UNIONGROUND-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 2): every Supabase call from the phone carries a random
// request id (x-ug-request-id; src/lib/requestIds.js), so a failure a person
// reports can be matched with the server's logs. Hermes has no
// crypto.randomUUID, so the id comes from expo-crypto, loaded only when it is
// first needed (as in ScheduleMeetingCard): a module that imports the
// Supabase client must not load a native module. Nothing is stored.
export function nativeRequestIdFetch(transport: typeof fetch, capturedSession?: Session): typeof fetch {
  const randomUUID = () => nativeRandomUUID();
  const generation = () => nativeTroubleshootingTrail.generation;
  const unobserved = requestIdFetch(transport, { randomUUID });
  const origin = capturedSession === undefined ? undefined : nativeObservationGeneration(capturedSession);
  const wrapped: typeof fetch = (input, init) => {
    // A retry must not adopt the login active after SDK setup or backoff.
    if (origin !== undefined && origin !== generation()) return unobserved(input, init);
    const signal = init?.signal ?? (typeof input === 'object' && 'signal' in input ? input.signal : undefined);
    const page = nativeTroubleshootingTrail.page;
    if (signal?.aborted || !page) return unobserved(input, init);
    return requestIdFetch(transport, {
      randomUUID, generation,
      onResult(result) {
        if (result.error instanceof WriterSessionChanged || (result.error instanceof Error && localRefusals.has(result.error))) return;
        noteNativeRequestResult(result, page);
      },
    })(input, init);
  };
  return Object.assign(guardedFetch(wrapped), { transport });
}
