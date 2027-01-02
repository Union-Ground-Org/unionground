// One backed navigation contract for every staff hat. Route items open real
// screens; former dashboard sections have focused page URLs. Legacy section
// IDs remain compatibility targets, not instructions to stack every panel.
// Desktop and mobile use this same table so neither drops a destination.
import { workspaceBasePath } from "./staffPlanes.js";
import { prefersReducedMotion } from "./reducedMotion.js";

const tasks = { key: "tasks", viewKey: "tasks", labelKey: "staff.chapterWork", path: "/m/tasks", icon: "☑" };
const automations = { key: "automations", viewKey: "automations", labelKey: "workspace.automations", path: "/m/automations", icon: "⚙" };
// Organize is a shared chapter surface, but its authoring controls still read
// the explicitly selected hat in App. Listing it on every staff map preserves
// the backed staff workflow without leaking those controls into Member.
const organize = { key: "hub", viewKey: "hub", labelKey: "hub.title", path: "/m/organize/organize", icon: "⌂" };
// UB-EVT-06: the shared events desk. The admin plane keeps its in-plane
// admin-events section instead — the same card, already reachable there — so
// this row exists for the four hats that had no authoring entrance at all.
// Without it the desk is only reachable by typing the URL, which is not an
// authoring path any steward would ever find.
const eventsDesk = { key: "events-desk", viewKey: "eventsDesk", labelKey: "eventsDesk.navLabel", path: "/m/events-desk", icon: "📅" };
const campaigns = { key: "campaigns", viewKey: "campaigns", labelKey: "nav.campaigns", path: "/m/campaigns", icon: "C" };
const integrations = { key: "integrations", viewKey: "integrations", labelKey: "nav.integrations", path: "/m/integrations", icon: "🔌" };
const analytics = { key: "analytics", viewKey: "analytics", labelKey: "nav.analytics", path: "/m/analytics", icon: "📊" };
// This route reads the wearer's personal submissions. The desk workload
// sections still show their existing aggregate views.
const workloadHistory = { key: "workload-history", viewKey: "workload", labelKey: "nav.workload", path: "/m/workload/history", icon: "⏲" };
const organizationMap = { key: "organization-map", viewKey: "organizationMap", labelKey: "nav.organizationMap", path: "/m/organization-map", icon: "◎" };
const actions = { key: "actions", viewKey: "actions", labelKey: "nav.collectiveActions", path: "/m/actions", icon: "✊" };
const coordination = { key: "coordination", viewKey: "coordination", labelKey: "nav.coordination", path: "/m/coordination", icon: "◎" };
const memberSupport = { key: "member-support", viewKey: "memberSupport", labelKey: "nav.memberSupport", path: "/m/support", icon: "🤝" };
// The rail offers one Q&A queue; the Steward desk's older Q&A preview page
// (steward-qa, left out of the rail by visibleStaffNavigation) is the same
// queue, so this row is its current row there too.
const qaQueue = { key: "qa-queue", viewKey: "qaQueue", labelKey: "nav.qaQueue", path: "/m/qa-queue", icon: "❓", alsoCurrentFor: [{ viewKey: "steward", sectionId: "steward-qa" }] };
// Pay tools for the three hats that may publish the pay catalog. The
// publisher inside /m/pay is gated on the advisor/admin/vp write roles of the
// selected hat (payRolesForSelectedHat), so those hats need the route too;
// without this row the shell refused /m/pay to every hat that could write and
// only Member, which carries no write role, could open it
// (UX-UG-WEB-PAY-CATALOG-PUBLISHER-UNREACHABLE-WRITE-HATS-CANNOT-OPEN-M-PAY-20260921).
// The RPCs still recheck the organization role and MFA.
const pay = { key: "pay", viewKey: "pay", labelKey: "nav.pay", path: "/m/pay", icon: "💲" };
// Messages is one shared authorized inbox whose presentation changes with the
// explicitly selected staff hat. It stays out of Member when a staff hat is
// worn, and it never changes the loader or permission boundary.
const messages = { key: "messages", viewKey: "messages", labelKey: "nav.inbox", path: "/m/messages", icon: "💬" };
// BUG-UG-INVITATION-SUGGESTIONS-HIDDEN-FROM-ADMIN-DESK-20261102: the
// request notifications say "Approve or decline it under Requests", so the
// people who decide (admins and Presidents) reach that page by that name.
const requests = { key: "requests", viewKey: "settings", labelKey: "requests.title", path: "/m/settings/requests", icon: "📨" };

