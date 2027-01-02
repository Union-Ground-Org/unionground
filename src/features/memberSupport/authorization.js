import {
  ACCOMMODATION_STATUSES,
  EMPTY_MEMBER_SUPPORT_WORKSPACE,
  EMERGENCY_SCENARIOS,
  HANDOFF_INITIATOR_HATS,
  HR_CONTACT_DISPOSITIONS,
  MEMBER_SUPPORT_STAFF_HATS,
  MENTORSHIP_STATUSES,
} from "./contract.js";

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).filter(Boolean))];
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

export function normalizeMemberSupportActor(actor = {}) {
  const organizationRoles = unique(actor.organizationRoles || actor.roles)
    .filter((role) => MEMBER_SUPPORT_STAFF_HATS.includes(role));
  const chapterRoles = unique(actor.chapterRoles)
    .filter((role) => MEMBER_SUPPORT_STAFF_HATS.includes(role));
  return Object.freeze({
    userId: actor.userId || actor.id || null,
    selectedOrganizationId: actor.selectedOrganizationId || actor.organizationId || null,
    chapterId: actor.chapterId || null,
    selectedHat: actor.selectedHat || "member",
    organizationRoles: Object.freeze(organizationRoles),
    chapterRoles: Object.freeze(chapterRoles),
    membershipStatus: actor.membershipStatus || null,
    mfaSatisfied: Boolean(actor.mfaSatisfied),
  });
}

export function canReadMemberSupport(actor) {
  const current = normalizeMemberSupportActor(actor);
  return Boolean(
    current.userId
      && current.selectedOrganizationId
      && current.membershipStatus === "active",
  );
}

export function canManageMemberSupport(actor) {
  const current = normalizeMemberSupportActor(actor);
  return canReadMemberSupport(current)
    && MEMBER_SUPPORT_STAFF_HATS.includes(current.selectedHat)
    && (current.organizationRoles.includes(current.selectedHat)
      || (current.selectedHat === "steward" && current.chapterRoles.includes("steward")))
    && current.mfaSatisfied;
}

// Organization staff work (pairings, onboarding setup, handoffs, the HR
// directory) needs the worn hat as an organization role; a chapter steward who
// covers members reads their records but does not configure the desk.
export function canConfigureMemberSupport(actor) {
  const current = normalizeMemberSupportActor(actor);
  return canManageMemberSupport(current) && current.organizationRoles.includes(current.selectedHat);
}

// Who sees Complete and Cancel on a pairing.
// Organization staff keep the control they had. Under the Steward hat, a
// steward also gets it on an active pairing whose mentee they cover (the
// workspace's hrTargets is that coverage, read by the server), never on a
// pairing where they are the mentee. Taking part alone gives no control; the
// server checks coverage again when the change is written.
/**
 * @param {{ staff?: boolean, configurationStaff?: boolean, viewerUserId?: string | null, supportAccess?: { mode?: string }, hrTargets?: unknown } | null | undefined} model
 * @param {{ status?: string, menteeUserId?: string | null } | null | undefined} pair
 */
export function canCloseMentorshipPair(model, pair) {
  if (!model?.staff || !pair || pair.status !== "active") return false;
  if (model.configurationStaff) return true;
  return model.supportAccess?.mode === "steward"
    && typeof pair.menteeUserId === "string" && pair.menteeUserId !== ""
    && pair.menteeUserId !== model.viewerUserId
    && array(model.hrTargets).includes(pair.menteeUserId);
}

export function canInitiateMemberHandoff(actor) {
  const current = normalizeMemberSupportActor(actor);
  // Starting one stays with organization staff; the server refuses a
  // Steward who holds the role in a chapter only.
  return canConfigureMemberSupport(current) && HANDOFF_INITIATOR_HATS.includes(current.selectedHat);
}

// A Steward who holds the role in a chapter only can be sent a handoff.
// The page asks the server for the ones they are part of and opens Handoffs
// unless it refused (handoffParty). A server that does not admit them yet
// refuses, and the page stays as it was; a read that only failed opens the
// panel with its own retry.
/** @typedef {{ staff?: boolean, configurationStaff?: boolean, handoffParty?: boolean, supportAccess?: { mode?: string } } | null | undefined} HandoffDeskModel */
/** @param {HandoffDeskModel} model */
export function asksForOwnHandoffs(model) {
  return Boolean(model?.staff && !model.configurationStaff && model.supportAccess?.mode === "steward");
}

/** @param {unknown} error */
export function handoffListRefused(error) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "42501";
}

/** @param {HandoffDeskModel} model */
export function canOpenMemberHandoffs(model) {
  return Boolean(model?.configurationStaff || model?.handoffParty);
}

