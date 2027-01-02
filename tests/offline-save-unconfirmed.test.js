// A shared save that fails
// with a network error once the request may have left says it could not be
// confirmed and asks the person to check before sending again. It never says
// "not saved" (a committed reply would then be sent twice) and never shows the
// browser's "Failed to fetch".
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mutationFailureNotice } from "../src/App.jsx";
import { catalogue, t } from "../src/lib/i18n.js";
import { coordinatorAddCaseNote, isFormChangedSinceReview, scheduleMemberMessage, sendMemberMessage, signMemberForm, startMemberConversation, submitForm } from "../src/lib/memberApi.js";
import { MemberApiError, withSoftRpcDeadline } from "../src/lib/memberApiError.js";
import { isConfirmedRefusal, isOfflineError, isRequestTimeoutError, isUnansweredWrite } from "../src/lib/outbox.js";
import { memberMutationResources } from "../src/lib/memberSessionLoader.js";
import { createSessionBoundDataClient } from "../src/lib/sessionBoundDataClient.js";
// Union Ground has no member PIN step-up; the extracted handlers still take the slot.
const isStepUpRequired = () => false;

const { en, es } = catalogue;
const tr = (key, vars) => t("en", key, vars);
afterEach(() => { vi.restoreAllMocks(); });

describe("the save-failure sentence", () => {
  it("says the save could not be confirmed, in English and Spanish, never the driver's text", () => {
    const lost = new MemberApiError("Send message", { message: "TypeError: Failed to fetch" });
    expect(mutationFailureNotice(tr, lost, null)).toBe(en["offline.unconfirmed"]);
    expect(mutationFailureNotice((key, vars) => t("es", key, vars), lost, "toast.saveFailed")).toBe(es["offline.unconfirmed"]);
    expect(en["offline.unconfirmed"]).not.toMatch(/not saved/i);
  });

  it("keeps the sentences of an answer that came back (even while the browser says offline) and of a timeout", () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    expect(mutationFailureNotice(tr, new MemberApiError("Book", { message: "conflict", code: "409" }), "toast.saveFailed")).toBe(en["toast.saveFailed"]);
    expect(mutationFailureNotice(tr, Object.assign(new Error("x"), { name: "TimeoutError" }), null)).toBe(en["error.requestTimedOut"]);
  });

  it("the banner names examples of changes that can wait and actions that need a connection", () => {
    expect(en["offline.banner"]).toMatch(/You're offline\..*RSVPs and profile edits can wait.*Booking one-on-ones and voting need a connection/);
    expect(es["offline.banner"]).toMatch(/Sin conexión\..*confirmaciones de asistencia y los cambios de perfil pueden quedar pendientes.*Para reservar reuniones individuales o votar necesitas conexión/);
  });
});

// The production write path from src/App.jsx (mutate/mutateWithOutcome) with
// the real sendMemberMessage over the real session-bound data client.
describe("a reply sent while offline, reconnecting during the session check", () => {
  const source = readFileSync("src/App.jsx", "utf8");
  const start = source.indexOf("  async function mutate(");
  const mutation = source.slice(start, source.indexOf("\n  function handlePlanAction", start));
  const names = ["memberOperation", "demoActive", "sessionRef", "isOfflineError", "enqueueOffline", "isStepUpRequired", "setSessionRestricted",
    "setStepUpOpen", "setNotice", "mutationFailureNotice", "tr", "refresh", "captureProductAction", "captureSanitizedDiagnostic", "setDataError",
    "isRequestTimeoutError", "learningToastAction", "learningPeriod", "captureDemoAction", "view"];

  it("says it could not be confirmed, not that it was not saved", async () => {
    const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    let finishCheck;
    const checking = new Promise((resolve) => { finishCheck = resolve; });
    const rpc = vi.fn(async () => ({ data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } }));
    // The writer's session check is still running when the device reconnects;
    // the reply then leaves, may be stored, and its answer is lost.
    const writer = { client: async () => { await checking; return { rpc }; }, session: async () => ({}) };
    const data = createSessionBoundDataClient(writer, null);
    const notices = [];
    // eslint-disable-next-line no-new-func -- evaluates source extracted from the module under test
    const mutateWithOutcome = new Function(...names, `${mutation}\nreturn mutateWithOutcome;`)(
      { run: (fn) => fn(), wait: (value) => value, assertCurrent: () => {} }, false, { current: { user: { id: "member" } } },
      isOfflineError, async () => false, isStepUpRequired, () => {}, () => {}, (notice) => notices.push(notice), mutationFailureNotice,
      tr, async () => {}, () => {}, () => {}, () => {}, isRequestTimeoutError, () => null, null, () => {}, "messages");
    const sending = mutateWithOutcome(["conversations"], () => sendMemberMessage(data, "conversation-1", "See you at the meeting"), "Sent");
    online.mockReturnValue(true);
    finishCheck();
    await expect(sending).rejects.toThrow();
    expect(rpc).toHaveBeenCalledWith("send_member_message", { p_conversation_id: "conversation-1", p_body: "See you at the meeting" });
    expect(notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(notices.at(-1)).not.toMatch(/Failed to fetch/);
  });
});

