import { createMemoryAccessCatalog } from "../../features/accessHistory/index.js";
import { createPayRpcAdapter } from "../../features/pay/adapter.js";
import { searchFinds } from "../../lib/nameSearch.js";
import { COORDINATION_RPCS, COORDINATION_STAFF_HATS } from "../../features/coordination/contract.js";
import { MEMBER_OPERATIONS_RPCS } from "../../features/memberOperations/contract.js";
import { createMemberSupportAdapter } from "../../features/memberSupport/adapter.js";
import {
  canManageMemberSupport,
  normalizeMemberHandoffs,
  normalizeMemberSupportActor,
  normalizeMemberSupportWorkspace,
} from "../../features/memberSupport/authorization.js";
import { normalizeOnboardingOversight } from "../../features/memberSupport/onboardingOversight.js";

// The public demo's own desks. Each one answers from the fictional projections
// in ../data/demoWorkspaces.js, keeps any write in this tab's memory and never
// makes a network request. A product build gets an empty module instead
// (src/lib/demoDesks.js), and a signed-in session always keeps the real client.

const DAY_MS = 24 * 60 * 60 * 1000;

// Stands for the person viewing the demo in the seeded member-support desk
// (../data/demoWorkspaces.js); the adapter below resolves it to the
// visitor's own id, so those rows are the visitor's own.
export const DEMO_VIEWER_ID = "demo-viewer";
const clone = (value) => structuredClone(value);
const stamp = () => new Date().toISOString();
const newId = (prefix) => `${prefix}-${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)}`;

function olderThan(row, cursor, timeField) {
  return row[timeField] < cursor[timeField] || (row[timeField] === cursor[timeField] && row.id < cursor.id);
}

function page(rows, limit, timeField, cursor = null) {
  const remaining = cursor ? rows.filter((row) => olderThan(row, cursor, timeField)) : rows;
  const shown = remaining.slice(0, limit);
  const last = shown.at(-1);
  return {
    rows: shown,
    nextCursor: remaining.length > limit && last ? { [timeField]: last[timeField], id: last.id } : null,
  };
}

// An answer the demo gives for the few desk writes it does not act out (a
// merge between organizations, a partner's shared document). It is a refusal,
// never a success, so the desk says nothing was saved.
const previewOnly = () => ({ data: null, error: { code: "P0001", message: "This step is a preview in the demo; nothing was saved." } });

// Stands for the person viewing the demo in the coordination desk's
// participant rows (a mission they joined, the points they earned).
export const DEMO_VISITOR_ID = "demo-visitor";

// create_organization_coordination_record's first status per kind (others
// start active).
const CREATED_STATUS = Object.freeze({
  mission: "active", coalition: "active", committee: "active", mobilization_campaign: "active",
  network_link: "requested", merger_plan: "requested", microsite_page: "draft",
});

// transition_organization_coordination_record's staff moves: the status each
// one sets and the statuses (and kinds) it starts from.
const TRANSITIONS = Object.freeze({
  activate: { to: "active", from: ["draft", "paused"] },
  pause: { to: "paused", from: ["active"] },
  complete: { to: "completed", from: ["active", "paused"] },
  decline: { to: "declined", from: ["requested", "invited"] },
  close: { to: "closed", from: ["active", "paused", "completed", "declined", "failed"] },
  request_operator: { to: "pending_operator", from: ["active", "paused"], kinds: ["merger_plan"] },
  publish: { to: "active", from: ["draft", "paused"], kinds: ["microsite_page"] },
});

// What an approved coalition decision does to its work item
// (vote_organization_coalition_decision).
const COALITION_ACTIONS = Object.freeze({ authorize_work: "active", pause_work: "paused", complete_work: "completed" });

// Who each coordination function admits: STAFF for the functions that check
// organization_coordination_is_staff, a role list where the function narrows
// further, nothing where any member may call it (the function then checks
// the record itself).
const STAFF = "staff";
const MANAGERS = Object.freeze(["coordinator", "admin", "vp"]);
const COORDINATION_ROLE_GATES = Object.freeze({
  [COORDINATION_RPCS.networkAccessEvents]: STAFF,
  [COORDINATION_RPCS.sharedDocument]: STAFF,
  [COORDINATION_RPCS.micrositeEditor]: STAFF,
  [COORDINATION_RPCS.create]: STAFF,
  [COORDINATION_RPCS.respond]: STAFF,
  [COORDINATION_RPCS.resource]: STAFF,
  [COORDINATION_RPCS.respondResource]: STAFF,
  [COORDINATION_RPCS.assignParticipant]: STAFF,
  [COORDINATION_RPCS.proposeCoalitionDecision]: STAFF,
  [COORDINATION_RPCS.voteCoalitionDecision]: STAFF,
  [COORDINATION_RPCS.saveChapterProfile]: STAFF,
  [COORDINATION_RPCS.saveMicrositeSection]: STAFF,
  [COORDINATION_RPCS.saveMicrositePage]: STAFF,
  [COORDINATION_RPCS.attachPublicPageDocument]: STAFF,
  [COORDINATION_RPCS.takeOverPublicPage]: STAFF,
  [COORDINATION_RPCS.export]: MANAGERS,
  [COORDINATION_RPCS.exportPayload]: MANAGERS,
  [COORDINATION_RPCS.profile]: MANAGERS,
  [COORDINATION_RPCS.permission]: MANAGERS,
  [COORDINATION_RPCS.inviteOrganization]: MANAGERS,
  [COORDINATION_RPCS.respondParticipant]: MANAGERS,
  [COORDINATION_RPCS.outreach]: Object.freeze(["steward", ...MANAGERS]),
});

// The coordination desks of the demo's organizations, one per organization,
// kept for the visit. App holds one store, so a visitor's mission or message
// survives a hat switch and a return to the desk.
export function createDemoCoordinationStore() {
  return new Map();
}

function seededCoordinationDesk(seeded, organizationId) {
  return {
    ...seeded,
    resources: seeded.resources || [],
    exportRuns: seeded.exportRuns || [],
    outreach: seeded.outreach || [],
    permissions: [],
    invitations: [],
    // A seeded row with no organization is the demo organization's own.
    organizationParticipants: (seeded.organizationParticipants || []).map((row) => ({ ...row, organizationId: row.organizationId || organizationId })),
    userParticipants: seeded.userParticipants || [],
    recentActivity: [],
    microsite: {
      profile: { titleEn: "Why we're organizing", titleEs: "Por qué nos organizamos", bodyEn: "Coworkers at our workplace are organizing for safe staffing and fair schedules.", bodyEs: "Compañeros de trabajo se organizan por personal seguro y horarios justos.", published: false, updatedAt: null },
      sections: [], pages: [], attachments: [], takeovers: [],
    },
  };
}

