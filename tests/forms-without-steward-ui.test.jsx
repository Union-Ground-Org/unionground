// #16151: on the page where a Steward is assigned, an Admin and an Advisor see
// where forms wait that no Steward can read, and get to the right form in one
// step. The database answers get_forms_without_steward (#16151); an
// older one does not have it, and then the page is as before.
import { confirmChange } from "./helpers/confirmChange.js";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { RecordPartFocus } from "../src/components/RecordPartFocus.jsx";
import { AdminChapterAccess } from "../src/features/chapterAccess/FormsWithoutSteward.jsx";
import { AdvisorRoles } from "../src/features/advisorLocal/AdvisorLocal.jsx";
import { notificationDestination } from "../src/lib/notificationDestinations.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";

vi.mock("../src/lib/unitSettings.js", async (original) => ({ ...(await original()), createUnitSettingsApi: () => null }));

const wrap = (node, lang = "en") => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
const gap = (over = {}) => ({ chapterId: "north", chapterName: "Alder North", shows: "some", forms: null, units: [{ id: "u", name: "Night shift" }], ...over });
const workspace = (chapterId) => ({
  chapterId, policy: { steward_grievances: false, steward_breadth: "chapter" },
  members: [{ id: "m", name: "Fictional Mira" }], units: [{ id: "u", name: "Night shift", members: ["m"] }], committees: [], grants: [], roles: [], settings: [],
  grantableRoles: ["advisor", "coordinator", "steward"], hasMoreMembers: false, hasMoreUnits: false, hasMoreCommittees: false,
});
// A client whose answer to the new call is `answer()`; every other call works.
function backend(answer) {
  const calls = [];
  const rpc = vi.fn(async (name, args) => {
    calls.push([name, args]);
    if (name === "get_forms_without_steward") return answer();
    if (name === "get_chapter_access_workspace") return { data: workspace(args.p_chapter), error: null };
    if (name === "get_member_invitations") return { data: { chapters: [{ id: "north", name: "Alder North", grantsAccess: true }, { id: "south", name: "Alder South", grantsAccess: true }], items: [] }, error: null };
    return { data: { updated: true }, error: null };
  });
  return { rpc, calls };
}
const admin = (client, lang) => render(wrap(<AdminChapterAccess client={client} chapterId="north" chapterName="Alder North" />, lang));

