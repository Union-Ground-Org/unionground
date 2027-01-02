import { createExactSessionStorage, readAuthStorageSessionLineage } from "../src/lib/exactSessionStorage.js";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentLegalVersions } from "../src/lib/legalInstruments.js";
import { clearPayMarksForUser, payMarkStorageKey, usePayMark } from "../src/lib/payMark.js";

// BUG-UG-SIGN-OUT-KEEPS-THE-LAST-PAGE-ADDRESS-20261006: after an
// explicit sign-out the address bar stayed on the last page (/m/settings) and
// the sign-in screen promised to return there. The same App harness as
// membership-card-purge-boundary.test.jsx, with the local session clear
// reporting success so the signed-out branch actually renders.

// BUG-UG-SIGN-OUT-KEEPS-THE-LAST-PAGE-ADDRESS-20261006: after an
// explicit sign-out the address bar stayed on the last page (/m/settings) and
// the sign-in screen promised to return there. The same App harness as
// account-deletion-app-flow.test.jsx, with the local session clear
// reporting success so the signed-out branch actually renders.

const SESSION_LINEAGE = "10000000-0000-4000-8000-000000000001";
const authStorageKey = "test-auth-key";

const session = {
  access_token: `header.${btoa(JSON.stringify({ session_id: SESSION_LINEAGE }))}.sig`,
  refresh_token: "test-refresh-token",
  user: { id: "00000000-0000-4000-8000-000000000611", email: "member@example.test", app_metadata: { roles: ["member"] }, user_metadata: {} },
};

const stubs = vi.hoisted(() => ({
  loadShell: vi.fn(),
  loadRoute: vi.fn(),
  requestAccountDeletion: vi.fn(),
  clearSession: vi.fn(),
  payWriter: vi.fn(),
  signOut: vi.fn().mockResolvedValue({ error: null }),
}));

const supabase = {
  auth: {
    getSession: vi.fn().mockResolvedValue({ data: { session }, error: null }),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signOut: stubs.signOut,
    admin: { signOut: vi.fn().mockResolvedValue({ error: null }) },
    mfa: {
      getAuthenticatorAssuranceLevel: vi.fn().mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }),
    },
  },
  realtime: { setAuth: vi.fn().mockResolvedValue(undefined) },
  rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  from: vi.fn(() => ({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) })),
};

vi.mock("../src/lib/supabase.js", () => ({
  appBackendKind: "live",
  appBackendIsSampleProject: false,
  appAuthStorageKey: "test-auth-key",
  appAuthStorageUnavailable: false,
  appAuthSessionIsClosed: (current) => createExactSessionStorage(localStorage).isSessionClosed(authStorageKey, current),
  authStorageAdapter: () => localStorage,
  clearCapturedAppSessionLocally: stubs.clearSession,
  createCapturedAppSessionRpcClient: vi.fn(() => ({ rpc: vi.fn().mockResolvedValue({ data: { serverCleanupComplete: true }, error: null }) })),
  verifyCapturedAppSession: vi.fn(),
  hasAppBackend: true,
  appSupabase: supabase,
  supabase,
}));

// Capture the actual hook and App's write guard before navigating to Settings.
vi.mock("../src/views/PayToolsView.jsx", () => ({
  PayToolsView({ actor, canSavePayMark, authKey }) {
    const pay = usePayMark({ userId: actor.userId, organizationId: "org-1", canSave: canSavePayMark, authKey });
    stubs.payWriter(pay.save);
    return null;
  },
}));

vi.mock("../src/lib/accountLifecycleApi.js", async (importOriginal) => ({
  ...await importOriginal(),
  requestAccountDeletion: stubs.requestAccountDeletion,
}));

vi.mock("../src/lib/memberSessionLoader.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createMemberSessionLoader: (_client, user) => ({
      userId: user.id,
      loadShell: stubs.loadShell,
      loadRoute: stubs.loadRoute,
      invalidateResources: vi.fn(),
      confirmRightsProgress: vi.fn(),
      failuresForResources: () => [],
      retryFailedResources: vi.fn(),
      subscribe: () => () => {},
      stateForRoute: () => ({ status: "loaded", error: "" }),
      noteLive: () => false,
      inspect: () => new Map(),
      dispose: vi.fn(),
    }),
  };
});

