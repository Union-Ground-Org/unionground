// Staff can hold a case of their own, and a member reads their own proof
// on the page staff use. One's own file needs no entry in an access history, so
// it never waits for one. A sign-in that cannot be read counts as somebody else.
export async function belongsToReader(client, ownerId) {
  if (!ownerId) return false;
  try {
    const session = await client.auth.getSession();
    return session?.data?.session?.user?.id === ownerId;
  } catch { return false; /* swallow-ok: the entry is asked for, as for anybody else's file */ }
}
