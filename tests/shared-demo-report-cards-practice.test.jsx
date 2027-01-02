import { createClient } from "@supabase/supabase-js";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { saveMyReportPreferences } from "../src/lib/memberApi.js";
import { samplePersonas } from "../src/lib/sampleBackend.js";
import { sharedDemoFetch } from "../src/lib/sharedDemoFetch.js";
import { NumbersView } from "../src/views/NumbersView.jsx";
const SAID = { en: "Practice only. The demo did not keep this.", es: "Solo para practicar. La demostración no guardó esto." };
const token = (email) => `h.${btoa(JSON.stringify({ email, sub: "u1" })).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}.s`;
function setup({ email, lang, alt, status = 200, answer = {} , id }) {
  const sent = [];
  const network = vi.fn(async (input, init) => { sent.push([String(input).split("/rpc/")[1], String(init?.body)]); return new Response(JSON.stringify(answer), { status, headers: { "Content-Type": "application/json" } }); });
  const client = createClient("https://demo.example.org", "publishable", { accessToken: async () => token(email), global: { fetch: sharedDemoFetch(network) } });
  const save = vi.fn((config) => saveMyReportPreferences(client, config));
  const data = { member: { id, initials: "MG" }, metrics: { tasksDone: 3 }, workload: { entries: [] }, reportPreferences: { order: [], hidden: [], custom: [] } };
  render(<LanguageProvider lang={lang}><NumbersView alt={alt} data={data} onSavePreferences={save} /></LanguageProvider>);
  return { sent, save, t: (k, v) => translate(lang, k, v) };
}
afterEach(() => window.localStorage.clear());
const demo = samplePersonas().map((p) => p.email);
describe.each(["en", "es"])("%s", (lang) => describe.each([false, true])("alt=%s", (alt) => {
  const esc = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  it.each(["a.member@example.org", "someone@loadtest.example.com"])("ordinary %s: saved once, no alert", async (email) => {
    const x = setup({ email, lang, alt, id: `o-${lang}-${alt}-${email}` });
    fireEvent.click(screen.getByRole("button", { name: esc(x.t("reports.customize")) }));
    fireEvent.click(screen.getAllByRole("button", { name: x.t("reports.hideCard") })[0]);
    await waitFor(() => expect(x.sent.map(([n]) => n)).toEqual(["save_my_report_preferences"]));
    await x.save.mock.results[0].value;
    expect(screen.queryByRole("alert")).toBeNull(); expect(document.body.textContent).not.toContain(SAID[lang]);
  });
  it.each([[500, { code: "XX000", message: "x" }], [403, { code: "42501", message: "x", hint: null }], [504, {}]])("ordinary refused %s: the old words", async (status, answer) => {
    const x = setup({ email: "a.member@example.org", lang, alt, status, answer, id: `f-${lang}-${alt}-${status}` });
    fireEvent.click(screen.getByRole("button", { name: esc(x.t("reports.customize")) }));
    fireEvent.click(screen.getAllByRole("button", { name: x.t("reports.hideCard") })[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(x.t("reports.saveFailed"));
  });
  it("demo, in Customize: told", async () => {
    const x = setup({ email: demo[0], lang, alt, id: `d-${lang}-${alt}` });
    fireEvent.click(screen.getByRole("button", { name: esc(x.t("reports.customize")) }));
    fireEvent.click(screen.getAllByRole("button", { name: x.t("reports.hideCard") })[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(SAID[lang]); expect(x.sent).toEqual([]);
  });
  it("demo, Add chart without Customize: told", async () => {
    const x = setup({ email: demo[0], lang, alt, id: `c-${lang}-${alt}` });
    fireEvent.click(screen.getByRole("button", { name: esc(x.t("reports.addChart")) }));
    await waitFor(() => expect(x.save).toHaveBeenCalledTimes(1)); expect(x.sent).toEqual([]);
    expect(await screen.findByRole("alert")).toHaveTextContent(SAID[lang]);
  });
}));
