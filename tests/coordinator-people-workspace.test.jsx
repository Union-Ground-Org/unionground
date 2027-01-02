import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorPeopleWorkspace } from "../src/features/organizerPeople/CoordinatorPeopleWorkspace.jsx";

afterEach(cleanup);
const member = { id: "member-1", name: "Amina Reed", chapter: "North", stageId: "contacted", revision: 4, nextStep: "Arrange a meeting", needsFollowUp: false };
const list = { id: "list-1", name: "New member conversations", timeZone: "America/Chicago", chapters: [{ value: "north", label: "North" }], stages: [{ id: "contacted", en: "Contacted", es: "Contactado" }, { id: "invited", en: "Invited", es: "Invitado" }] };
const approvedPage = { people: [member], filterCounts: { total: 60, chapter: { north: 60 }, stage: { contacted: 30, invited: 30 }, needsFollowUp: null }, goal: { completed: 30, target: 50 }, nextCursor: "member-1" };
function api(overrides = {}) { return { loadLists: vi.fn().mockResolvedValue([list]), loadPage: vi.fn().mockResolvedValue(approvedPage), saveCurrent: vi.fn().mockResolvedValue({}), loadPerson: vi.fn().mockResolvedValue({ ...member, revision: 5 }), ...overrides }; }
const draw = (service, scope = "actor:org:coordinator:session", lang = "en") => render(<LanguageProvider lang={lang}><CoordinatorPeopleWorkspace api={service} scopeKey={scope} /></LanguageProvider>);
const ready = () => screen.findByRole("article", { name: "Amina Reed" });
const update = async () => { await ready(); fireEvent.click(screen.getByRole("button", { name: "Update Amina Reed" })); };

