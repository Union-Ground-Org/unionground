import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChapterBudgetPanel } from "../src/components/ChapterBudgetPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadChapterBudgets, saveChapterBudget } from "../src/lib/memberApi.js";
import { expectHeldWriteFocus, expectPendingFocus } from "./helpers/busyWriteFocus.js";
import { t } from "../src/lib/i18n.js";
import { OrganizationCurrencyProvider } from "../src/lib/organizationCurrency.js";
const scope = {organizationId:"org-a",chapterId:"chapter-a"};
const budget = {id:"budget-1",revision:1,title:"October budget",period_start:"2026-10-01",period_end:"2026-10-31",notes:"Committee notes",items:[{name:"Room",planned:125.25,actual:99.50}]};
function clientFor(access={canRead:true,canAssign:false,members:[]}, rows=[budget]) {
  return {rpc:vi.fn(async (name) => {
    if (name === "get_chapter_budget_access") return {data:access,error:null};
    if (name === "list_chapter_budgets") return {data:rows,error:null};
    return {data:{saved:true},error:null};
  })};
}
function panel(client,lang="en",bound=scope) {
  return <LanguageProvider lang={lang}><ChapterBudgetPanel key={`${bound.identityId || "member-a"}:${bound.organizationId}:${bound.chapterId}`} client={client} scope={bound} /></LanguageProvider>;
}
describe("chapter budgets", () => {
  it("hides Treasurer authority under Member while retaining explicit legacy budget delegation", async () => {
    const client=clientFor({canRead:true,canAssign:true,legacyRead:false,members:[]});
    const view=render(<LanguageProvider lang="en"><ChapterBudgetPanel client={client} scope={scope} canAuthor={false}/></LanguageProvider>);
    await waitFor(()=>expect(view.container).toBeEmptyDOMElement());
    expect(client.rpc.mock.calls.map(([name])=>name)).toEqual(["get_chapter_budget_access"]);
    view.rerender(<LanguageProvider lang="en"><ChapterBudgetPanel client={client} scope={scope} canAuthor/></LanguageProvider>);
    expect(await screen.findByText("October budget")).toBeInTheDocument();
    view.unmount();
    const delegated=clientFor({canRead:true,canAssign:false,legacyRead:true,members:[]});
    render(<LanguageProvider lang="en"><ChapterBudgetPanel client={delegated} scope={scope} canAuthor={false}/></LanguageProvider>);
    expect(await screen.findByText("October budget")).toBeInTheDocument();
  });
  // #14851: Save follows the server's answer, not the role on screen.
  it.each([
    ["en", "The campaign chair reads budgets. An Admin or the Treasurer saves them."],
    ["es", "La Presidencia lee los presupuestos. Los guarda quien es Administrador/a o Tesorero/a."],
  ])("shows a reader the budgets with no way to save, and says who saves them (%s)", async (lang, words) => {
    for (const canAuthor of [true, false]) {
      const client=clientFor({canRead:true,canWrite:false,canAssign:false,legacyRead:true,members:[]});
      const view=render(<LanguageProvider lang={lang}><ChapterBudgetPanel client={client} scope={scope} canAuthor={canAuthor}/></LanguageProvider>);
      expect(await screen.findByText("October budget")).toBeInTheDocument();
      expect(screen.getByText("Committee notes")).toBeInTheDocument();
      expect(screen.getByText(words)).toBeInTheDocument();
      expect(screen.queryByRole("button",{name:t(lang,"budget.new")})).not.toBeInTheDocument();
      expect(screen.queryByRole("button",{name:t(lang,"budget.edit",{title:budget.title})})).not.toBeInTheDocument();
      view.unmount();
    }
  });
  it.each([
    ["an Admin or the Treasurer", {canWrite:true,legacyRead:false}, true],
    ["a President who is also Admin or Treasurer, under any role on screen", {canWrite:true,legacyRead:true}, false],
  ])("keeps New and Edit for %s", async (_who, answer, canAuthor) => {
    const client=clientFor({canRead:true,canAssign:false,members:[],...answer});
    render(<LanguageProvider lang="en"><ChapterBudgetPanel client={client} scope={scope} canAuthor={canAuthor}/></LanguageProvider>);
    expect(await screen.findByRole("button",{name:"New budget"})).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Edit October budget"})).toBeInTheDocument();
    expect(screen.queryByText(/The campaign chair reads budgets/)).not.toBeInTheDocument();
  });
  // The website may go out before the database says who can save: until then the
  // role on screen decides, so the President already reads and nobody loses Save
  // who keeps it afterwards.
  it.each([["en", true], ["en", false], ["es", false]])("follows the role on screen while the database does not say who can save (%s, writer %s)", async (lang, writerHat) => {
    const client=clientFor({canRead:true,canAssign:false,legacyRead:true,members:[]});
    render(<LanguageProvider lang={lang}><ChapterBudgetPanel client={client} scope={scope} writerHat={writerHat}/></LanguageProvider>);
    expect(await screen.findByText("October budget")).toBeInTheDocument();
    const shown=writerHat ? 1 : 0;
    expect(screen.queryAllByRole("button",{name:t(lang,"budget.new")})).toHaveLength(shown);
    expect(screen.queryAllByRole("button",{name:t(lang,"budget.edit",{title:budget.title})})).toHaveLength(shown);
    expect(screen.queryAllByText(t(lang,"budget.readOnly"))).toHaveLength(1-shown);
  });
  it("lets the server's answer win over the role on screen", async () => {
    const client=clientFor({canRead:true,canWrite:true,canAssign:false,legacyRead:true,members:[]});
    render(<LanguageProvider lang="en"><ChapterBudgetPanel client={client} scope={scope} writerHat={false}/></LanguageProvider>);
    expect(await screen.findByRole("button",{name:"New budget"})).toBeInTheDocument();
  });
  it("keeps typed figures but takes Save away when a refresh says the person now only reads", async () => {
    let canWrite=true;
    const client=clientFor(); const baseline=client.rpc.getMockImplementation();
    client.rpc.mockImplementation((name,args)=>name === "get_chapter_budget_access"
      ? {data:{canRead:true,canWrite,canAssign:false,legacyRead:true,members:[]},error:null} : baseline(name,args));
    render(panel(client));
    fireEvent.click(await screen.findByRole("button",{name:"Edit October budget"}));
    fireEvent.change(screen.getByRole("spinbutton",{name:"Planned (USD)"}),{target:{value:"140"}});
    canWrite=false;
    const region=screen.getAllByRole("status").find(node=>!node.textContent);
    fireEvent.click(screen.getByRole("button",{name:"Refresh budgets"}));
    // Said in a live region that was there before the change, so it is announced.
    expect((await screen.findByText(/The campaign chair reads budgets/)).closest('[role="status"]')).toBe(region);
    expect(screen.getByRole("spinbutton",{name:"Planned (USD)"})).toHaveValue(140);
    expect(screen.queryByRole("button",{name:"Save budget"})).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole("form",{name:"Budget editor"}));
    expect(client.rpc.mock.calls.some(([name])=>name === "save_chapter_budget")).toBe(false);
    expect(screen.getByRole("button",{name:"Cancel"})).toBeInTheDocument();
  });
  it("shows nothing under Member to an Admin, although the server would accept a save", async () => {
    const client=clientFor({canRead:true,canWrite:true,canAssign:true,legacyRead:false,members:[]});
    const view=render(<LanguageProvider lang="en"><ChapterBudgetPanel client={client} scope={scope} canAuthor={false}/></LanguageProvider>);
    await waitFor(()=>expect(view.container).toBeEmptyDOMElement());
    expect(client.rpc.mock.calls.map(([name])=>name)).toEqual(["get_chapter_budget_access"]);
  });
  it("hides the budget surface and never reads finances for a non-officer", async () => {
    const client=clientFor({canRead:false,canAssign:false,members:[]}); render(panel(client));
    await waitFor(()=>expect(screen.queryByRole("region",{name:"Campaign budgets"})).not.toBeInTheDocument());
    expect(client.rpc.mock.calls.map(([name])=>name)).toEqual(["get_chapter_budget_access"]);
  });
  it.each(["PGRST202", "42883"])("hides an unavailable access probe (%s) until the hosted migration lands", async (code) => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: null, error: { code, message: "function unavailable" } }) };
    const view = render(panel(client));
    await waitFor(() => expect(view.container).toBeEmptyDOMElement());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["get_chapter_budget_access"]);
  });
  it("reports a refused access probe without requesting financial contents", async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "42501", message: "step-up required" } }) };
    render(panel(client));
    expect(await screen.findByRole("alert")).toHaveTextContent("Budget access or this change could not be confirmed");
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["get_chapter_budget_access"]);
  });
  it("does not hide a missing-function error from the financial list after a successful probe", async () => {
    const client = clientFor();
    const baseline = client.rpc.getMockImplementation();
    client.rpc.mockImplementation((name, args) => name === "list_chapter_budgets"
      ? { data: null, error: { code: "PGRST202", message: "function unavailable" } } : baseline(name, args));
    render(panel(client));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
  it.each([
    ["en", "$99.50", "$1,250.00"],
    ["es", "99,50 US$", "1250,00 US$"],
  ])("formats USD amounts with cents in %s", async (lang, planned, actual) => {
    render(panel(clientFor(undefined, [{ ...budget, items: [{ name: "Hall", planned: 99.5, actual: 1250 }] }]), lang));
    const line = (await screen.findByText("Hall")).closest("li");
    expect(line).toHaveTextContent(planned);
    expect(line).toHaveTextContent(actual);
  });
  it("shows saved budget contents and Spanish controls", async () => {
    render(panel(clientFor(),"es"));
    expect(await screen.findByText("October budget")).toBeInTheDocument();
    expect(screen.getByText("Committee notes")).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Nuevo presupuesto"})).toBeInTheDocument();
    expect(screen.getByText(/Planificado \(USD\): 125,25/)).toBeInTheDocument();
  });
  it("saves a period, notes and ordered line items through the scope-bound RPC", async () => {
    const client=clientFor(); render(panel(client));
    fireEvent.click(await screen.findByRole("button",{name:"New budget"}));
    fireEvent.change(screen.getByRole("textbox",{name:"Budget name"}),{target:{value:" November "}});
    fireEvent.change(screen.getByLabelText("Period starts"),{target:{value:"2026-11-01"}});
    fireEvent.change(screen.getByLabelText("Period ends"),{target:{value:"2026-11-30"}});
    fireEvent.change(screen.getByRole("textbox",{name:"Notes"}),{target:{value:"Approved plan"}});
    fireEvent.change(screen.getByRole("textbox",{name:"Line item name"}),{target:{value:"Room"}});
    fireEvent.change(screen.getByRole("spinbutton",{name:"Planned (USD)"}),{target:{value:"150.25"}});
    fireEvent.change(screen.getByRole("spinbutton",{name:"Actual (USD)"}),{target:{value:"0"}});
    fireEvent.click(screen.getByRole("button",{name:"Add line item"}));
    const second=screen.getByRole("group",{name:"Line item 2"});
    fireEvent.change(within(second).getByRole("textbox",{name:"Line item name"}),{target:{value:"Postage"}});
    fireEvent.click(screen.getByRole("button",{name:"Save budget"}));
    await waitFor(()=>expect(client.rpc).toHaveBeenCalledWith("save_chapter_budget",expect.objectContaining({p_expected_org:"org-a",p_expected_chapter:"chapter-a",p_id:null,p_revision:0,p_title:"November",p_notes:"Approved plan",p_period_start:"2026-11-01",p_period_end:"2026-11-30",p_items:[{name:"Room",planned:150.25,actual:0},{name:"Postage",planned:0,actual:0}]})));
    await waitFor(()=>expect(screen.queryByRole("form",{name:"Budget editor"})).not.toBeInTheDocument());
  });
  // #9495 follow-up (#11278): a yen budget takes whole yen, so the
  // amount saved is the amount the list shows.
  it("takes whole units for a currency without a minor unit", async () => {
    const client=clientFor();
    render(<OrganizationCurrencyProvider value="JPY">{panel(client)}</OrganizationCurrencyProvider>);
    fireEvent.click(await screen.findByRole("button",{name:"New budget"}));
    const planned=screen.getByRole("spinbutton",{name:"Planned (JPY)"});
    expect(planned).toHaveAttribute("step","1");
    expect(planned).toHaveAttribute("max","9999999999");
    fireEvent.change(screen.getByRole("textbox",{name:"Budget name"}),{target:{value:"November"}});
    fireEvent.change(screen.getByLabelText("Period starts"),{target:{value:"2026-11-01"}});
    fireEvent.change(screen.getByLabelText("Period ends"),{target:{value:"2026-11-30"}});
    fireEvent.change(screen.getByRole("textbox",{name:"Line item name"}),{target:{value:"Room"}});
    fireEvent.change(screen.getByRole("spinbutton",{name:"Actual (JPY)"}),{target:{value:"0"}});
    // A fraction of a yen is not a valid amount, so the form does not send it.
    fireEvent.change(planned,{target:{value:"12.5"}});
    expect(planned.validity.stepMismatch).toBe(true);
    fireEvent.click(screen.getByRole("button",{name:"Save budget"}));
    expect(client.rpc).not.toHaveBeenCalledWith("save_chapter_budget",expect.anything());
    fireEvent.change(planned,{target:{value:"13"}});
    expect(planned.validity.valid).toBe(true);
    fireEvent.click(screen.getByRole("button",{name:"Save budget"}));
    await waitFor(()=>expect(client.rpc).toHaveBeenCalledWith("save_chapter_budget",expect.objectContaining({p_items:[expect.objectContaining({name:"Room",planned:13,actual:0})]})));
  });
  it("disables duplicate submissions and keeps the draft after a stale edit is refused", async () => {
    let resolveWrite; const client=clientFor(); const baseline=client.rpc.getMockImplementation();
    client.rpc.mockImplementation((name,args)=>name === "save_chapter_budget" ? new Promise(resolve=>{resolveWrite=resolve;}) : baseline(name,args));
    render(panel(client)); fireEvent.click(await screen.findByRole("button",{name:"Edit October budget"}));
    fireEvent.change(screen.getByRole("textbox",{name:"Notes"}),{target:{value:"Keep this draft"}});
    fireEvent.click(screen.getByRole("button",{name:"Save budget"}));
    // Unavailable through its busy fieldset, still focusable (#8435).
    expect(screen.getByRole("button",{name:"Saving budget…"}).closest('[aria-disabled="true"]')).not.toBeNull();
    await act(async ()=>resolveWrite({data:null,error:{code:"PT409",message:"budget conflict"}}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your draft is kept");
    expect(screen.getByRole("textbox",{name:"Notes"})).toHaveValue("Keep this draft");
    expect(client.rpc.mock.calls.filter(([name])=>name === "save_chapter_budget")).toHaveLength(1);
  });
  it.each([
    ["en", { code: "42501", message: "budget office required" }, "Your budget office does not allow you to save this budget."],
    ["es", { code: "42501", message: "budget office required" }, "Tu cargo presupuestario no te permite guardar este presupuesto."],
    ["en", { code: "42501", message: "budget writes belong to an Admin or the Treasurer" }, "This budget was not saved. The campaign chair reads budgets. An Admin or the Treasurer saves them. What you typed is still here."],
    ["es", { code: "42501", message: "budget writes belong to an Admin or the Treasurer" }, "Este presupuesto no se guardó. La Presidencia lee los presupuestos. Los guarda quien es Administrador/a o Tesorero/a. Lo que escribiste sigue aquí."],
    ["en", { code: "42501", message: "MFA required" }, "Sign in and complete the second verification step to continue."],
    ["es", { code: "22023", message: "invalid budget amount" }, "Usa como máximo dos decimales por importe y respeta el intervalo permitido."],
    ["en", { code: "22023", message: "invalid budget item" }, "Give each line item a name of 1 to 160 characters and enter numbers for the planned and actual amounts."],
    ["es", { code: "22023", message: "invalid budget item" }, "Ponle a cada partida un nombre de 1 a 160 caracteres e indica con números el importe planificado y el real."],
    ["en", new TypeError("Failed to fetch"), "The connection dropped, so we could not confirm this was saved."],
    ["en", Object.assign(new Error("Unmapped budget error"), { code: "XX000" }), "The budget change could not be saved."],
  ])("explains a budget save failure in the editor (%s)", async (lang, refusal, message) => {
    const client = clientFor();
    const baseline = client.rpc.getMockImplementation();
    client.rpc.mockImplementation(async (name, args) => {
      if (name !== "save_chapter_budget") return baseline(name, args);
      if (refusal instanceof Error) throw refusal;
      return { data: null, error: refusal };
    });
    render(panel(client, lang));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "budget.edit", { title: budget.title }) }));
    const form = within(screen.getByRole("form", { name: t(lang, "budget.editor") }));
    fireEvent.change(form.getByRole("textbox", { name: t(lang, "budget.notes") }), { target: { value: "Preserve this budget draft" } });
    fireEvent.click(form.getByRole("button", { name: t(lang, "budget.save") }));
    expect(await form.findByRole("alert")).toHaveTextContent(message);
    expect(form.getByRole("textbox", { name: t(lang, "budget.notes") })).toHaveValue("Preserve this budget draft");
    expect(form.queryByText(refusal.message)).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Scope unavailable", "Your role does not allow this change, so nothing was changed."],
    ["es", "mfa required", "Inicia sesión y completa el segundo paso de verificación para continuar."],
  ])("reports a refused office assignment outside the budget editor (%s)", async (lang, raw, message) => {
    const client = clientFor({ canRead: true, canAssign: true, members: [{ id: "person-1", name: "Sam", office: "" }] });
    const baseline = client.rpc.getMockImplementation();
    client.rpc.mockImplementation((name, args) => name === "set_chapter_budget_office"
      ? { data: null, error: { code: "42501", message: raw } } : baseline(name, args));
    render(panel(client, lang));
    const access = await screen.findByText(t(lang, "budget.access"));
    fireEvent.click(access);
    expect(access.closest("details")).toHaveAttribute("open");
    const office = await screen.findByLabelText(t(lang, "budget.officeFor", { name: "Sam" }));
    await waitFor(() => expect(office).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.change(office, { target: { value: "treasurer" } });
    const assign = screen.getByRole("button", { name: t(lang, "budget.assign", { name: "Sam" }) });
    await waitFor(() => {
      expect(office).toHaveValue("treasurer");
      expect(assign).toBeEnabled();
      expect(assign).not.toHaveAttribute("aria-disabled", "true");
    });
    fireEvent.click(assign);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByText(raw)).not.toBeInTheDocument();
    expect(office).toHaveValue("treasurer");
  });
  it("keeps the complete unsaved draft across a refresh, then clears it on cancel", async () => {
    const client = clientFor(); render(panel(client));
    fireEvent.click(await screen.findByRole("button", { name: "Edit October budget" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Budget name" }), { target: { value: "Unsaved budget" } });
    fireEvent.change(screen.getByLabelText("Period starts"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("Period ends"), { target: { value: "2026-11-30" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Unsaved notes" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Line item name" }), { target: { value: "Unsaved room" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Planned (USD)" }), { target: { value: "321.45" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Actual (USD)" }), { target: { value: "123.45" } });
    fireEvent.click(screen.getByRole("button", { name: "Add line item" }));
    const second = screen.getByRole("group", { name: "Line item 2" });
    fireEvent.change(within(second).getByRole("textbox", { name: "Line item name" }), { target: { value: "Unsaved postage" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh budgets" }));
    // Refresh removes the read surface while permissions are revalidated.
    expect(screen.queryByRole("form", { name: "Budget editor" })).not.toBeInTheDocument();
    await screen.findByRole("form", { name: "Budget editor" });
    expect(screen.getByRole("textbox", { name: "Budget name" })).toHaveValue("Unsaved budget");
    expect(screen.getByLabelText("Period starts")).toHaveValue("2026-11-01");
    expect(screen.getByLabelText("Period ends")).toHaveValue("2026-11-30");
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue("Unsaved notes");
    const first = screen.getByRole("group", { name: "Line item 1" });
    expect(within(first).getByRole("textbox", { name: "Line item name" })).toHaveValue("Unsaved room");
    expect(within(first).getByRole("spinbutton", { name: "Planned (USD)" })).toHaveValue(321.45);
    expect(within(first).getByRole("spinbutton", { name: "Actual (USD)" })).toHaveValue(123.45);
    expect(within(screen.getByRole("group", { name: "Line item 2" })).getByRole("textbox", { name: "Line item name" })).toHaveValue("Unsaved postage");
    expect(client.rpc.mock.calls.filter(([name]) => name === "list_chapter_budgets")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "New budget" }));
    expect(screen.getByRole("textbox", { name: "Budget name" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue("");
    expect(screen.getAllByRole("textbox", { name: "Line item name" })).toHaveLength(1);
  });
  it.each([
    ["identity", { ...scope, identityId: "member-b" }],
    ["organization", { ...scope, organizationId: "org-b" }],
    ["chapter", { ...scope, chapterId: "chapter-b" }],
  ])("clears an unsaved draft when the parent changes %s", async (_label, nextScope) => {
    const client = clientFor(); const view = render(panel(client));
    fireEvent.click(await screen.findByRole("button", { name: "Edit October budget" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Private draft" } });
    view.rerender(panel(client, "en", nextScope));
    await screen.findByRole("button", { name: "New budget" });
    expect(screen.queryByRole("form", { name: "Budget editor" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit October budget" }));
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue("Committee notes");
  });
  it("lets an admin assign and revoke explicit offices without reading budgets", async () => {
    let office=null;
    const client={rpc:vi.fn(async (name,args)=> {
      if (name === "get_chapter_budget_access") return {data:{canRead:false,canAssign:true,members:[{id:"person-1",name:"Sam",office}]},error:null};
      if (name === "set_chapter_budget_office") office=args.p_office;
      return {data:{saved:true},error:null};
    })};
    render(panel(client)); fireEvent.click(await screen.findByText("Budget office access"));
    fireEvent.change(await screen.findByRole("combobox",{name:"Budget office for Sam"}),{target:{value:"secretary_treasurer"}});
    fireEvent.click(screen.getByRole("button",{name:"Save budget office for Sam"}));
    await waitFor(()=>expect(client.rpc).toHaveBeenCalledWith("set_chapter_budget_office",{p_expected_org:"org-a",p_expected_chapter:"chapter-a",p_user_id:"person-1",p_office:"secretary_treasurer"}));
    // Refresh is pending, not disabled, while the save reloads (record 8435, a review note): wait for its busy state to clear.
    await waitFor(()=>{ const refresh=screen.getByRole("button",{name:"Refresh budgets"}); expect(refresh).toBeEnabled(); expect(refresh).not.toHaveAttribute("aria-disabled"); });
    fireEvent.click(screen.getByText("Budget office access"));
    const select=screen.getByRole("combobox",{name:"Budget office for Sam"});
    expect(select).toHaveValue("secretary_treasurer");
    fireEvent.change(select,{target:{value:""}});
    fireEvent.click(screen.getByRole("button",{name:"Save budget office for Sam"}));
    await waitFor(()=>expect(client.rpc).toHaveBeenCalledWith("set_chapter_budget_office",expect.objectContaining({p_user_id:"person-1",p_office:null})));
    expect(client.rpc.mock.calls.some(([name])=>name === "list_chapter_budgets")).toBe(false);
    expect(screen.queryByRole("button",{name:"New budget"})).not.toBeInTheDocument();
  });
  it("uses a twenty-row page and sentinel without leaving older budgets unreachable", async () => {
    const rows=Array.from({length:21},(_,i)=>({...budget,id:`b-${i}`,title:`Budget ${i}`}));
    const client=clientFor(undefined,rows); render(panel(client));
    await screen.findByText("Budget 0"); expect(screen.queryByText("Budget 20")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Next page"}));
    await waitFor(()=>expect(client.rpc).toHaveBeenCalledWith("list_chapter_budgets",{p_expected_org:"org-a",p_expected_chapter:"chapter-a",p_page:1}));
  });
  it.each(["en","es"])("says what each blocked budget button waits for, and draws no pager over one page (%s)", async (lang) => {
    const client=clientFor({canRead:true,canAssign:true,members:[{id:"person-1",name:"Member One",office:null}]});
    render(panel(client,lang));
    await screen.findByText("October budget");
    expect(screen.queryByRole("button",{name:t(lang,"budget.next")})).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(t(lang,"budget.access")));
    const assign=screen.getByRole("button",{name:t(lang,"budget.assign",{name:"Member One"})});
    expect(assign).toHaveAttribute("aria-disabled","true");
    expect(assign).toHaveAccessibleDescription(t(lang,"budget.assignNoChange"));
    fireEvent.click(assign);
    expect(client.rpc.mock.calls.some(([name])=>name === "set_chapter_budget_office")).toBe(false);
    fireEvent.click(screen.getByRole("button",{name:t(lang,"budget.new")}));
    expect(screen.getByRole("button",{name:t(lang,"budget.edit",{title:"October budget"})})).toHaveAccessibleDescription(t(lang,"budget.editorOpen"));
    const lines=()=>screen.getAllByRole("textbox",{name:t(lang,"budget.itemName")});
    const remove=screen.getByRole("button",{name:t(lang,"budget.removeLine",{number:1})});
    expect(remove).toHaveAccessibleDescription(t(lang,"budget.lastLine"));
    fireEvent.click(remove);
    expect(lines()).toHaveLength(1);
    const add=screen.getByRole("button",{name:t(lang,"budget.addLine")});
    for (let count=1;count<100;count+=1) fireEvent.click(add);
    expect(lines()).toHaveLength(100);
    expect(add).toHaveAccessibleDescription(t(lang,"budget.lineLimit",{limit:100}));
    fireEvent.click(add);
    expect(lines()).toHaveLength(100);
    expect(t(lang,"budget.lineLimit",{limit:100})).toBe(lang === "es" ? "Un presupuesto puede tener hasta 100 partidas." : "A budget can have up to 100 line items.");
  });
  it("returns to the first page after creating a budget from a later page", async () => {
    const rows=Array.from({length:21},(_,i)=>({...budget,id:`b-${i}`,title:`Budget ${i}`}));
    const client=clientFor(undefined,rows); render(panel(client));
    await screen.findByText("Budget 0");
    fireEvent.click(screen.getByRole("button",{name:"Next page"}));
    await waitFor(()=>expect(screen.getByRole("button",{name:"Previous page"})).toBeEnabled());
    fireEvent.click(screen.getByRole("button",{name:"New budget"}));
    fireEvent.change(screen.getByRole("textbox",{name:"Budget name"}),{target:{value:"New budget"}});
    fireEvent.change(screen.getByLabelText("Period starts"),{target:{value:"2026-11-01"}});
    fireEvent.change(screen.getByLabelText("Period ends"),{target:{value:"2026-11-30"}});
    fireEvent.change(screen.getByRole("textbox",{name:"Line item name"}),{target:{value:"Room"}});
    client.rpc.mockClear();
    fireEvent.click(screen.getByRole("button",{name:"Save budget"}));
    await waitFor(()=>expect(screen.getByRole("button",{name:"Previous page"})).toHaveAccessibleDescription("This is the first page."));
    expect(screen.getByRole("button",{name:"Previous page"})).toHaveAttribute("aria-disabled","true");
    await waitFor(()=>expect(client.rpc).toHaveBeenLastCalledWith("list_chapter_budgets",{p_expected_org:"org-a",p_expected_chapter:"chapter-a",p_page:0}));
  });
  it("retires pending financial reads and drafts when the identity scope changes", async () => {
    let resolveOld; const client=clientFor(); const baseline=client.rpc.getMockImplementation();
    client.rpc.mockImplementation((name,args)=>name === "list_chapter_budgets" && args.p_expected_chapter === "chapter-a" ? new Promise(resolve=>{resolveOld=resolve;}) : baseline(name,args));
    const view=render(panel(client)); await waitFor(()=>expect(resolveOld).toBeDefined());
    view.rerender(panel(client,"en",{organizationId:"org-b",chapterId:"chapter-b"}));
    await screen.findByText("October budget");
    await act(async ()=>resolveOld({data:[{...budget,title:"Old tenant financial content"}],error:null}));
    expect(screen.queryByText("Old tenant financial content")).not.toBeInTheDocument();
  });
  it("passes scope and revisions and propagates database read refusals", async () => {
    const client={rpc:vi.fn().mockResolvedValue({data:null,error:{code:"42501",message:"budget office required"}})};
    await expect(loadChapterBudgets(client,scope)).rejects.toMatchObject({code:"42501"});
    client.rpc.mockResolvedValue({data:budget,error:null}); await saveChapterBudget(client,scope,budget);
    expect(client.rpc).toHaveBeenLastCalledWith("save_chapter_budget",expect.objectContaining({p_id:"budget-1",p_revision:1,p_expected_org:"org-a",p_expected_chapter:"chapter-a"}));
  });
});

describe("chapter budget saves keep focus while they run (#8435)", () => {
  // The pagers keep every hold Main gave them. Both are pending
  // (focusable, refusing activation) while a save runs, and the budget list's
  // pager is blocked, with its reason, while a budget editor is open. (A reload
  // clears the panel, so no pager is on screen while it loads.)
  it("holds both pagers while a save runs, and the budget pager with its reason while an editor is open", async () => {
    const rows=Array.from({length:21},(_,i)=>({...budget,id:`b-${i}`,title:`Budget ${i}`}));
    const members=Array.from({length:21},(_,i)=>({id:`person-${i}`,name:`Member ${i}`,office:null}));
    let releaseSave=null;
    const client={rpc:vi.fn(async (name) => {
      if (name === "get_chapter_budget_access") return {data:{canRead:true,canAssign:true,members},error:null};
      if (name === "list_chapter_budgets") return {data:rows,error:null};
      if (name === "set_chapter_budget_office") return new Promise((resolve) => { releaseSave = () => resolve({data:{saved:true},error:null}); });
      return {data:{saved:true},error:null};
    })};
    render(panel(client));
    await screen.findByText("Budget 0");
    const budgetNext = () => screen.getAllByRole("button",{name:"Next page"}).at(-1);
    fireEvent.click(screen.getByRole("button",{name:"New budget"}));
    expect(budgetNext()).toHaveAttribute("aria-disabled","true");
    expect(budgetNext()).toHaveAccessibleDescription("Save or cancel the budget you are editing first.");
    const lockedLists=client.rpc.mock.calls.filter(([name])=>name === "list_chapter_budgets").length;
    fireEvent.click(budgetNext());
    expect(client.rpc.mock.calls.filter(([name])=>name === "list_chapter_budgets")).toHaveLength(lockedLists);
    fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
    expect(budgetNext()).not.toHaveAttribute("aria-disabled");

    fireEvent.click(screen.getByText("Budget office access"));
    fireEvent.change(screen.getByRole("combobox",{name:"Budget office for Member 0"}),{target:{value:"secretary_treasurer"}});
    fireEvent.click(screen.getByRole("button",{name:"Save budget office for Member 0"}));
    const [memberNext, listNext] = screen.getAllByRole("button",{name:"Next page"});
    await waitFor(()=>expect(memberNext).toHaveAttribute("aria-disabled","true"));
    expect(listNext).toHaveAttribute("aria-disabled","true");
    await expectPendingFocus(listNext);
    const lists=client.rpc.mock.calls.filter(([name])=>name === "list_chapter_budgets").length;
    fireEvent.click(listNext);
    fireEvent.click(memberNext);
    expect(client.rpc.mock.calls.filter(([name])=>name === "list_chapter_budgets")).toHaveLength(lists);
    await act(async()=>{ releaseSave(); });
  });
  it("keeps Save budget focused while the budget is saved, and saves it once", async () => {
    const client = clientFor();
    render(panel(client));
    fireEvent.click(await screen.findByRole("button", { name: "Edit October budget" }));
    const saves = () => client.rpc.mock.calls.filter(([name]) => name === "save_chapter_budget").length;
    await expectHeldWriteFocus(client.rpc, screen.getByRole("button", { name: "Save budget" }));
    await waitFor(() => expect(saves()).toBe(1));
  });
});
