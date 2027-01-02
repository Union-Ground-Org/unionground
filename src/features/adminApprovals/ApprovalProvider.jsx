import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Dialog } from "../../components/Dialog.jsx";
import { BusyButton } from "../../components/BusyControls.jsx";
import { runBusyWrite, useBusyScope } from "../../lib/busyWrite.js";
import { isFeatureEnabled } from "../../lib/featureSwitches.js";
import { useGroupTimeZones, usePersonTimeZone } from "../../lib/groupTimeZones.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { LANGUAGE_NAME_KEYS } from "../../lib/languages.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import "./approvals.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

export const ApprovalContext = createContext(null);
const decline = () => false;

export function useApprovalsEnabled() {
  return Boolean(useContext(ApprovalContext));
}

// Bind the offer to the original form submission, including the actor and
// chapter. Never turn an ordinary permission failure into an approval request.
export function useApprovalOffer() {
  return useContext(ApprovalContext)?.offer ?? decline;
}

export function decisionMessage(hint) {
  if (hint === "requester-session-ended") return "admin.approval.ended";
  if (hint === "export-hourly-limit") return "admin.approval.hourly";
  if (hint === "export-row-limit") return "admin.approval.tooLarge";
  return null;
}

// Direct and approved exports use the same SQL limits. Without a hint,
// the two 54000 failures differ only in the message.
export function exportLimitMessage(error) {
  if (error?.code !== "54000") return null;
  if (error.hint === "export-hourly-limit" || error.hint === "export-row-limit") return decisionMessage(error.hint);
  return decisionMessage(error.message?.includes("per hour") ? "export-hourly-limit" : "export-row-limit");
}

export function approvalHint(error) {
  const hint = error?.hint ?? error?.code;
  return ["admin-approval-required", "second-admin-required", "no-approver"].includes(hint) ? hint : null;
}

