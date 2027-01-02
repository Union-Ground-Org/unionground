import { useRoutedTab, RoutedTabLink, useWorkspace } from "../../../components/WorkspacePages.jsx";
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrivalCount, ChartArrival } from "../../../components/ChartArrival.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../../../lib/workspaceTheme.js";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { EmptyState, StateBlock } from "../../../components/Primitives.jsx";
import { PageHeader } from "../../../components/PageHeader.jsx";
import { zonedDateTimeInputToIso } from "../../../lib/localDateTime.js";
import { formatGroupMoment } from "../../../lib/i18n/zonedDates.js";
import { readOnBothClocks } from "../../../lib/i18n/readerMoment.js";
import { itemTimeZone, useGroupTimeZones, viewerTimeZone } from "../../../lib/groupTimeZones.js";
import { zoneChoicesKeeping, zonePlaceLabel } from "../../../lib/groupTimeZoneModel.js";
import {
  canManageCoordination,
  canPerformCoordinationIntent,
  networkLinksForCapability,
  NETWORK_CHILD_CAPABILITY,
  recordsForTab,
  visibleCoordinationTabs,
} from "../authorization.js";
import { COORDINATION_KINDS, COORDINATION_STAFF_HATS, EMPTY_COORDINATION_EXTENSIONS } from "../contract.js";
import { CoordinationMemberPicker } from "./CoordinationMemberPicker.jsx";
import { coordinationKindLabel, coordinationStatusLabel, coordinationTone } from "./coordinationLabels.js";
import { useLoneLastCard } from "../../../lib/loneLastCard.js";
import { CoordinationWorkflowPanels } from "./CoordinationWorkflowPanels.jsx";
import { CoordinationForm } from "./CoordinationForm.jsx";
import { StaffAuthoringHint } from "../../../components/StaffAuthoringHint.jsx";
import { useStickySideLayout } from "../../../lib/stickySideLayout.js";
import "./organizationCoordination.css";
import "./fern-organization-coordination.css";
import "./coordinationButtons.css";
import { usePageExplainerAccess } from "../../pageExplainers/access.js";
import { Chip } from "../../../components/Chip.jsx";
import { CoordinatorLoadingBody } from "../../../components/CoordinatorLoading.jsx";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

// UX-UG-COORDINATION-DESK-BODY-ENGLISH-ONLY-20260920: kind badges, record
// statuses and tab names read the catalogue. An unknown kind or status shows a
// readable unavailable label (coordinationLabels.js); an unknown tab keeps its
// authored label.
function catalogueLabel(t, key, fallback) {
  const label = t(key);
  return label === key ? fallback : label;
}

function tabLabelFor(t, tab) {
  return catalogueLabel(t, `coordination.tab.${tab.id}`, tab.label);
}

function CoordinationState({ title, body, action = null, embedded = false, announce = false }) {
  const workspace = useWorkspace();
  const Heading = workspace && !embedded ? "h1" : "h2";
  return (
    <EmptyState>
      <div className="coord-state-copy" role={announce ? "alert" : undefined}>
        <Heading>{title}</Heading>
        <p>{body}</p>
        {action}
      </div>
    </EmptyState>
  );
}

// "Dec 12, 2026, 9:00 AM EST – Dec 12, 2026, 5:00 PM EST".
// On the reader's clock, and on the record's own chapter's when that differs.
function coverageOverrideWindow(record, lang, t, viewerZone, recordZone) {
  return readOnBothClocks((zone) => {
    const start = formatGroupMoment(record.config?.startsAt, lang, zone);
    const end = formatGroupMoment(record.config?.endsAt, lang, zone);
    return start && end ? t("coordination.overrideWindow", { start, end }) : "";
  }, viewerZone, recordZone);
}

// Coverage overrides read in the order they apply; every other record keeps its
// place. Overrides fill the slots overrides held, earliest window first.
function overridesByWindow(records) {
  const time = (record) => Date.parse(record.config?.startsAt ?? "") || Number.POSITIVE_INFINITY;
  const overrides = records.filter((record) => record.kind === "coverage_override").sort((a, b) => time(a) - time(b));
  let next = 0;
  return records.map((record) => (record.kind === "coverage_override" ? overrides[next++] : record));
}

// A long description no longer makes its card, and
// so its whole row, several lines taller than its neighbours. It shows three
// lines and offers the rest behind "Show more"; the full text stays in the
// page for screen readers either way.
function CardSummary({ text }) {
  const { t } = useLang();
  const id = useId();
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || open) return undefined;
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, open]);
  return (
    <>
      <p ref={ref} id={id} className="coord-card__summary" data-open={open ? "" : undefined}>{text}</p>
      {(clipped || open) && (
        <button type="button" className="coord-card__more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((value) => !value)}>
          {t(open ? "coordination.summaryLess" : "coordination.summaryMore")}
        </button>
      )}
    </>
  );
}