// A transport with the one method the coordination adapter and its session
// hook call (`rpc`), so the desk runs through its real adapter, normalizers and
// authorization checks. `scope` is the demo actor: { organizationId,
// chapterId, hat }. Every write the desk offers changes this tab's copy of the
// desk, so the result of a press shows on the desk; a function this transport
// does not know answers the PostgREST "no such function" code, which the desk
// already reads as unavailable rather than as data.
export function createDemoCoordinationClient(fixtures, scope, store = createDemoCoordinationStore()) {
  const deskKey = scope.organizationId || "demo";
  const desk = () => {
    if (!store.has(deskKey)) {
      const seeded = fixtures()?.coordination;
      if (!seeded) return null;
      store.set(deskKey, seededCoordinationDesk(clone(seeded), scope.organizationId));
    }
    return store.get(deskKey);
  };
  // organization_coordination_is_staff: steward, coordinator, advisor, admin
  // and vp. A Worker or an Organizer reads the desk as a member.
  const staffHat = COORDINATION_STAFF_HATS.includes(scope.hat);
  const ok = (data) => ({ data, error: null });
  const refusal = (message, code = "42501") => ({ data: null, error: { code, message } });
  const refused = (message, code = "42501") => { throw Object.assign(new Error(message), { code, demoRefusal: true }); };
  const eligibleOrganizations = (recordId) => desk().organizationParticipants.filter((row) => row.recordId === recordId && row.status === "active").length;
  const missing = () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function in the demo" } });
  const touch = (record, fields) => Object.assign(record, fields, { updatedAt: stamp() });
  const findRecord = (id) => desk().records.find((record) => record.id === id);
  const sortRecords = () => desk().records.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));
  const activity = (type, recordId, extra = {}) => desk().recentActivity.unshift({ id: newId("demo-coordination-activity"), type, recordId: recordId || null, createdAt: stamp(), ...extra });
  const accessEvent = (action, extra = {}) => desk().networkAccessEvents.unshift({ id: newId("demo-network-access"), action, outcome: "allowed", actorOrganizationId: scope.organizationId, createdAt: stamp(), ...extra });
  // The store is the organization's whole desk, shared by every hat; each read
  // projects it for the hat asking, the way
  // private.organization_coordination_visible_records does: staff see every
  // record, anyone else sees members and public records and the participant
  // records they joined. Messages and resources follow their record; export
  // runs, outreach and the staff panels are staff-only.
  const joined = (recordId) => desk().userParticipants.some((row) => row.recordId === recordId && row.userId === DEMO_VISITOR_ID && ["active", "completed"].includes(row.status));
  const canSee = (record) => staffHat || ["members", "public"].includes(record.visibility) || (record.visibility === "participants" && joined(record.id));
  const visibleIds = () => new Set(desk().records.filter(canSee).map((record) => record.id));
  const ownRecords = () => desk().records.filter(canSee).map((record) => ({
    ...record,
    // Partner-owned rows keep the partner's organization; everything else is
    // the demo organization's own.
    organizationId: record.status === "requested" && record.kind === "network_request" ? record.partnerOrganizationId : scope.organizationId,
  }));
  const decisionRow = (decision) => {
    const votes = Object.values(decision.votes || {});
    const { votes: _votes, ...row } = decision;
    return {
      ...row,
      approvals: votes.filter((vote) => vote === "approve").length,
      rejections: votes.filter((vote) => vote === "reject").length,
      myVote: decision.votes?.[scope.organizationId] || null,
    };
  };
  const micrositeEditor = (chapterCode) => ({
    state: "ready",
    chapterCode: chapterCode || scope.chapterId,
    profile: { ...desk().microsite.profile, updatedAt: desk().microsite.profile.updatedAt || stamp() },
    sections: clone(desk().microsite.sections),
    pages: clone(desk().microsite.pages),
    attachments: clone(desk().microsite.attachments),
    takeovers: clone(desk().microsite.takeovers),
  });
  const upsertBy = (list, match, row) => {
    const existing = list.find(match);
    if (existing) Object.assign(existing, row, { updatedAt: stamp() });
    else list.push({ ...row, updatedAt: stamp() });
  };

  const reads = {
    get_my_chapter_memberships: () => [{
      selected: true,
      organizationId: scope.organizationId,
      chapterId: scope.chapterId,
      organizationRoles: scope.hat && scope.hat !== "member" ? [scope.hat] : [],
      chapterRoles: [],
    }],
    // The mount projection carries what get_organization_coordination_snapshot
    // returns, and nothing from the staff-only panels.
    [COORDINATION_RPCS.snapshot]: () => {
      const records = page(ownRecords(), 50, "updatedAt");
      const visible = visibleIds();
      return {
        state: "ready",
        organizationId: scope.organizationId,
        staff: staffHat,
        records: records.rows,
        nextRecordsCursor: records.nextCursor,
        resources: clone(desk().resources.filter((row) => visible.has(row.recordId))),
        exportRuns: staffHat ? clone(desk().exportRuns) : [],
        outreach: staffHat ? clone(desk().outreach) : [],
      };
    },
    [COORDINATION_RPCS.recordsPage]: (args) => {
      const records = page(ownRecords(), args?.p_limit || 50, "updatedAt", { updatedAt: args?.p_before_updated_at, id: args?.p_before_id });
      return { records: records.rows, nextCursor: records.nextCursor };
    },
    [COORDINATION_RPCS.messagesPage]: (args) => {
      const cursor = args?.p_before_created_at ? { createdAt: args.p_before_created_at, id: args.p_before_id } : null;
      const visible = visibleIds();
      const messages = page(desk().messages.filter((message) => visible.has(message.conversationId)).map((message) => ({
        ...message,
        senderOrganizationId: message.senderOrganizationId || scope.organizationId,
      })), args?.p_limit || 30, "createdAt", cursor);
      return { messages: messages.rows, nextCursor: messages.nextCursor };
    },
    [COORDINATION_RPCS.networkAccessEvents]: () => desk().networkAccessEvents.map((event) => ({ ...event, actorOrganizationId: event.actorOrganizationId || scope.organizationId })),
    [COORDINATION_RPCS.coalitionDecisions]: () => (staffHat ? desk().coalitionDecisions.map(decisionRow) : []),
    [COORDINATION_RPCS.micrositeEditor]: (args) => micrositeEditor(args?.p_chapter_code),
    // Opening the partner directory is itself recorded: the real projection
    // writes a 'directory_viewed' access event before it answers.
    [COORDINATION_RPCS.extensions]: () => {
      accessEvent("directory_viewed");
      const visible = visibleIds();
      return {
        state: "ready",
        organizationId: scope.organizationId,
        directory: clone(desk().directory),
        permissions: staffHat ? clone(desk().permissions) : [],
        invitations: staffHat ? clone(desk().invitations) : [],
        badges: [],
        recentActivity: clone(desk().recentActivity.filter((event) => !event.recordId || visible.has(event.recordId))),
        organizationParticipants: staffHat ? clone(desk().organizationParticipants.filter((row) => visible.has(row.recordId))) : [],
        userParticipants: desk().userParticipants
          .filter((row) => visible.has(row.recordId) && (staffHat || row.userId === DEMO_VISITOR_ID))
          .map(({ userId, ...row }) => ({ ...row, self: userId === DEMO_VISITOR_ID })),
        mergeMatches: [], mergeJobs: [], mobilizationProgress: [],
      };
    },
    [COORDINATION_RPCS.exportPayload]: (args) => {
      const run = desk().exportRuns.find((row) => row.id === args?.p_run_id);
      if (!run) return null;
      const rows = desk().records.map((record) => [record.kind, record.title, record.status, record.updatedAt]);
      const columns = ["kind", "title", "status", "updated_at"];
      const csv = [columns, ...rows].map((row) => row.map((cell) => `"${String(cell ?? "").replaceAll("\"", "\"\"")}"`).join(",")).join("\n");
      return run.format === "json"
        ? { filename: "coordination-records.json", mimeType: "application/json", content: JSON.stringify(rows.map((row) => Object.fromEntries(columns.map((column, index) => [column, row[index]])))), table: { columns, rows } }
        : { filename: "coordination-records.csv", mimeType: "text/csv", content: csv, table: { columns, rows } };
    },
    [COORDINATION_RPCS.sharedDocument]: (args) => {
      const resource = desk().resources.find((row) => row.id === args?.p_resource_id);
      return resource ? { title: resource.title, summary: "Shared with your campaign.", body: "A fictional document shared in the demo." } : null;
    },
    [COORDINATION_RPCS.recommendCoverage]: () => {
      const contact = fixtures()?.memberSupport?.stewardDirectory?.[0];
      return contact ? { state: "recommended", matchLevel: "chapter", steward: { name: contact.label, contact: {} } } : { state: "nearest" };
    },
  };

  // Writes change this tab's copy only, so the desk shows the result of a
  // press without anything leaving the browser.
  const writes = {
    // As create_organization_coordination_record: the kind sets the first
    // status, the creating organization is the record's active owner, and a
    // named partner is invited.
    [COORDINATION_RPCS.create]: (args) => {
      const kind = args?.p_kind;
      const status = CREATED_STATUS[kind] || "draft";
      const record = { id: newId("demo-coordination"), kind, title: args?.p_title || "Untitled", summary: args?.p_summary || "", status, visibility: args?.p_visibility || "staff", parentId: args?.p_parent_id || null, partnerOrganizationId: args?.p_partner_organization_id || null, chapterId: args?.p_chapter_id || null, config: args?.p_config || {}, createdAt: stamp(), updatedAt: stamp() };
      desk().records.push(record);
      desk().organizationParticipants.push({ recordId: record.id, organizationId: scope.organizationId, role: "owner", status: "active", updatedAt: stamp() });
      if (record.partnerOrganizationId) desk().organizationParticipants.push({ recordId: record.id, organizationId: record.partnerOrganizationId, role: "partner", status: "invited", updatedAt: stamp() });
      sortRecords();
      activity("record_created", record.id, { toStatus: status });
      return { id: record.id, kind, status, organizationId: scope.organizationId };
    },
    [COORDINATION_RPCS.join]: (args) => {
      const record = findRecord(args?.p_record_id);
      if (!record || !canSee(record)) refused("coordination record unavailable", "22023");
      upsertBy(desk().userParticipants, (row) => row.recordId === record.id && row.userId === DEMO_VISITOR_ID, { recordId: record.id, userId: DEMO_VISITOR_ID, role: args?.p_role || "participant", status: "active", points: 0 });
      activity("joined", record.id);
      return { joined: true };
    },
    // As transition_organization_coordination_record: completing an objective
    // needs the visitor to have joined its mission and adds its points there;
    // every other move is staff-only, follows the real status rules and never
    // touches a coalition work item, which only a coalition vote moves.
    [COORDINATION_RPCS.transition]: (args) => {
      const record = findRecord(args?.p_record_id);
      if (!record || !canSee(record)) refused("coordination record unavailable", "22023");
      if (args?.p_transition === "complete_objective") {
        if (record.kind !== "mission_objective" || record.status !== "active") refused("mission objective unavailable", "22023");
        if (record.completedByCaller) return { transitioned: false, alreadyCompleted: true, recordId: record.id, status: record.status, pointsAwarded: 0 };
        const participant = desk().userParticipants.find((row) => row.recordId === record.parentId && row.userId === DEMO_VISITOR_ID && ["active", "completed"].includes(row.status));
        if (!participant) refused("mission participation required");
        const points = Number(record.config?.points || 0);
        participant.points = Math.min((participant.points || 0) + points, 1_000_000);
        touch(record, { completedByCaller: true });
        sortRecords();
        activity("complete_objective", record.id, { pointsDelta: points });
        return { transitioned: true, recordId: record.id, status: record.status, pointsAwarded: points };
      }
      if (!staffHat) refused("organization staff role required");
      if (record.kind === "coalition_work_item") refused("coalition decision approval required");
      const rule = TRANSITIONS[args?.p_transition];
      if (!rule || !rule.from.includes(record.status) || (rule.kinds && !rule.kinds.includes(record.kind))) refused("coordination transition unavailable", "22023");
      const fromStatus = record.status;
      touch(record, { status: rule.to, config: { ...record.config, ...(args?.p_config || {}) } });
      sortRecords();
      activity(args.p_transition, record.id, { fromStatus, toStatus: rule.to });
      return { transitioned: true, recordId: record.id, status: rule.to };
    },
    // As respond_organization_coordination_invitation: the answer sets both
    // the request and this organization's place on it.
    [COORDINATION_RPCS.respond]: (args) => {
      const record = findRecord(args?.p_record_id);
      if (!record || record.status !== "requested") refused("coordination invitation unavailable", "22023");
      const status = args?.p_accept ? "active" : "declined";
      touch(record, { status });
      upsertBy(desk().organizationParticipants, (row) => row.recordId === record.id && row.organizationId === scope.organizationId, { recordId: record.id, organizationId: scope.organizationId, role: "partner", status });
      sortRecords();
      activity(args?.p_accept ? "invitation_accepted" : "invitation_declined", record.id, { toStatus: status });
      return {};
    },
    [COORDINATION_RPCS.message]: (args) => {
      const conversation = findRecord(args?.p_conversation_id);
      if (!conversation || !canSee(conversation)) refused("coordination conversation unavailable", "22023");
      if (!staffHat && !joined(conversation.id)) refused("conversation participation required");
      desk().messages.unshift({ id: newId("demo-coordination-message"), conversationId: args?.p_conversation_id, body: String(args?.p_body || ""), senderOrganizationId: null, createdAt: stamp() });
      return {};
    },
    [COORDINATION_RPCS.resource]: (args) => {
      const record = findRecord(args?.p_record_id);
      desk().resources.unshift({ id: newId("demo-coordination-resource"), recordId: args?.p_record_id, kind: args?.p_resource_kind, title: String(args?.p_title || ""), status: args?.p_resource_kind === "share" ? "available" : "requested", fromOrganizationId: scope.organizationId, toOrganizationId: record?.partnerOrganizationId || null, createdAt: stamp() });
      return {};
    },
    [COORDINATION_RPCS.respondResource]: (args) => {
      const resource = desk().resources.find((row) => row.id === args?.p_resource_id);
      if (resource) Object.assign(resource, { status: args?.p_accept ? "accepted" : "declined" });
      return {};
    },
    [COORDINATION_RPCS.export]: (args) => {
      const schedule = findRecord(args?.p_schedule_id);
      const run = { id: newId("demo-export-run"), scheduleId: args?.p_schedule_id, format: args?.p_format || "csv", dataset: schedule?.config?.dataset || "coordination_records", status: "ready", deliveryMode: "internal_download", rowCount: desk().records.length, createdAt: stamp() };
      desk().exportRuns.unshift(run);
      return { runId: run.id };
    },
    [COORDINATION_RPCS.outreach]: (args) => {
      desk().outreach.unshift({ id: newId("demo-outreach"), campaignId: args?.p_campaign_id, targetUserId: args?.p_target_user_id, disposition: args?.p_disposition, note: String(args?.p_note || ""), createdAt: stamp() });
      activity("outreach_recorded", args?.p_campaign_id);
      return {};
    },
    [COORDINATION_RPCS.profile]: (args) => {
      upsertBy(desk().directory, (row) => row.organizationId === scope.organizationId, { organizationId: scope.organizationId, displayName: String(args?.p_display_name || ""), summary: String(args?.p_summary || ""), visibility: args?.p_visibility || "private", contactMode: args?.p_contact_mode || "disabled", parentOrganizationId: args?.p_parent_organization_id || null });
      return {};
    },
    [COORDINATION_RPCS.permission]: (args) => {
      upsertBy(desk().permissions, (row) => row.networkRecordId === args?.p_network_record_id && row.granteeOrganizationId === args?.p_grantee_organization_id && row.capability === args?.p_capability, { networkRecordId: args?.p_network_record_id, granteeOrganizationId: args?.p_grantee_organization_id, capability: args?.p_capability, enabled: Boolean(args?.p_enabled), active: Boolean(args?.p_enabled), status: args?.p_enabled ? "active" : "revoked" });
      // The real grant is audited as a network access event.
      accessEvent(args?.p_enabled ? "permission_granted" : "permission_revoked", { networkRecordId: args?.p_network_record_id });
      return {};
    },
    [COORDINATION_RPCS.inviteOrganization]: (args) => {
      upsertBy(desk().organizationParticipants, (row) => row.recordId === args?.p_record_id && row.organizationId === args?.p_organization_id, { recordId: args?.p_record_id, organizationId: args?.p_organization_id, role: args?.p_role || "member", status: "invited" });
      activity("organization_invited", args?.p_record_id);
      return {};
    },
    // As respond_organization_coordination_participant: the answer moves this
    // organization's participant row, which is what the invitation list reads.
    [COORDINATION_RPCS.respondParticipant]: (args) => {
      const status = args?.p_accept ? "active" : "declined";
      desk().invitations = desk().invitations.filter((invite) => invite.recordId !== args?.p_record_id);
      upsertBy(desk().organizationParticipants, (row) => row.recordId === args?.p_record_id && row.organizationId === scope.organizationId, { recordId: args?.p_record_id, organizationId: scope.organizationId, role: "member", status });
      activity(args?.p_accept ? "participant_accepted" : "participant_declined", args?.p_record_id);
      return {};
    },
    [COORDINATION_RPCS.assignParticipant]: (args) => {
      upsertBy(desk().userParticipants, (row) => row.recordId === args?.p_record_id && row.userId === args?.p_user_id, { recordId: args?.p_record_id, userId: args?.p_user_id, role: args?.p_role, status: args?.p_active === false ? "removed" : "active", points: 0 });
      activity("member_selected", args?.p_record_id);
      return {};
    },
    // As propose_organization_coalition_decision: an open, active campaign
    // this organization takes part in, one of its work items, an action the
    // product knows, and a threshold no higher than the campaign's active
    // organizations (a simple majority when none is given).
    [COORDINATION_RPCS.proposeCoalitionDecision]: (args) => {
      const campaign = findRecord(args?.p_campaign_id);
      if (!campaign || campaign.kind !== "coalition_campaign" || !["active", "paused"].includes(campaign.status)) refused("active coalition campaign unavailable", "22023");
      const work = findRecord(args?.p_subject_record_id);
      if (!work || work.kind !== "coalition_work_item" || work.parentId !== campaign.id || !["draft", "active", "paused"].includes(work.status)) refused("coalition work item unavailable", "22023");
      const action = args?.p_action || "authorize_work";
      if (!COALITION_ACTIONS[action]) refused("coalition decision action unavailable", "22023");
      const eligible = eligibleOrganizations(campaign.id);
      const requiredApprovals = args?.p_required_approvals == null ? Math.floor(eligible / 2) + 1 : Number(args.p_required_approvals);
      if (!(requiredApprovals >= 1 && requiredApprovals <= eligible)) refused("coalition approval threshold unavailable", "22023");
      const decision = { id: newId("demo-coalition-decision"), campaignId: campaign.id, subjectRecordId: work.id, title: String(args?.p_title || "").trim(), rationale: String(args?.p_rationale || ""), action, status: "open", requiredApprovals, votes: {}, createdAt: stamp(), resolvedAt: null };
      desk().coalitionDecisions.unshift(decision);
      activity("coalition_decision_proposed", campaign.id);
      return { decisionId: decision.id, status: "open", requiredApprovals, eligibleOrganizations: eligible };
    },
    // As vote_organization_coalition_decision: one vote per organization (a
    // new vote replaces this organization's last one), approved at the
    // threshold, rejected once too few organizations are left to reach it, and
    // an approval applies the decision's action to its work item.
    [COORDINATION_RPCS.voteCoalitionDecision]: (args) => {
      const decision = desk().coalitionDecisions.find((row) => row.id === args?.p_decision_id);
      if (!decision || decision.status !== "open") refused("open coalition decision unavailable", "22023");
      if (!["approve", "reject", "abstain"].includes(args?.p_vote)) refused("coalition vote unavailable", "22023");
      decision.votes = { ...decision.votes, [scope.organizationId]: args.p_vote };
      const eligible = eligibleOrganizations(decision.campaignId);
      const { approvals, rejections } = decisionRow(decision);
      const status = approvals >= decision.requiredApprovals ? "approved"
        : eligible - rejections < decision.requiredApprovals ? "rejected" : "open";
      if (status !== "open") Object.assign(decision, { status, resolvedAt: stamp() });
      if (status === "approved") {
        const work = findRecord(decision.subjectRecordId);
        if (work) {
          const fromStatus = work.status;
          touch(work, { status: COALITION_ACTIONS[decision.action] });
          sortRecords();
          activity("status_changed", work.id, { fromStatus, toStatus: work.status });
        }
      }
      activity("coalition_decision_voted", decision.campaignId, { toStatus: status });
      return { decisionId: decision.id, status, approvals, rejections, requiredApprovals: decision.requiredApprovals, eligibleOrganizations: eligible };
    },
    [COORDINATION_RPCS.saveChapterProfile]: (args) => {
      Object.assign(desk().microsite.profile, { titleEn: args?.p_title_en || "", titleEs: args?.p_title_es || "", bodyEn: args?.p_body_en || "", bodyEs: args?.p_body_es || "", published: Boolean(args?.p_is_published), updatedAt: stamp() });
      return {};
    },
    [COORDINATION_RPCS.saveMicrositeSection]: (args) => {
      upsertBy(desk().microsite.sections, (row) => row.slug === args?.p_slug, { id: `demo-section-${args?.p_slug}`, slug: args?.p_slug, titleEn: args?.p_title_en || "", titleEs: args?.p_title_es || "", bodyEn: args?.p_body_en || "", bodyEs: args?.p_body_es || "", sortOrder: Number(args?.p_sort_order || 0), published: Boolean(args?.p_is_published) });
      return {};
    },
    [COORDINATION_RPCS.saveMicrositePage]: (args) => {
      upsertBy(desk().microsite.pages, (row) => row.sectionSlug === args?.p_section_slug && row.slug === args?.p_slug, { id: `demo-page-${args?.p_section_slug}-${args?.p_slug}`, sectionSlug: args?.p_section_slug, slug: args?.p_slug, titleEn: args?.p_title_en || "", titleEs: args?.p_title_es || "", bodyEn: args?.p_body_en || "", bodyEs: args?.p_body_es || "", sortOrder: Number(args?.p_sort_order || 0), published: Boolean(args?.p_is_published) });
      return {};
    },
    [COORDINATION_RPCS.attachPublicPageDocument]: (args) => {
      desk().microsite.attachments.push({ id: newId("demo-attachment"), sectionSlug: args?.p_section_slug, pageSlug: args?.p_page_slug, documentId: args?.p_chapter_document_id, label: String(args?.p_label || "") });
      return {};
    },
    [COORDINATION_RPCS.takeOverPublicPage]: (args) => {
      desk().microsite.takeovers.push({ id: newId("demo-takeover"), sectionSlug: args?.p_section_slug, pageSlug: args?.p_page_slug, reason: String(args?.p_reason || ""), createdAt: stamp() });
      return {};
    },
  };

  return {
    async rpc(name, args) {
      if (!desk() && name !== "get_my_chapter_memberships") return missing();
      // The real functions' role checks, so a hat the product refuses is
      // refused here too.
      const roles = COORDINATION_ROLE_GATES[name];
      if (roles === STAFF && !staffHat) return refusal("organization staff role required");
      if (Array.isArray(roles) && !roles.includes(scope.hat)) return refusal("organization role required");
      try {
        if (reads[name]) return ok(reads[name](args));
        if (writes[name]) return ok(writes[name](args));
      } catch (error) {
        if (error?.demoRefusal) return refusal(error.message, error.code);
        throw error;
      }
      // A merge between organizations needs two real organizations; the
      // seeded desk offers none, and a call that reaches here is refused.
      if (Object.values(COORDINATION_RPCS).includes(name)) return previewOnly();
      return missing();
    },
  };
}

