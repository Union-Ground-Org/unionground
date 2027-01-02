// @vitest-environment node
//
// The place in the browser where a sign-in is kept. Several tabs share it, so
// a tab may only clear or replace the sign-in it knows: a late clean-up must
// not sign out the person who signed in after it, and a closed sign-in must
// not come back. Two adapters on one store stand for two tabs; a store that
// answers wrong stands for a full or locked browser.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  availableBrowserAuthStorage, createExactSessionStorage, emailFromAccessToken, readAuthStorageSessionLineage, sameAuthSessionLineage, sessionIDFromAccessToken, storageEventClosesAuthSession, storageEventExplicitlySignsOutSession,
} from "../src/lib/exactSessionStorage.js";

const KEY = "sb-auth";
const LEGACY = `${KEY}-code-verifier`;
const INDEX = `${KEY}-flows-code-verifier`;
const slotOf = (flow) => `${KEY}-flow-${flow}-code-verifier`;
const token = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const session = (id = randomUUID(), { user = "ana", refresh = `r-${id}`, more = {} } = {}) => ({ access_token: token({ session_id: id, ...more }), refresh_token: refresh, user: { id: user } });
const idOf = (one) => sessionIDFromAccessToken(one.access_token);
const text = (one) => JSON.stringify(one);
const closedKey = (one) => `${KEY}.closed-session.${idOf(one)}`;

function browser() {
  const values = new Map();
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, String(value)); }, removeItem: (key) => { values.delete(key); } };
}
// A window with the lock that current browsers give all tabs of a site.
const withLocks = () => vi.stubGlobal("window", { navigator: { locks: { request: async (_name, _options, work) => work() } } });
afterEach(() => { vi.unstubAllGlobals(); });

describe("what a token says about its sign-in", () => {
  it("is read only from a whole one", () => {
    const id = randomUUID();
    expect(sessionIDFromAccessToken(token({ session_id: id.toUpperCase() }))).toBe(id);
    for (const wrong of [token({ session_id: `${id}0` }), token({ session_id: `x${id}` }), token({ session_id: [id] }), token({}), "h.e30", "h..s", "h.*.s", "h.%%%.s", "h", "", null, 7, { split: () => ["", "e30"] }]) expect(sessionIDFromAccessToken(wrong), String(wrong)).toBeNull();
    expect(emailFromAccessToken(token({ email: "Ana@Example.org" }))).toBe("ana@example.org");
    for (const wrong of [token({ email: ["ana@example.org"] }), token({ email: "" }), token({}), "h..s", null]) expect(emailFromAccessToken(wrong)).toBeNull();
  });

  it("makes two of them the same only for one person and one sign-in", () => {
    const one = session();
    expect(sameAuthSessionLineage(one, session(idOf(one), { refresh: "later" }))).toBe(true);
    for (const other of [session(), session(idOf(one), { user: "ben" }), { ...one, access_token: "x" }, null]) expect(sameAuthSessionLineage(one, other)).toBe(false);
    const nameless = { access_token: "x", user: { id: "ana" } };
    expect(sameAuthSessionLineage(nameless, { ...nameless })).toBe(false);
  });
});

