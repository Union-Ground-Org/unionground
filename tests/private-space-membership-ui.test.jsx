import { applyDeviceParityState, clearDeviceParityState } from "../src/lib/deviceParity.js";
import { act, within } from "@testing-library/react";
import { expectReadyRetryAfterThrowAtOnce } from "./helpers/busyWriteFocus.js";
import{fireEvent,render,screen,waitFor}from"@testing-library/react";import{describe,expect,it,vi}from"vitest";import{LanguageProvider}from"../src/lib/LanguageContext.jsx";import{ProductHubView}from"../src/views/ProductHubView.jsx";
const space={id:"s1",name:"Bargaining team",description:"Private",visibility:"private",threads:[]};
function view(roles=["steward"],spaceOverrides={}){const fixture={...space,...spaceOverrides};const p={data:{member:{id:"u1",fullName:"Alex",initials:"AR"},roles,product:{spaces:[fixture],documents:[],records:[],intake:[],handshakes:[],governance:[],partnerOrgs:[]}},onCreateSpace:vi.fn(),onCreateThread:vi.fn(),onListSpaceMembers:vi.fn().mockResolvedValue([{userId:"u1",fullName:"Alex",initials:"AR",role:"creator"},{userId:"u2",fullName:"Pat Lee",initials:"PL",role:"member"}]),onSearchSpaceMembers:vi.fn().mockResolvedValue([{userId:"u3",fullName:"Sam Kim",initials:"SK"}]),onSetSpaceMember:vi.fn().mockResolvedValue({changed:true})};render(<LanguageProvider lang="en"><ProductHubView {...p}/></LanguageProvider>);return p;}
describe("private space membership UI",()=>{
 it("lists members, protects creator controls, and removes another member",async()=>{const p=view();fireEvent.click(screen.getByRole("button",{name:"Manage members"}));expect(await screen.findByText("Alex · Creator")).toBeInTheDocument();expect(screen.getByText("Pat Lee · Worker")).toBeInTheDocument();expect(screen.getAllByRole("button",{name:"Remove member"})).toHaveLength(1);fireEvent.click(screen.getByRole("button",{name:"Remove member"}));await waitFor(()=>expect(p.onSetSpaceMember).toHaveBeenCalledWith("s1","u2",false));});
 it("searches campaign candidates and adds one",async()=>{const p=view();fireEvent.click(screen.getByRole("button",{name:"Manage members"}));await screen.findByText("Alex · Creator");fireEvent.change(screen.getByRole("textbox",{name:"Find a campaign worker"}),{target:{value:"Sam"}});fireEvent.click(screen.getByRole("button",{name:"Search workers"}));expect(await screen.findByText("Sam Kim")).toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"Add member"}));await waitFor(()=>expect(p.onSetSpaceMember).toHaveBeenCalledWith("s1","u3",true));});
  // Record 8435, slice 9 review (F2): the member search is a read and a
  // change is a write; each has its own lock and pending mark, so a slow
  // search never holds back a removal, and each settles only its own control.
  it("removes a member while a search started in the same update is still running", async () => {
    const p = view();
    let finish;
    p.onSearchSpaceMembers.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    const search = screen.getByRole("button", { name: "Search workers" });
    await act(async () => { fireEvent.click(search); fireEvent.click(screen.getByRole("button", { name: "Remove member" })); });
    expect(p.onSearchSpaceMembers).toHaveBeenCalledTimes(1);
    expect(p.onSetSpaceMember).toHaveBeenCalledWith("s1", "u2", false);
    await waitFor(() => expect(screen.queryByText("Pat Lee · Worker")).toBeNull());
    expect(search).toHaveAttribute("aria-disabled", "true");
    await act(async () => { finish([{ userId: "u3", fullName: "Sam Kim", initials: "SK" }]); });
    expect(await screen.findByText("Sam Kim")).toBeInTheDocument();
    expect(search).not.toHaveAttribute("aria-disabled");
    // After both settle, a fresh Search sends again.
    p.onSearchSpaceMembers.mockResolvedValue([{ userId: "u4", fullName: "Lee Park", initials: "LP" }]);
    fireEvent.click(search);
    expect(p.onSearchSpaceMembers).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Lee Park")).toBeInTheDocument();
  });

  it("searches while a change is still running, and each settles its own control", async () => {
    const p = view();
    let finish;
    p.onSetSpaceMember.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    const remove = screen.getByRole("button", { name: "Remove member" });
    fireEvent.click(remove);
    const search = screen.getByRole("button", { name: "Search workers" });
    expect(search).not.toHaveAttribute("aria-disabled");
    fireEvent.click(search);
    expect(p.onSearchSpaceMembers).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Sam Kim")).toBeInTheDocument();
    expect(remove).toHaveAttribute("aria-disabled", "true");
    await act(async () => { finish({ changed: true }); });
    expect(p.onSetSpaceMember).toHaveBeenCalledTimes(1);
    // After the change settles, a fresh Search sends again.
    await waitFor(() => expect(search).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(search);
    expect(p.onSearchSpaceMembers).toHaveBeenCalledTimes(2);
    await act(async () => {});
  });

  it("changes a member again from an immediate press after a change that throws at once", async () => {
    const p = view();
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    await expectReadyRetryAfterThrowAtOnce(p.onSetSpaceMember, screen.getByRole("button", { name: "Remove member" }));
  });

  it("searches again from an immediate press after a search that throws at once", async () => {
    const p = view();
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    await expectReadyRetryAfterThrowAtOnce(p.onSearchSpaceMembers, screen.getByRole("button", { name: "Search workers" }));
  });

  // Slice 9 delta review: the server's answer decides who is offered. A
  // member another manager removed while this dialog stayed open is offered
  // again, although the dialog's own list still shows them.
  it("offers a person the server returns even while the dialog's own list still shows them", async () => {
    const p = view();
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    p.onSearchSpaceMembers.mockResolvedValue([{ userId: "u2", fullName: "Pat Lee", initials: "PL" }]);
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Pat" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add member" }));
    await waitFor(() => expect(p.onSetSpaceMember).toHaveBeenCalledWith("s1", "u2", true));
    // The re-added member is listed once.
    await waitFor(() => expect(screen.getAllByText("Pat Lee · Worker")).toHaveLength(1));
  });

  // Ledger 424: a search that started before this dialog added someone does
  // not offer that person when it answers late; the server's answer decides
  // everyone else.
  it("does not offer a member this dialog added while an older search was still running", async () => {
    const p = view();
    let finishAdd;
    let finishSearch;
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    const add = await screen.findByRole("button", { name: "Add member" });
    p.onSetSpaceMember.mockImplementation(() => new Promise((resolve) => { finishAdd = resolve; }));
    p.onSearchSpaceMembers.mockImplementation(() => new Promise((resolve) => { finishSearch = resolve; }));
    fireEvent.click(add);
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    await act(async () => { finishAdd({ changed: true }); });
    expect(await screen.findByText("Sam Kim · Worker")).toBeInTheDocument();
    await act(async () => { finishSearch([{ userId: "u3", fullName: "Sam Kim", initials: "SK" }, { userId: "u4", fullName: "Lee Park", initials: "LP" }]); });
    expect(await screen.findByText("Lee Park")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add member" })).toHaveLength(1);
  });

  // Slice 10 review (F1): only the latest of this dialog's own changes since
  // the search began decides. An Add then a Remove of the same person while
  // the search runs offers them again, as Main does.
  it("offers a person this dialog added and then removed while an older search was still running", async () => {
    const p = view();
    let finishSearch;
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    const add = await screen.findByRole("button", { name: "Add member" });
    p.onSearchSpaceMembers.mockImplementation(() => new Promise((resolve) => { finishSearch = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(add);
    const samRow = (await screen.findByText("Sam Kim · Worker")).closest(".hub2-rowbtn");
    fireEvent.click(within(samRow).getByRole("button", { name: "Remove member" }));
    await waitFor(() => expect(p.onSetSpaceMember).toHaveBeenCalledWith("s1", "u3", false));
    await waitFor(() => expect(screen.queryByText("Sam Kim · Worker")).toBeNull());
    await act(async () => { finishSearch([{ userId: "u3", fullName: "Sam Kim", initials: "SK" }]); });
    expect(await screen.findByRole("button", { name: "Add member" })).toBeInTheDocument();
    expect(screen.getByText("Sam Kim")).toBeInTheDocument();
  });

  it("offers a person this dialog removed while an older search was still running", async () => {
    const p = view();
    let finishSearch;
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    p.onSearchSpaceMembers.mockImplementation(() => new Promise((resolve) => { finishSearch = resolve; }));
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Pat" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
    await waitFor(() => expect(screen.queryByText("Pat Lee · Worker")).toBeNull());
    await act(async () => { finishSearch([{ userId: "u2", fullName: "Pat Lee", initials: "PL" }]); });
    expect(await screen.findByRole("button", { name: "Add member" })).toBeInTheDocument();
  });

  // The search and a change keep their own errors, so a new search does not
  // clear a failed change's alert.
  it("keeps a failed change's alert when a search starts after it", async () => {
    const p = view();
    p.onSetSpaceMember.mockRejectedValue(new Error("refused"));
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    fireEvent.click(screen.getByRole("button", { name: "Remove member" }));
    const alert = await screen.findByRole("alert");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    expect(await screen.findByText("Sam Kim")).toBeInTheDocument();
    expect(alert).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(alert.textContent);
  });

  // Slice 10 delta review (second reader): the shown results are worked out
  // again after every change, so a change after the search answered counts
  // too, in both orders.
  it("offers a person again when this dialog removes them after a held search answered without them", async () => {
    const p = view();
    let finishSearch;
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    const add = await screen.findByRole("button", { name: "Add member" });
    p.onSearchSpaceMembers.mockImplementation(() => new Promise((resolve) => { finishSearch = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    fireEvent.click(add);
    await screen.findByText("Sam Kim · Worker");
    await act(async () => { finishSearch([{ userId: "u3", fullName: "Sam Kim", initials: "SK" }]); });
    expect(screen.queryByRole("button", { name: "Add member" })).toBeNull();
    const samRow = screen.getByText("Sam Kim · Worker").closest(".hub2-rowbtn");
    fireEvent.click(within(samRow).getByRole("button", { name: "Remove member" }));
    await waitFor(() => expect(p.onSetSpaceMember).toHaveBeenCalledWith("s1", "u3", false));
    expect(await screen.findByRole("button", { name: "Add member" })).toBeInTheDocument();
    expect(screen.getByText("Sam Kim")).toBeInTheDocument();
  });

  it("hides a person from an answered search when this dialog adds them after it answered", async () => {
    const p = view();
    p.onSearchSpaceMembers.mockResolvedValue([{ userId: "u3", fullName: "Sam Kim", initials: "SK" }, { userId: "u4", fullName: "Lee Park", initials: "LP" }]);
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Pat Lee · Worker");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    await screen.findByText("Lee Park");
    expect(screen.getAllByRole("button", { name: "Add member" })).toHaveLength(2);
    fireEvent.click(within(screen.getByText("Sam Kim").closest(".hub2-rowbtn")).getByRole("button", { name: "Add member" }));
    await screen.findByText("Sam Kim · Worker");
    expect(screen.getAllByRole("button", { name: "Add member" })).toHaveLength(1);
    expect(screen.getByText("Lee Park")).toBeInTheDocument();
  });

  // Slice 10 delta review: the paired screens can replace the open members
  // dialog's space in one update. The dialog is keyed by space, so an Add
  // still running for the first space neither hides a person from the new
  // space's search nor shows its late member row there.
  it("keeps an earlier space's late Add out of the members dialog the paired screen switched to", async () => {
    const p = { data: { member: { id: "u1", fullName: "Alex", initials: "AR" }, roles: ["steward"], product: { spaces: [space, { ...space, id: "s2", name: "Other private space" }], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] } },
      onCreateSpace: vi.fn(), onCreateThread: vi.fn(),
      onListSpaceMembers: vi.fn().mockResolvedValue([{ userId: "u1", fullName: "Alex", initials: "AR", role: "creator" }, { userId: "u2", fullName: "Pat Lee", initials: "PL", role: "member" }]),
      onSearchSpaceMembers: vi.fn().mockResolvedValue([{ userId: "u3", fullName: "Sam Kim", initials: "SK" }]),
      onSetSpaceMember: vi.fn().mockResolvedValue({ changed: true }) };
    try {
      render(<LanguageProvider lang="en"><ProductHubView {...p} /></LanguageProvider>);
      fireEvent.click(screen.getAllByRole("button", { name: "Manage members" })[0]);
      await screen.findByText("Pat Lee · Worker");
      fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
      fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
      const add = await screen.findByRole("button", { name: "Add member" });
      let finishAdd;
      let finishSearch;
      p.onSetSpaceMember.mockImplementationOnce(() => new Promise((resolve) => { finishAdd = resolve; }));
      fireEvent.click(add);
      expect(p.onSetSpaceMember).toHaveBeenCalledWith("s1", "u3", true);
      p.onListSpaceMembers.mockResolvedValue([{ userId: "u1", fullName: "Alex", initials: "AR", role: "creator" }]);
      await act(async () => {
        applyDeviceParityState("hub.dialog", null);
        applyDeviceParityState("hub.dialog", { type: "spaceMembers", space: { ...space, id: "s2", name: "Other private space" } });
      });
      await waitFor(() => expect(p.onListSpaceMembers).toHaveBeenCalledWith("s2"));
      expect(screen.getByRole("dialog")).toHaveTextContent("Other private space");
      await waitFor(() => expect(screen.queryByText("Pat Lee · Worker")).toBeNull());
      p.onSearchSpaceMembers.mockImplementationOnce(() => new Promise((resolve) => { finishSearch = resolve; }));
      fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
      fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
      expect(p.onSearchSpaceMembers).toHaveBeenLastCalledWith("s2", "Sam");
      await act(async () => { finishAdd({ changed: true }); });
      expect(screen.queryByText("Sam Kim · Worker")).toBeNull();
      await act(async () => { finishSearch([{ userId: "u3", fullName: "Sam Kim", initials: "SK" }]); });
      expect(screen.getByRole("button", { name: "Add member" })).toBeInTheDocument();
      expect(p.onSetSpaceMember).toHaveBeenCalledTimes(1);
    } finally {
      clearDeviceParityState();
    }
  });

  // Slice 10 delta review 2: the keyed members dialog remounts when the paired
  // screen replaces its space, so the opener is kept above the key, captured
  // once per open. Background controls are inert while a dialog is open, as in
  // a browser, so only the kept opener can take focus back.
  function twoSpaces() {
    const p = { data: { member: { id: "u1", fullName: "Alex", initials: "AR" }, roles: ["steward"], product: { spaces: [space, { ...space, id: "s2", name: "Other private space" }], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] } },
      onCreateSpace: vi.fn(), onCreateThread: vi.fn(),
      onListSpaceMembers: vi.fn().mockResolvedValue([{ userId: "u1", fullName: "Alex", initials: "AR", role: "creator" }]),
      onSearchSpaceMembers: vi.fn().mockResolvedValue([]), onSetSpaceMember: vi.fn().mockResolvedValue({ changed: true }) };
    render(<LanguageProvider lang="en"><ProductHubView {...p} /></LanguageProvider>);
    return p;
  }
  function inertFocus() {
    const actual = HTMLElement.prototype.focus;
    return vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (...args) { if (!this.closest("[inert]")) actual.apply(this, args); });
  }

  it("returns focus to the opener after the paired screen replaced the members dialog's space and it closes", async () => {
    const focus = inertFocus();
    try {
      const p = twoSpaces();
      const opener = screen.getAllByRole("button", { name: "Manage members" })[0];
      opener.focus();
      fireEvent.click(opener);
      await waitFor(() => expect(p.onListSpaceMembers).toHaveBeenCalledWith("s1"));
      screen.getByRole("textbox", { name: "Find a campaign worker" }).focus();
      await act(async () => {
        applyDeviceParityState("hub.dialog", { type: "spaceMembers", space: { ...space, id: "s2", name: "Other private space" } });
      });
      await waitFor(() => expect(p.onListSpaceMembers).toHaveBeenCalledWith("s2"));
      expect(screen.getByRole("dialog")).toHaveTextContent("Other private space");
      await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" })); });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(opener));
    } finally {
      focus.mockRestore();
      clearDeviceParityState();
    }
  });

  it("closes a members dialog the paired screen opened, with no opener here, without moving focus anywhere unexpected", async () => {
    const focus = inertFocus();
    try {
      const p = twoSpaces();
      await act(async () => { applyDeviceParityState("hub.dialog", { type: "spaceMembers", space }); });
      await waitFor(() => expect(p.onListSpaceMembers).toHaveBeenCalledWith("s1"));
      await act(async () => { applyDeviceParityState("hub.dialog", { type: "spaceMembers", space: { ...space, id: "s2", name: "Other private space" } }); });
      await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" })); });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect([document.body, null]).toContain(document.activeElement);
    } finally {
      focus.mockRestore();
      clearDeviceParityState();
    }
  });

 it("hides membership management from ordinary members",()=>{view([]);expect(screen.queryByRole("button",{name:"Manage members"})).not.toBeInTheDocument();});
 it.each(["chapter","organization"])("hides Manage members from staff when space visibility is %s",(visibility)=>{view(["steward"],{visibility});expect(screen.getByText("Bargaining team")).toBeInTheDocument();expect(screen.queryByRole("button",{name:"Manage members"})).not.toBeInTheDocument();});
  // #9923 (W6-11 of #9470): a search that matched no one left the results
  // area blank, and Search was greyed under two characters with no reason.
  it("says when a search finds no one to add, in a status region present before the search, cleared while the next one runs", async () => {
    const p = view();
    p.onSearchSpaceMembers.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Alex · Creator");
    const dialog = screen.getByRole("dialog");
    const status = dialog.querySelector(".hub2-search-status");
    expect(within(dialog).getAllByRole("status")).toContain(status);
    expect(status).toHaveTextContent("");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: " Zed " } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    await waitFor(() => expect(status).toHaveTextContent('No one available to add matches "Zed".'));
    let answer;
    p.onSearchSpaceMembers.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    await waitFor(() => expect(p.onSearchSpaceMembers).toHaveBeenCalledTimes(2));
    // The second search is still running: the old line is already gone.
    expect(status).toHaveTextContent("");
    await act(async () => { answer([{ userId: "u3", fullName: "Sam Kim", initials: "SK" }]); });
    expect(await screen.findByText("Sam Kim")).toBeInTheDocument();
    expect(status).toHaveTextContent("");
  });

  it("states why Search is unavailable under two characters, and sends no search", async () => {
    const p = view();
    fireEvent.click(screen.getByRole("button", { name: "Manage members" }));
    await screen.findByText("Alex · Creator");
    const search = screen.getByRole("button", { name: "Search workers" });
    expect(search).toHaveAccessibleDescription("Enter at least 2 characters to search.");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "S" } });
    fireEvent.click(search);
    expect(p.onSearchSpaceMembers).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter at least 2 characters to search.");
    fireEvent.change(screen.getByRole("textbox", { name: "Find a campaign worker" }), { target: { value: "Sa" } });
    expect(screen.queryByText("Enter at least 2 characters to search.")).toBeNull();
    expect(search).not.toHaveAttribute("aria-disabled");
  });

  it("says both in Spanish", async () => {
    const onSearchSpaceMembers = vi.fn().mockResolvedValue([]);
    render(<LanguageProvider lang="es"><ProductHubView data={{ member: { id: "u1", fullName: "Alex", initials: "AR" }, roles: ["steward"], product: { spaces: [space], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] } }}
      onCreateSpace={vi.fn()} onCreateThread={vi.fn()} onListSpaceMembers={vi.fn().mockResolvedValue([{ userId: "u1", fullName: "Alex", initials: "AR", role: "creator" }])} onSearchSpaceMembers={onSearchSpaceMembers} onSetSpaceMember={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Administrar miembros" }));
    const search = await screen.findByRole("button", { name: "Buscar trabajadores" });
    expect(search).toHaveAccessibleDescription("Escribe al menos 2 caracteres para buscar.");
    fireEvent.change(screen.getByRole("textbox", { name: "Buscar trabajador de la campaña" }), { target: { value: "Zed" } });
    fireEvent.click(search);
    expect(await screen.findByText("No hay nadie disponible para añadir que coincida con «Zed».")).toHaveAttribute("role", "status");
  });
});
