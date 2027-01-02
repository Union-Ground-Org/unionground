import { describe,expect,it,vi } from "vitest";
import { createConversationItemsApi,conversationItemHref } from "../src/features/conversationItems/api.js";
const { hydrate } = vi.hoisted(() => ({ hydrate: vi.fn(async () => (row) => ({ answers: row.answers })) }));
vi.mock("../src/lib/memberApi.js", () => ({ hydrateSealedFormAnswers: hydrate }));

describe("session-bound named item API",()=>{
  it("withholds itself without a session client and uses only the selected website message routes",()=>{
    expect(createConversationItemsApi(null)).toBeNull();
    expect(conversationItemHref("peer","a b")).toBe("/m/messages?peerConversation=a%20b");
    expect(conversationItemHref("private","a")).toBe("/m/messages?conversation=a");
    expect(conversationItemHref("private","a b","steward")).toBe("/m/steward?thread=a%20b");
  });
  it("passes kinds, scopes, search, cursors and operation keys to the shared server reference",async()=>{
    const client={rpc:vi.fn(async()=>({data:{id:"a"},error:null}))};
    const api=createConversationItemsApi(client,"member:chapter:hat");
    expect(api.scopeKey).toBe("member:chapter:hat");
    await api.item("task","task-a","es");
    expect(client.rpc).toHaveBeenLastCalledWith("get_conversation_named_item",{p_kind:"task",p_id:"task-a",p_locale:"es"});
    await api.items({query:"review",kind:"form",cursor:"form:a",locale:"es"});
    expect(client.rpc).toHaveBeenLastCalledWith("list_conversation_named_items",{p_query:"review",p_kind:"form",p_after:"form:a",p_locale:"es"});
    await api.conversations("peer:a");
    expect(client.rpc).toHaveBeenLastCalledWith("list_item_share_conversations",{p_after:"peer:a",p_selected_hat:"member"});
    await api.send({kind:"peer",conversationId:"peer-a",body:"Message",item:{kind:"form",id:"form-a"},operationId:"key"});
    expect(client.rpc).toHaveBeenLastCalledWith("send_conversation_named_item",expect.objectContaining({p_item_kind:"form",p_item_id:"form-a",p_operation_id:"key"}));
    await api.send({kind:"private",conversationId:"private-a",body:"Message",operationId:"other"});
    expect(client.rpc).toHaveBeenLastCalledWith("send_conversation_named_item",expect.objectContaining({p_item_kind:null,p_item_id:null}));
    await api.items(); await api.conversations(); await api.item("form","a");
  });
  it("collects every bounded card page without losing the loaded-message boundary",async()=>{
    const client={rpc:vi.fn().mockResolvedValueOnce({data:{cards:[{messageId:"a"}],nextCursor:"next"}}).mockResolvedValueOnce({data:{cards:[{messageId:"b"}],nextCursor:null}})};
    expect(await createConversationItemsApi(client).cards("private",["a","b"],"es")).toEqual({cards:[{messageId:"a"},{messageId:"b"}]});
    expect(client.rpc).toHaveBeenNthCalledWith(2,"read_conversation_named_items",{p_source_kind:"private",p_message_ids:["a","b"],p_locale:"es",p_after:"next"});
  });
  it("refuses reminder sharing before making a request and surfaces refused or missing replies",async()=>{
    const client={rpc:vi.fn().mockResolvedValueOnce({error:{code:"42501"}}).mockResolvedValueOnce({data:null})};const api=createConversationItemsApi(client);
    await expect(api.item("reminder","a")).rejects.toThrow("Unsupported item");
    await expect(api.send({item:{kind:"reminder"}})).rejects.toThrow("Unsupported item");
    expect(client.rpc).not.toHaveBeenCalled();
    await expect(api.item("form","a")).rejects.toMatchObject({code:"42501"});
    await expect(api.items()).rejects.toThrow("unavailable");
  });
});

it.each(["member","steward","coordinator","advisor","admin","vp"])("binds both destination listing and sending to the selected %s hat",async selectedHat=>{
  const client={rpc:vi.fn(async()=>({data:{message:{id:"saved"}},error:null}))};
  const api=createConversationItemsApi(client,"scope",{selectedHat});
  await api.conversations();
  expect(client.rpc).toHaveBeenLastCalledWith("list_item_share_conversations",{p_after:null,p_selected_hat:selectedHat});
  await api.send({kind:"private",conversationId:"conversation",body:"Share",operationId:"op",selectedHat:"steward"});
  expect(client.rpc).toHaveBeenLastCalledWith("send_conversation_named_item",expect.objectContaining({p_selected_hat:selectedHat}));
});

it.each(["member","steward"])("offers official destinations only under the selected %s hat",async selectedHat=>{
  const own={kind:"private",id:"own",surface:"member"}, official={kind:"private",id:"other",surface:"steward"}, peer={kind:"peer",id:"peer"};
  const client={rpc:vi.fn(async()=>({data:{items:[own,official,peer,{kind:"private",id:"unknown"}],nextCursor:"private:next"}}))};
  expect(await createConversationItemsApi(client,"scope",{selectedHat}).conversations()).toEqual({items:selectedHat==="steward"?[own,official,peer]:[own,peer],nextCursor:"private:next"});
});

