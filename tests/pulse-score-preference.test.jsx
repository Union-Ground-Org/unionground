import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PulseScorePrivacySetting } from "../src/components/PulseScorePrivacySetting.jsx";
import { createPulseScorePreferenceApi } from "../src/lib/pulseScorePreference.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SettingsView } from "../src/views/SettingsView.jsx";

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const show = (api, lang = "en") => render(<LanguageProvider lang={lang}><PulseScorePrivacySetting api={api} /></LanguageProvider>);

describe("score sharing preference", () => {
  it("is offered in website Settings and makes no read in a restricted session", async () => {
    const api = { load: vi.fn().mockResolvedValue(false), save: vi.fn() };
    const props = { data: { member: { id: "a", fullName: "Proof Member" }, roles: [], metrics: {}, cases: [], events: [], forms: [], product: { spaces: [] } }, pulseScorePreferenceApi: api, lang: "en", onNavigate: vi.fn(), onProfile: vi.fn(), onAssistant: vi.fn(), onLanguage: vi.fn() };
    const view = render(<SettingsView {...props} sessionRestricted />);
    expect(api.load).not.toHaveBeenCalled();
    expect(screen.queryByRole("switch", { name: "Share my score with my committee members" })).toBeNull();
    view.rerender(<SettingsView {...props} sessionRestricted={false} />);
    expect(await screen.findByRole("switch", { name: "Share my score with my committee members" })).not.toBeChecked();
  });
  it("loads the saved opt-out and confirms a write before changing the switch", async () => {
    const held = deferred();
    const api = { load: vi.fn().mockResolvedValue(false), save: vi.fn(() => held.promise) };
    show(api);
    const toggle = await screen.findByRole("switch");
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(api.save).toHaveBeenCalledWith(true);
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAttribute("aria-busy", "true");
    fireEvent.click(toggle);
    expect(api.save).toHaveBeenCalledTimes(1);
    await act(async () => { held.resolve(true); });
    expect(toggle).toBeChecked();
    expect(await screen.findByRole("status")).toHaveTextContent("Choice saved");
  });

  it("offers retry after a load failure without inventing a saved consent value", async () => {
    const api = { load: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(false), save: vi.fn() };
    show(api);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry score preference" }));
    expect(await screen.findByRole("switch")).not.toBeChecked();
  });

  it("keeps the verified value after a failed save and re-reads an ambiguous result", async () => {
    const api = { load: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false), save: vi.fn().mockRejectedValue(new Error("lost response")) };
    show(api);
    fireEvent.click(await screen.findByRole("switch"));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm");
    expect(screen.getByRole("switch")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Retry score preference" }));
    expect(await screen.findByRole("switch")).not.toBeChecked();
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it("does not apply the former account's late read or save", async () => {
    const oldRead = deferred(), oldSave = deferred();
    const old = { load: () => oldRead.promise, save: () => oldSave.promise };
    const next = { load: vi.fn().mockResolvedValue(false), save: vi.fn() };
    const view = show(old);
    view.rerender(<LanguageProvider lang="en"><PulseScorePrivacySetting api={next} /></LanguageProvider>);
    expect(await screen.findByRole("switch")).not.toBeChecked();
    await act(async () => { oldRead.resolve(true); });
    expect(screen.getByRole("switch")).not.toBeChecked();
    view.rerender(<LanguageProvider lang="en"><PulseScorePrivacySetting api={{ load: async () => true, save: old.save }} /></LanguageProvider>);
    await act(async () => {});
    fireEvent.click(screen.getByRole("switch"));
    view.rerender(<LanguageProvider lang="en"><PulseScorePrivacySetting api={next} /></LanguageProvider>);
    await act(async () => { oldSave.resolve(true); });
    expect(await screen.findByRole("switch")).not.toBeChecked();
  });

  it.each(["en", "es"])("explains the chapter audience and case-driven Urgent in %s", async lang => {
    show({ load: async () => true, save: vi.fn() }, lang);
    expect(await screen.findByRole("switch", { name: lang === "en" ? "Share my score with my committee members" : "Compartir mi puntuación con el comité" })).toBeChecked();
    expect(screen.getByText(lang === "en" ? /25 or fewer active workers/ : /25 trabajadores activos o menos/)).toBeVisible();
    expect(screen.getByText(lang === "en" ? /comes from the issue, not your score/ : /proviene del asunto, no de tu puntuación/)).toBeVisible();
  });
  it("labels a demo choice as practice and falls back to English for an unsupported language", async () => {
    show({ practice: true, load: async () => false, save: async next => next }, "fr");
    fireEvent.click(await screen.findByRole("switch", { name: "Share my score with my committee members" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Practice choice only");
  });
  it("refuses a malformed read and a save whose readback disagrees", async () => {
    const view = show({ load: async () => "true", save: vi.fn() });
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    view.rerender(<PulseScorePrivacySetting api={{ load: async () => true, save: async () => true }} />);
    fireEvent.click(await screen.findByRole("switch"));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm");
  });
});

describe("own-member score preference API", () => {
  function client(results) {
    const single = vi.fn(async () => results.shift());
    const eq = vi.fn(() => ({ single }));
    const select = vi.fn(() => ({ eq }));
    return { from: vi.fn(() => ({ select })), rpc: vi.fn().mockResolvedValue({ error: null }), select, eq };
  }
  it("uses the same self-scoped update and verified readback as phones", async () => {
    const db = client([{ data: { pulse_score_visible: false } }, { data: { pulse_score_visible: true } }]);
    const api = createPulseScorePreferenceApi(db, "member-a");
    await expect(api.load()).resolves.toBe(false);
    await expect(api.save(true)).resolves.toBe(true);
    expect(db.from).toHaveBeenCalledWith("member_profiles");
    expect(db.select).toHaveBeenCalledWith("pulse_score_visible");
    expect(db.eq).toHaveBeenCalledWith("id", "member-a");
    expect(db.rpc).toHaveBeenCalledWith("update_my_member_profile", { p_expected_user_id: "member-a", p_fields: { pulse_score_visible: true } });
  });
  it("rejects missing or mismatched saved values, and backend errors", async () => {
    await expect(createPulseScorePreferenceApi(client([{ data: {} }]), "a").load()).rejects.toThrow();
    await expect(createPulseScorePreferenceApi(client([{ data: { pulse_score_visible: false } }]), "a").save(true)).rejects.toThrow();
    await expect(createPulseScorePreferenceApi(client([{ error: new Error("offline") }]), "a").load()).rejects.toThrow("offline");
    const db = client([]); db.rpc.mockResolvedValue({ error: new Error("refused") });
    await expect(createPulseScorePreferenceApi(db, "a").save(false)).rejects.toThrow("refused");
  });
});
