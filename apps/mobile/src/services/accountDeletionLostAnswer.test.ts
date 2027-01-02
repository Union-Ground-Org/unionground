import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { FetchError } from '../../node_modules/expo/src/winter/fetch/FetchErrors';

vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, portalBaseUrl: 'https://portal.test' } }));
import { deleteMobileAccount } from './accountDeletion';

afterEach(() => { vi.unstubAllGlobals(); });
const session = { access_token: 'token' } as Session;

// The apps' fetch is Expo's. This is its own error, not a copy, so an
// update that changes it is seen here: the phone would say
// again that an account was not deleted although it may be gone.
describe('an account deletion whose answer never came', () => {
  it.each([
    ['the connection was cut', FetchError.createFromError(new Error('java.net.SocketException: Connection reset'))],
    ['the time limit ended', new FetchError('The operation was aborted.')],
  ])('is not called "not deleted" when %s', async (_what, error) => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(error);
    vi.stubGlobal('fetch', send);
    await expect(deleteMobileAccount(session, 'DELETE MY ACCOUNT')).rejects.toThrow('account-delete-indeterminate');
    expect(send).toHaveBeenCalledOnce();
  });
  it('stays a refusal when the server refuses', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ error: 'reauth-failed' }), { status: 403 })));
    await expect(deleteMobileAccount(session, 'DELETE MY ACCOUNT')).rejects.toThrow('reauth-failed');
  });
});
