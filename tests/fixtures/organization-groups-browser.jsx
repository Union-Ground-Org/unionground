import React from "react";
import { createRoot } from "react-dom/client";
import { GroupManagementCard } from "../../src/features/orgSetup/GroupManagementCard.jsx";
import { StewardGroupDirectory } from "../../src/features/chapterAccess/StewardGroupDirectory.jsx";
import "../../src/features/chapterAccess/chapterAccess.css";
import { LanguageProvider } from "../../src/lib/LanguageContext.jsx";
import "../../src/lib/i18n/allLanguages.js";
import "../../src/styles.css";
import "../../src/sg-tokens.css";
import "../../src/fern-theme.css";
import "../../src/views/adminButtons.css";
import "../../src/views/fern-admin-tools.css";

const query = new URLSearchParams(location.search);
const lang = query.get("lang") === "es" ? "es" : "en";
document.documentElement.lang = lang;
const theme = query.get("theme") || "union-ground";
const root = { id: "root", name: "Fictional organization / Organización ficticia", kind: "union" };
const chapter = { id: "chapter", name: "Transportation / Transporte", kind: "chapter" };
const unit = { id: "unit", name: "Garage / Garaje", kind: "worksite" };
const added = [];
const api = {
  read: async parent => ({ items: parent === "root" ? [chapter] : parent === "chapter" ? [unit] : parent === "unit" ? added : [root], hasMore: false, canAdd: ["chapter", "unit"].includes(parent) }),
  create: async draft => { added.push({ id: draft.id, name: draft.name, kind: draft.kind }); return { id: draft.id }; },
};
// #9491: the same card on a server that knows regions, for the move check and who covers a region.
const place = (id, name, kind, level, chapterId = null) => ({ id, name, kind, level, chapterId });
const regions = [place("north", "North region / Región norte", "Region", "above"), place("south", "South region / Región sur", "Region", "above")];
const tree = { top: [...regions, place("g-lake", "Lakeview", "chapter", "chapter", "lake"), place("g-mill", "Millbrook", "chapter", "chapter", "mill")], north: [place("g-gate", "Northgate", "chapter", "chapter", "gate")], south: [], "g-mill": [place("g-depot", "Depot", "unit", "unit")], "g-depot": [place("g-fleet", "Fleet / Flota", "department", "inside")] };
// #9491: the people of a department, and the settings a region's chapters start from.
const crew = [["ana", "Ana Ruiz", ["Night crew", "Volunteers"]], ["ben", "Benjamin Ortiz-Castellanos", []], ["cleo", "Cleo Park", []]];
const inFleet = new Set(["ana"]);
const people = {
  read: async (groupId, { find = null } = {}) => {
    const listed = crew.filter(([id, name]) => find ? name.toLowerCase().includes(find.toLowerCase()) : inFleet.has(id));
    return { people: listed.map(([userId, name, also]) => ({ userId, name, here: inFleet.has(userId), sameName: false, also })), total: listed.length, hasMore: false, within: { name: "Depot", unit: true },
      moveTo: [{ id: "night", path: "Fleet / Flota / Night crew" }, { id: "shop", path: "Workshop" }] };
  },
  set: async ({ userId, to = null }) => { if (to === "g-fleet") inFleet.add(userId); else inFleet.delete(userId); return { userId, changed: true }; },
};
const choices = { forms: ["grievance", "overtime"], templates: ["call"], workload: [{ key: "calls", label: "Calls", visible: true }, { key: "visits", label: "Home visits", visible: true }] };
let regionDefaults = { templates: ["call"] };
const officers = [{ userId: "sam", name: "Sam Osei", role: "coordinator", chapters: ["Northgate"], groups: ["north"] }, { userId: "mei", name: "Mei Tran", role: "vp", chapters: ["Lakeview"], groups: [] }];
const arranged = {
  selfId: "me",
  read: async parent => ({ items: parent ? tree[parent] ?? [] : [place("top", "Fictional union", "union", "top")], hasMore: false, canAdd: Boolean(parent?.startsWith("g-")), canArrange: ["top", "north", "south"].includes(parent) }),
  create: async draft => { tree[draft.parentId].push(place(draft.id, draft.name, draft.kind, "above")); return draft; },
  arrangement: async () => ({ groups: regions.map(row => ({ ...row, path: row.name })), officers: officers.map(row => ({ ...row })) }),
  previewMove: async ({ chapterId, groupId }) => ({ chapterId, to: groupId, moves: true, seen: "seen", gains: [{ userId: "ana", name: "Ana Ruiz", role: "steward" }, { userId: "sam", name: "Sam Osei", role: "coordinator" }, { userId: "lee", name: "Lee Park", role: "regional_rep" }], gainsCount: 3, loses: [], losesCount: 0,
    settings: ["forms", "templates"], settingsReleased: true, timeZone: "America/New_York", timeZoneAfter: "America/Chicago", noticesGained: 1, noticesLost: 0 }),
  moveChapter: async ({ chapterId, groupId }) => { const row = tree.top.find(item => item.chapterId === chapterId); tree.top = tree.top.filter(item => item !== row); tree[groupId].push(row); return { chapterId, changed: true }; },
  people,
  settings: async () => ({ released: true, defaults: regionDefaults, organization: choices, inherited: choices, inheritedFrom: { workload: "National / Nacional" },
    formChoices: [{ key: "grievance", labelEn: "Grievance form", labelEs: "Formulario de queja" }, { key: "overtime", labelEn: "Overtime record", labelEs: "Registro de horas extra" }], templateChoices: [{ key: "call", labelEn: "Call a member", labelEs: "Llamar a un miembro" }] }),
  saveSettings: async ({ defaults }) => { regionDefaults = defaults; return { defaults }; },
  setOfficer: async ({ userId, groupId, enabled }) => { const row = officers.find(item => item.userId === userId); row.groups = enabled ? [...row.groups, groupId] : row.groups.filter(id => id !== groupId); return { changed: true }; },
};
createRoot(document.getElementById("root")).render(<LanguageProvider lang={lang}><main className="sg-app" data-workspace-theme={theme === "fern" ? "fern" : "union-ground"} data-reward-palette={theme !== "fern" && theme !== "union-ground" ? theme : undefined} style={{ colorScheme: "light", maxWidth: 960, margin: "0 auto", padding: 16 }}><section className="xus-plane">{query.has("directory") ? <StewardGroupDirectory people={people} loadPage={async parent => ({ items: parent ? [] : [{ id: "g-fleet", parentId: null, name: "Fleet / Flota", kind: "department" }], hasMore: false })} />
  : <GroupManagementCard api={query.has("regions") ? arranged : api} />}</section></main></LanguageProvider>);