describe("Coordinator People website workspace (injected authorized reader)", () => {
  it("uses bounded server pages and resets the cursor when a stable-ID filter changes", async () => {
    const service = api(); draw(service); await ready();
    fireEvent.click(screen.getByRole("button", { name: "Next people" }));
    await waitFor(() => expect(service.loadPage).toHaveBeenLastCalledWith({ listId: "list-1", chapter: null, stage: null, followUp: false, cursor: "member-1" }));
    await ready(); fireEvent.click(screen.getByRole("button", { name: "Invited · 30" }));
    await waitFor(() => expect(service.loadPage).toHaveBeenLastCalledWith({ listId: "list-1", chapter: null, stage: "invited", followUp: false, cursor: null }));
    expect(screen.getByText("Goal for the whole list, including people outside this page and these filters.")).toBeTruthy();
  });

  it("does not advance contact time when saving a next step or moving a stage", async () => {
    const service = api(); draw(service); await update();
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Ask about a meeting" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Stage" }), { target: { value: "invited" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Needs follow-up" }));
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await waitFor(() => expect(service.saveCurrent).toHaveBeenCalledOnce());
    expect(service.saveCurrent.mock.calls[0][0]).toEqual({ listId: "list-1", memberId: "member-1", expectedRevision: 4, requestId: expect.any(String), changes: { stageId: "invited", nextStep: "Ask about a meeting", needsFollowUp: true }, recordContact: false });
  });

  it("records a contact as an explicit operation; browser sends no actor or contact time", async () => {
    const service = api(); draw(service); await update();
    fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
    await waitFor(() => expect(service.saveCurrent).toHaveBeenCalledOnce());
    const request = service.saveCurrent.mock.calls[0][0];
    expect(request.recordContact).toBe(true); expect(request).not.toHaveProperty("lastContactAt"); expect(request).not.toHaveProperty("actorId");
  });

  it("retains a failed draft, explains the failure and reuses its request ID on an exact retry", async () => {
    const service = api({ saveCurrent: vi.fn().mockRejectedValueOnce(new Error("network details are private")).mockResolvedValue({}) });
    draw(service); await update();
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Keep my draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The update could not reach the service. Your text is still here; try again.");
    expect(screen.getByLabelText("Next step").value).toBe("Keep my draft");
    expect(screen.queryByText("network details are private")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await waitFor(() => expect(service.saveCurrent).toHaveBeenCalledTimes(2));
    expect(service.saveCurrent.mock.calls[0][0].requestId).toBe(service.saveCurrent.mock.calls[1][0].requestId);
  });

  it("loads fresh field values after conflict and preserves the old draft separately", async () => {
    const service = api({ saveCurrent: vi.fn().mockRejectedValueOnce({ code: "PT409" }).mockResolvedValue({}), loadPerson: vi.fn().mockResolvedValue({ ...member, revision: 5, stageId: "invited", nextStep: "Concurrent next step", needsFollowUp: true }) });
    draw(service); await update();
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Keep my correction" } });
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect((await screen.findByRole("alert")).textContent).toContain("This record changed");
    fireEvent.click(screen.getByRole("button", { name: "Save update" })); expect(service.saveCurrent).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Reload current record" }));
    await waitFor(() => expect(service.loadPerson).toHaveBeenCalledWith({ listId: "list-1", memberId: "member-1" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reload current record" })).toBeNull());
    expect(screen.getByLabelText("Next step").value).toBe("Concurrent next step");
    expect(screen.getByRole("combobox", { name: "Stage" }).value).toBe("invited");
    expect(screen.getByRole("checkbox", { name: "Needs follow-up" }).checked).toBe(true);
    expect(within(screen.getByRole("complementary", { name: "Your unsaved draft" })).getByText("Keep my correction")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await waitFor(() => expect(service.saveCurrent).toHaveBeenCalledTimes(2));
    expect(service.saveCurrent.mock.calls[1][0].expectedRevision).toBe(5);
    expect(service.saveCurrent.mock.calls[1][0].changes).toEqual({ stageId: "invited", nextStep: "Concurrent next step", needsFollowUp: true });
    expect(service.saveCurrent.mock.calls[1][0].requestId).not.toBe(service.saveCurrent.mock.calls[0][0].requestId);
  });

  it("clears names, totals and unsaved text after a server authorization refusal", async () => {
    const service = api({ saveCurrent: vi.fn().mockRejectedValue({ code: "42501" }) });
    draw(service); await update();
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Private unsaved text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    expect(await screen.findByText("You no longer have access to this list.")).toBeTruthy();
    expect(screen.queryByText("Amina Reed")).toBeNull(); expect(screen.queryByDisplayValue("Private unsaved text")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull(); expect(screen.queryByRole("button")).toBeNull();
  });

  it("discards an old scope and ignores a late result from it", async () => {
    let oldResult;
    const old = api({ loadPage: vi.fn(() => new Promise((resolve) => { oldResult = resolve; })) });
    const next = api({ loadLists: vi.fn().mockResolvedValue([]) });
    const view = draw(old); await waitFor(() => expect(old.loadPage).toHaveBeenCalled());
    view.rerender(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={next} scopeKey="other:organization" /></LanguageProvider>);
    expect(await screen.findByText("No lists are available. Ask an organization Admin to set one up.")).toBeTruthy();
    oldResult(approvedPage);
    await waitFor(() => expect(screen.queryByText("Amina Reed")).toBeNull());
  });

  it("keeps count suppression authoritative, supports page-load retry, and has no held history affordance", async () => {
    const service = api({ loadPage: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ...approvedPage, filterCounts: null, goal: { hidden: true }, nextCursor: null }) });
    draw(service);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" })); await ready();
    expect(screen.getByRole("button", { name: "Invited · Hidden" })).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull(); expect(screen.queryByText(/history|timeline/i)).toBeNull();
  });

  it("uses Spanish system text and stage names without translating organization content", async () => {
    draw(api(), "scope", "es");
    await screen.findByRole("article", { name: "Amina Reed" });
    expect(screen.getByRole("option", { name: "New member conversations" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invitado · 30" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Actualizar a Amina Reed" }));
    expect(within(screen.getByRole("region", { name: "Actualizar a Amina Reed" })).getByLabelText("Próximo paso").value).toBe("Arrange a meeting");
  });

  it("names the group's clock by its place in both languages", async () => {
    draw(api()); await ready();
    expect(screen.getByText("Group time zone: Chicago — Central Time")).toBeTruthy();
    cleanup(); draw(api(), "scope", "es"); await ready();
    expect(screen.getByText("Zona horaria del grupo: Chicago — hora central")).toBeTruthy();
  });

  it("offers no filters on a list with nobody on it", async () => {
    draw(api({ loadPage: vi.fn().mockResolvedValue({ people: [], filterCounts: { total: null, chapter: { north: null }, stage: { contacted: null, invited: null }, needsFollowUp: null }, goal: { hidden: true }, nextCursor: null }) }));
    expect(await screen.findByText("No people in this list yet.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/hidden/i)).toBeNull();
  });

  it("cancel returns focus to its update control without writing", async () => {
    const service = api(); draw(service); await ready();
    const control = screen.getByRole("button", { name: "Update Amina Reed" }); control.focus(); fireEvent.click(control);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox", { name: "Next step" })).toBeNull(); expect(document.activeElement).toBe(control);
    expect(service.saveCurrent).not.toHaveBeenCalled();
  });

  it("explains unavailable current-state work without presenting dead controls", () => {
    draw(null); expect(screen.getByRole("status").textContent).toContain("not available yet");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each(["save", "reload"])("honors a late %s refusal after another person's editor replaces it", async (operation) => {
    let rejectOld;
    const waiting = new Promise((_, reject) => { rejectOld = reject; });
    const other = { ...member, id: "member-2", name: "Luis Chen", nextStep: "Other person's step" };
    const service = api({ loadPage: vi.fn().mockResolvedValue({ ...approvedPage, people: [member, other] }),
      saveCurrent: operation === "save" ? vi.fn(() => waiting) : vi.fn().mockRejectedValue({ code: "PT409" }),
      loadPerson: operation === "reload" ? vi.fn(() => waiting) : vi.fn().mockResolvedValue(member) });
    draw(service); await update();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await waitFor(() => expect(service.saveCurrent).toHaveBeenCalledOnce());
    if (operation === "reload") {
      fireEvent.click(await screen.findByRole("button", { name: "Reload current record" }));
      await waitFor(() => expect(service.loadPerson).toHaveBeenCalledOnce());
    }
    fireEvent.click(screen.getByRole("button", { name: "Update Luis Chen" }));
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Private replacement draft" } });
    await act(async () => { rejectOld({ code: "42501" }); });
    expect(await screen.findByText("You no longer have access to this list.")).toBeTruthy();
    expect(screen.queryByDisplayValue("Private replacement draft")).toBeNull();
    expect(screen.queryByText("Amina Reed")).toBeNull(); expect(screen.queryByText("Luis Chen")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull(); expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not let an old visit's refusal revoke a different scope", async () => {
    let rejectOld;
    const service = api({ saveCurrent: vi.fn(() => new Promise((_, reject) => { rejectOld = reject; })) });
    const view = draw(service); await update();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await waitFor(() => expect(service.saveCurrent).toHaveBeenCalledOnce());
    const other = { ...member, id: "other-member", name: "Jo Rivera" };
    service.loadPage.mockResolvedValue({ ...approvedPage, people: [other] });
    view.rerender(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={service} scopeKey="new-actor:new-org:new-session" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Jo Rivera" });
    await act(async () => { rejectOld({ status: 403 }); });
    expect(screen.getByRole("article", { name: "Jo Rivera" })).toBeTruthy();
    expect(screen.queryByText("You no longer have access to this list.")).toBeNull();
  });

  it("keeps revocation authority across API replacement within the same scope", async () => {
    let rejectOld;
    const old = api({ saveCurrent: vi.fn(() => new Promise((_, reject) => { rejectOld = reject; })) });
    const view = draw(old); await update();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await waitFor(() => expect(old.saveCurrent).toHaveBeenCalledOnce());
    const next = api({ loadPage: vi.fn().mockResolvedValue({ ...approvedPage, people: [{ ...member, name: "Luis Chen" }] }) });
    view.rerender(<LanguageProvider lang="en"><CoordinatorPeopleWorkspace api={next} scopeKey="actor:org:coordinator:session" /></LanguageProvider>);
    await screen.findByRole("article", { name: "Luis Chen" });
    await act(async () => { rejectOld({ code: "42501" }); });
    await screen.findByText("You no longer have access to this list.");
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("does not let a page already in flight repopulate a revoked visit", async () => {
    let rejectWrite; let resolvePage;
    const service = api({ saveCurrent: vi.fn(() => new Promise((_, reject) => { rejectWrite = reject; })),
      loadPage: vi.fn().mockResolvedValueOnce(approvedPage).mockImplementation(() => new Promise((resolve) => { resolvePage = resolve; })) });
    draw(service); await update();
    fireEvent.click(screen.getByRole("button", { name: "Save update" }));
    await waitFor(() => expect(service.saveCurrent).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Next people" }));
    await waitFor(() => expect(service.loadPage).toHaveBeenCalledTimes(2));
    await act(async () => { rejectWrite({ code: "42501" }); await Promise.resolve(); resolvePage(approvedPage); });
    expect(await screen.findByText("You no longer have access to this list.")).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull(); expect(screen.queryByRole("progressbar")).toBeNull();
  });

  // #15889: the page says the text will stay, and more than one person can
  // change the record. Each field keeps what was typed last; a field that was
  // not touched again keeps the earlier draft's.
  const WORDS = {
    en: ["Update Amina Reed", "Next step", "Save update", "Reload current record", "Your unsaved draft", "Needs follow-up", "Yes"],
    es: ["Actualizar a Amina Reed", "Próximo paso", "Guardar actualización", "Volver a cargar el registro actual", "Tu borrador sin guardar", "Necesita seguimiento", "Sí"],
  };
  it.each(["en", "es"].flatMap((lang) => ["nothing", "words", "a tap"].map((again) => [again, lang])))(
    "keeps what was typed through repeated conflicts without resubmitting it (%s typed again, %s)", async (again, lang) => {
    const [open, step, save, reload, draft, followUp, yes] = WORDS[lang];
    const service = api({ saveCurrent: vi.fn().mockRejectedValue({ code: "PT409" }),
      loadPerson: vi.fn().mockResolvedValueOnce({ ...member, revision: 5, nextStep: "First concurrent step", needsFollowUp: false }).mockResolvedValueOnce({ ...member, revision: 6, nextStep: "Second concurrent step", needsFollowUp: false }) });
    draw(service, undefined, lang); await ready(); fireEvent.click(screen.getByRole("button", { name: open }));
    fireEvent.change(screen.getByLabelText(step), { target: { value: "Preserve my intent" } });
    const apart = () => within(screen.getByRole("complementary", { name: draft }));
    const conflict = async (text) => {
      fireEvent.click(screen.getByRole("button", { name: save }));
      fireEvent.click(await screen.findByRole("button", { name: reload }));
      await waitFor(() => expect(screen.getByLabelText(step).value).toBe(text));
    };
    await conflict("First concurrent step");
    expect(apart().getByText("Preserve my intent")).toBeTruthy();
    if (again === "words") fireEvent.change(screen.getByLabelText(step), { target: { value: "Typed after the reload" } });
    if (again === "a tap") fireEvent.click(screen.getByLabelText(followUp));
    await conflict("Second concurrent step");
    expect(apart().getByText(again === "words" ? "Typed after the reload" : "Preserve my intent")).toBeTruthy();
    expect(apart().queryByText(/concurrent step/)).toBeNull();
    expect(Boolean(apart().queryByText(yes))).toBe(again === "a tap");
    expect(service.saveCurrent.mock.calls[1][0]).toMatchObject({ expectedRevision: 5, changes: { nextStep: again === "words" ? "Typed after the reload" : "First concurrent step" } });
  });

  // #16272 line 3: after a stored save whose answer is lost, typing one more
  // word and pressing Save must confirm the coordinator's own late save and
  // save the updated words instead of blaming somebody else; a real colleague
  // change still refuses without overwriting theirs and names nobody.
  it.each([
    ["en", "Update Amina Reed", "Next step", "Save update", "Update saved.", "This record changed. Reload the current record before saving; your text will stay here.", "The update could not reach the service. Your text is still here; try again."],
    ["es", "Actualizar a Amina Reed", "Próximo paso", "Guardar actualización", "Actualización guardada.", "Este registro cambió. Vuelve a cargar el registro actual antes de guardar; tu texto seguirá aquí.", "La actualización no pudo llegar al servicio. Tu texto sigue aquí; inténtalo de nuevo."],
  ])("saves an extra word typed after a lost own save, and refuses a real colleague change naming nobody (%s)", async (lang, updateBtn, stepLabel, saveBtn, savedText, changedText, failedText) => {
    let stored = { ...member, lastRequestId: null, lastSignature: null, updatedBy: "self" };
    let dropNextAnswer = true;
    const serverSave = vi.fn(async ({ expectedRevision, requestId, changes, recordContact }) => {
      const sig = JSON.stringify([expectedRevision, changes, recordContact]);
      if (stored.updatedBy === "self" && stored.lastRequestId === requestId) {
        if (stored.lastSignature !== sig) throw { code: "22023" };
        return { id: stored.id, stageId: stored.stageId, lastContactAt: null, nextStep: stored.nextStep, needsFollowUp: stored.needsFollowUp, revision: stored.revision };
      }
      if (stored.revision !== expectedRevision) throw { code: "PT409" };
      stored = { ...stored, ...changes, revision: stored.revision + 1, lastRequestId: requestId, lastSignature: sig, updatedBy: "self" };
      if (dropNextAnswer) { dropNextAnswer = false; throw new Error("connection lost"); }
      return { id: stored.id, stageId: stored.stageId, lastContactAt: null, nextStep: stored.nextStep, needsFollowUp: stored.needsFollowUp, revision: stored.revision };
    });
    const service = api({
      loadPage: vi.fn(async () => ({ ...approvedPage, people: [{ ...stored }] })),
      loadPerson: vi.fn(async () => ({ ...stored })),
      saveCurrent: serverSave,
    });
    draw(service, "actor:org:coordinator:session", lang);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: updateBtn }));
    fireEvent.change(screen.getByLabelText(stepLabel), { target: { value: "Call Tuesday" } });
    fireEvent.click(screen.getByRole("button", { name: saveBtn }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", failedText);
    expect(stored.revision).toBe(5);
    expect(stored.nextStep).toBe("Call Tuesday");

    // Type one more word after the lost answer and press Save.
    fireEvent.change(screen.getByLabelText(stepLabel), { target: { value: "Call Tuesday morning" } });
    fireEvent.click(screen.getByRole("button", { name: saveBtn }));
    expect(await screen.findByText(savedText)).toBeTruthy();
    expect(stored.revision).toBe(6);
    expect(stored.nextStep).toBe("Call Tuesday morning");

    // Now simulate a lost own save followed by a real colleague change: must refuse without overwriting theirs and name nobody.
    dropNextAnswer = true;
    fireEvent.click(screen.getByRole("button", { name: updateBtn }));
    fireEvent.change(screen.getByLabelText(stepLabel), { target: { value: "My draft after rev 6" } });
    fireEvent.click(screen.getByRole("button", { name: saveBtn }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", failedText);
    expect(stored.revision).toBe(7);

    // Colleague saves revision 8 on the server before we retry with an extra word.
    stored = { ...stored, nextStep: "Colleague change", revision: 8, lastRequestId: "colleague-req", lastSignature: "colleague-sig", updatedBy: "colleague" };
    fireEvent.change(screen.getByLabelText(stepLabel), { target: { value: "My draft after rev 6 plus one word" } });
    fireEvent.click(screen.getByRole("button", { name: saveBtn }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(changedText);
    expect(alert.textContent).not.toMatch(/Someone else|Otra persona/i);
    expect(stored.revision).toBe(8);
    expect(stored.nextStep).toBe("Colleague change");
  });

  // When "Record contact now" was stored before its answer dropped,
  // editing a word and pressing "Record contact now" again saves the edit
  // without stamping a second contact on the timeline.
  it("does not record a second contact when retrying Record contact now with an extra word after a lost answer", async () => {
    let stored = { ...member, lastRequestId: null, lastSignature: null, updatedBy: "self" };
    let contactsRecorded = 0;
    let dropNextAnswer = true;
    const serverSave = vi.fn(async ({ expectedRevision, requestId, changes, recordContact }) => {
      const sig = JSON.stringify([expectedRevision, changes, recordContact]);
      if (stored.updatedBy === "self" && stored.lastRequestId === requestId) {
        if (stored.lastSignature !== sig) throw { code: "22023" };
        return { id: stored.id, stageId: stored.stageId, lastContactAt: "2026-12-25T15:00:00Z", nextStep: stored.nextStep, needsFollowUp: stored.needsFollowUp, revision: stored.revision };
      }
      if (stored.revision !== expectedRevision) throw { code: "PT409" };
      if (recordContact) contactsRecorded += 1;
      stored = { ...stored, ...changes, revision: stored.revision + 1, lastRequestId: requestId, lastSignature: sig, updatedBy: "self" };
      if (dropNextAnswer) { dropNextAnswer = false; throw new Error("connection lost"); }
      return { id: stored.id, stageId: stored.stageId, lastContactAt: "2026-12-25T15:00:00Z", nextStep: stored.nextStep, needsFollowUp: stored.needsFollowUp, revision: stored.revision };
    });
    const service = api({ loadPage: vi.fn(async () => ({ ...approvedPage, people: [{ ...stored }] })), saveCurrent: serverSave });
    draw(service);
    await update();
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Met at shift change" } });
    fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The update could not reach the service. Your text is still here; try again.");
    expect(contactsRecorded).toBe(1);

    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Met at shift change today" } });
    fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
    expect(await screen.findByText("Contact recorded.")).toBeTruthy();
    expect(contactsRecorded).toBe(1);
    expect(stored.nextStep).toBe("Met at shift change today");
    expect(stored.revision).toBe(6);
  });

  // #16383: two answers lost in a row. The second save already carried the
  // contact over, so the third press, with or without another edit, a closed
  // and reopened conflict, or a save the server never got, stamps nothing more.
  it.each([
    ["the second save was stored", true, "Met at shift change today at noon"],
    ["the second save was stored and nothing else is typed", true, "Met at shift change today"],
    ["the second save never arrived", false, "Met at shift change today at noon"],
  ])("records one contact when two answers are lost in a row and %s", async (_name, secondStored, lastWords) => {
    let stored = { ...member, lastRequestId: null, lastSignature: null, updatedBy: "self" };
    let contactsRecorded = 0;
    let dropNextAnswer = true;
    let loseNextRequest = false;
    const serverSave = vi.fn(async ({ expectedRevision, requestId, changes, recordContact }) => {
      const sig = JSON.stringify([expectedRevision, changes, recordContact]);
      if (stored.updatedBy === "self" && stored.lastRequestId === requestId) {
        if (stored.lastSignature !== sig) throw { code: "22023" };
        return { id: stored.id, stageId: stored.stageId, lastContactAt: "2026-12-25T15:00:00Z", nextStep: stored.nextStep, needsFollowUp: stored.needsFollowUp, revision: stored.revision };
      }
      if (stored.revision !== expectedRevision) throw { code: "PT409" };
      if (loseNextRequest) { loseNextRequest = false; throw new Error("connection lost"); }
      if (recordContact) contactsRecorded += 1;
      stored = { ...stored, ...changes, revision: stored.revision + 1, lastRequestId: requestId, lastSignature: sig, updatedBy: "self" };
      if (dropNextAnswer) { dropNextAnswer = false; throw new Error("connection lost"); }
      return { id: stored.id, stageId: stored.stageId, lastContactAt: "2026-12-25T15:00:00Z", nextStep: stored.nextStep, needsFollowUp: stored.needsFollowUp, revision: stored.revision };
    });
    const service = api({ loadPage: vi.fn(async () => ({ ...approvedPage, people: [{ ...stored }] })), saveCurrent: serverSave });
    draw(service);
    await update();
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Met at shift change" } });
    fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The update could not reach the service. Your text is still here; try again.");
    expect(contactsRecorded).toBe(1);

    dropNextAnswer = secondStored;
    loseNextRequest = !secondStored;
    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: "Met at shift change today" } });
    fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
    await waitFor(() => expect(dropNextAnswer || loseNextRequest).toBe(false));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The update could not reach the service. Your text is still here; try again.");
    expect(contactsRecorded).toBe(1);

    fireEvent.change(screen.getByLabelText("Next step"), { target: { value: lastWords } });
    fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
    expect(await screen.findByText("Contact recorded.")).toBeTruthy();
    expect(contactsRecorded).toBe(1);
    expect(stored.nextStep).toBe(lastWords);
  });

  // The contact is still on record after a colleague's change made the editor reload.
  it("records one contact when the editor reloads after a lost answer", async () => {
    let revision = 4;
    let last = null;
    const contacts = [];
    const losing = [true, true];
    const saveCurrent = vi.fn(async ({ expectedRevision, requestId, recordContact }) => {
      if (last === requestId) return { ...member, revision };
      if (revision !== expectedRevision) throw { code: "PT409" };
      if (recordContact) contacts.push(requestId);
      revision += 1; last = requestId;
      if (losing.shift()) throw new Error("connection lost");
      return { ...member, revision };
    });
    draw(api({ saveCurrent, loadPerson: vi.fn(async () => ({ ...member, revision, nextStep: "Colleague change" })) }));
    await update();
    const step = () => screen.getByLabelText("Next step");
    const press = () => fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
    fireEvent.change(step(), { target: { value: "Met" } });
    press();
    await screen.findByRole("alert");
    fireEvent.change(step(), { target: { value: "Met today" } });
    press();
    await waitFor(() => expect(losing).toEqual([]));
    await screen.findByRole("alert");
    revision += 1; last = "colleague";
    fireEvent.change(step(), { target: { value: "Met today at noon" } });
    press();
    fireEvent.click(await screen.findByRole("button", { name: "Reload current record" }));
    await waitFor(() => expect(step().value).toBe("Colleague change"));
    press();
    expect(await screen.findByText("Contact recorded.")).toBeTruthy();
    expect(contacts).toHaveLength(1);
  });
});
