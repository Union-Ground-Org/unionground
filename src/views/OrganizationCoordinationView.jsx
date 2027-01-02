import "../components/field.css";
import { approvalHint, useApprovalOffer, useApprovalsEnabled } from "../features/adminApprovals/ApprovalProvider.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { classifyCoordinationRefusal } from "../features/coordination/adapter.js";
import { canRecordChapterlessOutreach } from "../features/coordination/authorization.js";
import { coordinationIntentTouchesExtensions } from "../features/coordination/contract.js";
import { SHELL_LOAD_DEADLINE_MS, withLoadDeadline } from "../lib/loadDeadline.js";
import { useKeptAgain } from "../lib/keptDrafts.jsx";
import { OrganizationCoordinationDesk, OutreachComposer } from "../features/coordination/ui/OrganizationCoordinationDesk.jsx";
import { BusyButton } from "../components/BusyControls.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { usePageExplainerAccess } from "../features/pageExplainers/access.js";
import { runBusyWrite } from "../lib/busyWrite.js";
import { rpcRefusalKey } from "../lib/rpcErrorText.js";
import { buildXlsxWorkbook, XLSX_MIME } from "../lib/xlsxWorkbook.js";
import {
  coordinationExtensionsScope,
  createWiredCoordinationAdapter,
  useCoordinationActor,
  useCoordinationDirectoryExtensions,
} from "../lib/mi1CoordinationWiring.js";
import SpokenMessage from "../components/SpokenMessage.jsx";

const DATASET_EXPORTS_SWITCH = "features.automation.scheduled_dataset_exports";

const RECORD_UNAVAILABLE = new Set([
  "active coalition campaign unavailable",
  "active organization network unavailable",
  "chapter unavailable",
  "coalition work item unavailable",
  "coordination conversation unavailable",
  "coordination invitation unavailable",
  "coordination parent unavailable",
  "coordination resource lane unavailable",
  "member unavailable",
  "organization participant unavailable",
  "mobilization campaign unavailable",
  "partner organization unavailable",
  "public chapter section unavailable",
  "public chapter page unavailable",
]);

function coordinationRefusal(error) {
  if (classifyCoordinationRefusal(error) === "mfa_required") return "coordination.noticeMfaRequired";
  if (error?.code === "42501" && error.message === "mission participation required") {
    return "coordination.noticeJoinMission";
  }
  if (error?.code === "23000" && error.message === "chapter profile changed since load") {
    return "coordination.noticeChapterProfileChanged";
  }
  if (error?.code === "23000" && error.message === "network profile changed since load") {
    return "coordination.noticeNetworkProfileChanged";
  }
  if (error?.code === "22023" && error.message === "chapter profile unavailable") {
    return "coordination.noticeChapterProfileUnavailable";
  }
  if (error?.code === "22023" && RECORD_UNAVAILABLE.has(error.message)) {
    return "coordination.noticeRecordUnavailable";
  }
  if (error?.code === "23514" && ["coverage schedule window unavailable", "coverage override window unavailable"].includes(error.message)) {
    return "coordination.noticeCoverageWindow";
  }
  return rpcRefusalKey(error, "coordination.noticeSaveFailed");
}

// The XLSX workbook is built in the browser from the same rows the server
// returned as `table` (REQ-UG-SCHEDULED-EXPORTS-PARITY-20261001; old
// agency exports offered csv and xlsx).
function exportWorkbookRows(table) {
  const columns = Array.isArray(table?.columns) ? table.columns : [];
  const rows = Array.isArray(table?.rows) ? table.rows : [];
  return [columns, ...rows.map((row) => (Array.isArray(row) ? row : []))];
}

