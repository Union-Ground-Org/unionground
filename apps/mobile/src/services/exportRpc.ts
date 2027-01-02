import { assertStillOpening } from '../lib/coveredShares';
import { createCapturedSessionRpcClient, type MobileSessionWriter } from './supabase';

// A builder is not a send: the SDK still awaits its token before fetch. Guard
// both sides of that wait, using only the initiating writer's checked session.
export async function exportRpc(
  writer: MobileSessionWriter,
  name: 'get_admin_member_directory' | 'export_member_directory_csv' | 'download_admin_approval_export',
  args: Record<string, unknown>,
  opening: AbortSignal,
  current: () => boolean,
  sending?: () => void,
): Promise<unknown> {
  const check = () => {
    assertStillOpening(opening);
    if (!current()) throw new Error('Reader changed');
  };
  check();
  const session = await writer.session();
  check();
  const client = createCapturedSessionRpcClient(session, async (input, init) => {
    check();
    sending?.();
    return fetch(input, init);
  });
  const { data, error }: { data: unknown; error: unknown } = await client.rpc(name, args).abortSignal(opening);
  if (error) throw error;
  return data;
}