// One part of The record, the long chapter page under My union, opened at that
// part (RecordPartFocus). `keywords` are the words people search for, in both
// languages, because an officer may type either.
const officerRoles = { key: "record-roles", viewKey: "hub", labelKey: "staffnav.officerRoles", path: "/m/organize/record?part=roles", icon: "◦",
  keywords: ["role", "roles", "committee", "committees", "secretary", "treasurer", "rol", "comité", "comités", "secretario", "secretaria", "tesorero", "tesorera"] };
const chapterBudgets = { key: "record-budget", viewKey: "hub", labelKey: "staffnav.chapterBudgets", path: "/m/organize/record?part=budget", icon: "◦",
  keywords: ["budget", "budgets", "presupuesto", "presupuestos"] };
// Post a notice, an action in Messages (isCurrentRailRow never marks it).
const chapterNotices = { key: "chapter-notices", viewKey: "messages", labelKey: "notices.navLabel", path: "/m/messages?filter=announcement", icon: "📣",
  keywords: ["notice", "notices", "announcement", "aviso", "avisos", "anuncio"] };

const LEGACY_STAFF_ROLE_NAVIGATION = {
  steward: [
    { key: "steward", viewKey: "steward", labelKey: "nav.casework", path: "/m/steward", icon: "📁" },
    { key: "steward-caseload", viewKey: "steward", labelKey: "steward.caseloadTitle", path: "/m/steward", sectionId: "steward-caseload", icon: "⚖" },
    { key: "steward-requests", viewKey: "steward", labelKey: "steward.requestsTitle", path: "/m/steward", sectionId: "steward-requests", icon: "📨" },
    { key: "steward-appointments", viewKey: "steward", labelKey: "appt.deskTitle", path: "/m/steward", sectionId: "steward-appointments", icon: "📅" },
    { key: "steward-forms", viewKey: "steward", labelKey: "steward.formsTitle", path: "/m/steward", sectionId: "steward-forms", icon: "🖊" },
    { key: "steward-messages", viewKey: "steward", labelKey: "staffnav.stewardMessages", path: "/m/steward", sectionId: "steward-messages", icon: "💬" },
    { key: "steward-checkins", viewKey: "steward", labelKey: "steward.scanTitle", path: "/m/steward", sectionId: "steward-checkins", icon: "✓" },
    { key: "steward-broadcasts", viewKey: "steward", labelKey: "steward.broadcastsTitle", path: "/m/steward", sectionId: "steward-broadcasts", icon: "📣" },
    { key: "steward-qa", viewKey: "steward", labelKey: "staffnav.qaPreview", path: "/m/steward", sectionId: "steward-qa", icon: "❓" },
    messages,
    workloadHistory,
    organize,
    eventsDesk,
    campaigns,
    coordination,
    memberSupport,
    analytics,
    organizationMap,
    actions,
    qaQueue,
    automations,
    tasks,
  ],
  coordinator: [
    { key: "coordinator", viewKey: "coordinator", labelKey: "coordinator.title", path: "/m/coordinator", icon: "📋" },
    { key: "coordinator-cases", viewKey: "coordinator", labelKey: "coordinator.casesTitle", path: "/m/coordinator", sectionId: "coordinator-cases", icon: "📁" },
    { key: "coordinator-deadlines", viewKey: "coordinator", labelKey: "coordinator.deadlinesTitle", path: "/m/coordinator", sectionId: "coordinator-deadlines", icon: "⏰" },
    chapterNotices,
    messages,
    workloadHistory,
    organize,
    eventsDesk,
    campaigns,
    coordination,
    memberSupport,
    analytics,
    organizationMap,
    actions,
    qaQueue,
    automations,
    tasks,
  ],
  advisor: [
    { key: "advisor", viewKey: "advisor", labelKey: "advisor.title", path: "/m/advisor", icon: "🧭" },
    { key: "advisor-workload", viewKey: "advisor", labelKey: "advisor.workloadTitle", path: "/m/advisor", sectionId: "advisor-workload", icon: "⏲" },
    { key: "advisor-turnout", viewKey: "advisor", labelKey: "advisor.turnoutTitle", path: "/m/advisor", sectionId: "advisor-turnout", icon: "🗳" },
    { key: "advisor-risks", viewKey: "advisor", labelKey: "advisor.atRiskTitle", path: "/m/advisor", sectionId: "advisor-risks", icon: "⚠" },
    { key: "advisor-leadership", viewKey: "advisor", labelKey: "vp.rosterTitle", path: "/m/advisor", sectionId: "advisor-leadership", icon: "👥" },
    messages,
    workloadHistory,
    organize,
    eventsDesk,
    campaigns,
    coordination,
    memberSupport,
    analytics,
    organizationMap,
    actions,
    qaQueue,
    pay,
    automations,
    tasks,
  ],
  admin: [
    { key: "admin", viewKey: "admin", labelKey: "admin.title", path: "/m/admin", icon: "🛡" },
    { key: "admin-access", viewKey: "admin", labelKey: "admin.rolesTitle", path: "/m/admin", sectionId: "admin-access", icon: "👥" },
    { key: "admin-mfa", viewKey: "admin", labelKey: "admin.mfaTitle", path: "/m/admin", sectionId: "admin-mfa", icon: "🔐" },
    { key: "admin-events", viewKey: "admin", labelKey: "admin.eventsTitle", path: "/m/admin", sectionId: "admin-events", icon: "📅" },
    { key: "admin-form-templates", viewKey: "admin", labelKey: "admin.templates.title", path: "/m/admin", sectionId: "admin-form-templates", icon: "🧾" },
    { key: "admin-audit", viewKey: "admin", labelKey: "admin.auditTitle", path: "/m/admin", sectionId: "admin-audit", icon: "📋" },
    { key: "admin-organization-audit", viewKey: "admin", labelKey: "admin.organizationAuditTitle", path: "/m/admin", sectionId: "admin-organization-audit", icon: "📜" },
    { key: "admin-job-health", viewKey: "admin", labelKey: "admin.jobHealthTitle", path: "/m/admin", sectionId: "admin-job-health", icon: "⏱" },
    messages,
    requests,
    organize,
    campaigns,
    coordination,
    memberSupport,
    analytics,
    organizationMap,
    actions,
    qaQueue,
    integrations,
    pay,
    automations,
    tasks,
  ],
  vp: [
    { key: "vp", viewKey: "vp", labelKey: "vp.title", path: "/m/vp", icon: "🏛" },
    { key: "vp-trend", viewKey: "vp", labelKey: "vp.trendTitle", path: "/m/vp", sectionId: "vp-trend", icon: "📈" },
    { key: "vp-attention", viewKey: "vp", labelKey: "vp.attentionTitle", path: "/m/vp", sectionId: "vp-attention", icon: "⚖" },
    { key: "vp-leadership", viewKey: "vp", labelKey: "vp.rosterTitle", path: "/m/vp", sectionId: "vp-leadership", icon: "👥" },
    { key: "vp-priorities", viewKey: "vp", labelKey: "vp.prioritiesTitle", path: "/m/vp", sectionId: "vp-priorities", icon: "🎯" },
    { key: "vp-events", viewKey: "vp", labelKey: "vp.agendaTitle", path: "/m/vp", sectionId: "vp-events", icon: "📅" },
    messages,
    // Needs exec attention already draws the bell on this desk.
    { ...chapterNotices, iconKey: "vp-notices" },
    officerRoles,
    chapterBudgets,
    workloadHistory,
    requests,
    organize,
    eventsDesk,
    campaigns,
    coordination,
    memberSupport,
    analytics,
    organizationMap,
    actions,
    qaQueue,
    integrations,
    pay,
    automations,
    tasks,
  ],
};

