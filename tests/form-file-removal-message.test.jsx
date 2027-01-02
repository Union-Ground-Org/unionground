// BUG-UG-FORM-FILE-WITH-UNFINISHED-SAFETY-CHECK-CANNOT-BE-REMOVED-20261112 (#8569):
// a form-file removal that still fails reads as a plain catalogue sentence with a
// retry, never the raw server or Storage text it used to print.
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionToast, mutationFailureNotice } from "../src/App.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { fileRemovalArchived, removeMemberFormFile } from "../src/lib/memberApi.js";
import { isStepUpRequired } from "../src/lib/sessionRestriction.js";

const KEY = "toast.formFileRemoveFailed";
const RAW = [
  "form-file-removal-unavailable",
  "not-authorized",
  "attachment bytes still exist",
  "The service is currently unavailable",
];

describe("form-file removal failure message", () => {
  it.each(RAW)("replaces the raw %s text with the catalogue sentence in English and Spanish", (message) => {
    const error = new MemberApiError("Remove form file", { message });
    const en = mutationFailureNotice((key, vars) => t("en", key, vars), error, KEY);
    const es = mutationFailureNotice((key, vars) => t("es", key, vars), error, KEY);
    expect(en).toBe("The supporting file could not be removed. Try again.");
    expect(es).toBe("No se pudo eliminar el archivo de respaldo. Vuelve a intentarlo.");
    for (const text of [en, es]) {
      expect(text).not.toContain(message);
      expect(text).not.toContain("Remove form file");
    }
  });

  it("shows the sentence to the worker in the action toast", () => {
    const notice = mutationFailureNotice((key, vars) => t("en", key, vars), new MemberApiError("Remove form file", { message: "attachment bytes still exist" }), KEY);
    render(<LanguageProvider lang="en"><ActionToast notice={notice} onDismiss={() => {}} /></LanguageProvider>);
    expect(screen.getByText("The supporting file could not be removed. Try again.")).toBeInTheDocument();
    expect(screen.queryByText(/attachment bytes still exist/)).not.toBeInTheDocument();
  });

  it("is the failure key the form-file removal handler passes", () => {
    const source = readFileSync("src/App.jsx", "utf8");
    const handler = source.slice(source.indexOf("function handleRemoveFormFile(row)"), source.indexOf("async function handleDownloadForm("));
    expect(handler).toContain('"toast.formFileRemoveFailed"');
  });
});

describe("form-file removal through the production handler", () => {
const source = readFileSync("src/App.jsx", "utf8");
const mutateStart = source.indexOf("  async function mutate(");
const mutation = source.slice(mutateStart, source.indexOf("\n  function handlePlanAction", mutateStart));
const handlerStart = source.indexOf("  function handleRemoveFormFile(row) {");
const handler = source.slice(handlerStart, source.indexOf("\n  async function handleDownloadForm(", handlerStart));
const FILE = "8c2b1a5e-3d47-4f10-9a6b-77e1c2d34f58";
function build(reply) {
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => reply(JSON.parse(init.body))));
    const state = { notices: [], stepUpOpen: false, restricted: false };
    const tr = (key, vars) => t("en", key, vars);
    const supabase = { auth: { getSession: async () => ({ data: { session: { access_token: "member-token" } }, error: null }) } };
    const names = ["memberOperation", "demoActive", "sessionRef", "isOfflineError", "enqueueOffline", "isStepUpRequired", "setSessionRestricted", "setStepUpOpen",
      "setNotice", "mutationFailureNotice", "tr", "refresh", "captureProductAction", "captureSanitizedDiagnostic", "setDataError", "isRequestTimeoutError",
      "learningToastAction", "learningPeriod", "captureDemoAction", "view", "memberMutationResources", "removeMemberFormFile", "fileRemovalArchived", "supabase",
      "demoFormFilesRef", "demoFormSignaturesRef", "patchDemoForm"];
    // eslint-disable-next-line no-new-func -- runs this repository's own handler text
    const make = new Function(...names, `const sessionDataClient = supabase;\n${mutation}\n${handler}\nreturn handleRemoveFormFile;`);
    return { state, remove: make({ run: (fn) => fn(), wait: (value) => value, assertCurrent: () => {} }, false, { current: { user: { id: "member" } } },
      () => false, async () => false, isStepUpRequired, (value) => { state.restricted = value; }, (value) => { state.stepUpOpen = value; },
      (notice) => state.notices.push(notice), mutationFailureNotice, tr, async () => {}, () => {}, () => {}, () => {}, () => false,
      () => null, null, () => {}, "forms", () => [], removeMemberFormFile, fileRemovalArchived, supabase, { current: new Map() }, { current: new Map() }, () => {}) };
  }
  // #12411: where the database archives the file, the notice says so.
  it("says a file the server archived was archived, not deleted", async () => {
    const { state, remove } = build((body) => new Response(JSON.stringify({
      fileId: body.fileId, status: "removed", receipt: { deleted: true, archived: true, id: body.fileId },
    }), { status: 200 }));
    await expect(remove({ id: FILE, formId: "form-1" })).resolves.toEqual({ deleted: true, archived: true, id: FILE });
    expect(state.notices.at(-1)).toBe(t("en", "toast.formFileArchived"));
    expect(t("es", "toast.formFileArchived")).not.toBe(t("en", "toast.formFileArchived"));
  });

  it("shows only the fixed sentence for any other refusal and never opens the prompt", async () => {
    const { state, remove } = build(() => new Response(JSON.stringify({ error: "not-authorized", detail: "attachment bytes still exist" }), { status: 403 }));
    await expect(remove({ id: FILE, formId: "form-1" })).rejects.toThrow();
    expect(state.stepUpOpen).toBe(false);
    expect(state.notices.at(-1)).toBe("The supporting file could not be removed. Try again.");
  });
});