// The server answers a member, a receiver or a role that is no longer right
// with one "not found", so the words name both people.
export const HANDOFF_PEOPLE_CHANGED = "HANDOFF_PEOPLE_CHANGED";
/** @param {unknown} error */
export function handoffPeopleChanged(error) {
  return typeof error === "object" && error !== null && "code" in error
    && (error.code === "P0002" || error.code === HANDOFF_PEOPLE_CHANGED);
}

/** @param {unknown} value */
export function stewardsNotifiedCount(value) {
  return Number.isInteger(value) && Number(value) >= 0 ? Number(value) : null;
}

// Only the server issues alert attempts. Treat older or malformed rows as
// readable, but never manufacture an expected attempt from the checklist.
export function alertUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value) ? value : null;
}

/** @typedef {{ attemptId?: string | null, alertedAt?: string | null }} AlertAttempt */

/**
 * Which alert a checklist, or the answer to a send, stands for: the server's
 * attempt, and the time it went out. Null for a checklist that sent none.
 * @param {AlertAttempt | null | undefined} row
 * @returns {AlertAttempt | null}
 */
export function attemptOf(row) {
  const attempt = { attemptId: row?.attemptId ?? null, alertedAt: row?.alertedAt ?? null };
  return attempt.attemptId || attempt.alertedAt ? attempt : null;
}

/**
 * Does the stored text hold these typed notes and ticks? Where newer
 * notes were saved meanwhile, the server stores the alert's words first and the
 * others below them. It drops control characters, which a paste can carry.
 * Notes that are only spaces are held by nothing: then nothing was typed.
 * @param {{ notes: string, completedSteps: readonly number[] }} stored
 * @param {{ notes: string, completedSteps: readonly number[] }} typed
 */
export function holdsTypedWork(stored, typed) {
  const lines = (/** @type {string} */ notes) => notes.split(/\r\n|\r|\n/).map((line) => line.replace(/[^\P{Cc}\t]/gu, "").trim()).filter(Boolean);
  const words = lines(typed.notes);
  const kept = new Set(lines(stored.notes));
  return words.length > 0 && words.every((line) => kept.has(line))
    && typed.completedSteps.every((step) => stored.completedSteps.includes(step));
}

/**
 * Are these the same alert? A database that names no attempts yet
 * tells two alerts on one checklist apart only by their time.
 * @param {AlertAttempt | null | undefined} one
 * @param {AlertAttempt | null | undefined} other
 */
export function sameAttempt(one, other) {
  const a = attemptOf(one), b = attemptOf(other);
  if (!a || !b) return a === b;
  return a.attemptId && b.attemptId ? a.attemptId === b.attemptId : a.alertedAt === b.alertedAt;
}

/** @param {AlertAttempt & { id: string }} row */
export const alertPairKey = (row) => `${row.id}:${row.attemptId ?? row.alertedAt}`;

function safeChecklist(row) {
  const scenario = EMERGENCY_SCENARIOS.find((item) => item.id === row?.scenario);
  if (!row?.id || !scenario) return null;
  const completed = [...new Set(array(row.completedSteps))].filter((step) => Number.isInteger(step)
    && step >= 0 && step < scenario.steps.length);
  return {
    id: row.id,
    memberUserId: row.memberUserId || null,
    memberLabel: String(row.memberLabel || "Worker"),
    scenario: row.scenario,
    status: ["draft", "alerted", "resolved"].includes(row.status) ? row.status : "draft",
    completedSteps: completed,
    notes: String(row.notes || ""),
    attemptId: alertUuid(row.attemptId),
    alertedAt: row.alertedAt || null,
    // How many people the latest urgent alert notified; null when the
    // server did not say (an alert sent before the count existed).
    stewardsNotified: stewardsNotifiedCount(row.stewardsNotified),
    resolvedAt: row.resolvedAt || null,
    updatedAt: row.updatedAt || null,
  };
}

function safeAccommodation(row) {
  if (!row?.id) return null;
  return {
    id: row.id,
    memberUserId: row.memberUserId || null,
    memberLabel: String(row.memberLabel || "Worker"),
    requestType: String(row.requestType || "other"),
    description: String(row.description || ""),
    status: ACCOMMODATION_STATUSES.includes(row.status) ? row.status : "submitted",
    staffNote: String(row.staffNote || ""),
    canReview: row.canReview === true,
    submittedAt: row.submittedAt || null,
    resolvedAt: row.resolvedAt || null,
    updatedAt: row.updatedAt || null,
  };
}

