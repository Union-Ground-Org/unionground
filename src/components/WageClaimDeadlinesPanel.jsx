import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { localeFor } from "../lib/i18n.js";
import {
  filingScheduleFailureKey,
  filingWindowDaysLabel,
  filingWindowDaysLeft,
  filingWindowSeverity,
  formatFilingDate,
  formatFilingPeriod,
  matchingFilingRuleKinds,
  normalizeStateCode,
  stateOptionsFromJurisdictions,
} from "../lib/wageClaimDeadlines.js";
import { useZoneCalendarDay } from "../lib/useLocalCalendarDay.js";
import { BusyButton } from "./BusyControls.jsx";
import { SourceLine } from "./SourceLine.jsx";
import SpokenMessage from "./SpokenMessage.jsx";

// Shows sourced federal and state filing windows for wage, pay, retaliation,
// "Account shut off", and "Legal threat" cases or standalone Pay and proof entries.
// Honors the features.cases.wage_claim_deadlines release hold: renders nothing
// at all while held or off. Never fills a null / not-verified period by
// guessing — displays "Check with the agency" with the linked source instead.

let cachedStatesPromise = null;
function loadStateOptions() {
  if (!cachedStatesPromise) {
    cachedStatesPromise = import("../../data/reference/labor-rights/filing-jurisdictions.json")
      .then((mod) => stateOptionsFromJurisdictions(mod.default?.jurisdictions ?? []));
  }
  return cachedStatesPromise;
}

function chipClass(severity) {
  return severity === "scheduled" || severity == null ? "cwk-chip cwk-chip--rest" : "cwk-chip cwk-chip--new";
}

function unverifiedNoteKey(status) {
  if (status === "no_state_agency") return "caseworkDeadlines.filingWindows.noStateAgency";
  if (status === "no_statutory_limit") return "caseworkDeadlines.filingWindows.noStatutoryLimit";
  return "caseworkDeadlines.filingWindows.notVerified";
}

function stateSourceNote(t, stateName, stateSource, { staff = false } = {}) {
  if (!stateName) {
    return t(staff ? "caseworkDeadlines.filingWindows.staffStatePrompt" : "caseworkDeadlines.filingWindows.statePrompt");
  }
  if (stateSource === "case_selected") {
    return t("caseworkDeadlines.filingWindows.stateSourceCaseSaved", { state: stateName });
  }
  if (stateSource === "organization_jurisdiction") {
    return t("caseworkDeadlines.filingWindows.stateSourceOrganization", { state: stateName });
  }
  if (stateSource === "member_address") {
    return t("caseworkDeadlines.filingWindows.stateSourceHome", { state: stateName });
  }
  if (stateSource === "selected") {
    return t("caseworkDeadlines.filingWindows.stateSourceSelected", { state: stateName });
  }
  return t(staff ? "caseworkDeadlines.filingWindows.staffStatePrompt" : "caseworkDeadlines.filingWindows.statePrompt");
}

function windowIsVerified(win) {
  return win?.verificationStatus === "verified" && win?.provenance?.capture?.method !== "authored";
}