const additionalPages = {
  admin: [
    ["member-directory", "admin.command.directoryTitle"],
    ["organization", "admin.command.organizationTitle"],
    ["chapter-handshake", "admin.chapterLifecycle.title"],
    ["handshake-documents", "admin.chapterLifecycle.documentsTitle"],
    ["chapter-memberships", "admin.chapterLifecycle.membershipTitle"],
    ["configuration", "admin.config.title"], ["labels", "admin.labels.title"],
    ["failed-logins", "admin.loginInbox.title"], ["lifecycle", "admin.command.lifecycleTitle"],
    ["invitations", "admin.inviteTitle"],
    // Its own page so the rail, the Site guide and /m/roster can name it; it
    // used to sit only at the foot of the invitation form, where no officer in
    // the Oct 29-30 run found it (REQ-UG-OFFICER-MEMBER-ROSTER-AND-EXPORT-20261030).
    ["roster-import", "roster.importTitle"],
    ["signin-recovery", "admin.recoveryTitle"],
    ["governance", "workspace.dataRights"], ["compass-governance", "workspace.compassGovernance"],
    ["evidence-operations", "workspace.evidence", "evidence/notes"],
    ["member-operations", "workspace.memberOperations", "member-operations/directory"],
    ["retention-engine", "admin.retention.title"],
    ["leadership-reviews", "admin.leadershipReviewsTitle"],
    ["appointments", "appt.deskTitle"],
    ["setup-review", "unions.setup.pageTitle"],
    // The platform operator's intake queue: everyone who asked Union Ground for
    // updates, an invite or to join (REQ-UG-INTAKE-QUEUE-PEOPLE-WAITING-ADMIN-PAGE-20261118).
    // The route refuses anyone without intake_review.
    ["people-waiting", "admin.peopleWaitingTitle"],
    // Organization-admin setup for Coordinator People lists:
    // stages, goals, archive window and metadata-only archive holds.
    ["people-lists", "admin.peopleListsTitle"],
  ],
  // The chapter's workplace issues, under Chapter.
  // The row shows only once the tracker's own read has answered
  // (organizationWorkspaceAccess.js, withoutUnconfirmedWorkplaceIssues).
  steward: [["email-intake", "workspace.emailIntake"], ["workload", "steward.workloadTitle"], ["casework-hub", "workspace.caseworkHub"], ["workplace-issues", "staffnav.workplaceIssues"]],
  coordinator: [["people", "coordinator.peopleTitle"], ["appointments", "appt.deskTitle"], ["macros", "coordinator.macrosTitle"], ["casework-hub", "workspace.caseworkHub"]],
  // "Roles in the local", under People.
  // "Invite people", under People.
  advisor: [["roles", "advisor.rolesTitle"], ["invite", "advisor.inviteTitle"], ["appointments", "appt.deskTitle"]],
  // REQ-UG-INVITE-RIGHTS-AND-ACCESS-REQUESTS-20261030: the
  // President's invitation card had no page of its own. The chapter's member
  // directory through the President's office.
  // The President shares chapter documents into an active handshake with
  // another chapter or office: the database admits every chapter staff grant
  // to share_chapter_handshake_document and to read the handshakes. Binding
  // and connection setup stay Admin pages (their RPCs admit admin only).
  vp: [["history", "vp.history"], ["invitations", "admin.inviteTitle"], ["member-directory", "admin.command.directoryTitle"], ["handshake-documents", "admin.chapterLifecycle.documentsTitle"], ["other-chapters", "staffnav.otherChapters"]],
};

