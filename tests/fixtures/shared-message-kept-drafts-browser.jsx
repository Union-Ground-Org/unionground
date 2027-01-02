import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SharedMessageActions } from "../../src/components/SharedMessageActions.jsx";
import { KeptDraftsProvider, useKeeper } from "../../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../../src/lib/LanguageContext.jsx";
import { allowWorkspaceNavigation } from "../../src/lib/navigationGuard.js";
import "../../src/sg-tokens.css";
import "../../src/styles.css";

const capabilities = { canEdit: true, saved: false, reminders: [], reactions: [] };
const lang = new URLSearchParams(window.location.search).get("lang") === "es" ? "es" : "en";
document.documentElement.lang = lang;

const THREADS = {
  "conv-1": [
    { id: "m1", conversation_id: "conv-1", body: "The hall opens at six." },
    { id: "m2", conversation_id: "conv-1", body: "Bring the printed agenda." },
  ],
  "conv-2": [
    { id: "m1", conversation_id: "conv-2", body: "Parking is behind the annex." },
  ],
};

function apiFor() {
  return {
    async messageAction(_kind, id, action, value) {
      if (action === "state") return capabilities;
      if (action === "reply") return { id: `${id}-reply`, parent_message_id: id, body: value };
      if (action === "edit") return { id, body: value, edited_at: "now" };
      return { state: { ...capabilities } };
    },
  };
}

function Harness() {
  const [scope, setScope] = useState("person-1:org-1:chapter-1:member");
  const [threadId, setThreadId] = useState("conv-1");
  const [notice, setNotice] = useState("");
  const keeper = useKeeper(scope);

  const switchThread = (nextId) => {
    if (allowWorkspaceNavigation(`/m/messages?conversation=${nextId}`, { retry: () => setThreadId(nextId), scopeChange: false })) {
      setThreadId(nextId);
    }
  };
  const switchHat = () => {
    const nextScope = scope === "person-1:org-1:chapter-1:member" ? "person-1:org-1:chapter-1:steward" : "person-1:org-1:chapter-1:member";
    if (allowWorkspaceNavigation("/m/messages", { retry: () => setScope(nextScope), scopeChange: true })) {
      setScope(nextScope);
    }
  };

  return (
    <LanguageProvider lang={lang}>
      <KeptDraftsProvider keeper={keeper} onNotice={(text) => setNotice(text)}>
        <main className="sg-app" data-workspace-theme="union-ground" style={{ colorScheme: "light", boxSizing: "border-box", width: "100%", padding: 16 }}>
          <h1>Tamarack inline message drafts</h1>
          <div role="group" aria-label="Conversations" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
            <button type="button" onClick={() => switchThread("conv-1")}>Conversation 1</button>
            <button type="button" onClick={() => switchThread("conv-2")}>Conversation 2</button>
            <button type="button" onClick={switchHat}>Switch hat</button>
          </div>
          <p data-testid="scope-state">{scope}</p>
          {THREADS[threadId].map((message) => (
            <article key={`${threadId}:${message.id}`} aria-label={message.body} className="thread-message">
              <p>{message.body}</p>
              <SharedMessageActions
                sourceKind="private"
                conversationId={threadId}
                message={{ ...message, reactions: [] }}
                actorId="member-1"
                api={apiFor()}
                onNotice={setNotice}
                onMessageChange={() => {}}
                onReply={() => {}}
              />
            </article>
          ))}
          <p role="status">{notice}</p>
        </main>
      </KeptDraftsProvider>
    </LanguageProvider>
  );
}

createRoot(document.getElementById("root")).render(<Harness />);
