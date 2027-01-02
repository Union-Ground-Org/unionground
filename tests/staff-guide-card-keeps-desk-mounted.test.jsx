// PERF-UG-STAFF-DESK-READS-AGAIN-ON-A-MOVE-TO-OR-FROM-A-NARROW-PAGE-20261125 (#10029).
// Timed demo walk of Nov 25, 2026 (S7, rows 35 and 46): opening Active cases
// from the Escalation funnel sent the Coordinator's whole desk read twice,
// 3 ms apart. The worn hat's feature guide card wrapped its page in one more
// fragment only while the card showed, so the card coming or going moved the
// desk in the tree and the desk was mounted, and read, again. The real App,
// rail and desks run here; only the SAMPLE client is a stand-in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { samplePersonaForHat } from "../src/lib/sampleBackend.js";
import { currentLegalVersions } from "../src/lib/legalInstruments.js";
import { t } from "../src/lib/i18n.js";
const FEATURE_GUIDES = "features.guidance_onboarding.feature_guides";

function tokenWithEmail(email) {
  return `header.${Buffer.from(JSON.stringify({ email, session_id: "11111111-1111-4111-8111-111111111111" })).toString("base64url")}.signature`;
}

function withLocation(hostname, run, pathname = "/m/actions") {
  const previous = window.location;
  const previousHref = previous.href;
  window.history.replaceState({}, "", pathname);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...previous, hostname, get search() { return previous.search; }, get pathname() { return previous.pathname; }, get hash() { return previous.hash; } },
  });
  return Promise.resolve().then(run).finally(() => {
    Object.defineProperty(window, "location", { configurable: true, value: previous });
    window.history.replaceState({}, "", previousHref);
  });
}

async function bootCoordinatorWithGuides() {
  const member = samplePersonaForHat("member");
  const persona = samplePersonaForHat("coordinator");
  const sessionFor = (who, id) => ({ user: { id, email: who.email }, access_token: tokenWithEmail(who.email), refresh_token: "refresh" });
  let current = sessionFor(member, "persona-member");
  const listeners = new Set();
  const calls = [];
  // The server's record of this person's guide marks: a mark answers with the
  // guide after it, so Got it really takes the card down.
  const steps = new Map();
  const guide = () => ({ state: "active", roles: [{ role: "coordinator", scope: "chapter" }], steps: [...steps.values()] });
  const chain = { on: () => chain, subscribe: () => chain, unsubscribe: () => {} };
  const builder = () => {
    const query = new Proxy({}, { get(_target, key) {
      if (key === "then") return (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject);
      return () => query;
    } });
    return query;
  };
  const client = {
    from: () => builder(),
    rpc: vi.fn(async (name, args) => {
      calls.push(`rpc:${name}`);
      if (name === "get_my_legal_acceptance_state") return { data: { versions: currentLegalVersions(), acceptedAt: null }, error: null };
      if (name === "get_coordinator_kpis") return { data: { byStep: [{ step: "Step 1", count: 4 }] }, error: null };
      if (name === "list_coordinator_cases") return { data: [
        { id: "case-1", user_id: "member-1", reference: "GR-1", title: "Overnight workload", status: "active", step: "Step 1" },
        { id: "case-2", user_id: "member-2", reference: "GR-2", title: "Weekend staffing", status: "active", step: "Step 1" },
      ], error: null };
      if (name === "get_staff_onboarding_guide") return { data: guide(), error: null };
      if (name === "mark_staff_onboarding_step") {
        calls.push(`mark:${args.p_mark}:${args.p_step_id}`);
        const row = steps.get(args.p_step_id) ?? { stepId: args.p_step_id };
        const at = new Date(Date.now() + steps.size + calls.length).toISOString();
        steps.set(args.p_step_id, { ...row, [`${args.p_mark === "reopen" ? "reopened" : args.p_mark}At`]: at });
        return { data: guide(), error: null };
      }
      return { data: [], error: null };
    }),
    auth: {
      getSession: async () => ({ data: { session: current }, error: null }),
      onAuthStateChange: (callback) => { listeners.add(callback); return { data: { subscription: { unsubscribe() { listeners.delete(callback); } } } }; },
      setSession: async ({ access_token: token }) => {
        current = token === "member-access" ? sessionFor(member, "persona-member") : sessionFor(persona, "persona-coordinator");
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
      const hat = JSON.parse(String(arguments[1]?.body || "{}")).hat;
      return new Response(JSON.stringify({ accessToken: hat === "member" ? "member-access" : "access", refreshToken: "refresh" }), { status: 200, headers: { "content-type": "application/json" } });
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
      const roles = user.email === persona.email ? ["coordinator"] : [];
      const organizationConfiguration = { ...(fallbackData.organizationConfiguration || {}), switches: { ...(fallbackData.organizationConfiguration?.switches || {}), [FEATURE_GUIDES]: true } };
      return { ...fallbackData, organizationConfiguration, member: { ...fallbackData.member, id: user.id, email: user.email, chapterRoles: roles }, roles };
    },
  }));
  const { App } = await import("../src/App.jsx");
  return { App, calls };
}