export function WageClaimDeadlinesPanel({
  caseId = null,
  caseType = null,
  logEntryKind = null,
  incidentOn = null,
  retaliationFlagged = false,
  shared = true,
  api = null,
  staff = false,
  featureEnabled = null,
  stateOptions: providedStateOptions = null,
  refreshKey = 0,
  onChanged = null,
}) {
  const { t, lang } = useLang();
  const locale = localeFor(lang);
  const headingId = useId();
  const stateSelectId = useId();

  const effectiveKind = caseId ? caseType : logEntryKind;
  const candidateKinds = useMemo(
    () => matchingFilingRuleKinds(effectiveKind, { retaliationFlagged, shared }),
    [effectiveKind, retaliationFlagged, shared],
  );
  const hasLoader = Boolean(caseId ? api?.loadCaseFilingWindows : api?.loadFilingWindowsForKind);
  const shouldQuery = featureEnabled !== false && hasLoader && (candidateKinds.length > 0 || Boolean(caseId && (retaliationFlagged || staff)));

  // null recalls the choice saved on the case or private entry; "" (Use
  // default) explicitly resets it. Staff never see or change that choice.
  const [selectedState, setSelectedState] = useState(null);
  const [stateOptions, setStateOptions] = useState(() => providedStateOptions ?? []);
  const [result, setResult] = useState({ status: "idle", data: null });
  const [confirmedEnabled, setConfirmedEnabled] = useState(featureEnabled === true);
  const [syncState, setSyncState] = useState({ busy: false, status: null, savedState: null });
  const requestSeq = useRef(0);
  const resettable = Boolean(api?.scheduleEntry) || Boolean(caseId && !staff);

  const load = useCallback(async (overrideState = selectedState) => {
    if (!shouldQuery) {
      setResult({ status: "idle", data: null });
      return;
    }
    const seq = ++requestSeq.current;
    setResult((prev) => ({ status: "loading", data: prev.data }));
    const stateArg = resettable && overrideState === "" ? "" : normalizeStateCode(overrideState);
    try {
      const data = caseId
        ? await api.loadCaseFilingWindows(caseId, stateArg)
        : await api.loadFilingWindowsForKind(logEntryKind, incidentOn, stateArg);
      if (seq !== requestSeq.current) return;
      if (data?.enabled === true) setConfirmedEnabled(true);
      setResult({ status: "ready", data: data ?? { enabled: false, windows: [] } });
    } catch {
      if (seq !== requestSeq.current) return;
      setResult({ status: "error", data: null });
    }
  }, [api, caseId, incidentOn, logEntryKind, resettable, selectedState, shouldQuery]);

  useEffect(() => {
    setSelectedState(null);
    setSyncState({ busy: false, status: null, savedState: null });
  }, [caseId, logEntryKind]);

  useEffect(() => {
    void load(selectedState);
  }, [load, selectedState, refreshKey]);

  const data = result.data;
  const caseTimeZone = data?.timeZone ?? null;
  const today = useZoneCalendarDay(caseTimeZone);
  const enabled = data?.enabled === true;
  const applicable = enabled && data?.applicable !== false;

  useEffect(() => {
    if (!applicable || providedStateOptions) return;
    let live = true;
    loadStateOptions().then((options) => {
      if (live) setStateOptions(options);
    }).catch(() => { /* swallow-ok: static local state list import; falls back to two-letter codes */ });
    return () => { live = false; };
  }, [applicable, providedStateOptions]);

  const stateNameMap = useMemo(
    () => new Map(stateOptions.map((opt) => [opt.code, opt.name])),
    [stateOptions],
  );

  // Held or turned off: completely invisible (docs/contracts/staged-feature-releases.md).
  if (!shouldQuery) return null;
  if (result.status === "idle") return null;
  if (result.status === "loading" && !data) return null;
  if (result.status === "error") {
    if (!confirmedEnabled && featureEnabled !== true) return null;
    return (
      <section className={staff ? "thread-message thread-message--steward" : "case-timeline"} aria-labelledby={headingId}>
        <h3 id={headingId}>{t("caseworkDeadlines.filingWindows.title")}</h3>
        <p role="alert">{t("caseworkDeadlines.filingWindows.unavailable")}</p>
        <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void load(selectedState)}>
          {t("caseworkDeadlines.filingWindows.retry")}
        </button>
      </section>
    );
  }
  if (enabled && !applicable && api?.scheduleEntry) return <SpokenMessage>{t("caseworkDeadlines.filingWindows.logUnavailable")}</SpokenMessage>;
  if (!enabled || !applicable) return null;

  const windows = Array.isArray(data.windows) ? data.windows : [];
  if (!windows.length) return null;

  const formattedIncident = data.incidentOn ? formatFilingDate(data.incidentOn, locale) : "";
  const entrySchedule = !caseId && api?.scheduleEntry;
  const canSchedule = Boolean((entrySchedule || (caseId && api?.syncCaseFilingDeadlines)) && windows.some((w) => windowIsVerified(w) && w.deadline));
  const hasUnreviewed = windows.some((w) => w.provenance?.review?.status !== "reviewed");
  const activeStateCode = normalizeStateCode(data.state);
  const activeStateName = activeStateCode ? (stateNameMap.get(activeStateCode) || activeStateCode) : "";
  const defaultPickerValue = data.stateSource === "selected" || data.stateSource === "case_selected" ? (data.state || "") : "";
  const pickedStateCode = normalizeStateCode(selectedState);
  // Privacy: never implicitly save a member_address state when the
  // picker is empty. Require the member to actively choose a work state in the
  // picker; when the picker is empty under member_address, scheduling saves
  // federal-only reminders and explains why.
  const addressNotSavedHint = Boolean(!staff && !pickedStateCode && data.stateSource === "member_address" && activeStateCode);
  const resetPicked = resettable && selectedState === "";
  const stateToSend = staff ? null : resetPicked ? "" : (pickedStateCode || null);
  const savedCode = normalizeStateCode(data.savedFilingState);
  const clearsSaved = Boolean(caseId && resetPicked && savedCode && data.stateSource !== "case_selected" && syncState.status !== "scheduled" && syncState.status !== "already");
  const effectiveScheduleState = staff
    ? (data.stateSource === "organization_jurisdiction" ? activeStateCode : null)
    : (pickedStateCode || (data.stateSource !== "member_address" ? activeStateCode : null));
  const effectiveScheduleStateName = effectiveScheduleState
    ? (stateNameMap.get(effectiveScheduleState) || effectiveScheduleState)
    : "";
  const showExplicitPickConsent = Boolean(!staff && pickedStateCode);
  const pickedStateName = pickedStateCode ? (stateNameMap.get(pickedStateCode) || pickedStateCode) : "";

  async function handleSchedule() {
    // While the picked state's windows load, the label still names the old one.
    if (!canSchedule || syncState.busy || result.status === "loading") return;
    setSyncState({ busy: true, status: null, savedState: null });
    try {
      if (entrySchedule) {
        const saved = await entrySchedule(stateToSend);
        const { pending } = saved;
        setResult({ status: "ready", data: saved });
        setSyncState({ busy: false, status: pending > 0 ? "private" : "none", savedState: null });
        return;
      }
      const res = await api.syncCaseFilingDeadlines(caseId, stateToSend);
      const savedState = normalizeStateCode(res?.state)
        ?? (res?.federalOnly === true ? null : effectiveScheduleState);
      setSyncState({
        busy: false,
        status: Number(res?.created ?? res?.synced) > 0 ? "scheduled" : "already",
        savedState,
      });
      await onChanged?.();
      if (stateToSend !== null) {
        void load(selectedState);
      }
    } catch (error) {
      setSyncState({ busy: false, status: "failed", savedState: null, failureKey: filingScheduleFailureKey(error) });
    }
  }

  const Wrapper = staff ? "article" : "section";
  const wrapperClass = staff ? "thread-message thread-message--steward" : "case-timeline";
  const savedStateLabel = syncState.savedState
    ? (stateNameMap.get(syncState.savedState) || syncState.savedState)
    : "";

  return (
    <Wrapper className={wrapperClass} aria-labelledby={headingId}>
      <h3 id={headingId}>{t("caseworkDeadlines.filingWindows.title")}</h3>
      <p><small>{t("caseworkDeadlines.filingWindows.disclaimer")}</small></p>
      {hasUnreviewed && (
        <p><small>{t("caseworkDeadlines.filingWindows.pendingCounselReview")}</small></p>
      )}

      <div className="stack-form">
        <p>{stateSourceNote(t, activeStateName, data.stateSource, { staff })}</p>
        {staff && <p><small>{t("caseworkDeadlines.filingWindows.staffMemberChoiceNote")}</small></p>}
        <label htmlFor={stateSelectId}>
          {t("caseworkDeadlines.filingWindows.stateLabel")}
          <select
            id={stateSelectId}
            disabled={syncState.busy}
            value={selectedState ?? defaultPickerValue}
            onChange={(event) => {
              setSyncState({ busy: false, status: null, savedState: null });
              setSelectedState(event.target.value);
            }}
          >
            <option value="">{t("caseworkDeadlines.filingWindows.stateNone")}</option>
            {stateOptions.map((opt) => (
              <option key={opt.code} value={opt.code}>{opt.name}</option>
            ))}
          </select>
        </label>
      </div>

      {windows.map((win) => {
        const verified = windowIsVerified(win);
        const periodLabel = verified && win.periodValue && win.periodUnit
          ? formatFilingPeriod({ value: win.periodValue, unit: win.periodUnit }, lang)
          : null;
        const extVal = win.extendedPeriodValue ?? win.willfulPeriodValue;
        const extUnit = win.extendedPeriodUnit ?? win.willfulPeriodUnit;
        const extDeadline = win.extendedDeadline ?? win.willfulDeadline;
        const extKind = win.extendedPeriodKind ?? (win.ruleKind === "fair_employment" ? "deferral_agency" : "willful");
        const extendedLabel = verified && extVal && extUnit
          ? formatFilingPeriod({ value: extVal, unit: extUnit }, lang)
          : null;
        const days = verified && win.deadline ? filingWindowDaysLeft(win.deadline, today, caseTimeZone) : null;
        const severity = verified && win.deadline ? filingWindowSeverity(win.deadline, { warningDays: 30, criticalDays: 7 }, today, caseTimeZone) : null;
        const jurisdictionLabel = win.jurisdiction === "US"
          ? t("caseworkDeadlines.filingWindows.federal")
          : (stateNameMap.get(win.jurisdiction) || win.jurisdiction);

        return (
          <div key={`${win.jurisdiction}-${win.ruleKind}`}>
            <p>
              <span className="cwk-chip cwk-chip--rest">{jurisdictionLabel}</span>{" "}
              <strong>{t(`caseworkDeadlines.filingWindows.rule.${win.ruleKind}`)}</strong>
              {win.agencyName ? <>{" · "}<span lang="en">{win.agencyName}</span></> : null}
            </p>
            {periodLabel ? (
              <>
                <p>
                  <strong>{periodLabel}</strong>
                  {win.statute ? <>{" · "}<small lang="en">{win.statute}</small></> : null}
                </p>
                {win.deadline && (
                  <p>
                    {formattedIncident
                      ? t("caseworkDeadlines.filingWindows.estimatedBy", {
                        incident: formattedIncident,
                        date: formatFilingDate(win.deadline, locale),
                      })
                      : formatFilingDate(win.deadline, locale)}{" "}
                    {severity && (
                      <span className={chipClass(severity)}>
                        {t(`caseworkUlp.severity.${severity}`)} · {filingWindowDaysLabel(t, days, { staff })}
                      </span>
                    )}
                  </p>
                )}
                {extendedLabel && extDeadline && (
                  <p><small>{t(
                    extKind === "deferral_agency"
                      ? "caseworkDeadlines.filingWindows.deferralAgency"
                      : "caseworkDeadlines.filingWindows.willful",
                    {
                      period: extendedLabel,
                      date: formatFilingDate(extDeadline, locale),
                    },
                  )}</small></p>
                )}
              </>
            ) : (
              <p>
                <strong>{t("caseworkDeadlines.filingWindows.checkWithAgency")}</strong>
                <br />
                <small>{t(unverifiedNoteKey(win.verificationStatus))}</small>
              </p>
            )}
            {win.provenance ? <SourceLine provenance={win.provenance} /> : null}
          </div>
        );
      })}

      {canSchedule && (
        <div>
          {addressNotSavedHint && (
            <p><small>{t("caseworkDeadlines.filingWindows.addressNotSavedHint", { state: activeStateName })}</small></p>
          )}
          {clearsSaved && (
            <p><small>{t(savedCode === effectiveScheduleState ? "caseworkDeadlines.filingWindows.clearSavedSameHint" : "caseworkDeadlines.filingWindows.clearSavedHint", { state: stateNameMap.get(savedCode) || savedCode })}</small></p>
          )}
          {entrySchedule && <p><small>{t("caseworkDeadlines.filingWindows.logConsent")}</small></p>}
          {!entrySchedule && showExplicitPickConsent && (
            <p><small>{t("caseworkDeadlines.filingWindows.addressScheduleConsent", { state: pickedStateName, code: pickedStateCode })}</small></p>
          )}
          <BusyButton
            type="button"
            className="cwk-btn cwk-btn--soft"
            pending={syncState.busy || result.status === "loading"}
            onClick={() => void handleSchedule()}
          >
            {entrySchedule ? t(syncState.status === "failed" ? "caseworkDeadlines.filingWindows.retry" : "caseworkDeadlines.filingWindows.logSchedule") : staff
              // Staff syncs follow the member's private filing choice, which
              // staff never see, so staff copy names no state.
              ? t("caseworkDeadlines.filingWindows.scheduleRemindersStaff")
              : effectiveScheduleStateName
              ? t("caseworkDeadlines.filingWindows.scheduleRemindersWithState", { state: effectiveScheduleStateName })
              : t("caseworkDeadlines.filingWindows.scheduleRemindersFederalOnly")}
          </BusyButton>
          {syncState.status === "private" && <SpokenMessage>{t("caseworkDeadlines.filingWindows.logSaved")}</SpokenMessage>}
          {syncState.status === "none" && <SpokenMessage>{t("caseworkDeadlines.filingWindows.logNone")}</SpokenMessage>}
          {syncState.status === "scheduled" && (
            <SpokenMessage>
              {staff
                ? t("caseworkDeadlines.filingWindows.remindersScheduledStaff")
                : savedStateLabel
                ? t("caseworkDeadlines.filingWindows.remindersScheduledWithState", { state: savedStateLabel })
                : t("caseworkDeadlines.filingWindows.remindersScheduledFederalOnly")}
            </SpokenMessage>
          )}
          {syncState.status === "already" && (
            <SpokenMessage>
              {staff
                ? t("caseworkDeadlines.filingWindows.remindersAlreadyScheduledStaff")
                : savedStateLabel
                ? t("caseworkDeadlines.filingWindows.remindersAlreadyScheduledWithState", { state: savedStateLabel })
                : t("caseworkDeadlines.filingWindows.remindersAlreadyScheduledFederalOnly")}
            </SpokenMessage>
          )}
          {syncState.status === "failed" && (
            <p role="alert">{t(syncState.failureKey ?? "caseworkDeadlines.filingWindows.remindersFailed")}</p>
          )}
        </div>
      )}
    </Wrapper>
  );
}