// sectionId is retained only as a compatibility/rendering identity. Every
// entry now opens an independent page; it is never an anchor destination.
//
// Union Ground has no dues, contract articles, civic action, grievance
// procedure settings, reward economy or public union catalog, so no staff map
// lists them.

export const STAFF_ROLE_NAVIGATION = Object.fromEntries(
  Object.entries(LEGACY_STAFF_ROLE_NAVIGATION).map(([hat, entries]) => {
    const local = entries.filter((item) => item.viewKey === hat).map((item) => ({
      ...item,
      path: item.sectionId ? `${workspaceBasePath(hat)}/${item.sectionId.slice(hat.length + 1)}` : item.path,
    }));
    const extra = (additionalPages[hat] || []).map(([slug, labelKey, path = slug]) => ({
      key: `${hat}-${slug}`, sectionId: `${hat}-${slug}`, viewKey: hat,
      labelKey, path: `${workspaceBasePath(hat)}/${path}`, icon: "◦",
    }));
    return [hat, [...local, ...extra, ...entries.filter((item) => item.viewKey !== hat)]];
  }),
);

// Platform pages only serve direct-link notices in the demo. Guide governance
// changes platform-wide settings only an operator holds, and no demo account
// is one.
const DEMO_UNAVAILABLE_ADMIN_PAGES = new Set([
  "admin-compass-governance",
  "admin-people-waiting",
  // The demo has no Requests page: it would only land on Settings.
  "requests",
]);