function RecordCard({ actor, record, staff, busy, onJoin, onTransition, onRespond, onRunExport, failure }) {
  const { t, lang } = useLang();
  const zones = useGroupTimeZones()?.zones;
  const overrideWindow = record.kind === "coverage_override" ? coverageOverrideWindow(record, lang, t, viewerTimeZone(zones), itemTimeZone(zones, record)) : "";
  const [outcome, setOutcome] = useState(null);
  // The export RPC narrows to coordinator/admin/vp even though canManageCoordination
  // admits every staff hat, so this one control reads the intent table instead of
  // the desk-wide `staff` flag the other card actions use.
  const canRunExport = canPerformCoordinationIntent(actor, "runExport");
  const invitation = staff
    && record.status === "requested"
    && record.partnerOrganizationId === actor.selectedOrganizationId;
  const governedByCoalitionVote = record.kind === "coalition_work_item";
  const owned = record.organizationId === actor.selectedOrganizationId;
  return (
    <article className="coord-card">
      <div className="coord-card__head">
        <span className="coord-badge">{coordinationKindLabel(t, record.kind)}</span>
        <Chip tone={coordinationTone(record.status)} className="coord-status" data-status={record.status}>{coordinationStatusLabel(t, record.status)}</Chip>
      </div>
      <h3>{record.title}</h3>
      {/* An override's window is the one fact a steward needs. */}
      {overrideWindow && <p className="coord-card__window">{overrideWindow}</p>}
      {record.summary && <CardSummary text={record.summary} />}
      {/* A coalition work item deliberately offers no unilateral control: the
          card below suppresses Activate and Complete for this kind. Say so on
          the card, so the empty action row reads as a governance rule and not
          as a missing permission or a broken record. */}
      {governedByCoalitionVote && ["draft", "paused"].includes(record.status) && (
        <p className="coord-muted coord-card__note">{t("coordination.coalitionVoteGoverned")}</p>
      )}
      <div className="coord-card__actions">
        {["mission", "committee", "network_conversation", "coalition_campaign"].includes(record.kind) && ["active", "invited"].includes(record.status) && (
          <BusyButton type="button" className="coord-button coord-button--secondary" pending={busy} onClick={() => onJoin(record)}>
            {t("coordination.cardJoin")}
          </BusyButton>
        )}
        {record.kind === "network_export_schedule" && canRunExport && record.status === "active" && (
          <BusyButton type="button" className="coord-button" pending={busy} onClick={() => onRunExport(record)}>
            {t("coordination.cardRunExport")}
          </BusyButton>
        )}
        {record.kind === "mission_objective" && record.status === "active" && record.completedByCaller && (
          <span className="coord-status">
            {t("coordination.objectiveCompleted")}
          </span>
        )}
        {record.kind === "mission_objective" && record.status === "active" && !record.completedByCaller && (
          <BusyButton type="button" className="coord-button" pending={busy} onClick={() => onTransition(record, "complete_objective", { points: Number(record.config?.points || 10) })}>
            {t("coordination.completeObjective")}
          </BusyButton>
        )}
        {staff && owned && !governedByCoalitionVote && ["draft", "paused"].includes(record.status) && (
          <BusyButton type="button" className="coord-button" pending={busy} onClick={() => onTransition(record, record.kind === "microsite_page" ? "publish" : "activate")}>{record.kind === "microsite_page" ? t("coordination.cardPublish") : t("coordination.cardActivate")}</BusyButton>
        )}
        {staff && owned && !governedByCoalitionVote && record.kind !== "mission_objective" && record.status === "active" && (
          <BusyButton type="button" className="coord-button coord-button--secondary" pending={busy} onClick={() => onTransition(record, "complete")}>{t("coordination.cardComplete")}</BusyButton>
        )}
        {invitation && (
          <>
            <BusyButton type="button" className="coord-button" pending={busy} onClick={() => { setOutcome(null); onRespond(record, true, (next) => { setOutcome(next); return true; }); }}>{t("coordination.cardAccept")}</BusyButton>
            <BusyButton type="button" className="coord-button coord-button--secondary" pending={busy} onClick={() => { setOutcome(null); onRespond(record, false, (next) => { setOutcome(next); return true; }); }}>{t("coordination.cardDecline")}</BusyButton>
          </>
        )}
      </div>
      {outcome && <SpokenMessage className={`${outcome.ok ? "coord-form-feedback" : "coord-form-feedback__error"} coord-card__outcome`} urgent={!outcome.ok}>{t(outcome.key)}</SpokenMessage>}
      {failure && <p className="coord-form-feedback__error coord-card__failure" role="alert">{failure}</p>}
    </article>
  );
}

function timeValueToMinutes(value) {
  const [hours, minutes] = String(value || "0:00").split(":").map((part) => parseInt(part, 10) || 0);
  return hours * 60 + minutes;
}

function coverageEndMinuteFromForm(timeValue, endsEndOfDay) {
  if (endsEndOfDay) return 1440;
  const minutes = timeValueToMinutes(timeValue);
  // type="time" cannot express 24:00; midnight on the end field is end-of-day.
  return minutes === 0 ? 1440 : minutes;
}

