import { FormsView } from "../src/views/FormsView.jsx";
import { ConversationItemCard, ConversationItemPicker, ShareConversationItemAction, useConversationItems } from "../src/features/conversationItems/ConversationItems.jsx";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

function TaskHarness({ api, onClose = vi.fn() }) {
  const { lang, t } = useLang();
  const data = structuredClone(fallbackData);
  return <TaskModal task={data.tasks[0]} chapterId={data.member.chapterId}
    memberId={data.member.id} assignees={[]} tasks={data.tasks}
    workstreamNames={["General"]} dependencies={[]} subtasks={[]} watches={[]}
    messages={[]} onClose={onClose} onUpdate={vi.fn()} onDelete={vi.fn()}
    t={t} lang={lang} conversationItemsApi={api} />;
}

describe("named conversation items: website source action", () => {
  it("opens a share sheet over the task, keeps failed text and reuses its send key", async () => {
    const api = {
      item: vi.fn(async () => ({ kind: "task", id: "task-demo-1", title: "Fictional task" })),
      conversations: vi.fn(async () => ({ items: [{ kind: "private", id: "conversation-1", title: "Chapter steward" }], nextCursor: null })),
      send: vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({ message: { id: "message-1" } }),
    };
    render(<LanguageProvider lang="en"><TaskHarness api={api} /></LanguageProvider>);
    const action = screen.getByRole("button", { name: "Share in a conversation" });
    fireEvent.click(action);
    fireEvent.change(await screen.findByLabelText("Conversation"), { target: { value: "private:conversation-1" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Please review this task" } });
    expect(screen.getByText("Sharing this item grants no access.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Message")).toHaveValue("Please review this task");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[0][0].operationId).toBe(api.send.mock.calls[1][0].operationId);
    expect(await screen.findByRole("link", { name: "Open conversation" })).toHaveAttribute("href", expect.stringContaining("conversation-1"));
  });
});


function ItemLanguage({ children, lang = "en" }) { return <LanguageProvider lang={lang}>{children}</LanguageProvider>; }

describe("named items: saved forms, removal and fresh reads", () => {
  it("offers the share action on a saved submitted form without opening its editor", async () => {
    const data = structuredClone(fallbackData);
    data.forms = [{id:"form-one",templateKey:"fmla_self",status:"submitted",answers:{},step:0,cosigners:[]}];
    const api = {item:vi.fn(async()=>({kind:"form",id:"form-one",title:"Fictional saved form"})),conversations:vi.fn(async()=>({items:[],nextCursor:null}))};
    render(<ItemLanguage><FormsView data={data} conversationItemsApi={api} /></ItemLanguage>);
    fireEvent.click(screen.getByRole("button",{name:"Share in a conversation"}));
    expect(await screen.findByText("Fictional saved form")).toBeInTheDocument();
    expect(api.item).toHaveBeenCalledWith("form","form-one","en");
    expect(screen.getByRole("dialog")).toHaveTextContent("No writable conversations.");
  });

  it("removes the item before send and sends only the retained message", async () => {
    const api={item:vi.fn(async()=>({kind:"form",id:"form-a",title:"A saved form"})),conversations:vi.fn(async()=>({items:[{kind:"peer",id:"peer-a",title:"Fictional peer"}],nextCursor:null})),send:vi.fn(async()=>({message:{id:"sent-a"}}))};
    render(<ItemLanguage><ShareConversationItemAction api={api} item={{kind:"form",id:"form-a"}} /></ItemLanguage>);
    fireEvent.click(screen.getByRole("button",{name:"Share in a conversation"}));
    fireEvent.change(await screen.findByLabelText("Conversation"),{target:{value:"peer:peer-a"}});
    fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Message only"}});
    fireEvent.click(await screen.findByRole("button",{name:"Remove attached item"}));
    fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
    await waitFor(()=>expect(api.send).toHaveBeenCalledWith(expect.objectContaining({kind:"peer",item:null,body:"Message only"})));
  });

  it("uses Spanish labels, keeps Closed separate and never offers an unsupported archive button", () => {
    render(<ItemLanguage lang="es"><ConversationItemCard item={{kind:"task",id:"a",title:"Seguimiento",closedAt:"2026-12-01",status:"done",dueOn:"2026-01-01"}} onOpen={vi.fn()} /></ItemLanguage>);
    expect(screen.getByRole("region",{name:"Tarea, Seguimiento, Cerrada"})).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Abrir tarea"})).not.toBeInTheDocument();
  });

  it("discards an older search response when the next search finishes first", async () => {
    let finish;
    const api={items:vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValue({items:[{kind:"form",id:"form-b",title:"Current match"}],nextCursor:null})};
    render(<ItemLanguage><ConversationItemPicker api={api} onPick={vi.fn()} onClose={vi.fn()} /></ItemLanguage>);
    fireEvent.change(screen.getByRole("searchbox"),{target:{value:"Current"}});
    expect(await screen.findByRole("button",{name:/Current match/})).toBeInTheDocument();
    await act(async()=>finish({items:[{kind:"task",id:"old",title:"Stale match"}],nextCursor:null}));
    expect(screen.queryByText("Stale match")).not.toBeInTheDocument();
  });

  it("hides previous cards synchronously on an API scope change and removes them on an access-loss read", async () => {
    const messageId="339532fb-112d-4453-9af4-86601087b877";
    const api={scopeKey:"one",cards:vi.fn().mockResolvedValueOnce({cards:[{messageId,item:{kind:"task",id:"task-x",title:"Previously allowed"}}]}).mockResolvedValue({cards:[]})};
    function Cards({client}) { const read=useConversationItems(client,"private",[messageId]);return <><button onClick={read.reload}>Refresh access</button>{[...(read.cards.get(messageId)||[])].map(item=><ConversationItemCard key={item.id} item={item}/>)}</>; }
    const shown=render(<ItemLanguage><Cards client={api}/></ItemLanguage>);
    expect(await screen.findByText("Previously allowed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Refresh access"}));
    await waitFor(()=>expect(screen.queryByText("Previously allowed")).not.toBeInTheDocument());
    const other={scopeKey:"two",cards:vi.fn(()=>new Promise(()=>{}))};
    shown.rerender(<ItemLanguage><Cards client={other}/></ItemLanguage>);
    expect(screen.queryByText("Previously allowed")).not.toBeInTheDocument();
  });
});

describe("named item recovery", () => {
  it("keeps a typed message through a failed conversation page and loads its remaining destinations", async () => {
    const api={item:vi.fn(async()=>({kind:"task",id:"a",title:"Fictional task"})),conversations:vi.fn()
      .mockResolvedValueOnce({items:[{kind:"private",id:"one",title:"First conversation"}],nextCursor:"private:one"})
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({items:[{kind:"peer",id:"two",title:"Next conversation"}],nextCursor:null})};
    render(<ItemLanguage><ShareConversationItemAction api={api} item={{kind:"task",id:"a"}} /></ItemLanguage>);
    fireEvent.click(screen.getByRole("button",{name:"Share in a conversation"}));
    const body=await screen.findByLabelText("Message");
    fireEvent.change(body,{target:{value:"Keep this draft"}});
    fireEvent.click(await screen.findByRole("button",{name:"Show more"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(body).toHaveValue("Keep this draft");
    fireEvent.click(screen.getByRole("button",{name:"Show more"}));
    expect(await screen.findByRole("option",{name:"Next conversation"})).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Show more"})).not.toBeInTheDocument();
  });
  it("explains a picker failure and retries without offering reminders", async () => {
    const api={items:vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({items:[],nextCursor:null})};
    render(<ItemLanguage lang="es"><ConversationItemPicker api={api} staffAccess={false} onPick={vi.fn()} onClose={vi.fn()} /></ItemLanguage>);
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar");
    fireEvent.click(screen.getByRole("button",{name:"Reintentar"}));
    expect(await screen.findByText("No hay elementos que coincidan.")).toBeInTheDocument();
    expect(api.items).toHaveBeenLastCalledWith(expect.objectContaining({kind:"form",locale:"es"}));
    expect(screen.queryByRole("button",{name:"Tareas",exact:true})).not.toBeInTheDocument();
  });
  it("keeps the card and states an opening refusal rather than leaving a dead button", async () => {
    const onOpen=vi.fn().mockRejectedValueOnce(new Error("forbidden")).mockResolvedValue(undefined);
    render(<ItemLanguage><ConversationItemCard item={{kind:"form",id:"f",title:"Saved form"}} onOpen={onOpen} /></ItemLanguage>);
    fireEvent.click(screen.getByRole("button",{name:"Open form"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened");
    fireEvent.click(screen.getByRole("button",{name:"Open form"}));
    await waitFor(()=>expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByText("Saved form")).toBeInTheDocument();
  });
});


describe("gate 13917: nested sharing owns its draft",()=>{
  it("keeps the same unconfirmed operation key beyond ten minutes",async()=>{
    const clock=vi.spyOn(Date,"now");clock.mockReturnValue(1000);
    const api={item:vi.fn(async()=>({kind:"task",id:"t",title:"Task"})),conversations:vi.fn(async()=>({items:[{kind:"private",id:"c",title:"Worker",surface:"steward"}],nextCursor:null})),send:vi.fn().mockRejectedValueOnce(new Error("lost answer")).mockResolvedValueOnce({message:{id:"saved"}})};
    try{
      render(<ItemLanguage><ShareConversationItemAction api={api} item={{kind:"task",id:"t"}}/></ItemLanguage>);
      fireEvent.click(screen.getByRole("button",{name:"Share in a conversation"}));
      fireEvent.change(await screen.findByLabelText("Conversation"),{target:{value:"private:c"}});
      fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Please review"}});
      fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));await screen.findByRole("alert");
      clock.mockReturnValue(901001);
      fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
      await screen.findByRole("link",{name:"Open conversation"});
      expect(api.send.mock.calls[1][0].operationId).toBe(api.send.mock.calls[0][0].operationId);
      expect(screen.getByRole("link",{name:"Open conversation"})).toHaveAttribute("href","/m/steward?thread=c");
    }finally{clock.mockRestore();}
  });
  it("keeps the parent task open while a nested share is pending",async()=>{
    let resolve;const onClose=vi.fn();
    const api={item:vi.fn(async()=>({kind:"task",id:"t",title:"Task"})),conversations:vi.fn(async()=>({items:[{kind:"private",id:"c",title:"Conversation"}],nextCursor:null})),send:vi.fn(()=>new Promise(done=>{resolve=done;}))};
    render(<ItemLanguage><TaskHarness api={api} onClose={onClose}/></ItemLanguage>);
    fireEvent.click(screen.getByRole("button",{name:"Share in a conversation"}));
    fireEvent.change(await screen.findByLabelText("Conversation"),{target:{value:"private:c"}});
    fireEvent.change(screen.getByLabelText("Message"),{target:{value:"Please review"}});
    fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
    await waitFor(()=>expect(api.send).toHaveBeenCalledOnce());
    fireEvent.keyDown(window,{key:"Escape"});await act(async()=>{});
    expect(onClose).not.toHaveBeenCalled();expect(screen.getByLabelText("Message")).toHaveValue("Please review");
    await act(async()=>resolve({message:{id:"saved"}}));
  });
});
