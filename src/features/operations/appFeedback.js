// Area 1. The database authenticates the operator and projects only
// consented contact details. Never spread a database row into UI state.
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { webFeedbackRpc } from "../appFeedback/appFeedbackSender.js";
import { STAFF_PLANES } from "../../lib/staffPlanes.js";
import { CHAPTER_OFFICE_ROLES } from "../../lib/chapterOfficeRoles.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const instant = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const text = (value) => typeof value === "string" && value.trim().length > 0;
const nullableText = (value) => value === null || typeof value === "string";
const CONTEXT = ["screen", "platform", "appVersion", "device", "system", "browser", "language", "role", "union"];
// Every role the server can store a feedback row under, built from the
// website's own role lists so a new desk or office is named here the day it
// ships. A role the lists do not know yet is shown as an unknown role: never
// hidden, and never a failed page.
const ROLE_LABEL_KEYS = Object.freeze(Object.fromEntries([
  ["member", "demo.hatMember"],
  ...STAFF_PLANES.map((plane) => [plane.key, plane.labelKey]),
  ["organizer", "demo.hatOrganizer"],
  ...CHAPTER_OFFICE_ROLES.map((role) => [role, `pulse.hats.${role}`]),
]));
export const APP_FEEDBACK_ROLES = Object.freeze(Object.keys(ROLE_LABEL_KEYS));
const UNKNOWN_ROLE_LABEL_KEY = "operations.appFeedback.unknownRole";

function appFeedbackRoleLabelKey(role) {
  return Object.hasOwn(ROLE_LABEL_KEYS, role) ? ROLE_LABEL_KEYS[role] : UNKNOWN_ROLE_LABEL_KEY;
}

const cursorOf = (row) => (row && UUID.test(row.id) && instant(row.createdAt) ? { id: row.id, createdAt: row.createdAt } : null);

function shapeRow(row) {
  if (!row || !UUID.test(row.id) || !text(row.body) || !instant(row.createdAt)
    || (row.readAt !== null && !instant(row.readAt)) || typeof row.demo !== "boolean"
    || CONTEXT.some((key) => !text(row[key]))
    || !nullableText(row.replyName) || !nullableText(row.replyEmail)) return null;
  return {
    id: row.id, body: row.body, ...Object.fromEntries(CONTEXT.map((key) => [key, row[key]])),
    roleLabelKey: appFeedbackRoleLabelKey(row.role),
    demo: row.demo, createdAt: row.createdAt, readAt: row.readAt,
    replyName: row.demo ? null : row.replyName, replyEmail: row.demo ? null : row.replyEmail,
  };
}

function failure(error) {
  if (error?.code === "42501") return "refused";
  if (["PGRST202", "42883"].includes(error?.code)) return "unavailable";
  return "error";
}

export function createOperatorFeedbackApi(client) {
  return {
    async read(before = null) {
      if (!client?.rpc) return { state: "unavailable" };
      try {
        const { data, error } = await withLoadDeadline(() => webFeedbackRpc(client, "get_operator_app_feedback", {
          p_before_created_at: before?.createdAt ?? null, p_before_id: before?.id ?? null,
        }));
        if (error) return { state: failure(error) };
        if (data?.released === false) return { state: "off" };
        if (data?.released !== true || !Array.isArray(data.rows) || typeof data.hasOlder !== "boolean"
          || data.rows.length > 50 || (data.hasOlder && data.rows.length === 0)) return { state: "error" };
        // A malformed row is left out and counted, so the rest of the page still
        // shows. The next page starts after the last row the server sent.
        const rows = data.rows.map(shapeRow).filter(Boolean);
        const skipped = data.rows.length - rows.length;
        const older = data.hasOlder ? cursorOf(data.rows.at(-1)) ?? cursorOf(rows.at(-1)) : null;
        if (new Set(rows.map((row) => row.id)).size !== rows.length || (data.hasOlder && !older)) return { state: "error" };
        return { state: rows.length || skipped ? "ready" : "empty", rows, skipped, hasOlder: data.hasOlder, older };
      } catch {
        return { state: "error" };
      }
    },
    async markRead(id) {
      if (!client?.rpc) return { ok: false, reason: "unavailable" };
      try {
        const { data, error } = await withLoadDeadline(() => webFeedbackRpc(client, "mark_operator_app_feedback_read", { p_id: id }));
        if (error) return { ok: false, reason: failure(error) };
        return data?.id === id && instant(data.readAt)
          ? { ok: true, readAt: data.readAt } : { ok: false, reason: "error" };
      } catch {
        return { ok: false, reason: "error" };
      }
    },
  };
}