// REQ-UG-SCHEDULED-EXPORTS-PARITY-20261001: the old agency-exports
// datasets. They are offered only while the organization switch is on (the
// server refuses them otherwise), and the directory only to admin/vp hats,
// matching the server's role check.
const EXPORT_DATASETS = Object.freeze([
  "coordination_records", "members_directory", "events", "resources", "knowledge_articles", "broadcast_log",
]);

function exportDatasetsFor(actor, datasetExportsEnabled) {
  if (!datasetExportsEnabled) return ["coordination_records"];
  const directory = ["admin", "vp"].includes(actor?.selectedHat) && (actor?.organizationRoles || []).includes(actor.selectedHat);
  return EXPORT_DATASETS.filter((dataset) => dataset !== "members_directory" || directory);
}

const SUNDAY = 0;
const SATURDAY = 6;

function CoverageZoneField({ value, lang, onChange }) {
  const choices = useMemo(() => zoneChoicesKeeping(value), [value]);
  if (!choices.length) return <input required value={value} placeholder="America/New_York" onChange={(event) => onChange(event.target.value)} />;
  return <select required value={value} onChange={(event) => onChange(event.target.value)}>
    {!value && <option value="" />}
    {choices.map((zone) => <option key={zone} value={zone}>{zonePlaceLabel(zone, lang)}</option>)}
  </select>;
}

