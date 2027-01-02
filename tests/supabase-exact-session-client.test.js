import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PORTAL_HOST, SUPABASE_ORIGIN, SUPABASE_REF } from "./helpers/fictional-provider.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

const mocks = vi.hoisted(() => ({
  createClient: vi.fn((url, key, options) => ({ url, key, options })),
  navigatorLock: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: mocks.createClient,
  navigatorLock: mocks.navigatorLock,
}));

const LIVE_URL = SUPABASE_ORIGIN;
const LIVE_KEY = "sb_publishable_testkey123456";
const USER_ID = "00000000-0000-4000-8000-000000000102";
const SESSION_ID = "00000000-0000-4000-8000-000000000301";

function session() {
  const payload = Buffer.from(JSON.stringify({ session_id: SESSION_ID })).toString("base64url");
  return {
    user: { id: USER_ID },
    access_token: `header.${payload}.signature`,
    refresh_token: "captured-refresh-token",
  };
}

function memoryStorage() {
  const values = new Map();
  return {
    values,
    getItem: vi.fn((key) => values.get(key) ?? null),
    setItem: vi.fn((key, value) => { values.set(key, value); }),
    removeItem: vi.fn((key) => { values.delete(key); }),
  };
}

async function withLocation(hostname, run) {
  const previous = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...previous, hostname, search: "", pathname: "/m" },
  });
  try {
    return await run();
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: previous });
  }
}

function configureLiveEnvironment() {
  vi.stubEnv("VITE_APP_SURFACE", "saas");
  vi.stubEnv("VITE_UNIONGROUND_SUPABASE_REF", SUPABASE_REF);
  vi.stubEnv("VITE_SUPABASE_URL", LIVE_URL);
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", LIVE_KEY);
  vi.stubEnv("VITE_SAMPLE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SAMPLE_SUPABASE_PUBLISHABLE_KEY", "");
}