export function visibleStaffNavigation(items, demoNavigation, { includeLegacyPages = false } = {}) {
  // The Steward preview is an older entry into the same officer queue.
  // Keep the focused desk page and its shortcuts, while offering one queue in
  // the top-level rail, feature menus and command palette.
  return items.filter((item) =>
    (includeLegacyPages || item.key !== "steward-qa")
    && (!demoNavigation || !DEMO_UNAVAILABLE_ADMIN_PAGES.has(item.key)),
  );
}

const WORKSPACE_ITEM_KEYS = new Set(["messages", "workload-history", "requests", "hub", "events-desk", "campaigns", "coordination", "member-support", "analytics", "organization-map", "actions", "qa-queue", "integrations", "pay", "automations", "tasks"]);

const STAFF_DESK_GROUP_LABEL = {
  steward: "shell.groupSteward",
  coordinator: "shell.groupCasework",
  advisor: "shell.groupField",
  admin: "shell.groupAdmin",
  vp: "shell.groupLeadership",
};

// The cross-plane destinations a staff plane links to — the same rows the rail
// groups under "shell.groupWorkspace". They carry no sectionId, so a plane's
// focused-page list deliberately excludes them; the plane overview still has to
// advertise them, because the rail is desktop-only and a top-level tool route
// (/m/campaigns, /m/coordination) has no parent to be discovered from other
// than its plane home.
export function staffWorkspaceDestinations(items = []) {
  return items.filter((item) => WORKSPACE_ITEM_KEYS.has(item.key));
}