describe("where a form waits that no Steward can read", () => {
  it.each([
    ["en", "number", 7, "Alder North: 7 forms are waiting and no committee member can read them.", "Assign a committee member in Alder North"],
    ["en", "some", null, "Alder North: at least one form is waiting and no committee member can read it.", "Assign a committee member in Alder North"],
    ["en", "members", null, "Alder North: some workers have no committee member. Nobody can read what they send, not even a form with a deadline.", "Assign a committee member in Alder North"],
    ["es", "number", 7, "Alder North: hay 7 formularios en espera y nadie puede leerlos.", "Asignar un miembro del comité en Alder North"],
    ["es", "some", null, "Alder North: hay al menos un formulario en espera y nadie puede leerlo.", "Asignar un miembro del comité en Alder North"],
    ["es", "members", null, "Alder North: algunos trabajadores no tienen miembro del comité. Nadie puede leer lo que envían, ni siquiera un formulario con plazo.", "Asignar un miembro del comité en Alder North"],
  ])("says it in plain words (%s, %s)", async (lang, shows, forms, sentence, button) => {
    admin(backend(() => ({ data: [gap({ shows, forms })], error: null })), lang);
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.getByText(lang === "es" ? "Unidades sin miembro del comité: Night shift." : "Units without a committee member: Night shift.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: button })).toBeInTheDocument();
  });

  it("opens the form on the committee member role in one step, and the line goes once one is assigned", async () => {
    let waiting = [gap()];
    const client = backend(() => ({ data: waiting, error: null }));
    admin(client);
    fireEvent.click(await screen.findByRole("button", { name: "Assign a committee member in Alder North" }));
    await waitFor(() => expect(document.activeElement).toHaveAttribute("name", "member"));
    const form = document.activeElement.closest("form");
    expect(form.elements.role).toHaveValue("steward");
    fireEvent.change(form.elements.member, { target: { value: "m" } });
    fireEvent.change(form.elements.scope, { target: { value: "unit:u" } });
    waiting = [];
    fireEvent.submit(form);
    confirmChange();
    await waitFor(() => expect(client.calls).toContainEqual(["set_member_access_role", { p_chapter: "north", p_user: "m", p_role: "steward", p_enabled: true, p_unit: "u", p_committee: null }]));
    await waitFor(() => expect(screen.queryByText("Workers without a committee member")).not.toBeInTheDocument());
  });

  it("takes an Admin of the whole union to a campaign they do not have open, and back", async () => {
    const client = backend(() => ({ data: [gap({ chapterId: "south", chapterName: "Alder South" })], error: null }));
    admin(client);
    fireEvent.click(await screen.findByRole("button", { name: "Assign a committee member in Alder South" }));
    expect(await screen.findByText("These are the roles of Alder South.")).toBeInTheDocument();
    await waitFor(() => expect(client.calls.filter(([name]) => name === "get_chapter_access_workspace").at(-1)[1].p_chapter).toBe("south"));
    await waitFor(() => expect(document.activeElement).toHaveAttribute("name", "member"));
    expect(document.activeElement.closest("form").elements.role).toHaveValue("steward");
    fireEvent.click(screen.getByRole("button", { name: "Back to Alder North" }));
    await waitFor(() => expect(client.calls.filter(([name]) => name === "get_chapter_access_workspace").at(-1)[1].p_chapter).toBe("north"));
    expect(screen.queryByText("These are the roles of Alder South.")).not.toBeInTheDocument();
  });

  it("starts the other chapter with its whole list, not with the search of the first one", async () => {
    const client = backend(() => ({ data: [gap({ chapterId: "south", chapterName: "Alder South" })], error: null }));
    admin(client);
    await screen.findByRole("button", { name: "Give access" });
    const search = document.querySelector("input[name=query]");
    fireEvent.change(search, { target: { value: "Mira" } });
    fireEvent.submit(search.closest("form"));
    const reads = () => client.calls.filter(([name]) => name === "get_chapter_access_workspace").map(([, args]) => args);
    await waitFor(() => expect(JSON.stringify(reads().at(-1))).toContain("Mira"));
    fireEvent.click(await screen.findByRole("button", { name: "Assign a committee member in Alder South" }));
    await waitFor(() => expect(reads().at(-1).p_chapter).toBe("south"));
    expect(JSON.stringify(reads().at(-1))).not.toContain("Mira");
    await waitFor(() => expect(document.activeElement).toHaveAttribute("name", "member"));
    // Back is not a press on Assign: the form there does not open on Steward.
    fireEvent.click(screen.getByRole("button", { name: "Back to Alder North" }));
    await waitFor(() => expect(reads().at(-1).p_chapter).toBe("north"));
    await screen.findByRole("button", { name: "Give access" });
    expect(document.querySelector("select[name=role]")).not.toHaveValue("steward");
  });

  it("keeps the page on its campaign while a role is being saved, so a refusal is read", async () => {
    const client = backend(() => ({ data: [gap({ chapterId: "south", chapterName: "Alder South" }), gap()], error: null }));
    const answered = client.rpc.getMockImplementation();
    let refuse;
    client.rpc.mockImplementation((name, args) => (name === "set_member_access_role"
      ? new Promise((resolve) => { refuse = () => resolve({ data: null, error: { code: "42501", message: "refused" } }); }) : answered(name, args)));
    admin(client);
    fireEvent.click(await screen.findByRole("button", { name: "Assign a committee member in Alder South" }));
    await waitFor(() => expect(document.activeElement).toHaveAttribute("name", "member"));
    const form = document.activeElement.closest("form");
    fireEvent.change(form.elements.member, { target: { value: "m" } });
    fireEvent.change(form.elements.scope, { target: { value: "unit:u" } });
    fireEvent.submit(form);
    confirmChange();
    await waitFor(() => expect(refuse).toBeTypeOf("function"));
    for (const name of ["Back to Alder North", "Assign a committee member in Alder North"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(button);
    }
    expect(screen.getByText("These are the roles of Alder South.")).toBeInTheDocument();
    refuse();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to Alder North" })).not.toHaveAttribute("aria-disabled");
  });

  it("reads the card again when the answer to a save is lost", async () => {
    let waiting = [gap()];
    const client = backend(() => ({ data: waiting, error: null }));
    const answered = client.rpc.getMockImplementation();
    client.rpc.mockImplementation(async (name, args) => {
      if (name !== "set_member_access_role") return answered(name, args);
      waiting = [];
      return { data: null, error: { code: "", message: "Failed to fetch" } };
    });
    admin(client);
    fireEvent.click(await screen.findByRole("button", { name: "Assign a committee member in Alder North" }));
    await waitFor(() => expect(document.activeElement).toHaveAttribute("name", "member"));
    const form = document.activeElement.closest("form");
    fireEvent.change(form.elements.member, { target: { value: "m" } });
    fireEvent.change(form.elements.scope, { target: { value: "unit:u" } });
    fireEvent.submit(form);
    confirmChange();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Workers without a committee member")).not.toBeInTheDocument());
  });

  it("leads an Admin of the whole union who has no chapter of their own to the one that waits", async () => {
    const client = backend(() => ({ data: [gap({ chapterId: "south", chapterName: "Alder South" })], error: null }));
    render(wrap(<><RecordPartFocus part="roles" /><AdminChapterAccess client={client} chapterId="" /></>));
    const press = await screen.findByRole("button", { name: "Assign a committee member in Alder South" });
    // The notice leads to this part of the page, by its heading.
    await waitFor(() => expect(document.activeElement).toHaveTextContent("Roles, units and committees"));
    expect(press.closest(".chapter-access")).toBeTruthy();
    fireEvent.click(press);
    await waitFor(() => expect(document.activeElement).toHaveAttribute("name", "member"));
    expect(document.activeElement.closest("form").elements.role).toHaveValue("steward");
    expect(client.calls.filter(([name]) => name === "get_chapter_access_workspace").at(-1)[1].p_chapter).toBe("south");
    expect(screen.queryByRole("button", { name: /^Back to/u })).not.toBeInTheDocument();
  });

  it("chooses the chapter on the Advisor's page, and leaves out one the page does not list", async () => {
    const client = backend(() => ({ data: [gap({ chapterId: "south", chapterName: "Alder South" }), gap({ chapterId: "far", chapterName: "Alder Far" })], error: null }));
    render(wrap(<AdvisorRoles client={client} selfId="self" lang="en" scope={{ organizationWide: true, chapterId: null }} />));
    fireEvent.click(await screen.findByRole("button", { name: "Assign a committee member in Alder South" }));
    expect(screen.queryByText(/Alder Far/u)).not.toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toHaveAttribute("name", "member"));
    expect(document.activeElement.closest("form").elements.role).toHaveValue("steward");
    expect(client.calls.filter(([name]) => name === "get_chapter_access_workspace").at(-1)[1].p_chapter).toBe("south");
  });

  it.each(["PGRST202", "42883"])("shows the page as before while the database does not have the call (%s)", async (code) => {
    admin(backend(() => ({ data: null, error: { code, message: "Could not find the function" } })));
    expect(await screen.findByRole("button", { name: "Give access" })).toBeInTheDocument();
    expect(screen.queryByText("Workers without a committee member")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says so when it could not check, and checks again", async () => {
    let fail = true;
    admin(backend(() => (fail ? { data: null, error: { code: "57014", message: "canceled" } } : { data: [gap()], error: null })));
    const alert = await screen.findByText("Could not check whether forms are waiting without a committee member.");
    fail = false;
    fireEvent.click(within(alert.parentElement).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/at least one form is waiting/u)).toBeInTheDocument();
  });
});

describe("the notice of a form no Steward can read", () => {
  const notice = { kind: "forms", copy_key: "form.steward.missing", organization_id: "alder", source_chapter_id: "north" };
  const wearing = (hat) => (view) => view === hat || (view === "hub" && ["admin", "member"].includes(hat));

  it.each(["form.steward.missing", "form.steward.members"])("opens the page where the worn hat assigns a Steward (%s)", (copy_key) => {
    const open = (hat, organizationId = "alder") => notificationDestination({ ...notice, copy_key }, { organizationId, chapterId: "elsewhere", allowsView: wearing(hat) });
    expect(open("admin")).toEqual({ view: "hub", path: "/m/organize/record?part=roles" });
    expect(open("advisor")).toEqual({ view: "advisor", path: "/m/advisor/roles" });
    for (const hat of ["member", "steward", "vp"]) expect(open(hat), hat).toBeNull();
    expect(open("admin", "oak")).toBeNull();
  });

  it.each([
    ["form.steward.missing", "A form is waiting and no committee member can read it", "This is in Alder {North}. The form may have a deadline. Assign a committee member so that somebody can read it.",
      "Hay un formulario en espera y nadie puede leerlo", "Es en Alder {North}. El formulario puede tener un plazo. Asigna a alguien como miembro del comité para que pueda leerlo."],
    ["form.steward.members", "Some workers have no committee member for their forms", "This is in Alder {North}. Nobody can read what they send, not even a form with a deadline. Assign a committee member for them.",
      "Algunos trabajadores no tienen miembro del comité para sus formularios", "Es en Alder {North}. Nadie puede leer lo que envían, ni siquiera un formulario con plazo. Asigna a alguien como su miembro del comité."],
  ])("reads in the reader's own language, with the chapter as it is named (%s)", (copy_key, title, body, titulo, cuerpo) => {
    for (const stored of [{ title, body }, { title: titulo, body: cuerpo }]) {
      expect(notificationPresentation({ ...notice, copy_key, ...stored }, { lang: "en" })).toEqual({ title, body });
      expect(notificationPresentation({ ...notice, copy_key, ...stored }, { lang: "es" })).toEqual({ title: titulo, body: cuerpo });
    }
  });
});