export function downloadCoordinationExport(payload, { xlsx = false } = {}) {
  if (!payload?.content || !payload?.filename || typeof document === "undefined"
    || typeof globalThis.URL?.createObjectURL !== "function"
    || (xlsx && !Array.isArray(payload?.table?.columns))) {
    throw new Error("export download unavailable");
  }
  const body = xlsx ? buildXlsxWorkbook([{ name: "Export", rows: exportWorkbookRows(payload.table) }]) : payload.content;
  const url = globalThis.URL.createObjectURL(new Blob([body], { type: xlsx ? XLSX_MIME : payload.mimeType || "text/plain" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = xlsx ? payload.filename.replace(/\.(csv|json)$/, ".xlsx") : payload.filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  globalThis.URL.revokeObjectURL(url);
}

// How many same-scope refreshes in a row may fail while the last ready desk stays
// on screen marked stale. Past this the page takes the whole-page unavailable
// state, so a desk is never kept indefinitely on data no refresh can confirm.
export const COORDINATION_STALE_REFRESH_LIMIT = 3;

// The authority a painted desk was loaded under: the canonical actor without its
// sessionScope stamp. Resolving a pending scope to the SAME organization, user,
// hat, roles, chapter and MFA state is not an authorization change; any
// difference in those is, and it keeps failing closed.
function coordinationAuthorityKey(actor) {
  const { sessionScope: _sessionScope, ...authority } = actor || {};
  return JSON.stringify(authority);
}

// Outcomes a same-scope refresh may ride out on the kept desk: a thrown load
// (the shell deadline or a transport failure) or the adapter's generic "error".
// Every other non-ready answer (unauthorized, mfa_required, empty, unavailable)
// is the server's word about this session and replaces the desk.
function transientRefreshFailure(next) {
  return next?.state === "error";
}

export function OrganizationCoordinationView({ actor, client, api = null, loadDeadlineMs = SHELL_LOAD_DEADLINE_MS }) {
  const { actor: scopedActor, retryScope } = useCoordinationActor(client, actor);
  const adapter = useMemo(() => api || createWiredCoordinationAdapter(client), [api, client]);
  if (canRecordChapterlessOutreach(scopedActor)) {
    return <ChapterlessOutreach key={coordinationAuthorityKey(scopedActor)} actor={scopedActor} adapter={adapter} />;
  }
  return <ChapterCoordination client={client} scopedActor={scopedActor} retryScope={retryScope}
    adapter={adapter} loadDeadlineMs={loadDeadlineMs} />;
}

function ChapterlessOutreach({ actor, adapter }) {
  const { t } = useLang();
  const [request, setRequest] = useState({ after: null });
  const [page, setPage] = useState(null);
  const loading = page?.request !== request;
  const failed = !loading && page.failed;
  const campaigns = page?.campaigns || [];
  usePageExplainerAccess({ coordinationManage: false, coordinationOutreach: campaigns.length > 0 });

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const next = await adapter.loadChapterlessOutreachCampaigns(actor, request.after);
        if (!current) return;
        setPage((prior) => {
          const rows = new Map((request.after ? prior?.campaigns : [])?.map((row) => [row.id, row]));
          for (const row of next.campaigns) rows.set(row.id, row);
          return { request, campaigns: [...rows.values()], nextCampaignId: next.nextCampaignId };
        });
      } catch {
        if (current) setPage((prior) => ({ ...prior, request, failed: true }));
      }
    }
    void load();
    return () => { current = false; };
  }, [actor, adapter, request]);

  async function save(input, publish) {
    try {
      const result = await adapter.outreach(actor, input);
      if (result?.recorded !== true) throw new Error("outreach was not confirmed");
      publish({ key: "coordination.noticeOutreachRecorded", ok: true });
    } catch (error) {
      publish({ key: coordinationRefusal(error), ok: false });
    }
  }

  return <div className="screen sg-controls" data-mi1-surface="organization-coordination">
    <section className="coord-desk" aria-labelledby="coordination-title">
      <header className="coord-header"><div>
        <h1 id="coordination-title">{t("nav.coordination")}</h1>
        <p className="coord-intro">{t("coordination.outreachChapterlessIntro")}</p>
      </div></header>
      {loading && <p className="coord-state" role="status">{t("coordination.outreachCampaignsLoading")}</p>}
      {failed && <SpokenMessage className="coord-notice">{t("coordination.outreachCampaignsFailed")}</SpokenMessage>}
      {!loading && !failed && !campaigns.length &&
        <SpokenMessage className="coord-state">{t("coordination.outreachCampaignsEmpty")}</SpokenMessage>}
      {failed && <BusyButton type="button" className="coord-button coord-button--secondary"
        onClick={() => setRequest({ after: request.after })}>{t("coordination.stateRetry")}</BusyButton>}
      <OutreachComposer campaigns={campaigns} onOutreach={save}
        onSearchMembers={(query) => adapter.searchMembers(actor, query)} />
      {!failed && page?.nextCampaignId && <BusyButton pending={loading} type="button"
        className="coord-button coord-button--secondary" onClick={() => setRequest({ after: page.nextCampaignId })}>
        {t("coordination.outreachCampaignsMore")}
      </BusyButton>}
    </section>
  </div>;
}