vi.mock("../src/lib/memberApi.js", async (importOriginal) => ({
  ...await importOriginal(),
  subscribeToNotificationInserts: () => () => {},
  subscribeToChapterTaskBoard: () => () => {},
}));

vi.mock("../src/lib/outbox.js", async (importOriginal) => ({
  ...await importOriginal(),
  createOutboxStore: () => ({}),
  pendingCount: vi.fn().mockResolvedValue(0),
  replayQueue: vi.fn().mockResolvedValue({ replayed: 0, failed: 0, expired: 0, halted: false }),
  deleteSnapshot: vi.fn().mockResolvedValue(undefined),
  purgeSensitiveEntries: vi.fn().mockResolvedValue(undefined),
}));

vi.stubEnv("MODE", "production");
const [{ App }, { fallbackData }] = await Promise.all([
  import("../src/AppRouter.jsx"),
  import("./fixtures/retired-pre-bot/src/data/fallback.js"),
  // The router loads the member app, and the app loads each page, lazily.
  // Loading the pages this file reaches before any render keeps a lookup from
  // racing their compile under a loaded worker.
  import("../src/App.jsx"),
  import("../src/views/TodayView.jsx"),
  import("../src/views/SettingsView.jsx"),
  import("../src/views/MessagesView.jsx"),
]);

const member = {
  ...fallbackData.member,
  id: session.user.id,
  organizationId: "org",
  chapterId: "chapter",
  membershipStatus: "active",
};
function seedSession() {
  localStorage.setItem(authStorageKey, JSON.stringify(session));
  // Guard the guard: every later assertion is vacuous if the seed never landed.
  expect(JSON.parse(localStorage.getItem(authStorageKey)).user.id).toBe(session.user.id);
}

async function settle() {
  await act(async () => { for (let pass = 0; pass < 20; pass += 1) await Promise.resolve(); });
}

async function goBack() {
  await act(async () => {
    const popped = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
    window.history.back();
    await popped;
  });
  await settle();
}

// Model the per-name FIFO shared by two tabs. A different name does not
// serialize, and a request inside a locked turn queues behind that turn.
function installLocks() {
  const tails = new Map();
  const request = vi.fn((name, options, work) => {
    const next = (tails.get(name) ?? Promise.resolve()).then(() => work({ name, mode: options.mode }));
    tails.set(name, next.catch(() => {}));
    return next;
  });
  const original = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  return { request, restore() {
    if (original) Object.defineProperty(navigator, "locks", original);
    else delete navigator.locks;
  } };
}

let locks;
beforeEach(() => {
  locks = installLocks();
  localStorage.clear();
  sessionStorage.clear();
  // The public front door at "/" never reads the session, so a queued one-shot
  // restore result from an earlier test would otherwise leak into this one.
  supabase.auth.getSession.mockReset();
  stubs.clearSession.mockReset().mockResolvedValue(true);
  supabase.auth.getSession.mockResolvedValue({ data: { session }, error: null });
  supabase.rpc.mockImplementation(async (name) => ({ data: name === "get_my_legal_acceptance_state"
    ? { versions: currentLegalVersions() }
    : name === "list_my_sessions" ? [{ handle: "a".repeat(64), current: true, deviceLabel: "windows_computer", browserLabel: "chrome" }] : null, error: null }));
  window.scrollTo = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  const memberData = { ...fallbackData, member };
  stubs.loadShell.mockResolvedValue(memberData);
  stubs.loadRoute.mockResolvedValue(memberData);
  stubs.requestAccountDeletion.mockResolvedValue({ deleted: true, audited: true });
});

