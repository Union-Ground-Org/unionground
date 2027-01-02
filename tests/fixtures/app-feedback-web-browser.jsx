// #13905 area 3: the website's App feedback line and form on fictional data.
import { createRoot } from "react-dom/client";
import { LanguageProvider } from "../../src/lib/LanguageContext.jsx";
import { loadLanguage } from "../../src/lib/i18n.js";
import { AppFeedbackEntry } from "../../src/features/appFeedback/AppFeedbackEntry.jsx";
import "../../src/sg-tokens.css";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
const lang = params.get("lang") || "en";
const long = "Fictional feedback with a very long unbroken word Supercalifragilisticexpialidocious-and-then-some-more-words-without-spaces to test wrapping. ".repeat(3);
const rows = [
  { id: "edbf6831-75c3-441b-8cc4-cf843681fd69", body: long, createdAt: "2026-12-10T20:00:00Z", readAt: null },
  { id: "948b6351-d08d-4e45-a2af-75c10cbd82b5", body: "Fictional: the calendar is hard to find.", createdAt: "2026-12-09T20:00:00Z", readAt: "2026-12-10T01:00:00Z" },
];
window.feedbackCalls = [];
const client = { rpc: async (name, args) => {
  window.feedbackCalls.push({ name, args });
  if (name === "get_my_app_feedback_context") return { data: { released: true, context: { role: "steward", union: "Fictional Tamarack Workers United, a very long organization name", replyName: "Fictional Ana Ríos", replyEmail: "ana.rios.fictional@example.test" } }, error: null };
  if (name === "get_my_app_feedback") return { data: { released: true, rows, hasOlder: true }, error: null };
  if (name === "send_app_feedback") return { data: { id: "11111111-2222-4333-8444-555555555555", createdAt: "2026-12-20T20:00:00Z" }, error: null };
  return { data: null, error: { code: "PGRST202", message: "unknown" } };
} };
await loadLanguage(lang);
document.documentElement.lang = lang;
createRoot(document.getElementById("root")).render(<LanguageProvider lang={lang}>
  <main className="sg-app" data-workspace-theme="union-ground" style={{ background: "var(--canvas)", minHeight: "100vh", padding: 16 }}>
    <h1>Member voice</h1>
    <AppFeedbackEntry client={client} scope={{ organizationId: "a9000000-0000-4000-8000-000000000001", chapterId: "cedar", role: "steward" }} timeZone="America/New_York" />
  </main>
</LanguageProvider>);