function Creator({ tab, actor, records, networkGrants = null, busy, onCreate, datasetExportsEnabled = false }) {
  const { t, lang } = useLang();
  const hintId = useId();
  const kinds = (visibleCoordinationTabs(actor).find((item) => item.id === tab)?.kinds || [])
    .filter((value) => value !== "microsite_page");
  const [kind, setKind] = useState(kinds[0] || "mission");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [partner, setPartner] = useState("");
  const [chapter, setChapter] = useState(actor.chapterId || "");
  const [parent, setParent] = useState("");
  const [handshakeId, setHandshakeId] = useState("");
  const [stewardUserId, setStewardUserId] = useState("");
  const [dayOfWeek, setDayOfWeek] = useState("1");
  const [coverageStartTime, setCoverageStartTime] = useState("09:00");
  const [coverageEndTime, setCoverageEndTime] = useState("17:00");
  const [coverageTimezone, setCoverageTimezone] = useState("America/New_York");
  const [coverageEndsEndOfDay, setCoverageEndsEndOfDay] = useState(false);
  const [overrideStartsAt, setOverrideStartsAt] = useState("");
  const [overrideEndsAt, setOverrideEndsAt] = useState("");
  const [exportCadence, setExportCadence] = useState("weekly");
  const [exportFormat, setExportFormat] = useState("csv");
  const [exportNextRunAt, setExportNextRunAt] = useState("");
  const [exportDataset, setExportDataset] = useState("coordination_records");
  const [exportDelivery, setExportDelivery] = useState("internal_download");
  const datasetOptions = exportDatasetsFor(actor, datasetExportsEnabled);
  const chosenDataset = datasetOptions.includes(exportDataset) ? exportDataset : "coordination_records";
  const [zoneError, setZoneError] = useState("");
  // Coverage windows, overrides and export first runs all read their times in
  // this one named zone, never the browser's.
  const zoned = ["coverage_schedule", "coverage_override", "network_export_schedule"].includes(kind);
  const needsPartner = ["network_link", "coalition", "merger_plan"].includes(kind);
  const needsChapter = ["handshake_workspace_item", "coverage_schedule", "coverage_override", "committee"].includes(kind);
  const parentKind = {
    mission_objective: "mission",
    network_conversation: "network_link",
    network_request: "network_link",
    coalition_campaign: "coalition",
    coalition_work_item: "coalition_campaign",
    mobilization_cohort: "mobilization_campaign",
  }[kind] || null;
  // A network child is the one parent choice the server tests twice: the link
  // must still be `active`, and the two organizations must hold the grant that
  // kind of work needs. Offering a parent that fails either one only produced a
  // refusal after the operator had filled the whole form in.
  const parentOptions = parentKind === "network_link"
    ? networkLinksForCapability(records, NETWORK_CHILD_CAPABILITY[kind], networkGrants)
    : records.filter((record) => record.kind === parentKind);
  // Selecting a parent and then changing the workflow can strand a choice the
  // new kind does not admit, so the selection is derived rather than trusted:
  // an option that is no longer offered is not submitted either.
  const selectedParent = parentOptions.some((record) => record.id === parent) ? parent : "";

  return (
    <CoordinationForm className="coord-form" busy={busy}
      submitLabel={t("coordination.creatorCreate")} busyLabel={t("coordination.creatorSaving")}
      disabled={!COORDINATION_KINDS.includes(kind)}
      onSaved={() => { setTitle(""); setSummary(""); }}
      draft={{ name: `coordination:create:${tab}`, quiet: ["kind", "chapter", "parent", "dayOfWeek", "coverageStartTime", "coverageEndTime", "coverageTimezone", "coverageEndsEndOfDay", "exportCadence", "exportFormat", "exportDataset", "exportDelivery"], fields: {
        kind: [kind, setKind], title: [title, setTitle], summary: [summary, setSummary], partner: [partner, setPartner], chapter: [chapter, setChapter], parent: [parent, setParent],
        handshakeId: [handshakeId, setHandshakeId], stewardUserId: [stewardUserId, setStewardUserId], dayOfWeek: [dayOfWeek, setDayOfWeek],
        coverageStartTime: [coverageStartTime, setCoverageStartTime], coverageEndTime: [coverageEndTime, setCoverageEndTime], coverageTimezone: [coverageTimezone, setCoverageTimezone], coverageEndsEndOfDay: [coverageEndsEndOfDay, setCoverageEndsEndOfDay],
        overrideStartsAt: [overrideStartsAt, setOverrideStartsAt], overrideEndsAt: [overrideEndsAt, setOverrideEndsAt],
        exportCadence: [exportCadence, setExportCadence], exportFormat: [exportFormat, setExportFormat], exportNextRunAt: [exportNextRunAt, setExportNextRunAt], exportDataset: [exportDataset, setExportDataset], exportDelivery: [exportDelivery, setExportDelivery],
      } }}
      onSubmit={(publish) => {
        const coverageStartMinute = timeValueToMinutes(coverageStartTime);
        const coverageEndMinute = coverageEndMinuteFromForm(coverageEndTime, coverageEndsEndOfDay);
        const zone = coverageTimezone.trim();
        const zonedIso = (value) => zonedDateTimeInputToIso(value, zone);
        if ((kind === "coverage_override" && (!zonedIso(overrideStartsAt) || !zonedIso(overrideEndsAt)))
          || (kind === "network_export_schedule" && !zonedIso(exportNextRunAt))) {
          setZoneError(t("coordination.creatorZoneError"));
          return;
        }
        setZoneError("");
        const config = kind === "handshake_workspace_item" ? { handshakeId }
          : kind === "mission" ? { targetPoints: 100 }
            : kind === "mission_objective" ? { points: 10 }
            : kind === "coverage_schedule" ? {
              stewardUserId,
              dayOfWeek: Number(dayOfWeek),
              startMinute: coverageStartMinute,
              endMinute: coverageEndMinute,
              timezone: zone,
            }
              : kind === "coverage_override" ? {
                stewardUserId,
                startsAt: zonedIso(overrideStartsAt),
                endsAt: zonedIso(overrideEndsAt),
                available: true,
              }
                : kind === "network_export_schedule" ? {
                  cadence: exportCadence,
                  format: exportFormat,
                  deliveryMode: exportDelivery,
                  nextRunAt: zonedIso(exportNextRunAt),
                  ...(chosenDataset === "coordination_records" ? {} : { dataset: chosenDataset }),
                }
              : {};
        return onCreate({
          kind, title, summary,
          visibility: ["mission", "mission_objective", "committee"].includes(kind)
            ? "members"
            : ["network_conversation", "coalition", "coalition_campaign", "coalition_work_item"].includes(kind)
              ? "participants"
              : "staff",
          partnerOrganizationId: partner || null,
          chapterId: chapter || null,
          parentId: selectedParent || null,
          config,
        }, publish);
      }}>
      <h3>{t("coordination.creatorTitle")}</h3>
      <label>{t("coordination.creatorWorkflow")}
        <select value={kind} onChange={(event) => setKind(event.target.value)}>
          {kinds.map((value) => <option value={value} key={value}>{coordinationKindLabel(t, value)}</option>)}
        </select>
      </label>
      <label>{t("coordination.creatorTitleField")}
        <input required minLength={2} maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label>{t("coordination.creatorDetails")}
        <textarea maxLength={4000} rows={3} value={summary} onChange={(event) => setSummary(event.target.value)} />
      </label>
      {needsPartner && <div>
        <label>{t("coordination.creatorPartner")}
          <input required inputMode="text" value={partner} aria-describedby={`${hintId}-partner`} onChange={(event) => setPartner(event.target.value)} />
        </label>
        <small id={`${hintId}-partner`} className="coord-form__note">{t("coordination.creatorPartnerHint")}</small>
      </div>}
      {needsChapter && <div>
        <label>{t("coordination.creatorChapter")}
          <input required value={chapter} aria-describedby={`${hintId}-chapter`} onChange={(event) => setChapter(event.target.value)} />
        </label>
        <small id={`${hintId}-chapter`} className="coord-form__note">{t("coordination.creatorChapterHint")}</small>
      </div>}
      {kind === "handshake_workspace_item" && <div>
        <label>{t("coordination.creatorHandshake")}
          <input required value={handshakeId} aria-describedby={`${hintId}-handshake`} onChange={(event) => setHandshakeId(event.target.value)} />
        </label>
        <small id={`${hintId}-handshake`} className="coord-form__note">{t("coordination.creatorHandshakeHint")}</small>
      </div>}
      {["coverage_schedule", "coverage_override"].includes(kind) && <div>
        <label>{t("coordination.creatorSteward")}
          <input required value={stewardUserId} aria-describedby={`${hintId}-steward`} onChange={(event) => setStewardUserId(event.target.value)} />
        </label>
        <small id={`${hintId}-steward`} className="coord-form__note">{t("coordination.creatorStewardHint")}</small>
      </div>}
      {kind === "coverage_schedule" && <div className="coord-form__split">
        <div>
          <label>{t("coordination.creatorDay")}<input required type="number" min={SUNDAY} max={SATURDAY} value={dayOfWeek} aria-describedby={`${hintId}-day`} onChange={(event) => setDayOfWeek(event.target.value)} /></label>
          <small id={`${hintId}-day`} className="coord-form__note">{t("coordination.creatorDayHint", { sunday: SUNDAY, monday: SUNDAY + 1, saturday: SATURDAY })}</small>
        </div>
        <label>{t("coordination.creatorStartTime")}<input required type="time" step="60" value={coverageStartTime} onChange={(event) => setCoverageStartTime(event.target.value)} /></label>
        <label>{t("coordination.creatorEndTime")}<input required type="time" step="60" value={coverageEndTime} disabled={coverageEndsEndOfDay} onChange={(event) => setCoverageEndTime(event.target.value)} /></label>
      </div>}
      {zoned && <>
        <label>{kind === "coverage_schedule" ? t("coordination.creatorZoneStored") : t("coordination.creatorZoneEntered")}
          {/* A picker of places in the
              reader's language ("New York — Eastern Time"), not a raw region
              name. The value is still the region name, which the server checks
              against pg_timezone_names; an engine without the world list keeps
              the free-text field. */}
          <CoverageZoneField value={coverageTimezone} lang={lang} onChange={setCoverageTimezone} />
        </label>
        <p className="coord-form__note">{t(kind === "coverage_schedule" ? "coordination.creatorZoneStoredNote" : "coordination.creatorZoneEnteredNote", { zone: zonePlaceLabel(coverageTimezone, lang) || t("coordination.creatorZoneUnnamed") })}</p>
        {zoneError && <p className="coord-form__note" role="alert">{zoneError}</p>}
      </>}
      {kind === "coverage_schedule" && <>
        <label className="coord-form__endofday">
          <input type="checkbox" checked={coverageEndsEndOfDay} onChange={(event) => setCoverageEndsEndOfDay(event.target.checked)} />
          {t("coordination.creatorEndOfDay")}
        </label>
      </>}
      {kind === "coverage_override" && <div className="coord-form__split">
        <label>{t("coordination.creatorStarts")}<input required type="datetime-local" value={overrideStartsAt} onChange={(event) => setOverrideStartsAt(event.target.value)} /></label>
        <label>{t("coordination.creatorEnds")}<input required type="datetime-local" value={overrideEndsAt} onChange={(event) => setOverrideEndsAt(event.target.value)} /></label>
      </div>}
      {kind === "network_export_schedule" && <div className="coord-form__split">
        <label>{t("coordination.creatorCadence")}<select value={exportCadence} onChange={(event) => setExportCadence(event.target.value)}><option value="daily">{t("coordination.creatorCadenceDaily")}</option><option value="weekly">{t("coordination.creatorCadenceWeekly")}</option><option value="monthly">{t("coordination.creatorCadenceMonthly")}</option></select></label>
        <label>{t("coordination.creatorFormat")}<select value={exportFormat} onChange={(event) => setExportFormat(event.target.value)}><option value="csv">CSV</option><option value="json">JSON</option></select></label>
        <label>{t("coordination.creatorFirstRun")}<input required type="datetime-local" value={exportNextRunAt} onChange={(event) => setExportNextRunAt(event.target.value)} /></label>
        <label>{t("exportsRestore.dataset")}<select value={chosenDataset} onChange={(event) => setExportDataset(event.target.value)}>{datasetOptions.map((dataset) => <option key={dataset} value={dataset}>{t(`exportsRestore.dataset.${dataset}`)}</option>)}</select></label>
        <label>{t("exportsRestore.delivery")}<select value={exportDelivery} onChange={(event) => setExportDelivery(event.target.value)}><option value="internal_download">{t("exportsRestore.delivery.internal_download")}</option><option value="email_unset">{t("exportsRestore.delivery.email_unset")}</option></select></label>
      </div>}
      {kind === "network_export_schedule" && !datasetExportsEnabled && <p className="coord-form__note">{t("exportsRestore.datasetsOff")}</p>}
      {kind === "network_export_schedule" && <p className="coord-form__note">{t("exportsRestore.deliveryNote")}</p>}
      {parentKind === "network_link" && parentOptions.length === 0 ? (
        <p className="coord-muted">{t("coordination.creatorNoNetworkParent")}</p>
      ) : parentKind && (
        <label>{t("coordination.creatorParent")}
          <select required value={selectedParent} onChange={(event) => setParent(event.target.value)}>
            <option value="">{t("coordination.creatorChooseParent")}</option>
            {parentOptions.map((record) => <option value={record.id} key={record.id}>{record.title}</option>)}
          </select>
        </label>
      )}
    </CoordinationForm>
  );
}