const ACCOMMODATION_OPEN = new Set(["submitted", "under_review"]);
const byNewest = (field) => (left, right) => String(right[field] || "").localeCompare(String(left[field] || "")) || String(right.id).localeCompare(String(left.id));
const refuse = (message, code = "42501") => { throw Object.assign(new Error(message), { code }); };

// The member-support adapter with its transport replaced. Every method first
// runs the real adapter's own authorization check (the real method is called
// with no client; reaching the transport proves the check passed), then acts
// on the organization's seeded desk held in this tab. `load` projects that
// desk per viewer the way get_member_support_workspace does: a worker sees
// only their own records and pairings, staff see the organization's, and the
// summary counts are counted from what is shown.
export function createDemoMemberSupportAdapter(fixtures) {
  const real = createMemberSupportAdapter(null);
  let state = null;
  const workspace = (actor) => {
    if (!state) {
      const seeded = fixtures()?.memberSupport;
      if (!seeded) return null;
      // The visitor's own rows are seeded under DEMO_VIEWER_ID.
      const viewerId = normalizeMemberSupportActor(actor).userId || DEMO_VIEWER_ID;
      state = JSON.parse(JSON.stringify(seeded).replaceAll(JSON.stringify(DEMO_VIEWER_ID), JSON.stringify(viewerId)));
      state.oversight = clone(fixtures()?.onboardingOversight || {});
    }
    return state;
  };
  // Runs the real method for its guard only. A refusal is the real refusal; the
  // transport's "no client" answer means the guard let the call through.
  const guarded = (name, apply) => async (actor, ...args) => {
    try {
      await real[name](actor, ...args);
    } catch (error) {
      if (error?.code !== "PGRST202") throw error;
    }
    const desk = workspace(actor);
    if (!desk) refuse("member support unavailable", "PGRST202");
    return apply(desk, normalizeMemberSupportActor(actor), ...args);
  };
  const labelFor = (desk, userId) => (userId === state?.viewerId ? desk.viewerLabel
    : desk.mentorshipDirectory.find((person) => person.userId === userId)?.label
      || desk.stewardDirectory.find((person) => person.userId === userId)?.label
      || "Coworker");
  const planProgress = (desk, plan) => {
    const active = desk.onboardingProgram.filter((step) => step.active);
    const done = plan.completedStepIds.filter((id) => active.some((step) => step.id === id));
    const percent = active.length ? Math.round((done.length / active.length) * 100) : 0;
    return { done: done.length, percent, status: done.length === 0 ? "not_started" : done.length >= active.length ? "completed" : "in_progress" };
  };
  const settlePlan = (desk, plan) => {
    const progress = planProgress(desk, plan);
    plan.status = plan.completedStepIds.length === 0 && !plan.startedAt ? "not_started" : progress.status === "not_started" ? "in_progress" : progress.status;
    if (progress.percent >= (desk.oversight.stalledBelowPercent ?? 50) || plan.status === "completed") plan.stalled = false;
    plan.completedAt = plan.status === "completed" ? plan.completedAt || stamp() : null;
    plan.updatedAt = stamp();
  };
  const project = (desk, current) => {
    const staff = canManageMemberSupport(current);
    const mine = (userId) => userId === current.userId;
    const accommodations = desk.accommodations.filter((row) => staff || mine(row.memberUserId)).sort(byNewest("submittedAt"));
    const count = (test) => accommodations.filter(test).length;
    const ownPlan = desk.onboardingPlans.find((plan) => mine(plan.memberUserId));
    return {
      state: "ready",
      organizationId: current.selectedOrganizationId,
      staff,
      emergencyChecklists: desk.emergencyChecklists.filter((row) => mine(row.memberUserId) || (staff && row.status === "alerted")).sort(byNewest("updatedAt")),
      accommodations,
      accommodationSummary: {
        total: accommodations.length,
        open: count((row) => ACCOMMODATION_OPEN.has(row.status)),
        approved: count((row) => row.status === "approved"),
        denied: count((row) => row.status === "denied"),
        withdrawn: count((row) => row.status === "withdrawn"),
      },
      supportAccess: { mode: staff ? (current.selectedHat === "steward" ? "steward" : "totals") : "member", hasCoveringSteward: true },
      // Roles other than the Committee read totals, never a coworker's record.
      supportSummary: desk.supportSummary ?? null,
      hrTargets: staff ? desk.mentorshipDirectory.map((person) => person.userId) : [],
      hrDirectory: desk.hrDirectory?.enabled ? desk.hrDirectory : null,
      hrContacts: desk.hrContacts.filter((row) => staff || mine(row.memberUserId)).sort(byNewest("occurredAt")),
      onboardingProgram: desk.onboardingProgram.filter((step) => step.active || staff).sort((left, right) => left.position - right.position),
      onboardingPlan: ownPlan || null,
      onboardingRoster: staff ? desk.onboardingPlans.filter((plan) => !mine(plan.memberUserId)) : [],
      mentorshipPairs: desk.mentorshipPairs.filter((pair) => staff || mine(pair.mentorUserId) || mine(pair.menteeUserId)),
      mentorshipDirectory: staff ? desk.mentorshipDirectory : [],
    };
  };
  const ownChecklist = (desk, current, scenario) => desk.emergencyChecklists.find((row) => row.memberUserId === current.userId && row.scenario === scenario && row.status !== "resolved");
  const saveChecklist = (desk, current, input, status) => {
    const row = ownChecklist(desk, current, input.scenario) || (() => {
      const created = { id: globalThis.crypto.randomUUID(), memberUserId: current.userId, memberLabel: desk.viewerLabel, scenario: input.scenario, status: "draft" };
      desk.emergencyChecklists.unshift(created);
      return created;
    })();
    Object.assign(row, { completedSteps: [...(input.completedSteps || [])], notes: input.notes || "", updatedAt: stamp() });
    if (status === "alerted") Object.assign(row, { status: "alerted", alertedAt: stamp(), attemptId: globalThis.crypto.randomUUID(), stewardsNotified: desk.stewardDirectory.length });
    return { id: row.id, status: row.status, attemptId: row.attemptId ?? null, alertedAt: row.alertedAt ?? null, stewardsNotified: row.stewardsNotified ?? null, replayed: false };
  };
  const handoff = (desk, id) => desk.handoffs.find((row) => row.id === id) || refuse("handoff not found", "22023");
  const settleHandoff = (row, status, at) => Object.assign(row, { status, canAcknowledge: false, canDecline: false, canCancel: false, [at]: stamp() });

  const adapter = { requestedRpcs: real.requestedRpcs, hrDirectory: () => (state ?? fixtures()?.memberSupport)?.hrDirectory ?? null };
  // Anything the real adapter can do that is not acted out below stays a
  // refusal, never a silent success.
  for (const [name, value] of Object.entries(real)) {
    if (typeof value === "function") adapter[name] = guarded(name, () => refuse("This step is a preview in the demo; nothing was saved.", "P0001"));
  }
  adapter.load = async (actor) => {
    const current = normalizeMemberSupportActor(actor);
    if (!current.selectedOrganizationId || current.membershipStatus !== "active") return real.load(actor);
    const desk = workspace(actor);
    if (!desk) return real.load(actor);
    state.viewerId = current.userId;
    return normalizeMemberSupportWorkspace(clone(project(desk, current)), actor);
  };
  adapter.saveEmergencyChecklist = guarded("saveEmergencyChecklist", (desk, current, input) => saveChecklist(desk, current, input, "draft"));
  adapter.alertEmergencySteward = guarded("alertEmergencySteward", (desk, current, input) => saveChecklist(desk, current, input, "alerted"));
  adapter.resolveEmergencyChecklist = guarded("resolveEmergencyChecklist", (desk, current, checklistId) => {
    const row = desk.emergencyChecklists.find((item) => item.id === checklistId) || refuse("checklist not found", "22023");
    if (row.memberUserId !== current.userId && !canManageMemberSupport(current)) refuse("not your checklist");
    Object.assign(row, { status: "resolved", resolvedAt: stamp(), updatedAt: stamp() });
    return { id: row.id, status: "resolved", attemptId: row.attemptId ?? null, resolvedAt: row.resolvedAt, replayed: false };
  });
  adapter.createAccommodation = guarded("createAccommodation", (desk, current, input) => {
    const row = { id: newId("demo-accommodation"), memberUserId: current.userId, memberLabel: desk.viewerLabel, requestType: input.requestType, description: input.description, status: "submitted", submittedAt: stamp(), updatedAt: stamp() };
    desk.accommodations.unshift(row);
    return { id: row.id };
  });
  adapter.transitionAccommodation = guarded("transitionAccommodation", (desk, current, input) => {
    const row = desk.accommodations.find((item) => item.id === input.requestId) || refuse("request not found", "22023");
    if (input.status === "withdrawn" && row.memberUserId !== current.userId) refuse("only the requester can withdraw");
    if (!ACCOMMODATION_OPEN.has(row.status)) refuse("request already closed", "22023");
    Object.assign(row, { status: input.status, staffNote: input.staffNote ?? row.staffNote ?? "", updatedAt: stamp(), resolvedAt: ACCOMMODATION_OPEN.has(input.status) ? null : stamp() });
    return {};
  });
  adapter.recordHrContact = guarded("recordHrContact", (desk, current, input) => {
    const memberUserId = input.memberUserId || current.userId;
    desk.hrContacts.unshift({ id: newId("demo-hr-contact"), memberUserId, memberLabel: labelFor(desk, memberUserId), channel: input.channel, purpose: input.purpose, disposition: input.disposition, note: input.note || "", occurredAt: input.occurredAt || stamp(), followUpOn: input.followUpOn || null, createdAt: stamp() });
    return {};
  });
  adapter.saveHrDirectory = guarded("saveHrDirectory", (desk, _current, input) => {
    desk.hrDirectory = { id: desk.hrDirectory?.id || "demo-hr-directory", name: input.name || "", title: input.title || "", department: input.department || "", email: input.email || "", phone: input.phone || "", hours: input.hours || "", notes: input.notes || "", enabled: input.enabled !== false };
    return {};
  });
  adapter.saveOnboardingStep = guarded("saveOnboardingStep", (desk, _current, input) => {
    const fields = { title: input.title, description: input.description || "", position: Number(input.position || 0) || desk.onboardingProgram.length + 1, active: input.active !== false };
    const step = input.stepId ? desk.onboardingProgram.find((item) => item.id === input.stepId) : null;
    if (step) Object.assign(step, fields);
    else desk.onboardingProgram.push({ id: newId("demo-onboarding-step"), ...fields });
    for (const plan of desk.onboardingPlans) settlePlan(desk, plan);
    return {};
  });
  adapter.startOnboarding = guarded("startOnboarding", (desk, current, memberUserId = null) => {
    const userId = memberUserId || current.userId;
    if (desk.onboardingPlans.some((plan) => plan.memberUserId === userId)) return {};
    desk.onboardingPlans.push({ id: newId("demo-onboarding-plan"), memberUserId: userId, memberLabel: labelFor(desk, userId), status: "not_started", completedStepIds: [], startedAt: stamp(), assignedAt: stamp(), assignedByLabel: memberUserId ? desk.viewerLabel : "", autoEnrolled: false, stalled: false });
    settlePlan(desk, desk.onboardingPlans.at(-1));
    return {};
  });
  adapter.completeOnboardingStep = guarded("completeOnboardingStep", (desk, current, stepId) => {
    const plan = desk.onboardingPlans.find((item) => item.memberUserId === current.userId) || refuse("no onboarding plan", "22023");
    if (!plan.completedStepIds.includes(stepId)) plan.completedStepIds.push(stepId);
    settlePlan(desk, plan);
    return {};
  });
  adapter.loadOnboardingOversight = guarded("loadOnboardingOversight", (desk) => {
    const active = desk.onboardingProgram.filter((step) => step.active);
    const members = desk.onboardingPlans.filter((plan) => plan.memberUserId !== state.viewerId).map((plan) => {
      const progress = planProgress(desk, plan);
      return { planId: plan.id, memberUserId: plan.memberUserId, memberLabel: plan.memberLabel, status: plan.status, completedStepIds: plan.completedStepIds, completedSteps: progress.done, percentComplete: progress.percent, assignedAt: plan.assignedAt, autoEnrolled: plan.autoEnrolled, stalled: Boolean(plan.stalled) };
    });
    return normalizeOnboardingOversight({ state: "ready", ...desk.oversight, totalSteps: active.length, steps: active.map(({ id, title, position }) => ({ id, title, position })), members, memberCount: members.length });
  });
  adapter.updateMemberOnboarding = guarded("updateMemberOnboarding", (desk, _current, input) => {
    const plan = desk.onboardingPlans.find((item) => item.id === input.planId) || refuse("plan not found", "22023");
    if (input.action === "reset") Object.assign(plan, { completedStepIds: [], startedAt: null });
    else if (input.stepId && !plan.completedStepIds.includes(input.stepId)) plan.completedStepIds.push(input.stepId);
    settlePlan(desk, plan);
    return {};
  });
  adapter.createMentorshipPair = guarded("createMentorshipPair", (desk, _current, input) => {
    desk.mentorshipPairs.unshift({ id: newId("demo-mentorship"), mentorUserId: input.mentorUserId, menteeUserId: input.menteeUserId, mentorLabel: labelFor(desk, input.mentorUserId), menteeLabel: labelFor(desk, input.menteeUserId), status: "active", startedOn: input.startedOn || stamp().slice(0, 10), goals: [], notes: [] });
    return {};
  });
  adapter.transitionMentorshipPair = guarded("transitionMentorshipPair", (desk, _current, input) => {
    const pair = desk.mentorshipPairs.find((item) => item.id === input.pairId) || refuse("pairing not found", "22023");
    Object.assign(pair, { status: input.status, outcome: input.outcome || "", endedOn: stamp().slice(0, 10) });
    return {};
  });
  const ownPair = (desk, current, pairId) => {
    const pair = desk.mentorshipPairs.find((item) => item.id === pairId) || refuse("pairing not found", "22023");
    if (!canManageMemberSupport(current) && ![pair.mentorUserId, pair.menteeUserId].includes(current.userId)) refuse("not a participant");
    return pair;
  };
  adapter.addMentorshipNote = guarded("addMentorshipNote", (desk, current, input) => {
    ownPair(desk, current, input.pairId).notes.unshift({ id: newId("demo-mentor-note"), authorLabel: desk.viewerLabel, body: input.body, createdAt: stamp() });
    return {};
  });
  adapter.saveMentorshipGoal = guarded("saveMentorshipGoal", (desk, current, input) => {
    const pair = ownPair(desk, current, input.pairId);
    const goal = input.goalId ? pair.goals.find((item) => item.id === input.goalId) : null;
    const completed = Boolean(input.completed);
    if (goal) Object.assign(goal, { title: input.title, completed, completedAt: completed ? goal.completedAt || stamp() : null });
    else pair.goals.push({ id: newId("demo-goal"), title: input.title, completed, completedAt: completed ? stamp() : null });
    return {};
  });
  // The handoff history pages exactly as list_member_handoffs does: newest
  // first, `limit` rows (20 by default), and a (createdAt, id) cursor for the
  // next page while more rows remain.
  adapter.listHandoffs = guarded("listHandoffs", (desk, _current, input = {}) => {
    const rows = desk.handoffs
      .filter((row) => !input.status || row.status === input.status)
      .filter((row) => searchFinds(input.query, row.memberName, row.fromStewardName, row.toStewardName))
      .map((row) => ({
        ...row,
        canAcknowledge: row.direction === "incoming" && row.status === "pending",
        canDecline: row.direction === "incoming" && row.status === "pending",
        canCancel: row.direction === "outgoing" && row.status === "pending",
      }))
      .sort(byNewest("createdAt"));
    const cursor = input.beforeCreatedAt && input.beforeId ? { createdAt: input.beforeCreatedAt, id: input.beforeId } : null;
    const result = page(rows, input.limit || 20, "createdAt", cursor);
    return normalizeMemberHandoffs({ items: clone(result.rows), nextCursor: result.nextCursor });
  });
  const search = (list) => (desk, _current, query) => list(desk)
    .filter((person) => searchFinds(query, person.label))
    .slice(0, 10)
    .map((person) => ({ userId: person.userId, displayName: person.label }));
  adapter.searchHandoffMembers = guarded("searchHandoffMembers", search((desk) => desk.mentorshipDirectory));
  adapter.searchHandoffStewards = guarded("searchHandoffStewards", search((desk) => desk.stewardDirectory));
  adapter.initiateHandoff = guarded("initiateHandoff", (desk, _current, input) => {
    const member = desk.mentorshipDirectory.find((person) => person.userId === input.memberUserId) || refuse("member not found", "22023");
    const to = desk.stewardDirectory.find((person) => person.userId === input.toStewardId) || refuse("committee member not found", "22023");
    desk.handoffs.unshift({ id: newId("demo-handoff"), memberId: member.userId, memberName: member.label, fromStewardId: state.viewerId, fromStewardName: desk.viewerLabel, toStewardId: to.userId, toStewardName: to.label, direction: "outgoing", status: "pending", note: input.note || "", createdAt: stamp() });
    return {};
  });
  const pendingIncoming = (desk, id) => {
    const row = handoff(desk, id);
    if (row.direction !== "incoming" || row.status !== "pending") refuse("handoff is not waiting on you", "22023");
    return row;
  };
  adapter.acknowledgeHandoff = guarded("acknowledgeHandoff", (desk, _current, id) => { settleHandoff(pendingIncoming(desk, id), "acknowledged", "acknowledgedAt"); return {}; });
  adapter.declineHandoff = guarded("declineHandoff", (desk, _current, id) => { settleHandoff(pendingIncoming(desk, id), "declined", "resolvedAt"); return {}; });
  adapter.cancelHandoff = guarded("cancelHandoff", (desk, _current, id) => {
    const row = handoff(desk, id);
    if (row.direction !== "outgoing" || row.status !== "pending") refuse("handoff can no longer be cancelled", "22023");
    settleHandoff(row, "cancelled", "resolvedAt");
    return {};
  });
  return adapter;
}

