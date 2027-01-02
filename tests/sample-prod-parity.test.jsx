// SAMPLE retains backend isolation and authenticated sessions, but no shared-persona bootstrap.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SAMPLE_BACKEND,
  defaultSamplePersona,
  isSamplePersonaEmail,
  samplePersonaForHat,
  samplePersonas,
  retireRefusedSession,
} from "../src/lib/sampleBackend.js";
import {
  boundedSampleFetch,
  SAMPLE_REQUEST_TIMEOUT_MS,
  SAMPLE_REST_REQUEST_TIMEOUT_MS,
} from "../src/lib/sampleRequest.js";
import {
  beginSampleHatChoice,
  createSampleHatTransitionQueue,
  resolveSampleHatRollback,
} from "../src/lib/sampleHatTransition.js";
import { readFeatureGuideMarks, writeFeatureGuideMark } from "../src/lib/onboardingGuide.js";
import { STAFF_PLANES, planeRoles } from "../src/lib/staffPlanes.js";
import { PORTAL_HOST, SAMPLE_HOST, SUPABASE_ORIGIN, SUPABASE_REF } from "./helpers/fictional-provider.js";
import { DENIED_PRODUCTION_REF, deniedSupabaseOrigin } from "./helpers/denied-identity-fixtures.js";

// A fictional Union Ground backend pair, so the SaaS-origin client can be
// exercised; shipped code pins none.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

import { currentLegalVersions } from "../src/lib/legalInstruments.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const contract = JSON.parse(readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../config/sample-backend.json"),
  "utf8",
));

function withLocation(hostname, search, run, pathname = "/m", origin = window.location.origin) {
  const previous = window.location;
  const previousHref = previous.href;
  window.history.replaceState({}, "", `${pathname}${search}`);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...previous, hostname, origin, get search() { return previous.search; }, get pathname() { return previous.pathname; }, get hash() { return previous.hash; } },
  });
  return Promise.resolve()
    .then(run)
    .finally(() => {
      Object.defineProperty(window, "location", { configurable: true, value: previous });
      window.history.replaceState({}, "", previousHref);
    });
}

describe("seeded demo personas", () => {
  it("recognizes exactly the public edition's seven fictional tour personas", () => {
    const addresses = [
      "darnell.foster@example.invalid", "elena.cruz@example.invalid", "maya.thompson@example.invalid",
      "andre.lewis@example.invalid", "priya.shah@example.invalid", "rosa.martinez@example.invalid",
      "jordan.kim@example.invalid",
    ];
    expect(samplePersonas().map((persona) => persona.email).sort()).toEqual([...addresses].sort());
    for (const email of addresses) expect(isSamplePersonaEmail(email)).toBe(true);
    for (const email of ["kayla.doyle@loadtest.demo.example.com", "member@example.org", "", null, undefined]) {
    // Admission lowercases the stored email, so every admitted spelling counts.
    for (const email of addresses) {
      expect(isSamplePersonaEmail(email.toUpperCase())).toBe(true);
      expect(isSamplePersonaEmail(email[0].toUpperCase() + email.slice(1))).toBe(true);
    }
      expect(isSamplePersonaEmail(email)).toBe(false);
    }
  });

  it("keeps the JSON registry and the browser module in lockstep, without the seed password", () => {
    expect(contract.samplePersonas).toEqual(SAMPLE_BACKEND.samplePersonas.map((persona) => ({
      hat: persona.hat,
      email: persona.email,
      firstName: persona.firstName,
      fullName: persona.fullName,
      roles: [...persona.roles],
    })));
    // The persona password is seed machinery only; it never ships to the
    // browser (: no member-facing password path).
    expect(SAMPLE_BACKEND).not.toHaveProperty("samplePersonaPassword");
  });

  it("accepts exactly the retained fictional SAMPLE account domain, never a wildcard", () => {
    const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/retired-pre-bot/stress/uniondemo-config.json"), "utf8"));
    expect(SAMPLE_BACKEND.sampleAccountEmailDomains).toEqual([fixture.emailDomain]);
    for (const domain of SAMPLE_BACKEND.sampleAccountEmailDomains) {
      expect(domain).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      // A fictional account domain is never a real organization's or the SaaS host.
      expect(domain).not.toBe(PORTAL_HOST);
      expect(domain).not.toMatch(/(?:^|\.)(?:demo)?unionground\./);
    }
  });

  it("covers Worker plus each seeded staff plane, each holding exactly its plane's role", () => {
    const hats = samplePersonas().map((persona) => persona.hat);
    expect(hats).toEqual(["member", ...STAFF_PLANES.map((plane) => plane.key)]);
    // A fresh preview visit wears Worker: the person taking a first organizing
    // step, holding no role row.
    expect(defaultSamplePersona().hat).toBe("member");
    expect(defaultSamplePersona().roles).toEqual([]);
    for (const plane of STAFF_PLANES) {
      // Every plane is worn by exactly one role. The organize plane is the
      // Organizer persona, which holds the organizer role row, never a staff role.
      expect(samplePersonaForHat(plane.key)?.roles).toEqual([planeRoles(plane)[0]]);
    }
    expect(samplePersonaForHat("organize").roles).toEqual(["organizer"]);
    // The native app's "organizer" hat key names the same persona.
    expect(samplePersonaForHat("organizer")).toBe(samplePersonaForHat("organize"));
    expect(samplePersonaForHat("not-a-hat")).toBeNull();
  });

  it("carries no SAMPLE or PREVIEW labels in any user-visible persona field", () => {
    for (const persona of samplePersonas()) {
      expect(persona.fullName).not.toMatch(/sample|preview/i);
      expect(persona.firstName).not.toMatch(/sample|preview/i);
      expect(persona.email).not.toMatch(/sample|preview/i);
    }
  });
});

describe("SAMPLE hat transition coordination", () => {
  const hats = [
    { key: "member", view: "today", path: "/m" },
    ...STAFF_PLANES,
  ];

  it("derives overlapping rollback from the authenticated persona rather than optimistic selection", () => {
    expect(resolveSampleHatRollback({
      selectedHat: "coordinator",
      // The Committee-desk (steward) persona from Union Ground's own
      // fictional SAMPLE registry, never a sibling-product address.
      currentEmail: samplePersonaForHat("steward").email,
      currentView: "coordinator",
      currentPath: "/m/coordinator?demo=1",
      demo: true,
      personas: [{ hat: "steward", email: samplePersonaForHat("steward").email }],
      hats,
    })).toEqual({
      previousHat: "steward",
      previousView: "steward",
      previousPath: "/m/steward?demo=1",
    });
  });

  // #15436: a persona session whose stored email differs only in letter case
  // is admitted, so its rollback returns to that persona's own hat.
  it("finds the signed-in persona whatever the letter case of the session email", () => {
    expect(resolveSampleHatRollback({
      selectedHat: "coordinator",
      currentEmail: "Sam.Okafor@Demo.Example.COM",
      currentView: "coordinator",
      currentPath: "/m/coordinator?demo=1",
      demo: true,
      personas: [{ hat: "steward", email: "sam.okafor@demo.example.com" }],
      hats,
    }).previousHat).toBe("steward");
  });

  it("skips malformed persona emails when rolling back to the signed-in hat", () => {
    expect(resolveSampleHatRollback({
      selectedHat: "coordinator",
      currentEmail: "Sam.Okafor@Demo.Example.COM",
      currentView: "coordinator",
      currentPath: "/m/coordinator",
      demo: false,
      personas: [{ hat: "member" }, { hat: "advisor", email: 42 }, { hat: "steward", email: "sam.okafor@demo.example.com" }],
      hats,
    }).previousHat).toBe("steward");
  });

  it("supersedes an older mint even when the final choice needs no new authentication", () => {
    const sequenceRef = { current: 0 };
    const abandonedMint = beginSampleHatChoice(sequenceRef);
    const returnToAuthenticatedHat = beginSampleHatChoice(sequenceRef);
    expect(abandonedMint.stillWanted()).toBe(false);
    expect(returnToAuthenticatedHat.stillWanted()).toBe(true);
    expect(returnToAuthenticatedHat.sequence).toBe(2);
  });

  it("serializes an in-flight verification so the latest choice repairs its session side effect", async () => {
    const queue = createSampleHatTransitionQueue();
    const sequenceRef = { current: 0 };
    const firstChoice = beginSampleHatChoice(sequenceRef);
    let releaseFirst;
    let markFirstStarted;
    const firstStarted = new Promise((resolve) => { markFirstStarted = resolve; });
    let authenticatedHat = "steward";

    const first = queue.enqueue(async () => {
      if (!firstChoice.stillWanted()) return;
      markFirstStarted();
      await new Promise((resolve) => { releaseFirst = resolve; });
      // Models verifyOtp: once begun, this side effect cannot be cancelled.
      authenticatedHat = "coordinator";
    });
    await firstStarted;
    const latestChoice = beginSampleHatChoice(sequenceRef);
    const latest = queue.enqueue(async () => {
      if (!latestChoice.stillWanted()) return;
      expect(authenticatedHat).toBe("coordinator");
      authenticatedHat = "steward";
    });

    releaseFirst();
    await Promise.all([first, latest]);
    expect(authenticatedHat).toBe("steward");
  });
});