export function ApprovalProvider({ data, client, sessionKey, children }) {
  const member = data.member;
  const enabled = Boolean(client && member?.id && isFeatureEnabled(data.organizationConfiguration, "features.admin_desk.two_person_rule"));
  const scope = JSON.stringify([enabled, sessionKey, member?.id, member?.organizationId, member?.chapterId, data.roles, member?.organizationRoles]);
  const { generation, isCurrent } = useBusyScope(scope);
  const [prompt, setPrompt] = useState(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const offer = useCallback((error, request) => {
    const hint = approvalHint(error);
    if (!enabled || !isCurrent(generation) || !hint) return false;
    setPrompt({ request, hint, generation });
    return true;
  }, [enabled, generation, isCurrent]);
  useEffect(() => { setPrompt(null); }, [generation]);
  const value = enabled ? { client, userId: member.id, member, chapterDirectory: data.chapterDirectory, generation, isCurrent, offer, refresh, revision } : null;
  return <ApprovalContext.Provider value={value}>
    {children}
    {enabled && prompt?.generation === generation && <ApprovalDialog key={generation} {...prompt} onClose={() => setPrompt(null)} />}
  </ApprovalContext.Provider>;
}

export async function approvalRpc(call) {
  // Only the list is a read. Even retrieving a snapshot consumes it.
  const { error, data } = await call;
  if (error) throw error;
  if (!data) throw new Error("Missing approval result");
  return data;
}

export async function listApprovals(client) {
  const data = await withLoadDeadline(approvalRpc(client.rpc("list_admin_approval_requests", {})));
  if (!Array.isArray(data.requests)) throw new Error("Missing approval list");
  return data;
}

export function useApprovalDate() {
  const { lang, regionalFormats } = useLang();
  const zone = usePersonTimeZone();
  return value => formatGroupMoment(value, lang, zone, regionalFormats);
}

export function ApprovalSubject({ request, chapters, units, schedules }) {
  const { t } = useLang();
  const date = useApprovalDate();
  const { member, chapterDirectory } = useContext(ApprovalContext);
  const zones = useGroupTimeZones()?.zones;
  const { kind, targetName, chapterId, inviteName, inviteEmail, unitId, locale, exportKind, domains, format, from, to, scheduleId } = request;
  const chapter = chapterId && (request.chapterName || chapters?.find(item => item.id === chapterId)?.name
    || chapterDirectory?.find(item => item.id === chapterId)?.name
    || zones?.chapters?.find(item => item.chapterId === chapterId)?.name
    || (chapterId === member.chapterId && member.chapterName !== chapterId && member.chapterName));
  const unit = request.unitName || units?.find(item => item.id === unitId && item.chapterId === chapterId)?.name
    || zones?.units?.find(item => item.unitId === unitId && item.chapterId === chapterId)?.name;
  const schedule = scheduleId && (request.scheduleName || schedules?.find(item => item.id === scheduleId)?.title);
  const subject = kind === "full_export" ? exportKind : kind;
  return <strong>{t(`admin.approval.${subject}`, {
    name: targetName || inviteName || t(kind === "invite_admin" ? "admin.approval.invitee" : "admin.approval.member"),
    chapter: chapter || t("admin.approval.chapter"),
  })}
    {inviteEmail && <> · {inviteEmail}</>}
    {unitId && <> · {unit ? t("admin.approval.unit", { unit }) : t("admin.approval.unnamedUnit")}</>}
    {schedule && <> · {schedule}</>}
    {locale && <> · {LANGUAGE_NAME_KEYS[locale] ? t(LANGUAGE_NAME_KEYS[locale]) : locale}</>}
    {domains && <> · {domains.map(domain => t(`records.domain.${domain}`)).join(", ")} · {format.toUpperCase()}</>}
    {from && <> · {t("records.from")}: {date(from)}</>}
    {to && <> · {t("records.to")}: {date(to)}</>}
  </strong>;
}

export function Waiting({ request }) {
  const { t } = useLang();
  const names = request.approvers.map(person => person.name || t("admin.approval.anAdmin"));
  return <span className="xus-chip xus-chip--note xus-chip--wrap">
    {t("admin.approval.waiting")} · {names.length ? t("admin.approval.who", { names: names.join(", ") }) : t("admin.approval.no_approver")}
  </span>;
}

// Keep the write receipt even when the follow-up read fails. A retry then
// reloads only the list; a lost write response reuses the original key.
export async function askForApproval(context, request, attempt) {
  const { client, refresh, generation, isCurrent } = context;
  const { kind, chapterId, targetUserId, details } = request;
  let id = attempt.id;
  try {
    if (!id) {
      const result = await approvalRpc(client.rpc("request_admin_approval", {
        p_kind: kind, p_target_user: targetUserId ?? null, p_chapter_id: chapterId ?? null,
        p_details: details ?? {}, p_request_key: attempt.key,
      }));
      if (result.required === false) return { failure: "changed" };
      id = result.request?.id;
      if (!id) throw new Error("Missing request");
      if (!isCurrent(generation)) return null;
      refresh();
    }
    const list = await listApprovals(client);
    const listed = list.requests.find(row => row.id === id);
    if (!list.enabled || !listed) throw new Error("Request unavailable");
    if ((kind === "grant_chapter_admin" || kind === "grant_organization_admin") &&
      (listed.kind !== kind || listed.targetUserId !== targetUserId || (listed.chapterId ?? null) !== (chapterId ?? null))) {
      throw new Error("Unexpected grant");
    }
    return { listed };
  } catch (error) {
    const failure = id ? "listFailed" : ["second-admin-required", "no-approver"].includes(error?.hint) ? error.hint : "askFailed";
    return { key: attempt.key, id, failure };
  }
}

export function ApprovalStatus({ listed, children }) {
  const { userId } = useContext(ApprovalContext);
  const { t } = useLang();
  const [now, setNow] = useState(Date.now);
  const deadline = listed.status === "pending" ? Date.parse(listed.expiresAt) : NaN;
  useEffect(() => {
    if (!(deadline > now)) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline, now]);
  if (listed.status !== "pending") return t(`admin.approval.${listed.status}`);
  if (deadline <= Math.max(now, Date.now())) return t("admin.approval.expired");
  const blocked = decisionMessage(listed.decisionHint);
  if (blocked) return t(blocked);
  return <>
    {listed.requestedBy !== userId ? t("admin.approval.existing") : <Waiting request={listed} />}
    {children}
  </>;
}

function ApprovalDialog({ request, hint, onClose }) {
  const context = useContext(ApprovalContext);
  const { t } = useLang();
  const date = useApprovalDate();
  const lock = useRef(new Set());
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(() => ({ key: crypto.randomUUID() }));
  const { listed, failure } = attempt;
  function ask() {
    return runBusyWrite(lock, "ask", async () => {
      setBusy(true);
      try {
        const next = await askForApproval(context, request, attempt);
        if (next && context.isCurrent(context.generation)) setAttempt(next);
      } finally { setBusy(false); }
    });
  }
  const blocked = failure || hint;
  const retry = ["askFailed", "listFailed"].includes(failure);
  return <Dialog title={t("admin.approval.title")} onClose={onClose} beforeClose={() => !busy} closeBlocked={busy}>
    <div className="admin-approvals">
      <ApprovalSubject request={{ ...request, ...request.details }} />
      {listed ? <SpokenMessage as="div">
        <ApprovalStatus listed={listed}>
          <p>{t("admin.approval.expires", { date: date(listed.expiresAt) })}</p>
        </ApprovalStatus>
      </SpokenMessage> : <>
        <p role={failure ? "alert" : "status"}>{t(`admin.approval.${blocked.replaceAll("-", "_")}`)}</p>
        {(retry || blocked === "admin-approval-required") &&
          <BusyButton className="xus-btn xus-btn--go xus-btn--wrap" type="button" pending={busy} onClick={ask}>
            {t(retry ? "app.tryAgain" : "admin.approval.ask")}
          </BusyButton>}
      </>}
    </div>
  </Dialog>;
}