// A desk's rail rows sit in a few
// groups named for the job, in this order. A key the desk does not list is
// skipped; a row no group names joins the last group, More, so nothing the
// desk lists ever leaves the rail. Only the grouping changes, never which
// rows a hat may see.
const STAFF_JOB_GROUPS = {
  steward: [
    ["today", "shell.jobToday", ["steward", "steward-requests", "steward-appointments", "messages", "tasks"]],
    ["cases", "shell.jobCases", ["steward-caseload", "steward-forms", "steward-email-intake", "steward-casework-hub"]],
    ["members", "shell.jobMembers", ["steward-messages", "steward-broadcasts", "steward-checkins", "qa-queue", "member-support"]],
    ["chapter", "shell.jobChapter", ["steward-workplace-issues", "events-desk", "campaigns", "actions", "steward-workload", "workload-history"]],
  ],
  coordinator: [
    ["queue", "shell.jobQueue", ["coordinator", "coordinator-people", "coordinator-deadlines", "coordinator-appointments", "tasks"]],
    ["cases", "shell.jobCases", ["coordinator-cases", "coordinator-casework-hub"]],
    ["set-up", "shell.jobSetUp", ["coordinator-macros"]],
    ["chapter", "shell.jobChapter", ["messages", "chapter-notices", "member-support", "qa-queue", "events-desk"]],
  ],
  vp: [
    ["overview", "shell.jobOverview", ["vp", "vp-attention", "vp-trend", "organization-map"]],
    ["people", "shell.jobPeople", ["vp-leadership", "record-roles", "vp-member-directory", "vp-invitations", "requests"]],
    ["chapter-life", "shell.jobChapterLife", ["vp-priorities", "vp-events", "vp-history", "actions", "hub", "qa-queue"]],
    ["run-chapter", "shell.jobRunChapter", ["messages", "chapter-notices", "record-budget", "vp-other-chapters", "vp-handshake-documents", "analytics", "integrations", "automations"]],
  ],
  advisor: [
    ["overview", "shell.jobOverview", ["advisor", "advisor-risks", "advisor-turnout", "advisor-workload", "analytics", "organization-map"]],
    ["people", "shell.jobPeople", ["advisor-roles", "advisor-invite", "advisor-leadership", "advisor-appointments", "member-support", "messages"]],
    ["chapter", "shell.jobChapter", ["events-desk", "campaigns", "actions", "pay"]],
  ],
  admin: [
    ["chapter-admin", "shell.jobChapterAdmin", ["admin", "admin-setup-review", "requests", "tasks", "messages"]],
    ["people-access", "shell.jobPeopleAccess", ["admin-access", "admin-member-directory", "admin-invitations", "admin-roster-import", "admin-signin-recovery", "admin-failed-logins", "admin-mfa", "admin-chapter-memberships", "admin-people-lists", "admin-people-waiting"]],
    ["content", "shell.jobContent", ["admin-form-templates", "admin-events", "admin-labels", "admin-appointments"]],
    ["organization", "shell.jobOrganization", ["admin-organization", "admin-chapter-handshake", "admin-handshake-documents", "admin-configuration", "integrations", "pay"]],
    ["records", "shell.jobRecords", ["admin-audit", "admin-organization-audit", "admin-governance", "admin-compass-governance", "admin-lifecycle", "admin-retention-engine", "admin-evidence-operations", "admin-job-health", "admin-leadership-reviews", "admin-member-operations"]],
  ],
};

/** The desk's rail rows in groups named for the job: [{ key, labelKey, items }]. */
export function staffRailGroups(hat, items) {
  const jobs = STAFF_JOB_GROUPS[hat];
  if (jobs) {
    const byKey = new Map(items.map((item) => [item.key, item]));
    const placed = new Set();
    const groups = jobs.map(([key, labelKey, keys]) => ({
      key,
      labelKey,
      items: keys.filter((itemKey) => byKey.has(itemKey) && !placed.has(itemKey)).map((itemKey) => {
        placed.add(itemKey);
        return byKey.get(itemKey);
      }),
    }));
    groups.push({ key: "more", labelKey: "shell.jobMore", items: items.filter((item) => !placed.has(item.key)) });
    return groups.filter((group) => group.items.length > 0);
  }
  return legacyStaffRailGroups(hat, items);
}

function legacyStaffRailGroups(hat, items) {
  const desk = [];
  const onThisPage = [];
  const workspace = [];
  for (const item of items) {
    if (WORKSPACE_ITEM_KEYS.has(item.key)) workspace.push(item);
    else if (item.sectionId) onThisPage.push(item);
    else desk.push(item);
  }
  return [
    { key: "desk", labelKey: STAFF_DESK_GROUP_LABEL[hat] ?? "shell.groupWork", items: desk },
    {
      key: "pages",
      labelKey: "workspace.pages",
      items: onThisPage,
    },
    { key: "workspace", labelKey: "shell.groupWorkspace", items: workspace },
  ].filter((group) => group.items.length > 0);
}

