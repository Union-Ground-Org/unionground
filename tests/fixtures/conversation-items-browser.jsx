import { StewardView } from "../../src/views/StewardView.jsx";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { LanguageProvider } from "../../src/lib/LanguageContext.jsx";
import { ConversationItemAttach, ConversationItemCard, ShareConversationItemAction } from "../../src/features/conversationItems/ConversationItems.jsx";
import { ConversationFormReader } from "../../src/features/conversationItems/ConversationFormReader.jsx";
import "../../src/lib/i18n/allLanguages.js";
import "../../src/sg-tokens.css";
import "../../src/styles.css";
import "../../src/fern-theme.css";
const args = new URLSearchParams(location.search), lang = args.get("lang") || "en", theme = args.get("theme") || "union-ground";
document.documentElement.lang = lang;
const title = lang === "es" ? "Seguimiento ficticio de una solicitud con un título largo para comprobar el ajuste del texto" : "Fictional follow-up task with a long descriptive title to verify wrapping at the largest text size";
const task = { kind: "task", id: "fixture-task", title, status: "done" };
const api = { scopeKey: "browser-fixture", item: async () => task, conversations: async () => ({ items: [{ kind: "private", id: "fixture-conversation", title: "Fictional conversation" }], nextCursor: null }), items: async () => ({ items: [task], nextCursor: null }), send: async (payload) => { window.__namedSend = payload; return { message: { id: "fixture-message" } }; } };
const sourceId = "339532fb-112d-4453-9af4-86601087b877";
const thread = {id:"fixture-conversation",memberName:"Fictional member",memberInitials:"FM",preview:"Please review",updatedAt:"2026-12-10T12:00:00Z",awaitingReply:true};
const filed = {kind:"form",id:"fixture-form",title:lang === "es" ? "Formulario compartido" : "Shared form",status:"submitted"};
const messages = [{id:sourceId,conversation_id:thread.id,sender_kind:"member",body:"Please review",created_at:thread.updatedAt}];
const empty = {rows:[],nextCursor:null,total:0};
const desk = {caseload:[],queue:[],threads:[thread],threadsTotal:1,broadcasts:[],formsInbox:[],formTemplateVersions:[],kpis:{openRequests:0,membersCovered:1,awaitingReply:1,broadcasts30d:0}};
const deskApi = {loadDesk:async()=>desk,loadRequests:async()=>empty,loadThreads:async()=>({rows:[thread],nextCursor:null,total:1}),loadForms:async()=>empty,loadBroadcasts:async()=>empty,loadThreadMessages:async()=>({messages:[...messages],earlierCursor:null,total:messages.length})};
const stewardItems = {...api,items:async()=>({items:[filed],nextCursor:null}),cards:async()=>({cards:[{messageId:sourceId,item:filed}]}),send:async(payload)=>{window.__namedSend=payload;const message={id:crypto.randomUUID(),conversation_id:thread.id,sender_kind:"steward",body:payload.body,created_at:new Date().toISOString()};messages.push(message);return {message};}};
function Fixture() {
  const [item, setItem] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const form={kind:"form",id:"fixture-form",title:lang === "es" ? "Formulario compartido" : "Shared form"};
  const reader={form:async()=>({item:form,template:{steps:[{fields:[{key:"reason",type:"text",labelKey:lang === "es" ? "Motivo ficticio" : "Fictional reason"}]}]},answers:{reason:lang === "es" ? "Una respuesta ficticia que se lee sin cambiar de rol." : "A fictional answer read without changing roles."}})};
  return <main className="sg-app" data-workspace-theme={theme === "fern" ? "fern" : "union-ground"} data-reward-palette={theme.includes("-") && theme !== "union-ground" ? theme : undefined} style={{ colorScheme: "light", padding: 16 }}>
    {args.get("surface") === "steward" ? <StewardView data={{member:{id:"fictional-steward",initials:"ST"},roles:["steward"],events:[]}} api={deskApi} conversationItemsApi={stewardItems} onOpenNamedItem={()=>setFormOpen(true)} onNotice={()=>{}}/> : <>
    <ShareConversationItemAction api={api} item={task} />
    <ConversationItemAttach api={api} item={item} onChange={setItem} />
    <ConversationItemCard item={{ ...task, id: "closed", closedAt: "2026-12-01" }} onOpen={() => {}} />
    <ConversationItemCard item={{ ...task, id: "late", status: "to_do", dueOn: "2020-01-01" }} onOpen={() => {}} />
    <ConversationItemCard item={form} onOpen={() => setFormOpen(true)} />
    </>}
    {formOpen && <ConversationFormReader api={reader} formId={form.id} onClose={() => setFormOpen(false)} />}
  </main>;
}
createRoot(document.getElementById("root")).render(<LanguageProvider lang={lang}><Fixture /></LanguageProvider>);