describe("browser Supabase exact-session client", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.createClient.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["member", "bounded writer"])("preserves a local %s refusal without a dispatched request", async kind => {
    configureLiveEnvironment();
    const transport = vi.fn();
    vi.stubGlobal("fetch", transport);
    await withLocation("unionground.org", async () => {
      const mod = await import("../src/lib/supabase.js");
      const { guardSignal } = await import("../src/lib/transportGuard.js");
      const { notePage, troubleshootingTrail } = await import("../src/lib/troubleshootingCapture.js");
      const client = kind === "member" ? mod.appSupabase : mod.createCapturedAppSessionRpcClient(session(), { boundedTransport: true });
      notePage("w.home");
      const before = troubleshootingTrail.snapshot();
      const signal = guardSignal(new AbortController().signal, () => false);
      await expect(client.options.global.fetch(`${LIVE_URL}/rest/v1/rpc/list`, { signal }))
        .rejects.toMatchObject({ name: "AbortError", message: "The operation was aborted." });
      expect(transport).not.toHaveBeenCalled();
      expect(troubleshootingTrail.snapshot()).toEqual(before);
    });
  });

  it("fails closed when no configured browser auth store can bind captured cleanup", async () => {
    vi.stubEnv("VITE_APP_SURFACE", "saas");
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");

    await withLocation(PORTAL_HOST, async () => {
      const mod = await import("../src/lib/supabase.js");
      const captured = session();

      expect(mod.appAuthSessionIsClosed(captured)).toBe(false);
      expect(() => mod.createCapturedAppSessionRpcClient(captured)).toThrow(/captured authenticated client/i);
      expect(() => mod.verifyCapturedAppSession(captured)).toThrow(/captured authenticated client/i);
      expect(() => mod.clearCapturedAppSessionLocally(captured)).toThrow(/exact browser session storage/i);
      // The retired-host refusal's clear fails closed the same way.
      expect(() => mod.clearRefusedAppSessionLocally(captured)).toThrow(/exact browser session storage/i);
    });
  });

  it("marks readable-but-uninspectable durable auth storage unavailable", async () => {
    configureLiveEnvironment();
    const deniedStorage = {
      getItem: vi.fn(() => { throw new DOMException("denied", "SecurityError"); }),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    vi.stubGlobal("localStorage", deniedStorage);

    await withLocation(PORTAL_HOST, async () => {
      const mod = await import("../src/lib/supabase.js");

      expect(mod.appAuthStorageUnavailable).toBe(true);
      expect(deniedStorage.getItem).toHaveBeenCalledWith(`sb-${SUPABASE_REF}-auth-token`);
    });
  });

  it("binds captured RPC and local cleanup to the exact durable session", async () => {
    configureLiveEnvironment();
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);

    await withLocation(PORTAL_HOST, async () => {
      const mod = await import("../src/lib/supabase.js");
      const captured = session();
      storage.setItem(mod.appAuthStorageKey, JSON.stringify(captured));

      expect(mod.appAuthStorageUnavailable).toBe(false);
      expect(mod.appAuthSessionIsClosed(captured)).toBe(false);

      const capturedClient = mod.createCapturedAppSessionRpcClient(captured);
      expect(capturedClient.url).toBe(LIVE_URL);
      expect(capturedClient.key).toBe(LIVE_KEY);
      expect(capturedClient.options.auth).toEqual({
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      });
      await expect(capturedClient.options.accessToken()).resolves.toBe(captured.access_token);
      expect(capturedClient.options.global.headers).toEqual({
        "X-Client-Info": "unionground-web-captured-session",
      });

      await expect(Promise.resolve(mod.clearCapturedAppSessionLocally(captured))).resolves.toBe(true);
      expect(mod.appAuthSessionIsClosed(captured)).toBe(true);
      expect(storage.values.get(mod.appAuthStorageKey)).toBe(JSON.stringify(captured));
    });
  });

  // #9229: a private two-person write moved off the shared
  // client keeps the request deadline the shared live client has; other
  // captured readers keep their transport unchanged.
  it("gives a captured client that asks for it the shared client's bounded transport on the live backend", async () => {
    configureLiveEnvironment();
    vi.stubGlobal("localStorage", memoryStorage());

    await withLocation(PORTAL_HOST, async () => {
      const mod = await import("../src/lib/supabase.js");
      const { SAMPLE_REST_REQUEST_TIMEOUT_MS } = await import("../src/lib/sampleRequest.js");
      expect(mod.appBackendKind).toBe("live");
      // #12625: the request-id wrapper is the outer fetch; the live backend's
      // client wraps the platform's own fetch, not a bounded transport.
      expect(mod.createCapturedAppSessionRpcClient(session()).options.global.fetch.transport).toBeUndefined();
      const bounded = mod.createCapturedAppSessionRpcClient(session(), { boundedTransport: true });
      vi.useFakeTimers();
      const transport = vi.fn((_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      }));
      vi.stubGlobal("fetch", transport);
      try {
        const pending = bounded.options.global.fetch(`${LIVE_URL}/rest/v1/rpc/send_member_message`);
        const timedOut = expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
        await vi.advanceTimersByTimeAsync(SAMPLE_REST_REQUEST_TIMEOUT_MS + 1);
        await timedOut;
        expect(transport).toHaveBeenCalledOnce();
        expect(transport.mock.calls[0][1].signal.aborted).toBe(true);
      } finally { vi.useRealTimers(); }
      expect(bounded.options.global.headers).toEqual({ "X-Client-Info": "unionground-web-captured-session" });
      await expect(bounded.options.accessToken()).resolves.toBe(session().access_token);
    });
  });

  // BUG-UG-PKCE-VERIFIER-RETENTION-DISCLOSURE-MATCH-20261027 (#6206): the
  // app's sign-out bypasses auth-js signOut, so it must remove the PKCE
  // verifiers itself once the captured session is cleared, and only then.
  it("removes every PKCE verifier after clearing the captured session, and none when the session is not cleared", async () => {
    configureLiveEnvironment();
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);

    await withLocation(PORTAL_HOST, async () => {
      const mod = await import("../src/lib/supabase.js");
      const key = mod.appAuthStorageKey;
      const captured = session();
      const verifiers = () => [...storage.values.keys()].filter((name) => name.endsWith("-code-verifier")).sort();
      const seed = () => {
        storage.setItem(`${key}-flow-flowaaaa1-code-verifier`, JSON.stringify("verifier-a"));
        storage.setItem(`${key}-flow-flowbbbb2-code-verifier`, JSON.stringify("verifier-b"));
        storage.setItem(`${key}-flows-code-verifier`, JSON.stringify(["flowaaaa1", "flowbbbb2"]));
        storage.setItem(`${key}-code-verifier`, JSON.stringify("verifier-b"));
      };
      seed();
      const pending = verifiers();
      expect(pending).toHaveLength(4);

      // Another lineage is stored: nothing is cleared, so the verifiers stay.
      const other = { ...captured, access_token: `header.${Buffer.from(JSON.stringify({ session_id: "00000000-0000-4000-8000-000000000302" })).toString("base64url")}.signature` };
      storage.setItem(key, JSON.stringify(other));
      const onMatched = vi.fn(() => [storage.getItem(key), mod.appAuthSessionIsClosed(captured)]);
      await expect(mod.clearCapturedAppSessionLocally(captured, { explicitSignOut: true, onMatched })).resolves.toBe(false);
      expect(onMatched).not.toHaveBeenCalled();
      expect(verifiers()).toEqual(pending);

      storage.setItem(key, JSON.stringify(captured));
      await expect(mod.clearCapturedAppSessionLocally(captured, { explicitSignOut: true, onMatched })).resolves.toBe(true);
      expect(onMatched).toHaveBeenCalledOnce();
      expect(onMatched).toHaveReturnedWith([JSON.stringify(captured), false]);
      expect(verifiers()).toEqual([]);

      // #6367: that lineage is now fenced. Its inert tuple back in the slot and
      // a clear of it again remove nothing; a replacement fenced it as far as
      // the clear can tell.
      seed();
      storage.setItem(key, JSON.stringify(captured));
      await expect(mod.clearCapturedAppSessionLocally(captured, { explicitSignOut: true })).resolves.toBe(true);
      expect(verifiers()).toEqual(pending);

      // BUG-UG-PKCE-SIGNOUT-CLEANUP-ERASES-REPLACEMENT-SESSION-FLOWS-20261027
      // (#6262): the cleanup is bounded by a snapshot taken at the clear. Tab B
      // signs in and starts a flow after A's clear, before A's cleanup runs.
      // A fresh lineage: the step above fenced `captured`, and a clear of an
      // already fenced lineage keeps every verifier (#6367).
      seed();
      const relogin = { ...captured, access_token: `header.${Buffer.from(JSON.stringify({ session_id: "00000000-0000-4000-8000-000000000307" })).toString("base64url")}.signature` };
      storage.setItem(key, JSON.stringify(relogin));
      const replacement = `header.${Buffer.from(JSON.stringify({ session_id: "00000000-0000-4000-8000-000000000304" })).toString("base64url")}.signature`;
      const departing = mod.clearCapturedAppSessionLocally(relogin, { explicitSignOut: true });
      storage.setItem(key, JSON.stringify({ ...captured, access_token: replacement }));
      storage.setItem(`${key}-flow-flowcccc3-code-verifier`, JSON.stringify("verifier-c"));
      storage.setItem(`${key}-flows-code-verifier`, JSON.stringify(["flowaaaa1", "flowbbbb2", "flowcccc3"]));
      storage.setItem(`${key}-code-verifier`, JSON.stringify("verifier-c"));
      await expect(departing).resolves.toBe(true);
      expect(verifiers()).toEqual([`${key}-code-verifier`, `${key}-flow-flowcccc3-code-verifier`, `${key}-flows-code-verifier`]);
      expect(JSON.parse(storage.values.get(`${key}-flows-code-verifier`))).toEqual(["flowcccc3"]);
      expect(JSON.parse(storage.values.get(`${key}-code-verifier`))).toBe("verifier-c");
      for (const name of verifiers()) storage.removeItem(name);

      // #6293: without Web Locks, a replacement login lands between the clear's
      // read of the departing session and its snapshot; nothing is removed.
      const lockFree = { ...captured, access_token: `header.${Buffer.from(JSON.stringify({ session_id: "00000000-0000-4000-8000-000000000306" })).toString("base64url")}.signature` };
      storage.setItem(key, JSON.stringify(lockFree));
      const read = storage.getItem.getMockImplementation();
      let interleave = true;
      storage.getItem.mockImplementation((name) => {
        const value = read(name);
        if (interleave && name === key) {
          interleave = false;
          storage.setItem(key, JSON.stringify({ ...captured, access_token: replacement }));
          storage.setItem(`${key}-flow-flowdddd4-code-verifier`, JSON.stringify("verifier-d"));
          storage.setItem(`${key}-flows-code-verifier`, JSON.stringify(["flowdddd4"]));
          storage.setItem(`${key}-code-verifier`, JSON.stringify("verifier-d"));
        }
        return value;
      });
      await expect(mod.clearCapturedAppSessionLocally(lockFree, { explicitSignOut: true })).resolves.toBe(true);
      storage.getItem.mockImplementation(read);
      expect(verifiers()).toEqual([`${key}-code-verifier`, `${key}-flow-flowdddd4-code-verifier`, `${key}-flows-code-verifier`]);
      for (const name of verifiers()) storage.removeItem(name);

      // A storage error in the verifier cleanup does not fail a completed sign-out.
      const second = { ...captured, access_token: `header.${Buffer.from(JSON.stringify({ session_id: "00000000-0000-4000-8000-000000000303" })).toString("base64url")}.signature` };
      seed();
      storage.setItem(key, JSON.stringify(second));
      const removeItem = storage.removeItem.getMockImplementation();
      storage.removeItem.mockImplementation((name) => {
        if (name.endsWith("-code-verifier")) throw new Error("quota");
        removeItem(name);
      });
      await expect(mod.clearCapturedAppSessionLocally(second, { explicitSignOut: true })).resolves.toBe(true);

      // #6262: an unreadable verifier store at the clear does not fail the
      // sign-out either; with no snapshot, nothing is removed.
      storage.removeItem.mockImplementation(removeItem);
      const third = { ...captured, access_token: `header.${Buffer.from(JSON.stringify({ session_id: "00000000-0000-4000-8000-000000000305" })).toString("base64url")}.signature` };
      for (const name of verifiers()) storage.removeItem(name);
      seed();
      storage.setItem(key, JSON.stringify(third));
      const getItem = storage.getItem.getMockImplementation();
      storage.getItem.mockImplementation((name) => {
        if (name === `${key}-code-verifier`) throw new Error("storage denied");
        return getItem(name);
      });
      await expect(mod.clearCapturedAppSessionLocally(third, { explicitSignOut: true })).resolves.toBe(true);
      storage.getItem.mockImplementation(getItem);
      expect(verifiers()).toHaveLength(4);
    });
  });

  it("serializes complete auth operations when browser Web Locks are available", async () => {
    configureLiveEnvironment();
    vi.stubGlobal("navigator", { locks: { request: vi.fn() } });
    vi.stubGlobal("localStorage", memoryStorage());

    await withLocation(PORTAL_HOST, async () => {
      await import("../src/lib/supabase.js");
      const options = mocks.createClient.mock.calls[0][2];

      expect(options.auth.lock).toBe(mocks.navigatorLock);
      expect(options.auth.lockAcquireTimeout).toBe(-1);
    });
  });

  it("hides only the SDK's lock deprecation notice while building the locked client (#7261)", async () => {
    configureLiveEnvironment();
    vi.stubGlobal("navigator", { locks: { request: vi.fn() } });
    vi.stubGlobal("localStorage", memoryStorage());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.createClient.mockImplementationOnce((url, key, options) => {
      console.warn('GoTrueClient@sb-test-auth-token:0 (2.118.0) The "lock" option is deprecated and will be removed in v3.');
      console.warn("GoTrueClient@sb-test-auth-token:1 Multiple GoTrueClient instances detected in the same browser context.");
      return { url, key, options };
    });

    try {
      await withLocation(PORTAL_HOST, async () => {
        await import("../src/lib/supabase.js");

        expect(mocks.createClient.mock.calls[0][2].auth.lock).toBe(mocks.navigatorLock);
        expect(warn.mock.calls.map(([message]) => message)).toEqual([
          "GoTrueClient@sb-test-auth-token:1 Multiple GoTrueClient instances detected in the same browser context.",
        ]);
        expect(console.warn).toBe(warn);
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("retains lineage-safe storage when browser lock inspection is denied", async () => {
    configureLiveEnvironment();
    vi.stubGlobal("localStorage", memoryStorage());
    const navigatorGetter = vi.spyOn(window, "navigator", "get")
      .mockImplementation(() => { throw new DOMException("denied", "SecurityError"); });

    try {
      await withLocation(PORTAL_HOST, async () => {
        await import("../src/lib/supabase.js");
        const options = mocks.createClient.mock.calls[0][2];

        expect(options.auth.lock).toBeUndefined();
        expect(options.auth.storage).toBeDefined();
      });
    } finally {
      navigatorGetter.mockRestore();
    }
  });
});
