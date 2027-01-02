import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { loadLanguage, t } from "../src/lib/i18n.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness({ messageActions: true });
});
vi.mock("../src/lib/supabase.js", async original => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));
vi.mock("../src/lib/memberSessionLoader.js", async original => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(...args) {
    let loader;
    loader = implementation.createMemberSessionLoader(backend.scopedClient(args[1], () => loader), args[1], { ...args[2], concurrency: 8 });
    backend.state.loader = loader;
    return loader;
  } };
});

// Hold the destination at the route's Suspense boundary, or fail it after
// the visit starts. The App, history, keeper and filing remain real.
vi.mock("../src/views/AppointmentsView.jsx", () => ({
  AppointmentsView() {
    backend.state.destinationDrawn = true;
    throw backend.state.destination;
  },
}));
const { client, state } = backend;
const { from, rpc } = client;
beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  vi.stubGlobal("matchMedia", query => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} }));
  localStorage.clear(); sessionStorage.clear();
  window.scrollTo = vi.fn(); window.history.replaceState({}, "", "/m");
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  Object.assign(client, { from, rpc });
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

async function start(lang, staff, path) {
  await loadLanguage(lang);
  const tr = (key, vars) => t(lang, key, vars);
  const rows = {
    "rpc:get_member_organization_configuration": { organizationId, regionalFormats: { country: "US" } },
    "rpc:get_my_chapter_memberships": [{ chapterId, organizationId, selected: true, roles: staff ? ["steward"] : [], chapterRoles: staff ? ["steward"] : [], organizationRoles: [] }],
    "table:organization_case_types": [{ type_key: "Other", label_en: "Other", label_es: "Otro", active: true }],
    "table:member_cases": [],
  };
  Object.assign(state, {
    session: identity("model-a"),
    profiles: Object.fromEntries(["model-a", "model-b"].map(id => [id,
      { id, first_name: id === "model-a" ? "Model" : "Nova", full_name: id === "model-a" ? "Model Viewer" : "Nova Viewer",
        initials: "MT", language: lang, chapter_id: chapterId }])),
    loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, errors: {},
    subscribers: [], namedSubscribers: {}, feeds: [], rows,
  });
  const creates = [], readers = [], checks = [], access = {};
  client.rpc = (name, args) => {
    if (name === "get_my_chapter_memberships") {
      checks.push(name);
      if (access.holdNextSelection) {
        access.holdNextSelection = false;
        access.frozen = structuredClone(rows["rpc:get_my_chapter_memberships"]);
        return new Promise(resolve => {
          access.releaseSelection = (error = null) => resolve({ data: error ? null : access.frozen, error });
        });
      }
      if (access.reply) return Promise.resolve(access.reply);
    }
    if (name === "open_member_case") return new Promise(resolve => creates.push({ args, resolve }));
    if (name === "get_my_case_reader_status") {
      readers.push(args.p_case_id);
      if (args.p_case_id && access.coverage) return access.coverage();

      return Promise.resolve({ data: { canOpen: false, stewardMessages: true }, error: null });
    }
    if (name === "get_chapter_leadership") access.leadership = (access.leadership ?? 0) + 1;
    return rpc(name, args);
  };
  window.history.replaceState({}, "", path);
  render(<App />);
  if (path === "/m/voice") await screen.findByLabelText(tr("bevoice.composerTitle"), {}, { timeout: 4000 });
  else
  await screen.findByRole("heading", { name: /Model/ }, { timeout: 4000 });
  return { creates, readers, rows, tr, checks, access };
}
const chapterId = "chapter-model", organizationId = "organization-model", resource = "table:member_cases";
function identity(id) {
  const session_id = "00000000-0000-4000-8000-00000000000" + (id === "model-a" ? "1" : "2");
  return { user: backend.user(id), access_token: "fiction." + btoa(JSON.stringify({ session_id })) + ".fixture" };
}
const title = "Fictional schedule", reference = "GR-2026-777", caseId = "00000000-0000-4000-8000-000000000099";
const receipt = { caseId, chapterId, reference, awardedPoints: 1, assigned: false };
const list = () => state.operations.filter(o => o.resource === resource);
const w = part => "caseIntake.wizard." + part;
const dialog = () => screen.getByRole("dialog");
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 0)); });
async function press(node) {
  expect(node).toBeVisible();
  expect(node).toBeEnabled();
  expect(node.closest("[inert],[aria-hidden=true],[aria-disabled=true]")).toBeNull();
  if (screen.queryByRole("dialog")) expect(dialog()).toContainElement(node);
  await act(async () => { fireEvent.click(node); });
}
async function file({ tr, creates }) {
  await press(await screen.findByRole("button", { name: tr("mcases.startNewCase") }));
  const field = within(dialog()).getByLabelText(tr("caseIntake.title"));
  expect(field).toHaveValue("");
  fireEvent.change(field, { target: { value: title } });
  for (let i = 0; i < 3; i++) await press(within(dialog()).getByRole("button", { name: tr(w("next")) }));
  await waitFor(() => expect(dialog().querySelector("[data-case-readers=nobody]")).toBeVisible());
  const old = creates.length;
  await press(within(dialog()).getByRole("button", { name: tr("cases.createCase") }));
  await waitFor(() => expect(creates.length).toBe(old + 1));
  expect(creates.at(-1).args).toMatchObject({ p_expected_chapter_id: chapterId,
    p_acting_role: "member", p_member_id: null, p_title: title, p_case_type: "Other" });
}
const row = { id: caseId, reference, title, chapter_id: chapterId, user_id: "model-a", organization_id: organizationId,
  status: "active", case_type: "Other", step: "Step 1", steward_user_id: null, updated_at: "2026-12-29T12:00:00Z" };

