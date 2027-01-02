// #14636, #14756: the steward and grievance coordinator desks, for a shared
// demo persona, are handed a desk API that is closed by default. The real App
// boots here as each SAMPLE persona with a stand-in SAMPLE client, the desk
// view is replaced by a probe that keeps the `api` it was handed, and every
// function on that API is walked: a read on DESK_PRACTICE_READS is the live
// routine, the steward desk's own practice routines stay local, and anything
// else answers the practice refusal without a request.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { samplePersonaForHat } from "../src/lib/sampleBackend.js";
import { currentLegalVersions } from "../src/lib/legalInstruments.js";

const HATS = { steward: { roles: ["steward"], label: "Committee" }, coordinator: { roles: ["coordinator"], label: "Campaign lead" } };
// practiceStewardApi's own local practice routines (src/App.jsx): replies,
// schedules, resources and archive stay on the page, and the document panel's
// practice context. None of them sends a request.
const STEWARD_LOCAL = new Set(["reply", "schedule", "sendResource", "setArchived", "practiceMessageAction", "canWriteCaseFiles"]);

function tokenWithEmail(email) {
  return `header.${Buffer.from(JSON.stringify({ email, session_id: "11111111-1111-4111-8111-111111111111" })).toString("base64url")}.signature`;
}

function withLocation(hostname, run) {
  const previous = window.location;
  const previousHref = previous.href;
  window.history.replaceState({}, "", "/m/actions");
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...previous, hostname, get search() { return previous.search; }, get pathname() { return previous.pathname; }, get hash() { return previous.hash; } },
  });
  return Promise.resolve().then(run).finally(() => {
    Object.defineProperty(window, "location", { configurable: true, value: previous });
    window.history.replaceState({}, "", previousHref);
  });
}

