// BUG-UNIONGROUND-WEB-ADMIN-AUDIT-RAW-CODES-AND-CUT-SENTENCE-20261002: the
// admin audit trail printed raw action codes (grant_chapter_membership) and
// "System granted Admin to" with the person missing. Every code the database
// allows must read as a sentence in English and Spanish, with the exact code
// still available on the row.
import { readdirSync, readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdminView, auditText, auditUnnamedRewardKey } from "../src/views/AdminView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// The latest migration that (re)defines member_admin_audit_action_check is
// the vocabulary the audit table accepts today.
function auditActionCodes() {
  const dir = "supabase/migrations";
  const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
  let definition = null;
  for (const name of files) {
    const sql = readFileSync(`${dir}/${name}`, "utf8");
    const at = sql.lastIndexOf("add constraint member_admin_audit_action_check");
    if (at >= 0) definition = sql.slice(at, sql.indexOf(";", at));
  }
  return [...definition.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
}

function translator(lang) {
  return (key, vars = {}) => {
    const template = catalogue[lang][key];
    if (template === undefined) throw new Error(`missing ${lang} key ${key}`);
    return template.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? `{${name}}`));
  };
}

const DETAIL = {
  role: "admin",
  chapterId: "ma-dcf",
  title: "Member meeting",
  item: "Chapter mug",
  to: "fulfilled",
  factorsRemoved: 1,
  requireStaffMfa: true,
  enabled: true,
  hourlyLimit: 12,
  status: "verified",
  kind: "ballot",
  wrongAttempts: 5,
};

const codes = auditActionCodes();

