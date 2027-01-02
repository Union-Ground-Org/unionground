import { readFileSync, readdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useActionNotice } from "../src/App.jsx";
import { FormFilingControls } from "../src/components/FormFilingControls.jsx";
import { ConnectedRecordActions } from "../src/features/connectedWorkflows/ConnectedRecordActions.jsx";
import { ConnectedReminders } from "../src/features/connectedWorkflows/ConnectedReminders.jsx";
import { createConnectedWorkflowApi } from "../src/features/connectedWorkflows/api.js";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { MentionSearchPanel } from "../src/features/messaging/ChannelControls.jsx";
import { PayAndProofLog } from "../src/features/payProofLog/PayAndProofLog.jsx";
import { createQaRpcAdapter } from "../src/features/qa/adapter.js";
import { qaFailureText } from "../src/features/qa/copy.js";
import { MemberRequestsPanel } from "../src/features/requests/MemberRequestsPanel.jsx";
import { createFormAutofillApi, pendingAutofillRecord, rememberPendingAutofill } from "../src/lib/formAutofill.js";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { discardFormDraft, getMyStewardContactVisibility, restoreFormDraft, saveFormDraft, saveMyReportPreferences, setMyStewardContactVisibility, submitMemberRequest } from "../src/lib/memberApi.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { samplePersonas } from "../src/lib/sampleBackend.js";
import { sensitiveContentRpc } from "../src/lib/sensitiveContentApi.js";
import { PRACTICE_CALLS, PRACTICE_TABLES, practiceRefusal, sharedDemoFetch } from "../src/lib/sharedDemoFetch.js";
import { FormsView } from "../src/views/FormsView.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { NumbersView } from "../src/views/NumbersView.jsx";
import { SettingsView } from "../src/views/SettingsView.jsx";
import { VoiceView } from "../src/views/VoiceView.jsx";
import { RemindersWithClock } from "./fixtures/personalReminderClock.jsx";
import { websiteWrites } from "./helpers/website-writes.js";

// #16388: every visitor of the shared demo is the same few people. What one
// types under Forms, Member support, Pay and proof, a request to invite a
// colleague or a Steward's contact details is practice: nothing is sent, the
// page says so, and the words stay in that visitor's own form.
const PERSONAS = samplePersonas().map((persona) => persona.email);
const ORDINARY = ["a.member@example.org", "someone@loadtest.example.com", "marcus.greene@loadtest.example.com.example.org"];
const REFUSAL = { code: "42501", hint: "shared-demo-practice-only" };
const SAID = { en: "Practice only. The demo did not keep this.", es: "Solo para practicar. La demostración no guardó esto." };
const TYPED = "Words a visitor typed";
const token = (email) => `h.${btoa(JSON.stringify({ email, sub: "u1" })).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}.s`;