function ChapterCoordination({ client, scopedActor, retryScope, adapter, loadDeadlineMs }) {
  const offerApproval = useApprovalOffer();
  const approvalsEnabled = useApprovalsEnabled();
  const canRequestSchedule = ["admin", "vp"].includes(scopedActor.selectedHat)
    && scopedActor.organizationRoles.includes(scopedActor.selectedHat);
  const { t } = useLang();
  const [model, setModel] = useState(null);
  const [status, setStatus] = useState("loading");
  const [busy, setBusy] = useState(false);
  const [paging, setPaging] = useState(false);
  const [pagingMessages, setPagingMessages] = useState(false);
  // The notice is held as a catalogue key and translated where it is painted, so
  // it reads in the reader's language and follows a language switch.
  const [notice, setNotice] = useState("");
  const [recordFailure, setRecordFailure] = useState(null);
  // A record read can supersede a write's feedback while that write is pending.
  const recordFailureRevision = useRef(0);
  const clearRecordFailure = useCallback(() => {
    recordFailureRevision.current += 1;
    setRecordFailure(null);
  }, []);
  const [stale, setStale] = useState(false);
  // REQ-UG-SCHEDULED-EXPORTS-PARITY-20261001: whether the restored export
  // datasets are offered. A read failure keeps the registered default (off);
  // the server refuses them whenever the switch is off either way.
  const [datasetExportsEnabled, setDatasetExportsEnabled] = useState(false);
  useEffect(() => {
    if (typeof client?.rpc !== "function") return undefined;
    let active = true;
    Promise.resolve(client.rpc("get_member_organization_configuration", {}))
      .then((result) => {
        if (active && !result?.error) setDatasetExportsEnabled(result?.data?.switches?.[DATASET_EXPORTS_SWITCH] === true);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [client]);
  const request = useRef(0);
  // The authority key of the actor the painted desk was loaded under, and how
  // many same-scope refreshes in a row have failed on top of it.
  const deskedAuthority = useRef(null);
  const staleFailures = useRef(0);
  // The projection the desk currently has painted — `organization|user`, the same
  // key coordinationExtensionsScope() gives the directory projection — or null
  // when the desk is not on screen at all. Held in a ref because `load` must stay
  // a callback over [adapter, scopedActor, loadDeadlineMs] only: reading the
  // model from state would put it in those dependencies and re-issue the load on
  // every model change.
  const desked = useRef(null);
  // `busy` is "a desk-wide write is in flight", and it is now raised from two
  // places, so it is counted rather than assigned: run() below holds it across
  // its mutation, its reload and its projection refresh, and a suppressed reload
  // raises it on its own. Assigning would clear it when the inner load() settled
  // and re-enable every control while refreshExtensions() was still running.
  const writes = useRef(0);
  const markBusy = useCallback((delta) => {
    writes.current = Math.max(0, writes.current + delta);
    setBusy(writes.current > 0);
  }, []);
  // The mount below loads the read-only snapshot only. The partner directory,
  // invitations, badges, activity and mapping projection comes from a separate
  // adapter method the desk's explicit control calls once per visit, because the
  // RPC behind it records a 'directory_viewed' audit row.
  const { extensions, loadExtensions, refreshExtensions } = useCoordinationDirectoryExtensions(adapter, scopedActor);

  const load = useCallback(async () => {
    const id = ++request.current;
    const scope = coordinationExtensionsScope(scopedActor);
    // A reload for the projection ALREADY on screen is a refresh, and a refresh
    // keeps the desk. This callback is rebuilt and re-invoked every time
    // useCoordinationActor replaces the scoped actor — which it does at least
    // twice per mount, once when get_my_chapter_memberships answers — and
    // re-entering "loading" there took OrganizationCoordinationDesk's
    // `status === "loading"` early return and UNMOUNTED a desk the operator was
    // already reading: the focused control left the document mid-interaction and
    // the browser dropped focus on <body>.
    //
    // What may be kept is decided by the SCOPE, never by mere readiness.
    // mergeCoordinationScope overwrites the actor's organizationId with the row
    // the server names as selected, so the very same replacement can also be an
    // organization — or, at the same organization, a user — switch, and the desk
    // derives its tabs and its staff rights from the actor while rendering
    // whatever model is in state. Keeping the previous scope's records painted
    // there is one tenant's data under another tenant's authority, the leak
    // src/lib/mi1CoordinationWiring.js guards the directory projection against.
    // So a reload for a different scope blanks and takes the loading state
    // exactly as before; only the same-scope refresh is suppressed, and it says
    // so through the desk-wide busy flag, which is the one signal an operator
    // pressing Try again still has.
    const refresh = desked.current === scope;
    const authority = coordinationAuthorityKey(scopedActor);
    // Membership discovery can refresh the same desk without superseding a write.
    if (!refresh || deskedAuthority.current !== authority) clearRecordFailure();
    // A failed refresh may keep the painted desk (marked stale, with a retry)
    // only when it is the same projection under the same authority. A scope or
    // authorization change still blanks on failure, exactly as before.
    const keepOnFailure = () => refresh
      && deskedAuthority.current === authority
      && staleFailures.current < COORDINATION_STALE_REFRESH_LIMIT;
    if (refresh) markBusy(1);
    else {
      desked.current = null;
      deskedAuthority.current = null;
      staleFailures.current = 0;
      setStale(false);
      setModel(null);
      setStatus("loading");
    }
    const fail = (next) => {
      if (keepOnFailure()) {
        staleFailures.current += 1;
        setStale(true);
        return;
      }
      desked.current = null;
      deskedAuthority.current = null;
      staleFailures.current = 0;
      setStale(false);
      if (next) setModel(next);
      setStatus(next?.state || "error");
    };
    try {
      const next = await withLoadDeadline(adapter.load(scopedActor), loadDeadlineMs);
      if (id !== request.current) return;
      if (transientRefreshFailure(next)) {
        fail(next);
        return;
      }
      // The one status the desk renders its data view for, and it renders it only
      // with an organization on the model.
      const ready = next.state === "ready" && next.organizationId;
      desked.current = ready ? scope : null;
      deskedAuthority.current = ready ? authority : null;
      staleFailures.current = 0;
      setStale(false);
      setModel(next);
      setStatus(next.state);
    } catch {
      if (id !== request.current) return;
      fail(null);
    } finally {
      if (refresh) markBusy(-1);
    }
  }, [adapter, clearRecordFailure, loadDeadlineMs, markBusy, scopedActor]);

  useEffect(() => {
    load();
    return () => { request.current += 1; };
  }, [load]);
  useKeptAgain("coordination:", () => { load(); refreshExtensions(); });

  const authority = coordinationAuthorityKey(scopedActor);
  const runNow = useCallback(async (intent, label, operation, applyResult, publish, recordId) => {
    const startedAtRevision = recordFailureRevision.current;
    markBusy(1);
    setNotice("");
    setRecordFailure(null);
    let confirmed = false;
    try {
      const result = await operation();
      const key = typeof label === "function" ? label(result) : label;
      confirmed = true;
      if (publish) publish({ key, ok: true, result });
      else setNotice(key);
      await load();
      // The mount snapshot is not the whole desk: accepting an invitation, awarding
      // mission activity, saving a directory profile, setting a network permission,
      // assigning a participant or executing a mapping plan all change fields the
      // deferred projection owns, and that projection is latched for the visit — so
      // without this the desk kept showing the pre-mutation invitation, activity,
      // directory or job state and a second press on an already-accepted invitation
      // failed. Only those intents refresh: COORDINATION_MUTATION_EXTENSION_TOUCH
      // is the declaration, so a partner message or an export cannot inherit a
      // writing directory_viewed row. refreshExtensions() is still a no-op until
      // the operator has asked for the projection.
      if (coordinationIntentTouchesExtensions(intent)) await refreshExtensions();
      if (applyResult) applyResult(result);
      return true;
    } catch (error) {
      const needsApproval = intent === "runExport" && recordId && !confirmed && approvalsEnabled && approvalHint(error);
      if (needsApproval && canRequestSchedule && startedAtRevision === recordFailureRevision.current && offerApproval(error, {
        kind: "full_export", scheduleName: model?.records?.find(record => record.id === recordId)?.title,
        details: { exportKind: "coordination_schedule", scheduleId: recordId },
      })) return false;
      if (publish) {
        if (!confirmed) {
          const networkProfileConflict = intent === "saveProfile"
            && error?.code === "23000"
            && error.message === "network profile changed since load";
          if (networkProfileConflict) {
            publish({ ok: false, conflict: true, pendingRefresh: true });
            const refreshed = await refreshExtensions();
            const refreshedProfile = refreshed
              ? ((refreshed.directory || []).find((entry) => entry.organizationId === scopedActor.selectedOrganizationId) || null)
              : null;
            publish({
              key: refreshed ? "coordination.noticeNetworkProfileChanged" : "coordination.noticeNetworkProfileChangedUnloaded",
              ok: false,
              conflict: true,
              refreshedProfile,
              refreshFailed: !refreshed,
            });
          } else {
            const code = String(error?.code ?? "");
            const confirmedRefusal = /^[0-9A-Z]{5}$/.test(code) || code.startsWith("PGRST");
            publish({ key: coordinationRefusal(error), ok: false, unanswered: !confirmedRefusal });
          }
        }
        return confirmed;
      }
      const key = needsApproval && !canRequestSchedule ? "admin.approval.scheduleAdmin" : coordinationRefusal(error);
      if (recordId && !confirmed) {
        if (startedAtRevision === recordFailureRevision.current) setRecordFailure({ recordId, authority, key });
      } else setNotice(key);
      return false;
    } finally {
      markBusy(-1);
    }
  }, [authority, load, markBusy, refreshExtensions, offerApproval, approvalsEnabled, canRequestSchedule, model?.records, scopedActor.selectedOrganizationId]);
  // Synchronous desk-wide write lock (record 8435): the desk's controls stay
  // focusable while a write runs, so a second activation before React commits
  // busy is refused here; a refused call resolves undefined, read as not done.
  const busyWriteRef = useRef(new Set());
  const run = useCallback(
    (intent, label, operation, applyResult = null, publish = null, recordId = null) => runBusyWrite(busyWriteRef, "desk", () => runNow(intent, label, operation, applyResult, publish, recordId)),
    [runNow],
  );

  function publishOutcomeOrDeskNotice(publish) {
    return (outcome) => {
      const handled = publish?.(outcome);
      if (handled !== true) setNotice(typeof handled === "string" ? handled : outcome.key);
    };
  }

  const loadMore = useCallback(async () => {
    if (!model?.nextRecordsCursor || paging) return;
    clearRecordFailure();
    setPaging(true);
    setNotice("");
    try {
      const page = await adapter.loadMore(scopedActor, model.nextRecordsCursor);
      setModel((current) => {
        if (!current) return current;
        const byId = new Map(current.records.map((record) => [record.id, record]));
        for (const record of page.records) byId.set(record.id, record);
        return {
          ...current,
          records: [...byId.values()],
          nextRecordsCursor: page.nextRecordsCursor,
        };
      });
    } catch {
      setNotice("coordination.noticeOlderRecordsFailed");
    } finally {
      setPaging(false);
    }
  }, [adapter, clearRecordFailure, model?.nextRecordsCursor, paging, scopedActor]);

  const loadMoreMessages = useCallback(async () => {
    if (!model?.nextMessagesCursor || pagingMessages) return;
    setPagingMessages(true);
    setNotice("");
    try {
      const page = await adapter.loadMoreMessages(scopedActor, model.nextMessagesCursor);
      setModel((current) => {
        if (!current) return current;
        const byId = new Map(current.messages.map((message) => [message.id, message]));
        for (const message of page.messages) byId.set(message.id, message);
        return {
          ...current,
          messages: [...byId.values()],
          nextMessagesCursor: page.nextMessagesCursor,
        };
      });
    } catch {
      setNotice("coordination.noticeOlderMessagesFailed");
    } finally {
      setPagingMessages(false);
    }
  }, [adapter, model?.nextMessagesCursor, pagingMessages, scopedActor]);

  return (
    <div className="screen sg-controls" data-mi1-surface="organization-coordination">
      <OrganizationCoordinationDesk
        actor={scopedActor}
        model={model}
        datasetExportsEnabled={datasetExportsEnabled}
        extensions={extensions}
        onShowDirectoryExtensions={loadExtensions}
        memberSelectionScope={authority}
        onSearchMembers={adapter.searchMembers ? (query) => adapter.searchMembers(scopedActor, query) : null}
        onRetryScope={retryScope}
        status={status}
        busy={busy}
        paging={paging}
        pagingMessages={pagingMessages}
        notice={notice ? t(notice) : ""}
        recordFailure={recordFailure?.authority === authority ? { recordId: recordFailure.recordId, message: t(recordFailure.key) } : null}
        stale={stale}
        onRetry={() => { setRecordFailure(null); return load(); }}
        onLoadMore={loadMore}
        onLoadMoreMessages={loadMoreMessages}
        onCreate={(input, publish) => run("create", "coordination.noticeCreated", () => adapter.create(scopedActor, input), null, publish)}
        onJoin={(record) => run("join", "coordination.noticeJoined", () => adapter.join(scopedActor, record.id, record.kind === "committee" ? "committee_member" : "participant"), null, null, record.id)}
        onTransition={(record, transition, options) => run("transition",
          transition === "complete_objective"
            ? (result) => result?.alreadyCompleted ? "coordination.noticeObjectiveAlreadyCompleted" : "coordination.noticeObjectiveCompleted"
            : "coordination.noticeStatusUpdated",
          () => adapter.transition(scopedActor, record.id, transition, options),
          transition === "complete_objective"
            ? (result) => {
                if (!result?.transitioned && !result?.alreadyCompleted) return;
                setModel((current) => current ? {
                  ...current,
                  records: current.records.map((currentRecord) => currentRecord.id === record.id
                    ? { ...currentRecord, completedByCaller: true }
                    : currentRecord),
                } : current);
              }
            : null,
          null,
          record.id,
        )}
        onRespond={(record, accept, publish) => run("respond", accept ? "coordination.noticeInvitationAccepted" : "coordination.noticeInvitationDeclined", () => adapter.respond(scopedActor, record.id, accept), null, publishOutcomeOrDeskNotice(publish), record.id)}
        onMessage={(conversationId, body, publish) => run("message", "coordination.noticeMessageSent", () => adapter.message(scopedActor, conversationId, body), null, publish)}
        onRunExport={(record) => run("runExport", "coordination.noticeExportReady", () => adapter.runExport(scopedActor, record.id, record.config?.format), null, null, record.id)}
        onDownloadExport={(runId, format) => run("downloadExport", "coordination.noticeExportDownloaded", async () => {
          const payload = await adapter.loadExportPayload(scopedActor, runId);
          downloadCoordinationExport(payload, { xlsx: format === "xlsx" });
        })}
        onOutreach={(input, publish) => run("outreach", "coordination.noticeOutreachRecorded", () => adapter.outreach(scopedActor, input), null, publish)}
        onSaveProfile={(input, publish) => run("saveProfile", "coordination.noticeProfileSaved",
          () => adapter.saveProfile(scopedActor, input), null, publishOutcomeOrDeskNotice(publish))}
        onSetPermission={(input, publish) => run("setPermission", "coordination.noticePermissionSaved", () => adapter.setPermission(scopedActor, input), null, publish)}
        onResource={(input, publish) => run("resource", "coordination.noticeResourceSubmitted", () => adapter.resource(scopedActor, input), null, publish)}
        onRespondResource={(resourceId, accept, publish) => run("respondResource",
          accept ? "coordination.noticeResourceAccepted" : "coordination.noticeResourceDeclined",
          () => adapter.respondResource(scopedActor, resourceId, accept), null, publishOutcomeOrDeskNotice(publish))}
        onOpenSharedDocument={(resourceId) => adapter.loadSharedDocument(scopedActor, resourceId)}
        onInviteOrganization={(input, publish) => run("inviteOrganization", "coordination.noticeOrganizationInvited", () => adapter.inviteOrganization(scopedActor, input), null, publish)}
        onRespondParticipant={(recordId, accept, publish) => run("respondParticipant",
          accept ? "coordination.noticeInvitationAccepted" : "coordination.noticeInvitationDeclined",
          () => adapter.respondParticipant(scopedActor, recordId, accept), null, publishOutcomeOrDeskNotice(publish))}
        onAssignParticipant={(input, publish) => run("assignParticipant", "coordination.noticeMemberSelectionSaved", () => adapter.assignParticipant(scopedActor, input), null, publish)}
        onProposeCoalitionDecision={(input, publish) => run("proposeCoalitionDecision", "coordination.noticeCoalitionDecisionOpened", () => adapter.proposeCoalitionDecision(scopedActor, input), null, publish)}
        onVoteCoalitionDecision={(input, publish) => run("voteCoalitionDecision", "coordination.noticeCoalitionVoteSaved",
          () => adapter.voteCoalitionDecision(scopedActor, input), null, publishOutcomeOrDeskNotice(publish))}
        onReviewMergeMatch={(input, publish) => run("reviewMergeMatch", "coordination.noticeMatchReviewSaved", () => adapter.reviewMergeMatch(scopedActor, input), null, publish)}
        onExecuteMerge={(input) => run("executeMerge", "coordination.noticeMappingPlanExecuted", () => adapter.executeMerge(scopedActor, input))}
        onSaveChapterProfile={(input, publish) => run("saveChapterProfile", "coordination.noticeChapterProfileSaved",
          () => adapter.saveChapterProfile(scopedActor, input), null, (outcome) => {
            // Keep the confirmation when the refreshed profile remounts its editor.
            if (outcome.ok || !publish) setNotice(outcome.key);
            else publish(outcome);
          })}
        onSaveMicrositeSection={(input, publish) => run("saveMicrositeSection", "coordination.noticeMicrositeSectionSaved", () => adapter.saveMicrositeSection(scopedActor, input), null, publish)}
        onSaveMicrositePage={(input, publish) => run("saveMicrositePage", "coordination.noticeMicrositePageSaved", () => adapter.saveMicrositePage(scopedActor, input), null, publish)}
        onAttachPublicPageDocument={(input, publish) => run("attachPublicPageDocument", "coordination.noticePublicDocumentAttached", () => adapter.attachPublicPageDocument(scopedActor, input), null, publish)}
        onTakeOverPublicPage={(input, publish) => run("takeOverPublicPage", "coordination.noticePublicPageOwnershipUpdated", () => adapter.takeOverPublicPage(scopedActor, input), null, publish)}
        onRecommendCoverage={(chapterId) => adapter.recommendCoverage(scopedActor, chapterId)}
      />
    </div>
  );
}