afterEach(() => {
  locks.restore();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("explicit sign-out", () => {
  it("finishes global sign-out on the sign-in screen instead of a member-data error", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings/sessions");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out everywhere" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign out everywhere" }));
    expect(await screen.findByRole("heading", { name: "Sign in to Union Ground" })).toBeInTheDocument();
    expect(supabase.auth.admin.signOut).toHaveBeenCalledWith(session.access_token, "global");
    expect(screen.queryByRole("heading", { name: "Campaign data is unavailable" })).toBeNull();
    expect(window.location.pathname).toBe("/");
  });
  it.each([null, session, "returned-error", "rejected-promise"])("an explicit sign-out during initial restore ends the visit despite restore %s", async (restored) => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings?section=privacy#account");
    let resolveRestore;
    let rejectRestore;
    supabase.auth.getSession.mockReturnValueOnce(new Promise((resolve, reject) => {
      resolveRestore = resolve;
      rejectRestore = reject;
    }));
    render(<App />);
    await settle();
    const writes = [];
    const adapter = createExactSessionStorage({
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => { const oldValue = localStorage.getItem(key); localStorage.setItem(key, value); writes.push({ key, oldValue, newValue: value }); },
      removeItem: (key) => localStorage.removeItem(key),
    });
    expect(await adapter.removeSessionIfMatches(authStorageKey, session, { explicitSignOut: true })).toBe(true);
    await act(async () => {
      for (const write of writes) window.dispatchEvent(new StorageEvent("storage", write));
    });
    // Explicit sign-out settles the loading screen immediately, even when the
    // fenced getSession request has not returned yet.
    expect(screen.getByRole("heading", { name: "Sign in to Union Ground" })).toBeInTheDocument();
    await act(async () => {
      if (restored === "rejected-promise") rejectRestore(new Error("Restore failed"));
      else resolveRestore({
        data: { session: restored === "returned-error" ? null : restored },
        error: restored === "returned-error" ? new Error("Restore failed") : null,
      });
    });
    await settle();
    expect.soft(window.location.pathname + window.location.search + window.location.hash).toBe("/");
    expect.soft(sessionStorage.getItem(`${authStorageKey}.explicit-sign-out-visit`)).toBe("1");
    expect.soft(screen.queryByRole("heading", { name: "Sign in to Union Ground" })).toBeInTheDocument();
    expect.soft(screen.queryByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeNull();
  });

  it.each(["expiry", "replacement"])("preserves the requested page during initial restore after %s", async (kind) => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings?section=privacy#account");
    let resolveRestore;
    supabase.auth.getSession.mockReturnValueOnce(new Promise((resolve) => { resolveRestore = resolve; }));
    render(<App />);
    await settle();
    const writes = [];
    const adapter = createExactSessionStorage({
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => { const oldValue = localStorage.getItem(key); localStorage.setItem(key, value); writes.push({ key, oldValue, newValue: value }); },
      removeItem: (key) => localStorage.removeItem(key),
    });
    expect(await adapter.removeSessionIfMatches(authStorageKey, session, { explicitSignOut: kind === "replacement" })).toBe(true);
    const replacement = { ...session, access_token: `header.${btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000002" }))}.sig` };
    if (kind === "replacement") localStorage.setItem(authStorageKey, JSON.stringify(replacement));
    await act(async () => {
      for (const write of writes) window.dispatchEvent(new StorageEvent("storage", write));
      resolveRestore({ data: { session: kind === "replacement" ? replacement : null }, error: null });
    });
    await settle();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/m/settings?section=privacy#account");
    expect(sessionStorage.getItem(`${authStorageKey}.explicit-sign-out-visit`)).toBeNull();
    if (kind === "replacement") await screen.findByRole("button", { name: "Sign out" });
    else expect(screen.getByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeInTheDocument();
  });

  // BUG-UG-SIGNIN-SAYS-REQUESTED-PAGE-WAITING-20261018: the line is
  // honest only when a deeper page is waiting; bare /m asked for no page.
  it.each([
    ["/m", false],
    ["/m/", false],
    ["/m/messages", true],
  ])("at %s the requested-page line is shown: %s", async (path, shown) => {
    window.history.replaceState({}, "", path);
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    render(<App />);
    await screen.findByRole("heading", { name: "Sign in to Union Ground" });
    await settle();
    const line = "Your requested page is waiting. Sign in and you’ll return there automatically.";
    if (shown) expect(screen.getByText(line)).toBeInTheDocument();
    else expect(screen.queryByText(line)).toBeNull();
  });

  it("normalizes an ended visit when Back restores a member document before popstate subscription", async () => {
    sessionStorage.setItem(`${authStorageKey}.explicit-sign-out-visit`, "1");
    window.history.replaceState({}, "", "/m/messages?thread=previous#message");
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    render(<App />);
    await screen.findByRole("heading", { name: "Sign in to Union Ground" });
    await settle();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/");
    expect(screen.queryByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeNull();
  });

  it.each(["before", "after"])("lands another tab at / when the explicit marker arrives %s its closure event", async (order) => {
    seedSession();
    window.history.replaceState({}, "", "/m/messages?thread=previous#message");
    window.history.pushState({}, "", "/m/settings");
    render(<App />);
    await screen.findByRole("button", { name: "Sign out" });
    const closure = { key: `${authStorageKey}.closed-session.${SESSION_LINEAGE}`, newValue: "closed", oldValue: null };
    const explicit = { key: `${authStorageKey}.explicit-sign-out`, newValue: SESSION_LINEAGE, oldValue: null };
    // Actual remote storage already contains its committed fence when events arrive.
    localStorage.setItem(closure.key, "closed");
    for (const event of order === "before" ? [explicit, closure] : [closure, explicit]) {
      await act(async () => { window.dispatchEvent(new StorageEvent("storage", event)); });
      await settle();
    }
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/");
    expect(screen.queryByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeNull();
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    await goBack();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/");
  });

  // #16170: practice marks stay in memory; real marks last until sign-out.
  const payOwner = { userId: session.user.id, organizationId: "org-1", authKey: authStorageKey };
  const payKey = payMarkStorageKey(payOwner.userId, payOwner.organizationId);
  const secondKey = payMarkStorageKey(payOwner.userId, "org-2");
  const choice = { grade: "A", stepNumber: 1 };

  const clearExact = (captured, options) =>
    createExactSessionStorage(localStorage).removeSessionIfMatches(authStorageKey, captured, options);

  it("purges the departing account if another account signs in before the comparison", async () => {
    const finish = await startDelayedSignOut();
    const next = { ...session, user: { ...session.user, id: "another-user" },
      access_token: `header.${btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000002" }))}.sig` };
    const otherKey = payMarkStorageKey(next.user.id, payOwner.organizationId);
    localStorage.setItem(payKey, JSON.stringify(choice));
    localStorage.setItem(secondKey, JSON.stringify(choice));
    await createExactSessionStorage(localStorage).setItem(authStorageKey, JSON.stringify(next));
    localStorage.setItem(otherKey, JSON.stringify(choice));
    await finish();
    expect(localStorage.getItem(otherKey)).toEqual(JSON.stringify(choice));
    expect(localStorage.getItem(authStorageKey)).toEqual(JSON.stringify(next));
    expect([localStorage.getItem(payKey), localStorage.getItem(secondKey)]).toEqual([null, null]);
  });

  it("serializes a first save attempted between cleanup and the closed-session fence", async () => {
    seedSession();
    const canSave = () => readAuthStorageSessionLineage(localStorage, authStorageKey) === SESSION_LINEAGE;
    const pay = renderHook(() => usePayMark({ ...payOwner, canSave }));
    let attempt;
    await act(async () => {
      await clearExact(session, { explicitSignOut: true, onMatched() {
        clearPayMarksForUser(payOwner.userId);
        attempt = pay.result.current.save(choice);
      } });
    });
    expect(localStorage.getItem(payKey)).toBeNull();
    expect(await attempt).toBe(false);
  });

  it("serializes the whole change, even if sign-out starts at the comparison", async () => {
    seedSession();
    localStorage.setItem(payKey, JSON.stringify(choice));
    const auth = createExactSessionStorage(localStorage);
    let close;
    const canSave = () => {
      close = auth.removeSessionIfMatches(authStorageKey, session, {
        explicitSignOut: true, onMatched: () => clearPayMarksForUser(payOwner.userId),
      });
      return true;
    };
    const pay = renderHook(() => usePayMark({ ...payOwner, canSave }));
    await act(async () => {
      expect(await pay.result.current.save({ grade: "B", stepNumber: 2 })).toBe(true);
      await close;
    });
    expect(locks.request.mock.calls.map(([name]) => name)).toEqual(Array(2).fill(`union-ground-auth-storage:${authStorageKey}`));
    expect(localStorage.getItem(payKey)).toBeNull();
  });

  it("compares against the choice left by the preceding tab inside the lock", async () => {
    seedSession();
    localStorage.setItem(payKey, JSON.stringify(choice));
    const canSave = () => readAuthStorageSessionLineage(localStorage, authStorageKey) === SESSION_LINEAGE;
    const one = renderHook(() => usePayMark({ ...payOwner, canSave }));
    const two = renderHook(() => usePayMark({ ...payOwner, canSave }));
    const next = { grade: "B", stepNumber: 2 };
    await act(async () => {
      const change = one.result.current.save(next);
      const remove = two.result.current.save(null);
      expect(await Promise.all([change, remove])).toEqual([true, false]);
    });
    expect(localStorage.getItem(payKey)).toEqual(JSON.stringify(next));
  });

  it.each([null, choice])("rechecks the login when a queued save follows replacement, prior mark: %j", async (prior) => {
    seedSession();
    if (prior) localStorage.setItem(payKey, JSON.stringify(prior));
    const canSave = () => readAuthStorageSessionLineage(localStorage, authStorageKey) === SESSION_LINEAGE;
    const pay = renderHook(() => usePayMark({ ...payOwner, canSave }));
    const next = { ...session, access_token: `header.${btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000002" }))}.sig` };
    const replace = createExactSessionStorage(localStorage).setItem(authStorageKey, JSON.stringify(next));
    const save = pay.result.current.save({ grade: "B", stepNumber: 2 });
    await replace;
    expect(await save).toBe(false);
    expect(localStorage.getItem(payKey)).toBe(prior ? JSON.stringify(prior) : null);
  });

  it("clears the former owner on an account switch without a pending sign-out", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings");
    render(<App />);
    await screen.findByRole("button", { name: "Sign out" });
    localStorage.setItem(payKey, JSON.stringify(choice));
    const next = { ...session, user: { ...session.user, id: "another-user" },
      access_token: `header.${btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000002" }))}.sig` };
    const otherKey = payMarkStorageKey(next.user.id, payOwner.organizationId);
    await createExactSessionStorage(localStorage).setItem(authStorageKey, JSON.stringify(next));
    localStorage.setItem(otherKey, JSON.stringify(choice));
    const notify = supabase.auth.onAuthStateChange.mock.calls.at(-1)[0];
    await act(async () => { notify("SIGNED_IN", next); });
    expect(localStorage.getItem(payKey)).toBeNull();
    expect(localStorage.getItem(otherKey)).toBe(JSON.stringify(choice));
  });

  it.each([false, true])("removes a second tab's first pay mark during delayed sign-out (early auth event: %s)", async (earlyEvent) => {
    const canSave = () => readAuthStorageSessionLineage(localStorage, authStorageKey) === SESSION_LINEAGE;
    const pay = renderHook(() => usePayMark({ ...payOwner, canSave }));
    const finish = await startDelayedSignOut();
    await act(async () => { await pay.result.current.save(choice); });
    expect(localStorage.getItem(payKey)).toEqual(JSON.stringify(choice));
    if (earlyEvent) {
      const auth = createExactSessionStorage(localStorage);
      await auth.getItem(authStorageKey);
      await auth.removeItem(authStorageKey);
      expect(localStorage.getItem(authStorageKey)).toBeNull();
      expect(auth.isSessionClosed(authStorageKey, session)).toBe(true);
      const notify = supabase.auth.onAuthStateChange.mock.calls.at(-1)[0];
      await act(async () => { notify("SIGNED_OUT", null); });
      expect(localStorage.getItem(payKey)).toBeNull();
    }
    await finish();
    if (earlyEvent) expect(await stubs.clearSession.mock.results.at(-1).value).toBe(false);
    if (!earlyEvent) expect(await screen.findByRole("heading", { name: "Sign in to Union Ground" })).toBeVisible();
    expect(localStorage.getItem(payKey)).toBeNull();
    expect(await pay.result.current.save(choice)).toBe(false);
    expect(localStorage.getItem(payKey)).toBeNull();
  });

  it("blocks the departing tab's first write and allows it again if sign-out fails", async () => {
    const finish = await startDelayedSignOut({ captureWriter: true });
    const save = stubs.payWriter.mock.calls.at(-1)[0];
    expect(await save(choice)).toBe(false);
    expect(localStorage.getItem(payKey)).toBeNull();
    await finish(new Error("offline"));
    expect(stubs.clearSession).not.toHaveBeenCalled();
    expect(await save(choice)).toBe(true);
    expect(localStorage.getItem(payKey)).toEqual(JSON.stringify(choice));
    // The other tab's storage event can arrive after the member presses Save.
    localStorage.removeItem(payKey);
    localStorage.setItem(`${authStorageKey}.closed-session.${SESSION_LINEAGE}`, "closed");
    expect(await save(choice)).toBe(false);
    expect(localStorage.getItem(payKey)).toBeNull();
  });

  async function startDelayedSignOut({ captureWriter = false, clear = clearExact } = {}) {
    localStorage.setItem(authStorageKey, JSON.stringify(session));
    window.history.replaceState({}, "", captureWriter ? "/m/pay" : "/m/settings");
    stubs.clearSession.mockImplementationOnce(clear);
    const transport = Promise.withResolvers();
    supabase.auth.admin.signOut.mockReturnValueOnce(transport.promise);
    render(<App />);
    if (captureWriter) {
      await waitFor(() => expect(stubs.payWriter).toHaveBeenCalled());
      window.history.pushState({}, "", "/m/settings");
      fireEvent(window, new PopStateEvent("popstate"));
    }
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(supabase.auth.admin.signOut).toHaveBeenCalledOnce());
    return async (error = null) => {
      await act(async () => { transport.resolve({ error }); });
      await settle();
    };
  }

  it.each([[session.user.id, true], [session.user.id, false], ["another-user", true]])("clears old marks across organizations on replacement by %s, new write: %s", async (userId, writes) => {
    const previous = JSON.stringify({ grade: "B", stepNumber: 2 });
    localStorage.setItem(payKey, previous);
    localStorage.setItem(secondKey, previous);
    const replacement = { ...session, user: { ...session.user, id: userId },
      access_token: `header.${btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000002" }))}.sig` };
    const nextKey = payMarkStorageKey(userId, payOwner.organizationId);
    const finish = await startDelayedSignOut({ captureWriter: true, clear: async (captured, options) => {
      // A write from the second tab while the local clear waits for its lock.
      localStorage.setItem(secondKey, JSON.stringify(choice));
      const cleared = await clearExact(captured, options);
      expect(cleared).toBe(true);
      expect(localStorage.getItem(payKey)).toBeNull();
      expect(localStorage.getItem(secondKey)).toBeNull();
      localStorage.setItem(authStorageKey, JSON.stringify(replacement));
      if (writes) localStorage.setItem(nextKey, JSON.stringify(choice));
      return cleared;
    } });
    await finish();
    expect(localStorage.getItem(authStorageKey)).toEqual(JSON.stringify(replacement));
    if (writes) expect(localStorage.getItem(nextKey)).toEqual(JSON.stringify(choice));
    if (userId !== payOwner.userId || !writes) expect.soft(localStorage.getItem(payKey)).toBeNull();
    expect(localStorage.getItem(secondKey)).toBeNull();
    expect(await stubs.payWriter.mock.calls.at(-1)[0](choice)).toBe(false);
  });

  it("keeps earlier marks when sign-out fails without closing the login", async () => {
    const saved = JSON.stringify(choice);
    localStorage.setItem(payKey, saved);
    const finish = await startDelayedSignOut();
    await finish(new Error("offline"));
    expect(stubs.clearSession).not.toHaveBeenCalled();
    expect(localStorage.getItem(payKey)).toBe(saved);
  });

  it("keeps the mark on passive expiry even when the adapter has fenced the login", async () => {
    seedSession();
    localStorage.setItem(payKey, JSON.stringify(choice));
    window.history.replaceState({}, "", "/m/settings");
    render(<App />);
    await screen.findByRole("button", { name: "Sign out" });
    const auth = createExactSessionStorage(localStorage);
    await auth.getItem(authStorageKey);
    await auth.removeItem(authStorageKey);
    const notify = supabase.auth.onAuthStateChange.mock.calls.at(-1)[0];
    await act(async () => { notify("SIGNED_OUT", null); });
    expect(localStorage.getItem(payKey)).toEqual(JSON.stringify(choice));
  });

  it.each(["before", "after"])("forgets a pay mark held in this tab when another tab signs out, explicit marker %s its closure event", async (order) => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings");
    render(<App />);
    await screen.findByRole("button", { name: "Sign out" });
    const pay = renderHook(() => usePayMark({ ...payOwner, demo: true }));
    act(() => { pay.result.current.save({ grade: "A", stepNumber: 1 }); });
    expect(pay.result.current.mark).toEqual({ grade: "A", stepNumber: 1 });
    const closure = { key: `${authStorageKey}.closed-session.${SESSION_LINEAGE}`, newValue: "closed", oldValue: null };
    const explicit = { key: `${authStorageKey}.explicit-sign-out`, newValue: SESSION_LINEAGE, oldValue: null };
    localStorage.setItem(closure.key, "closed");
    for (const event of order === "before" ? [explicit, closure] : [closure, explicit]) {
      await act(async () => { window.dispatchEvent(new StorageEvent("storage", event)); });
      await settle();
    }
    expect(pay.result.current.mark).toBeNull();
  });

  it("keeps the browser's pay mark when the session only ends, and removes it at sign-out", async () => {
    seedSession();
    stubs.clearSession.mockImplementationOnce(clearExact);
    window.history.replaceState({}, "", "/m/settings");
    render(<App />);
    const signOut = await screen.findByRole("button", { name: "Sign out" });
    localStorage.setItem(payKey, JSON.stringify({ grade: "A", stepNumber: 1 }));
    const notify = supabase.auth.onAuthStateChange.mock.calls.at(-1)[0];
    await act(async () => { notify("SIGNED_OUT", null); });
    await settle();
    expect(localStorage.getItem(payKey)).not.toBeNull();
    await act(async () => { notify("SIGNED_IN", session); });
    await settle();
    fireEvent.click(signOut.isConnected ? signOut : await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(localStorage.getItem(payKey)).toBeNull());
  });

  it("does not reset a replacement login when an old explicit marker arrives late", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings");
    render(<App />);
    await screen.findByRole("button", { name: "Sign out" });
    const replacement = { ...session, access_token: `header.${btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000002" }))}.sig` };
    localStorage.setItem(authStorageKey, JSON.stringify(replacement));
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", {
        key: `${authStorageKey}.explicit-sign-out`, newValue: SESSION_LINEAGE, oldValue: null,
      }));
    });
    await settle();
    expect(window.location.pathname).toBe("/m/settings");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("honors an explicit marker after auth has already reported the same session signed out", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings");
    render(<App />);
    await screen.findByRole("button", { name: "Sign out" });
    localStorage.setItem(`${authStorageKey}.closed-session.${SESSION_LINEAGE}`, "closed");
    const notify = supabase.auth.onAuthStateChange.mock.calls.at(-1)[0];
    await act(async () => { notify("SIGNED_OUT", null); });
    await settle();
    expect(window.location.pathname).toBe("/m/settings");
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", {
        key: `${authStorageKey}.explicit-sign-out`, newValue: SESSION_LINEAGE, oldValue: null,
      }));
    });
    await settle();
    expect(window.location.pathname).toBe("/");
  });

  it("keeps earlier member history entries at / after explicit sign-out", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m");
    window.history.pushState({}, "", "/m/messages?thread=previous#message");
    window.history.pushState({}, "", "/m/settings");
    render(<App />);

    const signOut = await screen.findByRole("button", { name: "Sign out" });
    await act(async () => { fireEvent.click(signOut); });
    await settle();
    expect(window.location.pathname).toBe("/");

    for (let entry = 0; entry < 2; entry += 1) {
      await goBack();
      expect(window.location.pathname + window.location.search + window.location.hash).toBe("/");
      expect(screen.getByRole("heading", { name: "Sign in to Union Ground" })).toBeInTheDocument();
      expect(screen.queryByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeNull();
      expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    }
  });

  it("keeps earlier member history at / after reloading an explicitly signed-out visit", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/messages?thread=previous#message");
    window.history.pushState({}, "", "/m/settings");
    const mounted = render(<App />);
    const signOut = await screen.findByRole("button", { name: "Sign out" });
    await act(async () => { fireEvent.click(signOut); });
    await settle();
    mounted.unmount();

    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    render(<App />);
    await settle();
    // #6578 finding 93: the reloaded, explicitly signed-out tab opens on the
    // sign-in card, not the public landing page.
    expect(document.querySelector(".public-site")).toBeNull();
    expect(screen.getByRole("heading", { name: "Sign in to Union Ground" })).toBeInTheDocument();
    await goBack();

    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/");
    expect(screen.getByRole("heading", { level: 1, name: /Organize first\./ })).toBeInTheDocument();
    expect(screen.queryByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeNull();
  });

  it("preserves Back and the requested-page note after session expiry and reload", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/messages?thread=resume#message");
    window.history.pushState({}, "", "/m/settings");
    const mounted = render(<App />);
    await screen.findByRole("button", { name: "Sign out" });

    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", {
        key: `${authStorageKey}.closed-session.${SESSION_LINEAGE}`, newValue: "closed", oldValue: null,
      }));
    });
    await settle();
    mounted.unmount();
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    render(<App />);
    await settle();
    await goBack();

    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/m/messages?thread=resume#message");
    expect(screen.getByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeInTheDocument();
  });

  it("allows member history again after a new sign-in", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/messages");
    window.history.pushState({}, "", "/m/settings");
    const mounted = render(<App />);
    const signOut = await screen.findByRole("button", { name: "Sign out" });
    await act(async () => { fireEvent.click(signOut); });
    await settle();

    const signedIn = supabase.auth.onAuthStateChange.mock.calls.at(-1)[0];
    const nextSession = { ...session, access_token: `header.${btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000002" }))}.sig` };
    await act(async () => { signedIn("SIGNED_IN", nextSession); });
    await settle();
    await goBack();

    expect(window.location.pathname).toBe("/m/messages");
    expect(screen.queryByRole("heading", { name: "Sign in to Union Ground" })).toBeNull();

    // The new visit must also survive reload without reviving the previous
    // visit's explicit sign-out decision when this session later expires.
    mounted.unmount();
    window.history.pushState({}, "", "/m/settings");
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    render(<App />);
    await settle();
    await goBack();
    expect(window.location.pathname).toBe("/m/messages");
    expect(screen.getByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeInTheDocument();
  });

  // BUG-UG-SIGN-IN-SCREEN-CARRIES-ANOTHER-PAGES-TAB-TITLE-20261122:
  // sign-out lands on the sign-in screen at /, and the head names that screen,
  // not the landing page the address alone would give.
  it("replaces the member page metadata with the sign-in screen's metadata", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings?section=privacy#account");
    render(<App />);

    const signOut = await screen.findByRole("button", { name: "Sign out" });
    // Signed in, the tab names the page and the worn role
    // (REQ-UG-NAV-LIGHT-IDENTITY-20261102); sign-out clears it below.
    await waitFor(() => expect(document.title).toMatch(/ · Worker \| Union Ground$/));
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    await act(async () => { fireEvent.click(signOut); });
    await settle();

    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/");
    expect(screen.getByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
    const title = "Sign in | Union Ground";
    const description = "Sign in to Union Ground with the email address and password from your invitation.";
    expect(document.title).toBe(title);
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    for (const selector of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) {
      expect(document.head.querySelector(selector).content).toBe(title);
    }
    for (const selector of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) {
      expect(document.head.querySelector(selector).content).toBe(description);
    }
    expect(document.head.querySelector('meta[property="og:url"]')).toBeNull();
    expect(document.head.querySelector('meta[name="robots"]').content).toBe("noindex, nofollow, noarchive, noai, noimageai");
  });

  it("lands on the sign-in page at / with no return-to intent", async () => {
    seedSession();
    window.history.replaceState({}, "", "/m/settings");
    render(<App />);

    const signOut = await screen.findByRole("button", { name: "Sign out" });
    await act(async () => { fireEvent.click(signOut); });
    await settle();

    expect(window.location.pathname).toBe("/");
    expect((await screen.findAllByRole("button", { name: /^Sign in/ })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(screen.queryByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeNull();
  });

  it("leaves another tab's address and return-to alone when its session closes elsewhere", async () => {
    // #4112: the closed-session tombstone is also written on
    // session expiry, revocation and a new login, where resuming the
    // requested page is intended, so only the tab that clicked Sign out moves.
    seedSession();
    window.history.replaceState({}, "", "/m/settings");
    render(<App />);
    await screen.findByRole("button", { name: "Sign out" });

    const key = `${authStorageKey}.closed-session.${SESSION_LINEAGE}`;
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: "closed", oldValue: null }));
    });
    await settle();

    await waitFor(() => expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull());
    expect(window.location.pathname).toBe("/m/settings");
    expect(screen.getByText("Your requested page is waiting. Sign in and you’ll return there automatically.")).toBeInTheDocument();
  });
});
