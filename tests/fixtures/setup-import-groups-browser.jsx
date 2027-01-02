import React from "react";
import { createRoot } from "react-dom/client";
import { SetupReviewPage } from "../../src/features/orgSetup/SetupReviewPage.jsx";
import { LanguageProvider } from "../../src/lib/LanguageContext.jsx";
import "../../src/lib/i18n/allLanguages.js";
import "../../src/styles.css";
import "../../src/sg-tokens.css";
import "../../src/fern-theme.css";
import "../../src/views/adminButtons.css";
import "../../src/views/fern-admin-tools.css";

// Fictional records only: no request leaves this page.
const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "es" ? "es" : "en";
const theme = query.get("theme") || "union-ground";
document.documentElement.lang = lang;
const row = (key, kind, name, parentKey = null) => ({ key, kind, name, parentKey, asOf: "2026-08-01" });
const profile = { found: true, organization: { key: "olms-900000001", name: "Fictional Workers" }, subunits: [
  row("t-north", "region", "Fictional North region"), row("t-harbor", "district", "Harbor district", "t-north"), row("t-river", "chapter", "Riverbend", "t-harbor"),
  row("t-fleet", "department", "Fleet", "t-river"), row("t-pier", "chapter", "Pier", "t-harbor"), row("t-lake", "chapter", "Lakeside", "t-north")] };
const answers = {
  "cat:t-pier": { action: "move", reason: "new_place", from: "", effects: { gainsCount: 2, losesCount: 0, settings: [], loses: [], gains: [{ name: "Avery Example", role: "coordinator" }, { name: "Blair Example", role: "vp" }] } },
  "cat:t-lake": { action: "keep", reason: "placed_by_admin", yours: { place: "My own region" } },
  ...(query.get("refused") === "1" ? { "cat:t-fleet": { action: "refused", reason: "same_as_unit" } } : {}),
};
const places = { "cat:t-harbor": "Fictional North region", "cat:t-river": "Fictional North region / Harbor district", "cat:t-pier": "Fictional North region / Harbor district", "cat:t-fleet": "Fictional North region / Harbor district / Riverbend", "cat:t-lake": "Fictional North region" };
const api = { getOrganizationCatalogPlacement: async () => null, importOrganizationStructure: async (hat, body, dry) => {
  const rows = body.groups.items.map((item, index) => ({ index, key: item.groupKey, kind: item.kind, action: "create", reason: "new", place: places[item.groupKey] ?? "", ...answers[item.groupKey] }));
  const refused = rows.filter(item => item.action === "refused").map(item => ({ path: `groups.items[${item.index}]`, code: "group_same_as_unit" }));
  return { dryRun: dry, committed: !dry && refused.length === 0, errors: refused, counts: {}, groups: { rows, seen: "0".repeat(32), unchanged: false, keptNodes: [] } };
} };
const catalog = { rpc: async name => ({ error: null, data: name === "get_union_catalog_status" ? { available: true, releaseLabel: "20260924-01", dataAsOf: "2026-09-24", counts: {} }
  : name === "search_union_catalog" ? { rows: [{ key: "olms-900000001", name: "Fictional Workers" }] } : profile }) };
createRoot(document.getElementById("root")).render(<LanguageProvider lang={lang}><main className="sg-app" data-workspace-theme={theme === "fern" ? "fern" : "union-ground"} data-reward-palette={theme !== "fern" && theme !== "union-ground" ? theme : undefined} style={{ colorScheme: "light", maxWidth: 960, margin: "0 auto", padding: 16 }}><section className="xus-plane"><SetupReviewPage api={api} catalogClient={catalog} data={{ member: { organizationId: "a1b2c3d4-0000-4000-8000-000000000001", fullName: "Avery Example" } }} organization={{ chapters: [{ id: "a", name: "Pier" }, { id: "b", name: "Lakeside" }] }} /></section></main></LanguageProvider>);
