// #15410, area 1: the casework desks say what each blocked button waits for,
// in both languages.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { t } from "../src/lib/i18n.js";
import { blockedWithoutReason } from "../scripts/lib/blocked-control-scan.mjs";

const SCREENS = [
  "src/components/AdminWorkloadCategories.jsx",
  "src/components/CaseBulkActions.jsx",
  "src/components/CaseworkOperationsPanel.jsx",
  "src/components/StewardAppointmentsPanel.jsx",
  "src/views/CoordinatorView.jsx",
  "src/views/StewardView.jsx",
];

const KEYS = [
  "admin.workloadCategories.fixNames", "admin.workloadCategories.noChanges", "caseBulk.exportNothing", "appt.noteLoading", "appt.pickTimeFirst", "steward.returnNeedsNote",
];

describe("casework desk blocked buttons", () => {
  it.each(SCREENS)("%s has no button that can be blocked without a stated reason", (path) => {
    expect(blockedWithoutReason(readFileSync(path, "utf8"), path)).toEqual([]);
  });

  it.each(KEYS)("%s is a full sentence in English and Spanish", (key) => {
    const english = t("en", key);
    const spanish = t("es", key);
    expect(english).toMatch(/\.$/);
    expect(spanish).toMatch(/\.$/);
    expect(english).not.toBe(key);
    expect(spanish).not.toBe(key);
    expect(spanish).not.toBe(english);
  });
});