describe("admin audit vocabulary", () => {
  it.each([["en", "campaign chair", "Campaign chair"], ["es", "Presidencia de una campaña", "Presidencia de campaña"]])("labels chapter grants and preserves organization/unknown scope in %s", (lang, chapterLabel, organizationLabel) => {
    const t = translator(lang);
    for (const action of ["grant_role", "revoke_role"]) {
      const row = (detail) => ({ action, actorName: "Fictional Admin", targetName: "Fictional Member", detail: { role: "vp", ...detail } });
      expect(auditText(row({ chapterId: "fictional-main" }), t)).toContain(chapterLabel);
      for (const detail of [{}, { organizationId: "fictional-org" }, { chapterId: "fictional-main", organizationId: "fictional-org" }, { chapterId: "fictional-main", scope: "organization" }]) {
        expect(auditText(row(detail), t)).toContain(organizationLabel);
        expect(auditText(row(detail), t)).not.toContain(chapterLabel);
      }
    }
  });
  it("reads the constraint's full vocabulary", () => {
    expect(codes).toContain("grant_role");
    expect(codes).toContain("grant_chapter_membership");
    expect(codes).toContain("revoke_chapter_membership");
    expect(codes.length).toBeGreaterThanOrEqual(28);
  });

  it.each(["en", "es"])("gives every allowed action code a %s sentence, never the code or a dangling word", (lang) => {
    const t = translator(lang);
    const generic = t("admin.actionOther", { actor: "Alex Rivera" });
    for (const action of codes) {
      for (const targetName of ["Jordan Bell", null]) {
        const text = auditText({ action, actorName: "Alex Rivera", targetName, detail: DETAIL }, t);
        expect(text, `${lang} ${action}`).not.toContain(action);
        expect(text, `${lang} ${action}`).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
        expect(text, `${lang} ${action}`).not.toMatch(/\{\w+\}/);
        expect(text, `${lang} ${action}`).not.toMatch(/\s(to|from|a|de|para)$/);
        // A code that falls to the generic sentence has no label of its own.
        expect(text, `${lang} ${action} has no sentence of its own`).not.toBe(generic);
      }
    }
  });

  // BUG-UNIONGROUND-STAFF-DESK-COPY-READS-LIKE-A-PROTOTYPE-20261106: an
  // unknown chapter read "Alex Rivera created chapter a chapter".
  it.each([
    ["en", "create_chapter", "Alex Rivera created a campaign", "Alex Rivera created campaign North County Transit Workers"],
    ["en", "update_chapter", "Alex Rivera updated a campaign", "Alex Rivera updated campaign North County Transit Workers"],
    ["es", "create_chapter", "Alex Rivera creó una campaña", "Alex Rivera creó la campaña North County Transit Workers"],
    ["es", "update_chapter", "Alex Rivera actualizó una campaña", "Alex Rivera actualizó la campaña North County Transit Workers"],
  ])("%s %s never repeats the word chapter when the chapter is unknown", (lang, action, unnamed, named) => {
    const chapterName = (id) => ({ "ma-dcf": "North County Transit Workers" })[id];
    expect(auditText({ action, actorName: "Alex Rivera", targetName: null, detail: {} }, translator(lang), chapterName)).toBe(unnamed);
    expect(auditText({ action, actorName: "Alex Rivera", targetName: null, detail: { chapterId: "ma-dcf" } }, translator(lang), chapterName)).toBe(named);
  });

  it("names the chapter, in English and Spanish, for chapter membership changes", () => {
    const chapterName = (id) => ({ "ma-dcf": "North County Transit Workers" })[id];
    const row = (action) => ({ action, actorName: "Alex Rivera", targetName: "Jordan Bell", detail: { chapterId: "ma-dcf" } });
    expect(auditText(row("grant_chapter_membership"), translator("en"), chapterName)).toBe("Alex Rivera added Jordan Bell to North County Transit Workers");
    expect(auditText(row("revoke_chapter_membership"), translator("en"), chapterName)).toBe("Alex Rivera removed Jordan Bell from North County Transit Workers");
    expect(auditText(row("grant_chapter_membership"), translator("es"), chapterName)).toBe("Alex Rivera agregó a Jordan Bell a North County Transit Workers");
    expect(auditText(row("revoke_chapter_membership"), translator("es"), chapterName)).toBe("Alex Rivera quitó a Jordan Bell de North County Transit Workers");
  });

  it("completes a grant whose person was removed, and starts a sentence with a capital", () => {
    const grant = { action: "grant_role", actorName: "System", targetName: null, detail: { role: "admin" } };
    expect(auditText(grant, translator("en"))).toBe("System granted Admin to a removed account");
    expect(auditText(grant, translator("es"))).toBe("System otorgó Administrador/a a una cuenta eliminada");
    const claim = { action: "claim_reward", actorName: "System", targetName: null, detail: { item: "chapter-mug" } };
    expect(auditText(claim, translator("en"), undefined, () => "Chapter mug")).toBe("A removed account claimed the reward Chapter mug");
  });

  // BUG-UNIONGROUND-RECENT-ADMIN-ACTIVITY-OMITS-ORGANIZATION-ROLE-GRANTS-20261112
  // (#8534): get_admin_audit merges organization-wide grants from the ledger
  // as grant_role and revoke_role rows with scope organization.
  it("reads an organization-wide grant and revoke from the ledger with the role's own name", () => {
    const row = (action, role) => ({ action, actorName: "Alex Rivera", targetName: "Jordan Bell", detail: { role, scope: "organization", organizationId: "c0000000-0000-4000-8000-000000000001" } });
    expect(auditText(row("grant_role", "steward"), translator("en"))).toBe("Alex Rivera granted Committee to Jordan Bell");
    expect(auditText(row("revoke_role", "steward"), translator("en"))).toBe("Alex Rivera removed Committee from Jordan Bell");
    // An organization-wide vp grant is never shown as the chapter role. Since
    // #14826 and #14854 both are titled Presidente/a, so the chapter one is
    // told apart by its scope (admin.auditChapterPresident).
    expect(auditText(row("grant_role", "vp"), translator("es"))).toBe("Alex Rivera otorgó Presidencia de campaña a Jordan Bell");
    expect(auditText(row("grant_role", "vp"), translator("es"))).not.toContain(translator("es")("admin.auditChapterPresident"));
  });

  it("reads an unknown future code as a generic change", () => {
    const row = { action: "rotate_signing_key", actorName: "Alex Rivera", targetName: null, detail: {} };
    expect(auditText(row, translator("en"))).toBe("Alex Rivera made an admin change");
    expect(auditText(row, translator("es"))).toBe("Alex Rivera hizo un cambio administrativo");
  });
});

