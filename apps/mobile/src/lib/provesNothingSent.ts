import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { businessRpcProvenance } from '../services/businessWriters';
import { needsStepUp } from './sessionRestriction';
import { provesNothingSaved } from './typedTextStore';

/** Whether a send that failed certainly left nothing behind. `refused` names a form's own failures that prove it. */
export function provesNothingSent(error: unknown, refused?: (error: unknown) => boolean): boolean {
  // A failed local lookup never got a client. A confirmed account change
  // ends ownership; a server response is not proof of a local refusal.
  return error instanceof WriterSessionChanged
    ? !error.confirmed && businessRpcProvenance(error) === null
    : needsStepUp(error) || provesNothingSaved(error) || Boolean(refused?.(error));
}
