import { useContext, useEffect, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { canDownloadDirectoryCsv, saveDirectoryCsv } from "../../lib/saveDirectoryCsv.js";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { downloadOrganizationExport } from "../../lib/institutionalRecordsApi.js";
import { invitationErrorKey } from "../../lib/adminInvitationApi.js";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { usePersonTimeZone } from "../../lib/groupTimeZones.js";
import { ApprovalContext, ApprovalSubject, Waiting, approvalRpc, decisionMessage, exportLimitMessage, listApprovals, useApprovalDate } from "./ApprovalProvider.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const oneOff = row => ["filtered", "member_directory_csv"].includes(row.exportKind);
const external = row => ["invite_admin", "reset_admin_mfa"].includes(row.kind);
const pending = row => ["pending", "approved"].includes(row.status);

// The database does the grants and exports. Only these two operations need
// a second step, with the deciding Admin's own authority and the saved fields.
async function finishApproval(api, row) {
  if (row.kind === "invite_admin") {
    await api.inviteMember({
      fullName: row.inviteName, email: row.inviteEmail, initialRole: "admin",
      chapterId: row.chapterId, locale: row.locale, unitId: row.unitId,
    });
    return "admin.invitationAccepted";
  }
  const result = await api.resetMfa(row.targetUserId);
  return result?.audited === false ? "admin.mfaResetAuditGap"
    : result?.notified !== true ? "admin.mfaResetUnnotified"
      : result?.removed ? "admin.mfaResetNotified" : "admin.mfaResetNone";
}

function failureKey(error, action, row) {
  if (action === "download") return error?.code === "42501" ? "admin.approval.downloadFailed" : "admin.approval.downloadUnknown";
  if (action === "finish") {
    if (!error?.code || ["reset-failed", "auth-service-unavailable", "service-unavailable", "delivery-status-unavailable"].includes(error.code)) return "admin.approval.failed";
    if (row.kind === "invite_admin") return invitationErrorKey(error);
    if (error?.code === "partial-reset") return "admin.mfaResetPartial";
    return error?.code === "not-permitted" ? "admin.mfaResetDenied" : "admin.mfaResetFailed";
  }
  if (error?.hint === "requester-session-ended") return "admin.approval.ended";
  const limit = exportLimitMessage(error);
  if (limit) return limit;
  if (error?.code === "42501") return "admin.approval.denied";
  return "admin.approval.failed";
}

export function ApprovalsCard({ api, ownExport = null, chapters, units, schedules }) {
  const context = useContext(ApprovalContext);
  if (!context) return null;
  return <ApprovalList key={context.generation} api={api} ownExport={ownExport} chapters={chapters} units={units} schedules={schedules} {...context} />;
}

function ApprovalList({ api, ownExport, chapters, units, schedules, client, userId, generation, isCurrent, refresh, revision }) {
  const { t, lang } = useLang();
  const date = useApprovalDate();
  const timeZone = usePersonTimeZone();
  const lock = useRef(new Set());
  const active = useRef(true);
  const [list, setList] = useState(null);
  const [writing, setWriting] = useState(false);
  const [awaitingRefresh, setAwaitingRefresh] = useState(false);
  const busy = writing || awaitingRefresh;
  const [feedback, setFeedback] = useState(null);
  const [limit, setLimit] = useState(6);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    active.current = true;
    window.addEventListener("focus", refresh);
    return () => { active.current = false; window.removeEventListener("focus", refresh); };
  }, [refresh]);
  useEffect(() => {
    let live = true;
    listApprovals(client).then(result => {
      if (live) { setNow(Date.now()); setList(result); }
    }, () => { if (live) setList({ failed: true }); }).finally(() => {
      if (live) setAwaitingRefresh(false);
    });
    return () => { live = false; };
  }, [client, revision]);
  useEffect(() => {
    const deadlines = (list?.requests || []).map(row => Date.parse(pending(row) ? row.expiresAt : row.downloadExpiresAt)).filter(ms => ms > now);
    if (!deadlines.length) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(...deadlines) - Date.now()));
    return () => clearTimeout(timer);
  }, [list, now]);

  function act(row, action) {
    return runBusyWrite(lock, "approval", async () => {
      const args = { p_request_id: row.id };
      setFeedback(null);
      // Retrieving the snapshot spends the requester's only download.
      if (action === "download" && row.exportKind === "member_directory_csv" && !canDownloadDirectoryCsv()) {
        setFeedback({ failed: true, key: "pulse.downloadError" });
        return;
      }
      setWriting(true);
      try {
        let key;
        if (action === "download") {
          const payload = await approvalRpc(client.rpc("download_admin_approval_export", args));
          // Navigating away must not discard the only copy of a consumed snapshot.
          if (row.exportKind === "filtered") downloadOrganizationExport(payload, { lang, timeZone });
          else if (!saveDirectoryCsv(payload.csv).downloaded) {
            if (active.current) setFeedback({ failed: true, key: "pulse.downloadError" });
            return;
          }
          key = "admin.approval.downloaded";
        } else {
          const result = action === "finish" ? row : (await approvalRpc(action === "cancel"
            ? client.rpc("cancel_admin_approval", args)
            : client.rpc("decide_admin_approval", { ...args, p_approve: action === "approve" }))).request;
          if (result.id !== row.id || result.kind !== row.kind) throw new Error("Approval changed");
          key = `admin.approval.${result.status}`;
          if (["approve", "finish"].includes(action) && result.status === "approved" && external(result) && result.decidedBy === userId) {
            action = "finish";
            // Never start an HTTP mutation under a replacement session.
            if (!isCurrent(generation)) return;
            key = await finishApproval(api, result);
          }
        }
        if (active.current) setFeedback({ key });
      } catch (error) {
        if (active.current) setFeedback({ failed: true, key: failureKey(error, action, row), removed: error?.removed, total: error?.total });
      } finally {
        // Keep old rows readable but never replay their actions while the
        // post-write read is in flight.
        if (active.current) { setWriting(false); setAwaitingRefresh(true); refresh(); }
      }
    });
  }

  if (list?.enabled === false) return null;
  const rows = (list?.requests || []).filter(row => ownExport
    ? row.requestedBy === userId && row.exportKind === ownExport
    : row.requestedBy === userId || row.canDecide || row.decisionHint || (row.status === "approved" && row.decidedBy === userId));
  const button = (row, action) => <BusyButton type="button" className="xus-btn" pending={busy}
    onClick={() => act(row, action)}>{t(`admin.approval.${action}`)}</BusyButton>;
  if (ownExport && !feedback && list?.enabled && !rows.length) return null;
  const body = <div className="xus-cardbody admin-approvals">
    {feedback && <SpokenMessage urgent={feedback.failed}>{t(feedback.key, feedback)}</SpokenMessage>}
    {!list ? <p role="status">{t("admin.approval.loading")}</p> : list.failed ? <div role="alert">
      <p>{t("admin.approval.listFailed")}</p>
      <button type="button" className="xus-btn" onClick={refresh}>{t("app.tryAgain")}</button>
    </div> : <>
      {list.admins === 1 && <p className="xus-note" role="status">{t("admin.approval.second_admin_required")}</p>}
      {!rows.length && <p>{t("admin.approval.empty")}</p>}
      {rows.slice(0, limit).map(row => {
        const mine = row.requestedBy === userId;
        const expired = pending(row) && Date.parse(row.expiresAt) <= now;
        const blocked = decisionMessage(row.decisionHint);
        const canDownload = mine && oneOff(row) && row.status === "used";
        return <div className="xus-row" key={row.id}>
          <div className="xus-rowmain">
            <ApprovalSubject request={row} chapters={chapters} units={units} schedules={schedules} />
            <p>{t("admin.approval.by", { name: row.requestedByName || t("admin.approval.anAdmin"), date: date(row.requestedAt) })}</p>
            {expired ? <p>{t("admin.approval.expired")}</p> : <>
              {pending(row) && <p>{t("admin.approval.expires", { date: date(row.expiresAt) })}</p>}
              {blocked ? <p role="status">{t(blocked)}</p>
                : mine && row.status === "pending" ? <Waiting request={row} />
                  : row.status !== "pending" && <p>{t(`admin.approval.${row.status}`)}</p>}
              {canDownload && (Date.parse(row.downloadExpiresAt) > now ? <>
                <p>{t("admin.approval.until", { date: date(row.downloadExpiresAt) })}</p>
                {button(row, "download")}
              </> : <p>{t("admin.approval.unavailable")}</p>)}
              <div className="xus-btnrow">
                {row.status === "pending" && mine && row.canCancel && button(row, "cancel")}
                {row.status === "pending" && !mine && row.canDecide && !blocked && <>
                  {button(row, "approve")}{button(row, "refuse")}
                </>}
                {row.status === "approved" && !mine && row.decidedBy === userId && external(row) && button(row, "finish")}
              </div>
            </>}
          </div>
        </div>;
      })}
      {rows.length > limit && <button type="button" className="xus-btn xus-show-more" onClick={() => setLimit(limit + 6)}>
        {t("coordinator.showMore", { count: rows.length - limit })}
      </button>}
      <BusyButton className="xus-btn" type="button" pending={busy} onClick={refresh}>{t("admin.approval.refresh")}</BusyButton>
    </>}
  </div>;
  return ownExport ? body : <article className={`${PLANE_CARD_CLASS} xus-card`} aria-label={t("admin.approval.title")}>
    <header className="xus-cardhead"><h3 className="xus-cardttl">{t("admin.approval.title")}</h3></header>
    {body}
  </article>;
}