// The Admin's worker operations (directory, welcome campaigns, imports) over
// the seeded desk, through the real adapter and its authorization checks: a
// transport with the one method the adapter calls (`rpc`). Reads page as the
// real functions do (the directory by name, enrollments and imports newest
// first); every write changes this tab's copy and bumps what the real write
// bumps (a record's version, an enrollment's next step, a member import's
// profiles). Creating issues from an issue import needs the casework server,
// so that one commit is refused as a preview, never reported as done.
export function createDemoMemberOperationsClient(fixtures, scope) {
  let state = null;
  const desk = () => {
    if (!state) {
      const seeded = fixtures()?.memberOperations;
      if (!seeded) return null;
      state = clone(seeded);
    }
    return state;
  };
  const DIRECTORY_PAGE = 25;
  const PAGE = 10;
  const byName = (left, right) => left.fullName.localeCompare(right.fullName) || left.userId.localeCompare(right.userId);
  const publicRow = ({ email: _email, ...row }) => clone(row);
  const publicImport = ({ rows: _rows, ...row }) => clone(row);
  const person = (userId) => desk().directory.find((row) => row.userId === userId) || refuse("worker not found", "22023");
  const campaignById = (id) => desk().campaigns.find((row) => row.id === id) || refuse("welcome campaign not found", "22023");
  const batchById = (id) => desk().imports.find((row) => row.id === id) || refuse("import not found", "22023");
  const directoryPage = (query, afterName, afterId, limit = DIRECTORY_PAGE) => {
    const rows = desk().directory
      .filter((row) => searchFinds(query, row.fullName, row.email, ...Object.values(row.profile || {})))
      .sort(byName)
      .filter((row) => !afterName || row.fullName.localeCompare(afterName) > 0 || (row.fullName === afterName && row.userId.localeCompare(afterId) > 0));
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return { items: shown.map(publicRow), nextCursor: rows.length > limit && last ? { name: last.fullName, id: last.userId } : null };
  };
  const enrollmentPage = (campaign, cursor = null) => {
    const rows = [...campaign.enrollments].sort(byNewest("enrolledAt"))
      .filter((row) => !cursor || row.enrolledAt < cursor.enrolledAt || (row.enrolledAt === cursor.enrolledAt && row.id < cursor.id));
    const shown = rows.slice(0, PAGE);
    const last = shown.at(-1);
    return { items: clone(shown), nextCursor: rows.length > PAGE && last ? { enrolledAt: last.enrolledAt, id: last.id } : null };
  };
  const importPage = (cursor = null) => {
    const rows = desk().imports.filter((row) => !row.archivedAt).sort(byNewest("createdAt"))
      .filter((row) => !cursor || row.createdAt < cursor.createdAt || (row.createdAt === cursor.createdAt && row.id < cursor.id));
    const shown = rows.slice(0, PAGE);
    const last = shown.at(-1);
    return { items: shown.map(publicImport), nextCursor: rows.length > PAGE && last ? { createdAt: last.createdAt, id: last.id } : null };
  };
  const touchProfile = (row, fields) => Object.assign(row, { profile: { ...row.profile, ...fields }, version: row.version + 1, updatedAt: stamp(), updatedByName: "Campaign admin" });
  const resolveWorker = (row) => desk().directory.find((item) => (row.member_id && item.userId === row.member_id)
    || (row.email && item.email === String(row.email).trim().toLowerCase())
    || (row.member_email && item.email === String(row.member_email).trim().toLowerCase()));
  const IMPORT_PROFILE_FIELDS = Object.freeze({
    member_number: "memberNumber", job_title: "jobTitle", department: "department", work_location: "workLocation",
    hire_date: "hireDate", membership_class: "membershipClass", preferred_language: "preferredLanguage", administrative_notes: "administrativeNotes",
  });

  const calls = {
    [MEMBER_OPERATIONS_RPCS.workspace]: () => {
      const imports = importPage();
      return {
        state: "ready",
        organizationId: scope.organizationId,
        directory: directoryPage(null),
        campaigns: desk().campaigns.map((campaign) => {
          const enrollments = enrollmentPage(campaign);
          return { ...clone(campaign), enrollments: enrollments.items, enrollmentNextCursor: enrollments.nextCursor };
        }),
        imports: imports.items,
        importsNextCursor: imports.nextCursor,
        // The demo has no email provider; the welcome note says so.
        deliveryConfigured: false,
      };
    },
    [MEMBER_OPERATIONS_RPCS.directory]: (args) => directoryPage(args?.p_query, args?.p_after_name, args?.p_after_id, args?.p_limit || DIRECTORY_PAGE),
    [MEMBER_OPERATIONS_RPCS.profile]: (args) => publicRow(person(args?.p_member_user_id)),
    [MEMBER_OPERATIONS_RPCS.saveProfile]: (args) => {
      const row = person(args?.p_member_user_id);
      if (Number(args?.p_expected_version) !== row.version) refuse("This record changed since you opened it. Open it again to see the latest version.", "40001");
      touchProfile(row, args?.p_fields || {});
      return { version: row.version };
    },
    [MEMBER_OPERATIONS_RPCS.bulkUpdateProfiles]: (args) => {
      const ids = args?.p_member_user_ids || [];
      for (const id of ids) touchProfile(person(id), { [args?.p_field]: args?.p_value ?? "" });
      return { updated: ids.length };
    },
    [MEMBER_OPERATIONS_RPCS.saveWelcomeCampaign]: (args) => {
      if (args?.p_campaign_id) {
        Object.assign(campaignById(args.p_campaign_id), { name: args.p_name, state: args.p_state });
        return { id: args.p_campaign_id };
      }
      const created = { id: newId("demo-welcome-campaign"), name: args?.p_name, state: args?.p_state || "draft", steps: [], enrollments: [] };
      desk().campaigns.unshift(created);
      return { id: created.id };
    },
    [MEMBER_OPERATIONS_RPCS.welcomeEnrollments]: (args) => enrollmentPage(campaignById(args?.p_campaign_id),
      args?.p_before_enrolled_at ? { enrolledAt: args.p_before_enrolled_at, id: args.p_before_id } : null),
    [MEMBER_OPERATIONS_RPCS.saveWelcomeStep]: (args) => {
      const campaign = campaignById(args?.p_campaign_id);
      const fields = { position: args.p_position, delayDays: args.p_delay_days, locale: args.p_locale, subject: args.p_subject, body: args.p_body, active: args.p_active };
      const step = args?.p_step_id ? campaign.steps.find((row) => row.id === args.p_step_id) : null;
      if (step) Object.assign(step, fields);
      else campaign.steps.push({ id: newId("demo-welcome-step"), ...fields });
      campaign.steps.sort((left, right) => left.position - right.position);
      return {};
    },
    [MEMBER_OPERATIONS_RPCS.enrollWelcome]: (args) => {
      const campaign = campaignById(args?.p_campaign_id);
      if (campaign.state !== "active") refuse("Only an active campaign takes new enrollments.", "22023");
      const worker = person(args?.p_member_user_id);
      if (campaign.enrollments.some((row) => row.memberUserId === worker.userId && ["active", "paused"].includes(row.state))) refuse("This worker is already enrolled.", "23505");
      const first = campaign.steps.find((step) => step.active);
      campaign.enrollments.unshift({ id: newId("demo-welcome-enrollment"), memberUserId: worker.userId, memberName: worker.fullName, state: "active", nextStepPosition: first?.position || 1, nextDueAt: stamp(), enrolledAt: stamp(), deliveries: [] });
      return {};
    },
    [MEMBER_OPERATIONS_RPCS.transitionWelcome]: (args) => {
      const enrollment = desk().campaigns.flatMap((campaign) => campaign.enrollments).find((row) => row.id === args?.p_enrollment_id) || refuse("enrollment not found", "22023");
      if (!["active", "paused"].includes(enrollment.state)) refuse("This enrollment has ended.", "22023");
      Object.assign(enrollment, { state: args.p_state, nextDueAt: args.p_state === "active" ? enrollment.nextDueAt || stamp() : null });
      return {};
    },
    // As queue_due_welcome_messages: every active enrollment in an active
    // campaign whose next step is due gets that step queued and moves on.
    [MEMBER_OPERATIONS_RPCS.queueWelcome]: () => {
      let queued = 0;
      const now = stamp();
      for (const campaign of desk().campaigns.filter((row) => row.state === "active")) {
        const steps = campaign.steps.filter((step) => step.active).sort((left, right) => left.position - right.position);
        for (const enrollment of campaign.enrollments.filter((row) => row.state === "active" && row.nextDueAt && row.nextDueAt <= now)) {
          const step = steps.find((row) => row.position >= enrollment.nextStepPosition);
          if (!step) { Object.assign(enrollment, { state: "completed", nextDueAt: null }); continue; }
          enrollment.deliveries.push({ id: newId("demo-welcome-delivery"), state: "queued", attemptCount: 0, createdAt: now, sentAt: null, errorCode: "" });
          const next = steps.find((row) => row.position > step.position);
          Object.assign(enrollment, { nextStepPosition: next ? next.position : step.position + 1, nextDueAt: next ? new Date(Date.now() + (next.delayDays - step.delayDays) * DAY_MS).toISOString() : null });
          queued += 1;
        }
      }
      return { queued };
    },
    [MEMBER_OPERATIONS_RPCS.importBatches]: (args) => importPage(args?.p_before_created_at ? { createdAt: args.p_before_created_at, id: args.p_before_id } : null),
    [MEMBER_OPERATIONS_RPCS.stageImport]: (args) => {
      const rows = args?.p_rows || [];
      const batch = { id: newId("demo-import"), kind: args?.p_kind, state: "uploaded", filename: args?.p_filename || "import.csv", rowCount: rows.length, validCount: 0, errorCount: 0, mapping: args?.p_mapping || {}, errors: [], rows: clone(rows), createdAt: stamp(), committedAt: null };
      desk().imports.unshift(batch);
      return { id: batch.id };
    },
    // Every row must resolve to an existing worker in the campaign, as the
    // real validation requires.
    [MEMBER_OPERATIONS_RPCS.validateImport]: (args) => {
      const batch = batchById(args?.p_batch_id);
      if (!["uploaded", "validated", "failed"].includes(batch.state)) refuse("This import can no longer be validated.", "22023");
      if (batch.rows.length === 0 && batch.validCount > 0) return { state: batch.state };
      const errors = batch.rows.flatMap((row, index) => (resolveWorker(row) ? [] : [{
        rowNumber: index + 2, field: batch.kind === "member" ? (row.member_id ? "member_id" : "email") : (row.member_id ? "member_id" : "member_email"),
        code: "member_not_found", message: "No active worker in this campaign matches this row.",
      }]));
      Object.assign(batch, { state: errors.length ? "failed" : "validated", errors: errors.slice(0, 100), errorCount: errors.length, validCount: batch.rows.length - errors.length });
      return { state: batch.state };
    },
    [MEMBER_OPERATIONS_RPCS.commitImport]: (args) => {
      const batch = batchById(args?.p_batch_id);
      if (batch.state !== "validated" || batch.errorCount > 0) refuse("Validate this import again before committing it.", "22023");
      if (batch.kind !== "member") refuse("Creating issues from an import is a preview in the demo; nothing was saved.", "P0001");
      for (const row of batch.rows) {
        const worker = resolveWorker(row);
        const fields = Object.fromEntries(Object.entries(IMPORT_PROFILE_FIELDS).filter(([column]) => row[column]).map(([column, field]) => [field, row[column]]));
        if (worker && Object.keys(fields).length) touchProfile(worker, fields);
      }
      Object.assign(batch, { state: "committed", committedAt: stamp() });
      return { state: "committed" };
    },
    [MEMBER_OPERATIONS_RPCS.archiveImport]: (args) => {
      const batch = batchById(args?.p_batch_id);
      if (!["uploaded", "validated", "failed"].includes(batch.state)) refuse("This import can no longer be archived.", "22023");
      batch.archivedAt = stamp();
      return {};
    },
    [MEMBER_OPERATIONS_RPCS.archivedImports]: () => ({ items: desk().imports.filter((row) => row.archivedAt).sort(byNewest("archivedAt")).map(publicImport), nextCursor: null }),
    [MEMBER_OPERATIONS_RPCS.restoreImport]: (args) => {
      batchById(args?.p_batch_id).archivedAt = null;
      return {};
    },
    [MEMBER_OPERATIONS_RPCS.findImportBatch]: () => null,
  };

  return {
    async rpc(name, args) {
      if (!desk()) return { data: null, error: { code: "PGRST202", message: "Could not find the function in the demo" } };
      if (!calls[name]) return { data: null, error: { code: "PGRST202", message: "Could not find the function in the demo" } };
      try {
        return { data: calls[name](args), error: null };
      } catch (error) {
        return { data: null, error: { code: error?.code || "P0001", message: error?.message || "refused" } };
      }
    },
  };
}