// Staff tab pages that live inside a workspace page rather than on a desk of
// their own. Their page shows the tab only to a hat that may open it; command
// search names them for that same hat, because officers looked for them by
// name and found nothing (UX-UG-STAFF-PAGES-WITH-NO-MENU-OR-SEARCH-ENTRY-20261111).
// `parent` is the desk entry that opens the page.
export const STAFF_TAB_PAGES = Object.freeze([
  { key: "support-handoffs", parent: "member-support", viewKey: "memberSupport", path: "/m/support/handoffs", labelKey: "nav.supportHandoffs", keywords: ["handoffs", "handoff", "support"] },
  { key: "coordination-mobilize", parent: "coordination", viewKey: "coordination", path: "/m/coordination/mobilize", labelKey: "nav.coordinationMobilize", keywords: ["mobilize", "coordination"] },
  { key: "campaigns-polls", parent: "campaigns", viewKey: "campaigns", path: "/m/campaigns/engagement/polls", labelKey: "nav.campaignsPolls", keywords: ["polls", "poll", "campaigns"] },
  { key: "member-imports", parent: "admin-member-operations", viewKey: "admin", path: "/m/admin/member-operations/imports", labelKey: "nav.memberImports", keywords: ["import members", "upload CSV", "contact details", "phone numbers", "importar miembros", "subir CSV", "datos de contacto", "números de teléfono"] },
  // `held`: offered only when its rule says yes (the roster officer switch, App.jsx).
  { key: "roster-officer", held: true, parent: "hub", viewKey: "hub", path: "/m/organize/record", search: "?show=roster-officer", labelKey: "nav.rosterOfficer", keywords: ["delegate", "second person", "export members", "delegar", "segunda persona", "exportar miembros"] },
].map((page) => Object.freeze({ ...page, keywords: Object.freeze(page.keywords) })));

// Pages a desk may open that have no menu row of their own, named by the words
// people search for in either language. Each opens under the worn hat (Pulse
// is one of App.jsx's STAFF_SHARED_ACCOUNT_VIEWS).
export const STAFF_SEARCH_PAGES = Object.freeze({
  vp: Object.freeze([
    { key: "vp-search-record", viewKey: "hub", path: "/m/organize/record", labelKey: "nav.hubRecord", keywords: ["minutes", "minute", "record", "acta", "actas", "registro"] },
    { key: "vp-search-library", viewKey: "hub", path: "/m/organize/library", labelKey: "nav.hubLibrary", keywords: ["library", "documents", "biblioteca", "documentos"] },
    { key: "vp-search-pulse", viewKey: "pulse", path: "/m/pulse", labelKey: "nav.pulse", keywords: ["pulse", "pulso"] },
  ]),
});

/**
 * The tab pages a hat's command search offers: the hat's own desk entries link
 * the parent page, and `opens[key]` (the page's own authorization rule for the
 * worn hat) is not false; a `held` page needs it to be true.
 */
export function staffTabPagesFor(items = [], opens = {}) {
  const parents = new Set(items.map((item) => item.key));
  return STAFF_TAB_PAGES.filter((page) => parents.has(page.parent) && (page.held ? opens[page.key] === true : opens[page.key] !== false));
}

export const STAFF_ROLE_SECTION_IDS = new Set(
  Object.values(STAFF_ROLE_NAVIGATION).flat().map((item) => item.sectionId).filter(Boolean),
);

export function staffItemHref(item) {
  return item.path;
}

export function currentStaffSection() {
  if (typeof window === "undefined") return "";
  const path = window.location.pathname.replace(/\/+$/, "");
  const page = Object.values(STAFF_ROLE_NAVIGATION).flat().find((item) => {
    const base = item.path.replace(/\/(notes|directory)$/, "");
    return item.sectionId && (path === item.path || path.startsWith(`${base}/`));
  });
  if (page) return page.sectionId;
  try { return decodeURIComponent(window.location.hash.replace(/^#/, "")); } catch { return ""; }
}

export function focusStaffSection(sectionId, { updateHistory = false } = {}) {
  if (!sectionId || typeof document === "undefined") return false;
  const target = document.getElementById(sectionId);
  if (!target) return false;
  if (updateHistory && typeof window !== "undefined") {
    const url = new URL(window.location.href);
    url.hash = sectionId;
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }
  const reduceMotion = prefersReducedMotion();
  target.scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  target.focus?.({ preventScroll: true });
  return true;
}