describe("admin audit trail rows", () => {
  function renderTrail(lang, audit) {
    const seed = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    seed.audit = audit.map((row, index) => ({ id: `audit-${index}`, actorName: "System", createdLabel: "Sep 29", detail: {}, ...row }));
    render(<LanguageProvider lang={lang}>
      <AdminView
        data={{ member: { initials: "AR", chapterName: "Harborview Care United", organizationRoles: ["admin"] } }}
        api={{ loadDesk: vi.fn().mockResolvedValue(seed) }}
        onNotice={vi.fn()}
      />
    </LanguageProvider>);
  }

  it.each([
    ["en", "Recent admin activity", "Jul 19, 2026, 10:05 PM EDT", "Jan 19, 2026, 9:05 PM EST", "Time unavailable"],
    ["es", "Actividad administrativa reciente", "19 jul 2026, 10:05 p. m. EDT", "19 ene 2026, 9:05 p. m. EST", "Hora no disponible"],
  ])("shows the time and zone on recent admin activity in %s", async (lang, title, summer, winter, unavailable) => {
    renderTrail(lang, [
      { action: "grant_role", createdAt: "2026-07-20T02:05:47.000Z", createdLabel: "Jul 20, 2026" },
      { action: "grant_role", createdAt: "2026-01-20T02:05:47.000Z", createdLabel: "Jan 20, 2026" },
      { action: "grant_role", createdAt: null, createdLabel: "" },
      { action: "grant_role", createdAt: "invalid", createdLabel: "" },
    ]);
    const card = (await screen.findByRole("heading", { name: title })).closest("article");
    expect(within(card).getByText(summer)).toBeInTheDocument();
    expect(within(card).getByText(winter)).toBeInTheDocument();
    expect(within(card).getAllByText(unavailable)).toHaveLength(2);
    expect(within(card).queryByText("Jul 20, 2026")).toBeNull();
  });

  // #9529 unit 3: a reward the page cannot name reads "a reward"; its key is
  // under a closed Technical details control on that row only, reachable by
  // keyboard and screen reader, and the title keeps the action code alone.
  it.each([
    ["en", "Recent admin activity", "System moved Patricia Coleman's reward to delivered", "Technical details", "Reward key: travel-mug", "Action code: fulfill_reward"],
    ["es", catalogue.es["admin.auditTitle"], "System marcó la recompensa de Patricia Coleman como entregada", "Detalles técnicos", "Clave de la recompensa: travel-mug", "Código de acción: fulfill_reward"],
  ])("puts an unnamed reward's key under Technical details in %s", async (lang, title, sentence, summary, keyLine, codeTitle) => {
    renderTrail(lang, [
      { action: "fulfill_reward", targetName: "Patricia Coleman", detail: { item: "travel-mug", to: "delivered" } },
      { action: "grant_role", targetName: "Jordan Bell", detail: { role: "admin" } },
    ]);
    const card = (await screen.findByRole("heading", { name: title })).closest("article");
    const text = within(card).getByText(sentence);
    expect(text).toHaveAttribute("title", codeTitle);
    expect(text.textContent).not.toMatch(/travel-mug|no longer offered|ya no se ofrece/);
    const summaryEl = within(card).getByText(summary);
    expect(summaryEl.tagName).toBe("SUMMARY");
    expect(summaryEl).toHaveAccessibleName(`${summary} ${lang === "es" ? "de" : "for"} ${sentence}`);
    const details = summaryEl.closest("details");
    expect(details).not.toHaveAttribute("open");
    expect(within(details).getByText(keyLine)).toBeInTheDocument();
    expect(details.closest(".xus-arow")).toBe(text.closest(".xus-arow"));
    expect(card.querySelectorAll("details")).toHaveLength(1);
  });

  it("shows every allowed code as a sentence through the pager", async () => {
    renderTrail("en", codes.map((action) => ({ action, targetName: "Jordan Bell", detail: DETAIL })));
    const card = (await screen.findByRole("heading", { name: "Recent admin activity" })).closest("article");
    let more;
    while ((more = within(card).queryByRole("button", { name: /Show more/ }))) fireEvent.click(more);
    const rows = [...card.querySelectorAll(".xus-atext")];
    expect(rows.map((row) => row.getAttribute("data-audit-action"))).toEqual(codes);
    for (const row of rows) expect(row.textContent).not.toBe(row.getAttribute("data-audit-action"));
  });

  it.each([
    ["en", "Recent admin activity", ["System granted Admin to a removed account", "System added Jordan Bell to North County Transit Workers", "System removed Jordan Bell from Lakeside Library Workers"], "Action code: grant_chapter_membership"],
    ["es", catalogue.es["admin.auditTitle"], ["System otorgó Administrador/a a una cuenta eliminada", "System agregó a Jordan Bell a North County Transit Workers", "System quitó a Jordan Bell de Lakeside Library Workers"], "Código de acción: grant_chapter_membership"],
  ])("renders %s sentences with the exact code kept on the row", async (lang, title, sentences, codeTitle) => {
    renderTrail(lang, [
      { action: "grant_role", targetName: null, detail: { role: "admin" } },
      { action: "grant_chapter_membership", targetName: "Jordan Bell", detail: { chapterId: "ma-dcf" } },
      { action: "revoke_chapter_membership", targetName: "Jordan Bell", detail: { chapterId: "ma-dmh" } },
    ]);
    const card = (await screen.findByRole("heading", { name: title })).closest("article");
    for (const sentence of sentences) expect(within(card).getByText(sentence)).toBeInTheDocument();
    for (const code of ["grant_role", "grant_chapter_membership", "revoke_chapter_membership"]) {
      expect(within(card).queryByText(code)).toBeNull();
    }
    const row = within(card).getByText(sentences[1]);
    expect(row).toHaveAttribute("data-audit-action", "grant_chapter_membership");
    expect(row).toHaveAttribute("title", codeTitle);
  });
});

