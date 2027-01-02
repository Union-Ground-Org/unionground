// REQ-UG-ELECTIONS-MINUTES-NOMINATIONS-FORMS-20261030: the election
// committee's side of nominations, on a standard ballot draft in Campaigns.
// It opens or ends the nominations period, reads every nomination with its
// nominator and seconder, downloads them as CSV, and hands the seconded
// nominees to the ballot editor as its choices.
import { useId, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { nominationsPeriodText } from "../../lib/i18n/nominationsPeriod.js";
import { exportNominations, loadNominations, nominationsCsv, secondedNominees, setNominationsPeriod } from "./nominationsApi.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { MAX_BALLOT_OPTIONS, MIN_CAMPAIGN_OPTIONS } from "../../lib/campaignOptions.js";
import { GroupClockNote, GroupInstantInput, unresolvedTime } from "../../components/GroupTimeInput.jsx";
import { typedTimeText } from "../../lib/i18n/typedTime.js";
import { zonedDateTimeInputToIso } from "../../lib/localDateTime.js";
import { UNSET_GROUP_TIME_ZONE } from "../../lib/zoneTime.js";

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function NominationsManager({ client, campaign, onUseNominees, zone = UNSET_GROUP_TIME_ZONE }) {
  const { t, lang } = useLang();
  const clockNoteId = useId();
  const [state, setState] = useState(null);
  const [closeAt, setCloseAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingNominations, setLoadingNominations] = useState(true);
  // Record 8435: a synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());
  const [notice, setNotice] = useState("");
  async function load() {
    setLoadingNominations(true);
    setBusy(true); setNotice("");
    try {
      const exported = await loadNominations(client, campaign.id);
      setState(exported);
      setCloseAt(exported?.nominationsCloseAt || "");
      return true;
    } catch {
      setState(null);
      setNotice(t("nominations.loadFailed"));
      return false;
    }
    finally { setLoadingNominations(false); setBusy(false); }
  }
  function savePeriod(value) {
    if (value && (!zone || unresolvedTime(value))) {
      setNotice(!zone ? typedTimeText(lang, "unavailable")
        : zonedDateTimeInputToIso(value, zone) ? typedTimeText(lang, "review") : t("inbox.scheduleTimeInvalid"));
      return undefined;
    }
    return runBusyWrite(busyWriteRef, "nominations", () => savePeriodNow(value));
  }

  async function savePeriodNow(value) {
    setBusy(true); setNotice("");
    // Name the server's known refusals. An unrecognized error
    // after dispatch may mean the save succeeded without a reply.
    let dispatched = false;
    try {
      dispatched = true;
      await setNominationsPeriod(client, campaign.id, value || null);
      const reloaded = await load();
      const saved = t(value ? "nominations.periodSaved" : "nominations.periodRemoved");
      setNotice(reloaded ? saved : `${saved} ${t("nominations.loadFailed")}`);
    } catch (error) {
      const draftUnavailable = error?.code === "22023" && error.message === "Nominations period: campaign not found";
      const staffRoleRequired = error?.code === "42501" && error.message === "Nominations period: staff role required";
      setNotice(draftUnavailable ? nominationsPeriodText(lang, "draftUnavailable")
        : staffRoleRequired ? t("nominations.periodForbidden")
        : dispatched ? t(value ? "nominations.periodUnconfirmed" : "nominations.periodRemovalUnconfirmed")
        : t("nominations.periodFailed"));
      setBusy(false);
    }
  }
  const nominations = state?.nominations || [];
  const seconded = secondedNominees(state);
  // Every open, export and hand-off reads the nominations again, so a list
  // left open never exports or offers nominees that changed since.
  async function fresh(exporting = false) {
    try { const exported = await (exporting ? exportNominations : loadNominations)(client, campaign.id); setState(exported); return exported; }
    catch { setNotice(t("nominations.loadFailed")); return null; }
  }
  async function exportCsv() {
    setBusy(true);
    const exported = await fresh(true);
    setBusy(false);
    if (exported) download(`nominations-${campaign.id}.csv`, nominationsCsv(exported, [t("nominations.csv.nominee"), t("nominations.csv.statement"), t("nominations.csv.nominatedBy"), t("nominations.csv.nominatedAt"), t("nominations.csv.secondedBy"), t("nominations.csv.secondedAt")], lang));
  }
  function useNominees() {
    return runBusyWrite(busyWriteRef, "nominations", () => takeNomineesNow());
  }

  async function takeNomineesNow() {
    setBusy(true);
    const exported = await fresh();
    setBusy(false);
    // A failed read keeps its load-failed notice; it is never a count.
    if (!exported) return;
    const names = secondedNominees(exported);
    // save_vote_campaign_draft takes 2 to 100 ballot choices, so a longer list is
    // never handed off as a draft that cannot be saved.
    if (names.length > MAX_BALLOT_OPTIONS) { setNotice(t("nominations.tooMany", { count: names.length, max: MAX_BALLOT_OPTIONS })); return; }
    // #9468 W5-3: a refused hand-off says why instead of doing nothing.
    if (names.length < MIN_CAMPAIGN_OPTIONS) { setNotice(t("nominations.tooFew", { count: names.length, min: MIN_CAMPAIGN_OPTIONS })); return; }
    onUseNominees(names);
  }
  return <details className="cam-nominations" onToggle={(event) => { if (event.currentTarget.open && !busy) load(); }}>
    <summary onClick={(event) => {
      if (!event.currentTarget.parentElement.open && !busy) setLoadingNominations(true);
    }}>{t("nominations.manage")}</summary>
    <p className="cam-help">{t("nominations.manageHelp")}</p>
    <p className="cam-help">{t("campaigns.ballotOptionLimits", { min: MIN_CAMPAIGN_OPTIONS, max: MAX_BALLOT_OPTIONS })}</p>
    <div className="cam-grid">
      <label className="cam-field"><span>{t("nominations.periodCloses")}</span><GroupInstantInput value={closeAt} onChange={setCloseAt} zone={zone} noteId={clockNoteId} /></label>
      <GroupClockNote id={clockNoteId} zone={zone} />
      <div className="cam-actions">
        <BusyButton type="button" className="cam-btn cam-btn--quiet" pending={busy} disabled={!closeAt} disabledReason={t("nominations.periodCloseRequired")} onClick={() => savePeriod(closeAt)}>{t("nominations.savePeriod")}</BusyButton>
        {state?.nominationsCloseAt && <BusyButton type="button" className="cam-btn cam-btn--quiet cam-btn--destructive" pending={busy} onClick={() => savePeriod(null)}>{t("nominations.removePeriod")}</BusyButton>}
      </div>
    </div>
    {loadingNominations && <p className="cam-help" role="status">{t("nominations.loading")}</p>}
    {!loadingNominations && state && (state.nominationsCloseAt
      ? <p className="cam-help">{t(new Date(state.nominationsCloseAt) > new Date() ? "nominations.periodOpen" : "nominations.periodEnded", { date: formatGroupMoment(state.nominationsCloseAt, lang, zone) })}</p>
      : <p className="cam-help">{t("nominations.periodNone")}</p>)}
    {!loadingNominations && nominations.length > 0 && <ul className="cam-nominations__list">{nominations.map((nomination) => <li key={nomination.id}>
        <strong>{nomination.nomineeName}</strong>
        {" · "}{t("nominations.byLine", { name: nomination.nominatedBy || t("nominations.formerMember") })}
        {" · "}{nomination.secondedAt ? t("nominations.secondedBy", { name: nomination.secondedBy || t("nominations.formerMember") }) : t("nominations.awaitingSecond")}
      </li>)}</ul>}
    {!loadingNominations && state && <div className="cam-actions">
      <BusyButton type="button" className="cam-btn cam-btn--quiet" pending={busy} disabled={nominations.length === 0} disabledReason={t("nominations.none")} onClick={exportCsv}>{t("nominations.exportCsv")}</BusyButton>
      <BusyButton type="button" className="cam-btn cam-btn--go" pending={busy} disabled={seconded.length < MIN_CAMPAIGN_OPTIONS || seconded.length > MAX_BALLOT_OPTIONS} disabledReason={seconded.length < MIN_CAMPAIGN_OPTIONS ? t("nominations.tooFew", { count: seconded.length, min: MIN_CAMPAIGN_OPTIONS }) : seconded.length > MAX_BALLOT_OPTIONS ? t("nominations.tooMany", { count: seconded.length, max: MAX_BALLOT_OPTIONS }) : null} onClick={useNominees}>{t("nominations.useAsChoices", { count: seconded.length })}</BusyButton>
    </div>}
    <p className="cam-live" aria-live="polite">{notice}</p>
  </details>;
}
