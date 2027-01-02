// #15385: the Admin desk and the chapter access, office, budget and finance
// panels say what each blocked button waits for, in both languages.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { t } from "../src/lib/i18n.js";
import { chapterAccessCatalogue } from "../src/lib/i18n/chapterAccess.js";
import { chapterBudgetCatalogue } from "../src/lib/i18n/chapterBudget.js";
import { chapterFinanceCatalogue } from "../src/lib/i18n/chapterFinance.js";
import { blockedWithoutReason } from "../scripts/lib/blocked-control-scan.mjs";

const PANELS = [
  "src/views/AdminView.jsx",
  "src/features/chapterAccess/ChapterAccessPanel.jsx",
  "src/features/chapterAccess/ChapterOfficePanel.jsx",
  "src/features/chapterAccess/UnitSettingsPanel.jsx",
  "src/components/ChapterBudgetPanel.jsx",
  "src/features/finance/ChapterFinancePanel.jsx",
];

const ADMIN_KEYS = [
  "admin.compassAttestNeedsEvidence", "admin.compassAttestNeedsExpiry", "admin.compassAttestNeedsConfirmations",
  "admin.compassRevokeNeedsReason", "admin.recoveryNeedsAddress", "admin.recoveryNeedsVerified",
  "admin.grantAlreadyHeld", "admin.grantNeedsUnit", "admin.mfaMembersSelfFirst", "admin.mfaMembersUnavailable",

  "admin.governanceNeedsOutcome", "admin.governanceNeedsResponse",
];
const CATALOGUE_KEYS = [
  [chapterAccessCatalogue, ["access.firstPage", "access.lastPage", "access.assignUnitNeedsUnit", "access.noMembersToChange", "unitSettings.upFirst", "unitSettings.inherited"]],
  [chapterBudgetCatalogue, ["budget.firstPage", "budget.lastPage", "budget.editorOpen", "budget.assignNoChange", "budget.lastLine", "budget.lineLimit"]],
  [chapterFinanceCatalogue, ["finance.firstPage", "finance.lastPage", "finance.saveNeedsBudget"]],
];

describe("Admin desk and chapter administration blocked buttons", () => {
  it.each(PANELS)("%s has no button that can be blocked without a stated reason", (path) => {
    expect(blockedWithoutReason(readFileSync(path, "utf8"), path)).toEqual([]);
  });

  const pairs = [
    ...ADMIN_KEYS.map((key) => [key, t("en", key), t("es", key)]),
    ...CATALOGUE_KEYS.flatMap(([catalogue, keys]) => keys.map((key) => [key, catalogue.en[key], catalogue.es[key]])),
  ];
  it.each(pairs)("%s is a full sentence in English and Spanish", (key, english, spanish) => {
    expect(english).toMatch(/\.$/);
    expect(spanish).toMatch(/\.$/);
    expect(english).not.toBe(key);
    expect(spanish).not.toBe(key);
    expect(spanish).not.toBe(english);
  });

  it("states the budget line cap the server enforces", () => {
    const newest = readdirSync("supabase/migrations").sort()
      .filter((name) => /create or replace function public\.save_chapter_budget\(/i.test(readFileSync(`supabase/migrations/${name}`, "utf8"))).at(-1);
    expect(readFileSync(`supabase/migrations/${newest}`, "utf8")).toMatch(/jsonb_array_length\(p_items\) not between 1 and 100\b/);
    expect(readFileSync("src/components/ChapterBudgetPanel.jsx", "utf8")).toMatch(/const MAX_BUDGET_LINES = 100;/);
  });
});