describe("resolved app client", () => {
  beforeEach(() => vi.resetModules());

  it("resolves no client on the demo origin while no SAMPLE project is pinned, never the production client", async () => {
    // Union Ground pins no SAMPLE project (config/sample-backend.json), so a
    // SAMPLE env naming any project still builds no SAMPLE client, and the demo
    // origin never falls back to the production client.
    vi.stubEnv("VITE_UNIONGROUND_SUPABASE_REF", SUPABASE_REF);
    vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_ORIGIN);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_fixturekey0001");
    vi.stubEnv("VITE_SAMPLE_SUPABASE_URL", "https://psgfixturesample.supabase.co");
    vi.stubEnv("VITE_SAMPLE_SUPABASE_PUBLISHABLE_KEY", "sample-publishable");
    try {
      await withLocation(SAMPLE_HOST, "", async () => {
        const mod = await import("../src/lib/supabase.js");
        expect(mod.supabase).toBeNull();
        expect(mod.hasSupabaseConfig).toBe(false);
        expect(mod.sampleSupabase).toBeNull();
        expect(mod.hasSampleSupabaseConfig).toBe(false);
        expect(mod.appSupabase).toBeNull();
        expect(mod.appBackendKind).toBeNull();
        expect(mod.hasAppBackend).toBe(false);
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("aborts a stalled SAMPLE request at a finite deadline", async () => {
    const stalledFetch = vi.fn((_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", stalledFetch);
    try {
      await expect(boundedSampleFetch("https://sample.invalid/rest/v1/member", {}, 5))
        .rejects.toMatchObject({ name: "TimeoutError", message: "Request timed out" });
      expect(stalledFetch).toHaveBeenCalledOnce();
      expect(stalledFetch.mock.calls[0][1].signal.aborted).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["an absolute demo-session URL", `https://${SAMPLE_HOST}/api/demo-session`],
    ["the Supabase verify endpoint", "https://sample.invalid/auth/v1/verify"],
  ])("bounds %s", async (_label, url) => {
    const stalledFetch = vi.fn((_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", stalledFetch);
    try {
      await expect(boundedSampleFetch(url, {}, 5)).rejects.toMatchObject({ name: "TimeoutError" });
      expect(stalledFetch.mock.calls[0][1].signal.aborted).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("gives ordinary SAMPLE REST fan-out a longer finite deadline", async () => {
    const stalledFetch = vi.fn((_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", stalledFetch);
    vi.useFakeTimers();
    try {
      const pending = boundedSampleFetch("https://sample.invalid/rest/v1/member");
      const rejection = expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
      await vi.advanceTimersByTimeAsync(SAMPLE_REQUEST_TIMEOUT_MS);
      expect(stalledFetch.mock.calls[0][1].signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(SAMPLE_REST_REQUEST_TIMEOUT_MS - SAMPLE_REQUEST_TIMEOUT_MS);
      await rejection;
      expect(stalledFetch.mock.calls[0][1].signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the deadline active when headers arrive but the SAMPLE body stalls", async () => {
    const stalledBodyFetch = vi.fn((_input, init) => Promise.resolve(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"partial":'));
        init.signal.addEventListener("abort", () => controller.error(init.signal.reason), { once: true });
      },
    }), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    })));
    vi.stubGlobal("fetch", stalledBodyFetch);
    try {
      await expect(boundedSampleFetch("https://sample.invalid/rest/v1/member", {}, 5))
        .rejects.toMatchObject({ name: "TimeoutError" });
      expect(stalledBodyFetch).toHaveBeenCalledOnce();
      expect(stalledBodyFetch.mock.calls[0][1].signal.aborted).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns a reusable buffered response with its fetch metadata intact", async () => {
    const source = new Response('{"member":"ready"}', {
      headers: { "Content-Type": "application/json" },
      status: 201,
      statusText: "Created",
    });
    Object.defineProperties(source, {
      redirected: { configurable: true, value: true },
      type: { configurable: true, value: "cors" },
      url: { configurable: true, value: "https://sample.invalid/rest/v1/member" },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(source));
    try {
      const response = await boundedSampleFetch("https://sample.invalid/rest/v1/member", {}, 500);
      expect(response).not.toBe(source);
      expect(response.status).toBe(201);
      expect(response.statusText).toBe("Created");
      expect(response.headers.get("Content-Type")).toBe("application/json");
      expect(response.redirected).toBe(true);
      expect(response.type).toBe("cors");
      expect(response.url).toBe("https://sample.invalid/rest/v1/member");
      await expect(response.json()).resolves.toEqual({ member: "ready" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rebuilds a body-forbidden successful response without inventing a body", async () => {
    const source = new Response(null, { status: 204 });
    // A transport shim may expose a readable zero-byte body even though the
    // status forbids one. Model that edge so reconstruction cannot turn an
    // already-completed mutation into a client-side TypeError.
    Object.defineProperties(source, {
      body: { configurable: true, value: new ReadableStream() },
      arrayBuffer: { configurable: true, value: vi.fn().mockResolvedValue(new ArrayBuffer(0)) },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(source));
    try {
      const response = await boundedSampleFetch("https://sample.invalid/rest/v1/member", {}, 500);
      expect(response.status).toBe(204);
      expect(response.body).toBeNull();
      await expect(response.text()).resolves.toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["Storage", "https://sample.invalid/storage/v1/object/member-files/document.pdf", "document bytes"],
    ["Functions", "https://sample.invalid/functions/v1/compass", '{"answer":"ready"}'],
  ])("does not buffer or impose the short JSON deadline on SAMPLE %s transfers", async (_label, url, payload) => {
    const source = new Response(payload, {
      headers: { "Content-Type": "application/octet-stream" },
      status: 200,
    });
    const storageFetch = vi.fn().mockResolvedValue(source);
    vi.stubGlobal("fetch", storageFetch);
    const transfer = new AbortController();
    try {
      const response = await boundedSampleFetch(
        url,
        { signal: transfer.signal },
        1,
      );
      expect(response).toBe(source);
      expect(storageFetch).toHaveBeenCalledWith(
        url,
        { signal: transfer.signal },
      );
      expect(transfer.signal.aborted).toBe(false);
      await expect(response.text()).resolves.toBe(payload);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("preserves caller cancellation while applying the SAMPLE deadline", async () => {
    const stalledFetch = vi.fn((_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", stalledFetch);
    const request = new AbortController();
    const cancellation = new DOMException("visitor left", "AbortError");
    try {
      const pending = boundedSampleFetch(
        "https://sample.invalid/rest/v1/member",
        { signal: request.signal },
        5_000,
      );
      request.abort(cancellation);
      await expect(pending).rejects.toBe(cancellation);
      expect(stalledFetch.mock.calls[0][1].signal.aborted).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("resolves to the production client on the SaaS origin with no SAMPLE client at all", async () => {
    vi.stubEnv("VITE_UNIONGROUND_SUPABASE_REF", SUPABASE_REF);
    vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_ORIGIN);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_fixturekey0001");
    vi.stubEnv("VITE_SAMPLE_SUPABASE_URL", "https://psgfixturesample.supabase.co");
    vi.stubEnv("VITE_SAMPLE_SUPABASE_PUBLISHABLE_KEY", "sample-publishable");
    try {
      await withLocation(PORTAL_HOST, "", async () => {
        const mod = await import("../src/lib/supabase.js");
        expect(mod.supabase).not.toBeNull();
        expect(mod.sampleSupabase).toBeNull();
        expect(mod.appSupabase).toBe(mod.supabase);
        expect(mod.appBackendKind).toBe("live");
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("gives the production client the same JSON REST deadline as SAMPLE without bounding Storage", async () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/lib/supabase.js"), "utf8");
    const liveClient = source.slice(source.indexOf("export const supabase ="), source.indexOf("export const sampleSupabase"));
    const sampleClient = source.slice(source.indexOf("export const sampleSupabase"));
    expect(source).toContain("const trackedBoundedFetch = trackedRequestFetch(boundedSampleFetch)");
    expect(liveClient).toContain("fetch: guardedFetch(boundedSampleFetch)");
    expect(sampleClient).toContain("fetch: guardedFetch(boundedSampleFetch)");
    // Passkey sign-in is left out of Union Ground: no client routes through
    // a passkey proxy.
    expect(source).not.toContain("routePasskeySignInThroughProxy");
    const stalledFetch = vi.fn((_input, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", stalledFetch);
    try {
      await expect(boundedSampleFetch(`${SUPABASE_ORIGIN}/rest/v1/member`, {}, 5))
        .rejects.toMatchObject({ name: "TimeoutError" });
      const storageSource = new Response("document bytes", { status: 200 });
      stalledFetch.mockResolvedValueOnce(storageSource);
      const storage = await boundedSampleFetch(
        `${SUPABASE_ORIGIN}/storage/v1/object/member-files/document.pdf`,
        {},
        1,
      );
      expect(storage).toBe(storageSource);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("resolves to no client when the demo origin's SAMPLE env names a forbidden ref", async () => {
    vi.stubEnv("VITE_SAMPLE_SUPABASE_URL", deniedSupabaseOrigin(DENIED_PRODUCTION_REF));
    vi.stubEnv("VITE_SAMPLE_SUPABASE_PUBLISHABLE_KEY", "sample-publishable");
    try {
      await withLocation(SAMPLE_HOST, "", async () => {
        const mod = await import("../src/lib/supabase.js");
        expect(mod.appSupabase).toBeNull();
        expect(mod.hasAppBackend).toBe(false);
        expect(mod.appBackendKind).toBeNull();
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// An access token whose payload carries the given email claim (unsigned; the
// app reads the claim only to compare it with the stored email).
function tokenWithEmail(email) {
  const payload = Buffer.from(JSON.stringify({ email, session_id: "11111111-1111-4111-8111-111111111111" })).toString("base64url");
  return `header.${payload}.signature`;
}

describe("SAMPLE shared-persona retirement", () => {
  // Each test boots App against its own mocks. Unmount the previous App
  // before the module reset, and drop the previous test's factories, so no
  // import a still-mounted App starts can run an old factory across the reset
  // and leave a half-built memberApi mock (mock nodes outlive vi.resetModules)
  // for every later test (merge group run 48742846176; ledger #8477).
  const bootMocks = ["../src/lib/memberApi.js", "../src/lib/supabase.js", "../src/lib/outbox.js", "../src/lib/membershipCardCache.js"];
  beforeEach(() => {
    cleanup();
    for (const path of bootMocks) vi.doUnmock(path);
    vi.resetModules();
  });
  afterEach(() => { vi.unstubAllEnvs(); localStorage.removeItem("unionground-lang"); });

  async function bootSampleLiveApp(session = null, restore = Promise.resolve(), roles = [], { clearThrows = false, clearResult = true, member = {}, mfa = false, kind = "sample", configuration, stewardDesk, rolesForUser = () => roles, addMemberCaseFile, events, planItems, markConversationRead } = {}) {
    vi.doUnmock("../src/lib/demoVoiceParity.js");
    // The refusal on the retired host must run the same device-residue sweep a
    // departed session gets, and must survive a synchronous storage throw.
    const forgetDepartedMemberDevice = vi.fn(async () => undefined);
    vi.doMock("../src/lib/outbox.js", async (importOriginal) => ({ ...(await importOriginal()), forgetDepartedMemberDevice }));
    const fetchMock = vi.fn(() => { throw new Error("No persona endpoint may be contacted"); });
    vi.stubGlobal("fetch", fetchMock);
    const clearLocally = clearThrows
      ? vi.fn(() => { throw new Error("storage quota exceeded"); })
      : vi.fn(async () => clearResult);
    const verifyOtp = vi.fn(() => { throw new Error("No shared token may be verified"); });
    const clientSignOut = vi.fn(async () => ({ error: null }));
    const adminSignOut = vi.fn(async () => ({ data: null, error: null }));
    const chain = { on: () => chain, subscribe: () => chain, unsubscribe: () => {} };
    const client = {
      // A retained member who already accepted the current terms: the web app
      // withholds every view from one who has not (BUG-UNIONGROUND-WEB-LEGAL-
      // REACCEPTANCE-NOT-BLOCKING-20261018), and these cases are about Campaigns.
      rpc: vi.fn(async (name) => (name === "get_my_legal_acceptance_state"
        ? { data: { versions: currentLegalVersions(), acceptedAt: null }, error: null }
        : { data: [], error: null })),
      auth: {
        getSession: async () => { await restore; return { data: { session }, error: null }; },
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        signOut: clientSignOut,
        admin: { signOut: adminSignOut },
        verifyOtp,
        // Staff accounts clear their second factor before a desk opens; the
        // persona and member cases leave this unset as before.
        mfa: mfa ? {
          listFactors: async () => ({ data: { all: [{ id: "proof-factor", factor_type: "totp", status: "verified" }], totp: [{ id: "proof-factor", factor_type: "totp", status: "verified" }] }, error: null }),
          getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2", nextLevel: "aal2" }, error: null }),
        } : {
          listFactors: async () => ({ data: { all: [], totp: [] }, error: null }),
          getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }),
        },
      },
      channel: () => chain,
      removeChannel() {},
    };
    vi.doMock("../src/lib/supabase.js", () => ({
      supabase: null, hasSupabaseConfig: false,
      sampleSupabase: client, hasSampleSupabaseConfig: true,
      appSupabase: client, hasAppBackend: true, appBackendKind: kind, appBackendIsSampleProject: kind === "sample",
      appAuthStorageKey: kind + "-auth-storage", appAuthStorageUnavailable: false,
      appAuthSessionIsClosed: () => false,
      authStorageAdapter: () => globalThis.localStorage,
      clearCapturedAppSessionLocally: vi.fn(async () => { throw new Error("The refusal must use the refusal-only clear"); }),
      clearRefusedAppSessionLocally: clearLocally,
      createCapturedAppSessionRpcClient: () => client,
      verifyCapturedAppSession: async () => ({ data: { user: session?.user ?? null }, error: null }),
    }));
    const { fallbackData } = await import("./fixtures/retired-pre-bot/src/data/fallback.js");
    // The real module, fully evaluated (fallback.js just imported it), so the
    // mock below never spreads a half-evaluated importOriginal() namespace.
    const actualMemberApi = await import("../src/lib/memberApi.js");
    const loadMemberApp = vi.fn(async (_client, user) => ({
      ...fallbackData,
      ...(configuration && { organizationConfiguration: configuration }),
      ...(events && { events }),
      ...(planItems && { planItems }),
      member: { ...fallbackData.member, ...member, id: user.id, email: user.email, chapterRoles: rolesForUser(user) },
      roles: rolesForUser(user),
    }));
    vi.doMock("../src/lib/memberApi.js", () => ({
      ...actualMemberApi, loadMemberApp,
      ...(stewardDesk && { loadStewardDesk: async () => stewardDesk }),
      ...(addMemberCaseFile && { addMemberCaseFile }),
      ...(markConversationRead && { markConversationRead }),
    }));
    const { App } = await import("../src/App.jsx");
    return { App, client, fetchMock, verifyOtp, loadMemberApp, clearLocally, clientSignOut, adminSignOut, forgetDepartedMemberDevice };
  }

  const practiceConfiguration = { switches: { "features.guidance_onboarding.feature_guides": true } };
  const practiceSearch = (lang, feature = "rights") => `?practice=member-${feature}&lang=${lang}`;
  const practiceMember = { organizationId: "practice-org", chapterId: "practice-chapter", membershipStatus: "active" };

  it.each([
    ["settings", "en", "Settings", "Where would you like to get branch updates? Choose a practice preference."],
    ["settings", "es", "Ajustes", "¿Dónde quieres recibir noticias de la campaña? Elige una preferencia de práctica."],
    ["pulse", "en", "Be heard", "Which update would you share with the branch?"],
    ["pulse", "es", "Hazte oír", "¿Qué información compartirías con la campaña?"],
    ["ballots", "en", "Voting", "Example ballot: Should the branch keep its current meeting schedule?"],
    ["ballots", "es", "Votaciones", "Votación de ejemplo: ¿Debería la campaña mantener su horario actual de reuniones?"],
  ])("uses the SAMPLE organization vocabulary in the %s practice exercise (%s)", async (feature, lang, title, prompt) => {
    vi.stubEnv("MODE", "production");
    const email = samplePersonaForHat("member").email;
    const sample = { user: { id: "exercise-vocabulary-sample", email }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, practiceSearch(lang, feature), async () => {
      const { App } = await bootSampleLiveApp(sample, Promise.resolve(), [], {
        member: practiceMember,
        configuration: { ...practiceConfiguration, labelOverrides: { "term.chapter": "branch" } },
        planItems: [],
      });
      const app = render(<App />);
      try {
        const exercise = within(await screen.findByRole("region", { name: title }));
        expect(exercise.getByText(prompt)).toBeVisible();
      } finally {
        app.unmount();
      }
    }, "/m", "https://unionground.invalid");
  });

  it.each([
    ["member-support", "en", "Worker support", "Post my question to everyone", "Open a private conversation with the committee member"],
    ["member-support", "es", "Apoyo para trabajadores", "Publicar mi pregunta para todo el mundo", "Abrir una conversación privada con tu miembro del comité"],
    ["pulse", "en", "Be heard", "Share a coworker’s private details", "Ask how the campaign handles a scheduling concern"],
    ["pulse", "es", "Hazte oír", "Compartir información privada de un compañero de trabajo", "Preguntar cómo aborda la campaña una inquietud sobre los horarios"],
    ["ballots", "en", "Voting", null, "Keep the demo schedule"],
    ["ballots", "es", "Votaciones", null, "Mantener el horario de la demostración"],
    ["settings", "en", "Settings", null, "By email"],
    ["settings", "es", "Ajustes", null, "Por correo electrónico"],
  ])("opens the %s exercise and keeps the answers in SAMPLE (%s)", async (feature, lang, title, tryAgain, correct) => {
    vi.stubEnv("MODE", "production");
    const sourceEmail = "member@work.example";
    const sampleEmail = samplePersonaForHat("member").email;
    const sample = { user: { id: "exercise-sample", email: sampleEmail }, access_token: tokenWithEmail(sampleEmail) };
    const search = practiceSearch(lang, feature);
    await withLocation(SAMPLE_HOST, search, async () => {
      const ballot = { id: "exercise-ballot", kind: "ballot", title: "Demo schedule ballot", options: [{ id: "keep", label: correct }, { id: "change", label: "Change" }] };
      const { App, client } = await bootSampleLiveApp(sample, Promise.resolve(), [], {
        member: practiceMember, configuration: practiceConfiguration, planItems: feature === "ballots" ? [ballot] : [],
      });
      const close = vi.spyOn(window, "close").mockImplementation(() => {});
      const completed = lang === "es" ? "Práctica completada. No se envió ni se guardó nada." : "Practice complete. Nothing was sent or saved.";
      try {
        const app = render(<App />);
        const exercise = within(await screen.findByRole("region", { name: title }));
        client.rpc.mockClear();
        if (tryAgain) {
          fireEvent.click(exercise.getByRole("button", { name: tryAgain }));
          expect(exercise.getByText(SPOKEN)).toHaveTextContent(lang === "es" ? "Prueba con otra opción." : "Try another choice.");
        }
        if (feature === "ballots") expect(exercise.getByText(/Demo schedule ballot/)).toBeVisible();
        fireEvent.click(exercise.getByRole("button", { name: correct }));
        expect(exercise.getByText(SPOKEN)).toHaveTextContent(completed);
        expect(client.rpc).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Salir de la práctica" : "Exit practice" }));
        expect(close).toHaveBeenCalledOnce();
        app.unmount();
        render(<App />);
        expect((await screen.findByRole("region", { name: title })).querySelector('[aria-live="polite"][aria-atomic="true"]')).toBeEmptyDOMElement();
      } finally {
        close.mockRestore();
      }
    }, "/m", "https://unionground.invalid");
  });

  it.each([
    ["en", "classic", "The shared demo account has already voted.", "Cast my vote"],
    ["es", "alt", "La cuenta compartida de la demostración ya votó.", "Emitir mi voto"],
  ])("names the shared demo account on an already-recorded ballot (%s, %s)", async (lang, shell, notice, cast) => {
    const email = samplePersonaForHat("member").email;
    const session = { user: { id: "recorded-ballot-member", email }, access_token: tokenWithEmail(email) };
    const planItems = [{ id: "recorded-ballot", kind: "ballot", title: "Campaign schedule vote", receiptCode: "SG-TEST-DEMO", options: [] }];
    localStorage.setItem("unionground-lang", lang);
    await withLocation(SAMPLE_HOST, `?shell=${shell}`, async () => {
      const { App } = await bootSampleLiveApp(session, Promise.resolve(), [], { planItems });
      render(<App />);
      expect(await screen.findByText(notice)).toBeVisible();
      expect(screen.queryByRole("button", { name: cast, exact: true })).not.toBeInTheDocument();
    }, "/m/voting");
  });

  it.each([
    ["demo", "The shared demo account has already voted."],
    ["ordinary", "Your vote is already recorded — votes are final and can't be changed."],
  ])("explains a stale open ballot after the server refuses a second vote for the %s account", async (account, notice) => {
    const email = account === "demo" ? samplePersonaForHat("member").email : "member.proof@loadtest.demo.example.com";
    const session = { user: { id: "stale-ballot-member", email }, access_token: tokenWithEmail(email) };
    const planItems = [{ id: "stale-ballot", kind: "ballot", title: "Campaign schedule vote", options: [{ id: "keep", label: "Keep the schedule" }] }];
    localStorage.setItem("unionground-lang", "en");
    await withLocation(SAMPLE_HOST, "?shell=alt", async () => {
      const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), [], { planItems });
      const read = client.rpc.getMockImplementation();
      client.rpc.mockImplementation((name, args) => name === "submit_ballot_vote"
        ? Promise.resolve({ data: null, error: { code: "22023", message: "your vote is already recorded" } })
        : read(name, args));
      render(<App />);
      const card = within(await screen.findByRole("article", { name: "Campaign schedule vote" }));
      fireEvent.click(card.getByRole("radio", { name: "Keep the schedule" }));
      fireEvent.click(card.getByRole("button", { name: "Review & submit" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Campaign schedule vote" }));
      expect(dialog.getByText("Your answer: Keep the schedule")).toBeInTheDocument();
      fireEvent.click(dialog.getByRole("button", { name: "Submit vote" }));
      expect(await dialog.findByRole("alert")).toHaveTextContent(notice);
      expect(dialog.queryByRole("radio")).not.toBeInTheDocument();
    }, "/m/voting");
  });

  const rsvpEvent = { id: "practice-rsvp-meeting", title: "Chapter safety meeting", eventKind: "meeting", startsAt: "2099-12-01T15:30:00Z", rsvpOpen: true };
  // The meeting in the Next up card has no list row (#12882):
  // an earlier meeting takes Next up, so the safety
  // meeting keeps the list row these RSVP checks use.
  const nextUpEvent = { id: "practice-next-up-meeting", title: "Stewards' huddle", eventKind: "meeting", startsAt: "2099-11-30T15:30:00Z", rsvpOpen: true };
  const rsvpEvents = [nextUpEvent, rsvpEvent];
  const rsvpPracticeCopy = [
    ["en", "Upcoming meetings", "RSVP", "Going ✓", "Your practice RSVP stays in this tab."],
    ["es", "Próximas reuniones", "Confirmar", "Asistiré ✓", "Tu respuesta de práctica queda en esta pestaña."],
  ];

  it.each(rsvpPracticeCopy)("keeps a shared demo RSVP in the visit (%s)", async (lang, list, rsvp, going, notice) => {
    const email = samplePersonaForHat("member").email;
    const session = { user: { id: "practice-rsvp-member", email }, access_token: tokenWithEmail(email) };
    localStorage.setItem("unionground-lang", lang);
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), [], { events: rsvpEvents });
      const { unmount } = render(<App />);
      const upcoming = within(await screen.findByRole("region", { name: list }));
      const choose = await upcoming.findByRole("button", { name: `${rsvp}: ${rsvpEvent.title}`, exact: true });
      await act(async () => { fireEvent.click(choose); });
      expect(client.rpc.mock.calls.filter(([name]) => name === "rsvp_to_event")).toEqual([]);
      expect(await upcoming.findByRole("button", { name: `${going}: ${rsvpEvent.title}`, pressed: true })).toBeVisible();
      expect((await screen.findByText(notice)).closest('[role="status"]')).toBeVisible();

      await act(async () => {
        window.history.pushState({}, "", "/m?shell=classic");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(screen.queryByRole("region", { name: list })).toBeNull();
      await act(async () => {
        window.history.pushState({}, "", "/m/events?shell=classic");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      const reopened = within(await screen.findByRole("region", { name: list }));
      const withdraw = await reopened.findByRole("button", { name: `${going}: ${rsvpEvent.title}`, pressed: true });
      await act(async () => { fireEvent.click(withdraw); });
      expect(await reopened.findByRole("button", { name: `${rsvp}: ${rsvpEvent.title}`, pressed: false })).toBeVisible();
      expect(client.rpc.mock.calls.filter(([name]) => name === "rsvp_to_event")).toEqual([]);

      fireEvent.click(reopened.getByRole("button", { name: `${rsvp}: ${rsvpEvent.title}`, pressed: false }));
      expect(await reopened.findByRole("button", { name: `${going}: ${rsvpEvent.title}`, pressed: true })).toBeVisible();
      unmount();
      render(<App />);
      const fresh = within(await screen.findByRole("region", { name: list }));
      expect(await fresh.findByRole("button", { name: `${rsvp}: ${rsvpEvent.title}`, pressed: false })).toBeVisible();
    }, "/m/events");
  });

  it.each([
    [PORTAL_HOST, "live", "member@work.example"],
    [SAMPLE_HOST, "sample", "member.proof@loadtest.demo.example.com"],
  ])("keeps the real RSVP writer for an ordinary account on %s", async (host, kind, email) => {
    vi.stubEnv("MODE", "production");
    const session = { user: { id: "ordinary-rsvp-member", email }, access_token: tokenWithEmail(email) };
    await withLocation(host, "?shell=classic", async () => {
      const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), [], { kind, events: rsvpEvents });
      render(<App />);
      const upcoming = within(await screen.findByRole("region", { name: "Upcoming meetings" }));
      fireEvent.click(await upcoming.findByRole("button", { name: `RSVP: ${rsvpEvent.title}`, exact: true }));
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("rsvp_to_event", { p_event_id: rsvpEvent.id, p_status: "going" }));
      expect(screen.queryByText(rsvpPracticeCopy[0][4])).toBeNull();
    }, "/m/events");
  });

  it.each([
    { lang: "en", picker: "Add a document", upload: "Upload", message: "Practice complete. The demo did not keep your file." },
    { lang: "es", picker: "Agregar un documento", upload: "Subir", message: "Práctica completada. La demostración no guardó tu archivo." },
    { lang: "en", picker: "Add a document", upload: "Upload", message: null },
  ])("handles case document confirmation on SAMPLE in $lang (practice message = $message)", async ({ lang, picker, upload, message }) => {
    vi.stubEnv("MODE", "production");
    localStorage.setItem("unionground-lang", lang);
    const email = message ? samplePersonaForHat("member").email : "member.proof@loadtest.demo.example.com";
    const session = { user: { id: "upload-member", email }, access_token: tokenWithEmail(email) };
    const addMemberCaseFile = vi.fn(async (_client, caseId, file) => ({ id: "stored-file", caseId, filename: file.name, sizeBytes: file.size }));
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App } = await bootSampleLiveApp(session, Promise.resolve(), [], {
        member: { ...practiceMember, language: lang }, addMemberCaseFile,
      });
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: /Supervisor meeting with no stated reason/i }));
      const dialog = within(await screen.findByRole("dialog"));
      fireEvent.click(dialog.getByRole("tab", { name: lang === "es" ? "Evidencia" : "Evidence" }));
      fireEvent.change(await dialog.findByLabelText(picker), {
        target: { files: [new File(["sample note"], "practice-note.txt", { type: "text/plain" })] },
      });
      const confirm = await dialog.findByRole("button", { name: upload });
      await waitFor(() => expect(confirm).not.toHaveAttribute("aria-disabled", "true"));
      fireEvent.click(confirm);
      if (message) {
        expect(await dialog.findByText(message)).toBeInTheDocument();
        expect(addMemberCaseFile).not.toHaveBeenCalled();
        expect(dialog.queryByText("practice-note.txt")).not.toBeInTheDocument();
      } else {
        await waitFor(() => expect(addMemberCaseFile).toHaveBeenCalledOnce());
      }
    }, "/m/cases", "https://unionground.invalid");
  });

  it.each([
    ["rights", "en", "classic", "Your guides", /^Organizing rights.*Practice in demo/i],
    ["events", "es", "alt", "Tus guías", /^Reuniones.*Practicar en la demo/i],
  ])("opens the %s guide in a practice tab from SAMPLE Home (%s/%s)", async (feature, lang, shell, heading, linkName) => {
    vi.stubEnv("MODE", "production");
    localStorage.setItem("unionground-lang", lang);
    const email = samplePersonaForHat("member").email;
    const sample = { user: { id: "sample-guide-source", email }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, `?shell=${shell}`, async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(sample, Promise.resolve(), [], {
        member: { ...practiceMember, language: lang }, configuration: practiceConfiguration,
      });
      render(<App />);
      const guides = within(await screen.findByRole("region", { name: heading }));
      const practice = guides.getByRole("link", { name: linkName });
      expect(practice).toHaveAttribute("href", `https://unionground.invalid/m/${feature}${practiceSearch(lang, feature)}`);
      expect(practice).toHaveAttribute("target", "_blank");
      expect(practice).toHaveAttribute("rel", "noopener noreferrer");
      const marks = readFeatureGuideMarks(sample.user.id);
      fireEvent.click(practice);
      expect(window.location.pathname).toBe("/m");
      expect(readFeatureGuideMarks(sample.user.id)).toEqual(marks);
      expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/demo-session")).toEqual([]);
      expect(client.auth.signOut).not.toHaveBeenCalled();
    }, "/m", "https://unionground.invalid");
  });

  it.each([
    ["rights", "en", "classic", "Organizing rights", /practice in demo.*opens in a new tab/i, "Exit practice", "Got it"],
    ["rights", "es", "alt", "Derechos de organización", /practicar en la demo.*abre en una pestaña nueva/i, "Salir de la práctica", "Entendido"],
    ["events", "en", "classic", "Meetings", /practice in demo.*opens in a new tab/i, "Exit practice", "Got it"],
    ["events", "es", "alt", "Reuniones", /practicar en la demo.*abre en una pestaña nueva/i, "Salir de la práctica", "Entendido"],
    ["messages", "en", "classic", "Messages", /practice in demo.*opens in a new tab/i, "Exit practice", "Got it", "Messages guide practice"],
    ["messages", "es", "alt", "Mensajes", /practicar en la demo.*abre en una pestaña nueva/i, "Salir de la práctica", "Entendido", "Práctica de la guía de mensajes"],
  ])("reopens the SAMPLE %s guide for practice (%s/%s)", async (feature, lang, shell, title, launch, exit, got, practiceLabel) => {
    vi.stubEnv("MODE", "production");
    const sourceEmail = "member@work.example";
    const sampleEmail = samplePersonaForHat("member").email;
    const sample = { user: { id: "sample-practice-member", email: sampleEmail }, access_token: tokenWithEmail(sampleEmail) };
    const path = `/m/${feature}`;
    localStorage.setItem("unionground-lang", lang === "es" ? "en" : "es");
    writeFeatureGuideMark(sample.user.id, "seen", feature);
    writeFeatureGuideMark(sample.user.id, "got", feature);
    writeFeatureGuideMark(sample.user.id, "acted", feature);
    await withLocation(SAMPLE_HOST, practiceSearch(lang, feature), async () => {
      const { App, fetchMock } = await bootSampleLiveApp(sample, Promise.resolve(), [], {
        member: practiceMember, configuration: practiceConfiguration,
      });
      const close = vi.spyOn(window, "close").mockImplementation(() => {});
      try {
        const app = render(<App />);
        const dismiss = await screen.findByRole("button", { name: got, exact: true }, { timeout: 4000 });
        const guide = dismiss.closest("[data-guide-surface]");
        expect(guide).toHaveAttribute("data-guide-surface", "feature-guide");
        expect(within(guide).getByRole("heading", { name: new RegExp(title, "i") })).toBeVisible();
        expect(within(guide).getAllByRole("button")).toHaveLength(2);
        expect(document.documentElement.lang).toBe(lang);
        expect(localStorage.getItem("unionground-lang")).toBe(lang === "es" ? "en" : "es");
        expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/demo-session")).toEqual([]);
        const practiceMarks = readFeatureGuideMarks(sample.user.id);
        fireEvent.click(dismiss);
        expect(guide).not.toBeInTheDocument();
        expect(readFeatureGuideMarks(sample.user.id)).toEqual(practiceMarks);
        fireEvent.click(screen.getByRole("button", { name: exit }));
        expect(close).toHaveBeenCalledOnce();
        expect(within(screen.getByRole("complementary", { name: practiceLabel ?? /guide practice|práctica de la guía/i })).getByRole("status").textContent).toMatch(/close this tab|cierra esta pestaña/i);
        expect(window.location.pathname).toBe(path);
        app.unmount();
      } finally {
        close.mockRestore();
      }
    }, path, "https://unionground.invalid");
  });

  function installDemoEntryMock(client, fetchMock, nextSession, starting = null) {
    let current = starting;
    let authChanged;
    client.auth.getSession = async () => ({ data: { session: current ?? null }, error: null });
    client.auth.onAuthStateChange = (callback) => {
      authChanged = callback;
      return { data: { subscription: { unsubscribe() {} } } };
    };
    client.auth.setSession = vi.fn(async () => {
      current = nextSession;
      authChanged("SIGNED_IN", nextSession);
      return { data: { session: nextSession }, error: null };
    });
    return {
      become(session, event = "SIGNED_IN") {
        current = session;
        authChanged(event, session);
      },
      answer: () => Response.json({ accessToken: nextSession.access_token, refreshToken: "test-refresh" }),
      mintCalls: () => fetchMock.mock.calls.filter(([url]) => String(url) === "/api/demo-session"),
    };
  }

  it.each([
    ["en", /Explore the demo.*no account needed/, /^Worker requests · Committee member practice$/, "Take worker requests and reply to them.", "Practice complete.", "Exit practice"],
    ["es", /Explora la demostración.*sin cuenta/, /^Solicitudes de trabajadores · Práctica de /, "Tomar solicitudes de trabajadores y responderlas.", "Práctica completada.", "Salir de la práctica"],
  ])("opens a staff exercise after explicit SAMPLE Member entry, without selecting a staff hat (%s)", async (lang, explore, title, answer, completed, exit) => {
    const email = samplePersonaForHat("member").email;
    const sample = { user: { id: "staff-practice-member", email }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, `?practice=staff-steward.casework&lang=${lang}`, async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(null, Promise.resolve(), [], { member: practiceMember, configuration: practiceConfiguration });
      const demo = installDemoEntryMock(client, fetchMock, sample);
      fetchMock.mockImplementation((url) => {
        if (String(url) !== "/api/demo-session") throw new Error("unexpected request");
        return Promise.resolve(demo.answer());
      });
      const { bootLanguage } = await import("../src/lib/bootLanguage.js");
      const { loadLanguage } = await import("../src/lib/i18n.js");
      await loadLanguage(bootLanguage());
      render(<App />);
      const entry = await screen.findByRole("button", { name: explore });
      expect(screen.queryByRole("region", { name: title })).not.toBeInTheDocument();
      expect(demo.mintCalls()).toHaveLength(0);
      fireEvent.click(entry);
      await waitFor(() => expect(client.auth.setSession).toHaveBeenCalledOnce());
      const exercise = within(await screen.findByRole("region", { name: title, exact: true }, { timeout: 4000 }));
      expect(demo.mintCalls()).toHaveLength(1);
      expect(JSON.parse(demo.mintCalls()[0][1].body)).toEqual({ hat: "member" });
      client.rpc.mockClear();
      fireEvent.click(exercise.getByRole("button", { name: answer }));
      expect(exercise.getByText(SPOKEN)).toHaveTextContent(completed);
      expect(screen.getByRole("button", { name: exit })).toBeVisible();
      expect(client.rpc).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe("/m");
    }, "/m", "https://unionground.invalid");
  });

  it("keeps the active SAMPLE staff account and refuses an ordinary SAMPLE account without signing it out", async () => {
    const route = "?practice=staff-steward.casework&lang=en";
    const staffEmail = samplePersonaForHat("steward").email;
    const ordinaryEmail = "member.proof@loadtest.demo.example.com";
    for (const [email, roles, expected] of [
      [staffEmail, ["steward"], /Worker requests · Committee member practice/],
      [ordinaryEmail, [], /This account can’t open demo practice/],
    ]) {
      const session = { user: { id: "practice-existing", email }, access_token: tokenWithEmail(email) };
      await withLocation(SAMPLE_HOST, route, async () => {
        const { App, client, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), roles, { member: practiceMember, configuration: practiceConfiguration });
        const app = render(<App />);
        expect(await screen.findByText(expected)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Switch to worker" })).not.toBeInTheDocument();
        expect(client.auth.signOut).not.toHaveBeenCalled();
        expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/demo-session")).toEqual([]);
        app.unmount();
      }, "/m", "https://unionground.invalid");
      vi.resetModules();
    }
  });

  // Ledger 1119: a SAMPLE organization account on the demo host routes by its
  // own held roles, and its worn hat is remembered for the tab as on the SaaS
  // origin. A reload of a shared staff tool (/m/tasks) must open it in that
  // remembered hat, not as the demo's default Steward hat, which the account
  // does not hold and which bounced the reload to Home. A hat another account
  // left in the tab is never worn, and a persona session keeps its persona's
  // hat.
  describe("reload of a shared staff tool on the demo host (ledger 1119)", () => {
    const orgAccount = { user: { id: "sample-org-advisor", email: "advisor.bot@loadtest.demo.example.com" }, access_token: tokenWithEmail("advisor.bot@loadtest.demo.example.com") };
    const tasksOpen = () => screen.getAllByRole("heading", { level: 1, name: "Tasks" })[0];
    afterEach(() => sessionStorage.removeItem("ug.actingHat"));

    it("reopens /m/tasks in an organization account's remembered hat", async () => {
      sessionStorage.setItem("ug.actingHat", JSON.stringify({ userId: orgAccount.user.id, hat: "advisor" }));
      await withLocation(SAMPLE_HOST, "", async () => {
        const { App, client, fetchMock } = await bootSampleLiveApp(orgAccount, Promise.resolve(), ["advisor"]);
        const app = render(<App />);
        await waitFor(() => expect(tasksOpen()).toBeVisible());
        expect(window.location.pathname).toMatch(/^\/m\/tasks(\/|$)/);
        expect(client.auth.signOut).not.toHaveBeenCalled();
        expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/demo-session")).toEqual([]);
        app.unmount();
      }, "/m/tasks", "https://demo.example.com");
    });

    it("never wears a hat another account left in the tab", async () => {
      sessionStorage.setItem("ug.actingHat", JSON.stringify({ userId: "another-account", hat: "advisor" }));
      await withLocation(SAMPLE_HOST, "", async () => {
        const { App } = await bootSampleLiveApp(orgAccount, Promise.resolve(), ["advisor"]);
        const app = render(<App />);
        await waitFor(() => expect(window.location.pathname).toBe("/m"));
        expect(screen.queryByRole("heading", { level: 1, name: "Tasks" })).not.toBeInTheDocument();
        app.unmount();
      }, "/m/tasks", "https://demo.example.com");
    });

    it("keeps a persona session in its persona's hat over a hat another account left", async () => {
      const persona = samplePersonaForHat("advisor");
      const session = { user: { id: "persona-advisor", email: persona.email }, access_token: tokenWithEmail(persona.email) };
      sessionStorage.setItem("ug.actingHat", JSON.stringify({ userId: orgAccount.user.id, hat: "coordinator" }));
      await withLocation(SAMPLE_HOST, "", async () => {
        const { App, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), ["advisor"]);
        const app = render(<App />);
        await waitFor(() => expect(tasksOpen()).toBeVisible());
        expect(window.location.pathname).toMatch(/^\/m\/tasks(\/|$)/);
        expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/demo-session")).toEqual([]);
        app.unmount();
      }, "/m/tasks", "https://demo.example.com");
    });
  });

  it.each([
    ["rights", "en", /Explore the demo.*no account needed/, "Exit practice", "Got it", /Organizing rights guide/],
    ["rights", "es", /Explora la demostración.*sin cuenta/, "Salir de la práctica", "Entendido", /guía Conoce tus derechos/],
    ["events", "en", /Explore the demo.*no account needed/, "Exit practice", "Got it", /Meetings guide/],
    ["events", "es", /Explora la demostración.*sin cuenta/, "Salir de la práctica", "Entendido", /guía Reuniones/],
    ["home", "en", /Explore the demo.*no account needed/, "Exit practice", "Got it", /Home guide/],
    ["home", "es", /Explora la demostración.*sin cuenta/, "Salir de la práctica", "Entendido", /guía Inicio/],
    ["messages", "en", /Explore the demo.*no account needed/, "Exit practice", "Got it", /Messages guide/],
    ["messages", "es", /Explora la demostración.*sin cuenta/, "Salir de la práctica", "Entendido", /guía Mensajes/],
  ])("waits for explicit SAMPLE entry and its verified Member data before starting %s (%s)", async (feature, lang, explore, exit, got, guidance) => {
    const persona = samplePersonaForHat("member");
    const sample = { user: { id: "practice-first", email: persona.email }, access_token: tokenWithEmail(persona.email) };
    const path = feature === "home" ? "/m" : `/m/${feature}`;
    localStorage.setItem("unionground-lang", lang === "es" ? "en" : "es");
    await withLocation(SAMPLE_HOST, practiceSearch(lang, feature), async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(null, Promise.resolve(), [], {
        member: practiceMember, configuration: practiceConfiguration, events: rsvpEvents,
      });
      const demo = installDemoEntryMock(client, fetchMock, sample);
      let complete;
      fetchMock.mockImplementation((url) => {
        if (String(url) !== "/api/demo-session") throw new Error("unexpected request");
        return new Promise((resolve) => { complete = resolve; });
      });
      // The browser entry point loads the URL's language before mounting App.
      const { bootLanguage } = await import("../src/lib/bootLanguage.js");
      const { loadLanguage } = await import("../src/lib/i18n.js");
      await loadLanguage(bootLanguage());
      render(<App />);
      const button = await screen.findByRole("button", { name: explore });
      expect(screen.getByRole("button", { name: exit })).toBeVisible();
      expect(within(screen.getByRole("complementary", { name: /guide practice|práctica de la guía/i })).getByText(guidance)).toBeVisible();
      expect(document.documentElement.lang).toBe(lang);
      expect(demo.mintCalls()).toEqual([]);
      expect(client.auth.setSession).not.toHaveBeenCalled();
      fireEvent.click(button);
      await waitFor(() => expect(demo.mintCalls()).toHaveLength(1));
      expect(JSON.parse(demo.mintCalls()[0][1].body)).toEqual({ hat: "member" });
      expect(screen.queryByRole("button", { name: got })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: exit })).toBeVisible();
      await act(async () => { complete(new Response(null, { status: 500 })); });
      expect(screen.getByRole("button", { name: exit })).toBeVisible();
      expect(client.auth.setSession).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: explore }));
      await waitFor(() => expect(demo.mintCalls()).toHaveLength(2));
      await act(async () => { complete(demo.answer()); });
      expect(await screen.findByRole("button", { name: got, exact: true })).toBeVisible();
      expect(client.auth.setSession).toHaveBeenCalledOnce();
      expect(window.location.pathname).toBe(path);
      expect(readFeatureGuideMarks(sample.user.id).reopen?.[feature]).toBeUndefined();

      if (feature === "events") {
        const [, list, rsvp, going, notice] = rsvpPracticeCopy.find(([locale]) => locale === lang);
        const upcoming = within(await screen.findByRole("region", { name: list }));
        fireEvent.click(await upcoming.findByRole("button", { name: `${rsvp}: ${rsvpEvent.title}`, exact: true }));
        expect(await upcoming.findByRole("button", { name: `${going}: ${rsvpEvent.title}`, pressed: true })).toBeVisible();
        expect((await screen.findByText(notice)).closest('[aria-live="polite"]')).toBeVisible();
        expect(client.rpc.mock.calls.filter(([name]) => name === "rsvp_to_event")).toEqual([]);
      }

      const organization = { user: { id: "practice-other", email: "someone@loadtest.demo.example.com" }, access_token: tokenWithEmail("someone@loadtest.demo.example.com") };
      await act(async () => { demo.become(organization); });
      expect(screen.queryByRole("button", { name: got, exact: true })).not.toBeInTheDocument();
      expect(await screen.findByRole("button", { name: exit })).toBeVisible();
      expect(readFeatureGuideMarks(organization.user.id).got?.[feature]).toBeUndefined();
      expect(demo.mintCalls()).toHaveLength(2);
    }, path, "https://unionground.invalid");
  });

  it.each([
    ["en", "classic", "Your guides", /^Home.*Practice in demo/i, "About Home", "See what's next", "Home guide practice", "Exit practice"],
    ["es", "alt", "Tus guías", /^Inicio.*Practicar en la demo/i, "Sobre Inicio", "Mira lo que sigue", "Práctica de la guía de inicio", "Salir de la práctica"],
  ])("repeats the Home exercise in %s/%s", async (lang, shell, guidesLabel, launch, title, start, practiceLabel, exit) => {
    vi.stubEnv("MODE", "production");
    const email = "guide-home@work.example";
    const search = practiceSearch(lang, "home");
    const sampleEmail = samplePersonaForHat("member").email;
    const sample = { user: { id: "home-practice-sample", email: sampleEmail }, access_token: tokenWithEmail(sampleEmail) };
    writeFeatureGuideMark(sample.user.id, "seen", "home");
    writeFeatureGuideMark(sample.user.id, "got", "home");
    writeFeatureGuideMark(sample.user.id, "acted", "home");
    await withLocation(SAMPLE_HOST, `${search}&shell=${shell}`, async () => {
      const { App, fetchMock } = await bootSampleLiveApp(sample, Promise.resolve(), [], {
        member: practiceMember, configuration: practiceConfiguration,
      });
      const close = vi.spyOn(window, "close").mockImplementation(() => {});
      try {
        const app = render(<App />);
        const guide = (await screen.findByRole("heading", { name: title })).closest("[data-guide-surface]");
        expect(guide.closest("main")).toHaveAttribute("data-view", "today");
        expect(screen.getAllByRole("heading", { name: title })).toHaveLength(1);
        const controls = screen.getByRole("complementary", { name: practiceLabel });
        fireEvent.click(within(guide).getByRole("button", { name: start }));
        expect(guide).not.toBeInTheDocument();
        expect(window.location.pathname).toBe("/m");
        expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/demo-session")).toEqual([]);
        fireEvent.click(within(controls).getByRole("button", { name: exit }));
        expect(close).toHaveBeenCalledOnce();
        app.unmount();
      } finally {
        close.mockRestore();
      }
    }, "/m", "https://unionground.invalid");
  });

  it("uses the existing Member switch only after the visitor chooses it", async () => {
    const member = samplePersonaForHat("member");
    const steward = samplePersonaForHat("steward");
    const next = { user: { id: "practice-member-switch", email: member.email }, access_token: tokenWithEmail(member.email) };
    const starting = { user: { id: "practice-steward", email: steward.email }, access_token: tokenWithEmail(steward.email) };
    await withLocation(SAMPLE_HOST, practiceSearch("en"), async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(starting, Promise.resolve(), [], {
        member: practiceMember, configuration: practiceConfiguration, rolesForUser: (user) => user.id === starting.user.id ? ["steward"] : [],
      });
      const demo = installDemoEntryMock(client, fetchMock, next, starting);
      fetchMock.mockImplementation(async (url) => {
        if (String(url) !== "/api/demo-session") throw new Error("unexpected request");
        return demo.answer();
      });
      render(<App />);
      const switchButton = await screen.findByRole("button", { name: "Switch to worker" });
      expect(screen.queryByRole("button", { name: "Got it", exact: true })).not.toBeInTheDocument();
      expect(demo.mintCalls()).toEqual([]);
      fireEvent.click(switchButton);
      expect(await screen.findByRole("button", { name: "Got it", exact: true })).toBeVisible();
      expect(client.auth.setSession).toHaveBeenCalledOnce();
      expect(window.location.pathname).toBe("/m/rights");
      expect(window.location.search).toContain("practice=member-rights");
    }, "/m/rights", "https://unionground.invalid");
  });

  it("offers sign-out without taking over an existing SAMPLE organization session", async () => {
    const email = "practice-org@loadtest.demo.example.com";
    const session = { user: { id: "practice-org-member", email }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, practiceSearch("en"), async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), [], {
        member: { ...practiceMember, language: "es" }, configuration: practiceConfiguration,
      });
      render(<App />);
      expect(await screen.findByText(/To practice, sign out of this account/)).toBeVisible();
      const controls = screen.getByRole("complementary", { name: "Rights guide practice" });
      expect(within(controls).getByRole("button", { name: "Sign out" })).toBeVisible();
      expect(controls).toHaveAttribute("lang", "en");
      expect(document.documentElement.lang).toBe("es");
      expect(screen.queryByRole("button", { name: "Got it", exact: true })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Switch to worker", exact: true })).not.toBeInTheDocument();
      expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/demo-session")).toEqual([]);
      expect(client.auth.signOut).not.toHaveBeenCalled();
      expect(readFeatureGuideMarks(session.user.id)).toEqual({ seen: {}, got: {}, reopen: {}, acted: {} });
    }, "/m/rights", "https://unionground.invalid");
  });

  // BUG-UG-DEMO-HOST-SIGNED-OUT-DEAD-END-20261106: a fresh visit is
  // presented with the sign-in screen for the fictional SAMPLE accounts, never
  // a retirement notice or a minted persona; its way back leads to the public
  // front door of the same site.
  it.each([
    ["test", "en", "Sign in to Union Ground"],
    ["production", "en", "Sign in to Union Ground"],
    ["test", "es", "Inicia sesión en Union Ground"],
    ["production", "es", "Inicia sesión en Union Ground"],
  ])("offers sign-in on a fresh SAMPLE visit in %s/%s without minting a persona", async (mode, locale, title) => {
    vi.stubEnv("MODE", mode);
    localStorage.setItem("unionground-lang", locale);
    await withLocation("localhost", "?demo=1", async () => {
      const { App, fetchMock, verifyOtp, loadMemberApp } = await bootSampleLiveApp();
      const { loadLanguage } = await import("../src/lib/i18n.js");
      await loadLanguage(locale);
      render(<App />);
      expect(await screen.findByRole("heading", { name: title, level: 1 })).toBeInTheDocument();
      expect(screen.queryByText(/retired|retirado/i)).toBeNull();
      expect(document.documentElement.lang).toBe(locale);
      expect(fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("demo-session"))).toEqual([]);
      expect(verifyOtp).not.toHaveBeenCalled();
      expect(loadMemberApp).not.toHaveBeenCalled();
      const assign = vi.fn();
      window.location.assign = assign;
      const back = document.querySelector(".sgauth-back");
      expect(back).not.toBeNull();
      fireEvent.click(back);
      expect(assign).toHaveBeenCalledWith("/");
      expect(screen.getByRole("heading", { name: title, level: 1 })).toBeInTheDocument();
    });
  });

  it.each([
    ["en", "Sign in to Union Ground", "Sign in | Union Ground"],
    ["es", "Inicia sesión en Union Ground", "Inicia sesión | Union Ground"],
  ])("names the signed-out member entry in the browser tab (%s)", async (locale, heading, title) => {
    vi.stubEnv("MODE", "production");
    localStorage.setItem("unionground-lang", locale);
    document.title = "stale";
    await withLocation(SAMPLE_HOST, "", async () => {
      const { App } = await bootSampleLiveApp();
      const { App: RoutedApp } = await import("../src/AppRouter.jsx");
      expect(RoutedApp).not.toBe(App);
      const { loadLanguage } = await import("../src/lib/i18n.js");
      await loadLanguage(locale);
      render(<RoutedApp />);
      expect(await screen.findByRole("heading", { name: heading, level: 1 })).toBeInTheDocument();
      await waitFor(() => expect(document.title).toBe(title));
      expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    }, "/m");
  });

  // UB-UG-DEMO-STRAIGHT-IN-ENTRY-RESTORED-20261107: the sign-in screen leads with a credentials-free entry
  // that mints the default hat's Tamarack persona session server-side.
  it.each([
    ["en", "Explore the demo\u00a0— no account needed"],
    ["es", "Explora la demostración\u00a0— sin cuenta"],
  ])("enters the SAMPLE demo with one action and no credentials (%s)", async (locale, label) => {
    localStorage.setItem("unionground-lang", locale);
    await withLocation(SAMPLE_HOST, "", async () => {
      const { App, client, fetchMock, verifyOtp, loadMemberApp } = await bootSampleLiveApp();
      const { loadLanguage } = await import("../src/lib/i18n.js");
      await loadLanguage(locale);
      fetchMock.mockImplementation(async () => new Response(JSON.stringify({ accessToken: "persona-access", refreshToken: "persona-refresh" }), { status: 200, headers: { "content-type": "application/json" } }));
      const setSession = vi.fn(async () => ({ data: {}, error: null }));
      client.auth.setSession = setSession;
      render(<App />);
      const entry = await screen.findByRole("button", { name: label });
      expect(screen.queryByRole("textbox", { name: /password/i })).toBeNull();
      expect(loadMemberApp).not.toHaveBeenCalled();
      fireEvent.click(entry);
      await waitFor(() => expect(setSession).toHaveBeenCalledWith({ access_token: "persona-access", refresh_token: "persona-refresh" }));
      expect(verifyOtp).not.toHaveBeenCalled();
      const mints = fetchMock.mock.calls.filter(([url]) => String(url).includes("demo-session"));
      expect(mints).toHaveLength(1);
      const [url, init] = mints[0];
      expect(String(url)).toBe("/api/demo-session");
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({ hat: "member" });
      expect(init.body).not.toMatch(/@|password/i);
    }, "/");
  });

  it.each([
    ["en", /Explore the demo/i, /switch role/i, "This network has reached the demo sign-in limit. Wait 15 minutes before trying again."],
    ["es", /Explora la demostración/i, /cambiar de rol/i, "Esta red alcanzó el límite de intentos de acceso a la demostración. Espera 15 minutos antes de volver a intentarlo."],
  ].flatMap((row) => ["entry", "switch"].map((action) => [action, ...row])))("explains a network limit without retrying %s (%s)", async (action, locale, entry, switcher, message) => {
    localStorage.setItem("unionground-lang", locale);
    const email = samplePersonaForHat("steward").email;
    const steward = { user: { id: "persona-steward", email }, access_token: tokenWithEmail(email) };
    const session = action === "switch" ? steward : null;
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), session ? ["steward"] : []);
      const { loadLanguage } = await import("../src/lib/i18n.js");
      await loadLanguage(locale);
      fetchMock.mockImplementation(async () => Response.json({ error: "try-later" }, { status: 429 }));
      client.auth.setSession = vi.fn();
      render(<App />);
      if (session) {
        await screen.findByTestId("campaigns-screen");
        fireEvent.change(screen.getByRole("combobox", { name: switcher }), { target: { value: "admin" } });
      } else {
        fireEvent.click(await screen.findByRole("button", { name: entry }));
      }
      expect(await screen.findByText(message)).toBeInTheDocument();
      if (session) expect(screen.getByRole("combobox", { name: switcher })).toHaveValue("steward");
      expect(fetchMock.mock.calls.filter(([url]) => url === "/api/demo-session")).toHaveLength(1);
      expect(client.auth.setSession).not.toHaveBeenCalled();
    }, session ? "/m/campaigns" : "/");
  });

  it("reports a failed demo entry on the sign-in screen without verifying anything", async () => {
    localStorage.setItem("unionground-lang", "en");
    await withLocation(SAMPLE_HOST, "", async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp();
      fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "persona-unavailable" }), { status: 503, headers: { "content-type": "application/json" } }));
      const setSession = vi.fn();
      client.auth.setSession = setSession;
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Explore the demo\u00a0— no account needed" }));
      expect(await screen.findByText("The demo could not start. Check your connection and try again.")).toBeInTheDocument();
      expect(setSession).not.toHaveBeenCalled();
      // One retry for the shared single-use link race, then the failure.
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("demo-session"))).toHaveLength(2);
      expect(screen.getByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
    }, "/");
  });

  it("keeps a mixed-case persona signed in when choosing its current hat again", async () => {
    const canonical = samplePersonaForHat("steward").email;
    const email = canonical[0].toUpperCase() + canonical.slice(1);
    const session = { user: { id: "persona-steward", email }, access_token: tokenWithEmail(canonical) };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), ["steward"]);
      render(<App />);
      await screen.findByTestId("campaigns-screen");
      const hats = screen.getByRole("combobox", { name: /switch role/i });
      expect(hats).toHaveValue("steward");
      await act(async () => { fireEvent.change(hats, { target: { value: "steward" } }); });
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("demo-session"))).toEqual([]);
      expect(window.location.pathname).toBe("/m/steward");
      expect(screen.getByRole("combobox", { name: /switch role/i })).toHaveValue("steward");
    }, "/m/campaigns");
  });

  it("reuses a mixed-case session already on the queued destination hat", async () => {
    const email = samplePersonaForHat("member").email;
    const member = { user: { id: "persona-member", email }, access_token: tokenWithEmail(email) };
    const stewardEmail = samplePersonaForHat("steward").email;
    const steward = { user: { id: "persona-steward", email: stewardEmail.toUpperCase() }, access_token: tokenWithEmail(stewardEmail) };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(member, Promise.resolve(), [], {
        rolesForUser: (user) => user.id === steward.user.id ? ["steward"] : [],
      });
      let authChanged;
      client.auth.onAuthStateChange = (callback) => {
        authChanged = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      };
      render(<App />);
      const hats = await screen.findByRole("combobox", { name: /switch role/i });
      // Shared storage has switched before this tab receives the auth event.
      client.auth.getSession = async () => ({ data: { session: steward }, error: null });
      await act(async () => { fireEvent.change(hats, { target: { value: "steward" } }); });
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("demo-session"))).toEqual([]);
      expect(screen.getByText("Opening the Committee view…")).toBeVisible();
      await act(async () => { authChanged("SIGNED_IN", steward); });
      await waitFor(() => expect(screen.queryByText("Opening the Committee view…")).not.toBeInTheDocument());
      expect(screen.getByRole("combobox", { name: /switch role/i })).toHaveValue("steward");
    }, "/m/messages");
  });

  it("switches a persona session to another seeded hat by minting that hat's persona", async () => {
    const steward = samplePersonaForHat("steward");
    const session = { user: { id: "persona-steward", email: steward.email }, access_token: tokenWithEmail(steward.email) };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), ["steward"]);
      let releaseMint;
      const mintHeld = new Promise((resolve) => { releaseMint = resolve; });
      fetchMock.mockImplementation(async () => {
        await mintHeld;
        return new Response(JSON.stringify({ accessToken: "admin-access", refreshToken: "admin-refresh" }), { status: 200, headers: { "content-type": "application/json" } });
      });
      const setSession = vi.fn(async () => ({ data: {}, error: null }));
      client.auth.setSession = setSession;
      render(<App />);
      await screen.findByTestId("campaigns-screen");
      const hats = screen.getByRole("combobox", { name: /switch role/i });
      expect([...hats.options].map((option) => option.value)).toEqual(["member", "organize", "steward", "coordinator", "advisor", "admin", "vp"]);
      fireEvent.change(hats, { target: { value: "admin" } });
      // UB-UG-DEMO-HAT-SWITCH-KEEPS-SWITCHER-IN-VIEW-20261107: while
      // the persona signs in, the wait names the hat being opened.
      expect(await screen.findByText("Opening the Admin view…")).toHaveAttribute("role", "status");
      expect(screen.queryByText("Loading Union Ground…")).toBeNull();
      releaseMint();
      await waitFor(() => expect(setSession).toHaveBeenCalledWith({ access_token: "admin-access", refresh_token: "admin-refresh" }));
      const mints = fetchMock.mock.calls.filter(([url]) => String(url).includes("demo-session"));
      expect(mints.map(([, init]) => JSON.parse(init.body))).toEqual([{ hat: "admin" }]);
    }, "/m/campaigns");
  });

  it.each([
    ["member", "steward", "/m/steward/messages", "/m/steward/messages"],
    ["member", "steward", "/m/admin", "/m/steward"],
    ["steward", "member", "/m/messages", "/m/messages"],
    ["steward", "member", "/m/steward/messages", "/m"],
  ])("checks history navigation from %s to %s at %s against the committed persona", async (fromHat, toHat, requestedPath, settledPath) => {
    const personaSession = (hat) => {
      const email = samplePersonaForHat(hat).email;
      return { user: { id: `history-${hat}`, email }, access_token: tokenWithEmail(email) };
    };
    const from = personaSession(fromHat);
    const to = personaSession(toHat);
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client, fetchMock, loadMemberApp } = await bootSampleLiveApp(from, Promise.resolve(), [], {
        rolesForUser: (user) => user.id === "history-steward" ? ["steward"] : [],
      });
      let releaseMint;
      const mintHeld = new Promise((resolve) => { releaseMint = resolve; });
      fetchMock.mockImplementation(async () => {
        await mintHeld;
        return Response.json({ accessToken: to.access_token, refreshToken: "test-refresh" });
      });
      let releaseRoles;
      const rolesHeld = new Promise((resolve) => { releaseRoles = resolve; });
      const originalLoad = loadMemberApp.getMockImplementation();
      loadMemberApp.mockImplementation(async (...args) => {
        if (args[1].id === to.user.id) await rolesHeld;
        return originalLoad(...args);
      });
      let signedIn = from;
      let authChanged;
      client.auth.getSession = async () => ({ data: { session: signedIn }, error: null });
      client.auth.onAuthStateChange = (callback) => {
        authChanged = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      };
      client.auth.setSession = async () => {
        signedIn = to;
        authChanged("SIGNED_IN", to);
        return { data: { session: to }, error: null };
      };
      render(<App />);
      const hats = await screen.findByRole("combobox", { name: /switch role/i });
      fireEvent.change(hats, { target: { value: toHat } });
      const opening = `Opening the ${toHat === "steward" ? "Committee" : "Worker"} view…`;
      expect(await screen.findByText(opening)).toBeVisible();
      // A history traversal while minting still has the departed persona's
      // known roles. It must retain the requested URL behind the loading gate.
      act(() => {
        window.history.pushState({}, "", `${requestedPath}?shell=classic`);
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(window.location.pathname).toBe(requestedPath);
      await act(async () => { releaseMint(); });
      await waitFor(() => expect(loadMemberApp).toHaveBeenCalledWith(expect.anything(), to.user, expect.anything()));
      expect(screen.getByText(opening)).toBeVisible();
      expect(window.location.pathname).toBe(requestedPath);
      await act(async () => { releaseRoles(); });
      await waitFor(() => {
        expect(screen.queryByText(opening)).not.toBeInTheDocument();
        expect(window.location.pathname).toBe(settledPath);
      });
      expect(screen.getByRole("combobox", { name: /switch role/i })).toHaveValue(toHat);
      if (requestedPath !== settledPath) {
        const refusal = await screen.findByText(new RegExp(`Your ${toHat === "steward" ? "Committee" : "Worker"} role cannot open that page\\. Opening .+ instead\\.`));
        expect(refusal).toBeVisible();
        expect(refusal.closest('[role="status"]')).toBeInTheDocument();
      }
    }, fromHat === "member" ? "/m/messages" : "/m/campaigns");
  });

  // #7375: a hat switch the unsaved-work guard cancels
  // changes nothing: no persona sign-in, no loading gate, the same hat.
  it("leaves the persona, the hat and the screen alone when unsaved work cancels a hat switch", async () => {
    const steward = samplePersonaForHat("steward");
    const session = { user: { id: "persona-steward", email: steward.email }, access_token: tokenWithEmail(steward.email) };
    const cancel = (event) => event.preventDefault();
    window.addEventListener("sg:before-navigate", cancel);
    try {
      await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
        const { App, client, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), ["steward"]);
        const setSession = vi.fn(async () => ({ data: {}, error: null }));
        client.auth.setSession = setSession;
        render(<App />);
        await screen.findByTestId("campaigns-screen");
        const hats = screen.getByRole("combobox", { name: /switch role/i });
        const before = hats.value;
        fireEvent.change(hats, { target: { value: "member" } });
        await act(async () => { await Promise.resolve(); });
        expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("demo-session"))).toEqual([]);
        expect(setSession).not.toHaveBeenCalled();
        expect(screen.getByTestId("campaigns-screen")).toBeInTheDocument();
        expect(screen.getByRole("combobox", { name: /switch role/i }).value).toBe(before);
        expect(window.location.pathname).toBe("/m/campaigns");
      }, "/m/campaigns");
    } finally {
      window.removeEventListener("sg:before-navigate", cancel);
    }
  });

  // A hat switch in flight is fenced to the persona
  // lineage; a newer non-persona sign-in (another tab) is never overwritten,
  // and the switch's own loading gate comes down.
  it("never adopts an in-flight hat switch over a newer non-persona sign-in", async () => {
    const steward = samplePersonaForHat("steward");
    const session = { user: { id: "persona-steward", email: steward.email }, access_token: tokenWithEmail(steward.email) };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), ["steward"]);
      let release;
      fetchMock.mockImplementation((url) => (String(url).includes("demo-session")
        ? new Promise((resolve) => { release = () => resolve(new Response(JSON.stringify({ accessToken: "admin-access", refreshToken: "admin-refresh" }), { status: 200, headers: { "content-type": "application/json" } })); })
        : Promise.reject(new Error("unexpected request"))));
      let authChanged;
      client.auth.onAuthStateChange = (callback) => { authChanged = callback; return { data: { subscription: { unsubscribe() {} } } }; };
      const setSession = vi.fn(async () => ({ data: {}, error: null }));
      client.auth.setSession = setSession;
      render(<App />);
      await screen.findByTestId("campaigns-screen");
      fireEvent.change(screen.getByRole("combobox", { name: /switch role/i }), { target: { value: "admin" } });
      await waitFor(() => expect(release).toEqual(expect.any(Function)));
      const account = { user: { id: "org-account", email: "kayla.doyle@loadtest.demo.example.com" }, access_token: tokenWithEmail("kayla.doyle@loadtest.demo.example.com") };
      await act(async () => { authChanged("SIGNED_IN", account); });
      await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(setSession).not.toHaveBeenCalled();
      expect(screen.queryByText("Could not switch roles. Try again.")).toBeNull();
    }, "/m/campaigns");
  });

  // A sign-in that completes while the demo entry is in
  // flight wins; the late persona session is never adopted over it.
  it("never adopts a late demo session over a sign-in that completed meanwhile", async () => {
    localStorage.setItem("unionground-lang", "en");
    await withLocation(SAMPLE_HOST, "", async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp();
      let release;
      fetchMock.mockImplementation((url) => (String(url).includes("demo-session")
        ? new Promise((resolve) => { release = () => resolve(new Response(JSON.stringify({ accessToken: "late-access", refreshToken: "late-refresh" }), { status: 200, headers: { "content-type": "application/json" } })); })
        : Promise.reject(new Error("unexpected request"))));
      let authChanged;
      client.auth.onAuthStateChange = (callback) => { authChanged = callback; return { data: { subscription: { unsubscribe() {} } } }; };
      const setSession = vi.fn(async () => ({ data: {}, error: null }));
      client.auth.setSession = setSession;
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Explore the demo\u00a0— no account needed" }));
      await waitFor(() => expect(release).toEqual(expect.any(Function)));
      const account = { user: { id: "org-account", email: "kayla.doyle@loadtest.demo.example.com" }, access_token: tokenWithEmail("kayla.doyle@loadtest.demo.example.com") };
      await act(async () => { authChanged("SIGNED_IN", account); });
      await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(setSession).not.toHaveBeenCalled();
    }, "/");
  });

  it("loads an existing authenticated SAMPLE account through its real client", async () => {
    const session = { user: { id: "invited-member", email: "invited@example.com" }, access_token: "test-session" };
    await withLocation("localhost", "?demo=1", async () => {
      const { App, fetchMock, verifyOtp, loadMemberApp } = await bootSampleLiveApp(session);
      render(<App />);
      await waitFor(() => expect(loadMemberApp).toHaveBeenCalledWith(
        expect.objectContaining({ rpc: expect.any(Function) }), session.user, expect.anything(),
      ));
      expect(screen.queryByRole("heading", { name: "Sign in to Union Ground" })).not.toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(verifyOtp).not.toHaveBeenCalled();
    });
  });

  // The organizing edition offers no worker PIN or PIN step-up. Both
  // kinds of email-link session still load their own account.
  it.each([
    ["a seeded persona", "persona-member", () => samplePersonaForHat("member").email],
    ["a SAMPLE organization account", "org-account", () => "kayla.doyle@loadtest.demo.example.com"],
  ])("loads %s without consulting a retired PIN restriction", async (_label, id, email) => {
    localStorage.setItem("unionground-lang", "en");
    const address = email();
    const payload = Buffer.from(JSON.stringify({ email: address, session_id: "11111111-1111-4111-8111-111111111111", amr: [{ method: "magiclink", timestamp: 1 }] })).toString("base64url");
    const session = { user: { id, email: address }, access_token: `header.${payload}.signature` };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client, loadMemberApp } = await bootSampleLiveApp(session);
      const answer = client.rpc.getMockImplementation();
      client.rpc.mockImplementation(async (name, ...rest) => (name === "get_my_session_restriction"
        ? { data: null, error: { message: "canceling statement due to statement timeout" } }
        : answer(name, ...rest)));
      const { container } = render(<App />);
      await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
      await waitFor(() => expect(container.querySelector(".app-column, .ug-wrap, main")).not.toBeNull());
      expect(client.rpc).not.toHaveBeenCalledWith("get_my_session_restriction");
      expect(container.querySelector(".step-up-banner")).toBeNull();
    });
  });

  // BUG-UG-REMOVE-RETIRED-PREVIEW-INVITATION-20261020: on the retired
  // preview host a restored session that is not a seeded persona never loads
  // its account; restoration is still awaited without announcing retirement
  // early, and the retirement screen follows with nothing fetched.
  it("refuses a restored non-persona session on the retired preview host after restoration settles", async () => {
    const session = { user: { id: "retained-member", email: "retained@example.com" }, access_token: "test-session" };
    let finishRestore;
    const restore = new Promise((resolve) => { finishRestore = resolve; });
    await withLocation(SAMPLE_HOST, "?demo=1", async () => {
      const { App, client, loadMemberApp, fetchMock, clearLocally, clientSignOut, adminSignOut, forgetDepartedMemberDevice } = await bootSampleLiveApp(session, restore);
      render(<App />);
      await act(async () => {});
      expect(screen.queryByRole("heading", { name: "Sign in to Union Ground" })).toBeNull();
      expect(loadMemberApp).not.toHaveBeenCalled();
      await act(async () => finishRestore());
      expect(await screen.findByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
      expect(loadMemberApp).not.toHaveBeenCalled();
      // The sign-in screen's own two capability reads (GET, same origin, no session) are the only requests.
      expect(fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url !== "/api/auth-pin-signin" && url !== "/api/auth-signin-options?client=web")).toEqual([]);
      // Fail closed: the session is retired the way a sign-out retires one.
      // Its push association is torn down on the server through a client that
      // carries its own bearer, its own token is revoked, it is cleared from
      // this browser by lineage, never published, and the departed account's
      // device residue is swept, lineage-aware. The mutable client sign-out,
      // which reads whatever session occupies storage by then, is never used.
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("prepare_my_signout", { p_scope: "local", p_expected_user_id: "retained-member" }));
      await waitFor(() => expect(adminSignOut).toHaveBeenCalledWith("test-session", "local"));
      await waitFor(() => expect(clearLocally).toHaveBeenCalledWith(session, { explicitSignOut: true }));
      await waitFor(() => expect(forgetDepartedMemberDevice).toHaveBeenCalledWith(
        expect.anything(), "retained-member", expect.objectContaining({ readActiveSessionLineage: expect.any(Function) }),
      ));
      expect(clientSignOut).not.toHaveBeenCalled();
    });
  });

  it("still refuses and settles when clearing the refused session throws synchronously", async () => {
    const session = { user: { id: "retained-member", email: "retained@example.com" }, access_token: "test-session" };
    await withLocation(SAMPLE_HOST, "?demo=1", async () => {
      const { App, loadMemberApp, clearLocally, forgetDepartedMemberDevice } = await bootSampleLiveApp(session, Promise.resolve(), [], { clearThrows: true });
      render(<App />);
      expect(await screen.findByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
      await waitFor(() => expect(clearLocally).toHaveBeenCalledOnce());
      expect(loadMemberApp).not.toHaveBeenCalled();
      await waitFor(() => expect(forgetDepartedMemberDevice).toHaveBeenCalled());
    });
  });

  it("yields no persona session from a hand-set dummy token beside a persona email on the production unionground.invalid origin", async () => {
    // Storage alone must never mint a persona session: the token carries no
    // readable email claim, so the stored persona email does not count.
    const persona = samplePersonas()[0];
    const session = { user: { id: "persona-member", email: persona.email }, access_token: "hand-set-dummy-token" };
    await withLocation(SAMPLE_HOST, "", async () => {
      const { App, loadMemberApp, fetchMock, clearLocally, clientSignOut, adminSignOut } = await bootSampleLiveApp(session);
      render(<App />);
      expect(await screen.findByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
      expect(loadMemberApp).not.toHaveBeenCalled();
      // The sign-in screen's own two capability reads (GET, same origin, no session) are the only requests.
      expect(fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url !== "/api/auth-pin-signin" && url !== "/api/auth-signin-options?client=web")).toEqual([]);
      await waitFor(() => expect(clearLocally).toHaveBeenCalledWith(session, { explicitSignOut: true }));
      await waitFor(() => expect(adminSignOut).toHaveBeenCalledWith("hand-set-dummy-token", "local"));
      expect(clientSignOut).not.toHaveBeenCalled();
      // With no Apple or Google on SAMPLE the email form shows directly
      // (BUG-UG-SAMPLE-SIGNIN-LONE-OTHER-OPTIONS-20261106); the
      // stored persona email never pre-fills it. The card reveals the form one
      // commit after the heading (the provider count arrives from an effect,
      // outside act here), so wait for it
      // (TEST-UG-SAMPLE-PARITY-SIGNIN-FORM-LOOKUP-RACES-SECOND-COMMIT-20261108).
      expect(await screen.findByLabelText(/email/i)).toHaveValue("");
    });
  });

  it("leaves a persona session another tab signed in meanwhile untouched while refusing the restored one", async () => {
    // Two tabs: this one restored non-persona session A; before A's retirement
    // ran, another tab persisted allowed persona session B in the shared slot.
    // The lineage compare-and-swap reports the other occupant, so B's storage
    // entry survives, only A's own token is revoked, and the mutable client
    // sign-out (which would have read and revoked B) is never called.
    const refused = { user: { id: "retained-member", email: "retained@example.com" }, access_token: "session-a-token" };
    const replacement = JSON.stringify({ access_token: tokenWithEmail(samplePersonas()[0].email), user: { id: "persona-member" } });
    await withLocation(SAMPLE_HOST, "?demo=1", async () => {
      localStorage.setItem("sample-auth-storage", replacement);
      try {
        const { App, loadMemberApp, clearLocally, clientSignOut, adminSignOut, forgetDepartedMemberDevice } = await bootSampleLiveApp(refused, Promise.resolve(), [], { clearResult: false });
        render(<App />);
        expect(await screen.findByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
        await waitFor(() => expect(clearLocally).toHaveBeenCalledWith(refused, { explicitSignOut: true }));
        await waitFor(() => expect(forgetDepartedMemberDevice).toHaveBeenCalled());
        expect(adminSignOut).toHaveBeenCalledTimes(1);
        expect(adminSignOut).toHaveBeenCalledWith("session-a-token", "local");
        expect(clientSignOut).not.toHaveBeenCalled();
        expect(localStorage.getItem("sample-auth-storage")).toBe(replacement);
        expect(loadMemberApp).not.toHaveBeenCalled();
      } finally {
        localStorage.removeItem("sample-auth-storage");
      }
    });
  });

  it("refuses a stored persona email whose access token names another account", async () => {
    const persona = samplePersonas()[0];
    const session = { user: { id: "persona-member", email: persona.email }, access_token: tokenWithEmail("retained@example.com") };
    await withLocation(SAMPLE_HOST, "?demo=1", async () => {
      const { App, loadMemberApp, clearLocally } = await bootSampleLiveApp(session);
      render(<App />);
      expect(await screen.findByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
      expect(loadMemberApp).not.toHaveBeenCalled();
      expect(clearLocally).toHaveBeenCalledWith(session, { explicitSignOut: true });
    });
  });

  it("still loads a restored seeded persona on the retired preview host", async () => {
    const persona = samplePersonas()[0];
    const session = { user: { id: "persona-member", email: persona.email }, access_token: tokenWithEmail(persona.email) };
    await withLocation(SAMPLE_HOST, "?demo=1", async () => {
      const { App, loadMemberApp, clearLocally, clientSignOut } = await bootSampleLiveApp(session);
      render(<App />);
      await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
      expect(screen.queryByRole("heading", { name: "Sign in to Union Ground" })).not.toBeInTheDocument();
      expect(clearLocally).not.toHaveBeenCalled();
      expect(clientSignOut).not.toHaveBeenCalled();
    });
  });

  // #15436: admission compares the stored email lowercased with the token's
  // claim, so a restored persona whose stored email differs only in letter
  // case is admitted. It must also be the shared persona: the account-level
  // controls (password, two-step, passkey, other sessions) stay closed, and
  // the calendar feed is practice only. An ordinary SAMPLE account keeps them.
  it.each([
    ["the canonical spelling", (email) => email, true],
    ["an upper-case stored spelling", (email) => email.toUpperCase(), true],
    ["a mixed-case stored spelling", (email) => email.replace(/^./u, (first) => first.toUpperCase()), true],
    ["an ordinary SAMPLE account", () => "Member.Proof@loadtest.demo.example.com", false],
  ])("keeps the shared account controls closed for %s", async (_spelling, spell, shared) => {
    localStorage.setItem("unionground-lang", "en");
    const canonical = samplePersonaForHat("member").email;
    const stored = spell(canonical);
    const session = { user: { id: "persona-case-member", email: stored }, access_token: tokenWithEmail(stored.toLowerCase()) };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, loadMemberApp, clearLocally, fetchMock } = await bootSampleLiveApp(session);
      render(<App />);
      await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
      // A shared persona may land on Security or on the Settings hub; either
      // way the page has settled once one of them is drawn.
      await waitFor(() => expect(screen.queryAllByRole("heading", { name: /^(Security|Settings)$/u }).length).toBeGreaterThan(0), { timeout: 15000 });
      expect(clearLocally).not.toHaveBeenCalled();
      if (shared) {
        // The shared persona's settings make no network call of their own.
        await waitFor(() => expect(document.querySelector('input[name="currentPassword"], input[name="password"]')).toBeNull());
        expect(fetchMock).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(document.querySelector('input[name="password"]')).not.toBeNull());
      }
    }, "/m/settings/security");
  }, 30000);

  // #9776 (demo walk of Nov 24, 2026): the shared Steward demo account had
  // Espanol saved, so every English visitor who switched to it got the whole
  // site in Spanish. A shared demo person shows the visitor's own language,
  // and a language change there stays on the device instead of being saved
  // on the shared account for the next visitor.
  it("shows a shared demo person in the visitor's language and keeps a change on the device", async () => {
    const steward = samplePersonaForHat("steward");
    const session = { user: { id: "persona-steward", email: steward.email }, access_token: tokenWithEmail(steward.email) };
    localStorage.setItem("unionground-lang", "en");
    const restore = stubDesktop(true);
    try {
      await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
        const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), ["steward"], { member: { language: "es" } });
        render(<App />);
        const english = await screen.findByRole("switch", { name: "Español" }, { timeout: 10000 });
        expect(english).toHaveAttribute("aria-checked", "false");
        expect(screen.getAllByRole("heading", { name: "Language" }).length).toBeGreaterThan(0);
        // #12886: the hat bar carries no banner sentence; its Guide follows the language.
        expect(document.querySelector(".demo-bar")).toHaveTextContent("Guide");
        expect(document.querySelector(".demo-bar").textContent).not.toMatch(/exploring a fictional campaign/u);
        fireEvent.click(english);
        await waitFor(() => expect(screen.getByRole("switch", { name: "Español" })).toHaveAttribute("aria-checked", "true"));
        await waitFor(() => expect(screen.getAllByRole("heading", { name: "Idioma" }).length).toBeGreaterThan(0));
        expect(document.querySelector(".demo-bar")).toHaveTextContent("Guía");
        expect(document.querySelector(".demo-bar").textContent).not.toMatch(/explorando una campaña ficticia/u);
        expect(localStorage.getItem("unionground-lang")).toBe("es");
        expect(screen.getByText("Idioma actualizado").closest('[role="status"]')).not.toBeNull();

        fireEvent.click(screen.getByRole("switch", { name: "Español" }));
        await screen.findByRole("heading", { level: 1, name: "Language" });
        expect(screen.getByText("Language updated").closest('[role="status"]')).not.toBeNull();
        expect(localStorage.getItem("unionground-lang")).toBe("en");
        expect(client.rpc.mock.calls.map(([name]) => name)).not.toContain("update_my_member_profile");
      }, "/m/settings/language");
    } finally {
      restore();
    }
  });

  //, the other side: a fictional SAMPLE organization account on the
  // demo host is its own person, so its saved language shows and its
  // language change is saved on its profile, as on the product site.
  it("keeps a SAMPLE organization account on its own saved language and saves its change", async () => {
    const email = "kayla.doyle@loadtest.demo.example.com";
    const session = { user: { id: "tamarack-member", email }, access_token: tokenWithEmail(email) };
    localStorage.setItem("unionground-lang", "en");
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), [], { member: { language: "es", fullName: "Kayla Doyle", initials: "KD" } });
      render(<App />);
      const spanish = await screen.findByRole("switch", { name: "Español" }, { timeout: 10000 });
      expect(spanish).toHaveAttribute("aria-checked", "true");
      fireEvent.click(spanish);
      await waitFor(() => expect(client.rpc.mock.calls.map(([name]) => name)).toContain("update_my_member_profile"));
      const save = client.rpc.mock.calls.find(([name]) => name === "update_my_member_profile");
      expect(save[1]).toMatchObject({ p_fields: { language: "en" } });
      expect(localStorage.getItem("unionground-lang")).toBe("en");
    }, "/m/settings/language");
  });

  const practiceMessageEn = "Your practice message appears only in this tab.";
  const practiceDirectSendCopy = [
    ["en", "Write a message…", "Send", practiceMessageEn],
    ["es", "Escribe un mensaje…", "Enviar", "Tu mensaje de práctica solo aparece en esta pestaña."],
  ];

  async function openPracticeDirectConversation(lang, composer, markConversationRead) {
    localStorage.setItem("unionground-lang", lang);
    const email = samplePersonaForHat("member").email;
    const session = { user: { id: "practice-message-member", email }, access_token: tokenWithEmail(email) };
    const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), [], { markConversationRead });
    const originalRpc = client.rpc.getMockImplementation();
    client.rpc.mockImplementation((name, args) => {
      if (name === "get_member_message_actions") return Promise.resolve({ data: { reactions: [] }, error: null });
      if (name === "send_member_message") return Promise.resolve({ data: { messageId: "fixture-stored-message" }, error: null });
      return originalRpc(name, args);
    });
    render(<App />);
    fireEvent.click((await screen.findAllByText(/Write down what they asked/))[0]);
    return { client, input: await screen.findByLabelText(composer) };
  }

  it.each(practiceDirectSendCopy)("keeps a shared demo member's direct send in the current visit (%s)", async (lang, composer, send, practiceNotice) => {
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { client, input } = await openPracticeDirectConversation(lang, composer);
      fireEvent.change(input, { target: { value: "Fixture practice reply" } });
      fireEvent.click(screen.getByRole("button", { name: send, exact: true }));
      expect(await screen.findByText("Fixture practice reply")).toBeVisible();
      expect(input).toHaveValue("");
      expect(client.rpc.mock.calls.filter(([name]) => name === "send_member_message")).toEqual([]);
      await waitFor(() => expect(screen.getAllByText(practiceNotice)[0]).toBeVisible());
    }, "/m/messages");
  });

  // #16739: the post is in no read of the channel, so the visit holds it.
  it.each([["en", practiceMessageEn], ["es", practiceDirectSendCopy[1][3]]])("keeps a practice post in a channel topic that is closed and opened again (%s)", async (lang, notice) => {
    localStorage.setItem("unionground-lang", lang);
    const { catalogue } = await import("../src/lib/i18n.js");
    const email = samplePersonaForHat("member").email;
    const session = { user: { id: "practice-topic-member", email }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client } = await bootSampleLiveApp(session);
      const originalRpc = client.rpc.getMockImplementation();
      client.rpc.mockImplementation((name, args) => (name === "get_member_message_actions"
        ? Promise.resolve({ data: { reactions: [] }, error: null }) : originalRpc(name, args)));
      render(<App />);
      const topic = () => screen.findByRole("button", { name: /Overtime scheduling and notice/ });
      fireEvent.click(await topic());
      const box = () => within(screen.getByRole("dialog")).getByRole("textbox", { name: catalogue[lang]["hub.reply"] });
      await waitFor(() => expect(box()).toBeVisible());
      fireEvent.change(box(), { target: { value: "Fixture practice post" } });
      fireEvent.submit(box().closest("form"));
      expect(await screen.findByText("Fixture practice post")).toBeVisible();
      await waitFor(() => expect(screen.getAllByText(notice)[0]).toBeVisible());
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: catalogue[lang]["dialogs.close"] }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(await topic());
      expect(await screen.findByText("Fixture practice post")).toBeVisible();
    }, "/m/organize/organize");
  });

  it.each(practiceDirectSendCopy)("keeps the practice send confirmation after an earlier read settles (%s)", async (lang, composer, send, practiceNotice) => {
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      let finishRead;
      const pendingRead = new Promise((resolve) => { finishRead = resolve; });
      const markConversationRead = vi.fn(() => pendingRead);
      const { input } = await openPracticeDirectConversation(lang, composer, markConversationRead);
      await waitFor(() => expect(markConversationRead).toHaveBeenCalledOnce());
      // Keep the toast clock still while the earlier read is released.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        fireEvent.change(input, { target: { value: "Fixture practice reply" } });
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: send, exact: true })); });
        expect(screen.getByText(practiceNotice)).toBeVisible();
        await act(async () => { finishRead(); });
        expect(screen.getByText(practiceNotice)).toBeVisible();
      } finally {
        vi.useRealTimers();
      }
    }, "/m/messages");
  });

  // #15378: keep the real App action, session binding, form and member API.
  // The transport records the old three-column insert and feeds it back on refresh.
  async function openMemberVoice(email, kind, claimedEmail = email) {
    const session = { user: { id: "fictional-reporter", email }, access_token: tokenWithEmail(claimedEmail) };
    const { App, client, fetchMock, loadMemberApp } = await bootSampleLiveApp(session, Promise.resolve(), [], { kind, member: practiceMember });
    const visit = installDemoEntryMock(client, fetchMock, session, session);
    const saved = [];
    const load = loadMemberApp.getMockImplementation();
    loadMemberApp.mockImplementation(async (...args) => {
      const data = await load(...args);
      return { ...data, product: { ...data.product, intake: [...saved, ...data.product.intake] } };
    });
    const insert = vi.fn((row) => {
      const report = { ...row, id: "fictional-report", status: "new", created_at: "2026-12-01T16:00:00Z" };
      saved.push(report);
      return { select: () => ({ single: async () => ({ data: report, error: null }) }) };
    });
    // #13905: App feedback is off, so its topic goes to the chapter. The live
    // site answers as a database that does not have the function yet.
    const rpc = client.rpc.getMockImplementation();
    client.rpc.mockImplementation((name, args) => name === "send_member_intake_report"
      ? insert({ category: args.p_category, title: args.p_title, details: args.p_details }).select().single()
      : name !== "get_app_feedback_destination" ? rpc(name, args)
      : Promise.resolve(kind === "live" ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
        : { data: "chapter", error: null }));
    client.from = (table) => {
      if (table !== "member_intake_reports") throw new Error("Unexpected table: " + table);
      return { insert };
    };
    const enqueue = vi.spyOn(await import("../src/lib/outbox.js"), "enqueueWrite");
    render(<App />);
    await screen.findByText("Weekend mandate notice", {}, { timeout: 15000 });
    return { client, enqueue, fetchMock, insert, session, visit };
  }

  it.each([
    ["en", "Report or ask", "Demo practice: your report is not sent or saved.", "Practice sending", "Practice complete. Your report was not sent or saved."],
    ["es", "Reportar o preguntar", "Práctica de demostración: tu informe no se envía ni se guarda.", "Practicar el envío", "Práctica completada. Tu informe no se envió ni se guardó."],
  ])("keeps every chapter topic local across shared SAMPLE visits (%s)", async (lang, open, warning, practice, done) => {
    localStorage.setItem("unionground-lang", lang);
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { client, enqueue, fetchMock, insert, session, visit } = await openMemberVoice(samplePersonaForHat("member").email, "sample");
      const online = vi.spyOn(navigator, "onLine", "get");
      const openReport = () => {
        fireEvent.click(screen.getByRole("button", { name: open }));
        const dialog = within(screen.getByRole("dialog", { name: open }));
        expect(dialog.getByText(warning)).toBeVisible();
        expect(dialog.getAllByRole("textbox").map((field) => field.value)).toEqual(["", ""]);
        return dialog;
      };
      const topics = ["workplace_issue", "safety", "question", "app_feedback", "other"];
      for (const topic of topics) {
        const dialog = openReport();
        const category = dialog.getByRole("combobox");
        await waitFor(() => expect(category.options).toHaveLength(topics.length));
        expect([...category.options].map((option) => option.value).sort()).toEqual([...topics].sort());
        fireEvent.change(category, { target: { value: topic } });
        const [title, details] = dialog.getAllByRole("textbox");
        fireEvent.change(title, { target: { value: "Draft15378 " + topic } });
        fireEvent.change(details, { target: { value: "Words15378 " + topic } });
        if (topic === "other") {
          online.mockReturnValue(false);
          fireEvent.offline(window);
        }
        const button = dialog.getByRole("button", { name: practice });
        if (topic === "safety") fireEvent.submit(button.form);
        else fireEvent.click(button);
        await waitFor(() => expect(screen.queryByRole("dialog", { name: open })).toBeNull());
        expect(screen.getAllByText(done)[0]).toBeVisible();
        expect(screen.queryByText(/Draft15378|Words15378/)).toBeNull();
      }
      online.mockRestore();
      fireEvent.online(window);
      const abandoned = openReport().getAllByRole("textbox")[1];
      fireEvent.change(abandoned, { target: { value: "Words15378 unsent" } });
      const payload = { email: session.user.email, session_id: "22222222-2222-4222-8222-222222222222" };
      act(() => visit.become({ ...session, access_token: `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature` }));
      await waitFor(() => expect(abandoned).not.toBeInTheDocument());
      await screen.findByText("Weekend mandate notice");
      expect(screen.queryByDisplayValue(/Words15378/)).toBeNull();
      expect(insert).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
      expect(client.rpc.mock.calls.some(([name]) => name === "send_app_feedback")).toBe(false);
      expect(JSON.stringify([client.rpc.mock.calls, fetchMock.mock.calls, localStorage, sessionStorage, window.location.href])).not.toMatch(/Draft15378|Words15378/);
    }, "/m/organize/voice");
  }, 45000);

  it("practices chapter reports for a mixed-case restored SAMPLE persona without transmitting words", async () => {
    const email = samplePersonaForHat("member").email;
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { client, enqueue, fetchMock, insert } = await openMemberVoice(email.toUpperCase(), "sample", email);
      const warning = "Demo practice: your report is not sent or saved.";
      expect(screen.getByText(warning)).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
      const dialog = within(screen.getByRole("dialog", { name: "Report or ask" }));
      expect(dialog.getByText(warning)).toBeVisible();
      await dialog.findByRole("option", { name: "App feedback" });
      fireEvent.change(dialog.getByRole("combobox"), { target: { value: "app_feedback" } });
      fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Unsent15378 title" } });
      fireEvent.change(dialog.getByLabelText("Details"), { target: { value: "Unsent15378 details" } });
      fireEvent.click(dialog.getByRole("button", { name: "Practice sending" }));
      expect(await screen.findByText("Practice complete. Your report was not sent or saved.")).toBeVisible();
      expect(insert).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
      expect(client.rpc.mock.calls.some(([name]) => name === "send_app_feedback")).toBe(false);
      expect(JSON.stringify([client.rpc.mock.calls, fetchMock.mock.calls, localStorage, sessionStorage])).not.toContain("Unsent15378");
    }, "/m/organize/voice");
  }, 30000);

  it("preserves chapter edits on token rotation but clears them on a same-account replacement via refresh", async () => {
    const email = samplePersonaForHat("member").email;
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { session, visit, insert } = await openMemberVoice(email, "sample");
      fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
      const dialog = () => within(screen.getByRole("dialog", { name: "Report or ask" }));
      fireEvent.change(dialog().getByRole("combobox"), { target: { value: "question" } });
      fireEvent.change(dialog().getByLabelText("Title"), { target: { value: "Abandoned title" } });
      fireEvent.change(dialog().getByLabelText("Details"), { target: { value: "Private to this visit" } });
      const refresh = async (sessionId) => {
        const payload = Buffer.from(JSON.stringify({ email, session_id: sessionId, iat: 1234 })).toString("base64url");
        await act(async () => visit.become({ ...session, access_token: `header.${payload}.rotated` }, "TOKEN_REFRESHED"));
      };
      await refresh("11111111-1111-4111-8111-111111111111");
      expect(dialog().getByLabelText("Title")).toHaveValue("Abandoned title");
      expect(dialog().getByLabelText("Details")).toHaveValue("Private to this visit");
      expect(dialog().getByRole("combobox")).toHaveValue("question");
      await refresh("22222222-2222-4222-8222-222222222222");
      expect(dialog().getByLabelText("Title")).toHaveValue("");
      expect(dialog().getByLabelText("Details")).toHaveValue("");
      expect(dialog().getByRole("combobox")).not.toHaveValue("question");
      expect(insert).not.toHaveBeenCalled();
    }, "/m/organize/voice");
  }, 30000);

  // #15533: a token without a session id still marks the visit, by the app's
  // own session generation: a refresh keeps the words, a new sign-in does not.
  it("clears a demo report draft between two visits whose tokens carry no session id", async () => {
    const email = samplePersonaForHat("member").email;
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { session, visit, insert } = await openMemberVoice(email, "sample");
      const withoutId = (iat) => ({ ...session, access_token: `header.${Buffer.from(JSON.stringify({ email, iat })).toString("base64url")}.signature` });
      const title = () => within(screen.getByRole("dialog", { name: "Report or ask" })).getByLabelText("Title");
      await act(async () => visit.become(withoutId(1)));
      await screen.findByText("Weekend mandate notice", {}, { timeout: 15000 });
      if (!screen.queryByRole("dialog", { name: "Report or ask" })) fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
      fireEvent.change(title(), { target: { value: "First visit words" } });
      await act(async () => visit.become(withoutId(2), "TOKEN_REFRESHED"));
      expect(title()).toHaveValue("First visit words");
      await act(async () => visit.become(withoutId(3)));
      await screen.findByText("Weekend mandate notice", {}, { timeout: 15000 });
      expect(screen.queryByDisplayValue("First visit words")).toBeNull();
      if (!screen.queryByRole("dialog", { name: "Report or ask" })) fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
      expect(title()).toHaveValue("");
      expect(insert).not.toHaveBeenCalled();
    }, "/m/organize/voice");
  }, 45000);

  it.each([["sample", SAMPLE_HOST], ["live", PORTAL_HOST]])("delivers ordinary chapter reports and refreshes history on %s", async (kind, host) => {
    vi.stubEnv("MODE", "production");
    await withLocation(host, "?shell=classic", async () => {
      const email = kind === "sample" ? "member.proof@loadtest.demo.example.com" : "reporter@example.test";
      const { insert } = await openMemberVoice(email, kind);
      fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
      const dialog = within(screen.getByRole("dialog", { name: "Report or ask" }));
      expect(dialog.queryByText(/Demo practice/)).toBeNull();
      await dialog.findByRole("option", { name: "App feedback" });
      fireEvent.change(dialog.getByRole("combobox"), { target: { value: "app_feedback" } });
      fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "  Fictional delivery  " } });
      fireEvent.change(dialog.getByLabelText("Details"), { target: { value: "  for campaign staff  " } });
      fireEvent.click(dialog.getByRole("button", { name: "Submit" }));
      expect(await screen.findByText("Fictional delivery")).toBeVisible();
      expect(insert).toHaveBeenCalledExactlyOnceWith({ category: "app_feedback", title: "Fictional delivery", details: "for campaign staff" });
    }, "/m/organize/voice", "https://" + host);
  }, 30000);

  it.each([
    ["", (email) => email],
    [" for a persona stored in upper case (#15436)", (email) => email.toUpperCase()],
  ])("uses the discard notice when practice thread creation does not keep its title%s", async (_spelling, spell) => {
    const email = samplePersonaForHat("steward").email;
    const session = { user: { id: "practice-thread-steward", email: spell(email) }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), ["steward"]);
      render(<App />);
      fireEvent.click((await screen.findAllByRole("button", { name: "New thread" }))[0]);
      const dialog = await screen.findByRole("dialog", { name: "New thread" });
      fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Fixture practice thread title" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
      await waitFor(() => expect(screen.getAllByText("Practice only. The demo did not keep this.")[0]).toBeVisible());
      expect(screen.queryByText("Fixture practice thread title")).not.toBeInTheDocument();
      expect(client.rpc.mock.calls.filter(([name]) => name === "create_chapter_thread")).toEqual([]);
    }, "/m/organize/organize");
  });

  it.each([
    ["", (email) => email],
    [" for a persona stored in upper case (#15436)", (email) => email.toUpperCase()],
  ])("practices a scheduled send and resource share without scheduling or sharing them%s", async (_spelling, spell) => {
    const email = samplePersonaForHat("member").email;
    const session = { user: { id: "practice-message-tools-member", email: spell(email) }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client } = await bootSampleLiveApp(session);
      const originalRpc = client.rpc.getMockImplementation();
      client.rpc.mockImplementation((name, args) => name === "get_member_message_actions"
        ? Promise.resolve({ data: { reactions: [] }, error: null })
        : originalRpc(name, args));
      render(<App />);
      fireEvent.click((await screen.findAllByText(/Write down what they asked/))[0]);
      const composer = await screen.findByLabelText("Write a message…");
      const schedule = screen.getByLabelText(/^Schedule for \(/);
      fireEvent.change(schedule, { target: { value: "2099-12-01T15:30" } });
      fireEvent.change(composer, { target: { value: "A practice scheduled message" } });
      fireEvent.click(screen.getByRole("button", { name: "Send", exact: true }));
      expect(await screen.findByText("A practice scheduled message")).toBeVisible();
      expect(schedule.value).toBe("");

      fireEvent.change(screen.getByLabelText("Share resource"), { target: { value: "document-demo-1" } });
      fireEvent.change(composer, { target: { value: "A practice resource message" } });
      fireEvent.click(screen.getByRole("button", { name: "Send", exact: true }));
      expect(await screen.findByText("A practice resource message")).toBeVisible();
      expect(client.rpc.mock.calls.filter(([name]) => ["send_member_message", "schedule_member_message", "send_member_resource"].includes(name))).toEqual([]);
      expect(screen.queryByRole("link", { name: /document-demo-1/ })).toBeNull();
      expect(screen.queryByText("Scheduled messages")).toBeNull();
    }, "/m/messages");
  });

  it.each([
    [PORTAL_HOST, "live", "member@work.example"],
    [SAMPLE_HOST, "sample", "member.proof@loadtest.demo.example.com"],
  ])("sends an ordinary member's reply through the live writer on %s", async (host, kind, email) => {
    vi.stubEnv("MODE", "production");
    const session = { user: { id: "ordinary-message-member", email }, access_token: tokenWithEmail(email) };
    await withLocation(host, "?shell=classic", async () => {
      const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), [], { kind });
      const originalRpc = client.rpc.getMockImplementation();
      client.rpc.mockImplementation((name, args) => {
        if (name === "get_member_message_actions") return Promise.resolve({ data: { reactions: [] }, error: null });
        if (name === "send_member_message") return Promise.resolve({ data: { messageId: "fixture-stored-message" }, error: null });
        return originalRpc(name, args);
      });
      render(<App />);
      const [preview] = await screen.findAllByText(/Write down what they asked/);
      const skip = screen.queryByRole("button", { name: "Skip and use the default" });
      if (skip) fireEvent.click(skip);
      fireEvent.click(preview);
      fireEvent.change(await screen.findByLabelText("Write a message…"), { target: { value: "Fixture ordinary reply" } });
      fireEvent.click(screen.getByRole("button", { name: "Send", exact: true }));
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("send_member_message", {
        p_conversation_id: "bfd2c08d-384c-4fd1-85e1-5a746ccd63b7", p_body: "Fixture ordinary reply",
        p_operation_id: expect.any(String),
      }));
      expect(screen.queryByText(practiceMessageEn)).toBeNull();
    }, "/m/messages");
  });

  it("sends an ordinary steward's reply through the live writer", async () => {
    const email = "staff.proof@loadtest.demo.example.com";
    const session = { user: { id: "ordinary-message-steward", email }, access_token: tokenWithEmail(email) };
    const { fallbackData } = await import("./fixtures/retired-pre-bot/src/data/fallback.js");
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client } = await bootSampleLiveApp(session, Promise.resolve(), ["steward"], {
        stewardDesk: fallbackData.stewardDesk,
      });
      const originalRpc = client.rpc.getMockImplementation();
      client.rpc.mockImplementation((name, args) => {
        if (name === "send_steward_reply") return Promise.resolve({ data: { messageId: "fixture-staff-reply" }, error: null });
        return originalRpc(name, args);
      });
      render(<App />);
      fireEvent.click(await screen.findByText(/They scheduled a meeting for Thursday/));
      const reply = await screen.findByPlaceholderText("Reply as Committee…");
      fireEvent.change(reply, { target: { value: "Fixture ordinary steward reply" } });
      fireEvent.submit(reply.closest("form"));
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("send_steward_reply", {
        p_conversation_id: "thr-demo-1", p_body: "Fixture ordinary steward reply", p_operation_id: expect.any(String),
      }));
      expect(screen.queryByText(practiceMessageEn)).toBeNull();
    }, "/m/steward/messages");
  });

  it("round-trips a practice conversation across two demo hats and clears it on a fresh visit", async () => {
    const memberEmail = samplePersonaForHat("member").email;
    const stewardEmail = samplePersonaForHat("steward").email;
    const member = { user: { id: "practice-visit-member", email: memberEmail }, access_token: tokenWithEmail(memberEmail) };
    const steward = { user: { id: "practice-visit-steward", email: stewardEmail }, access_token: tokenWithEmail(stewardEmail) };
    const threadId = "bfd2c08d-384c-4fd1-85e1-5a746ccd63b7";
    const seeded = "Write down what they asked. We will go over it before Thursday's huddle.";
    const { fallbackData } = await import("./fixtures/retired-pre-bot/src/data/fallback.js");
    const stewardDesk = {
      ...fallbackData.stewardDesk,
      threads: [{ id: threadId, memberName: "Marcus Greene", memberInitials: "MG", preview: seeded, updatedAt: "2026-07-12T14:00:00Z" }],
    };
    // A hat switch is done when its "Opening the … view" wait has gone and the
    // hat's own page has drawn. The workspace label changes before that, and a
    // navigation sent in between is checked against the previous persona's
    // roles, refused, and sent to Today (shared red test #8477, merge group
    // run 48759760558).
    async function hatSwitchSettled(name, pageDrawn = () => {}) {
      await screen.findByRole("main", { name: `Primary workspace: ${name}` });
      await waitFor(() => {
        expect(screen.queryByText(`Opening the ${name} view…`)).not.toBeInTheDocument();
        pageDrawn();
      });
    }
    await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
      const { App, client, fetchMock } = await bootSampleLiveApp(member, Promise.resolve(), [], {
        stewardDesk, rolesForUser: (user) => user.id === steward.user.id ? ["steward"] : [],
      });
      let signedIn = member;
      let authChanged;
      client.auth.getSession = async () => ({ data: { session: signedIn }, error: null });
      client.auth.onAuthStateChange = (callback) => {
        authChanged = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      };
      client.auth.setSession = async ({ access_token }) => {
        signedIn = access_token === steward.access_token ? steward : member;
        authChanged("SIGNED_IN", signedIn);
        return { data: { session: signedIn }, error: null };
      };
      fetchMock.mockImplementation((url, request) => {
        if (String(url) !== "/api/demo-session") throw new Error("unexpected request");
        const selected = JSON.parse(request.body).hat === "steward" ? steward : member;
        return Promise.resolve(Response.json({ accessToken: selected.access_token, refreshToken: "test-refresh" }));
      });
      const originalRpc = client.rpc.getMockImplementation();
      client.rpc.mockImplementation((name, args) => {
        if (name === "get_member_message_actions") return Promise.resolve({ data: { reactions: [] }, error: null });
        if (name === "list_steward_conversations") return Promise.resolve({ data: [{
          id: threadId, member_name: "Marcus Greene", last_body: seeded, updated_at: "2026-07-12T14:00:00Z",
        }], error: null });
        return originalRpc(name, args);
      });

      const visit = render(<App />);
      fireEvent.click((await screen.findAllByText(seeded))[0]);
      fireEvent.change(await screen.findByLabelText("Write a message…"), { target: { value: "A question from this visit" } });
      fireEvent.click(screen.getByRole("button", { name: "Send", exact: true }));
      expect(await screen.findByText("A question from this visit")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
      fireEvent.change(await screen.findByRole("combobox", { name: /switch role/i }), { target: { value: "steward" } });
      // The auth mock changes before the new persona's workspace and role data commit.
      await hatSwitchSettled("Committee", () => expect(screen.getAllByText("Committee messages").length).toBeGreaterThan(0));
      expect(signedIn).toBe(steward);
      act(() => {
        window.history.pushState({}, "", "/m/steward/messages?shell=classic");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      const preview = await screen.findByText("Practice only · A question from this visit");
      fireEvent.click(preview);
      expect(await screen.findByText("A question from this visit")).toBeVisible();
      const reply = await screen.findByPlaceholderText("Reply as Committee…");
      fireEvent.change(reply, { target: { value: "An answer from this visit" } });
      fireEvent.submit(reply.closest("form"));
      expect(await screen.findByText("An answer from this visit")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
      fireEvent.change(await screen.findByRole("combobox", { name: /switch role/i }), { target: { value: "member" } });
      await hatSwitchSettled("Worker");
      expect(signedIn).toBe(member);
      act(() => {
        window.history.pushState({}, "", "/m/messages?shell=classic");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(await screen.findByText("Practice only · An answer from this visit")).toBeVisible();
      expect(client.rpc.mock.calls.filter(([name]) => name === "send_member_message" || name === "send_steward_reply")).toEqual([]);
      expect(JSON.stringify(localStorage)).not.toMatch(/A question from this visit|An answer from this visit/);
      visit.unmount();

      render(<App />);
      expect((await screen.findAllByText(seeded))[0]).toBeVisible();
      expect(screen.queryByText(/An answer from this visit|A question from this visit/)).toBeNull();
    }, "/m/messages");
  });

  describe("Messages layout on the demo", () => {
    const preferenceKey = (id) => `unionground:messaging-workflow:v1:${id}`;
    const onboardingKey = (id) => `unionground:messaging-workflow-onboarded:v1:${id}`;
    const accountIds = ["messages-demo-member", "messages-demo-steward", "messages-ordinary-member"];

    afterEach(() => {
      for (const id of accountIds) {
        localStorage.removeItem(preferenceKey(id));
        localStorage.removeItem(onboardingKey(id));
      }
    });

    async function openPage(path, id, email, examine, shell = "classic") {
      const session = { user: { id, email }, access_token: tokenWithEmail(email) };
      await withLocation(SAMPLE_HOST, `?shell=${shell}`, async () => {
        const { App } = await bootSampleLiveApp(session);
        const app = render(<App />);
        try { await examine(); }
        finally { app.unmount(); }
      }, path);
    }

    it.each([
      ["en", "classic", "People"],
      ["es", "alt", "Personas"],
    ])("opens the shared persona's default inbox in %s on the %s shell", async (lang, shell, group) => {
      const [id] = accountIds;
      localStorage.setItem("unionground-lang", lang);
      localStorage.setItem(preferenceKey(id), "attention");
      await openPage("/m/messages", id, samplePersonaForHat("member").email, async () => {
        const messages = await screen.findAllByText(/Write down what they asked/);
        expect(messages[0]).toBeVisible();
        expect(document.querySelector(".message-workflow-onboarding")).toBeNull();
        expect(screen.getByRole("heading", { name: group, exact: true })).toBeVisible();
        expect(localStorage.getItem(preferenceKey(id))).toBe("attention");
        expect(localStorage.getItem(onboardingKey(id))).toBeNull();
      }, shell);
    });

    it("keeps this visit's Settings choice after switching shared demo roles", async () => {
      const [memberId, stewardId] = accountIds;
      const member = samplePersonaForHat("member");
      const steward = samplePersonaForHat("steward");
      const memberSession = { user: { id: memberId, email: member.email }, access_token: tokenWithEmail(member.email) };
      const stewardSession = { user: { id: stewardId, email: steward.email }, access_token: tokenWithEmail(steward.email) };
      localStorage.setItem("unionground-lang", "en");
      await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
        const { App, client, fetchMock, loadMemberApp } = await bootSampleLiveApp(stewardSession, Promise.resolve(), ["steward"]);
        let signedIn = stewardSession;
        let authChanged;
        client.auth.getSession = async () => ({ data: { session: signedIn }, error: null });
        client.auth.onAuthStateChange = (callback) => {
          authChanged = callback;
          return { data: { subscription: { unsubscribe() {} } } };
        };
        client.auth.setSession = async () => {
          signedIn = memberSession;
          authChanged("SIGNED_IN", memberSession);
          return { data: { session: memberSession }, error: null };
        };
        fetchMock.mockImplementation((url) => {
          if (String(url) !== "/api/demo-session") throw new Error("unexpected request");
          return Promise.resolve(Response.json({ accessToken: memberSession.access_token, refreshToken: "test-refresh" }));
        });
        const app = render(<App />);

        const layout = await screen.findByRole("radio", { name: /Newest first/ });
        fireEvent.click(layout);
        expect(layout).toHaveAttribute("aria-checked", "true");
        expect(localStorage.getItem(preferenceKey(stewardId))).toBeNull();
        expect(localStorage.getItem(onboardingKey(stewardId))).toBeNull();

        fireEvent.change(screen.getByRole("combobox", { name: /switch role/i }), { target: { value: "member" } });
        await waitFor(() => expect(loadMemberApp).toHaveBeenCalledWith(expect.any(Object), memberSession.user, expect.anything()));
        act(() => {
          window.history.pushState({}, "", "/m/messages?shell=classic");
          window.dispatchEvent(new PopStateEvent("popstate"));
        });
        // #15402 names the layout in a level-two heading above the group heading.
        expect(await screen.findByRole("heading", { name: "Newest first", level: 2 })).toBeVisible();
        expect(localStorage.getItem(preferenceKey(memberId))).toBeNull();
        expect(localStorage.getItem(onboardingKey(memberId))).toBeNull();
        app.unmount();
      }, "/m/settings/messages");

      await openPage("/m/messages", stewardId, steward.email, async () => {
        expect(await screen.findByRole("heading", { name: "People", exact: true })).toBeVisible();
      });
    });

    // #13571 retired the first-visit chooser: Messages opens in Sections and
    // stores nothing until the person chooses a layout in Settings.
    it("opens an ordinary demo organization account in Sections and keeps its own Settings choice", async () => {
      const id = accountIds[2];
      const email = "kayla.doyle@loadtest.demo.example.com";
      localStorage.setItem("unionground-lang", "en");
      await openPage("/m/messages", id, email, async () => {
        expect(await screen.findByRole("heading", { name: "Sections", level: 2 })).toBeVisible();
        // At phone width the hint sits behind More (#15727).
        fireEvent.click(screen.getByRole("button", { name: /^More in / }));
        expect(screen.getByText("Change the layout in Settings")).toBeVisible();
        expect(screen.queryByRole("button", { name: "Skip and use the default" })).not.toBeInTheDocument();
        expect(localStorage.getItem(preferenceKey(id))).toBeNull();
        expect(localStorage.getItem(onboardingKey(id))).toBeNull();
      });
      await openPage("/m/settings/messages", id, email, async () => {
        const layout = await screen.findByRole("radio", { name: /Newest first/ });
        fireEvent.click(layout);
        expect(layout).toHaveAttribute("aria-checked", "true");
        expect(localStorage.getItem(preferenceKey(id))).toBe("newest");
        // A choice this browser cannot store is not applied, and the card says why.
        const setItem = Storage.prototype.setItem;
        const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function refuseLayout(key, value) {
          if (key === preferenceKey(id)) throw new DOMException("Storage unavailable", "QuotaExceededError");
          return setItem.call(this, key, value);
        });
        try {
          fireEvent.click(screen.getByRole("radio", { name: /Sections/ }));
          expect(screen.getByRole("alert")).toHaveTextContent("Your layout could not be saved in this browser, so Messages stays in Newest first.");
          expect(layout).toHaveAttribute("aria-checked", "true");
          expect(localStorage.getItem(preferenceKey(id))).toBe("newest");
        } finally { refuse.mockRestore(); }
      });
    });
  });

  // BUG-UG-DEMO-HOST-SIGNED-OUT-DEAD-END-20261106: the demo is
  // presented by signing in as the fictional SAMPLE organization accounts.
  it.each(["test", "production"])("loads a fictional SAMPLE organization account on the demo host in %s without the retired shared-demo welcome", async (mode) => {
    vi.stubEnv("MODE", mode);
    const email = "kayla.doyle@loadtest.demo.example.com";
    const session = { user: { id: "tamarack-member", email }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, "?demo=1", async () => {
      const { App, loadMemberApp, clearLocally, clientSignOut } = await bootSampleLiveApp(session, Promise.resolve(), [], { member: { fullName: "Kayla Doyle", initials: "KD" } });
      render(<App />);
      await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
      expect(screen.queryByRole("heading", { name: "Sign in to Union Ground" })).not.toBeInTheDocument();
      // The shared-workspace welcome ("entering as Darnell Foster", "no
      // account is needed") is not true for a signed-in SAMPLE account. It is
      // a lazy overlay, so let the shell and its chunks settle first.
      await screen.findByRole("link", { name: "Skip to main content" });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
      expect(screen.queryByRole("dialog", { name: "Welcome to your Union Ground demo" })).toBeNull();
      expect(screen.queryByText(/No account is needed/)).toBeNull();
      expect(clearLocally).not.toHaveBeenCalled();
      expect(clientSignOut).not.toHaveBeenCalled();
    });
  });

  // The demo bar, its Guide (persona rows and the guided tour) and the phone
  // chip belong to seeded persona sessions. A signed-in SAMPLE organization
  // account never sees them.
  function stubDesktop(matches) {
    const previous = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    }));
    return () => { window.matchMedia = previous; };
  }

  it("explains how to try a role from the hosted demo guide", async () => {
    const { email } = samplePersonaForHat("member");
    const session = { user: { id: "persona-member", email }, access_token: tokenWithEmail(email) };
    const restore = stubDesktop(true);
    try {
      await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
        const { App } = await bootSampleLiveApp(session);
        render(<App />);
        fireEvent.click(await screen.findByRole("button", { name: "Guide" }));
        const guide = await screen.findByRole("dialog", { name: "Preview guide" });
        const steward = samplePersonaForHat("steward");
        fireEvent.click(within(guide).getByRole("button", { name: `${steward.fullName} · Committee` }));
        expect(within(guide).getByText(`About ${steward.fullName} · Committee`)).toBeVisible();
        expect(within(guide).getByText("To use these tools, close the guide and choose Switch role.")).toBeVisible();
      });
    } finally {
      restore();
    }
  });

  it.each([
    ["a SAMPLE organization account", "kayla.doyle@loadtest.demo.example.com", true, "/m", false],
    ["a SAMPLE organization account", "kayla.doyle@loadtest.demo.example.com", false, "/m/messages", false],
    ["a seeded persona", null, true, "/m", true],
    ["a seeded persona", null, false, "/m/messages", true],
  ])("retired demo chrome for %s (desktop %s at %s) is shown: %s", async (_label, accountEmail, desktop, path, expected) => {
    const email = accountEmail ?? samplePersonas()[0].email;
    const session = { user: { id: accountEmail ? "tamarack-member" : "persona-member", email }, access_token: tokenWithEmail(email) };
    const restore = stubDesktop(desktop);
    try {
      await withLocation(SAMPLE_HOST, "?demo=1", async () => {
        const { App, loadMemberApp } = await bootSampleLiveApp(session);
        render(<App />);
        await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
        await screen.findByRole("link", { name: "Skip to main content" });
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
        const chrome = desktop ? document.querySelector(".demo-bar") : document.querySelector(".demo-chip");
        expect(Boolean(chrome)).toBe(expected);
      }, path);
    } finally {
      restore();
    }
  });

  // G6 gate on: an admitted SAMPLE organization admin or
  // coordinator, with verified MFA and the held role, must enter its own desk
  // instead of being bounced to /m by persona-only routing.
  it.each(["admin", "coordinator"])("opens a SAMPLE organization %s's own desk on the demo host", async (role) => {
    vi.stubEnv("MODE", "production");
    const email = "staff.proof@loadtest.demo.example.com";
    const session = { user: { id: "fictional-staff-proof", email }, access_token: tokenWithEmail(email) };
    const restore = stubDesktop(true);
    try {
      await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
        const { App, loadMemberApp } = await bootSampleLiveApp(session, Promise.resolve(), [role], {
          mfa: true,
          member: { fullName: "Fictional staff", firstName: "Fictional", organizationId: "fictional-org", membershipStatus: "active" },
        });
        render(<App />);
        await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
        await screen.findByRole("link", { name: "Skip to main content" });
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 500)); });
        expect(window.location.pathname).toBe(`/m/${role}`);
      }, `/m/${role}`);
    } finally {
      restore();
    }
  }, 20000);

  it.each([
    ["en", "Working as ", "Worker", "Campaign lead", "Advisor"],
    ["es", "Trabajando como ", "Trabajador", "Líder de campaña", "Asesor/a"],
  ].flatMap((row) => ["live", "sample"].map((kind) => [kind, ...row])))("opens the held Campaign lead desk without changing identity on %s (%s)", async (kind, language, prefix, member, lead, advisor) => {
    vi.stubEnv("MODE", "production");
    const host = kind === "sample" ? SAMPLE_HOST : PORTAL_HOST;
    const email = "staff.proof@loadtest.demo.example.com";
    const session = { user: { id: "held-desk-proof", email }, access_token: tokenWithEmail(email) };
    const restore = stubDesktop(true);
    try {
      await withLocation(host, "?shell=classic", async () => {
        const { App, client, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), ["coordinator", "advisor"], {
          kind, mfa: true, member: { ...practiceMember, language },
        });
        render(<App />);
        async function switchDesk(from, to, path, hat) {
          fireEvent.click(await screen.findByRole("button", { name: prefix + from }));
          fireEvent.click(screen.getByRole("menuitemradio", { name: to }));
          await waitFor(() => expect(window.location.pathname).toBe(path));
          expect(await screen.findByRole("button", { name: prefix + to })).toBeVisible();
          expect(JSON.parse(sessionStorage.getItem("ug.actingHat"))).toEqual({ userId: session.user.id, hat });
        }
        await switchDesk(member, lead, "/m/coordinator", "coordinator");
        expect(new URLSearchParams(window.location.search).get("demo")).toBe(kind === "sample" ? "1" : null);
        await switchDesk(lead, advisor, "/m/advisor", "advisor");
        await switchDesk(advisor, member, "/m", "member");
        expect(client.auth.signOut).not.toHaveBeenCalled();
        expect(client.auth.verifyOtp).not.toHaveBeenCalled();
        expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/demo-session"))).toBe(false);
      });
    } finally {
      sessionStorage.removeItem("ug.actingHat");
      restore();
    }
  }, 20000);

  it("switches a SAMPLE organization account between its own desks from the rail", async () => {
    vi.stubEnv("MODE", "production");
    const email = "staff.proof@loadtest.demo.example.com";
    const session = { user: { id: "fictional-staff-proof", email }, access_token: tokenWithEmail(email) };
    const restore = stubDesktop(true);
    try {
      await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
        const { App, loadMemberApp } = await bootSampleLiveApp(session, Promise.resolve(), ["admin", "coordinator"], {
          mfa: true,
          member: { fullName: "Fictional staff", firstName: "Fictional", organizationId: "fictional-org", membershipStatus: "active" },
        });
        render(<App />);
        await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
        await screen.findByRole("link", { name: "Skip to main content" });
        const rail = screen.getByRole("navigation", { name: "Primary" });
        // The member rail offers the account's own desks (none for a persona),
        // from the "Working as" menu under the name since
        // REQ-UG-RAIL-ONE-DESK-AT-A-TIME-20261205 (#12489).
        fireEvent.click(within(rail).getByRole("button", { name: /^Working as / }));
        const desks = within(screen.getByRole("menu", { name: "Desks" })).getAllByRole("menuitemradio");
        expect(desks.map((item) => item.textContent).sort()).toEqual(["Admin", "Campaign lead", "Organizer", "Worker"]);
        fireEvent.click(desks.find((item) => item.textContent === "Campaign lead"));
        await waitFor(() => expect(window.location.pathname).toBe("/m/coordinator"));
      }, "/m");
    } finally {
      restore();
    }
  }, 20000);

  //: a role switch abandoned because another tab
  // signed a non-persona account in drops its focus request, so a later open
  // of that desk does not pull focus to the main region.
  it("drops an abandoned role switch's focus request before the next account opens that desk", async () => {
    vi.stubEnv("MODE", "production");
    const steward = samplePersonaForHat("steward");
    const session = { user: { id: "persona-steward", email: steward.email }, access_token: tokenWithEmail(steward.email) };
    const restore = stubDesktop(true);
    try {
      await withLocation(SAMPLE_HOST, "?shell=classic", async () => {
        const { App, client, fetchMock, loadMemberApp } = await bootSampleLiveApp(session, Promise.resolve(), ["admin", "coordinator"], {
          mfa: true,
          member: { fullName: "Fictional staff", firstName: "Fictional", organizationId: "fictional-org", membershipStatus: "active" },
        });
        let release;
        fetchMock.mockImplementation((url) => (String(url).includes("demo-session")
          ? new Promise((resolve) => { release = () => resolve(new Response(JSON.stringify({ accessToken: "admin-access", refreshToken: "admin-refresh" }), { status: 200, headers: { "content-type": "application/json" } })); })
          : Promise.reject(new Error("unexpected request"))));
        let authChanged;
        client.auth.onAuthStateChange = (callback) => { authChanged = callback; return { data: { subscription: { unsubscribe() {} } } }; };
        client.auth.setSession = vi.fn(async () => ({ data: {}, error: null }));
        render(<App />);
        fireEvent.click(await screen.findByRole("button", { name: /^Switch role, current/ }));
        fireEvent.click(await screen.findByRole("menuitemradio", { name: "Admin" }));
        await waitFor(() => expect(release).toEqual(expect.any(Function)));
        const email = "staff.proof@loadtest.demo.example.com";
        await act(async () => { authChanged("SIGNED_IN", { user: { id: "fictional-staff-proof", email }, access_token: tokenWithEmail(email) }); });
        await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 0)); });
        await waitFor(() => expect(loadMemberApp.mock.calls.some(([, user]) => user.id === "fictional-staff-proof")).toBe(true));
        const rail = await screen.findByRole("navigation", { name: "Primary" });
        const admin = await waitFor(() => {
          const link = [...rail.querySelectorAll("a")].find((node) => node.getAttribute("href") === "/m/admin");
          expect(link).toBeTruthy();
          return link;
        });
        document.activeElement?.blur?.();
        fireEvent.click(admin);
        await waitFor(() => expect(window.location.pathname).toBe("/m/admin"));
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
        expect(document.activeElement?.id).not.toBe("main-content");
      }, "/m/steward");
    } finally {
      restore();
    }
  }, 20000);

  // G6 gate on: the alternate Home's "Demo tour" opened the
  // retired Darnell Foster guide for an organization account.
  it("offers no retired demo tour on the alternate Home to a SAMPLE organization account", async () => {
    vi.stubEnv("MODE", "production");
    const email = "member.proof@loadtest.demo.example.com";
    const session = { user: { id: "fictional-member-proof", email }, access_token: tokenWithEmail(email) };
    const restore = stubDesktop(false);
    try {
      await withLocation(SAMPLE_HOST, "?shell=alt", async () => {
        const { App, loadMemberApp } = await bootSampleLiveApp(session, Promise.resolve(), [], {
          member: { fullName: "Fictional member", firstName: "Fictional", organizationId: "fictional-org", membershipStatus: "active" },
        });
        render(<App />);
        await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
        await screen.findByRole("link", { name: "Skip to main content" });
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
        expect(screen.queryByRole("button", { name: "Demo tour" })).toBeNull();
        expect(document.querySelector(".guide-dialog")).toBeNull();
        expect(document.body.textContent).not.toContain("Darnell Foster");
      });
    } finally {
      restore();
    }
  }, 20000);

  it("keeps the retired demo tour on the alternate Home for a seeded persona session", async () => {
    vi.stubEnv("MODE", "production");
    const persona = samplePersonas()[0];
    const session = { user: { id: "persona-member", email: persona.email }, access_token: tokenWithEmail(persona.email) };
    const restore = stubDesktop(false);
    try {
      await withLocation(SAMPLE_HOST, "?shell=alt", async () => {
        const { App, loadMemberApp } = await bootSampleLiveApp(session);
        render(<App />);
        await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
        expect(await screen.findByRole("button", { name: "Demo tour" })).toBeInTheDocument();
      });
    } finally {
      restore();
    }
  }, 20000);

  it.each([
    ["a look-alike suffix", "kayla.doyle@loadtest.demo.example.com.example.net"],
    ["a subdomain", "kayla.doyle@x.loadtest.demo.example.com"],
    ["a prefix", "kayla.doyle@evil-loadtest.demo.example.com"],
  ])("still refuses %s of the SAMPLE account domain on the demo host", async (_label, email) => {
    const session = { user: { id: "look-alike", email }, access_token: tokenWithEmail(email) };
    await withLocation(SAMPLE_HOST, "?demo=1", async () => {
      const { App, loadMemberApp, clearLocally } = await bootSampleLiveApp(session);
      render(<App />);
      expect(await screen.findByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
      expect(loadMemberApp).not.toHaveBeenCalled();
      await waitFor(() => expect(clearLocally).toHaveBeenCalledWith(session, { explicitSignOut: true }));
    });
  });

  it("refuses a SAMPLE account email whose access token names another account", async () => {
    const session = { user: { id: "mismatch", email: "kayla.doyle@loadtest.demo.example.com" }, access_token: tokenWithEmail("someone@example.com") };
    await withLocation(SAMPLE_HOST, "?demo=1", async () => {
      const { App, loadMemberApp } = await bootSampleLiveApp(session);
      render(<App />);
      expect(await screen.findByRole("heading", { name: "Sign in to Union Ground", level: 1 })).toBeInTheDocument();
      expect(loadMemberApp).not.toHaveBeenCalled();
    });
  });

  // UB-UG-DEMO-STRAIGHT-IN-ENTRY-RESTORED-20261107: a persona
  // session offers every seeded hat again; restoring it mints nothing.
  it.each(["classic", "alt"])("keeps retained Campaigns usable without a retired studio, offering every hat, in %s", async (shell) => {
    const session = { user: { id: "retained-coordinator", email: samplePersonaForHat("coordinator").email }, access_token: tokenWithEmail(samplePersonaForHat("coordinator").email) };
    await withLocation(SAMPLE_HOST, `?demo=1&shell=${shell}`, async () => {
      // Retaining an authenticated staff account does not grant a role. The
      // live member projection must still authorize its Campaigns screen.
      const { App, verifyOtp, fetchMock } = await bootSampleLiveApp(session, Promise.resolve(), ["coordinator"]);
      render(<App />);
      expect(await screen.findByTestId("campaigns-screen")).toBeInTheDocument();
      expect(document.querySelector('.voice-demo-studio')).toBeNull();
      if (shell === "classic") {
        const hats = screen.getByRole("combobox", { name: /switch role/i });
        expect([...hats.options].map((option) => option.value)).toEqual(["member", "organize", "steward", "coordinator", "advisor", "admin", "vp"]);
      }
      expect(verifyOtp).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    }, "/m/campaigns");
  });

  it.each(["classic", "alt"])("refuses Campaigns for a retained role-less account in %s", async (shell) => {
    const session = { user: { id: "retained-member", email: samplePersonaForHat("coordinator").email }, access_token: tokenWithEmail(samplePersonaForHat("coordinator").email) };
    await withLocation(SAMPLE_HOST, `?demo=1&shell=${shell}`, async () => {
      const { App, verifyOtp, fetchMock, loadMemberApp } = await bootSampleLiveApp(session);
      render(<App />);
      await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
      await waitFor(() => expect(window.location.pathname).toBe("/m"));
      expect(screen.queryByTestId("campaigns-screen")).toBeNull();
      expect(document.querySelector('.voice-demo-studio')).toBeNull();
      expect(verifyOtp).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    }, "/m/campaigns");
  });

  // BUG-UG-DEMO-STAFF-SWITCH-STUCK-WITH-COLD-LINK-NOTICE-20261108: a reload
  // at a staff URL (including the automatic one after a deploy replaces the
  // chunks) restores that role's persona. The demo bar said "This link starts
  // as Steward" anyway; it explains only a real Steward fallback.
  it("names no Steward fallback when a reload at a staff URL restores that role's persona", async () => {
    const admin = samplePersonaForHat("admin");
    const session = { user: { id: "persona-admin", email: admin.email }, access_token: tokenWithEmail(admin.email) };
    const restore = stubDesktop(true);
    try {
      await withLocation(SAMPLE_HOST, "?demo=1", async () => {
        const { App, loadMemberApp } = await bootSampleLiveApp(session, Promise.resolve(), ["admin"]);
        render(<App />);
        await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
        await waitFor(() => expect(document.querySelector(".demo-bar")).not.toBeNull());
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
        // #12886: the hat bar is the demo's only mark, with no banner sentence.
        expect(document.querySelector(".demo-bar").textContent).not.toMatch(/exploring a fictional campaign|PREVIEW/u);
        expect(document.querySelector(".demo-bar").textContent).not.toMatch(/This link starts as Worker/);
      }, "/m/admin");
    } finally {
      restore();
    }
  });

  it("explains the Worker fallback when the restored persona is Worker on a staff URL", async () => {
    const worker = samplePersonaForHat("member");
    const session = { user: { id: "persona-worker", email: worker.email }, access_token: tokenWithEmail(worker.email) };
    const restore = stubDesktop(true);
    try {
      await withLocation(SAMPLE_HOST, "?demo=1", async () => {
        const { App, loadMemberApp } = await bootSampleLiveApp(session);
        render(<App />);
        await waitFor(() => expect(loadMemberApp).toHaveBeenCalled());
        await waitFor(() => expect(document.querySelector(".demo-bar")?.textContent || "").toMatch(/This link starts as Worker/));
      }, "/m/admin");
    } finally {
      restore();
    }
  });
});