// After a lost answer the person is told to check, so
// the real handlers reload what the write would have changed before the error
// reaches the dialog (the draft stays). An answer that came back reloads nothing.
describe("the message handlers after a lost answer", () => {
  const source = readFileSync("src/App.jsx", "utf8");
  const slice = (from, to) => { const at = source.indexOf(from); return source.slice(at, source.indexOf(to, at)); };
  const mutation = slice("  async function mutate(", "\n  function handlePlanAction");
  const handlers = slice("  async function handleSendMemberMessage(", "\n  const demoStewardContactRef");
  const names = ["memberOperation", "demoActive", "sessionRef", "isOfflineError", "enqueueOffline", "isStepUpRequired", "setSessionRestricted",
    "setStepUpOpen", "setNotice", "mutationFailureNotice", "tr", "refresh", "captureProductAction", "captureSanitizedDiagnostic", "setDataError",
    "isRequestTimeoutError", "learningToastAction", "learningPeriod", "captureDemoAction", "view", "session", "data", "patchConversation",
    "conversationDateLabel", "lang", "memberMutationResources", "sendMemberMessage", "startMemberConversation", "sessionDataClient",
    "memberLoaderRef", "setData", "isUnansweredWrite", "sharedPersonaSession"];
  function build(answer, { enqueued = false } = {}) {
    const state = { notices: [], refreshes: [], conversation: { id: "c1", preview: "Hello", messages: [{ id: "m0", body: "Hello", created_at: "2026-11-22T12:00:00Z" }] } };
    const rpc = vi.fn(async () => answer);
    const client = createSessionBoundDataClient({ client: async () => ({ rpc }), session: async () => ({}) }, null);
    const refresh = vi.fn(async (_session, resources) => { state.refreshes.push({ resources, bubbles: state.conversation.messages.length }); });
    // eslint-disable-next-line no-new-func -- evaluates source extracted from the module under test
    const made = new Function(...names, `${mutation}\n${handlers}\nreturn { handleSendMemberMessage, handleStartMemberConversation, mutateWithOutcome };`)(
      { run: (fn) => fn(), wait: (value) => value, assertCurrent: () => {} }, false, { current: { user: { id: "member" } } },
      isOfflineError, async () => enqueued, isStepUpRequired, () => {}, () => {}, (notice) => state.notices.push(notice), mutationFailureNotice,
      tr, refresh, () => {}, () => {}, () => {}, isRequestTimeoutError, () => null, null, () => {}, "messages", { user: { id: "member" } },
      { member: { fullName: "Worker" } }, (_id, change) => { state.conversation = change(state.conversation); }, () => "now", "en",
      memberMutationResources, sendMemberMessage, startMemberConversation, client, { current: null }, () => {}, isUnansweredWrite, false);
    return { state, rpc, refresh, ...made };
  }
  const lost = { data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } };

  it("a reply whose answer was lost: says to check, and reloads the thread after dropping the pending bubble", async () => {
    const { state, refresh, handleSendMemberMessage } = build(lost);
    await expect(handleSendMemberMessage("c1", "See you at the meeting")).rejects.toThrow();
    expect(state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(state.refreshes[0]).toEqual({ resources: memberMutationResources("sendMemberMessage"), bubbles: 1 });
  });

  // #15727: a send that took too long got no answer either.
  it.each([["a reply", "sendMemberMessage"], ["a new conversation", "startMemberConversation"]])("%s that timed out: says to check, never to try again, and reloads", async (_kind, resource) => {
    const { state, refresh, handleSendMemberMessage, handleStartMemberConversation } = build({ data: null, error: { message: "TimeoutError: signal timed out", details: "", hint: "", code: "" } });
    const send = resource === "sendMemberMessage" ? handleSendMemberMessage("c1", "See you at the meeting") : handleStartMemberConversation("First question");
    await expect(send).rejects.toThrow();
    expect(state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(refresh).toHaveBeenCalledWith(expect.anything(), memberMutationResources(resource));
  });

  // A gateway can answer 502 or 504 after the message was stored (#15727).
  it.each([502, 504])("a reply a gateway answered with %i: says to check, and reloads", async (status) => {
    const { state, refresh, handleSendMemberMessage } = build({ data: null, status, error: { message: "upstream request timeout" } });
    await expect(handleSendMemberMessage("c1", "See you at the meeting")).rejects.toMatchObject({ status });
    expect(state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  // The database connection was lost around the commit: the code says so, and
  // proves nothing about the message (#16195).
  it.each([[503, "PGRST001"], [503, "57P01"], [500, "08006"]])("a reply answered with %i and %s: says to check, and reloads", async (status, code) => {
    const { state, refresh, handleSendMemberMessage } = build({ data: null, status, error: { message: "Database client error", details: "", hint: "", code } });
    await expect(handleSendMemberMessage("c1", "See you at the meeting")).rejects.toMatchObject({ status, code });
    expect(state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["P0002", "conversation not found"],
    ["55P03", "could not obtain lock on row"],
    ["55000", "object not in prerequisite state"],
    ["55006", "object in use"],
    ["54000", "limit reached"],
    ["57014", "canceling statement due to statement timeout"],
  ])("a database refusal %s that travels as a 500 keeps its code and stays a refusal", async (code, message) => {
    const { refresh, handleSendMemberMessage } = build({ data: null, status: 500, error: { message, details: "", hint: "", code } });
    const failure = await handleSendMemberMessage("c1", "See you at the meeting").catch((error) => error);
    expect(failure.code).toBe(code);
    expect(failure.status).toBeUndefined();
    expect(isConfirmedRefusal(failure)).toBe(true);
    expect(isUnansweredWrite(failure)).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a soft deadline leaves the message request running and reloads instead of confirming refusal", async () => {
    let finish;
    const request = new Promise((resolve) => { finish = resolve; });
    const { state, refresh, handleSendMemberMessage } = build(await withSoftRpcDeadline(request, 0));
    const failure = await handleSendMemberMessage("c1", "Still sending").catch((error) => error);
    finish({ data: { messageId: "m1" }, error: null });
    expect(failure.code).toBe("57014");
    expect(isConfirmedRefusal(failure)).toBe(false);
    expect(state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([[500, "soft deadline exceeded"], [504, "canceling statement due to statement timeout"]])(
    "an ambiguous %i cancellation is not a proven message refusal", async (status, message) => {
      const { handleSendMemberMessage, refresh } = build({ data: null, status, error: { code: "57014", message } });
      const failure = await handleSendMemberMessage("c1", "Still sending").catch((error) => error);
      expect(failure.status).toBe(status);
      expect(isConfirmedRefusal(failure)).toBe(false);
      expect(refresh).toHaveBeenCalledTimes(1);
    });

  it.each(["54000", "55P03", "57014"])("a %s response to scheduling does not settle a case note", async (code) => {
    const message = code === "57014" ? "canceling statement due to statement timeout" : "database refusal";
    const client = { rpc: async () => ({ data: null, status: 500, error: { code, message } }) };
    const scheduled = await scheduleMemberMessage(client, "c1", "Hello", "2027-01-02T09:00:00Z").catch((error) => error);
    expect(isConfirmedRefusal(scheduled)).toBe(true);
    const note = await coordinatorAddCaseNote(client, "case", "Note").catch((error) => error);
    expect(note).toMatchObject({ code, status: 500 });
    expect(isConfirmedRefusal(note)).toBe(false);
    expect(isUnansweredWrite(note)).toBe(true);
  });

  it("a reply the server refused: no reload, the refusal stands", async () => {
    const { refresh, handleSendMemberMessage } = build({ data: null, error: { message: "not permitted", details: "", hint: "", code: "42501" } });
    await expect(handleSendMemberMessage("c1", "See you at the meeting")).rejects.toThrow();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("a new conversation whose answer was lost: reloads the inbox", async () => {
    const { state, refresh, handleStartMemberConversation } = build(lost);
    await expect(handleStartMemberConversation("First question")).rejects.toThrow();
    expect(state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(refresh).toHaveBeenCalledWith(expect.anything(), memberMutationResources("startMemberConversation"));
  });

  it("a queueable write kept on the device keeps the queued notice", async () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    const { state, mutateWithOutcome } = build(lost, { enqueued: true });
    const outcome = await mutateWithOutcome([], () => Promise.reject(new TypeError("Failed to fetch")), "Saved", { kind: "rsvp", args: ["event-1", "going"] });
    expect(outcome.status).toBe("queued");
    expect(state.notices.at(-1)).toBe(en["offline.queued"]);
    expect(state.notices).not.toContain(en["offline.unconfirmed"]);
  });
});

describe("the form submit and sign handlers after a lost answer", () => {
  const source = readFileSync("src/App.jsx", "utf8");
  const slice = (from, to) => { const at = source.indexOf(from); return source.slice(at, source.indexOf(to, at)); };
  const mutation = slice("  async function mutate(", "\n  function handlePlanAction");
  const reload = slice("  async function reloadAfterUnconfirmedWrite(", "\n  const demoStewardContactRef");
  const submitHandler = slice("  async function handleSubmitForm(", "\n  // REQ-UG-FORMS-DISCARD-DRAFT-AND-TEMPLATE-SIGNATURE-20261111:");
  const signHandler = slice("  async function handleSignForm(", "\n  function handleAddFormFile(");
  const names = ["memberOperation", "demoActive", "sessionRef", "isOfflineError", "enqueueOffline", "isStepUpRequired", "setSessionRestricted",
    "setStepUpOpen", "setNotice", "mutationFailureNotice", "tr", "refresh", "captureProductAction", "captureSanitizedDiagnostic", "setDataError",
    "isRequestTimeoutError", "learningToastAction", "learningPeriod", "captureDemoAction", "view", "memberMutationResources", "submitForm",
    "signMemberForm", "sessionDataClient", "isFormChangedSinceReview", "isUnansweredWrite", "formSubmittedNotice", "lang",
    "demoDraftRowsRef", "demoFormSignaturesRef", "demoStewardApi", "data", "setData", "awardDemoPoints", "patchDemoForm"];

  function build(answer) {
    const state = { notices: [], refreshes: [] };
    const rpc = vi.fn(async () => answer);
    const client = createSessionBoundDataClient({ client: async () => ({ rpc }), session: async () => ({}) }, null);
    const refresh = vi.fn(async (_session, resources) => { state.refreshes.push(resources); });
    // eslint-disable-next-line no-new-func -- the test runs the real handler cut from the source
    const made = new Function(...names, `${mutation}\n${reload}\n${submitHandler}\n${signHandler}\nreturn { handleSubmitForm, handleSignForm };`)(
      { run: (fn) => fn(), wait: (value) => value, assertCurrent: () => {} }, false, { current: { user: { id: "member" } } },
      isOfflineError, async () => false, isStepUpRequired, () => {}, () => {}, (notice) => state.notices.push(notice), mutationFailureNotice,
      tr, refresh, () => {}, () => {}, () => {}, isRequestTimeoutError, () => null, null, () => {}, "forms",
      memberMutationResources, submitForm, signMemberForm, client, isFormChangedSinceReview, isUnansweredWrite, () => null, "en",
      { current: new Map() }, { current: new Map() }, { enqueueForm: () => {} }, { forms: [] }, () => {}, () => null, () => null);
    return { state, rpc, refresh, ...made };
  }

  const lost = { data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } };
  const review = { templateKey: "grievance", answers: { summary: "Shift change" }, dataVersion: 2, attachmentIds: [] };

  it("refreshes member_forms and says to check when submit_form loses its reply", async () => {
    const { state, refresh, handleSubmitForm } = build(lost);
    await expect(handleSubmitForm("form-1", review)).rejects.toThrow();
    expect(state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(state.refreshes).toEqual([memberMutationResources("submitForm")]);
  });

  it.each([
    ["timeout", { data: null, error: { message: "TimeoutError: signal timed out", details: "", hint: "", code: "" } }],
    ["gateway 502", { data: null, status: 502, error: { message: "bad gateway" } }],
    ["gateway 504", { data: null, status: 504, error: { message: "upstream request timeout" } }],
  ])("refreshes member_forms on submit_form %s and says to check", async (_kind, answer) => {
    const { state, refresh, handleSubmitForm } = build(answer);
    await expect(handleSubmitForm("form-1", review)).rejects.toThrow();
    expect(state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(refresh).toHaveBeenCalledWith(expect.anything(), memberMutationResources("submitForm"));
  });

  it("still refreshes member_forms on form_changed_since_review, and skips refresh on a confirmed refusal", async () => {
    const changed = build({ data: null, status: 409, error: { message: "changed", details: "form_changed_since_review", code: "PT409" } });
    await expect(changed.handleSubmitForm("form-1", review)).rejects.toThrow();
    expect(changed.refresh).toHaveBeenCalledWith(expect.anything(), memberMutationResources("submitForm"));

    const refused = build({ data: null, status: 403, error: { message: "not permitted", details: "", code: "42501" } });
    await expect(refused.handleSubmitForm("form-1", review)).rejects.toThrow();
    expect(refused.refresh).not.toHaveBeenCalled();
  });

  it("refreshes member_forms when sign_member_form loses its reply, and skips refresh on a confirmed refusal", async () => {
    const dropped = build(lost);
    await expect(dropped.handleSignForm("form-1", { strokes: [] }, true, review)).rejects.toThrow();
    expect(dropped.state.notices.at(-1)).toBe(en["offline.unconfirmed"]);
    expect(dropped.refresh).toHaveBeenCalledWith(expect.anything(), memberMutationResources("signMemberForm"));

    const refused = build({ data: null, status: 403, error: { message: "not permitted", details: "", code: "42501" } });
    await expect(refused.handleSignForm("form-1", { strokes: [] }, true, review)).rejects.toThrow();
    expect(refused.refresh).not.toHaveBeenCalled();
  });
});
