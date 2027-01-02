import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { OrganizerPeopleSetup } from "../src/features/organizerPeople/OrganizerPeopleSetup.jsx";

afterEach(cleanup);
const chapter = { id: "north", name: "North", timeZone: "America/Chicago" };
const list = { id: "list-1", revision: 2, name: "Welcome", chapterId: "north", stages: [], goal: null };
const api = (data = { chapters: [chapter], lists: [list] }) => ({ loadSetup: vi.fn().mockResolvedValue(data), saveSetup: vi.fn().mockResolvedValue({ ...data, lists: [{ ...list, revision: 3 }] }) });
const draw = (service, scope = "admin:org:session", lang = "en") => render(<LanguageProvider lang={lang}><OrganizerPeopleSetup api={service} scopeKey={scope} /></LanguageProvider>);

describe("People list configuration controls", () => {
  it("starts new lists with no stage or goal and never asks a content reader", async () => {
    const service = api({ chapters: [chapter], lists: [] }); draw(service);
    await screen.findByRole("button", { name: "Create empty list" });
    expect(screen.queryByRole("article")).toBeNull(); expect(screen.queryByRole("progressbar")).toBeNull();
    fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Conversations" } });
    fireEvent.click(screen.getByRole("button", { name: "Create empty list" }));
    await waitFor(() => expect(service.saveSetup).toHaveBeenCalledOnce());
    expect(service.saveSetup.mock.calls[0][0]).toEqual({ id: null, expectedRevision: null, requestId: expect.any(String), name: "Conversations", chapterId: "north", stages: [], goal: null });
  });

  it("saves bilingual admin-defined stages and a goal period in the group's zone", async () => {
    const service = api(); draw(service); await screen.findByRole("textbox", { name: "List name" });
    fireEvent.click(screen.getByRole("button", { name: "Add stage" }));
    fireEvent.change(screen.getByLabelText("Stage 1 · English"), { target: { value: "Contacted" } });
    fireEvent.change(screen.getByLabelText("Stage 1 · Spanish"), { target: { value: "Contactado" } });
    fireEvent.click(screen.getByLabelText("Set a contact goal"));
    fireEvent.change(screen.getByLabelText("Target people"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("Last day (included)"), { target: { value: "2026-12-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await waitFor(() => expect(service.saveSetup).toHaveBeenCalledOnce());
    expect(service.saveSetup.mock.calls[0][0]).toMatchObject({ id: "list-1", expectedRevision: 2, stages: [{ id: null, en: "Contacted", es: "Contactado" }], goal: { target: 50, startOn: "2026-12-01", endOn: "2026-12-31", timeZone: "America/Chicago" } });
    expect(screen.getByText("Group time zone: Chicago — Central Time")).toBeTruthy();
  });

  it("blocks invalid periods with an explanation before the service is called", async () => {
    const service = api(); draw(service); await screen.findByRole("textbox", { name: "List name" });
    fireEvent.click(screen.getByLabelText("Set a contact goal"));
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2026-12-31" } });
    fireEvent.change(screen.getByLabelText("Last day (included)"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    expect(service.saveSetup).not.toHaveBeenCalled(); expect(screen.getAllByText(/Choose a target/).length).toBeGreaterThan(0);
  });

  it("lets an admin remove an accidentally added unsaved stage without losing other setup edits", async () => {
    const service = api(); draw(service); await screen.findByRole("textbox", { name: "List name" });
    fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Keep this name" } });
    fireEvent.click(screen.getByRole("button", { name: "Add stage" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove new stage 1" }));
    expect(screen.queryByLabelText("Stage 1 · English")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await waitFor(() => expect(service.saveSetup).toHaveBeenCalledOnce());
    expect(service.saveSetup.mock.calls[0][0]).toMatchObject({ name: "Keep this name", stages: [] });
  });

  it("keeps a failed draft but destroys it on a permissions refusal", async () => {
    const service = api(); service.saveSetup.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce({ code: "42501" });
    draw(service); await screen.findByRole("textbox", { name: "List name" });
    fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Keep draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await screen.findByRole("alert"); expect(screen.getByLabelText("List name").value).toBe("Keep draft");
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await screen.findByText("You no longer have access to list setup.");
    expect(screen.queryByDisplayValue("Keep draft")).toBeNull(); expect(screen.queryByRole("button")).toBeNull();
  });

  it("has English and Spanish instructions and no implicit content grant", async () => {
    draw(api(), "scope", "es"); await screen.findByRole("textbox", { name: "Nombre de la lista" });
    expect(screen.getByText(/Configurar listas no da acceso/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Añadir etapa" })).toBeTruthy();
  });

  it("adopts concurrent setup fields and keeps the unsaved draft separate after a failed recheck", async () => {
    const service = api();
    const current = { ...list, revision: 3, name: "Concurrent list name", stages: [{ id: "new-stage", en: "New shared stage", es: "Nueva etapa" }], goal: { target: 75, startOn: "2026-12-01", endOn: "2026-12-31", timeZone: chapter.timeZone } };
    service.saveSetup.mockRejectedValueOnce({ code: "PT409" }).mockResolvedValue({ chapters: [chapter], lists: [{ ...list, revision: 4 }] });
    service.loadSetup.mockResolvedValueOnce({ chapters: [chapter], lists: [list] }).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ chapters: [chapter], lists: [current] });
    draw(service); await screen.findByRole("textbox", { name: "List name" });
    fireEvent.change(screen.getByLabelText("List name"), { target: { value: "My unsaved setup" } });
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await screen.findByRole("button", { name: "Reload latest setup" });
    fireEvent.click(screen.getByRole("button", { name: "Reload latest setup" }));
    await screen.findByText("The current record could not be checked. Your text is still here; try again.");
    expect(screen.getByLabelText("List name").value).toBe("My unsaved setup");
    fireEvent.click(screen.getByRole("button", { name: "Reload latest setup" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reload latest setup" })).toBeNull());
    expect(screen.getByLabelText("List name").value).toBe("Concurrent list name");
    expect(screen.getByLabelText("Stage 1 · English").value).toBe("New shared stage");
    expect(screen.getByLabelText("Target people").value).toBe("75");
    expect(within(screen.getByRole("complementary", { name: "Your unsaved draft" })).getByText("My unsaved setup")).toBeTruthy();
    expect(document.body.textContent).not.toContain("America/Chicago");
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await waitFor(() => expect(service.saveSetup).toHaveBeenCalledTimes(2));
    expect(service.saveSetup.mock.calls[1][0]).toMatchObject({ expectedRevision: 3, name: current.name, stages: current.stages, goal: current.goal });
    expect(service.saveSetup.mock.calls[1][0].requestId).not.toBe(service.saveSetup.mock.calls[0][0].requestId);
  });

  it("removes a conflicted draft when its recheck says configuration authority is gone", async () => {
    const service = api(); service.saveSetup.mockRejectedValue({ code: "PT409" });
    draw(service); await screen.findByRole("textbox", { name: "List name" });
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await screen.findByRole("button", { name: "Reload latest setup" });
    service.loadSetup.mockRejectedValue({ code: "42501" });
    fireEvent.click(screen.getByRole("button", { name: "Reload latest setup" }));
    await screen.findByText("You no longer have access to list setup.");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("explains unavailable configuration without presenting dead controls", () => {
    draw(null); expect(screen.getByRole("status").textContent).toContain("not available yet");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each(["save", "reload"])("honors a late setup %s refusal after switching lists", async (operation) => {
    let rejectOld;
    const waiting = new Promise((_, reject) => { rejectOld = reject; });
    const other = { ...list, id: "list-2", name: "Other list" };
    const data = { chapters: [chapter], lists: [list, other] };
    const service = api(data);
    if (operation === "save") service.saveSetup = vi.fn(() => waiting);
    else { service.saveSetup.mockRejectedValue({ code: "PT409" }); service.loadSetup.mockResolvedValueOnce(data).mockImplementation(() => waiting); }
    draw(service); await screen.findByRole("textbox", { name: "List name" });
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await waitFor(() => expect(service.saveSetup).toHaveBeenCalledOnce());
    if (operation === "reload") {
      fireEvent.click(await screen.findByRole("button", { name: "Reload latest setup" }));
      await waitFor(() => expect(service.loadSetup).toHaveBeenCalledTimes(2));
    }
    fireEvent.change(screen.getByRole("combobox", { name: "People list" }), { target: { value: "list-2" } });
    fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Private replacement setup" } });
    await act(async () => { rejectOld({ status: 403 }); });
    expect(await screen.findByText("You no longer have access to list setup.")).toBeTruthy();
    expect(screen.queryByDisplayValue("Private replacement setup")).toBeNull(); expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not let an old setup visit's refusal revoke a new scope", async () => {
    let rejectOld;
    const service = api(); service.saveSetup = vi.fn(() => new Promise((_, reject) => { rejectOld = reject; }));
    const view = draw(service); await screen.findByRole("textbox", { name: "List name" });
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await waitFor(() => expect(service.saveSetup).toHaveBeenCalledOnce());
    service.loadSetup.mockResolvedValue({ chapters: [chapter], lists: [{ ...list, name: "New scope list" }] });
    view.rerender(<LanguageProvider lang="en"><OrganizerPeopleSetup api={service} scopeKey="new-admin:new-org:new-session" /></LanguageProvider>);
    await waitFor(() => expect(screen.getByLabelText("List name").value).toBe("New scope list"));
    await act(async () => { rejectOld({ code: "42501" }); });
    expect(screen.getByLabelText("List name").value).toBe("New scope list");
    expect(screen.queryByText("You no longer have access to list setup.")).toBeNull();
  });

  it("keeps setup revocation authority across API replacement within the same scope", async () => {
    let rejectOld;
    const old = api(); old.saveSetup = vi.fn(() => new Promise((_, reject) => { rejectOld = reject; }));
    const view = draw(old); await screen.findByLabelText("List name");
    fireEvent.click(screen.getByRole("button", { name: "Save list setup" }));
    await waitFor(() => expect(old.saveSetup).toHaveBeenCalledOnce());
    const next = api({ chapters: [chapter], lists: [{ ...list, name: "Replacement API list" }] });
    view.rerender(<LanguageProvider lang="en"><OrganizerPeopleSetup api={next} scopeKey="admin:org:session" /></LanguageProvider>);
    await waitFor(() => expect(screen.getByLabelText("List name").value).toBe("Replacement API list"));
    await act(async () => { rejectOld({ status: 403 }); });
    await screen.findByText("You no longer have access to list setup.");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  // #15889: as on the People page, each field keeps what was typed last, and a
  // field that was not touched again keeps the earlier draft's.
  const WORDS = {
    en: ["List name", "Save list setup", "Reload latest setup", "Your unsaved draft", "Stage 1 · English", "Stage 1 · Spanish", "Target people", "Last day (included)", "Add stage", "Stage 2 · English", "Stage 2 · Spanish"],
    es: ["Nombre de la lista", "Guardar configuración de lista", "Volver a cargar la configuración actual", "Tu borrador sin guardar", "Etapa 1 · Inglés", "Etapa 1 · Español", "Personas objetivo", "Último día (incluido)", "Añadir etapa", "Etapa 2 · Inglés", "Etapa 2 · Español"],
  };
  const row = (revision, name) => ({ ...list, revision, name, stages: [{ id: "s1", en: `Called ${revision}`, es: `Llamado ${revision}` }], goal: { target: 50, startOn: "2026-12-01", endOn: "2026-12-31" } });
  const twice = async (lang, first, second) => {
    const service = api(); service.saveSetup.mockRejectedValue({ code: "PT409" });
    for (const item of [row(2, "Welcome"), row(3, "First concurrent title"), row(4, "Second concurrent title")]) service.loadSetup.mockResolvedValueOnce({ chapters: [chapter], lists: [item] });
    draw(service, undefined, lang);
    const [name, save, reload, draft] = WORDS[lang];
    await screen.findByLabelText(name);
    const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const apart = () => screen.getByRole("complementary", { name: draft }).textContent;
    for (const [edit, title] of [[first, "First concurrent title"], [second, "Second concurrent title"]]) {
      edit(type);
      fireEvent.click(screen.getByRole("button", { name: save }));
      fireEvent.click(await screen.findByRole("button", { name: reload }));
      await waitFor(() => expect(screen.getByLabelText(name).value).toBe(title));
    }
    return { service, apart };
  };
  it.each(["en", "es"].flatMap((lang) => ["nothing", "the name", "a stage"].map((again) => [again, lang])))(
    "keeps the setup that was typed through repeated conflicts (%s typed again, %s)", async (again, lang) => {
    const [name, , , , stage] = WORDS[lang];
    const { service, apart } = await twice(lang, (type) => type(name, "Preserve my setup intent"), (type) => {
      if (again === "the name") type(name, "Typed after the reload");
      if (again === "a stage") type(stage, "Reached");
    });
    expect(apart()).toContain(again === "the name" ? "Typed after the reload" : "Preserve my setup intent");
    expect(apart()).not.toContain("concurrent title");
    expect(apart().includes("Reached")).toBe(again === "a stage");
    expect(service.saveSetup.mock.calls[1][0]).toMatchObject({ expectedRevision: 3, name: again === "the name" ? "Typed after the reload" : "First concurrent title" });
  });

  it.each(["en", "es"])("keeps each stage name, goal part and added stage by itself (%s)", async (lang) => {
    const [, , , , english, spanish, target, last, add, newEnglish, newSpanish] = WORDS[lang];
    const { apart } = await twice(lang, (type) => {
      type(english, "Reached"); type(target, "80");
      fireEvent.click(screen.getByRole("button", { name: add })); type(newEnglish, "Invited"); type(newSpanish, "Invitada");
    }, (type) => { type(spanish, "Contactada"); type(last, "2027-01-31"); });
    for (const words of ["Reached", "Contactada", "80", "2027-01-31", "Invited", "Invitada"]) expect(apart()).toContain(words);
    expect(apart()).not.toMatch(/Called|Llamado/);
  });

  it.each(["en", "es"])("does not list a stage somebody else added meanwhile as part of the unsaved draft (%s)", async (lang) => {
    const [name, save, reload, draft] = WORDS[lang];
    const theirs = { id: "s2", en: "Added by a colleague", es: "De otra persona" };
    const service = api(); service.saveSetup.mockRejectedValue({ code: "PT409" });
    for (const item of [row(2, "Welcome"), { ...row(3, "First concurrent title"), stages: [...row(3).stages, theirs] }, { ...row(4, "Second concurrent title"), stages: [...row(4).stages, theirs] }]) service.loadSetup.mockResolvedValueOnce({ chapters: [chapter], lists: [item] });
    draw(service, undefined, lang); await screen.findByLabelText(name);
    fireEvent.change(screen.getByLabelText(name), { target: { value: "Preserve my setup intent" } });
    for (const title of ["First concurrent title", "Second concurrent title"]) {
      fireEvent.click(screen.getByRole("button", { name: save }));
      fireEvent.click(await screen.findByRole("button", { name: reload }));
      await waitFor(() => expect(screen.getByLabelText(name).value).toBe(title));
    }
    const apart = screen.getByRole("complementary", { name: draft }).textContent;
    expect(apart).toContain("Preserve my setup intent"); expect(apart).toContain("Called 2");
    expect(apart).not.toContain("Added by a colleague"); expect(apart).not.toContain("De otra persona");
  });
});