// Branch coverage for the audit phrase's fallbacks: a row with no detail, no
// actor and no chapter still reads as a sentence, and each two-sided verb reads
// both ways.
describe("auditText fallbacks and two-sided verbs", () => {
  const t = translator("en");
  const row = (action, detail, extra = {}) => ({ action, detail, actorName: "Alex Rivera", targetName: "Dee Whitcombe", ...extra });

  it.each([
    ["reset_mfa", undefined],
    ["fulfill_reward", undefined],
    ["set_compass_ai_role_limit", { role: "not-a-role" }],
    ["event_checkin_lockout", undefined],
    ["grant_role", { role: "admin" }],
  ])("reads %s with nothing but the action", (action, detail) => {
    const text = auditText(row(action, detail, { actorName: "", targetName: "" }), t);
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it("reads each two-sided verb both ways", () => {
    const on = auditText(row("set_staff_mfa_policy", { requireStaffMfa: true }), t);
    const off = auditText(row("set_staff_mfa_policy", { requireStaffMfa: false }), t);
    expect(on).not.toBe(off);
    expect(auditText(row("set_compass_ai_enabled", { enabled: true }), t)).not.toBe(auditText(row("set_compass_ai_enabled", { enabled: false }), t));
    expect(auditText(row("set_chapter_display_title", { title: "Local 12" }), t)).not.toBe(auditText(row("set_chapter_display_title", {}), t));
  });

  it("names the chapter by id when the lookup has no name, and says the chapter is unknown when there is none", () => {
    expect(auditText(row("create_chapter", { chapterId: "ma-x" }), t, () => "")).toContain("ma-x");
    expect(auditText(row("create_chapter", {}), t)).toContain(catalogue.en["admin.auditUnknownChapter"]);
  });
});

// #9529 unit 3: a reward is named by its name, not its slug, and the step it
// moved to is a word in the reader's language.
describe("reward audit rows name the reward", () => {
  const rewardName = (key) => ({ "travel-mug": { en: "Union travel mug", es: "Taza de viaje del sindicato" } })[key];
  const row = { action: "fulfill_reward", detail: { item: "travel-mug", to: "delivered" }, actorName: "Stacy Paquette", targetName: "Patricia Coleman" };

  it("says the reward's name and the new step in English and Spanish", () => {
    expect(auditText(row, translator("en"), undefined, (key) => rewardName(key)?.en)).toBe(
      "Stacy Paquette moved Patricia Coleman's reward Union travel mug to delivered",
    );
    expect(auditText(row, translator("es"), undefined, (key) => rewardName(key)?.es)).toBe(
      "Stacy Paquette marcó la recompensa Taza de viaje del sindicato de Patricia Coleman como entregada",
    );
    expect(auditText({ ...row, detail: { item: "travel-mug", to: "shipped" } }, translator("es"), undefined, (key) => rewardName(key)?.es))
      .toContain("como enviada");
    for (const action of ["claim_reward", "grant_reward", "revoke_reward"]) {
      const text = auditText({ ...row, action }, translator("en"), undefined, (key) => rewardName(key)?.en);
      expect(text, action).toContain("Union travel mug");
      expect(text, action).not.toContain("travel-mug");
    }
  });

  // Whatever the catalogue holds, a reward that cannot be named reads as "a
  // reward" and no row ever claims it is no longer offered.
  it("names an unknown reward as a reward and claims nothing about it", () => {
    const cases = [
      ["claim_reward", "Patricia Coleman claimed a reward", "Patricia Coleman reclamó una recompensa"],
      ["grant_reward", "Stacy Paquette granted a reward to Patricia Coleman", "Stacy Paquette otorgó una recompensa a Patricia Coleman"],
      ["revoke_reward", "Stacy Paquette revoked a reward from Patricia Coleman", "Stacy Paquette le revocó una recompensa a Patricia Coleman"],
      ["fulfill_reward", "Stacy Paquette moved Patricia Coleman's reward to delivered", "Stacy Paquette marcó la recompensa de Patricia Coleman como entregada"],
    ];
    const otherReward = (key) => (key === "union-hoodie" ? "Union hoodie" : "");
    for (const [action, en, es] of cases) {
      expect(auditText({ ...row, action }, translator("en")), action).toBe(en);
      expect(auditText({ ...row, action }, translator("es")), action).toBe(es);
      expect(auditText({ ...row, action }, translator("en"), undefined, otherReward), action).toBe(en);
      expect(auditText({ ...row, action }, translator("es"), undefined, otherReward), action).toBe(es);
    }
    for (const lang of ["en", "es"]) {
      const auditKeys = Object.keys(catalogue[lang]).filter((key) => /^admin\.(audit|action)/.test(key));
      expect(auditKeys.length).toBeGreaterThan(40);
      expect(auditKeys.filter((key) => /no longer offered|ya no se ofrece/.test(catalogue[lang][key]))).toEqual([]);
    }
  });

  it("keeps the key for Technical details only when the sentence could not name the reward", () => {
    expect(auditUnnamedRewardKey(row)).toBe("travel-mug");
    expect(auditUnnamedRewardKey(row, (key) => rewardName(key)?.en)).toBe("");
    expect(auditUnnamedRewardKey({ action: "grant_role", detail: { item: "travel-mug" } })).toBe("");
    expect(auditUnnamedRewardKey({ action: "claim_reward", detail: {} })).toBe("");
  });
});

describe("setting audit rows name every catalogued setting (#9529)", () => {
  it.each([
    ["features.notifications.steward_deadline_reminders", "Committee member deadline reminders", "Recordatorios de plazos para miembros del comité"],
    ["limits.notifications.steward_deadline_reminder_days", "Committee member deadline warning window (days)", "Ventana de aviso de plazos para miembros del comité (días)"],
    ["features.automation.welcome_sequence_auto", "Send welcome steps automatically", "Enviar pasos de bienvenida automáticamente"],
    ["features.automation.first_signin_welcome_email", "Welcome email on first sign-in", "Correo de bienvenida al primer inicio de sesión"],
    ["features.engagement_voice.organization_rewards", "Per-organization contributions", "Contribuciones por organización"],
  ])("names %s in English and Spanish instead of printing the raw setting key", (key, enLabel, esLabel) => {
    const row = { action: "organization_setting_updated", actorName: "Alex Rivera", targetName: null, detail: { item: key } };
    const enText = auditText(row, translator("en"));
    const esText = auditText(row, translator("es"));
    expect(enText).toContain(enLabel);
    expect(enText).not.toContain(key);
    expect(esText).toContain(esLabel);
    expect(esText).not.toContain(key);
  });
});

// #14800: a case type added, retired or restored is audited as a setting keyed
// case_types.<action>; the feed says what happened to a type, never the raw key.
describe("case type rows read as a case type change (#14800)", () => {
  it.each([
    ["case_types.add", "Alex Rivera added an issue type", "Alex Rivera agregó un tipo de asunto"],
    ["case_types.retire", "Alex Rivera retired an issue type", "Alex Rivera retiró un tipo de asunto"],
    ["case_types.restore", "Alex Rivera restored an issue type", "Alex Rivera restauró un tipo de asunto"],
  ])("%s in English and Spanish", (item, en, es) => {
    const row = { action: "organization_setting_updated", actorName: "Alex Rivera", targetName: null, detail: { item, label: null } };
    for (const [lang, text] of [["en", en], ["es", es]]) {
      const shown = auditText(row, translator(lang));
      expect(shown).toBe(text);
      expect(shown).not.toContain("case_types");
    }
  });

  // Since migration 20261218235000 the row carries the type's names, in the reader's language.
  const workload = { key: "Workplace log", labelEn: "Workload and hours", labelEs: "Carga y horas", fromLabelEn: null, fromLabelEs: null };
  it.each([
    ["case_types.add", workload, "Alex Rivera added the issue type “Workload and hours”", "Alex Rivera agregó el tipo de asunto «Carga y horas»"],
    ["case_types.retire", workload, "Alex Rivera retired the issue type “Workload and hours”", "Alex Rivera retiró el tipo de asunto «Carga y horas»"],
    ["case_types.restore", workload, "Alex Rivera restored the issue type “Workload and hours”", "Alex Rivera restauró el tipo de asunto «Carga y horas»"],
    ["case_types.relabel", { ...workload, fromLabelEn: "Workplace log", fromLabelEs: "Registro del centro de trabajo" },
      "Alex Rivera renamed the issue type “Workplace log” to “Workload and hours”", "Alex Rivera cambió el nombre del tipo de asunto «Registro del centro de trabajo» a «Carga y horas»"],
    ["case_types.relabel", { key: "Workplace log" }, "Alex Rivera renamed an issue type", "Alex Rivera cambió el nombre de un tipo de asunto"],
    // #14953: only the Spanish name changed, so English readers see the Spanish change, never "X to X".
    ["case_types.relabel", { key: "Pay", labelEn: "Pay", labelEs: "Salario y pagos", fromLabelEn: "Pay", fromLabelEs: "Salario" },
      "Alex Rivera renamed the issue type “Salario” to “Salario y pagos”", "Alex Rivera cambió el nombre del tipo de asunto «Salario» a «Salario y pagos»"],
    ["case_types.relabel", { key: "Pay", labelEn: "Pay", labelEs: "Salario", fromLabelEn: "Pay", fromLabelEs: "Salario" },
      "Alex Rivera renamed an issue type", "Alex Rivera cambió el nombre de un tipo de asunto"],
  ])("%s names the type when the row carries its names (%#)", (item, caseType, en, es) => {
    const row = { action: "organization_setting_updated", actorName: "Alex Rivera", targetName: null, detail: { item, label: null, caseType } };
    for (const [lang, text] of [["en", en], ["es", es]]) {
      const shown = auditText(row, Object.assign(translator(lang), { lang }));
      expect(shown).toBe(text);
      expect(shown).not.toContain("case_types");
    }
  });
});

// #12754, tooling ledger 1448: a catalog reward's price change is audited as
// the organization setting `rewards.price.<reward key>`. The activity line
// reads as a price change, never the raw setting key; the reward's key stays
// under Technical details.
describe("reward price audit rows read as a price change (ledger 1448)", () => {
  it.each([
    ["organization_setting_updated", "Alex Rivera changed the points price of a catalog reward", "Alex Rivera cambió el precio en puntos de una recompensa del catálogo"],
    ["organization_setting_reset", "Alex Rivera stopped offering a catalog reward for points", "Alex Rivera dejó de ofrecer por puntos una recompensa del catálogo"],
  ])("%s in English and Spanish", (action, en, es) => {
    const row = { action, actorName: "Alex Rivera", targetName: null, detail: { item: "rewards.price.golden-mark", label: null } };
    for (const [lang, text] of [["en", en], ["es", es]]) {
      const shown = auditText(row, translator(lang));
      expect(shown).toBe(text);
      expect(shown).not.toContain("rewards.price");
    }
    expect(auditUnnamedRewardKey(row)).toBe("golden-mark");
  });
  // #13644: a tier reward's price, audited as `rewards.tier_price.<key>`.
  it.each([
    ["organization_setting_updated", "Alex Rivera changed the points price of a tier reward", "Alex Rivera cambió el precio en puntos de una recompensa de nivel"],
    ["organization_setting_reset", "Alex Rivera stopped pricing a tier reward in points", "Alex Rivera quitó el precio en puntos de una recompensa de nivel"],
  ])("tier reward %s in English and Spanish", (action, en, es) => {
    const row = { action, actorName: "Alex Rivera", targetName: null, detail: { item: "rewards.tier_price.minutes-name", label: null } };
    for (const [lang, text] of [["en", en], ["es", es]]) {
      const shown = auditText(row, translator(lang));
      expect(shown).toBe(text);
      expect(shown).not.toContain("tier_price");
    }
    expect(auditUnnamedRewardKey(row)).toBe("minutes-name");
  });
  it("leaves other setting rows and their technical details as they were", () => {
    const row = { action: "organization_setting_updated", actorName: "Alex Rivera", targetName: null, detail: { item: "features.engagement_voice.organization_rewards" } };
    expect(auditText(row, translator("en"))).toContain("Per-organization contributions");
    expect(auditUnnamedRewardKey(row)).toBe("");
  });
});