function safeHrContact(row) {
  if (!row?.id) return null;
  return {
    id: row.id,
    memberUserId: row.memberUserId || null,
    memberLabel: String(row.memberLabel || "Worker"),
    writtenByMe: row.writtenByMe === true,
    channel: ["email", "phone", "meeting", "letter", "portal", "other"].includes(row.channel)
      ? row.channel : "other",
    purpose: String(row.purpose || ""),
    disposition: HR_CONTACT_DISPOSITIONS.includes(row.disposition) ? row.disposition : "planned",
    note: String(row.note || ""),
    occurredAt: row.occurredAt || null,
    followUpOn: row.followUpOn || null,
    createdAt: row.createdAt || null,
  };
}

function safeMentorshipPair(row) {
  if (!row?.id) return null;
  return {
    id: row.id,
    mentorUserId: row.mentorUserId || null,
    menteeUserId: row.menteeUserId || null,
    mentorLabel: String(row.mentorLabel || "Mentor"),
    menteeLabel: String(row.menteeLabel || "Mentee"),
    status: MENTORSHIP_STATUSES.includes(row.status) ? row.status : "active",
    startedOn: row.startedOn || null,
    endedOn: row.endedOn || null,
    outcome: String(row.outcome || ""),
    goals: array(row.goals).filter((goal) => goal?.id && goal?.title).map((goal) => ({
      id: goal.id,
      title: String(goal.title),
      completed: Boolean(goal.completed),
      completedAt: goal.completedAt || null,
    })),
    notes: array(row.notes).filter((note) => note?.id).map((note) => ({
      id: note.id,
      authorLabel: String(note.authorLabel || "Participant"),
      body: String(note.body || ""),
      createdAt: note.createdAt || null,
    })),
  };
}

function safeHandoff(row) {
  if (!row?.id || !row?.memberId) return null;
  return {
    id: row.id,
    memberId: row.memberId,
    memberName: String(row.memberName || "Worker").slice(0, 200),
    fromStewardId: row.fromStewardId || null,
    fromStewardName: String(row.fromStewardName || "Unassigned").slice(0, 200),
    toStewardId: row.toStewardId || null,
    toStewardName: String(row.toStewardName || "Steward").slice(0, 200),
    direction: ["incoming", "outgoing", "overseen"].includes(row.direction) ? row.direction : "overseen",
    status: ["pending", "acknowledged", "declined", "cancelled"].includes(row.status) ? row.status : "pending",
    note: String(row.note || "").slice(0, 2000),
    canAcknowledge: Boolean(row.canAcknowledge),
    canDecline: Boolean(row.canDecline),
    canCancel: Boolean(row.canCancel),
    createdAt: row.createdAt || null,
    acknowledgedAt: row.acknowledgedAt || null,
    resolvedAt: row.resolvedAt || null,
  };
}

export function normalizeMemberHandoffs(value) {
  return {
    items: array(value?.items).map(safeHandoff).filter(Boolean),
    nextCursor: value?.nextCursor || null,
  };
}

// The workspace read returns every member's rows to anyone who HOLDS a
// staff role, whatever hat they wear. Unless the staff hat is worn (with MFA),
// the page reads "my records", so it keeps only the viewer's own rows and the
// counts of those rows. The server read still sends the other rows; narrowing
// it to the worn hat is a migration (see the record).
function ownAccommodationSummary(accommodations) {
  const count = (statuses) => accommodations.filter((item) => statuses.includes(item.status)).length;
  return {
    total: accommodations.length,
    open: count(["submitted", "under_review"]),
    approved: count(["approved"]),
    denied: count(["denied"]),
    withdrawn: count(["withdrawn"]),
  };
}