const count = (calls, name) => calls.filter((call) => call === name).length;
const loading = () => screen.queryByText(t("en", "coordinator.loading"));
const CASEWORK_GUIDE = "coordinator.casework";

// Explicit readiness, no fixed waits: the desk has drawn its page (no loading
// line, the page's own content shown) and the hat's guide list has its payload.
async function deskReady(content) {
  await waitFor(() => { expect(loading()).toBeNull(); expect(content()).toBeTruthy(); }, { timeout: 15000 });
}
const guidesReady = () => waitFor(() => expect(document.querySelector("[data-staff-guide-list]")).not.toBeNull(), { timeout: 15000 });
const queueShown = () => screen.queryAllByText(t("en", "coordinator.viewQueue"))[0] ?? null;
const gotItButton = () => screen.queryByRole("button", { name: t("en", "guideEngine.fg.gotIt") });

// Records whether the desk's loading line appears at any moment, not only at the end.
function watchForLoadingLine() {
  const seen = { loading: false };
  const observer = new MutationObserver(() => { if (loading()) seen.loading = true; });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return { seen, stop: () => observer.disconnect() };
}

async function openCoordinatorDesk(App) {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /^Switch role, current:/ }, { timeout: 10000 }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: "Campaign lead" }));
  await waitFor(() => expect(screen.queryByText("Opening the Campaign lead view…")).toBeNull(), { timeout: 15000 });
  await waitFor(() => expect(loading()).toBeNull(), { timeout: 15000 });
  await guidesReady();
}

// The desktop rail's own row for a desk page (the walk clicked these).
function railRow(name) {
  const row = screen.getAllByRole("link", { name }).find((link) => link.classList.contains("desktop-rail__row"));
  expect(row).toBeTruthy();
  return row;
}

describe("the staff guide card does not mount the desk again (#10029)", () => {
  beforeEach(() => {
    vi.resetModules(); cleanup();
    localStorage.clear(); sessionStorage.clear();
    vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("min-width: 1024px"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    window.scrollTo = vi.fn();
    localStorage.setItem("sg:demo:desktop-hat-intro-seen:v1", "true");
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock("../src/lib/supabase.js"); vi.doUnmock("../src/lib/memberApi.js"); });

  it("keeps Active cases on screen without a new desk read when Got it takes the guide card down", async () => {
    await withLocation("unionground.invalid", async () => {
      const { App, calls } = await bootCoordinatorWithGuides();
      await openCoordinatorDesk(App);
      const marksBefore = calls.length;
      await act(async () => { fireEvent.click(railRow("Active issues")); });
      await deskReady(queueShown);
      await waitFor(() => expect(calls.slice(marksBefore)).toContain(`mark:seen:${CASEWORK_GUIDE}`), { timeout: 5000 });
      const gotIt = gotItButton();
      expect(gotIt).toBeVisible();
      const before = count(calls, "rpc:list_coordinator_cases");
      const kpisBefore = count(calls, "rpc:get_coordinator_kpis");
      const watch = watchForLoadingLine();
      const gotAt = calls.length;
      try {
        await act(async () => { fireEvent.click(gotIt); });
        // The server's answer to this Got it has come back and taken the card down.
        await waitFor(() => expect(calls.slice(gotAt)).toContain(`mark:got:${CASEWORK_GUIDE}`), { timeout: 5000 });
        await waitFor(() => expect(gotItButton()).toBeNull(), { timeout: 5000 });
        await deskReady(queueShown);
      } finally { watch.stop(); }
      expect(watch.seen.loading).toBe(false);
      // With no card the wrapper draws nothing of its own.
      expect(document.querySelector("[data-guide-surface=\"staff-feature-guide\"]")).toBeNull();
      expect(count(calls, "rpc:list_coordinator_cases")).toBe(before);
      expect(count(calls, "rpc:get_coordinator_kpis")).toBe(kpisBefore);
    });
  }, 60000);
});

