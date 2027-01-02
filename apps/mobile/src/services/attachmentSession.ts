import type { MobileSessionWriter } from './supabase';

// The sensitive-file HTTP helpers consume only auth.getSession. Give them the
// binder's checked session read, never the mutable shared Auth namespace. Each
// upload pins that exact read; case packet downloads request a new proof on
// each chunk.
export function attachmentHttpClient(writer?: MobileSessionWriter) {
  return {
    auth: {
      async getSession() {
        if (!writer) throw new Error('The account changed before this was sent.');
        return { data: { session: await writer.session() }, error: null };
      },
    },
  };
}

export async function attachmentWriteClient(writer?: MobileSessionWriter) {
  if (!writer) throw new Error('The account changed before this was sent.');
  return writer.client();
}
