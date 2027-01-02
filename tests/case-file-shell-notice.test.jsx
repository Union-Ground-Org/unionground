import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { evidenceUploadText } from "../src/lib/evidenceUpload.js";
import { t } from "../src/lib/i18n.js";
import { MemberApiError, memberCaseFileFromRow } from "../src/lib/memberApi.js";
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { confirmEvidenceUpload } from "./helpers/confirm-evidence-upload.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness();
});
const writes = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn() }));
const membershipResource = "rpc:get_my_chapter_memberships";
const membership = { chapterId: "chapter-model", organizationId: "org-model", selected: true };
const storageKey = vi.hoisted(() => "model-persisted-sign-in");

vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, appSupabase: backend.client,
  appAuthStorageKey: storageKey, authStorageAdapter: () => localStorage,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));
vi.mock("../src/lib/memberApi.js", async (original) => ({
  ...await original(), addMemberCaseFile: writes.add, removeMemberCaseFile: writes.remove,
}));

beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  localStorage.clear();
  sessionStorage.clear();
  window.scrollTo = vi.fn();
  window.history.replaceState({}, "", "/m/cases?shell=classic");
  Object.assign(backend.state, {
    session: { user: backend.user("model-a"), access_token: "model-token" },
    profiles: {}, fail: null, holdResource: null,
    loader: null, pending: [], operations: [], subscribers: [], namedSubscribers: {},
    feeds: [], liveSequences: new Map(),
    rows: {
      "table:member_cases": [{
        id: "case-1", reference: "TEST-1", title: "Fictional schedule issue", case_type: "Other",
        user_id: "model-a", chapter_id: "chapter-model", status: "active", step: "Intake",
      }],
      "table:member_case_files": [{
        id: "file-1", case_id: "case-1", user_id: "model-a", filename: "schedule.pdf",
        mime_type: "application/pdf", size_bytes: 4, created_at: "2026-08-02T12:00:00Z",
      }],
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it.each([
  ["replaced", "packetScopeChanged"],
  ["unreadable", "packetScopeUnavailable"],
])("withholds a live packet when the persisted sign-in becomes %s during membership verification", async (change, message) => {
  const token = (id) => `header.${btoa(JSON.stringify({ session_id: `10000000-0000-4000-8000-00000000000${id}` }))}.sig`;
  backend.state.session.access_token = token(1);
  const original = JSON.stringify(backend.state.session);
  localStorage.setItem(storageKey, original);
  backend.state.rows["table:member_case_files"] = [];
  backend.state.rows[membershipResource] = [membership];
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:packet");
  const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Fictional schedule issue/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "Fictional schedule issue" }));
  fireEvent.click(screen.getByRole("tab", { name: /^Evidenc(?:e|ia)$/ }));
  const button = dialog.getByRole("button", { name: "Export packet" });
  backend.state.holdResource = membershipResource;
  fireEvent.click(button);
  await waitFor(() => expect(backend.state.pending).toHaveLength(1));
  const [pending] = backend.state.pending;
  expect(pending.resource).toBe(membershipResource);
  // Keep this tab's App and the in-flight response on the original sign-in.
  localStorage.setItem(storageKey, change === "replaced"
    ? JSON.stringify({ ...backend.state.session, access_token: token(2) }) : "{");
  await act(async () => pending.resolve({ data: pending.data, error: null }));
  expect(await dialog.findByText(t("en", `cases.${message}`))).toBeVisible();
  expect(download).not.toHaveBeenCalled();
  expect(button).not.toHaveAttribute("aria-busy");
  expect(revokeUrl).toHaveBeenCalledWith("blob:packet");

  if (change === "unreadable") {
    localStorage.setItem(storageKey, original);
    backend.state.holdResource = null;
    fireEvent.click(button);
    await waitFor(() => expect(download).toHaveBeenCalledOnce());
  }
});

