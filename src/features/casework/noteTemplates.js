import { sourceStepDeadline } from "../../lib/caseNextDeadline.js";
import { t } from "../../lib/i18n.js";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { formatZoneInstant, isTimeZone } from "../../lib/zoneTime.js";

export const CASE_NOTE_MAX_LENGTH = 4000;

const TEMPLATE_KEYS = [
  ["intake", "casework.noteTemplate.intake.label", [
    "casework.noteTemplate.intake.who",
    "casework.noteTemplate.intake.what",
    "casework.noteTemplate.intake.when",
    "casework.noteTemplate.intake.where",
    "casework.noteTemplate.intake.witnesses",
    "casework.noteTemplate.intake.remedy",
    "casework.noteTemplate.intake.nextStep",
  ]],
  ["meeting", "casework.noteTemplate.meeting.label", [
    "casework.noteTemplate.meeting.date",
    "casework.noteTemplate.meeting.attendees",
    "casework.noteTemplate.meeting.unionPosition",
    "casework.noteTemplate.meeting.employerResponse",
    "casework.noteTemplate.meeting.followUps",
  ]],
  ["response", "casework.noteTemplate.response.label", [
    "casework.noteTemplate.response.summary",
    "casework.noteTemplate.response.received",
    "casework.noteTemplate.response.deadlineImpact",
    "casework.noteTemplate.response.nextAction",
  ]],
  ["checkIn", "casework.noteTemplate.checkIn.label", [
    "casework.noteTemplate.checkIn.status",
    "casework.noteTemplate.checkIn.questions",
    "casework.noteTemplate.checkIn.followUpDate",
  ]],
];

export function caseNoteTemplateCopy(lang) {
  return {
    insert: t(lang, "casework.noteTemplate.insert"),
    limit: (max) => t(lang, "casework.noteTemplate.limit", { max }),
    tooLong: (max) => t(lang, "casework.noteTemplate.tooLong", { max }),
    handoff: t(lang, "casework.noteTemplate.handoff"),
    reference: t(lang, "casework.noteTemplate.reference"),
    step: t(lang, "casework.noteTemplate.step"),
    deadline: t(lang, "casework.noteTemplate.deadline"),
    zoneUnavailable: t(lang, "casework.noteTemplate.zoneUnavailable"),
    updates: t(lang, "casework.noteTemplate.updates"),
    checklist: t(lang, "casework.noteTemplate.checklist"),
    noDetails: t(lang, "casework.noteTemplate.noDetails"),
  };
}

export function caseNoteTemplates(lang) {
  return TEMPLATE_KEYS.map(([id, labelKey, promptKeys]) => {
    const label = t(lang, labelKey);
    const text = [label, ...promptKeys.map((key) => `${t(lang, key)}:`)].join("\n");
    return { id, label, text };
  });
}

const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu;
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/u;
const ZONED_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/iu;
const MACHINE_STEP_KEY = /^(?:(?=.+[_.].)\w+(?:\.\w+)*|step-?\d+)$/iu;

function summaryText(value) {
  return typeof value === "string" ? value.replace(UUID, "").replace(/\s+/gu, " ").trim() : "";
}

function stripMentionMarkers(text) {
  return text.replace(/@+/gu, "");
}

function updateExcerpt(value) {
  const text = stripMentionMarkers(summaryText(value));
  const chars = Array.from(text);
  return chars.length > 220 ? `${chars.slice(0, 219).join("").trimEnd()}…` : text;
}

function formatDeadline(deadline, lang, timeZone, copy) {
  const value = typeof deadline === "string" ? deadline : deadline?.dueAt ?? deadline?.dueOn;
  if (typeof value !== "string") return "";
  const zone = deadline?.timeZone ?? timeZone;
  if (CALENDAR_DAY.test(value)) {
    const day = formatCalendarDay(value, lang);
    return day ? `${day} (${isTimeZone(zone) ? zone : copy.zoneUnavailable})` : "";
  }
  // The calendar formatter checks the UTC year/month/day round trip. Apply
  // that check to the literal date in an instant too, before Date can roll it over.
  return isTimeZone(zone) && ZONED_INSTANT.test(value) && formatCalendarDay(value.slice(0, 10), lang)
    ? formatZoneInstant(value, lang, zone) || "" : "";
}

// recentUpdates is the loaded window, oldest first. A member-visible draft
// only quotes updates that the caller positively identifies as shared.
export function buildCaseHandoffDraft({
  caseRecord, currentStepLabel, nextDeadline, recentUpdates, openChecklistCount,
  lang = "en", timeZone, isMemberVisible = false,
} = {}) {
  const copy = caseNoteTemplateCopy(lang);
  const reference = summaryText(caseRecord?.reference);
  const step = summaryText(currentStepLabel);
  const deadline = formatDeadline(nextDeadline, lang, timeZone, copy);
  const details = [];
  if (reference) details.push(`${copy.reference}: ${reference}`);
  if (step && !MACHINE_STEP_KEY.test(step)) details.push(`${copy.step}: ${step}`);
  if (deadline) details.push(`${copy.deadline}: ${deadline}`);
  if (!isMemberVisible && Number.isInteger(openChecklistCount) && openChecklistCount >= 0) {
    details.push(`${copy.checklist}: ${openChecklistCount}`);
  }
  const updates = (Array.isArray(recentUpdates) ? recentUpdates : [])
    .filter((row) => !isMemberVisible || row?.memberVisible === true)
    .map((row) => updateExcerpt(typeof row === "string" ? row : row?.body))
    .filter(Boolean)
    .slice(-3);
  if (updates.length) details.push(`${copy.updates}:\n${updates.map((update) => `- ${update}`).join("\n")}`);
  // Loaded labels and references can contain mentions too. Only strip markers
  // from the generated text before it is appended to the user's existing draft.
  return stripMentionMarkers([copy.handoff, ...(details.length ? details : [copy.noDetails])].join("\n"));
}

// Staff desk updates come from the shared case notes, which the case's
// member can already read. Do not pull in private history or checklist data.
export function sharedCaseHandoffContext(item, currentStepLabel, { updatesUnavailable } = {}) {
  const timeZone = item.deadlineTimeZone ?? item.timeZone;
  const selected = item.nextDeadline;
  const stored = sourceStepDeadline(selected, item.openStepDeadlines ?? item.nextDeadlineCandidates?.steps);
  // The selected date can use a starting Eastern zone. A handoff uses the
  // source clock's own moment and zone, or omits the step deadline.
  const nextDeadline = selected?.kind === "step"
    ? (isTimeZone(stored?.time_zone) ? { dueAt: stored.due_at, timeZone: stored.time_zone } : null)
    : item.deadline || selected?.dueOn;
  return {
    caseRecord: { reference: item.reference },
    currentStepLabel,
    nextDeadline,
    timeZone,
    isMemberVisible: true,
    recentUpdates: updatesUnavailable || item.updatesUnavailable ? [] : (item.updates ?? [])
      .map(({ body }) => ({ body, memberVisible: true })),
  };
}

export function insertTemplateIntoDraft(currentDraft, templateText, maxLength = CASE_NOTE_MAX_LENGTH) {
  const draft = currentDraft ?? "";
  // Keep the whole prefix, including whitespace and explicit mention ranges.
  const separator = /\n[^\S\n]*\n[^\S\n]*$/u.test(draft) ? "" : /\n[^\S\n]*$/u.test(draft) ? "\n" : "\n\n";
  const body = draft.trim() ? `${draft}${separator}${templateText}` : templateText;
  if (body.length > maxLength) return { ok: false, reason: "too_long" };
  return { ok: true, body };
}
