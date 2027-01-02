import { describe, expect, it, vi } from 'vitest';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';

import { nativeUiText } from '../lib/nativeUiCopy';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { caseTopicNote, SAVE_FAILURE_MESSAGES, saveThenReload } from './caseRowTopicModel';

// #7059: the case-topic cards' save path and notes.
describe('case-topic switch save then reload', () => {
  const confirmed = { value: true, note: 'note' };

  it('shows the server answer after a save and its re-read both succeed', async () => {
    const save = vi.fn(async () => undefined);
    const reload = vi.fn(async () => ({ value: true, note: 'fresh' }));
    await expect(saveThenReload(save, reload, confirmed)).resolves.toEqual({ failure: null, setting: { value: true, note: 'fresh' } });
    expect(save).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each([
    ['no response', 0, '', 'unconfirmed'],
    ['rate limit', 429, '42501', 'unconfirmed'],
    ['gateway error', 502, '42501', 'unconfirmed'],
    ['permission refusal', 403, '42501', 'save'],
    ['unverified session', 401, '42501', 'save'],
    ['expired token', 401, 'PGRST301', 'signIn'],
    ['gateway with token-shaped error', 502, 'PGRST301', 'unconfirmed'],
  ])('separates save outcomes for %s and does not re-read', async (_failure, status, code, failure) => {
    const reload = vi.fn(async () => confirmed);
    const error = attachBusinessRpcProvenance({ code, message: 'Move not acknowledged', details: null, hint: null }, status);
    await expect(saveThenReload(async () => { throw error; }, reload, confirmed)).resolves.toEqual({ failure });
    expect(reload).not.toHaveBeenCalled();
  });

  it.each<[string, unknown, string, string, string]>([
    ['sign-in rejection', attachBusinessRpcProvenance({ code: 'PGRST302', message: 'JWT required', details: null, hint: null }, 401), 'signIn',
      'Sign in again to change this setting. The change wasn’t saved.',
      'Vuelve a iniciar sesión para cambiar esta configuración. No se guardó el cambio.'],
    ['required verification', attachBusinessRpcProvenance({ code: '42501', message: 'authentication required', details: null, hint: null }, 403), 'verification',
      'Verify your sign-in to change this setting. The change wasn’t saved.',
      'Verifica tu inicio de sesión para cambiar esta configuración. No se guardó el cambio.'],
    ['blocked before sending', new WriterSessionChanged(), 'notSent',
      'We couldn’t verify your sign-in on this device, so the change wasn’t sent. Try again.',
      'No pudimos verificar tu inicio de sesión en este dispositivo, así que no se envió el cambio. Inténtalo de nuevo.'],
  ])('names %s in both languages without reading back a refused write', async (_cause, error, failure, en, es) => {
    const reload = vi.fn(async () => confirmed);
    const result = await saveThenReload(async () => { throw error; }, reload, confirmed);
    expect(result).toEqual({ failure });
    expect(reload).not.toHaveBeenCalled();
    if (!result.failure) throw new Error('Expected failed save');
    const key = SAVE_FAILURE_MESSAGES[result.failure];
    expect(nativeUiText('en')(key)).toBe(en);
    expect(nativeUiText('es')(key)).toBe(es);
  });

  it('reports a failed re-read after a confirmed save as a reload failure and shows the saved value', async () => {
    await expect(saveThenReload(async () => undefined, async () => { throw new Error('offline'); }, confirmed)).resolves.toEqual({ failure: 'reload', setting: confirmed });
  });

  it('says a different thing for each failure', () => {
    expect(SAVE_FAILURE_MESSAGES.save).toContain('The change wasn’t saved.');
    expect(SAVE_FAILURE_MESSAGES.unconfirmed).toContain('We couldn’t confirm the change.');
    expect(SAVE_FAILURE_MESSAGES.reload).toContain('Your choice was saved');
    expect(SAVE_FAILURE_MESSAGES.reload).not.toContain('has not changed');
  });
});

describe('committee member case-topic note', () => {
  it('keeps the neutrality sentence beside the chapter-on note', () => {
    expect(caseTopicNote(true)).toBe('Your campaign shows issue topics in lists. Restricted and private-identity issues stay neutral.');
    expect(caseTopicNote(false)).toBe('Only your own lists change. Other people see what the campaign setting allows. Restricted and private-identity issues stay neutral.');
  });
});
