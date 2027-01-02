import { readFileSync } from "node:fs";
import { parse } from "@babel/parser";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ActionToast, formSubmittedNotice, mutationFailureNotice, taskAssigneeFailureNotice } from "../src/App.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError, submitForm, updateChapterTask } from "../src/lib/memberApi.js";
import { taskStatusFailureText } from "../src/lib/i18n/taskStatusWrite.js";
import { t } from "../src/lib/i18n.js";

afterEach(cleanup);

it.each([
  ["en", "Your committee member or campaign lead updates this issue’s status and deadline. Add an issue note on the Timeline tab to tell them about a change."],
  ["es", "Tu miembro del comité o líder de campaña actualiza el estado y el plazo de este asunto. Agrega una nota del asunto en la pestaña Cronología para avisarle de un cambio."],
])("names a case managed by a representative in %s", (lang, expected) => {
  const raw = new MemberApiError("Update case", { code: "42501", message: "case is managed by its representative" });
  expect(mutationFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

it.each([
  ["en", "That choice is no longer available on this ballot. Reload the ballot and choose again."],
  ["es", "Esa opción ya no está disponible en esta votación. Vuelve a cargarla y elige otra vez."],
])("names an invalid ballot option in %s", (lang, expected) => {
  const raw = new MemberApiError("Submit vote", { code: "22023", message: "invalid option for this ballot" });
  expect(mutationFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

it.each([
  ["en", "Add a title before opening the issue."],
  ["es", "Agrega un título antes de abrir el asunto."],
])("names a missing case title in %s", (lang, expected) => {
  const raw = new MemberApiError("Open issue", { code: "22023", message: "case title is required" });
  expect(mutationFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

it.each([
  ["en", "Choose an incident date from the last ten years, no later than today."],
  ["es", "Elige una fecha del incidente de los últimos diez años, como máximo hasta hoy."],
])("names an incident-date range refusal in %s", (lang, expected) => {
  const raw = new MemberApiError("Open issue", { code: "22023", message: "incident date out of range" });
  expect(mutationFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

it.each([
  ["en", "Choose a deadline within ten years of today."],
  ["es", "Elige un plazo que no esté a más de diez años de hoy."],
])("names a deadline range refusal in %s", (lang, expected) => {
  const raw = new MemberApiError("Open issue", { code: "22023", message: "deadline out of range" });
  expect(mutationFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

it.each([
  ["en", "Keep the issue description to 10,000 characters or fewer."],
  ["es", "Mantén la descripción del asunto en 10.000 caracteres como máximo."],
])("names an overlong case description in %s", (lang, expected) => {
  const raw = new MemberApiError("Open issue", { code: "22023", message: "case description too long (10000 characters max)" });
  expect(mutationFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

it.each([
  ["en", "This form couldn't be signed, so your signature was not saved. Close and reopen it to see where it stands."],
  ["es", "No se pudo firmar este formulario, así que tu firma no se guardó. Ciérralo y vuelve a abrirlo para ver en qué estado está."],
])("names a form-sign refusal in %s", (lang, expected) => {
  const raw = new MemberApiError("Form signature", { code: "22023", message: "form not found or not signable" });
  expect(mutationFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

it.each([
  ["en", "A task can have at most 12 assignees. Remove someone before adding another."],
  ["es", "Una tarea puede tener como máximo 12 personas asignadas. Quita a alguien antes de añadir otra."],
])("names the task assignee limit in %s", (lang, expected) => {
  const raw = new MemberApiError("Set task assignees", { code: "22023", message: "a task may have at most 12 assignees" });
  expect(taskAssigneeFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

// Execute the production callbacks and mutation catch. Render the real toast
// for shell-owned errors and check that wizard-owned errors stay out of it.
const source = readFileSync("src/App.jsx", "utf8");
const start = source.indexOf("  async function mutate(");
const mutation = source.slice(start, source.indexOf("\n  function handlePlanAction", start));
const callbacks = new Map();
function collect(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "JSXAttribute" && ["onSave", "onCreateCase", "onUpdateCase", "onAddCaseUpdate"].includes(node.name.name)) {
    const expression = node.value?.expression;
    if (expression?.type === "ArrowFunctionExpression" && expression.body?.callee?.name === "mutate") {
      const text = source.slice(expression.start, expression.end);
      if (node.name.name !== "onSave" || text.includes("updateMemberProfile")) callbacks.set(node.name.name, text);
    }
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === "object") collect(value);
  }
}
collect(parse(source, { sourceType: "module", plugins: ["jsx"] }));

function productionMutation(lang, notice) {
  const tr = key => t(lang, key);
  // eslint-disable-next-line no-new-func -- evaluates source extracted from the module under test
  const create = new Function("memberOperation", "demoActive", "sessionRef", "isOfflineError", "isStepUpRequired", "setNotice", "mutationFailureNotice", "tr", `${mutation}; return mutate;`);
  return create({ run: fn => fn(), wait: value => value, assertCurrent: () => {} }, false,
    { current: { user: { id: "member" } } }, () => false, () => false, notice, mutationFailureNotice, tr);
}

it.each(["en", "es"].flatMap(lang => ["onSave", "onCreateCase", "onUpdateCase", "onAddCaseUpdate"].map(name => [lang, name])))(
  "keeps raw policy text out of the actual %s shell for %s", async (lang, name) => {
  const tr = key => t(lang, key);
  const notice = vi.fn();
  const mutate = productionMutation(lang, notice);
  const raw = new MemberApiError("Save profile", { message: "new row violates row-level security policy for table member_profiles" });
  const refuse = async () => { throw raw; };
  expect(callbacks.has(name)).toBe(true);
  // eslint-disable-next-line no-new-func -- the test runs the real handler cut from the source
  const callback = new Function(
    "mutate", "memberMutationResources", "supabase", "session", "tr", "updateMemberProfile", "createMemberCase",
    "updateMemberCase", "addCaseUpdate", "setData", "isMemberCaseScopeCurrent", "data",
    `const sessionDataClient = supabase; return (${callbacks.get(name)});`,
  )(mutate, () => [], {}, { user: { id: "member" } }, tr, refuse, refuse, refuse, refuse, () => {}, () => true, { member: { chapterId: "chapter" } });
  await expect(callback("case-or-fields", {})).rejects.toBe(raw);
  if (name === "onCreateCase") {
    expect(notice).not.toHaveBeenCalled();
    return;
  }
  expect(notice).toHaveBeenLastCalledWith(tr("toast.saveFailed"), null, { failure: true, inline: true });
  render(<LanguageProvider lang={lang}><ActionToast notice={notice.mock.calls.at(-1)[0]} failure={notice.mock.calls.at(-1)[2]?.failure} onDismiss={() => {}} /></LanguageProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent(tr("toast.saveFailed"));
  expect(document.body).not.toHaveTextContent(/row-level security|member_profiles|Save profile/);
});

const unconfirmedStatusNotice = {
  en: "We couldn't confirm the status change. Reload the page to check the task before trying again.",
  es: "No pudimos confirmar el cambio de estado. Vuelve a cargar la página para revisar la tarea antes de volver a intentarlo.",
};
it.each([
  ["a gateway fault", 503, "", "Upstream unavailable", null],
  ["a stale task version", 409, "PT409", "task changed; reload before saving", "rpcError.conflict"],
  ["invalid task fields", 400, "22023", "invalid task fields", "toast.saveFailed"],
].flatMap(row => ["en", "es"].map(lang => [lang, ...row])))(
  "uses status-save feedback in the %s shell toast for %s", async (lang, _scenario, status, code, message, key) => {
  const start = source.indexOf("  async function handleUpdateTask(");
  const handler = source.slice(start, source.indexOf("\n  async function handleSetTaskAssignees", start));
  const notice = vi.fn();
  const rpc = vi.fn().mockResolvedValue({ status, data: null, error: { code, message } });
  // eslint-disable-next-line no-new-func -- the test runs the real handler cut from the source
  const update = new Function(
    "memberOperation", "demoActive", "mutate", "memberMutationResources", "confirmTaskWrite",
    "updateChapterTask", "sessionDataClient", "tr", "lang", "taskStatusFailureText",
    `${handler}; return handleUpdateTask;`,
  )({ run: fn => fn(), wait: value => value }, false, productionMutation(lang, notice), () => [], fn => fn(),
    updateChapterTask, { rpc }, key => t(lang, key), lang, taskStatusFailureText);

  if (!code) {
    await expect(update("task-id", { title: "New title" })).rejects.toMatchObject({ label: "Update task content" });
    expect(notice).toHaveBeenLastCalledWith(t(lang, "toast.saveFailed"), null, { failure: true });
  }
  await expect(update("task-id", { status: "done" })).rejects.toMatchObject({ label: "Update task" });
  render(<LanguageProvider lang={lang}><ActionToast notice={notice.mock.calls.at(-1)[0]} failure onDismiss={() => {}} /></LanguageProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent(key ? t(lang, key) : unconfirmedStatusNotice[lang]);
});

it.each(["en", "es"])("preserves actionable translated refusals in %s", (lang) => {
  const tr = key => t(lang, key);
  for (const [code, key] of [["23514", "rpcError.checkViolation"], ["42501", "rpcError.notPermitted"],
    ["40001", "rpcError.conflict"], ["PT409", "rpcError.conflict"]]) {
    expect(mutationFailureNotice(tr, new MemberApiError("Save", { code, message: "private SQL" }), "toast.saveFailed")).toBe(tr(key));
    expect(mutationFailureNotice(tr, new MemberApiError("Save", { code, message: "private SQL" }), null)).toBe(tr(key));
  }
  expect(mutationFailureNotice(tr, { code: "57014", message: "private SQL" }, "toast.saveFailed")).toBe(tr("error.serviceBusy"));
  expect(mutationFailureNotice(tr, { details: "scan_code_used", message: "private SQL" }, "toast.saveFailed")).toBe(tr("rpcError.scan_code_used"));
});

it.each(["en", "es"])("announces a translated fallback for an unknown refusal in %s", async (lang) => {
  const notice = vi.fn();
  const raw = new MemberApiError("Save", { code: "P0001", message: "Private database failure" });
  await expect(productionMutation(lang, notice)([], async () => { throw raw; }, "saved")).rejects.toBe(raw);
  render(<LanguageProvider lang={lang}><ActionToast notice={notice.mock.calls.at(-1)[0]} failure={notice.mock.calls.at(-1)[2]?.failure} onDismiss={() => {}} /></LanguageProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent(t(lang, "toast.saveFailed"));
  expect(document.body).not.toHaveTextContent(raw.message);
});

it.each([
  ["en", "This form was already submitted. Close it to see it in Your forms."],
  ["es", "Este formulario ya se envió. Ciérralo para verlo en Tus formularios."],
])("names an already-submitted form refusal in %s", (lang, expected) => {
  const raw = new MemberApiError("Form", { code: "22023", message: "form not submittable" });
  expect(mutationFailureNotice((key, vars) => t(lang, key, vars), raw)).toBe(expected);
});

it.each([
  ["en", "This form was not submitted. You are not an active member of the union it belongs to", /^Your form was received on Dec 28, 2026, 10:00\sAM E.T\. Nobody is assigned to read it yet\. To reach someone now, contact/u, "Submitted — +15 points"],
  ["es", "Este formulario no se envió. No eres miembro activo del sindicato al que pertenece", /^Tu formulario se recibió el 28 dic 2026.* Todavía no hay nadie asignado para leerlo\. Para comunicarte con alguien ahora, contacta/u, "Enviado — +15 puntos"],
])("says in %s when no Steward can read a form", (lang, refused, unread, points) => {
  const say = (key, vars) => t(lang, key, vars);
  const raw = new MemberApiError("Form", { code: "22023", message: "form belongs to a union you are not in", details: "form_union_left" });
  expect(mutationFailureNotice(say, raw)).toContain(refused);
  const [text, action, options] = formSubmittedNotice(say, { status: "submitted", stewardCanRead: false, submittedAt: "2026-12-28T15:00:00Z", awardedPoints: 15 }, lang);
  expect(text).toMatch(unread);
  // Three sentences to read: the notice does not leave by itself.
  vi.useFakeTimers();
  try {
    const dismissed = vi.fn();
    render(<LanguageProvider lang={lang}><ActionToast notice={text} action={action} {...options} onDismiss={dismissed} /></LanguageProvider>);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(dismissed).not.toHaveBeenCalled();
    expect(document.body).toHaveTextContent(text);
  } finally { vi.useRealTimers(); }
  // An answer that says yes, or does not say, reads as before.
  for (const stewardCanRead of [true, undefined]) expect(formSubmittedNotice(say, { status: "submitted", stewardCanRead, awardedPoints: 15 }, lang)).toEqual([points]);
  expect(formSubmittedNotice(say, { status: "submitted", awardedPoints: 0 }, lang)).toBe(null);
});

it.each([
  ["en", "Your form was not submitted. Wait for each attachment safety check to finish before submitting."],
  ["es", "Tu formulario no se envió. Espera a que termine la revisión de seguridad de cada archivo adjunto antes de enviarlo."],
])("keeps actionable form-submission guidance in %s", async (lang, expected) => {
  const notice = vi.fn();
  const raw = new MemberApiError("Form", { code: "22023", message: "wait for every attachment inspection to finish" });
  await expect(productionMutation(lang, notice)([], async () => { throw raw; }, "saved")).rejects.toBe(raw);
  render(<LanguageProvider lang={lang}><ActionToast notice={notice.mock.calls.at(-1)[0]} failure={notice.mock.calls.at(-1)[2]?.failure} onDismiss={() => {}} /></LanguageProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent(expected);
  expect(document.body).not.toHaveTextContent(raw.message);
});

const authNoticeCopy = [
  ["en", "Sign in and complete the second verification step to continue."],
  ["es", "Inicia sesión y completa el segundo paso de verificación para continuar."],
];
const authRefusal = { code: "42501", message: "authentication required" };
it.each(authNoticeCopy.flatMap(([lang, expected]) => [
  [lang, "bare", authRefusal, expected],
  [lang, "wrapped", new MemberApiError("Form", authRefusal), expected],
  [lang, "message only", { ...authRefusal, message: "Save profile: authentication required" }, expected],
]))("announces the sign-in requirement for an exact %s %s 42501", async (lang, _shape, error, expected) => {
  const notice = vi.fn();
  await expect(productionMutation(lang, notice)([], async () => { throw error; }, "saved")).rejects.toBe(error);
  expect(notice).toHaveBeenLastCalledWith(expected, null, { failure: true });
});

it.each([
  ["wait for attachment deletion to finish", "Wait for the attachment to finish being deleted, then submit again.",
    "Espera a que termine de eliminarse el archivo adjunto y vuelve a enviar el formulario."],
  ["wait for every attachment upload to finish", "Wait for all attachments to finish uploading, then submit again.",
    "Espera a que terminen de cargarse todos los archivos adjuntos y vuelve a enviar el formulario."],
  ["draw and save a current signature before submitting", "Draw and save your signature for this version of the form before submitting.",
    "Dibuja y guarda tu firma para esta versión del formulario antes de enviarlo."],
  ["form incomplete: private_field_key", "Fill in the missing required answer before submitting.",
    "Completa la respuesta obligatoria que falta antes de enviar el formulario."],
])("announces the submit_form refusal for %s in both languages", async (message, en, es) => {
  for (const [lang, expected] of [["en", en], ["es", es]]) {
    const notice = vi.fn();
    const rpc = vi.fn().mockResolvedValue({ error: { code: "22023", message } });
    const submit = () => submitForm({ rpc }, "form-id");
    await expect(productionMutation(lang, notice)([], submit, "saved")).rejects.toMatchObject({ code: "22023", label: "Form" });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("submit_form", { p_form_id: "form-id" });
    const { unmount } = render(<LanguageProvider lang={lang}><ActionToast notice={notice.mock.calls.at(-1)[0]} failure={notice.mock.calls.at(-1)[2]?.failure} onDismiss={() => {}} /></LanguageProvider>);
    expect(screen.getByRole("alert")).toHaveTextContent(expected);
    expect(screen.getByRole("alert")).not.toHaveTextContent(message);
    unmount();
  }
});

it.each([
  [new MemberApiError("Form", { code: "42501", message: "authentication required for this operation" }), "rpcError.notPermitted"],
  [{ code: "22023", message: "authentication required" }, "toast.saveFailed"],
  [new MemberApiError("Form", { code: "22023", message: "wait for every attachment upload to finish first" }), "toast.saveFailed"],
  [new MemberApiError("Form", { code: "22023", message: "draft form incomplete: private_field_key" }), "toast.saveFailed"],
  [new MemberApiError("Other", { code: "22023", message: "form incomplete: private_field_key" }), "toast.saveFailed"],
])("keeps the narrow refusal matching for %o", (error, key) => {
  expect(mutationFailureNotice(key => key, error)).toBe(key);
});