async function bootAs(hat) {
  const member = samplePersonaForHat("member");
  const persona = samplePersonaForHat(hat);
  const sessionFor = (who, id) => ({ user: { id, email: who.email }, access_token: tokenWithEmail(who.email), refresh_token: "refresh" });
  let current = sessionFor(member, "persona-member");
  const listeners = new Set();
  const requests = [];
  const chain = { on: () => chain, subscribe: () => chain, unsubscribe: () => {} };
  const builder = (table) => {
    const query = new Proxy({}, { get(_target, key) {
      if (key === "then") return (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject);
      return () => query;
    } });
    requests.push(`from:${table}`);
    return query;
  };
  const client = {
    from: (table) => builder(table),
    rpc: vi.fn(async (name) => {
      requests.push(`rpc:${name}`);
      if (name === "get_my_legal_acceptance_state") return { data: { versions: currentLegalVersions(), acceptedAt: null }, error: null };
      return { data: [], error: null };
    }),
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }), download: async () => ({ data: null, error: null }) }) },
    auth: {
      getSession: async () => ({ data: { session: current }, error: null }),
      onAuthStateChange: (callback) => { listeners.add(callback); return { data: { subscription: { unsubscribe() { listeners.delete(callback); } } } }; },
      setSession: async ({ access_token: token }) => {
        current = token === "member-access" ? sessionFor(member, "persona-member") : sessionFor(persona, `persona-${hat}`);
        for (const callback of listeners) callback("SIGNED_IN", current);
        return { data: { session: current }, error: null };
      },
      signOut: async () => ({ error: null }),
      mfa: {
        listFactors: async () => ({ data: { all: [], totp: [] }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }),
      },
    },
    channel: () => chain, removeChannel() {}, realtime: { setAuth() {} },
  };
  vi.stubGlobal("fetch", vi.fn(async function (url) {
    if (String(url).includes("demo-session")) {
      const asked = JSON.parse(String(arguments[1]?.body || "{}")).hat;
      return new Response(JSON.stringify({ accessToken: asked === "member" ? "member-access" : "access", refreshToken: "refresh" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error("offline test");
  }));
  vi.doMock("../src/lib/supabase.js", () => ({
    supabase: null, hasSupabaseConfig: false,
    sampleSupabase: client, hasSampleSupabaseConfig: true,
    appSupabase: client, hasAppBackend: true, appBackendKind: "sample", appBackendIsSampleProject: true,
    appAuthStorageKey: "sample-auth-storage", appAuthStorageUnavailable: false,
    appAuthSessionIsClosed: () => false,
    authStorageAdapter: () => globalThis.localStorage,
    clearCapturedAppSessionLocally: vi.fn(async () => true),
    clearRefusedAppSessionLocally: vi.fn(async () => true),
    createCapturedAppSessionRpcClient: () => client,
    verifyCapturedAppSession: async () => ({ data: { user: current?.user ?? null }, error: null }),
  }));
  const { fallbackData } = await import("./fixtures/retired-pre-bot/src/data/fallback.js");
  vi.doMock("../src/lib/memberApi.js", async (importOriginal) => ({
    ...(await importOriginal()),
    loadMemberApp: async (_scoped, user) => {
      const roles = user.email === persona.email ? HATS[hat].roles : [];
      return { ...fallbackData, member: { ...fallbackData.member, id: user.id, email: user.email, chapterRoles: roles }, roles };
    },
  }));
  // The desk view is a probe that keeps the API the App hands it.
  const handed = { api: null };
  const viewModule = hat === "steward" ? "../src/views/StewardView.jsx" : "../src/views/CoordinatorView.jsx";
  const viewName = hat === "steward" ? "StewardView" : "CoordinatorView";
  vi.doMock(viewModule, async (importOriginal) => ({
    ...(await importOriginal()),
    [viewName]: (props) => { handed.api = props.api; return <p>{`${hat} desk probe`}</p>; },
  }));
  const { App } = await import("../src/App.jsx");
  return { App, handed, requests, doUnmockView: () => vi.doUnmock(viewModule) };
}

describe.each(Object.keys(HATS))("the %s desk API a shared demo persona is handed", (hat) => {
  let unmockView = () => {};
  beforeEach(() => {
    vi.resetModules(); cleanup();
    localStorage.clear(); sessionStorage.clear();
    vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("min-width: 1024px"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    window.scrollTo = vi.fn();
    localStorage.setItem("sg:demo:desktop-hat-intro-seen:v1", "true");
  });
  afterEach(() => { unmockView(); vi.unstubAllGlobals(); vi.doUnmock("../src/lib/supabase.js"); vi.doUnmock("../src/lib/memberApi.js"); });

  it("sends only its reads: every other routine answers Practice only without a request", async () => {
    await withLocation("unionground.invalid", async () => {
      const { App, handed, requests, doUnmockView } = await bootAs(hat);
      unmockView = doUnmockView;
      const { DESK_PRACTICE_READS } = await import("../src/lib/caseDeskApi.js");
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: /^Switch role, current:/ }, { timeout: 15000 }));
      // The live demo offers every role with a seeded SAMPLE person.
      expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent.trim()))
        .toEqual(["Worker", "Organizer", "Committee", "Campaign lead", "Advisor", "Admin", "Campaign chair"]);
      fireEvent.click(await screen.findByRole("menuitemradio", { name: HATS[hat].label }));
      await waitFor(() => expect(handed.api).toBeTruthy(), { timeout: 20000 });
      const api = handed.api;
      const names = Object.keys(api).filter((name) => typeof api[name] === "function");
      const local = hat === "steward" ? STEWARD_LOCAL : new Set();
      const writes = names.filter((name) => !DESK_PRACTICE_READS.has(name) && !local.has(name) && !["recordAccess", "recordFormOpening"].includes(name));
      // The writers once missed are among those walked.
      const named = hat === "steward"
        ? ["addStewardCaseNote", "setIdentityPrivate", "setCaseRowTopic", "triage", "addCaseFile"]
        : ["updateCase", "setIdentityPrivate", "setCaseRowTopic", "removeCaseFile", "restoreCaseFile", "saveIntakeDraft", "saveMacro", "scanRetaliationPatterns", "reviewRetaliationPattern"];
      for (const name of named) expect(writes, name).toContain(name);
      expect(writes.length).toBeGreaterThan(40);
      const before = requests.length;
      for (const name of writes) {
        await expect(api[name]("case-1", {}), name).rejects.toMatchObject({ code: "42501", hint: "shared-demo-practice-only" });
      }
      await expect(api.recordAccess({ userId: "x" }, { action: "viewed_case" })).resolves.toEqual({ ok: true, practice: true });
      // #15959: so does the entry before a handed-in form is shown.
      if (hat === "steward") await expect(api.recordFormOpening("form-1")).resolves.toEqual({ ok: true, practice: true });
      expect(requests.slice(before)).toEqual([]);
      // Every read the desk keeps is on the read list, and the list names reads only.
      for (const name of names.filter((key) => DESK_PRACTICE_READS.has(key))) {
        expect(name, name).toMatch(/^(load|list|get|search|read|find|preview|open|can|suggest|slots$|archiveStates$|formFilingStatus$|recordCaseExport$|scopedIntakeInstalled$)/);
      }
    });
  }, 90000);
});
