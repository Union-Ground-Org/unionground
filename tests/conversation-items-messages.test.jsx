import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";

const id = "339532fb-112d-4453-9af4-86601087b877";
const item = { kind: "task", id: "task-a", title: "Fictional case follow-up", status: "todo" };
const conversation = { id: "conversation-1", sender: "Chapter steward", initials: "CS", preview: "Earlier", dateLabel: "Now", unread: 0, messages: [] };
function show(kind, api, props = {}) {
  window.history.replaceState({}, "", `/m/messages?${kind === "peer" ? "peerConversation" : "conversation"}=conversation-1`);
  const peerApi = { send: vi.fn(), ...props.peerApi };
  return render(<LanguageProvider lang={props.lang || "en"}><MessagesView
    data={{member:{id:"member-named"},conversations:[conversation],broadcasts:[],product:{spaces:[],documents:[]},
      peerContact:{available:true,canRequest:false,incoming:[],outgoing:[],conversations:[{...conversation,peerName:"Fictional peer",state:"open"}]}}}
    conversationItemsApi={api} peerContactApi={peerApi} staffAccess desktop
    onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} onSendMessage={vi.fn()} {...props}
  /></LanguageProvider>);
}
beforeEach(() => { window.localStorage.clear(); endMessageDraftSession(); });
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

describe.each(["private", "peer"])("the %s named-item composer", (kind) => {
  it("opens the + picker with search and kind chips and keeps an unconfirmed attachment for a safe retry", async () => {
    const api = { scopeKey:"scope-a", items:vi.fn(async () => ({items:[item],nextCursor:null})), cards:vi.fn(async () => ({cards:[]})),
      send:vi.fn().mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce({message:kind === "peer" ? {id,body:"Please review",sentByMe:true,createdAt:new Date().toISOString()} : {id,body:"Please review",sender_kind:"member",created_at:new Date().toISOString()}}) };
    const first = show(kind,api);
    fireEvent.click(await screen.findByRole("button",{name:"Attach a task or form"}));
    expect(await screen.findByRole("searchbox",{name:"Search tasks and forms"})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Tasks",exact:true}));
    await waitFor(() => expect(api.items).toHaveBeenLastCalledWith(expect.objectContaining({kind:"task"})));
    fireEvent.click(await screen.findByRole("button",{name:/Fictional case follow-up/}));
    const input = screen.getByRole("textbox",{name:kind === "peer" ? "Write a private message to a coworker…" : "Write a message…"});
    fireEvent.change(input,{target:{value:"Please review"}});
    fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
    await screen.findByRole("alert");
    expect(input).toHaveValue("Please review");
    expect(screen.getByRole("button",{name:"Remove attached item"})).toBeInTheDocument();
    first.unmount();
    show(kind,api);
    expect(await screen.findByRole("button",{name:"Remove attached item"})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[0][0].operationId).toBe(api.send.mock.calls[1][0].operationId);
    expect(api.send.mock.calls[1][0]).toMatchObject({kind,body:"Please review",item:{id:item.id}});
    await waitFor(() => expect(screen.getByRole("textbox",{name:kind === "peer" ? "Write a private message to a coworker…" : "Write a message…"})).toHaveValue(""));
    expect(screen.queryByRole("button",{name:"Remove attached item"})).not.toBeInTheDocument();
  });
});

it.each([["Ready", ""], ["Ready tomorrow", "Ready tomorrow"]])("empties the box of a sent attachment when it holds the sent words again (%j)", async (typed, left) => {
  const receipt = Promise.withResolvers();
  const api = { scopeKey: "scope-a", items: vi.fn(async () => ({ items: [item], nextCursor: null })), cards: vi.fn(async () => ({ cards: [] })), send: vi.fn(() => receipt.promise) };
  show("private", api);
  fireEvent.click(await screen.findByRole("button", { name: "Attach a task or form" }));
  fireEvent.click(await screen.findByRole("button", { name: /Fictional case follow-up/ }));
  const input = screen.getByRole("textbox", { name: "Write a message…" });
  fireEvent.change(input, { target: { value: "Ready" } });
  fireEvent.click(screen.getByRole("button", { name: "Send", exact: true }));
  await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
  for (const value of ["Ready x", typed]) fireEvent.change(input, { target: { value } });
  receipt.resolve({ message: { id, body: "Ready", sender_kind: "member", created_at: new Date().toISOString() } });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Remove attached item" })).not.toBeInTheDocument());
  expect(input).toHaveValue(left);
});

// #16003: one message at a time, also when the conversation was left and opened again.
it.each(["en", "es"].flatMap((lang) => [[lang, true], [lang, false]]))("refuses a second send while a message with an item is on its way, and says why (%s, item kept: %s)", async (lang, keepItem) => {
  const [attach, remove, box, sendName, line] = lang === "en"
    ? ["Attach a task or form", "Remove attached item", "Write a message…", "Send", "Your last message is still being sent. Try again in a moment."]
    : ["Adjuntar una tarea o formulario", "Quitar elemento adjunto", "Escribe un mensaje…", "Enviar", "Tu último mensaje todavía se está enviando. Inténtalo de nuevo en un momento."];
  const receipt = Promise.withResolvers();
  const api = { scopeKey: "scope-a", items: vi.fn(async () => ({ items: [item], nextCursor: null })), cards: vi.fn(async () => ({ cards: [] })), send: vi.fn(() => receipt.promise) };
  const onSendMessage = vi.fn(async () => {});
  const first = show("private", api, { lang, onSendMessage });
  fireEvent.click(await screen.findByRole("button", { name: attach }));
  fireEvent.click(await screen.findByRole("button", { name: /Fictional case follow-up/ }));
  const input = () => screen.getByRole("textbox", { name: box });
  const press = () => fireEvent.click(screen.getByRole("button", { name: sendName, exact: true }));
  fireEvent.change(input(), { target: { value: "Ready" } });
  press();
  await waitFor(() => expect(api.send).toHaveBeenCalledOnce());
  for (const value of ["Ready x", "Ready"]) fireEvent.change(input(), { target: { value } });
  first.unmount();
  show("private", api, { lang, onSendMessage });
  expect(await screen.findByRole("textbox", { name: box })).toHaveValue("Ready");
  expect(screen.queryByText(line)).not.toBeInTheDocument();
  if (!keepItem) {
    fireEvent.change(input(), { target: { value: "Something else" } });
    fireEvent.click(screen.getByRole("button", { name: remove }));
  }
  press();
  expect(await screen.findByRole("alert")).toHaveTextContent(line);
  expect(input()).toHaveValue(keepItem ? "Ready" : "Something else");
  expect(api.send).toHaveBeenCalledOnce();
  expect(onSendMessage).not.toHaveBeenCalled();
  // The answer ends the wait: the sent words go, others stay and can be sent.
  receipt.resolve({ message: { id, body: "Ready", sender_kind: "member", created_at: new Date().toISOString() } });
  await waitFor(() => expect(screen.queryByText(line)).not.toBeInTheDocument());
  expect(input()).toHaveValue(keepItem ? "" : "Something else");
  // The same words typed once more are a new message, and nothing empties them.
  fireEvent.change(input(), { target: { value: "Ready" } });
  press();
  await waitFor(() => expect(onSendMessage).toHaveBeenCalledOnce());
  expect(api.send).toHaveBeenCalledOnce();
});
