// The rest of My work on the website (area 5): the
// person's forms to finish, open reminders, votes not yet cast, confirmed
// appointments that have not ended, and open cases, chosen by the same rules
// as the phone's one list (apps/mobile/src/lib/myWorkKinds.ts), from the data
// the website already loads. Each row opens its kind's own page. Where the rows
// sit on the Work page is decided there; this file only picks and dates them.
import { zoneDay } from "./zoneTime.js";

export const MY_WORK_OTHER_HREFS = Object.freeze({
  form: "/m/forms",
  reminder: "/m/messages",
  vote: "/m/voting",
  appointment: "/m/appointments",
  case: "/m/cases",
});

// The phone's order of kinds after tasks (apps/mobile/src/lib/myWorkFilters.ts).
const MY_WORK_OTHER_KINDS = Object.freeze(["case", "form", "reminder", "vote", "appointment"]);

const FORM_STATUSES_TO_FINISH = new Set(["draft", "returned"]);
const REMINDER_STATUSES_DONE_WITH = new Set(["completed", "cancelled"]);
const DAY = /^\d{4}-\d{2}-\d{2}/u;

function calendarDay(value) {
  const match = DAY.exec(String(value ?? ""));
  return match ? match[0] : null;
}

function instantMs(value) {
  const ms = Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : null;
}

function row(kind, id, title, place, due) {
  return { kind, key: `${kind}:${id}`, title, place, due, href: MY_WORK_OTHER_HREFS[kind] };
}

/**
 * A case's due day: the earlier of its step deadline and its filing deadline.
 */
export function caseDueDay(item) {
  return caseDue(item).due;
}

// `earliest` marks a winning filing date that has a law source: the first day it
// can be due, not a definite last day (1A). Never set
// it from the date. The ordinary deadline wins a tie. `estimate` marks a winning
// filing date without a law source: it can be counted from the day the case was
// opened.
function caseDue(item) {
  const ordinary = calendarDay(item?.nextDeadline?.kind === "step" ? item.nextDeadline.dueOn : item?.deadlineValue);
  const filing = calendarDay(item?.ulpDeadline);
  if (filing && (!ordinary || filing < ordinary)) return { due: filing, earliest: Boolean(item.ulpSource), estimate: !item.ulpSource };
  return { due: ordinary, earliest: false };
}

/**
 * Rows for the rest of My work.
 * @param {{ forms?: any[], reminders?: any[] | null, planItems?: any[], appointments?: any[], cases?: any[] }} data
 * @param {{ zone: string, nowMs: number, words: {
 *   form: (form: any) => { title: string, place: string },
 *   reminder: (item: any) => { title: string, place: string },
 *   vote: (item: any) => { title: string, place: string },
 *   appointment: (item: any) => { title: string, place: string },
 *   case: (item: any) => { title: string, place: string },
 * } }} options
 */
export function myWorkOtherRows(data, { zone, nowMs, words }) {
  const rows = [];
  for (const item of data.cases ?? []) {
    if (String(item?.status ?? "").toLowerCase() !== "active") continue;
    const { title, place } = words.case(item);
    const { due, earliest, estimate } = caseDue(item);
    rows.push({ ...row("case", item.id, title, place, due), earliest, estimate });
  }
  for (const form of data.forms ?? []) {
    if (!FORM_STATUSES_TO_FINISH.has(form?.status)) continue;
    const { title, place } = words.form(form);
    // A form has no due day; it sits with the undated work until it is sent.
    rows.push(row("form", form.id, title, place, null));
  }
  for (const item of data.reminders ?? []) {
    if (REMINDER_STATUSES_DONE_WITH.has(item?.status)) continue;
    const { title, place } = words.reminder(item);
    rows.push(row("reminder", item.id, title, place, zoneDay(item.remindAt, zone)));
  }
  for (const item of data.planItems ?? []) {
    if (item?.kind !== "ballot" || item.closed || item.participated) continue;
    const closes = instantMs(item.closesAt);
    if (closes !== null && closes <= nowMs) continue;
    const { title, place } = words.vote(item);
    rows.push(row("vote", item.id, title, place, zoneDay(item.closesAt, zone)));
  }
  for (const item of data.appointments ?? []) {
    if (item?.status !== "confirmed") continue;
    const ends = instantMs(item.endsAt);
    if (ends !== null && ends <= nowMs) continue;
    const { title, place } = words.appointment(item);
    rows.push(row("appointment", item.id, title, place, zoneDay(item.startsAt, zone)));
  }
  // By due day, undated last; then by kind in the phone's order, then by key.
  return rows.sort((left, right) => (left.due ?? "9999") < (right.due ?? "9999") ? -1 : (left.due ?? "9999") > (right.due ?? "9999") ? 1
    : MY_WORK_OTHER_KINDS.indexOf(left.kind) - MY_WORK_OTHER_KINDS.indexOf(right.kind)
      || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
}

/** The kinds that get a chip beside Tasks: those present, in order. */
export function myWorkOtherChipKinds(rows) {
  const present = new Set(rows.map((item) => item.kind));
  return MY_WORK_OTHER_KINDS.filter((kind) => present.has(kind));
}
