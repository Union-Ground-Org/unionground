// Adapter for synchronous Supabase query builders. Building a query does not
// dispatch it: replay its SDK method chain only after the shared writer has
// checked the composing person and produced a captured client. All transport,
// headers, serialization, filters and deadlines remain the real SDK's.
import { PRIVATE_UPLOAD_EXPIRY_CLIENT } from "./privateUploadRegistration.js";
import { sameAuthSessionLineage } from "./exactSessionStorage.js";
import { refusedForRestriction } from "./sessionRestriction.js";
import { readerLifetimeOf } from "./readerLifetime.js";

export function createSessionBoundDataClient(writer, sharedClient, { verifySession, formUploadExpiryNotices = false, onRestricted = null } = {}) {
  // One place for every query: a PIN session refused in the ordinary sign-in
  // words gets the step-up refusal the screens already know how to answer.
  async function answered(client, reply) {
    if (reply?.error?.code !== "42501") return reply;
    try {
      const session = writer.sessionOf(client);
      // The answer is about the sign-in that sent the query. After a sign-out
      // or another sign-in, the same person's included, it is not asked for,
      // and one still on its way is dropped.
      const signedIn = async () => sameAuthSessionLineage(session, await writer.session());
      if (!await signedIn() || !await refusedForRestriction(reply.error, client, session) || !await signedIn()) return reply;
      onRestricted?.(session);
      return { ...reply, error: { ...reply.error, message: "step-up required" } };
    } catch {
      return reply;
    }
  }
  async function run(steps) {
    if (!writer) throw new Error("The account changed before this was sent.");
    const client = await writer.client();
    let result = client;
    for (const [method, args] of steps) {
      // Older adapters may pin an earlier preflight token on their builder.
      // The checked client's current bearer owns this dispatch.
      if (method === "setHeader" && String(args[0]).toLowerCase() === "authorization") continue;
      result = result[method](...args);
    }
    return answered(client, await result);
  }
  function query(steps) {
    let dispatched;
    const start = () => dispatched ??= run(steps);
    return new Proxy({}, {
      get(_target, name) {
        if (name === "then") return (resolve, reject) => start().then(resolve, reject);
        if (name === "catch") return (reject) => start().catch(reject);
        if (name === "finally") return (finish) => start().finally(finish);
        if (typeof name !== "string") return undefined;
        return (...args) => query([...steps, [name, args]]);
      },
    });
  }
  const session = async () => {
    if (!writer) throw new Error("The account changed before this was sent.");
    return writer.session();
  };
  return {
    // A new composing person gets a new facade; the app's reader stays the same.
    readerLifetime: sharedClient ? readerLifetimeOf(sharedClient) : undefined,
    rpc: (...args) => query(formUploadExpiryNotices && args[0] === "register_member_form_file"
      ? [["rpc", args], ["setHeader", ["x-client-info", PRIVATE_UPLOAD_EXPIRY_CLIENT]]]
      : [["rpc", args]]),
    from: (...args) => query([["from", args]]),
    storage: {
      from: (...args) => new Proxy({}, {
        get(_target, method) {
          // Public URL construction is synchronous and sends no request.
          if (method === "getPublicUrl") return (...options) => sharedClient.storage.from(...args).getPublicUrl(...options);
          return async (...options) => {
            if (!writer) throw new Error("The account changed before this was sent.");
            const storage = (await writer.client()).storage.from(...args);
            return storage[method](...options);
          };
        },
      }),
    },
    functions: { invoke: async (...args) => {
      if (!writer) throw new Error("The account changed before this was sent.");
      return (await writer.client()).functions.invoke(...args);
    } },
    // HTTP helpers consume the checked session; they never read the mutable
    // shared session after selecting the composing person.
    auth: {
      getSession: async () => ({ data: { session: await session() }, error: null }),
      getUser: async () => {
        const current = await session();
        if (!verifySession) throw new Error("The authenticated reader is unavailable.");
        return verifySession(current);
      },
    },
    // Subscription setup/teardown remains on the live socket. Application
    // writes use rpc/from/storage above, never the mutable socket's bearer.
    channel: (...args) => sharedClient.channel(...args),
    removeChannel: (...args) => sharedClient.removeChannel(...args),
  };
}
