// Tooling ledger 1268 (a), audit finding U04-R2-57: two Admin page names
// ("Account and data controls", "Operational data retention") wrapped onto two
// lines in the rail. The pages take shorter names, in English and Spanish, and
// keep one name in the rail, the heading and the tab (#9527,
// tests/destination-names-agree.test.jsx; tests/page-title-printed-once).
import { render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { adminStrings as englishAdmin } from "../src/lib/i18n/locales/en/admin.js";
import { adminStrings as spanishAdmin } from "../src/lib/i18n/locales/es/admin.js";
import { STAFF_PLANES } from "../src/lib/staffPlanes.js";

beforeEach(() => { globalThis.ResizeObserver = class { observe() {} disconnect() {} }; });
afterEach(() => { delete globalThis.ResizeObserver; });

function adminRail(lang) {
  const { container } = render(<LanguageProvider lang={lang}>
    <DesktopRail active="admin" activeHat="admin" demo memberId={null} staffPlanes={STAFF_PLANES} workspaceTheme="union-ground" onSwitchHat={() => {}} onAsk={() => {}} onNavigate={() => {}} renderMode="desktop" />
  </LanguageProvider>);
  return within(container.querySelector(".desktop-rail__items"));
}

describe("the Admin rail's two long page names (ledger 1268 a)", () => {
  it.each([
    ["en", ["Account and data", "Data retention"], ["Account and data controls", "Operational data retention"]],
    ["es", ["Cuentas y datos", "Retención de datos"], ["Controles de cuentas y datos", "Retención operativa de datos"]],
  ])("names them shorter (%s)", (lang, short, long) => {
    const rail = adminRail(lang);
    for (const name of short) expect(rail.getByRole("link", { name })).toBeInTheDocument();
    for (const name of long) expect(rail.queryByRole("link", { name })).toBeNull();
  });

  it("keeps each name within one rail line in both languages", () => {
    for (const table of [englishAdmin, spanishAdmin]) {
      for (const key of ["admin.command.lifecycleTitle", "admin.retention.title"]) {
        expect(table[key].length, key).toBeLessThanOrEqual(20);
      }
    }
  });
});