function MessageComposer({ conversations, busy, onMessage }) {
  const { t } = useLang();
  const [conversationId, setConversationId] = useState("");
  const [body, setBody] = useState("");
  if (!conversations.length) return null;
  return (
    <CoordinationForm className="coord-form coord-form--compact" busy={busy}
      submitLabel={t("coordination.messageSend")} onSaved={() => setBody("")}
      draft={{ name: "coordination:message", quiet: ["conversationId"], fields: { conversationId: [conversationId, setConversationId], body: [body, setBody] } }}
      onSubmit={(publish) => onMessage(conversationId, body, publish)}>
      <h3>{t("coordination.messageTitle")}</h3>
      <label>{t("coordination.messageConversation")}
        <select required value={conversationId} onChange={(event) => setConversationId(event.target.value)}>
          <option value="">{t("coordination.messageChooseConversation")}</option>
          {conversations.map((record) => <option value={record.id} key={record.id}>{record.title}</option>)}
        </select>
      </label>
      <label>{t("coordination.messageBody")}
        <textarea required maxLength={4000} rows={3} value={body} onChange={(event) => setBody(event.target.value)} />
      </label>
    </CoordinationForm>
  );
}

export function OutreachComposer({ campaigns, busy, onOutreach, onSearchMembers }) {
  const { t } = useLang();
  const [campaignId, setCampaignId] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [disposition, setDisposition] = useState("attempted");
  const [note, setNote] = useState("");
  if (!campaigns.length) return null;
  return (
    <CoordinationForm className="coord-form coord-form--compact" busy={busy}
      disabled={!targetUserId} disabledReason={t("coordination.memberPicker.required")}
      submitLabel={t("coordination.outreachRecord")} onSaved={() => { setTargetUserId(""); setNote(""); }}
      draft={{ name: "coordination:outreach", quiet: ["campaignId", "disposition", "targetUserId"], fields: { campaignId: [campaignId, setCampaignId], targetUserId: [targetUserId, setTargetUserId], disposition: [disposition, setDisposition], note: [note, setNote] } }}
      onSubmit={(publish) => onOutreach({ campaignId, targetUserId, disposition, note }, publish)}>
      <h3>{t("coordination.outreachTitle")}</h3>
      <label>{t("coordination.outreachCampaign")}<select required value={campaignId} onChange={(event) => setCampaignId(event.target.value)}>
        <option value="">{t("coordination.outreachChooseCampaign")}</option>
        {campaigns.map((record) => <option value={record.id} key={record.id}>{record.title}</option>)}
      </select></label>
      <CoordinationMemberPicker onSearch={onSearchMembers} selectedId={targetUserId} onSelect={setTargetUserId} busy={busy} />
      <label>{t("coordination.outreachDisposition")}<select value={disposition} onChange={(event) => setDisposition(event.target.value)}>
        {['attempted','reached','follow_up','committed','declined','attended'].map((value) => <option key={value} value={value}>{t(`coordination.outreachDisposition.${value}`)}</option>)}
      </select></label>
      <label>{t("coordination.outreachNote")}<textarea maxLength={1000} rows={2} value={note} onChange={(event) => setNote(event.target.value)} /></label>
    </CoordinationForm>
  );
}