async function stageWizardEvidence(evidence) {
  backend.state.rows[membershipResource] = [membership];
  backend.state.rows["rpc:open_member_case"] = {
    caseId: "new-case", reference: "CASE-42", user_id: "model-a", chapter_id: "chapter-model", organization_id: "org-model",
  };
  backend.state.session.access_token = `header.${btoa(JSON.stringify({ session_id: "10000000-0000-4000-8000-000000000001" }))}.sig`;
  const label = (key) => t("en", `caseIntake.wizard.${key}`, { page: t("en", "nav.myCases") });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: t("en", "mcases.startNewCase") }));
  const form = within(await screen.findByRole("dialog"));
  fireEvent.change(form.getByRole("textbox", { name: t("en", "caseIntake.title") }), { target: { value: "Unsafe shift" } });
  const next = () => fireEvent.click(form.getByRole("button", { name: label("next") }));
  next();
  next();
  fireEvent.change(form.getByLabelText(label("pickFiles")), { target: { files: [evidence] } });
  await form.findByText(evidence.name);
  next();
  return { form, label, submit: () => fireEvent.click(form.getByRole("button", { name: t("en", "cases.createCase") })) };
}

it.each([
  ["failed membership read", null, "chapterUnavailable"],
  ["missing organization", { organizationId: null }, "chapterUnavailable"],
  ["missing campaign", { chapterId: null }, "chapterUnavailable"],
  ["different organization", { organizationId: "other-org" }, "chapterChanged"],
])("keeps the filing and its staged file after a %s", async (_reason, change, errorKey) => {
  writes.add.mockResolvedValue({ id: "new-file" });
  const { form, label, submit } = await stageWizardEvidence(new File(["note"], "shift.pdf", { type: "application/pdf" }));
  if (change) backend.state.rows[membershipResource] = [{ ...membership, ...change }];
  else backend.state.fail = membershipResource;
  const filings = () => backend.state.operations.filter(({ resource }) => resource === "rpc:open_member_case");
  submit();
  expect(await form.findByText(label(errorKey))).toBeVisible();
  expect(form.getByText("Unsafe shift")).toBeVisible();
  expect(form.getByText("shift.pdf")).toBeVisible();
  expect(filings()).toHaveLength(0);
  expect(writes.add).not.toHaveBeenCalled();

  backend.state.fail = null;
  backend.state.rows[membershipResource] = [membership];
  submit();
  expect(await form.findByText("Issue reference: CASE-42")).toBeVisible();
  expect(filings()).toHaveLength(1);
  expect(writes.add).toHaveBeenCalledWith(expect.anything(), "new-case", expect.objectContaining({ name: "shift.pdf" }), expect.anything());
});