function formClient({ scope = null, missingScope = false, rowError = null, rows = null, form = undefined, metadata = { id: "form-a", title: "Saved form" } } = {}) {
  const template={key:"request",version:2,organization_id:scope === "platform" ? null : scope,label_en:"Saved form",label_es:"Formulario guardado",field_schema:{steps:[]}};
  let reads=0;
  const query={select:vi.fn(()=>query),eq:vi.fn(()=>query),is:vi.fn(()=>query),
    maybeSingle:vi.fn(async()=>{
      if(missingScope && !reads++)return {error:{code:"42703",message:"template_scope does not exist"}};
      return {data:form === undefined ? {id:"form-a",template_key:"request",template_version:2,template_scope:scope,answers:{reason:"Fictional answer"}} : form,error:rowError};
    }),limit:vi.fn(async()=>({data:rows || [template]}))};
  return {rpc:vi.fn(async()=>({data:metadata})),from:vi.fn(()=>query),query};
}

describe("opening a form without changing hats",()=>{
  it("reads one authorized form and its exact template through existing RLS, with schema compatibility",async()=>{
    const client=formClient({missingScope:true});
    const opened=await createConversationItemsApi(client).form("form-a");
    expect(opened.answers).toEqual({reason:"Fictional answer"});
    expect(opened.template).toMatchObject({key:"request",version:2});
    expect(client.from.mock.calls).toEqual([["member_forms"],["member_forms"],["form_templates"]]);
    expect(client.query.maybeSingle).toHaveBeenCalledTimes(2);
    expect(client.query.limit).toHaveBeenCalledWith(2);
  });
  it.each(["platform","organization-a"])("honours the stored %s template scope",async(scope)=>{
    const client=formClient({scope});
    await createConversationItemsApi(client).form("form-a","es");
    if(scope==="platform")expect(client.query.is).toHaveBeenCalledWith("organization_id",null);
    else expect(client.query.eq).toHaveBeenCalledWith("organization_id",scope);
  });
  it("does not read answers when the metadata check refuses and does not invent a missing or ambiguous template",async()=>{
    const hidden=formClient({metadata:{}});
    await expect(createConversationItemsApi(hidden).form("form-a")).rejects.toThrow("unavailable");
    expect(hidden.from).not.toHaveBeenCalled();
    await expect(createConversationItemsApi(formClient({form:null})).form("form-a")).rejects.toThrow("unavailable");
    await expect(createConversationItemsApi(formClient({rowError:{code:"42501"}})).form("form-a")).rejects.toMatchObject({code:"42501"});
    await expect(createConversationItemsApi(formClient({rows:[{},{}]})).form("form-a")).rejects.toThrow("template unavailable");
  });
});


it("lets the shell own confirmation of a named send without duplicating its writer",async()=>{
  const client={rpc:vi.fn(async()=>({data:{message:{id:"saved"}},error:null}))};
  const confirm=vi.fn(async(request,dispatch,scope)=>{expect(scope).toBe("selected-scope");return dispatch(request);});
  const api=createConversationItemsApi(client,"selected-scope",{onSend:confirm});
  const request={kind:"private",conversationId:"c",body:"Share",item:{kind:"form",id:"f"},operationId:"op"};
  expect(await api.send(request)).toEqual({message:{id:"saved"}});expect(confirm).toHaveBeenCalledOnce();expect(client.rpc).toHaveBeenCalledOnce();
});

// #15959: a window reads its form again every 30 seconds; the server writes an
// entry each time it opens an encrypted one, so the answers are asked for once.
it("asks for an encrypted form's answers once for a window, and again when they changed",async()=>{
  const row=(dataVersion)=>({id:"form-a",template_key:"fmla_self",template_version:2,template_scope:null,answers:{sealed:true,dataVersion}});
  const read=(dataVersion,held)=>createConversationItemsApi(formClient({form:row(dataVersion)})).form("form-a","en",held);
  const answer=(value)=>hydrate.mockImplementationOnce(async()=>()=>value);
  hydrate.mockClear();
  answer({answers:{reason:"first"},dataVersion:"v1",sealed:true});
  const first=await read("v1",null);
  expect(first).toMatchObject({answers:{reason:"first"},answersUnavailable:false,answersVersion:"v1"});
  const again=await read("v1",first);
  expect(again).toMatchObject({answers:{reason:"first"},answersUnavailable:false,answersVersion:"v1"});
  expect(hydrate).toHaveBeenCalledTimes(1);
  // The access is still read: a reader who lost it sees nothing, held or not.
  await expect(createConversationItemsApi(formClient({form:null})).form("form-a","en",first)).rejects.toThrow("unavailable");
  answer({answers:{reason:"second"},dataVersion:"v2",sealed:true});
  expect(await read("v2",again)).toMatchObject({answers:{reason:"second"},answersVersion:"v2"});
  answer({answers:{},sealed:true,answersUnavailable:true});
  const shut=await read("v3",again);
  expect(shut).toMatchObject({answers:{},answersUnavailable:true});
  expect(shut).not.toHaveProperty("answersVersion");
  answer({answers:{reason:"third"},dataVersion:"v3",sealed:true});
  expect(await read("v3",shut)).toMatchObject({answers:{reason:"third"}});
  expect(hydrate).toHaveBeenCalledTimes(4);
});