// A real client over a network that answers `answers` and keeps what reached it.
function clientFor(email, answers = {}, keep = sharedDemoFetch) {
  const sent = [];
  const network = vi.fn(async (input, init) => {
    const name = String(input).split("/rpc/")[1] ?? String(input);
    sent.push([name, String(init?.body ?? "")]);
    return new Response(JSON.stringify(answers[name] ?? { ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  const client = createClient("https://demo.example.org", "publishable", { accessToken: async () => token(email), global: { fetch: keep(network) } });
  return { client, sent, writes: () => sent.filter(([name]) => PRACTICE_CALLS.has(name)) };
}
const inLanguage = (lang, node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

describe("a shared demo person's practice calls stay in the browser", () => {
  it.each(PERSONAS)("every listed call is refused as practice before it is sent (%s)", async (email) => {
    const { client, sent } = clientFor(email);
    for (const name of PRACTICE_CALLS) {
      const { data, error } = await client.rpc(name, { p_words: TYPED });
      expect([name, data, error]).toEqual([name, null, expect.objectContaining(REFUSAL)]);
    }
    expect(sent).toEqual([]);
  });

  it.each(PERSONAS)("a table a page writes itself is practice too, and is still read (%s)", async (email) => {
    const { client, sent } = clientFor(email, {});
    for (const table of PRACTICE_TABLES) {
      expect([table, (await client.from(table).insert({ title: TYPED })).error]).toEqual([table, expect.objectContaining(REFUSAL)]);
      expect([table, (await client.from(table).update({ title: TYPED }).eq("id", "1")).error]).toEqual([table, expect.objectContaining(REFUSAL)]);
    }
    expect(sent).toEqual([]);
    expect((await client.from("chapter_threads").select("id")).error).toBeNull();
    expect(sent).toHaveLength(1);
    const ordinary = clientFor(ORDINARY[0]);
    for (const table of PRACTICE_TABLES) expect((await ordinary.client.from(table).insert({ title: TYPED })).error).toBeNull();
    expect(ordinary.sent).toHaveLength(PRACTICE_TABLES.size);
  });

  // Read from the code, so a table a page starts to write by itself is found.
  it("knows every table the website writes without a function", () => {
    const written = new Set();
    const read = (dir) => readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) read(path);
      else if (/\.jsx?$/.test(path)) for (const [, table] of readFileSync(path, "utf8").matchAll(/\.from\(\s*["'`]([a-z_]+)["'`]\s*\)\s*\.\s*(?:insert|update|upsert|delete)\(/g)) written.add(table);
    });
    read("src");
    // Refused by the table's own guard, and worded by its page.
    const guarded = ["civic_campaigns", "civic_local_flags", "civic_local_jurisdictions", "civic_local_officials", "civic_member_addresses", "civic_member_messages", "civic_official_ratings", "member_intake_reports", "member_push_subscriptions"];
    // A tick, a read mark or a choice from a list: no words of the person.
    const withoutWords = ["member_action_log", "member_broadcast_receipts", "member_messages", "member_notifications", "member_rights_progress", "member_steward_requests"];
    expect([...written].filter((table) => !PRACTICE_TABLES.has(table) && !guarded.includes(table) && !withoutWords.includes(table))).toEqual([]);
  });

  it("the app is told of a write whose page has no words for it, each time it is pressed, and once when it saves itself", async () => {
    vi.resetModules(); // the first page load: nothing was said yet
    const page = await import("../src/lib/sharedDemoFetch.js");
    const told = vi.fn();
    const stop = page.onPracticeWrite(told);
    const client = clientFor(PERSONAS[0], {}, page.sharedDemoFetch).client;
    await client.rpc("submit_form", {});
    expect(told).not.toHaveBeenCalled();
    for (let press = 0; press < 2; press += 1) await client.rpc("create_chapter_task", {});
    await client.from("chapter_records").insert({ title: TYPED });
    for (let pause = 0; pause < 3; pause += 1) await client.rpc("save_member_event_draft", {});
    expect(told.mock.calls.map(([name]) => name)).toEqual(["create_chapter_task", "create_chapter_task", "chapter_records", "save_member_event_draft"]);
    await clientFor(ORDINARY[0], {}, page.sharedDemoFetch).client.rpc("create_chapter_task", {});
    expect(told).toHaveBeenCalledTimes(4);
    stop();
    await client.rpc("create_chapter_task", {});
    expect(told).toHaveBeenCalledTimes(4);
  });

  it("the practice line stays when the page adds its own line about a failed save, and gives way later", () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useActionNotice());
      act(() => { result.current.setPracticeNotice(SAID.en); });
      act(() => { result.current.setNotice("The task could not be saved."); });
      expect(result.current.notice).toBe(SAID.en);
      act(() => { vi.advanceTimersByTime(1_001); });
      act(() => { result.current.setNotice("Task saved."); });
      expect(result.current.notice).toBe("Task saved.");
    } finally { vi.useRealTimers(); }
  });

  it("recognises the person in any letter case, as the sign-in does", () => {
    expect(practiceRefusal(token(PERSONAS[0].toUpperCase()), "submit_form")).toMatchObject(REFUSAL);
  });

  it("still sends a read", async () => {
    const { client, sent } = clientFor(PERSONAS[0]);
    expect((await client.rpc("get_member_support_workspace")).error).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it.each(ORDINARY)("sends every call of an ordinary account unchanged (%s)", async (email) => {
    const { client, sent } = clientFor(email);
    for (const name of PRACTICE_CALLS) expect((await client.rpc(name, { p_words: TYPED })).error).toBeNull();
    expect(sent).toEqual([...PRACTICE_CALLS].map((name) => [name, JSON.stringify({ p_words: TYPED })]));
  });

  it("leaves a request it cannot read to the server", async () => {
    const network = vi.fn(async () => new Response("{}"));
    const send = sharedDemoFetch(network);
    await send("https://demo.example.org/rest/v1/rpc/submit_form", { headers: { Authorization: "Bearer not-a-token" } });
    await send("https://demo.example.org/rest/v1/rpc/submit_form");
    await send(new Request("https://demo.example.org/rest/v1/member_forms"));
    expect(network).toHaveBeenCalledTimes(3);
    await expect(send(new Request("https://demo.example.org/rest/v1/rpc/submit_form", { method: "POST", headers: { Authorization: `Bearer ${token(PERSONAS[0])}` } }))).resolves.toMatchObject({ status: 403 });
    expect(network).toHaveBeenCalledTimes(3);
  });

  it("keeps the encrypted route in the browser too, and leaves an ordinary account's alone", async () => {
    const network = vi.fn(async () => new Response(JSON.stringify({ data: { id: "a1" } }), { status: 200 }));
    vi.stubGlobal("fetch", network);
    const session = (email) => ({ auth: { getSession: async () => ({ data: { session: { access_token: token(email) } } }) } });
    for (const name of ["save_sealed_form_draft", "create_member_accommodation_request", "record_member_hr_contact", "create_member_evidence_log_entry"]) {
      expect(await sensitiveContentRpc(session(PERSONAS[0]), name, { p_words: TYPED })).toEqual({ data: null, error: expect.objectContaining(REFUSAL) });
    }
    expect(network).not.toHaveBeenCalled();
    expect(await sensitiveContentRpc(session(ORDINARY[0]), "record_member_hr_contact", { p_words: TYPED })).toEqual({ data: { id: "a1" }, error: null });
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("names every organizing call the database refuses as practice", () => {
    const file = readdirSync("supabase/migrations").find((name) => name.endsWith("_shared_demo_organizing_calls_are_practice.sql"));
    const refused = [...readFileSync(`supabase/migrations/${file}`, "utf8").matchAll(/\('\/rpc\/([a-z0-9_]+)'\)/g)].map((match) => match[1]);
    expect(refused).toHaveLength(16);
    expect(refused.filter((name) => !PRACTICE_CALLS.has(name))).toEqual([]);
  });

  it("names only calls the database has", () => {
    const sql = readdirSync("supabase/migrations").filter((file) => file.endsWith(".sql")).map((file) => readFileSync(`supabase/migrations/${file}`, "utf8")).join("\n").toLowerCase();
    // The website and apps may know a call before its migration is applied
    // (#16551, #16003); each migration takes its own line out again.
    const ahead = [
      "resolve_member_emergency_alert_attempt",
      "send_steward_request_message",
    ];
    expect([...PRACTICE_CALLS].filter((name) => !sql.includes(`function public.${name}(`)).sort()).toEqual(ahead);
  });

  // A write this list does not know fails here: refuse it as practice when it
  // keeps what a person types, or name it in the fixture with what it writes.
  it("every write and route the website names is refused as practice, or named with what becomes of it", () => {
    const known = JSON.parse(readFileSync("tests/fixtures/shared-demo-website-writes.json", "utf8"));
    const named = new Set([...Object.keys(known.refused), ...Object.keys(known.open), ...known.writesNothing, ...known.notForSignedInPeople]);
    // This edition's organizing page reads its bargaining workspace through a call of its own.
    named.add("get_bargaining_workspace");
    const { calls, routes } = websiteWrites();
    expect(calls.length).toBeGreaterThan(700);
    expect(calls.filter((name) => !PRACTICE_CALLS.has(name) && !named.has(name))).toEqual([]);
    // /api/connect is this edition's public contact form. It is sent without a
    // sign-in, so no demo person is on it for this list to recognise.
    expect(routes.filter((route) => route !== "/api/connect" && !Object.hasOwn(known.routes, route))).toEqual([]);
    expect([...PRACTICE_CALLS].filter((name) => named.has(name))).toEqual([]);
  });

  it("is on the website's own client", () => {
    expect(readFileSync("src/lib/supabase.js", "utf8")).toContain("fetch: sharedDemoFetch(options.global?.fetch ?? trackedRequestFetch())");
  });
});

describe.each(["en", "es"])("the page says it was practice and keeps the words in the form (%s)", (lang) => {
  const t = (key, vars) => translate(lang, key, vars);

  it("forms", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const onSaveDraft = vi.fn(async (draft) => {
      const { data, error } = await client.rpc("save_form_draft", { p_answers: draft.answers });
      if (error) throw error;
      return data;
    });
    inLanguage(lang, <FormsView onSaveDraft={onSaveDraft} onSubmit={vi.fn()} data={{ member: { initials: "MG" }, forms: [{ id: "f1", templateKey: "grievance", status: "draft", step: 0, answers: { summary: TYPED, articles: "Article 12" }, cosigners: [] }] }} />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${t("forms.tpl.grievance")}`) }));
    fireEvent.change(screen.getByDisplayValue(TYPED), { target: { value: `${TYPED} again` } });
    fireEvent.click(screen.getByRole("button", { name: t("forms.next") }));
    expect(await screen.findByText(SAID[lang])).toBeVisible();
    expect(onSaveDraft).toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("closing a form that held typed answers: it closes, and nothing is sent again", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const onSaveDraft = vi.fn((draft) => saveFormDraft(client, draft));
    inLanguage(lang, <FormsView onSaveDraft={onSaveDraft} onSubmit={vi.fn()} data={{ member: { id: `demo-close-${lang}`, initials: "MG" }, forms: [{ id: "f2", templateKey: "grievance", status: "draft", step: 0, answers: { summary: "Seeded" }, cosigners: [] }] }} />);
    fireEvent.click(screen.getByRole("button", { name: t("mforms.resumeDraft") }));
    fireEvent.change(screen.getByDisplayValue("Seeded"), { target: { value: TYPED } });
    fireEvent.click(screen.getByRole("button", { name: t("forms.next") }));
    expect(await screen.findByText(SAID[lang])).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(t("forms.close")) }));
    await waitFor(() => expect(screen.queryByRole("button", { name: new RegExp(t("forms.close")) })).toBeNull());
    const sent = onSaveDraft.mock.calls.length;
    // Opened again it shows the stored answers, not the last visitor's.
    fireEvent.click(screen.getByRole("button", { name: t("mforms.resumeDraft") }));
    expect(screen.getByDisplayValue("Seeded")).toBeVisible();
    expect(screen.queryByDisplayValue(TYPED)).toBeNull();
    expect(onSaveDraft).toHaveBeenCalledTimes(sent);
    expect(writes()).toEqual([]);
  });

  it("submitting typed answers", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const onSubmit = vi.fn();
    const template = { key: "plain_test", icon: "", titleKey: "Plain test form", blurbKey: "Test form", version: 1, steps: [{ titleKey: "Details", fields: [{ key: "details", type: "text", labelKey: "Incident details" }] }] };
    inLanguage(lang, <FormsView onSaveDraft={(draft) => saveFormDraft(client, draft)} onSubmit={onSubmit}
      data={{ member: { id: `demo-submit-${lang}`, initials: "MG" }, formTemplates: [template], forms: [{ id: "f3", templateKey: "plain_test", templateVersion: 1, status: "draft", step: 0, answers: { details: "Seeded" }, cosigners: [], files: [], filerSignedAt: "2026-11-15T09:00:00Z", filerSignatureDigest: "sha256:fixture-signature" }] }} />);
    fireEvent.click(screen.getByRole("button", { name: t("mforms.resumeDraft") }));
    fireEvent.change(screen.getByDisplayValue("Seeded"), { target: { value: TYPED } });
    fireEvent.click(screen.getByRole("button", { name: t("forms.next") }));
    fireEvent.click(await screen.findByRole("button", { name: t("forms.submitCta") }));
    expect(await screen.findByText(SAID[lang])).toBeVisible();
    expect(screen.queryByText(t("forms.submitSaveFailed"))).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("a signature", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const words = (key, vars) => translate(lang, `forms.filing.${key}`, vars);
    const onSaveSignature = async () => { throw new MemberApiError("Form signature", (await client.rpc("sign_member_form", { p_name: TYPED })).error); };
    inLanguage(lang, <FormFilingControls t={words} editable files={[]} onSaveSignature={onSaveSignature} />);
    fireEvent.click(screen.getByRole("radio", { name: words("signatureWayType") }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Dana Wu" } });
    fireEvent.click(screen.getByRole("checkbox", { name: words("typedConsent") }));
    fireEvent.click(screen.getByRole("button", { name: words("saveSignature") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(SAID[lang]);
    expect(writes()).toEqual([]);
  });

  it("discarding a draft, and restoring an archived one", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const api = { list: async () => ({ forms: [{ id: "a1", templateKey: "service_request", templateVersion: 1, step: 0, archivedAt: "2026-12-05T15:00:00Z" }], nextCursor: null }), restore: (id) => restoreFormDraft(client, id) };
    inLanguage(lang, <FormsView onSaveDraft={vi.fn()} onSubmit={vi.fn()} onDiscardDraft={(form) => discardFormDraft(client, form?.id ?? form)} formArchiveApi={api}
      data={{ member: { initials: "MG" }, forms: [{ id: "f1", templateKey: "grievance", status: "draft", step: 0, answers: { summary: TYPED }, cosigners: [] }] }} />);
    fireEvent.click(screen.getByRole("button", { name: t("mforms.discardDraft") }));
    fireEvent.click(screen.getByRole("button", { name: t("mforms.discardYes") }));
    expect(await screen.findByText(SAID[lang])).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: t("mforms.archivedDrafts") }));
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${t("mforms.restoreDraftNamed").split("{")[0]}`) }));
    await waitFor(() => expect(screen.getAllByText(SAID[lang])).toHaveLength(2));
    expect(writes()).toEqual([]);
  });

  it("an accommodation request", async () => {
    const workspace = {
      state: "ready", organizationId: "22222222-2222-4222-8222-222222222222", staff: false, emergencyChecklists: [], accommodations: [],
      accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 }, hrDirectory: null, hrContacts: [],
      onboardingProgram: [], onboardingPlan: null, onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [],
    };
    const { client, writes } = clientFor(PERSONAS[0], { get_member_support_workspace: workspace });
    const network = vi.fn(async () => new Response(JSON.stringify({ data: workspace }), { status: 200 }));
    vi.stubGlobal("fetch", network);
    const actor = { userId: "11111111-1111-4111-8111-111111111111", selectedOrganizationId: "22222222-2222-4222-8222-222222222222", membershipStatus: "active", selectedHat: "member", mfaSatisfied: true };
    const guarded = { from: client.from.bind(client), rpc: client.rpc.bind(client), auth: { getSession: async () => ({ data: { session: { access_token: token(PERSONAS[0]) } } }) } };
    inLanguage(lang, <MemberSupportView actor={actor} client={guarded} />);
    fireEvent.click(await screen.findByRole("button", { name: lang === "en" ? "Accommodations" : "Adaptaciones" }));
    const button = screen.getByRole("button", { name: lang === "en" ? "Submit request" : "Enviar solicitud" });
    const form = within(button.closest("form"));
    fireEvent.change(form.getByRole("textbox"), { target: { value: TYPED } });
    fireEvent.click(button);
    expect(await form.findByRole("alert")).toHaveTextContent(SAID[lang]);
    expect(form.getByRole("textbox")).toHaveValue(TYPED);
    expect(writes()).toEqual([]);
    expect(JSON.stringify(network.mock.calls)).not.toContain(TYPED);
  });

  it("a pay and proof entry", async () => {
    const { client, writes } = clientFor(PERSONAS[0], { list_my_evidence_log_entries: { enabled: true, entries: [], cases: [], totalCount: 0, countsByKind: {} } });
    inLanguage(lang, <PayAndProofLog client={client} />);
    const save = await screen.findByRole("button", { name: t("payProofLog.saveButton") });
    const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fill(t("payProofLog.titleLabel"), TYPED);
    fill(t("payProofLog.facilityLabel"), "Mercy General");
    fill(t("payProofLog.agencyLabel"), "ShiftApp");
    fill(t("payProofLog.roleLabel"), "RN");
    fill(t("payProofLog.rateLabel"), "48.50");
    fill(t("payProofLog.shiftDateLabel"), "2026-12-14");
    fireEvent.click(save);
    expect(await screen.findByText(SAID[lang])).toBeVisible();
    expect(screen.getByLabelText(t("payProofLog.titleLabel"))).toHaveValue(TYPED);
    expect(writes()).toEqual([]);
  });

  it("a request to invite a colleague", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const api = { submit: (request) => submitMemberRequest(client, request), listMine: async () => ({ items: [], hasMore: false }) };
    inLanguage(lang, <MemberRequestsPanel api={api} lang={lang} onNotice={vi.fn()} />);
    const form = within(screen.getByRole("form", { name: t("requests.suggest.title") }));
    fireEvent.change(form.getByLabelText(t("requests.suggest.name")), { target: { value: "Dana Wu" } });
    fireEvent.change(form.getByLabelText(t("requests.suggest.email")), { target: { value: "dana@example.com" } });
    fireEvent.click(form.getByRole("button", { name: t("requests.suggest.action") }));
    expect(await screen.findByText(SAID[lang])).toBeVisible();
    expect(form.getByLabelText(t("requests.suggest.email"))).toHaveValue("dana@example.com");
    expect(writes()).toEqual([]);
  });

  it("the choice of one's own report cards", async () => {
    const { client, sent } = clientFor(PERSONAS[0]);
    const onSavePreferences = vi.fn((config) => saveMyReportPreferences(client, config));
    inLanguage(lang, <NumbersView data={{ member: { id: `demo-reports-${lang}`, initials: "MG" }, rewards: { total: 0, ledger: [] }, metrics: { caseTypes: [] }, reportPreferences: { order: [], hidden: [], custom: [] } }} onSavePreferences={onSavePreferences} />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(t("reports.customize")) }));
    fireEvent.click((await screen.findAllByRole("button", { name: t("reports.hideCard") }))[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(SAID[lang]);
    expect(screen.queryByText(t("reports.saveFailed"))).toBeNull();
    expect(onSavePreferences).toHaveBeenCalledTimes(1);
    expect(sent.filter(([name]) => name === "save_my_report_preferences")).toEqual([]);
  });

  it("a Steward's contact details", async () => {
    const { client, writes } = clientFor(PERSONAS[1], { get_my_steward_contact_visibility: { shareEmail: false, sharePhone: false, contactEmail: null, contactPhone: null } });
    const api = { load: () => getMyStewardContactVisibility(client), save: (next) => setMyStewardContactVisibility(client, next) };
    inLanguage(lang, <SettingsView data={{ member: { id: "s1", fullName: "Dylan Kowalski", initials: "DK" }, roles: ["steward"], metrics: {}, cases: [], events: [], forms: [], product: { spaces: [] } }}
      onNavigate={vi.fn()} onProfile={vi.fn()} onAssistant={vi.fn()} lang={lang} onLanguage={vi.fn()} stewardContactApi={api} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: t("settings.stewardContactShareEmail") }));
    const email = screen.getByLabelText(t("settings.stewardContactEmail"));
    fireEvent.change(email, { target: { value: "me@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: t("settings.stewardContactSave") }));
    expect(await screen.findByText(SAID[lang])).toBeVisible();
    expect(email).toHaveValue("me@example.org");
    expect(writes()).toEqual([]);
  });

  it("a form with a remembered profile autofill still closes, and the record is forgotten", async () => {
    const { client, writes } = clientFor(PERSONAS[0], { get_my_form_autofill: { preference: "never", values: {} } });
    rememberPendingAutofill("f9", { worksite: "worksite" });
    expect(pendingAutofillRecord("f9")).not.toBeNull();
    inLanguage(lang, <FormsView onSaveDraft={vi.fn()} onSubmit={vi.fn()} formAutofillApi={createFormAutofillApi(client)}
      data={{ member: { id: `demo-autofill-${lang}`, initials: "MG" }, forms: [{ id: "f9", templateKey: "grievance", status: "draft", step: 0, answers: { summary: "Seeded" }, cosigners: [] }] }} />);
    fireEvent.click(screen.getByRole("button", { name: t("mforms.resumeDraft") }));
    await waitFor(() => expect(screen.getByDisplayValue("Seeded")).toBeVisible());
    fireEvent.click(screen.getByRole("button", { name: new RegExp(t("forms.close")) }));
    await waitFor(() => expect(screen.queryByRole("button", { name: new RegExp(t("forms.close")) })).toBeNull());
    expect(pendingAutofillRecord("f9")).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("a question and a reply", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const qa = createQaRpcAdapter(client);
    for (const sending of [qa.ask({ title: "Visitor title for all", body: "Visitor words for everybody" }), qa.officialReply({ questionId: "11111111-1111-4111-8111-111111111111", body: "Visitor words for everybody" })]) {
      const failure = await sending;
      expect(failure).toMatchObject({ ok: false, code: "practice" });
      expect(qaFailureText(lang, failure, t)).toBe(SAID[lang]);
    }
    expect(writes()).toEqual([]);
  });

  it("a personal reminder", async () => {
    const { client, writes } = clientFor(PERSONAS[0], { list_personal_reminders: { items: [], nextCursor: null } });
    inLanguage(lang, <RemindersWithClock client={client} placed={false} />);
    const title = await screen.findByLabelText(t("personalReminders.what"));
    fireEvent.change(title, { target: { value: TYPED } });
    fireEvent.change(document.querySelector("input[type=datetime-local]"), { target: { value: "2036-01-02T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: t("personalReminders.add") }));
    expect(await screen.findByText(SAID[lang])).toBeVisible();
    expect(title).toHaveValue(TYPED);
    expect(writes()).toEqual([]);
  });

  it("a message reminder: opening its message still works, changing it is practice", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const row = { id, kind: "private_message", sourceId: "m1", remindAt: "2026-12-01T12:00:00Z", status: "delivered", available: true, href: "/m/messages?message=m1", title: "Shift swap" };
    const { client, sent } = clientFor(PERSONAS[0], {
      list_connected_workflow_reminders: { items: [row], nextCursor: null },
      act_on_connected_workflow_reminder: { available: true, href: row.href, reminder: row },
    });
    const onNavigate = vi.fn();
    inLanguage(lang, <ConnectedReminders api={createConnectedWorkflowApi(client)} scopeKey="demo" onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(await screen.findByRole("button", { name: t("connectedWorkflows.reminders.source") }));
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(row.href, expect.anything()));
    const actions = () => sent.filter(([name]) => name === "act_on_connected_workflow_reminder").map(([, body]) => JSON.parse(body).p_action);
    expect(actions()).toEqual(["open"]);
    fireEvent.click(screen.getByRole("button", { name: t("connectedWorkflows.reminders.complete") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(SAID[lang]);
    expect(actions()).toEqual(["open"]);
  });

  it("a reminder from a record's Actions: the panel and the chosen time stay", async () => {
    const { client, writes } = clientFor(PERSONAS[0], { get_connected_workflow_context: { available: true, canRemind: true, href: "/m/tasks?task=task-1" } });
    inLanguage(lang, <ConnectedRecordActions reference={{ kind: "task", id: "11111111-1111-4111-8111-111111111111" }} api={createConnectedWorkflowApi(client)} />);
    fireEvent.click(screen.getByRole("button", { name: t("connectedWorkflows.actions.actions") }));
    fireEvent.click(await screen.findByRole("button", { name: t("connectedWorkflows.actions.remind") }));
    fireEvent.click(await screen.findByRole("button", { name: t("inbox.remindPicker.tomorrow") }));
    const chosen = document.querySelector("input[type=datetime-local]").value;
    fireEvent.click(screen.getByRole("button", { name: t("inbox.remindPicker.confirm") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(SAID[lang]);
    expect(document.querySelector("input[type=datetime-local]")).toHaveValue(chosen);
    expect(writes()).toEqual([]);
  });

  it("a reminder from a mention", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const hit = { postId: "p1", threadId: "t1", spaceId: "s1", threadTitle: "Holdover rest", spaceName: "Night shift", body: "Can you check?", authorName: "Bo", createdAt: "2026-10-30T12:00:00Z", reason: "mention" };
    inLanguage(lang, <MentionSearchPanel t={t} lang={lang} api={{ searchMentions: async () => [hit] }} onOpenPost={vi.fn()} onRemind={async () => { throw new MemberApiError("Message action", (await client.rpc("create_member_message_reminder", {})).error); }} />);
    fireEvent.click(await screen.findByRole("button", { name: t("channelControls.remindFromMention", { title: hit.threadTitle }) }));
    fireEvent.click(screen.getByRole("button", { name: t("inbox.remindPicker.tomorrow") }));
    fireEvent.click(screen.getByRole("button", { name: t("inbox.remindPicker.confirm") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(SAID[lang]);
    expect(writes()).toEqual([]);
  });

  it("a suggested poll question: the words and the options stay", async () => {
    const { client, writes } = clientFor(PERSONAS[0]);
    const submit = async (body) => { throw new MemberApiError("Weekly question", (await client.rpc("submit_weekly_poll_question", { p_body: body })).error); };
    inLanguage(lang, <VoiceView weeklyQuestions={[]} onSubmitWeeklyQuestion={submit} />);
    const draft = document.getElementById("weekly-question-draft");
    fireEvent.change(draft, { target: { value: "Which shift needs more people?" } });
    const options = [...document.querySelectorAll(".bevoice-weekly__options input")];
    options.forEach((input, index) => fireEvent.change(input, { target: { value: `Option ${index + 1}` } }));
    fireEvent.submit(draft.closest("form"));
    expect(await screen.findByRole("alert")).toHaveTextContent(SAID[lang]);
    expect(draft).toHaveValue("Which shift needs more people?");
    expect(options[0]).toHaveValue("Option 1");
    expect(writes()).toEqual([]);
  });

  it("deciding a suggested poll question", async () => {
    const { client, writes } = clientFor(PERSONAS[1], {
      get_staff_engagement_snapshot: { surveys: [], livePolls: [], pulsePrompts: [], channels: [], members: [], presence: { online: 0 }, delivery: {} },
      get_weekly_question_selection_workspace: { policy: {}, items: [{ id: "w1", body: "Which issue?", options: ["Safety", "Pay"], editorialState: "submitted", weekStart: "2026-08-17", score: 3 }] },
    });
    const onNotice = vi.fn();
    inLanguage(lang, <StaffEngagement client={client} onNotice={onNotice} organizationSnapshot={false} />);
    fireEvent.click(await screen.findByRole("button", { name: t("engagement.reserve") }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(SAID[lang]));
    expect(writes()).toEqual([]);
  });
});