it.each([
  ["before begin", "caseScopeChanged", []],
  ["before chunk 1", "caseScopeChanged", []],
  ["between chunks", "caseScopeChanged", ["chunk"]],
  ["before confirmation", "caseScopeChanged", ["chunk", "chunk", "finish", "inspect"]],
  ["after confirmation", "caseScopeChanged", ["chunk", "chunk", "finish", "inspect"]],
  ["missing organization", "caseScopeUnavailable", ["chunk"]],
  ["failed live read", "caseScopeUnavailable", ["chunk"]],
])("withholds wizard evidence success when live scope changes or cannot be read: %s", async (point, errorKey, expectedActions) => {
  const { addMemberCaseFile } = await vi.importActual("../src/lib/memberApi.js");
  const beginRpc = "begin_member_case_file_upload";
  const confirmRpc = "confirm_member_case_file_upload";
  const changeMembership = () => {
    backend.state.rows[membershipResource] = [point === "missing organization"
      ? { ...membership, organizationId: null } : { ...membership, chapterId: "other-chapter" }];
    if (point === "failed live read") backend.state.fail = membershipResource;
  };
  const rpc = backend.client.rpc;
  const requests = vi.spyOn(backend.client, "rpc").mockImplementation(async (name, args) => {
    if (name === beginRpc) {
      if (point === "before chunk 1") changeMembership();
      return { data: { id: args.p_file_id, caseId: "new-case" }, error: null };
    }
    if (name === confirmRpc && point === "after confirmation") {
      changeMembership();
      return { data: { id: args.p_file_id, caseId: "new-case", confirmedAt: "2026-09-05T00:00:00Z" }, error: null };
    }
    return rpc(name, args);
  });
  const actions = [];
  // Only the live RPC changes. The App retains its loaded chapter and actor.
  vi.stubGlobal("fetch", vi.fn(async (url, { body, signal } = {}) => {
    if (url !== "/api/sensitive-case-files" && url !== "/api/private-files") throw new Error("inert model backend");
    const { action = "inspect", index, fileId } = JSON.parse(body);
    actions.push(action);
    if (action !== "inspect") expect(signal).toBe(writes.add.mock.calls[0][3].signal);
    if ((action === "chunk" && index === 0 && ["between chunks", "missing organization", "failed live read"].includes(point))
      || (action === "inspect" && point === "before confirmation")) changeMembership();
    return new Response(JSON.stringify({ fileId, index, status: { chunk: "chunk", finish: "uploaded", inspect: "clean" }[action] }));
  }));
  writes.add.mockImplementation((...args) => {
    if (point === "before begin") changeMembership();
    return addMemberCaseFile(...args);
  });
  const bytes = new Uint8Array(1024 * 1024 + 1);
  const evidence = Object.assign(new File([bytes], "shift.pdf", { type: "application/pdf" }), {
    arrayBuffer: async () => bytes.slice().buffer,
  });
  const { form, label, submit } = await stageWizardEvidence(evidence);
  submit();
  expect(await form.findByText(label(errorKey))).toBeVisible();
  if (point !== "after confirmation") await waitFor(() => expect(writes.add.mock.calls[0][3].signal.aborted).toBe(true));
  expect(form.getByText("shift.pdf")).toBeVisible();
  expect(form.queryByText("Attached.")).not.toBeInTheDocument();
  expect(screen.queryByText(t("en", "toast.caseFileAdded"))).not.toBeInTheDocument();
  expect(actions).toEqual(expectedActions);
  expect(requests.mock.calls.filter(([name]) => name === beginRpc)).toHaveLength(point === "before begin" ? 0 : 1);
  expect(requests.mock.calls.filter(([name]) => name === confirmRpc)).toHaveLength(point === "after confirmation" ? 1 : 0);
});

it.each([
  ["add", "private server text", null, "22023"],
  ["remove", "private server text", null, "22023"],
  ["remove", "Failed to fetch", "offline.unconfirmed"],
])("announces case file %s failure (%s) once inside the dialog", async (operation, message, expectedKey, code) => {
  writes[operation].mockRejectedValue(new MemberApiError("Issue file", { code, message }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Fictional schedule issue/ }));
  const dialog = await screen.findByRole("dialog", { name: "Fictional schedule issue" });
  fireEvent.click(screen.getByRole("tab", { name: /^Evidenc(?:e|ia)$/ }));
  if (operation === "add") {
    const file = new File(["note"], "note.txt", { type: "text/plain" });
    fireEvent.change(await within(dialog).findByLabelText("Add a document"), { target: { files: [file] } });
    await confirmEvidenceUpload();
  } else {
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove: schedule.pdf" }));
  }
  await waitFor(() => {
    const alerts = within(dialog).getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveClass(operation === "add" ? "evidence-upload__error" : "case-files__error");
    if (expectedKey) expect(alerts[0]).toHaveTextContent(t("en", expectedKey));
  });
  expect(writes[operation]).toHaveBeenCalledOnce();
  expect(within(dialog).queryByText("private server text", { exact: false })).toBeNull();
});