describe("the browser's own store", () => {
  it("is not replaced by an empty one when it is locked", () => {
    const locked = availableBrowserAuthStorage({ get localStorage() { throw new Error("denied"); } });
    for (const step of [() => locked.getItem(KEY), () => locked.setItem(KEY, "x"), () => locked.removeItem(KEY)]) expect(step).toThrow("cannot be verified or cleared safely");
    expect(locked.__unionGroundUnavailable).toBe(true);
  });

  it("is used as it is, and only its complete absence gives a store for this page alone", () => {
    const store = browser();
    expect(availableBrowserAuthStorage({ localStorage: store })).toBe(store);
    for (const missing of ["getItem", "setItem", "removeItem"]) {
      const own = availableBrowserAuthStorage({ localStorage: { ...browser(), [missing]: undefined } });
      own.setItem(KEY, "x");
      expect([own.__unionGroundIsolated, own.getItem(KEY)]).toEqual([true, "x"]);
      own.removeItem(KEY);
      expect(own.getItem(KEY)).toBeNull();
      expect(() => createExactSessionStorage({ ...browser(), [missing]: undefined })).toThrow("unavailable");
    }
    expect(() => createExactSessionStorage(null)).toThrow("unavailable");
  });

  it("tells a sign-in, none, and not readable apart", () => {
    const store = browser();
    const one = session();
    expect(readAuthStorageSessionLineage(store, KEY)).toBeNull();
    store.setItem(KEY, text(one));
    expect(readAuthStorageSessionLineage(store, KEY)).toBe(idOf(one));
    store.setItem(closedKey(one), "closed");
    expect(readAuthStorageSessionLineage(store, KEY)).toBeNull();
    for (const broken of ["{", "{}", "null"]) { store.setItem(KEY, broken); expect(readAuthStorageSessionLineage(store, KEY)).toBeUndefined(); }
    expect([readAuthStorageSessionLineage(store, ""), readAuthStorageSessionLineage({}, KEY), readAuthStorageSessionLineage(null, KEY), readAuthStorageSessionLineage({ getItem: () => { throw new Error("locked"); } }, KEY)]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("two tabs", () => {
  it("an old tab's late clean-up does not sign out the person who came after", () => {
    const store = browser();
    const [old, fresh] = [createExactSessionStorage(store), createExactSessionStorage(store)];
    const [ana, ben] = [session(), session(undefined, { user: "ben" })];
    old.setItem(KEY, text(ana));
    old.getItem(KEY);
    // Written past the adapter, as a tab with an older version would do it.
    store.setItem(KEY, text(ben));
    expect(() => old.removeItem(KEY)).toThrow("cannot remove a newer session");
    expect(store.getItem(KEY)).toBe(text(ben));
    // The sign-in it knew is closed for good, the new one is not.
    expect([old.isSessionClosed(KEY, ana), fresh.isSessionClosed(KEY, ana), fresh.isSessionClosed(KEY, ben)]).toEqual([true, true, false]);
    expect(fresh.getItem(KEY)).toBe(text(ben));
  });

  it("a tab that never saw the sign-in does not clear it, and closes nothing", () => {
    const store = browser();
    const ana = session();
    store.setItem(KEY, text(ana));
    expect(() => createExactSessionStorage(store).removeItem(KEY)).toThrow("cannot remove a newer session");
    expect([...store.values.keys()]).toEqual([KEY]);
  });

  it("a tab clears the sign-in it saw, and it does not come back", () => {
    const store = browser();
    const [one, two] = [createExactSessionStorage(store), createExactSessionStorage(store)];
    const ana = session();
    one.setItem(KEY, text(ana));
    one.getItem(KEY);
    one.removeItem(KEY);
    expect([store.getItem(KEY), store.getItem(closedKey(ana))]).toEqual([null, "closed"]);
    expect(() => two.setItem(KEY, text(session(idOf(ana), { refresh: "late" })))).toThrow("closed browser session");
    expect(store.getItem(KEY)).toBeNull();
    // Even when a tab without the adapter writes it back, nobody reads it as a sign-in, and it can be swept away.
    store.setItem(KEY, text(ana));
    expect(two.getItem(KEY)).toBeNull();
    two.removeItem(KEY);
    expect(store.getItem(KEY)).toBeNull();
  });

  it("a new sign-in closes the one it takes the place of", () => {
    const store = browser();
    const tab = createExactSessionStorage(store);
    const [ana, ben] = [session(), session(undefined, { user: "ben" })];
    tab.setItem(KEY, text(ana));
    tab.setItem(KEY, text(session(idOf(ana), { refresh: "next" })));
    expect(tab.isSessionClosed(KEY, ana)).toBe(false);
    tab.setItem(KEY, text(ben));
    expect([tab.isSessionClosed(KEY, ana), tab.isSessionClosed(KEY, ben), tab.isSessionClosed(KEY, { access_token: "x" })]).toEqual([true, false, false]);
    expect(createExactSessionStorage({ ...store, getItem: () => { throw new Error("locked"); } }).isSessionClosed(KEY, ana)).toBe(true);
  });

  it("the old sign-in stays when it cannot be closed for good, but never over a third one", () => {
    const [ana, ben, carl] = [session(), session(undefined, { user: "ben" }), session(undefined, { user: "carl" })];
    for (const third of [null, carl]) {
      const store = browser();
      const tab = createExactSessionStorage(store);
      tab.setItem(KEY, text(ana));
      const write = store.setItem;
      store.setItem = (key, value) => { if (key.includes("closed-session")) { if (third) write(KEY, text(third)); throw new Error("full"); } write(key, value); };
      expect(() => tab.setItem(KEY, text(ben))).toThrow("full");
      expect(store.getItem(KEY)).toBe(text(third ?? ana));
    }
  });
});

describe("the mark of a closed sign-in", () => {
  const close = (store) => { const tab = createExactSessionStorage(store); const ana = session(); store.setItem(KEY, text(ana)); return [() => tab.removeSessionIfMatches(KEY, ana), ana]; };

  it("counts only when the browser really kept it, and until then the sign-in stays", async () => {
    withLocks();
    for (const [lost, message] of [["closed-session-index", "indexed durably"], [".closed-session.", "fenced durably"]]) {
      const store = browser();
      const write = store.setItem;
      const [clear] = close(store);
      store.setItem = (key, value) => { if (!key.includes(lost)) write(key, value); };
      await expect(clear(), lost).rejects.toThrow(message);
      expect(store.getItem(KEY)).not.toBeNull();
    }
  });

  it("is kept for the last 64, each once, and the oldest goes first", () => {
    const store = browser();
    const ids = Array.from({ length: 64 }, () => randomUUID());
    store.setItem(`${KEY}.closed-session-index`, JSON.stringify([...ids, "rubbish", 7, [ids[0]]]));
    for (const id of ids) store.setItem(`${KEY}.closed-session.${id}`, "closed");
    const [clear, ana] = close(store);
    expect(clear()).toBe(true);
    const kept = JSON.parse(store.getItem(`${KEY}.closed-session-index`));
    expect(kept).toEqual([...ids.slice(1), idOf(ana)]);
    expect(store.getItem(`${KEY}.closed-session.${ids[0]}`)).toBeNull();
    // Closing the same one again does not list it twice.
    clear();
    expect(JSON.parse(store.getItem(`${KEY}.closed-session-index`))).toEqual(kept);
    for (const broken of ["{", "{}", ""]) {
      store.values.set(`${KEY}.closed-session-index`, broken);
      clear();
      expect(JSON.parse(store.getItem(`${KEY}.closed-session-index`))).toEqual([idOf(ana)]);
    }
  });

  it("does not grow without limit when the oldest cannot be removed", () => {
    const store = browser();
    const ids = Array.from({ length: 64 }, () => randomUUID());
    store.setItem(`${KEY}.closed-session-index`, JSON.stringify(ids));
    store.setItem(`${KEY}.closed-session.${ids[0]}`, "closed");
    store.removeItem = () => {};
    expect(close(store)[0]).toThrow("pruned safely");
  });

  it("is told to the other tabs for this sign-in only", () => {
    const ana = session();
    expect(storageEventClosesAuthSession({ key: closedKey(ana), newValue: "closed" }, KEY, ana)).toBe(true);
    for (const event of [{ key: closedKey(ana), newValue: null }, { key: closedKey(session()), newValue: "closed" }, { key: KEY, newValue: "closed" }, null]) expect(storageEventClosesAuthSession(event, KEY, ana)).toBe(false);
    expect(storageEventClosesAuthSession({ key: `${KEY}.closed-session.null`, newValue: "closed" }, KEY, { access_token: "x" })).toBe(false);
    const signOut = { key: `${KEY}.explicit-sign-out`, newValue: idOf(ana) };
    expect(storageEventExplicitlySignsOutSession(signOut, KEY, idOf(ana))).toBe(true);
    for (const [event, id] of [[{ ...signOut, key: `${KEY}.other` }, idOf(ana)], [{ ...signOut, newValue: randomUUID() }, idOf(ana)], [{ ...signOut, newValue: null }, null], [{ ...signOut, newValue: "x" }, "x"], [null, idOf(ana)]]) expect(storageEventExplicitlySignsOutSession(event, KEY, id)).toBe(false);
  });
});

describe("a sign-out", () => {
  const start = (locks = false) => {
    if (locks) withLocks();
    const store = browser();
    const ana = session();
    store.setItem(KEY, text(ana));
    return { store, ana, tab: createExactSessionStorage(store) };
  };

  it("clears the sign-in it was asked for, also after it was renewed", async () => {
    const { store, ana, tab } = start(true);
    store.setItem(KEY, text(session(idOf(ana), { refresh: "next" })));
    expect(await tab.removeSessionIfMatches(KEY, ana)).toBe(true);
    expect([store.getItem(KEY), store.getItem(closedKey(ana)), store.getItem(`${KEY}.explicit-sign-out`)]).toEqual([null, "closed", null]);
  });

  it("leaves everybody else's alone", () => {
    const { store, ana, tab } = start();
    const before = new Map(store.values);
    const nameless = { access_token: "x", refresh_token: "r", user: { id: "ana" } };
    for (const other of [session(), session(idOf(ana), { user: "ben" }), nameless]) expect(tab.removeSessionIfMatches(KEY, other)).toBe(false);
    expect(store.values).toEqual(before);
    for (const kept of ["", "{", "[]", "null"]) { store.setItem(KEY, kept); expect(tab.removeSessionIfMatches(KEY, ana)).toBe(false); }
  });

  it("only marks it closed where tabs cannot take turns, and clears it where they can or where there is one", async () => {
    const alone = start();
    expect(alone.tab.removeSessionIfMatches(KEY, alone.ana)).toBe(true);
    expect([alone.store.getItem(KEY), alone.tab.getItem(KEY)]).toEqual([text(alone.ana), null]);
    const page = availableBrowserAuthStorage({});
    page.setItem(KEY, text(alone.ana));
    expect([createExactSessionStorage(page).removeSessionIfMatches(KEY, alone.ana), page.getItem(KEY)]).toEqual([true, null]);
    const shared = start(true);
    await shared.tab.removeSessionIfMatches(KEY, shared.ana);
    expect(shared.store.getItem(KEY)).toBeNull();
  });

  it("does not clear what another tab wrote in the meantime", async () => {
    const { store, ana, tab } = start(true);
    const ben = text(session(undefined, { user: "ben" }));
    const onReplaced = vi.fn();
    expect(await tab.removeSessionIfMatches(KEY, ana, { onMatched: () => store.setItem(KEY, ben), onReplaced })).toBe(true);
    expect([store.getItem(KEY), onReplaced.mock.calls.length]).toEqual([ben, 1]);
  });

  it("knows a renewed sign-in from a new one", () => {
    const { store, ana, tab } = start();
    const onReplaced = vi.fn();
    tab.removeSessionIfMatches(KEY, ana, { onMatched: () => store.setItem(KEY, text(session(idOf(ana), { refresh: "next" }))), onReplaced });
    expect(onReplaced).not.toHaveBeenCalled();
    // Without turns, a mark that is already there means that somebody else came in between.
    const again = start();
    again.tab.removeSessionIfMatches(KEY, again.ana, { onMatched: () => again.store.setItem(closedKey(again.ana), "closed"), onReplaced });
    expect(onReplaced).toHaveBeenCalledTimes(1);
  });

  it("is told to the other tabs only when the person asked for it, and must be kept", () => {
    const { store, ana, tab } = start();
    tab.removeSessionIfMatches(KEY, ana, { explicitSignOut: true });
    expect(store.getItem(`${KEY}.explicit-sign-out`)).toBe(idOf(ana));
    const lossy = start();
    const write = lossy.store.setItem;
    lossy.store.setItem = (key, value) => { if (!key.includes("explicit")) write(key, value); };
    expect(() => lossy.tab.removeSessionIfMatches(KEY, lossy.ana, { explicitSignOut: true })).toThrow("announced durably");
  });

  it("holds when the entry itself cannot be removed, as long as the mark can be read", async () => {
    const { store, ana, tab } = start(true);
    store.removeItem = () => { throw new Error("denied"); };
    expect(await tab.removeSessionIfMatches(KEY, ana)).toBe(true);
    expect(tab.isSessionClosed(KEY, ana)).toBe(true);
    const lost = start(true);
    lost.store.removeItem = () => { lost.store.values.delete(closedKey(lost.ana)); throw new Error("denied"); };
    await expect(lost.tab.removeSessionIfMatches(KEY, lost.ana)).rejects.toThrow("denied");
  });
});

describe("a refused entry without a sign-in number", () => {
  const refused = { access_token: "x", refresh_token: "r", user: { id: "ana" } };
  const start = (stored = refused) => { const store = browser(); store.setItem(KEY, text(stored)); return [createExactSessionStorage(store), store]; };

  it("is removed while it is still the same entry", () => {
    const [tab, store] = start();
    expect([tab.removeRefusedSessionExactly(KEY, refused), store.getItem(KEY)]).toEqual([true, null]);
    const [bare, bareStore] = start({ access_token: "x" });
    expect([bare.removeRefusedSessionExactly(KEY, { access_token: "x" }), bareStore.getItem(KEY)]).toEqual([true, null]);
    expect([...bareStore.values.keys()]).toEqual([]);
  });

  it("stays when anything about it is another", () => {
    const real = session();
    for (const [stored, asked] of [[{ ...refused, access_token: "y" }, refused], [{ ...refused, refresh_token: "s" }, refused], [{ access_token: "x", user: { id: "ana" } }, refused], [{ ...refused, user: { id: "ben" } }, refused], [{ access_token: "x", refresh_token: "r" }, refused], [refused, { access_token: "x" }], [refused, { access_token: "x", refresh_token: "r" }], [real, real], [refused, null], [refused, {}], [refused, { access_token: "" }], [refused, { access_token: ["x"] }], ["x", refused]]) {
      const [tab, store] = start(stored);
      expect([tab.removeRefusedSessionExactly(KEY, asked), store.getItem(KEY)], text([stored, asked]).slice(0, 80)).toEqual([false, text(stored)]);
    }
    const [tab, store] = start();
    const read = store.getItem;
    let reads = 0;
    store.getItem = (key) => { const now = read(key); if ((reads += 1) === 1) store.setItem(KEY, text(real)); return now; };
    expect([tab.removeRefusedSessionExactly(KEY, refused), store.values.get(KEY)]).toEqual([false, text(real)]);
  });

  it("is not called removed when the browser kept it", () => {
    const [tab, store] = start();
    store.removeItem = () => {};
    expect(tab.removeRefusedSessionExactly(KEY, refused)).toBe(false);
  });
});

describe("the one-time secret of a sign-in link", () => {
  const start = () => { const store = browser(); return [createExactSessionStorage(store), store]; };
  const flow = (store, id, secret) => { store.setItem(slotOf(id), secret); store.setItem(INDEX, JSON.stringify([...JSON.parse(store.getItem(INDEX) ?? "[]"), id])); store.setItem(LEGACY, secret); };

  it("is gone after its use, and another tab's stays", () => {
    const [tab, store] = start();
    flow(store, "flow-aaaa", "one");
    tab.getItem(LEGACY);
    flow(store, "flow-bbbb", "two");
    tab.removeItem(LEGACY);
    expect(Object.fromEntries(store.values)).toEqual({ [slotOf("flow-bbbb")]: "two", [INDEX]: JSON.stringify(["flow-bbbb"]), [LEGACY]: "two" });
    // The same clean-up a second time does not take the other one either.
    tab.removeItem(LEGACY);
    expect(store.getItem(LEGACY)).toBe("two");
    tab.getItem(LEGACY);
    tab.removeItem(LEGACY);
    expect([...store.values.keys()]).toEqual([]);
  });

  it("read before a new flow of this very tab is not mixed up with it", () => {
    for (const written of [slotOf("flow-bbbb"), INDEX, LEGACY]) {
      const [tab, store] = start();
      flow(store, "flow-aaaa", "one");
      tab.getItem(LEGACY);
      store.setItem(LEGACY, "two");
      tab.setItem(written, written === INDEX ? "[]" : "two");
      tab.removeItem(LEGACY);
      expect(store.getItem(LEGACY), written).toBeNull();
      expect(store.getItem(slotOf("flow-aaaa")), written).toBe("one");
    }
  });

  it("is cleared at a sign-out as it was then, and later ones stay", () => {
    const [tab, store] = start();
    flow(store, "flow-aaaa", "one");
    flow(store, "flow-bbbb", "two");
    store.setItem(INDEX, JSON.stringify(["flow-aaaa", "flow-bbbb", "flow-gone", "short", 7, `x ${"y".repeat(9)}`]));
    const then = tab.snapshotPkceVerifiers(KEY);
    expect([[...then.slots], then.legacy]).toEqual([[["flow-aaaa", "one"], ["flow-bbbb", "two"], ["flow-gone", null]], "two"]);
    store.setItem(slotOf("flow-bbbb"), "newer");
    store.setItem(LEGACY, "newer");
    tab.removePkceVerifiers(KEY, then);
    expect(Object.fromEntries(store.values)).toEqual({ [slotOf("flow-bbbb")]: "newer", [INDEX]: JSON.stringify(["flow-bbbb", "flow-gone"]), [LEGACY]: "newer" });
    tab.removePkceVerifiers(KEY, null);
    expect(store.getItem(LEGACY)).toBe("newer");
    tab.removePkceVerifiers(KEY, { slots: new Map([["flow-bbbb", "newer"]]), legacy: "newer" });
    expect([store.getItem(LEGACY), store.getItem(slotOf("flow-bbbb"))]).toEqual([null, null]);
    store.setItem(INDEX, "{");
    expect(tab.snapshotPkceVerifiers(KEY)).toEqual({ slots: new Map(), legacy: null });
  });
});
