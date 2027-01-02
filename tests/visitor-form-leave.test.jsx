// The forms a visitor fills in without an account (#15831, part 6). There is
// nobody to keep the words for, so leaving asks (src/lib/unsentForm.js) and
// nothing is stored: not in the browser, not in the address, and not for the
// next person on the same page. tests/member-read-forms-drafts.test.jsx has
// the forms of a person who is signed in.
import { readFileSync } from "node:fs";
import { demoSurveyReleaseFiles } from "./helpers/demo-survey-release.js";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateOrganizationGate } from "../src/features/openSignup/CreateOrganizationGate.jsx";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { OpenSignupView } from "../src/views/OpenSignupView.jsx";
import { RequestInviteView } from "../src/views/RequestInviteView.jsx";
const state = vi.hoisted(() => ({ rpc: null, account: null }));
vi.mock("../src/lib/demoOrigin.js", async (original) => ({ ...await original(), resolveAppSurface: () => "saas" }));
vi.mock("../src/lib/supabase.js", () => {
  const rpc = (...args) => state.rpc(...args);
  return {
    appBackendKind: "live", appBackendIsSampleProject: false, appSupabase: null, hasAppBackend: true, appAuthStorageKey: null, appAuthStorageUnavailable: false,
    createPublicReadClient: () => ({ rpc }),
    supabase: { rpc, auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: (listener) => { state.account = listener; return { data: { subscription: { unsubscribe() {} } } }; } } },
  };
});

const TEXT = "Something the visitor wrote";
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const type = (field, value) => fireEvent.change(field, { target: { value } });
const reloadAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state]);
const typedNow = () => [...document.querySelectorAll("input, textarea")].map((field) => field.value);
const reply = (payload, status = 200) => ({ ok: status < 300, status, json: async () => payload });
// This edition publishes no legal release yet; the forms open on a fictional one.
const release = demoSurveyReleaseFiles().stampText;
const released = { pendingDirectoryPresent: true, pendingTexts: [], stampText: release };
const accept = vi.fn(async (url) => {
  if (!String(url).startsWith("/api/legal-pack")) return reply({ accepted: true });
  const { release: { migrationId, gatedPaths } } = JSON.parse(release);
  const ids = [...new Set([migrationId, ...gatedPaths.map((path) => path.releaseId)])];
  return reply({ stampJson: JSON.stringify(JSON.parse(release)), liveReleaseIds: ids, verifiedPackReleaseIds: ids });
});
const field = (selector) => () => waitFor(() => { const found = document.querySelector(selector); expect(found).toBeTruthy(); return found; });
const set = (values) => { for (const [name, value] of Object.entries(values)) type(document.querySelector(`[name="${name}"]`), value); };
const consent = () => fireEvent.click(document.querySelector('[name="consent"]'));

const PAGES = [
  { page: "asking for an invitation", node: () => <RequestInviteView fetcher={accept} />, open: field('textarea[name="note"]'),
    rest: () => set({ name: "Rosa Example", email: "rosa@example.org", organization: "Example Local" }) },
  { page: "signing up", node: () => <OpenSignupView available siteKey="k" fetcher={accept} loadWidget={() => new Promise(() => {})} />, open: field('input[name="email"]') },
];

beforeAll(() => loadLanguage("es"));
beforeEach(() => { window.scrollTo = vi.fn(); window.history.replaceState({}, "", "/visitor-page"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); window.history.replaceState({}, "", "/"); });
const show = (node, lang) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

describe.each(["en", "es"].flatMap((lang) => PAGES.map((page) => ({ ...page, lang }))))("$page ($lang)", ({ node, open, rest, lang }) => {
  it("asks before a reload, a link or a closed tab, only while something is typed, and stores nothing", async () => {
    show(node(), lang);
    const input = await open();
    expect(reloadAsks()).toBe(false);
    type(input, "   ");
    expect(reloadAsks()).toBe(false);
    type(input, TEXT);
    expect(reloadAsks()).toBe(true);
    expect(stored()).not.toContain(TEXT);
    // A link the site follows inside the page opens as a page of its own, so
    // the browser asks there too.
    expect(allowWorkspaceNavigation("/visitor-page#next")).toBe(false);
    expect(window.location.hash).toBe("#next");
    type(input, "");
    expect(reloadAsks()).toBe(false);
    expect(allowWorkspaceNavigation("/chapters")).toBe(true);
  });

  it("holds nothing for the next person who opens the page", async () => {
    const first = show(node(), lang);
    type(await open(), TEXT);
    first.unmount();
    expect(reloadAsks()).toBe(false);
    show(node(), lang);
    expect(await open()).toHaveValue("");
  });

  if (!rest) return;
  it("does not ask once the request was sent", async () => {
    show(node(), lang);
    const input = await open();
    type(input, TEXT);
    rest();
    expect(reloadAsks()).toBe(true);
    await act(async () => { fireEvent.submit(input.closest("form")); });
    await settle();
    expect(document.querySelector('[role="status"]')).toBeTruthy();
    expect(reloadAsks()).toBe(false);
    expect(typedNow()).not.toContain(TEXT);
  });
});

describe.each(["en", "es"])("the name of a new organization (%s)", (lang) => {
  const tr = (key, vars) => t(lang, key, vars);
  it("is asked about before Sign out and a reload, and not once the organization exists", async () => {
    const signOut = vi.fn();
    const created = vi.fn(() => { expect(reloadAsks()).toBe(false); });
    show(<CreateOrganizationGate client={{ rpc: async (name) => (name === "create_my_organization" ? { data: { status: "created", organizationId: "o" }, error: null } : { data: { available: false }, error: null }) }} onCreated={created} onSignOut={signOut} />, lang);
    const name = await field('input[name="organizationName"]')();
    type(name, TEXT);
    expect(reloadAsks()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: tr("createOrg.signOut") }));
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveAccessibleName(tr("leave.title", { list: tr("createOrg.leave") }));
    fireEvent.click(screen.getByRole("button", { name: tr("confirmAction.cancel") }));
    expect(name).toHaveValue(TEXT);
    await act(async () => { fireEvent.submit(name.closest("form")); });
    await settle();
    expect(created).toHaveBeenCalledOnce();
  });
});