export function OrganizationCoordinationDesk({
  actor,
  model,
  extensions = EMPTY_COORDINATION_EXTENSIONS,
  onShowDirectoryExtensions = null,
  onRetryScope = null,
  status,
  busy = false,
  paging = false,
  pagingMessages = false,
  notice = "",
  recordFailure = null,
  stale = false,
  onRetry,
  onLoadMore,
  onLoadMoreMessages,
  onCreate,
  onJoin,
  onTransition,
  onRespond,
  onMessage,
  onRunExport,
  onDownloadExport,
  onOutreach,
  onSearchMembers,
  memberSelectionScope,
  onSaveProfile,
  onSetPermission,
  onResource,
  onRespondResource,
  onOpenSharedDocument,
  onInviteOrganization,
  onRespondParticipant,
  onAssignParticipant,
  onProposeCoalitionDecision,
  onVoteCoalitionDecision,
  onReviewMergeMatch,
  onExecuteMerge,
  onSaveChapterProfile,
  onSaveMicrositeSection,
  onSaveMicrositePage,
  onAttachPublicPageDocument,
  onTakeOverPublicPage,
  onRecommendCoverage,
  datasetExportsEnabled = false,
}) {
  const { t } = useLang();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const stickySideRef = useStickySideLayout();
  const tabs = visibleCoordinationTabs(actor);
  const degraded = model?.degradedProjections || [];
  // A lone last card spans its row.
  const loneLastRef = useLoneLastCard();
  const [tab, setTab] = useRoutedTab("coordination", "missions");
  const currentTab = tabs.some((item) => item.id === tab) ? tab : tabs[0]?.id || "missions";
  // A tab
  // switch fades the panel in instead of a hard cut (Union green; the workspace layout has the
  // shared tab motion). The a/b flip restarts the fade; the first draw is still.
  const [tabSwap, setTabSwap] = useState({ tab: currentTab, parity: "" });
  if (tabSwap.tab !== currentTab) setTabSwap({ tab: currentTab, parity: tabSwap.parity === "a" ? "b" : "a" });
  const records = overridesByWindow(recordsForTab(model, currentTab));
  const staff = canManageCoordination(actor);
  // About this page offers the creator and outreach only when this desk does.
  usePageExplainerAccess({ coordinationManage: staff, coordinationOutreach: canPerformCoordinationIntent(actor, "outreach") });
  const conversations = (model?.records || []).filter((record) => ["network_conversation", "coalition_campaign"].includes(record.kind) && record.status === "active");
  const campaigns = (model?.records || []).filter((record) => record.kind === "mobilization_campaign" && ["active", "paused"].includes(record.status));
  // The grant rows live on the deferred projection only — the mount snapshot
  // carries none — so anything but a ready load is UNKNOWN, not "no grants",
  // and the creator keeps offering every active link rather than claiming a
  // partner withheld a capability nobody has asked the server about.
  const networkGrants = extensions?.state === "ready" ? (extensions.permissions || []) : null;
  const tabLabel = useMemo(() => {
    const current = tabs.find((item) => item.id === currentTab);
    return current ? tabLabelFor(t, current) : t("coordination.tabFallback");
  }, [currentTab, tabs, t]);
  const handleTabKeyDown = (event, index) => {
    let nextIndex = null;
    if (["ArrowRight", "ArrowDown"].includes(event.key)) nextIndex = (index + 1) % tabs.length;
    if (["ArrowLeft", "ArrowUp"].includes(event.key)) nextIndex = (index - 1 + tabs.length) % tabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setTab(tabs[nextIndex].id);
    event.currentTarget.parentElement?.children[nextIndex]?.focus();
  };

  const staffDestination = COORDINATION_STAFF_HATS.includes(actor?.selectedHat);
  const memberDestination = actor?.selectedHat === "member";
  const namedDestination = staffDestination || memberDestination;
  let statePanel = null;
  // While the desk loads it draws its full
  // header (eyebrow and intro) and holds the desk's place with the shared
  // placeholder, so the header does not grow from a bare title bar and push
  // the page down when the records arrive.
  const loading = status === "loading";
  if (loading) {
    statePanel = <CoordinatorLoadingBody label={t("coordination.deskLoading")} showMetrics={false} />;
  } else if (["unavailable", "error"].includes(status)) {
    statePanel = <CoordinationState embedded={namedDestination} announce title={t("coordination.stateUnavailableTitle")} body={t("coordination.stateUnavailableBody")} action={onRetry ? <button type="button" className="coord-button" onClick={onRetry}>{t("coordination.stateRetry")}</button> : null} />;
  } else if (status === "mfa_required") {
    statePanel = <CoordinationState embedded={namedDestination} title={t("coordination.stateMfaTitle")} body={t("coordination.stateMfaBody")} />;
  } else if (status === "unauthorized") {
    statePanel = <CoordinationState embedded={namedDestination} title={t("coordination.stateUnauthorizedTitle")} body={t("coordination.stateUnauthorizedBody")} />;
  } else if (status === "empty" || !model?.organizationId) {
    statePanel = memberDestination
      ? <StateBlock title={t("coordination.stateEmptyTitle")} body={t("coordination.stateEmptyBody")} />
      : <CoordinationState embedded={namedDestination} title={t("coordination.stateEmptyTitle")} body={t("coordination.stateEmptyBody")} />;
  }
  if (statePanel && !namedDestination) return statePanel;

  const stateClass = memberDestination ? "member-empty-page" : undefined;
  const compact = Boolean(statePanel) && !loading;
  const recordCount = t(`coordination.recordCount.${records.length === 1 ? "one" : "other"}`, { count: records.length });
  return (
    <section className={compact ? stateClass : "coord-desk"} aria-labelledby="coordination-title" data-fern-coordination={fern ? "" : undefined}>
      {memberDestination ? (
        <PageHeader
          title={t("nav.network")}
          titleId="coordination-title"
          className={compact ? undefined : "coord-header"}
          eyebrow={compact ? undefined : `${t("coordination.deskTitle")} · ${t("coordination.deskScopeMember")}`}
          purpose={compact ? undefined : t("coordination.deskIntro")}
        />
      ) : (
        <header className={compact ? "phead" : "coord-header"}>
          <div>
            {/* Which view this is (staff or member) is part of the
                eyebrow, not an outlined pill that floats like a button. */}
            {!compact && <p className="coord-eyebrow">{t(staffDestination ? "coordination.deskTitle" : "coordination.deskEyebrow")} · {staff ? t("coordination.deskScopeStaff") : t("coordination.deskScopeMember")}</p>}
            <h1 id="coordination-title">{t(staffDestination ? "nav.coordination" : "coordination.deskTitle")}</h1>
            {!compact && <p className="coord-intro">{t("coordination.deskIntro")}</p>}
          </div>
        </header>
      )}
      {statePanel ?? <>
        {notice && <SpokenMessage className="coord-notice">{notice}</SpokenMessage>}
        {/* A staff addition that did not answer says so HERE, inside the ready
            desk, and names itself. It is deliberately not a .coord-state panel:
            the records, messages and tabs below are real and current, and the
            whole-page unavailable copy would be a false claim about them. */}
        {/* A same-scope refresh that timed out or failed keeps the last ready desk
            and says so here, with a retry, instead of replacing the whole page. */}
        {stale && <SpokenMessage className="coord-notice coord-notice--degraded coord-notice--stale">
          {t("coordination.deskStale")}
          {onRetry && <button type="button" className="coord-button coord-button--secondary" onClick={onRetry}>{t("coordination.deskStaleRetry")}</button>}
        </SpokenMessage>}
        {degraded.length > 0 && <SpokenMessage className="coord-notice coord-notice--degraded">
          {t("coordination.staffProjectionDegraded", { fields: degraded.map((field) => t(`coordination.staffProjection${field[0].toUpperCase()}${field.slice(1)}`)).join(", ") })}
          {onRetry && <button type="button" className="coord-button coord-button--secondary" onClick={onRetry}>{t("coordination.staffProjectionRetry")}</button>}
        </SpokenMessage>}
        <div className="coord-tabs" role="tablist" aria-label={t("coordination.tabsLabel")}>
          {tabs.map((item, index) => {
            const selected = currentTab === item.id;
            return <RoutedTabLink group="coordination" value={item.id} key={item.id} id={`coord-tab-${item.id}`} aria-controls={`coord-panel-${item.id}`} type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} className={selected ? "is-selected" : ""} onClick={() => setTab(item.id)} onKeyDown={(event) => handleTabKeyDown(event, index)}>{tabLabelFor(t, item)}</RoutedTabLink>;
          })}
        </div>
        <div className="coord-layout" ref={staff ? stickySideRef : undefined} data-sticky-side-layout={staff ? "" : undefined} data-fern-coordination-full={fern && !staff ? "" : undefined}>
          <div id={`coord-panel-${currentTab}`} className="coord-main" role="tabpanel" aria-labelledby={`coord-tab-${currentTab}`} data-tab-swap={tabSwap.parity || undefined}>
            <div className="coord-section-head">
              <h2>{tabLabel}</h2>
              {fern && records.length > 0 ? (
                <ChartArrival name={`fern-coordination-${currentTab}`} className="coord-fern-records">
                  <span className="sr-only">{recordCount}</span>
                  <strong aria-hidden="true"><ArrivalCount value={records.length} /></strong>
                  <span aria-hidden="true">{t("coordination.fernRecordsShown")}</span>
                </ChartArrival>
              ) : <span>{recordCount}</span>}
            </div>
            {records.length ? <div className="coord-grid" ref={loneLastRef}>{records.map((record) => <RecordCard key={record.id} actor={actor} record={record} staff={staff} busy={busy} onJoin={onJoin} onTransition={onTransition} onRespond={onRespond} onRunExport={onRunExport}
              failure={recordFailure?.recordId === record.id ? recordFailure.message : null} />)}</div> : <CoordinationState
                embedded
                title={t("coordination.emptyTabTitle", { tab: tabLabel })}
                body={t(staff ? "coordination.emptyTabBody" : "coordination.emptyTabMemberBody")}
                action={staff ? null : <StaffAuthoringHint item="coordination" buttonClassName="coord-button coord-button--secondary" />}
              />}
            {model?.nextRecordsCursor && onLoadMore && <div className="coord-page-actions"><BusyButton type="button" className="coord-button coord-button--secondary" pending={paging} onClick={onLoadMore}>{paging ? t("coordination.loadingOlder") : t("coordination.loadOlder")}</BusyButton></div>}
            {currentTab === "network" && <MessageComposer conversations={conversations} busy={busy} onMessage={onMessage} />}
            {currentTab === "mobilize" && canPerformCoordinationIntent(actor, "outreach") &&
              <OutreachComposer key={`outreach:${memberSelectionScope}`} campaigns={campaigns} busy={busy} onOutreach={onOutreach} onSearchMembers={onSearchMembers} />}
            <CoordinationWorkflowPanels
              key={`workflows:${memberSelectionScope}`}
              tab={currentTab}
              actor={actor}
              model={model}
              extensions={extensions}
              onShowDirectoryExtensions={onShowDirectoryExtensions}
              onRetryScope={onRetryScope}
              busy={busy}
              pagingMessages={pagingMessages}
              actions={{
                onSaveProfile,
                onSetPermission,
                onResource,
                onRespondResource,
                onOpenSharedDocument,
                onInviteOrganization,
                onRespondParticipant,
                onAssignParticipant,
                onSearchMembers,
                onProposeCoalitionDecision,
                onVoteCoalitionDecision,
                onReviewMergeMatch,
                onExecuteMerge,
                onSaveChapterProfile,
                onSaveMicrositeSection,
                onSaveMicrositePage,
                onAttachPublicPageDocument,
                onTakeOverPublicPage,
                onRecommendCoverage,
                onLoadMoreMessages,
                onDownloadExport,
              }}
            />
          </div>
          {staff && <aside className="coord-aside" data-sticky-side="" aria-label={t("coordination.creatorLabel")}><Creator key={currentTab} tab={currentTab} actor={actor} records={model?.records || []} networkGrants={networkGrants} busy={busy} onCreate={onCreate} datasetExportsEnabled={datasetExportsEnabled} /></aside>}
        </div>
      </>}
    </section>
  );
}
