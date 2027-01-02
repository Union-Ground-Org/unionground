// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
// tests/setup.js registers Spanish only for DOM files; this node file reads it.
import "../src/lib/i18n/allLanguages.js";
import { createDemoCampaignApi } from "./fixtures/retired-pre-bot/src/lib/demoCampaigns.js";
import { messageActionFailureKey } from "../src/features/messaging/messageActionFailure.js";
import { t as translate } from "../src/lib/i18n.js";
import { rpcErrorKeyStrict, rpcErrorTextStrict, rpcRefusalKey, TRANSLATED_RPC_TOKENS } from "../src/lib/rpcErrorText.js";
import { MemberApiError } from "../src/lib/memberApi.js";

afterEach(() => {
  // An assertion throw skips any restore later in the test, and the next
  // case would inherit the fake clock or a stubbed global.
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("shared demo RPC refusal copy", () => {
  const refusal = {
    code: "42501",
    details: null,
    hint: "shared-demo-practice-only",
    message: "messaging writes are practice only for shared demo accounts",
  };
  const fallbackKey = "inbox.actionNotConfirmed";
  const renderers = {
    rpcErrorTextStrict: (t, error) => rpcErrorTextStrict(t, error, t(fallbackKey)),
    rpcErrorKeyStrict: (t, error) => t(rpcErrorKeyStrict(error, fallbackKey)),
    rpcRefusalKey: (t, error) => t(rpcRefusalKey(error, fallbackKey)),
    messageActionFailureKey: (t, error) => t(messageActionFailureKey(error, fallbackKey)),
  };

  it.each([
    ["en", "Practice only. The demo did not keep this."],
    ["es", "Solo para practicar. La demostración no guardó esto."],
  ])("renders the exact refusal in %s from every formatter", (lang, expected) => {
    const t = (key) => translate(lang, key);
    const wrapped = new MemberApiError("Send message", refusal);
    for (const [name, render] of Object.entries(renderers)) {
      expect(render(t, refusal), name).toBe(expected);
      expect(render(t, wrapped), name).toBe(expected);
    }
    const ordinary = { code: "42501", message: "message unavailable" };
    expect(renderers.rpcErrorTextStrict(t, ordinary)).toBe(t(fallbackKey));
    expect(renderers.rpcErrorKeyStrict(t, ordinary)).toBe(t(fallbackKey));
    expect(renderers.rpcRefusalKey(t, ordinary)).toBe(t("rpcError.notPermitted"));
    expect(renderers.messageActionFailureKey(t, ordinary)).toBe(t("inbox.sourceUnavailable"));
  });
});

describe("integrated library behavior coverage", () => {
  it("runs the complete demo campaign lifecycle for inserts and updates", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-13T12:00:00Z"));
    const api = createDemoCampaignApi();
    const initial = await api.load();
    expect(initial.campaigns).toHaveLength(1);
    initial.campaigns[0].titleEn = "mutated outside";
    expect((await api.load()).campaigns[0].titleEn).not.toBe("mutated outside");

    const fields = {
      kind: "survey", scope: "union", titleEn: "Pulse", titleEs: "Pulso",
      bodyEn: "Body", bodyEs: "Cuerpo", closesAt: null, quorumTarget: null,
      options: [{ labelEn: "Yes", labelEs: "Sí" }],
    };
    const created = await api.saveDraft(fields);
    expect(created).toMatchObject({ kind: "survey", state: "draft" });
    let row = (await api.load()).campaigns.find((campaign) => campaign.id === created.id);
    expect(row).toMatchObject({ chapterId: null, active: false });
    expect(row.options[0]).toMatchObject({ orderIndex: 1 });

    await api.saveDraft({ ...fields, id: created.id, titleEn: "Updated", scope: "chapter" });
    row = (await api.load()).campaigns.find((campaign) => campaign.id === created.id);
    expect(row).toMatchObject({ titleEn: "Updated", chapterId: "wor" });
    await api.publish("survey", created.id);
    expect((await api.load()).campaigns.find((campaign) => campaign.id === created.id))
      .toMatchObject({ state: "open", active: true });
    await api.close("survey", created.id);
    expect((await api.load()).campaigns.find((campaign) => campaign.id === created.id))
      .toMatchObject({ state: "closed", active: false });
  });

  it("maps only allowlisted RPC details and preserves safe fallbacks", () => {
    const t = vi.fn((key) => `translated:${key}`);
    expect(TRANSLATED_RPC_TOKENS.has("scan_code_used")).toBe(true);
    expect(rpcRefusalKey({ details: "unknown", message: "raw message" }, "fallback")).toBe("fallback");
    expect(rpcRefusalKey(new MemberApiError("Profile", {
      message: "TimeoutError: Request timed out",
    }), "fallback")).toBe("error.requestTimedOut");
    expect(rpcErrorTextStrict(t, { details: " scan_code_used ", message: "raw" }, "catalogue"))
      .toBe("translated:rpcError.scan_code_used");
    expect(rpcErrorTextStrict(t, { details: "unknown", message: "safe message" }, "catalogue"))
      .toBe("catalogue");
    expect(rpcErrorTextStrict(t, new MemberApiError("Update coordinator case", {
      message: "deadline may only be extended",
    }), "catalogue")).toBe("catalogue");
    expect(rpcErrorTextStrict(t, { name: "TimeoutError", message: "Request timed out" }, "catalogue"))
      .toBe("translated:error.requestTimedOut");
  });

  it("never returns driver text from rpcErrorTextStrict", () => {
    const t = vi.fn((key) => `translated:${key}`);
    expect(rpcErrorTextStrict(t, { details: " scan_code_used ", message: "raw" }, "fallback copy"))
      .toBe("translated:rpcError.scan_code_used");
    expect(rpcErrorTextStrict(t, {
      details: "unknown",
      message: 'new row violates row-level security policy for table "chapter_spaces"',
    }, "fallback copy")).toBe("fallback copy");
    expect(rpcErrorTextStrict(t, { name: "TimeoutError", message: "Request timed out" }, "fallback copy"))
      .toBe("translated:error.requestTimedOut");
    expect(rpcErrorTextStrict(t, {}, "fallback copy")).toBe("fallback copy");
    expect(rpcErrorTextStrict(t, {}, "")).toBe("");
    expect(rpcErrorTextStrict(t, {})).toBe("");
  });

  // BUG-UG-WEB-EVENT-CHECKIN-REFUSALS-ENGLISH-ONLY-20261003.
  it("translates the event check-in refusal tokens in English and Spanish", async () => {
    const { t } = await import("../src/lib/i18n.js");
    for (const token of ["checkin_not_open", "checkin_code_invalid"]) {
      expect(TRANSLATED_RPC_TOKENS.has(token)).toBe(true);
      for (const lang of ["en", "es"]) {
        const text = t(lang, rpcRefusalKey({ details: token, message: "Check in: raw server text" }, "fallback"));
        expect(text).toBe(t(lang, `rpcError.${token}`));
        expect(text).not.toContain("raw server text");
        expect(text).not.toContain("rpcError.");
      }
    }
    expect(t("es", "rpcError.checkin_not_open")).toMatch(/^El registro está abierto/);
  });
});

  it("explains frozen shared-demo account settings in both languages", () => {
    const error = { code: "42501", hint: "shared-demo-account", message: "shared demo account access cannot be changed" };
    const wrapped = new MemberApiError("Update sign-in policy", error);
    const expected = {
      en: "This shared demo account keeps its roles and sign-in settings fixed, so nothing changed.",
      es: "Esta cuenta compartida de la demostración mantiene fijos sus roles y la configuración de acceso, así que no se cambió nada.",
    };
    for (const lang of ["en", "es"]) {
      const tr = (key) => translate(lang, key);
      expect(tr(rpcRefusalKey(error, "fallback"))).toBe(expected[lang]);
      expect(tr(rpcRefusalKey(wrapped, "fallback"))).toBe(expected[lang]);
      expect(rpcRefusalKey(error, "fallback")).toBe("rpcError.sharedDemoAccountFrozen");
      expect(rpcRefusalKey(wrapped, "fallback")).toBe("rpcError.sharedDemoAccountFrozen");
    }
  });