it.each([
  { language: "en", picker: "Add a document", upload: "Upload", canReconcile: false },
  { language: "es", picker: "Agregar un documento", upload: "Subir", canReconcile: false },
  { language: "en", picker: "Add a document", upload: "Upload", canReconcile: true },
])("explains a lost case-file add response in $language (reconciliation available: $canReconcile)", async ({ language, picker, upload, canReconcile }) => {
  backend.state.profiles = {
    "model-a": { id: "model-a", first_name: "Model", full_name: "Model", language, chapter_id: "chapter-model" },
  };
  const lostResponse = new MemberApiError("Issue file", { message: "Failed to fetch" });
  if (canReconcile) lostResponse.retryUpload = vi.fn();
  writes.add.mockRejectedValue(lostResponse);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Fictional schedule issue/ }));
  const dialog = await screen.findByRole("dialog", { name: "Fictional schedule issue" });
  fireEvent.click(screen.getByRole("tab", { name: /^Evidenc(?:e|ia)$/ }));
  const file = new File(["note"], "note.txt", { type: "text/plain" });
  fireEvent.change(await within(dialog).findByLabelText(picker), { target: { files: [file] } });
  const uploadButton = await within(dialog).findByRole("button", { name: upload });
  await waitFor(() => expect(uploadButton).toBeEnabled());
  fireEvent.click(uploadButton);
  await waitFor(() => {
    const alerts = within(dialog).getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveClass("evidence-upload__error");
    expect(alerts[0]).toHaveTextContent(canReconcile
      ? evidenceUploadText(language, "evidenceUpload.error.reconcile")
      : t(language, "offline.unconfirmed"));
  });
  if (canReconcile) expect(within(dialog).getByRole("button", { name: "Check upload status" })).toBeEnabled();
  expect(writes.add).toHaveBeenCalledOnce();
});

it.each([true, false])("shows one new attachment when the case refresh fails: %s", async (refreshFails) => {
  const existing = backend.state.rows["table:member_case_files"][0];
  const uploaded = { ...existing, id: "file-2" };
  writes.add.mockImplementation(async () => {
    backend.state.rows["table:member_case_files"] = [uploaded, existing];
    if (refreshFails) backend.state.fail = "table:member_case_files";
    return memberCaseFileFromRow(uploaded);
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Fictional schedule issue/ }));
  const dialog = await screen.findByRole("dialog", { name: "Fictional schedule issue" });
  fireEvent.click(screen.getByRole("tab", { name: /^Evidenc(?:e|ia)$/ }));
  const open = { name: "Open: schedule.pdf" };
  expect(within(dialog).getAllByRole("button", open)).toHaveLength(1);

  const file = new File(["other evidence"], "schedule.pdf", { type: "application/pdf" });
  fireEvent.change(await within(dialog).findByLabelText("Add a document"), { target: { files: [file] } });
  const upload = await within(dialog).findByRole("button", { name: "Upload" });
  await waitFor(() => expect(upload).toBeEnabled());
  await waitFor(() => expect(upload).not.toHaveAttribute("aria-disabled", "true"));
  await act(async () => { fireEvent.click(upload); });
  await within(dialog).findByText(evidenceUploadText("en", "evidenceUpload.stage.done"));

  expect(writes.add).toHaveBeenCalledOnce();
  expect(within(dialog).getAllByRole("button", open)).toHaveLength(2);
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("button", { name: /Fictional schedule issue/ }));
  const reopened = within(await screen.findByRole("dialog"));
  fireEvent.click(screen.getByRole("tab", { name: /^Evidenc(?:e|ia)$/ }));
  expect(reopened.getAllByRole("button", open)).toHaveLength(2);

  if (refreshFails) {
    writes.remove.mockImplementation(async () => {
      backend.state.rows["table:member_case_files"] = [existing];
      return { deleted: true };
    });
    fireEvent.click(reopened.getAllByRole("button", { name: "Remove: schedule.pdf" })[0]);
    await waitFor(() => expect(reopened.getAllByRole("button", open)).toHaveLength(1));
    expect(writes.remove).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ id: uploaded.id }));
  }
});