// The issue work hub's reads and writes over the seeded hub, for the demo
// Committee and Campaign lead desks. The hub's two coordinator-only scans are
// deliberately absent, so neither desk offers them in the demo.
export function createDemoCaseworkHubApi(fixtures) {
  let state = null;
  const hub = () => {
    if (!state) state = clone(fixtures()?.caseworkHub ?? { workspaces: [], drafts: [], patterns: [] });
    return state;
  };
  const workspace = (id) => hub().workspaces.find((row) => row.id === id);
  return {
    loadCaseworkHub: async () => clone(hub()),
    createBargainingWorkspace: async (chapterId, title, startsAt) => {
      const row = { id: newId("demo-hub-workspace"), chapter_id: chapterId, title, status: "planning", starts_at: startsAt || null, created_at: stamp(), updated_at: stamp(), proposals: [], events: [] };
      hub().workspaces.unshift(row);
      return { id: row.id };
    },
    setBargainingStatus: async (workspaceId, _expected, nextStatus) => {
      const row = workspace(workspaceId);
      if (row) Object.assign(row, { status: nextStatus, updated_at: stamp() });
      return {};
    },
    addBargainingProposal: async (workspaceId, fields) => {
      const row = workspace(workspaceId);
      if (row) row.proposals.push({ id: newId("demo-hub-proposal"), workspace_id: workspaceId, side: fields.side, title: fields.title, body: fields.body, status: "draft", response_due_at: fields.responseDueAt || null, position: row.proposals.length + 1, created_at: stamp(), updated_at: stamp() });
      return {};
    },
    transitionBargainingProposal: async (proposalId, _expected, nextStatus, responseDueAt) => {
      for (const row of hub().workspaces) {
        const proposal = row.proposals.find((item) => item.id === proposalId);
        if (proposal) Object.assign(proposal, { status: nextStatus, response_due_at: responseDueAt || proposal.response_due_at, updated_at: stamp() });
      }
      return {};
    },
    addBargainingEvent: async (workspaceId, eventType, body, pulse) => {
      const row = workspace(workspaceId);
      if (row) row.events.unshift({ id: newId("demo-hub-event"), workspace_id: workspaceId, proposal_id: null, event_type: eventType, body, pulse: pulse || null, created_at: stamp() });
      return {};
    },
    saveIntakeDraft: async (fields) => {
      const drafts = hub().drafts;
      const existing = fields.id ? drafts.find((row) => row.id === fields.id) : null;
      const row = existing || { id: newId("demo-hub-draft"), chapter_id: fields.chapterId, member_user_id: null, created_at: stamp(), revision: 0 };
      Object.assign(row, { case_id: fields.caseId || null, payload: fields.payload, revision: (row.revision || 0) + 1, updated_at: stamp() });
      if (!existing) drafts.unshift(row);
      return { id: row.id, revision: row.revision };
    },
  };
}