function directCases(h) {
  // The session loader supplies list reads. Direct per-case reads are separate,
  // even while the list is stale. Only the original member can read this row.
  client.from = table => {
    if (table !== "member_cases") return from(table);
    const filters = [];
    const query = new Proxy({}, { get(_target, key) {
      if (key === "then") return (resolve, reject) => {
        // The look for an earlier filing before a second attempt: none is there.
        if (filters.some(([op]) => op === "limit")) return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        h.direct.push(filters);
        const item = h.second && filters.some(([, k, v]) => k === "id" && v === h.second.id) ? h.second : row;
        const allowed = h.landed && state.session.user.id === row.user_id
          && filters.filter(([op]) => op === "eq").every(([, k, v]) => item[k] === v);
        const columns = filters.find(([op]) => op === "select")[1].split(",");
        const data = allowed ? Object.fromEntries(columns.map(k => [k, item[k]])) : null;
        if (h.directReply) return Promise.resolve(h.directReply).then(resolve, reject);
        return (h.holdDirect ? new Promise(done => { h.release = () => done({ data, error: null }); })
          : Promise.resolve({ data, error: null })).then(resolve, reject);
      };
      return (...args) => { filters.push([key, ...args]); return query; };
    } });
    return query;
  };
}
async function traverse(method, path) {
  await act(async () => {
    await new Promise(resolve => {
      window.addEventListener("popstate", () => resolve(), { once: true });
      window.history[method]();
    });
  });
  await settle();
  expect(location.pathname).toBe(path);
}
async function away(lang, staff = false, path = "/m") {
  const h = await start(lang, staff, path);
  h.direct = [];
  directCases(h);
  const link = screen.getByRole("link", { name: h.tr("nav.cases") });
  expect(link).toHaveAttribute("href", "/m/cases");
  await press(link);
  await file(h);
  expect(within(dialog()).getByRole("button", { name: h.tr("dialogs.close") })).toBeDisabled();
  expect(h.readers).toEqual([null]);
  await traverse("back", path);
  if (path === "/m") expect(await screen.findByRole("heading", { name: /Model/ })).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(h.creates).toHaveLength(1);
  return h;
}
async function answer(h, data = receipt) {
  h.landed = true;
  await act(async () => h.creates[0].resolve({ data, error: null }));
  await settle();
  expect(h.creates).toHaveLength(1);
}
const message = (h, key) => h.tr(w(key), { page: h.tr("nav.myCases"), reference });
const refresh = h => screen.queryByRole("button", { name: message(h, "refreshCases") });
async function back(h) {
  await traverse("forward", "/m/cases");
  await screen.findByRole("button", { name: h.tr("mcases.startNewCase") });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: h.tr(w("resume")) })).toBeNull();
}
function missing(h) {
  expect(screen.getByText(message(h, "openMissing"))).toBeVisible();
  expect(screen.getByText(message(h, "reference"))).toBeVisible();
  expect(refresh(h)).toBeVisible();
  expect(document.body).not.toHaveTextContent(title);
  expect(document.body).not.toHaveTextContent(caseId);
  expect(document.body).not.toHaveTextContent(h.tr("mcases.emptyTitle"));
  expect(document.querySelector("[data-case-readers=nobody]")).toBeVisible();
  // #17086: of two lines that arrive together Orca says one. What became of the case and
  // that nobody can open it, with its deadlines still running, are one line.
  const spoken = document.querySelector("[data-case-readers=nobody]").closest('[aria-live="polite"][aria-atomic="true"]');
  expect(spoken).toContainElement(screen.getByText(message(h, "openMissing")));
  expect(spoken).toContainElement(screen.getByText(message(h, "reference")));
  expect(spoken.querySelector("[aria-live], [role=status], [role=alert]")).toBeNull();
  expect(h.readers.at(-1)).toBe(caseId);
  const contact = h.tr("caseReaders.contact.steward");
  expect(screen.getByRole("button", { name: contact })).toBeVisible();
  expect(document.body).toHaveTextContent(h.tr("caseReaders.nobody", { contact }));
  expect(h.creates).toHaveLength(1);
}
function hidden(h) {
  expect(document.body).not.toHaveTextContent(reference);
  expect(document.body).not.toHaveTextContent(caseId);
  expect(document.body).not.toHaveTextContent(message(h, "openMissing"));
  expect(h.readers).toEqual([null]);
}
async function openRow(h) {
  const item = await screen.findByRole("button", { name: /Fictional schedule/ });
  expect(refresh(h)).toBeNull();
  expect(screen.queryByText(message(h, "openMissing"))).toBeNull();
  expect(screen.getByText(reference, { exact: false })).toBeVisible();
  await press(item);
  await waitFor(() => expect(dialog().querySelector("[data-case-readers=nobody]")).toBeVisible());
  expect(dialog()).toHaveTextContent(reference);
  expect(h.creates).toHaveLength(1);
}
async function switchMember() {
  state.session = identity("model-b");
  await act(async () => state.auth("SIGNED_IN", state.session));
  await screen.findByRole("heading", { name: /Nova/ });
  expect(state.loader.userId).toBe("model-b");
}