export function normalizeMemberSupportWorkspace(snapshot, actor) {
  const current = normalizeMemberSupportActor(actor);
  if (!snapshot || snapshot.state === "empty" || !current.selectedOrganizationId) {
    return { ...EMPTY_MEMBER_SUPPORT_WORKSPACE };
  }
  if (snapshot.organizationId !== current.selectedOrganizationId) {
    return { ...EMPTY_MEMBER_SUPPORT_WORKSPACE, state: "unauthorized" };
  }
  const staff = Boolean(snapshot.staff && canManageMemberSupport(current));
  const details = !staff || current.selectedHat === "steward";
  const own = (memberUserId) => details && (staff || memberUserId === current.userId);
  const accommodations = array(snapshot.accommodations).map(safeAccommodation).filter((item) => item && own(item.memberUserId));
  // Missing aggregate values stay withheld. Never coerce a privacy null to 0.
  const protectedCount = (value) => value != null && value !== "" && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  const supportAccess = {
    mode: staff ? (current.selectedHat === "steward" ? "steward" : "totals") : "member",
    hasCoveringSteward: snapshot.supportAccess?.hasCoveringSteward === true ? true
      : snapshot.supportAccess?.hasCoveringSteward === false ? false : null,
  };
  return {
    state: snapshot.state === "ready" ? "ready" : "error",
    organizationId: snapshot.organizationId,
    viewerUserId: current.userId,
    // The normal workspace can fall back to Member. A copy requires positive
    // evidence of both the reader and the projection from this same read.
    ...(snapshot.memberCopyAvailable === true && snapshot.state === "ready"
      && snapshot.staff === false && snapshot.supportAccess?.mode === "member"
      && actor?.selectedHat === "member" && canReadMemberSupport(current)
      && snapshot.memberUserId === current.userId
      && typeof snapshot.organizationName === "string" && snapshot.organizationName.trim()
      && typeof snapshot.memberDisplayName === "string" && snapshot.memberDisplayName.trim()
      && Array.isArray(snapshot.emergencyChecklists) && Array.isArray(snapshot.hrContacts)
      ? {
        memberCopyAvailable: true,
        memberUserId: snapshot.memberUserId,
        memberDisplayName: snapshot.memberDisplayName,
        organizationName: snapshot.organizationName,
      } : {}),
    staff,
    configurationStaff: staff && canConfigureMemberSupport(current),
    supportAccess,
    supportSummary: staff && supportAccess.mode === "totals" ? {
      floor: Math.max(25, Number(snapshot.supportSummary?.floor) || 25),
      accommodations: protectedCount(snapshot.supportSummary?.accommodations),
      hrContacts: protectedCount(snapshot.supportSummary?.hrContacts),
      emergencyAlerts: protectedCount(snapshot.supportSummary?.emergencyAlerts),
    } : null,
    emergencyChecklists: array(snapshot.emergencyChecklists).map(safeChecklist)
      .filter((item) => details && item && (!item.memberUserId || own(item.memberUserId))),
    accommodations,
    accommodationSummary: staff ? {
      total: protectedCount(snapshot.accommodationSummary?.total),
      open: protectedCount(snapshot.accommodationSummary?.open),
      approved: protectedCount(snapshot.accommodationSummary?.approved),
      denied: protectedCount(snapshot.accommodationSummary?.denied),
      withdrawn: protectedCount(snapshot.accommodationSummary?.withdrawn),
    } : ownAccommodationSummary(accommodations),
    hrDirectory: snapshot.hrDirectory?.id ? {
      id: snapshot.hrDirectory.id,
      name: String(snapshot.hrDirectory.name || ""),
      title: String(snapshot.hrDirectory.title || ""),
      department: String(snapshot.hrDirectory.department || ""),
      email: String(snapshot.hrDirectory.email || ""),
      phone: String(snapshot.hrDirectory.phone || ""),
      hours: String(snapshot.hrDirectory.hours || ""),
      notes: String(snapshot.hrDirectory.notes || ""),
      enabled: snapshot.hrDirectory.enabled !== false,
    } : null,
    // Staff only, the HR contact exists but is hidden from members.
    hrDirectoryHidden: Boolean(staff && !snapshot.hrDirectory?.id && snapshot.hrDirectoryHidden === true),
    hrContacts: array(snapshot.hrContacts).map(safeHrContact).filter((item) => item && own(item.memberUserId)),
    onboardingProgram: array(snapshot.onboardingProgram).filter((step) => step?.id && (staff || step.active !== false)).map((step) => ({
      id: step.id,
      title: String(step.title || "Step"),
      description: String(step.description || ""),
      position: Number(step.position || 0),
      active: step.active !== false,
    })),
    onboardingPlan: snapshot.onboardingPlan?.id ? {
      id: snapshot.onboardingPlan.id,
      memberUserId: snapshot.onboardingPlan.memberUserId || current.userId,
      status: String(snapshot.onboardingPlan.status || "not_started"),
      completedStepIds: unique(snapshot.onboardingPlan.completedStepIds),
      startedAt: snapshot.onboardingPlan.startedAt || null,
      completedAt: snapshot.onboardingPlan.completedAt || null,
      assignedByLabel: String(snapshot.onboardingPlan.assignedByLabel || ""),
    } : null,
    onboardingRoster: staff ? array(snapshot.onboardingRoster) : [],
    mentorshipPairs: array(snapshot.mentorshipPairs).map(safeMentorshipPair)
      .filter((pair) => details && pair && (staff || pair.mentorUserId === current.userId || pair.menteeUserId === current.userId)),
    // The members this steward may record an HR contact for.
    hrTargets: staff ? array(snapshot.hrTargets).filter((id) => typeof id === "string" && id) : [],
    mentorshipDirectory: array(snapshot.mentorshipDirectory).filter((person) => staff && person?.userId).map((person) => ({
      userId: person.userId,
      label: String(person.label || "Worker"),
      chapterId: person.chapterId || null,
    })),
    handoffs: current.selectedHat === "member"
      ? { items: [], nextCursor: null }
      : normalizeMemberHandoffs(snapshot.handoffs),
  };
}