// The pay tools' catalog transport over the seeded wage table, for the real
// pay adapter (createPayRpcAdapter). Rows are stamped with the demo actor's
// organization; an authorized write (the adapter checks it first) changes
// this tab's copy only.
export function createDemoPayCatalogClient(fixtures, organizationId) {
  let state = null;
  const scale = () => {
    if (!state) state = clone(fixtures()?.payScale ?? { grades: [], steps: [] });
    return state;
  };
  const stamped = (rows) => rows.map((row) => ({ ...row, organizationId }));
  const upsert = (list, match, row) => {
    const existing = list.find(match);
    if (existing) Object.assign(existing, row);
    else list.push(row);
    return { ...row, organizationId };
  };
  const answers = {
    list_pay_scale_grades: () => stamped(scale().grades),
    list_pay_scale_steps: () => stamped(scale().steps),
    upsert_pay_scale_grade: (args) => upsert(scale().grades, (row) => row.grade === args.p_grade, { grade: args.p_grade, title: args.p_title, jobFamily: args.p_job_family ?? null, stepCount: args.p_step_count ?? null, description: args.p_description ?? null }),
    upsert_pay_scale_step: (args) => upsert(scale().steps, (row) => row.grade === args.p_grade && row.stepNumber === args.p_step_number && row.effectiveOn === args.p_effective_on, { grade: args.p_grade, stepNumber: args.p_step_number, effectiveOn: args.p_effective_on, hourlyRateCents: args.p_hourly_rate_cents }),
  };
  return {
    async rpc(name, args = {}) {
      if (!answers[name]) return { data: null, error: { code: "PGRST202", message: "Could not find the function in the demo" } };
      if (args.p_expected_organization_id && args.p_expected_organization_id !== organizationId) return { data: null, error: { code: "42501", message: "wrong organization" } };
      return { data: answers[name](args), error: null };
    },
  };
}