describe("retiring a refused session", () => {
  // The slot is a compare-and-swap: it clears only when it still holds the
  // refused lineage, as exactSessionStorage.removeSessionIfMatches does.
  function slotHolding(initial) {
    const slot = { session: initial };
    return {
      slot,
      clearLocally: async (captured) => {
        if (slot.session?.access_token !== captured.access_token) return false;
        slot.session = null;
        return true;
      },
    };
  }
  const sessionA = { user: { id: "retained-member" }, access_token: "session-a-token" };
  const sessionB = { user: { id: "persona-member" }, access_token: "session-b-token" };

  it("retires the refused session through its own bearer and clears its own lineage", async () => {
    const { slot, clearLocally } = slotHolding(sessionA);
    const prepareSignOut = vi.fn(async () => undefined);
    const revokeToken = vi.fn(async () => undefined);
    const afterCleared = vi.fn(async () => undefined);
    await expect(retireRefusedSession(sessionA, { prepareSignOut, revokeToken, clearLocally, afterCleared })).resolves.toEqual({ cleared: true, revoked: true });
    expect(prepareSignOut).toHaveBeenCalledWith(sessionA);
    expect(revokeToken).toHaveBeenCalledWith("session-a-token");
    expect(afterCleared).toHaveBeenCalledWith(true);
    expect(slot.session).toBeNull();
  });

  it("leaves a replacement session another tab persisted in place and revokes only the refused token", async () => {
    const { slot, clearLocally } = slotHolding(sessionB);
    const revokeToken = vi.fn(async () => undefined);
    const afterCleared = vi.fn(async () => undefined);
    await expect(retireRefusedSession(sessionA, { prepareSignOut: async () => undefined, revokeToken, clearLocally, afterCleared })).resolves.toEqual({ cleared: false, revoked: true });
    expect(revokeToken).toHaveBeenCalledTimes(1);
    expect(revokeToken).toHaveBeenCalledWith("session-a-token");
    expect(afterCleared).toHaveBeenCalledWith(false);
    expect(slot.session).toBe(sessionB);
  });

  it("runs every step even when an earlier one fails, and reports a throwing clear as not cleared", async () => {
    const { slot, clearLocally } = slotHolding(sessionA);
    const revokeToken = vi.fn(async () => { throw new Error("offline"); });
    const afterCleared = vi.fn(async () => undefined);
    await expect(retireRefusedSession(sessionA, {
      prepareSignOut: async () => { throw new Error("rpc refused"); }, revokeToken, clearLocally, afterCleared,
    })).resolves.toEqual({ cleared: true, revoked: false });
    expect(revokeToken).toHaveBeenCalledWith("session-a-token");
    expect(slot.session).toBeNull();
    const sweep = vi.fn(async () => undefined);
    await expect(retireRefusedSession(sessionA, {
      prepareSignOut: async () => undefined, revokeToken: async () => undefined,
      clearLocally: () => { throw new Error("storage quota exceeded"); }, afterCleared: sweep,
    })).resolves.toEqual({ cleared: false, revoked: true });
    expect(sweep).toHaveBeenCalledWith(false);
  });
});