for (const lang of ["en", "es"]) {
  // Freeze the membership answer after coverage, not the preflight. Changing
  // the remote selection leaves both the session and the local chapter alone.
  for (const contact of [false, true]) {
    it(lang + " focus supersedes final chapter reply " + (contact ? "on contact" : "on receipt"), async () => {
      const h = await away(lang);
      if (contact) {
        await answer(h);
        missing(h);
      }
      h.access.coverage = () => {
        h.access.holdNextSelection = true;
        return Promise.resolve({ data: { canOpen: false, stewardMessages: true }, error: null });
      };
      if (contact) await press(screen.getByRole("button", { name: h.tr("caseReaders.contact.steward") }));
      else await answer(h);
      expect(h.access.frozen[0].chapterId).toBe(chapterId);
      expect(document.body).not.toHaveTextContent(reference);
      const count = h.checks.length;
      h.access.reply = { data: [{ selected: true, chapterId: "elsewhere", organizationId }], error: null };
      const added = [];
      const observer = new MutationObserver(records => {
        for (const record of records) for (const node of record.addedNodes) added.push(node.textContent);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      try {
        await act(async () => window.dispatchEvent(new Event("focus")));
        await act(async () => h.access.releaseSelection());
        await settle();
        expect(location.pathname).toBe("/m");
        expect(added.join(" ")).not.toContain(reference);
        expect(document.body).not.toHaveTextContent(reference);
        expect(document.querySelector("[data-case-readers]")).toBeNull();
        expect(refresh(h)).toBeNull();
        expect(h.checks).toHaveLength(count + 1);
        expect(h.creates).toHaveLength(1);
      } finally { observer.disconnect(); }
    }, 10000);
  }

  it(lang + " returning during coverage replaces the old open answer with the fresh warning", async () => {
    const h = await away(lang);
    h.access.coverage = () => new Promise(resolve => {
      h.release = () => resolve({ data: { canOpen: true }, error: null });
    });
    await answer(h);
    expect(h.readers).toEqual([null, caseId]);
    await back(h);
    expect(document.body).not.toHaveTextContent(reference);
    expect(h.readers).toEqual([null, caseId]);
    h.access.coverage = null; // The last reader has gone since the frozen read.
    await act(async () => h.release());
    await settle();
    missing(h);
    expect(h.readers).toEqual([null, caseId, caseId]);
  }, 10000);

  for (const outcome of ["old denial", "old failure", "old success"]) {
    it(lang + " coalesces visibility and focus after " + outcome + " without replaying contact", async () => {
      const h = await away(lang);
      await answer(h);
      missing(h);
      h.access.coverage = () => {
        h.access.holdNextSelection = true;
        return Promise.resolve({ data: { canOpen: false, stewardMessages: true }, error: null });
      };
      await press(screen.getByRole("button", { name: h.tr("caseReaders.contact.steward") }));
      expect(h.access.frozen[0].chapterId).toBe(chapterId);
      h.access.coverage = null;
      const before = h.direct.length;
      expect(document.visibilityState).toBe("visible");
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("focus"));
      });
      expect(h.direct).toHaveLength(before);
      const error = outcome === "old success" ? null : { code: outcome === "old denial" ? "42501" : "503" };
      await act(async () => h.access.releaseSelection(error));
      await settle();
      expect(location.pathname).toBe("/m");
      missing(h);
      expect(h.direct).toHaveLength(before + 1);
      expect(h.readers).toEqual([null, caseId, caseId, caseId]);
    }, 10000);
  }

  it(lang + " visible invalidates an old reader before its leadership follow-up", async () => {
    const h = await away(lang);
    h.access.coverage = () => new Promise(resolve => {
      h.release = () => resolve({ data: { canOpen: false, stewardMessages: false }, error: null });
    });
    await answer(h);
    const calls = h.access.leadership;
    h.access.coverage = null;
    expect(document.visibilityState).toBe("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => h.release());
    await settle();
    expect(h.access.leadership).toBe(calls);
    missing(h);
    expect(h.readers).toEqual([null, caseId, caseId]);
  }, 10000);

  it(lang + " characterizes generic route retry followed by dedicated refresh", async () => {
    const h = await away(lang);
    state.fail = resource;
    await answer(h);
    missing(h);
    state.fail = null;
    state.holdResource = resource;
    const before = list().length;
    await press(screen.getByRole("button", { name: h.tr("app.tryAgain") }));
    const held = () => state.pending.filter(o => o.resource === resource);
    expect(held()).toHaveLength(1);
    const first = held()[0];
    h.rows[resource] = [row];
    await press(refresh(h));
    await settle();
    expect(held()).toHaveLength(2);
    const second = held()[1];
    expect(second.epoch).toBeGreaterThan(first.epoch);
    expect(refresh(h)).toHaveAttribute("aria-busy", "true");
    fireEvent.click(refresh(h));
    await settle();
    state.holdResource = null;
    await act(async () => second.resolve({ data: second.data, error: null }));
    await act(async () => first.resolve({ data: first.data, error: null }));
    await settle();

    expect(list()).toHaveLength(before + 2);
    expect(h.creates).toHaveLength(1);
    await back(h);
    await openRow(h);
  }, 10000);


  it(lang + " keeps the focused Voice draft in place", async () => {
    const h = await away(lang, false, "/m/voice");
    const editor = await screen.findByLabelText(h.tr("bevoice.composerTitle"));
    expect(document.querySelector("[data-restored-draft]")).toBeNull();
    editor.focus();
    fireEvent.change(editor, { target: { value: "Other unsaved words" } });
    const blurred = vi.fn();
    editor.addEventListener("blur", blurred);
    await answer(h);
    expect(editor).toHaveFocus();
    expect(editor).toHaveValue("Other unsaved words");
    expect(blurred).not.toHaveBeenCalled();
    expect(document.querySelector("[data-restored-draft]")).toBeNull();
    missing(h);
  }, 10000);

  it(lang + " an older list check that fails leaves a newer answer in place", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    h.access.holdNextSelection = true;
    await press(refresh(h));
    await act(async () => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(screen.getByText(message(h, "openMissing"))).toBeVisible();
    await act(async () => h.access.releaseSelection({ code: "503" }));
    await settle();
    expect(screen.queryByText(h.tr(w("awayUnverified")))).toBeNull();
    expect(screen.getByText(message(h, "casesRefreshFailed"))).toBeVisible();
    missing(h);
  }, 10000);

  it(lang + " confirms a second attempt that succeeds after the worker left", async () => {
    const h = await start(lang);
    h.direct = [];
    directCases(h);
    await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
    await file(h);
    await act(async () => h.creates[0].resolve({ data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 }));
    await settle();
    await press(within(dialog()).getByRole("button", { name: h.tr("caseIntake.openAgainAnyway") }));
    await waitFor(() => expect(h.creates).toHaveLength(2));
    await traverse("back", "/m");
    h.landed = true;
    await act(async () => h.creates[1].resolve({ data: receipt, error: null }));
    await settle();
    expect(screen.getByText(message(h, "openMissing"))).toBeVisible();
    expect(screen.getByText(message(h, "reference"))).toBeVisible();
    expect(document.querySelector("[data-case-readers=nobody]")).toBeVisible();
    expect(h.creates).toHaveLength(2);
  }, 10000);

  // #15912: the case is created while its form is open. The form shows the number
  // only after it has checked the case, and the member leaves before that.
  for (const mode of ["still running", "failed", "closed first", "passed"]) {
    it(lang + " leaving after the case was created, its check " + mode, async () => {
      const h = await start(lang);
      h.direct = [];
      directCases(h);
      await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
      await file(h);
      if (mode === "still running") h.holdDirect = true;
      if (mode === "failed" || mode === "closed first") h.directReply = { data: null, error: { code: "503" } };
      await answer(h);
      expect(h.direct).toHaveLength(1);
      if (mode === "passed") expect(dialog()).toHaveTextContent(reference);
      else expect(dialog()).not.toHaveTextContent(reference);
      if (mode === "closed first") {
        await press(within(dialog()).getAllByRole("button", { name: h.tr("dialogs.close") })[0]);
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      }
      h.holdDirect = false;
      h.directReply = null;
      await traverse("back", "/m");
      expect(await screen.findByRole("heading", { name: /Model/ })).toBeVisible();
      if (mode === "passed") {
        // The member read the number in the window: nothing is said twice.
        expect(document.body).not.toHaveTextContent(reference);
        expect(refresh(h)).toBeNull();
        return;
      }
      missing(h);
      if (h.release) await act(async () => h.release());
      missing(h);
      h.rows[resource] = [row];
      await press(refresh(h));
      await press(screen.getByRole("button", { name: message(h, "checkCases") }));
      await openRow(h);
    }, 10000);
  }

  // #15912: the member throws away what the page still holds of a filing. The case
  // itself was created, or may have been, and they read that before they file again.
  async function closeAndDiscard(h, button) {
    await press(within(dialog()).getAllByRole("button", { name: h.tr("dialogs.close") })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await press(screen.getByRole("button", { name: h.tr(button) }));
    await press(within(dialog()).getByRole("button", { name: h.tr("leave.discard") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await settle();
    expect(screen.queryByRole("button", { name: h.tr(w("resume")) })).toBeNull();
    expect(document.body).not.toHaveTextContent(h.tr("mcases.emptyTitle"));
  }
  it(lang + " names the created case when its local details are thrown away after a failed check", async () => {
    const h = await start(lang);
    h.direct = [];
    directCases(h);
    await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
    await file(h);
    h.directReply = { data: null, error: { code: "503" } };
    await answer(h);
    h.directReply = null;
    await closeAndDiscard(h, w("discardFiling"));
    missing(h);
    // Another page and back: it is still said until the list has the case.
    await traverse("back", "/m");
    missing(h);
    await back(h);
    missing(h);
    h.rows[resource] = [row];
    await press(refresh(h));
    await openRow(h);
  }, 10000);

  it(lang + " says that a case may have been created when the draft of an unanswered filing is thrown away", async () => {
    const h = await start(lang);
    h.direct = [];
    directCases(h);
    await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
    await file(h);
    await act(async () => h.creates[0].resolve({ data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 }));
    await settle();
    await closeAndDiscard(h, "caseIntake.discardDraft");
    const said = () => screen.queryByText(message(h, "discardedUnanswered"));
    expect(said()).toBeVisible();
    await traverse("back", "/m");
    expect(said()).toBeVisible();
    await back(h);
    expect(said()).toBeVisible();
    expect(document.body).not.toHaveTextContent(h.tr("mcases.emptyTitle"));
    const reads = list().length;
    state.fail = resource;
    await press(refresh(h));
    expect(screen.getByText(h.tr(w("awayUnverified")))).toBeVisible();
    state.fail = null;
    await press(refresh(h));
    expect(list()).toHaveLength(reads + 2);
    expect(screen.getByText(message(h, "casesRefreshed"))).toBeVisible();
    expect(said()).toBeVisible();
    await press(screen.getByRole("button", { name: h.tr("dialogs.close") }));
    expect(said()).toBeNull();
    expect(document.body).toHaveTextContent(h.tr("mcases.emptyTitle"));
    expect(h.creates).toHaveLength(1);
  }, 10000);

  // The first filing may exist. What became of a second one never takes its place.
  const lost = { data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 };
  async function discardUnanswered(h, sent) {
    await file(h);
    await act(async () => h.creates[sent].resolve(lost));
    await settle();
    await closeAndDiscard(h, "caseIntake.discardDraft");
  }
  for (const second of ["refused", "unanswered"]) {
    it(lang + " keeps the warning about a filing that was thrown away when the next one is " + second, async () => {
      const h = await start(lang);
      h.direct = [];
      directCases(h);
      await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
      await discardUnanswered(h, 0);
      await file(h);
      await traverse("back", "/m");
      const unsure = () => screen.queryAllByText(message(h, "discardedUnanswered"));
      const next = () => screen.queryAllByText(message(h, "awayUnanswered"));
      expect(unsure()).toHaveLength(1);
      await act(async () => h.creates[1].resolve(second === "refused" ? { data: null, error: { code: "42501", message: "not authorized" }, status: 403 } : lost));
      await settle();
      const refused = () => screen.queryByText((_text, node) => node.tagName === "P" && node.textContent.startsWith(h.tr(w("notOpened"))));
      if (second === "refused") expect(refused()).toBeVisible();
      else expect(refused()).toBeNull();
      // Two filings, two sentences: the one sent earlier, and this one.
      expect(unsure()).toHaveLength(1);
      expect(next()).toHaveLength(second === "unanswered" ? 1 : 0);
      await traverse("forward", "/m/cases");
      await screen.findByRole("button", { name: h.tr("mcases.startNewCase") });
      expect(unsure()).toHaveLength(1);
      expect(document.body).not.toHaveTextContent(h.tr("mcases.emptyTitle"));
      await traverse("back", "/m");
      const panel = unsure()[0].closest("section");
      await press(within(panel).getByRole("button", { name: h.tr("dialogs.close") }));
      expect(unsure()).toHaveLength(0);
      expect(h.creates).toHaveLength(2);
    }, 10000);
  }

  it(lang + " does not carry the answer of a list check to another page or another notice", async () => {
    const h = await start(lang);
    h.direct = [];
    directCases(h);
    await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
    await discardUnanswered(h, 0);
    await press(refresh(h));
    const refreshed = () => screen.queryByText(message(h, "casesRefreshed"));
    expect(refreshed()).toBeVisible();
    await discardUnanswered(h, 1);
    expect(refreshed()).toBeNull();
    await press(refresh(h));
    expect(refreshed()).toBeVisible();
    await traverse("back", "/m");
    expect(refreshed()).toBeNull();
    expect(screen.getByText(message(h, "discardedUnanswered"))).toBeVisible();
  }, 10000);

  it(lang + " does not throw a filing away while its answer is still on the way", async () => {
    const h = await away(lang);
    await traverse("forward", "/m/cases");
    const button = await screen.findByRole("button", { name: h.tr("caseIntake.discardDraft") });
    expect(screen.getByText(h.tr(w("sendingPaused")))).toBeVisible();
    expect(button).toHaveAttribute("aria-busy", "true");
    fireEvent.click(button);
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(h.tr(w("sendingPaused")))).toBeVisible();
  }, 10000);

  it(lang + " never names a case left unchecked to the next account", async () => {
    const h = await start(lang);
    h.direct = [];
    directCases(h);
    await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
    await file(h);
    h.holdDirect = true;
    await answer(h);
    state.session = identity("model-b");
    await act(async () => state.auth("SIGNED_IN", state.session));
    await waitFor(() => expect(state.loader.userId).toBe("model-b"));
    h.holdDirect = false;
    await act(async () => h.release());
    await settle();
    expect(document.body).not.toHaveTextContent(reference);
    expect(refresh(h)).toBeNull();
  }, 10000);

  it(lang + " refuses a stale chapter before dispatching list recovery", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    const before = list().length;
    h.access.reply = { data: [{ selected: true, chapterId: "other", organizationId }], error: null };
    await press(refresh(h));
    expect(list()).toHaveLength(before);
    expect(document.body).not.toHaveTextContent(reference);
    expect(refresh(h)).toBeNull();
  }, 10000);

  it(lang + " a delayed contact press does not navigate after a round trip", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    h.holdDirect = true;
    await press(screen.getByRole("button", { name: h.tr("caseReaders.contact.steward") }));
    expect(h.direct).toHaveLength(2);
    await back(h);
    await traverse("back", "/m");
    h.holdDirect = false; // Only the old visit's direct read was held.
    await act(async () => h.release());
    expect(location.pathname).toBe("/m");
    missing(h);
  }, 10000);

  it(lang + " refreshes the list without refreshing the Home notices", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    const home = () => state.operations.filter(o => o.resource === "table:member_events").length;
    const reads = list().length, initial = home();
    expect(initial).toBeGreaterThan(0);
    await press(refresh(h));
    expect(list()).toHaveLength(reads + 1);
    expect(home()).toBe(initial);
    expect(screen.getByText(message(h, "casesRefreshed"))).toBeVisible();
  }, 10000);

  it(lang + " list timeout allows one retry and ignores the old reply", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    state.holdResource = resource;
    const before = list().length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await press(refresh(h));
    const read = state.pending.find(o => o.resource === resource);
    expect(read).toBeDefined();
    await act(async () => vi.advanceTimersByTimeAsync(11000));
    vi.useRealTimers();
    expect(screen.getByText(message(h, "casesRefreshFailed"))).toBeVisible();
    state.holdResource = null;
    h.rows[resource] = [row];
    await press(refresh(h));
    await act(async () => read.resolve({ data: read.data, error: null }));
    expect(list()).toHaveLength(before + 2);
    await back(h);
    await openRow(h);
  }, 10000);

  it(lang + " old list status does not follow a second receipt", async () => {
    const h = await away(lang);
    await answer(h);
    await back(h);
    missing(h);
    await press(refresh(h));
    expect(screen.getByText(message(h, "casesRefreshed"))).toBeVisible();
    await file(h);
    await traverse("back", "/m");
    const second = { ...receipt, caseId: caseId.slice(0, -1) + "8", reference: "GR-2026-778" };
    h.second = { ...row, id: second.caseId, reference: second.reference };
    await act(async () => h.creates[1].resolve({ data: second, error: null }));
    await settle();
    expect(screen.getByText(message(h, "reference"))).toBeVisible();
    expect(screen.getByText(h.tr(w("reference"), { reference: second.reference }))).toBeVisible();
    expect(screen.queryByText(message(h, "casesRefreshed"))).toBeNull();
    const before = list().length;
    h.rows[resource] = [row, h.second];
    await press(refresh(h));
    expect(list()).toHaveLength(before + 1);
    expect(refresh(h)).toBeNull();
    expect(h.creates).toHaveLength(2);
  }, 10000);

  it(lang + " a delayed contact lookup cannot cross an account change", async () => {
    const h = await away(lang);
    h.access.coverage = () => new Promise(resolve => {
      h.release = () => resolve({ data: { canOpen: false, stewardMessages: false }, error: null });
    });
    await answer(h);
    expect(h.readers.filter(Boolean)).toEqual([caseId]);
    await switchMember();
    const before = h.access.leadership;
    await act(async () => h.release());
    expect(h.access.leadership).toBe(before);
    expect(document.body).not.toHaveTextContent(reference);
    expect(refresh(h)).toBeNull();
  }, 10000);


  for (const mode of ["stalled", "failed"]) {
    it(lang + " recovers outside a " + mode + " destination", async () => {
      const h = await away(lang);
      state.destinationDrawn = false;
      window.fetch.mockResolvedValue({ ok: true, redirected: false });
      state.destination = mode === "stalled" ? new Promise(() => {})
        : Object.assign(new Error("fictional offline chunk"), { name: "ChunkLoadError" });
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      await press(screen.getByRole("link", { name: h.tr("nav.appointments") }));
      await waitFor(() => expect(state.destinationDrawn).toBe(true));
      if (mode === "failed") expect(await screen.findByText(h.tr("app.viewLoadFailedTitle"))).toBeVisible();
      errors.mockRestore();
      expect(window.fetch.mock.calls.filter(([, opts]) => opts?.method === "HEAD")).toHaveLength(0);
      await answer(h);
      missing(h);
      const before = list().length;
      h.rows[resource] = [row];
      await press(refresh(h));
      expect(list()).toHaveLength(before + 1);
      expect(location.pathname).toBe("/m/appointments");
      expect(sessionStorage.getItem("ug.chunkReload")).toBeNull();
      await press(screen.getByRole("button", { name: message(h, "checkCases") }));
      await openRow(h);
    }, 10000);
  }

  it(lang + " opens Messages only by a verified contact press", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    await press(screen.getByRole("button", { name: h.tr("caseReaders.contact.steward") }));
    await waitFor(() => expect(location.pathname).toBe("/m/messages"));
    expect(h.creates).toHaveLength(1);
  }, 10000);

  for (const mode of ["no row", "read failure", "membership unavailable", "timeout"]) {
    it(lang + " hides details and retries a transient " + mode + " without sending", async () => {
      const h = await away(lang);
      if (mode === "no row") h.directReply = { data: null, error: null };
      if (mode === "read failure") h.directReply = { data: null, error: { code: "503" } };
      if (mode === "membership unavailable") h.access.reply = { data: null, error: { code: "503" } };
      if (mode === "timeout") {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        h.holdDirect = true;
        h.landed = true;
        await act(async () => h.creates[0].resolve({ data: receipt, error: null }));
        await act(async () => vi.advanceTimersByTimeAsync(11000));
        vi.useRealTimers();
      } else await answer(h);
      hidden(h);
      const retry = screen.getByRole("button", { name: h.tr(w("retryCaseCheck")) });
      expect(screen.getByText(h.tr(w("awayUnverified")))).toBeVisible();
      h.holdDirect = false;
      h.directReply = null;
      h.access.reply = null;
      await press(retry);
      missing(h);
      if (mode === "timeout") {
        await act(async () => h.release());
        expect(h.readers.filter(Boolean)).toEqual([caseId]);
      }
      await back(h);
      missing(h);
    }, 10000);
  }

  it(lang + " one list read across navigation and repeated presses", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    state.holdResource = resource;
    const before = list().length;
    await press(refresh(h));
    await back(h);
    expect(refresh(h)).toHaveAttribute("aria-busy", "true");
    fireEvent.click(refresh(h));
    await settle();
    expect(list()).toHaveLength(before + 1);
    const read = state.pending.find(o => o.resource === resource);
    state.holdResource = null;
    await act(async () => read.resolve({ data: read.data, error: null }));
    await waitFor(() => expect(refresh(h)).not.toHaveAttribute("aria-busy", "true"));
    missing(h);
  }, 10000);

  for (const mode of ["direct", "coverage", "contact", "focus", "return", "lineage", "denied", "no membership", "reader denied", "wrong row"]) {
    it(lang + " retires on changed access: " + mode, async () => {
      const h = await away(lang);
      h.holdDirect = mode === "direct" || mode === "lineage";
      if (mode === "no membership") h.access.reply = { data: [], error: null };
      if (mode === "wrong row") h.directReply = { data: { id: caseId, user_id: "other",
        chapter_id: chapterId, organization_id: organizationId }, error: null };
      if (mode === "reader denied") h.access.coverage = () => Promise.resolve({ data: null, error: { code: "42501" } });
      if (mode === "denied") h.directReply = { data: null, error: { code: "42501" } };
      if (mode === "coverage") h.access.coverage = () => new Promise(resolve => {
        h.release = () => resolve({ data: { canOpen: false, stewardMessages: false }, error: null });
      });
      await answer(h);
      const leadership = h.access.leadership;
      if (mode === "lineage") {
        state.session = { ...identity("model-a"), access_token: identity("model-b").access_token };
        await act(async () => state.auth("SIGNED_IN", state.session));
      } else if (mode !== "denied") {
        h.access.reply = { data: [{ selected: true, chapterId: "elsewhere", organizationId }], error: null };
      }
      if (mode === "contact") await press(screen.getByRole("button", { name: h.tr("caseReaders.contact.steward") }));
      if (mode === "focus") await act(async () => window.dispatchEvent(new Event("focus")));
      if (mode === "return") await back(h);
      if (["direct", "lineage", "coverage"].includes(mode)) {
        if (mode === "coverage") expect(h.readers.filter(Boolean)).toEqual([caseId]);
        else expect(h.direct).toHaveLength(1);
        await act(async () => h.release());
      }
      await settle();
      expect(document.body).not.toHaveTextContent(reference);
      expect(document.querySelector("[data-case-readers=nobody]")).toBeNull();
      expect(refresh(h)).toBeNull();
      expect(screen.queryByRole("button", { name: h.tr(w("retryCaseCheck")) })).toBeNull();
      expect(h.access.leadership).toBe(leadership);
      expect(location.pathname).not.toBe("/m/messages");
      expect(h.creates).toHaveLength(1);
    }, 10000);
  }

  it(lang + " retires a confirmed notice across a hat round trip", async () => {
    const h = await away(lang, true);
    await answer(h);
    missing(h);
    for (const role of ["steward", "member"]) {
      await press(document.querySelector(".desktop-rail__role-trigger, .desktop-rail__hat-menu-trigger"));
      const choice = document.querySelector("[role=menuitemradio] .desktop-rail__hat-dot--" + role);
      await press(choice.closest("button"));
      await waitFor(() => expect(document.querySelector(".desktop-rail__role-trigger, .desktop-rail__hat-menu-trigger"))
        .toHaveAttribute("aria-expanded", "false"));
      expect(document.body).not.toHaveTextContent(reference);
      expect(refresh(h)).toBeNull();
    }
    expect(h.creates).toHaveLength(1);
  }, 10000);

  it(lang + " answers after return with the window still closed", async () => {
    const h = await away(lang);
    await traverse("forward", "/m/cases");
    await screen.findByRole("button", { name: h.tr(w("resume")) });
    await answer(h);
    missing(h);
    expect(screen.queryByRole("button", { name: h.tr(w("resume")) })).toBeNull();
  }, 10000);

  it(lang + " ignores a list refresh that finishes in a new account", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    state.holdResource = resource;
    h.rows[resource] = [row];
    await press(refresh(h));
    const read = state.pending.find(o => o.resource === resource);
    expect(read).toBeDefined();
    state.holdResource = null;
    h.rows[resource] = [];
    await switchMember();
    await act(async () => read.resolve({ data: read.data, error: null }));
    expect(document.body).not.toHaveTextContent(reference);
    expect(document.body).not.toHaveTextContent(title);
    expect(refresh(h)).toBeNull();
    expect(h.creates).toHaveLength(1);
  }, 10000);
  for (const mode of ["stale", "failed", "failed-once", "clean"]) {
    it(lang + " " + mode + " list after filing away", async () => {
      const h = await away(lang);
      if (mode === "clean") h.rows[resource] = [row];
      if (mode.startsWith("failed")) state.fail = resource;
      await answer(h);
      expect(location.pathname).toBe("/m");
      if (mode !== "clean") {
        missing(h);
        expect(h.direct[0]).toEqual([["select", "id,chapter_id,user_id,organization_id"], ["eq", "id", caseId], ["maybeSingle"]]);
      }
      if (mode === "failed-once") { state.fail = null; h.rows[resource] = [row]; }
      await back(h);
      if (mode === "clean" || mode === "failed-once") return openRow(h);
      missing(h);
      for (const store of [localStorage, sessionStorage]) {
        const stored = JSON.stringify(store);
        for (const value of [caseId, reference, title]) expect(stored).not.toContain(value);
      }
      const before = list().length;
      await press(refresh(h));
      await settle();
      expect(list()).toHaveLength(before + 1);
      missing(h);
      if (mode === "failed") expect(screen.getByText(h.tr("toast.reloadFailed"))).toBeVisible();
      state.fail = null;
      h.rows[resource] = [row];
      await press(refresh(h));
      await openRow(h);
    }, 10000);
  }
  it(lang + " leaves an independent blank filing available", async () => {
    const h = await away(lang);
    await answer(h);
    await back(h);
    missing(h);
    await file(h);
    expect(h.creates[1].args).toEqual(h.creates[0].args);
    await act(async () => h.creates[1].resolve({ error: { code: "22023", message: "fictional refusal" }, status: 400 }));
  }, 10000);

  for (const mode of ["account", "chapter", "organization", "other tenant", "refused", "mismatch", "late"]) {
    it(lang + " withholds details: " + mode, async () => {
      const h = await away(lang);
      const memberships = "rpc:get_my_chapter_memberships";
      if (mode === "account") await switchMember();
      if (mode === "chapter") h.rows[memberships][0].chapterId = "other";
      if (mode === "organization") h.rows[memberships][0].organizationId = "other";
      if (mode === "refused") h.access.reply = { error: { code: "42501" }, data: null };
      if (mode === "other tenant") h.access.reply = {
        data: [{ ...h.rows[memberships][0], organizationId: "other" }], error: null,
      };
      const before = h.checks.length;
      h.holdDirect = mode === "late";
      await answer(h, mode === "late" ? { caseId, reference }
        : mode === "mismatch" ? { ...receipt, user_id: "other" } : receipt);
      hidden(h);
      if (!["account", "organization", "mismatch"].includes(mode)) expect(h.checks.length).toBeGreaterThan(before);
      if (mode === "mismatch") expect(h.direct).toHaveLength(0);
      if (mode === "late") {
        expect(h.direct).toHaveLength(1);
        await switchMember();
        await act(async () => h.release());
      }
      await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
      await screen.findByRole("button", { name: h.tr("mcases.startNewCase") });
      hidden(h);
      expect(screen.queryByRole("button", { name: h.tr(w("resume")) })).toBeNull();
    }, 10000);
  }
  it(lang + " confirms a verified partial receipt without showing a UUID", async () => {
    const h = await away(lang);
    await answer(h, { caseId, reference: caseId });
    expect(h.direct).toHaveLength(1);
    await back(h);
    expect(screen.getByText(message(h, "openMissing"))).toBeVisible();
    expect(screen.getByText(message(h, "referenceUnavailable"))).toBeVisible();
    expect(document.body).not.toHaveTextContent(caseId);
    expect(refresh(h)).toBeVisible();
  }, 10000);
  it(lang + " retires a confirmed notice on account replacement", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    await switchMember();
    expect(document.body).not.toHaveTextContent(reference);
    expect(refresh(h)).toBeNull();
  }, 10000);
  const refusal = { data: null, error: { code: "22023", message: "case type not available" }, status: 400 };
  const silence = { data: null, error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 };
  const ended = async (h, reply, at = 0) => { await act(async () => h.creates[at].resolve(reply)); await settle(); };
  const alerts = () => screen.queryAllByRole("alert").map((node) => node.textContent).join(" | ");
  it(lang + " says on the page the worker went to that a filing was refused", async () => {
    const h = await away(lang);
    await ended(h, refusal);
    expect(alerts()).toContain(h.tr(w("notOpened")));
    expect(alerts()).toContain(message(h, "draftWaits"));
    expect(alerts()).not.toContain(message(h, "awayUnanswered"));
    await press(screen.getByRole("button", { name: h.tr(w("resume")) }));
    expect(location.pathname).toBe("/m/cases");
    expect(await screen.findByRole("button", { name: h.tr(w("resume")) })).toBeVisible();
    expect(alerts()).toContain(h.tr(w("notOpened")));
    expect(alerts()).not.toContain(message(h, "draftWaits"));
    expect(document.body).not.toHaveTextContent(h.tr(w("draftPaused")));
    expect(h.creates).toHaveLength(1);
  }, 10000);

  it(lang + " says on the page the worker went to that no answer came", async () => {
    const h = await away(lang);
    await ended(h, silence);
    expect(alerts()).toContain(message(h, "awayUnanswered"));
    expect(alerts()).not.toContain(h.tr(w("notOpened")));
    await press(screen.getByRole("button", { name: message(h, "checkCases") }));
    expect(await screen.findByRole("button", { name: h.tr(w("resume")) })).toBeVisible();
    expect(alerts()).toContain(message(h, "unconfirmed"));
    expect(alerts()).not.toContain(message(h, "awayUnanswered"));
    expect(document.body).not.toHaveTextContent(h.tr(w("draftPaused")));
    expect(h.creates).toHaveLength(1);
  }, 10000);

  it(lang + " keeps a first attempt unconfirmed when the second is refused after leaving", async () => {
    const h = await start(lang);
    h.direct = [];
    directCases(h);
    await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
    await file(h);
    await ended(h, silence);
    await press(within(dialog()).getByRole("button", { name: h.tr("caseIntake.openAgainAnyway") }));
    await waitFor(() => expect(h.creates).toHaveLength(2));
    await traverse("back", "/m");
    await ended(h, refusal, 1);
    expect(alerts()).toContain(message(h, "awayUnanswered"));
    expect(alerts()).not.toContain(h.tr(w("notOpened")));
  }, 10000);

  it(lang + " says a returned filing is on its way, then what became of it", async () => {
    const h = await away(lang);
    await traverse("forward", "/m/cases");
    expect(await screen.findByText(h.tr(w("sendingPaused")))).toBeVisible();
    expect(document.body).not.toHaveTextContent(h.tr(w("draftPaused")));
    await ended(h, refusal);
    expect(alerts()).toContain(h.tr(w("notOpened")));
    expect(document.body).not.toHaveTextContent(h.tr(w("sendingPaused")));
    await traverse("back", "/m");
    expect(document.body).not.toHaveTextContent(message(h, "draftWaits"));
  }, 10000);

  it(lang + " says at once that nothing was sent when the worker left during the chapter check", async () => {
    const h = await start(lang);
    await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
    await press(await screen.findByRole("button", { name: h.tr("mcases.startNewCase") }));
    fireEvent.change(within(dialog()).getByLabelText(h.tr("caseIntake.title")), { target: { value: title } });
    for (let i = 0; i < 3; i++) await press(within(dialog()).getByRole("button", { name: h.tr(w("next")) }));
    h.access.holdNextSelection = true;
    await press(within(dialog()).getByRole("button", { name: h.tr("cases.createCase") }));
    expect(h.access.releaseSelection).toBeTypeOf("function");
    await traverse("back", "/m");
    expect(alerts()).toContain(h.tr(w("notSent")));
    expect(alerts()).toContain(message(h, "draftWaits"));
    expect(alerts()).not.toContain(h.tr(w("notOpened")));
    await act(async () => h.access.releaseSelection());
    await settle();
    expect(h.creates).toHaveLength(0);
    await press(screen.getByRole("button", { name: h.tr(w("resume")) }));
    expect(await screen.findByText(h.tr(w("draftPaused")))).toBeVisible();
    expect(document.body).not.toHaveTextContent(h.tr(w("notSent")));
  }, 10000);

  // The member leaves in the very step after the send began, before the page is
  // drawn again (outside act, which would draw it), or a moment later.
  for (const wait of [0, 30]) for (const [name, reply] of [["saved", { data: receipt, error: null }], ["unanswered", silence], ["refused", refusal]]) {
    it(lang + " knows that the case went out when the worker leaves " + (wait ? "a moment after" : "in the instant of") + " the send: " + name, async () => {
      const h = await start(lang);
      h.direct = [];
      directCases(h);
      await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
      await press(await screen.findByRole("button", { name: h.tr("mcases.startNewCase") }));
      fireEvent.change(within(dialog()).getByLabelText(h.tr("caseIntake.title")), { target: { value: title } });
      for (let i = 0; i < 3; i++) await press(within(dialog()).getByRole("button", { name: h.tr(w("next")) }));
      h.access.holdNextSelection = true;
      await press(within(dialog()).getByRole("button", { name: h.tr("cases.createCase") }));
      const go = (path) => { window.history.pushState({}, "", path); window.dispatchEvent(new PopStateEvent("popstate", { state: {} })); };
      globalThis.IS_REACT_ACT_ENVIRONMENT = false;
      try {
        h.access.releaseSelection();
        if (wait) await new Promise((done) => setTimeout(done, wait));
        else for (let i = 0; i < 200 && !h.creates.length; i++) await Promise.resolve();
        expect(h.creates).toHaveLength(1);
        go("/m");
        await new Promise((done) => setTimeout(done, 60));
      } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = true; }
      h.landed = true;
      await ended(h, reply);
      await settle();
      const said = { saved: message(h, "openMissing"), unanswered: message(h, "awayUnanswered"), refused: h.tr(w("notOpened")) };
      expect(document.body).toHaveTextContent(said[name]);
      expect(document.body).not.toHaveTextContent(h.tr(w("notSent")));
      await act(async () => go("/m/cases"));
      await settle();
      const there = { saved: message(h, "openMissing"), unanswered: message(h, "unconfirmed"), refused: h.tr(w("notOpened")) };
      expect(document.body).toHaveTextContent(there[name]);
      expect(document.body).not.toHaveTextContent(h.tr(w("draftPaused")));
      expect(h.creates).toHaveLength(1);
    }, 12000);
  }

  it(lang + " calls a draft that was never sent just that", async () => {
    const h = await start(lang);
    await press(screen.getByRole("link", { name: h.tr("nav.cases") }));
    await press(await screen.findByRole("button", { name: h.tr("mcases.startNewCase") }));
    fireEvent.change(within(dialog()).getByLabelText(h.tr("caseIntake.title")), { target: { value: title } });
    await traverse("back", "/m");
    expect(alerts()).toBe("");
    await traverse("forward", "/m/cases");
    expect(await screen.findByText(h.tr(w("draftPaused")))).toBeVisible();
    expect(h.creates).toHaveLength(0);
  }, 10000);

  it(lang + " closes the notice on the page and keeps the draft in My issues", async () => {
    const h = await away(lang);
    await ended(h, refusal);
    await press(screen.getByRole("button", { name: h.tr("dialogs.close") }));
    expect(alerts()).not.toContain(h.tr(w("notOpened")));
    await traverse("forward", "/m/cases");
    expect(await screen.findByRole("button", { name: h.tr(w("resume")) })).toBeVisible();
    expect(alerts()).toContain(h.tr(w("notOpened")));
  }, 10000);

  for (const [name, reply] of [["refused", refusal], ["unanswered", silence]]) {
    it(lang + " drops a " + name + " notice when the account changes", async () => {
      const h = await away(lang);
      await ended(h, reply);
      const said = name === "refused" ? h.tr(w("notOpened")) : message(h, "awayUnanswered");
      expect(alerts()).toContain(said);
      await switchMember();
      expect(document.body).not.toHaveTextContent(said);
    }, 10000);
  }

  it(lang + " keeps the reference and the warning once another page's list has the issue", async () => {
    const h = await away(lang);
    await answer(h);
    missing(h);
    h.rows[resource] = [row];
    await press(refresh(h));
    expect(location.pathname).toBe("/m");
    await waitFor(() => expect(refresh(h)).toBeNull());
    expect(screen.getByText(message(h, "reference"))).toBeVisible();
    expect(screen.getByText(h.tr(w("created")))).toBeVisible();
    expect(document.querySelector("[data-case-readers=nobody]")).toBeVisible();
    expect(document.body).not.toHaveTextContent(message(h, "openMissing"));
    await back(h);
    await openRow(h);
  }, 10000);

  it(lang + " keeps the refresh button in place while a return checks the case again", async () => {
    const h = await away(lang);
    await answer(h);
    const button = refresh(h);
    h.holdDirect = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(document.body).not.toHaveTextContent(reference);
    expect(refresh(h)).toBe(button);
    const before = list().length;
    await press(button);
    expect(list()).toHaveLength(before + 1);
    h.holdDirect = false;
    await act(async () => h.release());
    await settle();
    missing(h);
  }, 10000);

  for (const outcome of ["casesRefreshed", "casesRefreshFailed"])
    it(lang + " says what the list check found while the case is still being checked: " + outcome, async () => {
      const h = await away(lang);
      await answer(h);
      h.holdDirect = true;
      await act(async () => window.dispatchEvent(new Event("focus")));
      const checking = () => expect(screen.getByText(h.tr(w("checkCase")))).toBeVisible();
      checking();
      state.holdResource = resource;
      await press(refresh(h));
      const read = state.pending.find(o => o.resource === resource);
      expect(screen.getByText(message(h, "refreshingCases"))).toBeVisible();
      state.holdResource = null;
      await act(async () => read.resolve(outcome === "casesRefreshed" ? { data: [], error: null } : { data: null, error: { code: "57014", message: "timeout" } }));
      await settle();
      checking();
      expect(screen.getByText(message(h, outcome))).toBeVisible();
      expect(screen.queryByText(message(h, "refreshingCases"))).toBeNull();
      // Once the case is checked, the answer about the list stands there once.
      h.holdDirect = false;
      await act(async () => h.release());
      await settle();
      missing(h);
      expect(screen.getAllByText(message(h, outcome))).toHaveLength(1);
    }, 10000);

  it(lang + " return and reopen while pending", async () => {
    const h = await away(lang);
    await traverse("forward", "/m/cases");
    await press(await screen.findByRole("button", { name: h.tr(w("resume")) }));
    const busy = dialog().querySelector("button[aria-busy=true]");
    expect(busy).toHaveAttribute("aria-disabled", "true");
    await answer(h);
    await waitFor(() => expect(dialog().querySelector("[data-case-readers=nobody]")).toBeVisible());
    expect(dialog()).toHaveTextContent(h.tr(w("created")));
    expect(dialog()).toHaveTextContent(reference);
    expect(h.readers.filter(Boolean)).toEqual([caseId]);
    expect(document.body).not.toHaveTextContent(message(h, "openMissing"));
  }, 10000);
}