// The demo worker's access history, dated back from the visitor's own clock so
// the default 90-day range always has rows in it.
export function demoAccessEvents(fixtures, { organizationId, subjectUserId, now = Date.now() } = {}) {
  if (!organizationId || !subjectUserId) return [];
  return (fixtures()?.accessHistory || []).map(({ daysAgo, ...event }) => ({
    ...event,
    organizationId,
    subjectUserId,
    occurredAt: new Date(now - daysAgo * DAY_MS).toISOString(),
  }));
}

export const DEMO_ORGANIZATION_IDS = Object.freeze({
  coordination: "preview-coordination-organization",
  memberSupport: "preview-member-support-organization",
  memberOperations: "preview-member-operations-organization",
});

// Every demo desk for one visit, or null when the data has none. A visitor's
// changes stay while they switch roles and pages, and end with the tab.
export function createDemoDesks(dataset) {
  const workspaces = dataset?.demoWorkspaces;
  if (!workspaces) return null;
  const fixtures = () => workspaces;
  const coordinationStore = createDemoCoordinationStore();
  const made = new Map();
  const once = (key, make) => {
    if (!made.has(key)) made.set(key, make());
    return made.get(key);
  };
  const support = createDemoMemberSupportAdapter(fixtures);
  const supportClient = {
    rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function in the demo" } }),
    // The HR contact form reads the stored directory entry by itself.
    from: () => {
      const read = { select: () => read, eq: () => read, maybeSingle: async () => ({ data: clone(support.hrDirectory()), error: null }) };
      return read;
    },
  };
  return {
    casework: createDemoCaseworkHubApi(fixtures),
    questions: (actor) => workspaces.qaQuestions.map((question) => ({
      ...clone(question),
      organizationId: actor.organizationId,
      replies: question.replies.map((reply) => ({ ...clone(reply), organizationId: actor.organizationId, chapterId: question.chapterId, questionId: question.id })),
    })),
    support, supportClient,
    memberOperations: createDemoMemberOperationsClient(fixtures, { organizationId: DEMO_ORGANIZATION_IDS.memberOperations }),
    coordination: (hat, chapterId) => once(`coordination|${hat}|${chapterId}`, () => createDemoCoordinationClient(fixtures, {
      organizationId: DEMO_ORGANIZATION_IDS.coordination, chapterId, hat,
    }, coordinationStore)),
    access: (organizationId, subjectUserId) => once(`access|${organizationId}|${subjectUserId}`, () => createMemoryAccessCatalog(demoAccessEvents(fixtures, { organizationId, subjectUserId }))),
    pay: (organizationId) => once(`pay|${organizationId}`, () => createPayRpcAdapter(createDemoPayCatalogClient(fixtures, organizationId))),
  };
}
