import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { dateTimeFormat } from "../../lib/i18n.js";
import { caseTypeChoices, caseTypeLabel, isShutOffOrLegalThreatCaseType } from "../../lib/caseTypes.js";
import { SHUT_OFF_RETALIATION_LIMITS } from "../../lib/shutOffLegalThreat.js";
import "./case-intake.css";
import "../../lib/i18n/features/caseIntakeStrings.js";
import { CaseTextLimit } from "./CaseTextLimit.jsx";
import { ShutOffResponseSteps } from "./ShutOffResponseSteps.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// The longest remedy and contract-articles text the boxes take; the help line
// under each states the same number (#9467 W8-11).
const REMEDY_MAX = 2000;
export const CASE_DESCRIPTION_MAX = 10000;

// The intake fields both the member's own form and a steward's "Open a case
// for a member" form carry.
// Uncontrolled unless the desk supplies a draft that outlives this page.
// `grouped` (the steward's "Open a case for a member" form) sets the same fields, in the same
// order, into named groups with dates and short selectors sharing wide rows.
// The member's own form keeps the plain stack. `own` (the
// member's own form) words the remedy hint to the member, not about them.
function fieldErrorMessage(t, fieldLabel, code, min, max) {
  if (!code) return "";
  if (code === "required") return t("caseIntake.shutOffFieldRequired", { field: fieldLabel });
  if (code === "tooShort") return t("caseIntake.shutOffFieldTooShort", { field: fieldLabel, min });
  if (code === "tooLong") return t("caseIntake.shutOffFieldTooLong", { field: fieldLabel, max });
  return t("caseIntake.shutOffFieldInvalidChars", { field: fieldLabel });
}

export function CaseDetailsFields({ pending: pendingWrite = false, disabled = false, grouped = false, own = false, values, onFieldChange }) {
  const { t, caseTypes, caseTypesUnavailable, shutOffAndLegalThreatEnabled = false } = useLang();
  const id = useId();
  const remedyField = useRef(null);
  const deadlineField = useRef(null);
  const [remedyLength, setRemedyLength] = useState(0);
  const [selectedCaseType, setSelectedCaseType] = useState("");
  useEffect(() => {
    const form = remedyField.current?.form;
    if (!form) return undefined;
    const resetLengths = () => {
      setRemedyLength(0);
      setSelectedCaseType("");
    };
    form.addEventListener("reset", resetLengths);
    return () => form.removeEventListener("reset", resetLengths);
  }, []);
  const field = (name, initial = "") => onFieldChange ? {
    value: values?.[name] ?? initial,
    onChange: (event) => onFieldChange(name, event.currentTarget.value),
  } : {};
  const title = <>
    <label>{t("caseIntake.title")}<BusyInput pending={pendingWrite} name="title" {...field("title")} maxLength={200} required disabled={disabled} aria-describedby={`${id}-title`} /></label>
    <small id={`${id}-title`} className="case-intake__help">{t("caseIntake.titleHelp")}</small>
  </>;
  // Name each textarea from its label text alone. React can put the draft
  // value in the textarea's DOM text, inside the wrapping label.
  const description = <>
    <label><span id={`${id}-description-label`}>{t("caseIntake.description")}</span><BusyTextarea pending={pendingWrite} name="description" {...field("description")} maxLength={CASE_DESCRIPTION_MAX} disabled={disabled} aria-labelledby={`${id}-description-label`} aria-describedby={`${id}-description`} /></label>
    <small id={`${id}-description`} className="case-intake__help">{t("caseIntake.descriptionHelp")}</small>
  </>;
  // An organization that has retired every case type
  // gets a picker that says why it is empty instead of a blank list.
  const typeChoices = caseTypeChoices(caseTypes, { shutOffAndLegalThreatEnabled });
  // When the organization's list did not load, the starter six
  // stand in for it, and the picker says so before a retired one is refused.
  const typeNote = typeChoices.length === 0 ? "caseIntake.noCaseTypes"
    : caseTypesUnavailable && !Array.isArray(caseTypes) ? "caseIntake.caseTypesUnavailable" : null;
  // Staff choose the type themselves, as on the phones; a preset first
  // type filed a broken lift as Discipline. A list of one leaves no choice.
  const staffType = typeChoices.includes(values?.caseType) ? values.caseType : typeChoices.length === 1 ? typeChoices[0] : "";
  const activeType = onFieldChange ? staffType : selectedCaseType || typeChoices[0];
  const shutOffSelected = shutOffAndLegalThreatEnabled && isShutOffOrLegalThreatCaseType(activeType);
  const caseType = <>
    <label>{t("cases.caseType")}<BusySelect pending={pendingWrite} name="caseType" {...(onFieldChange ? { ...field("caseType"), value: staffType } : { onChange: (event) => setSelectedCaseType(event.currentTarget.value) })} disabled={disabled} required aria-describedby={typeNote ? `${id}-case-type` : undefined}>
      {onFieldChange && typeChoices.length > 1 && <option value="">{t("caseIntake.wizard.selectType")}</option>}
      {typeChoices.map((type) => <option key={type} value={type}>{caseTypeLabel(type, t)}</option>)}
    </BusySelect></label>
    {typeNote && <SpokenMessage as="small" id={`${id}-case-type`} className="case-intake__help">{t(typeNote)}</SpokenMessage>}
  </>;
  const shutOffGuidance = shutOffSelected && own ? <ShutOffReportFields pending={pendingWrite} disabled={disabled} /> : null;
  // Without this day a shut-off or legal threat case gets no filing deadline.
  const dayInput = <label>{t("caseIntake.incidentDate")}<BusyInput pending={pendingWrite} name="incidentDate" {...field("incidentDate")} type="date" disabled={disabled} aria-describedby={shutOffSelected ? `${id}-day` : undefined} /></label>;
  const incidentDate = shutOffSelected ? <div>{dayInput}<small id={`${id}-day`} className="case-intake__help">{t("caseIntake.shutOffDayStaffHelp")}</small></div> : dayInput;
  const remedy = <>
    <label><span id={`${id}-remedy-label`}>{t("caseIntake.remedy")}</span><BusyTextarea ref={remedyField} pending={pendingWrite} name="remedySought" {...field("remedySought")} maxLength={REMEDY_MAX} disabled={disabled} aria-labelledby={`${id}-remedy-label`} aria-describedby={`${id}-remedy`} onInput={onFieldChange ? undefined : (event) => setRemedyLength(event.currentTarget.value.length)} /></label>
    <CaseTextLimit id={`${id}-remedy`} className="case-intake__help" count={onFieldChange ? values?.remedySought?.length ?? 0 : remedyLength} max={REMEDY_MAX}>{t(own ? "caseIntake.remedyHelpOwn" : "caseIntake.remedyHelp")}</CaseTextLimit>
  </>;
  const filing = <label>{t("caseIntake.filingStatus")}<BusySelect pending={pendingWrite} name="filingStatus" {...(onFieldChange ? field("filingStatus") : { defaultValue: "" })} disabled={disabled}>
    <option value="">{t("caseIntake.filingUnset")}</option>
    <option value="informal">{t("caseIntake.filingInformal")}</option>
    <option value="filed">{t("caseIntake.filingFiled")}</option>
  </BusySelect></label>;
  const deadline = <label>{t("cases.deadlineField")}<BusyInput ref={deadlineField} pending={pendingWrite} name="deadline" {...field("deadline")} type="date" disabled={disabled} /></label>;
  if (!grouped) return <>{title}{description}{caseType}{shutOffGuidance}{incidentDate}{remedy}{filing}</>;
  return <>
    <fieldset className="case-intake__group"><legend>{t("caseIntake.groupFacts")}</legend>
      {title}{description}
      <div className="case-intake__pair">{caseType}{incidentDate}</div>
      {shutOffGuidance}
    </fieldset>
    <fieldset className="case-intake__group"><legend>{t("caseIntake.groupRemedy")}</legend>{remedy}</fieldset>
    <fieldset className="case-intake__group"><legend>{t("caseIntake.groupFiling")}</legend>
      <div className="case-intake__pair">{filing}{deadline}</div>
    </fieldset>
  </>;
}

export function caseFieldsFromForm(form) {
  const read = (name) => String(form.get(name) ?? "");
  return {
    title: read("title"),
    description: read("description"),
    caseType: read("caseType"),
    incidentDate: read("incidentDate"),
    remedySought: read("remedySought"),
    filingStatus: read("filingStatus"),
    deadline: read("deadline"),
    // A worker's own form has no articles field; send articles only when asked.
    ...(form.has("articles") ? { articles: read("articles") } : {}),
  };
}

export function ShutOffReportFields({ pending: pendingWrite, disabled = false, fieldErrors, values: controlled, onChange }) {
  const { t } = useLang();
  const id = useId();
  const [local, setLocal] = useState({});
  const values = controlled ?? local;
  const field = (name) => ({
    value: values[name] ?? "",
    onChange: (event) => (onChange ?? setLocal)({ ...values, [name]: event.currentTarget.value }),
  });
  const personLabel = t("caseIntake.shutOffPerson");
  const activityLabel = t("caseIntake.shutOffActivity");
  const actionLabel = t("caseIntake.shutOffAction");
  const supportLabel = t("caseIntake.shutOffSupport");
  const personErr = fieldErrorMessage(t, personLabel, fieldErrors?.managementPerson, SHUT_OFF_RETALIATION_LIMITS.managementPersonMin, SHUT_OFF_RETALIATION_LIMITS.managementPersonMax);
  const activityErr = fieldErrorMessage(t, activityLabel, fieldErrors?.protectedActivity, SHUT_OFF_RETALIATION_LIMITS.protectedActivityMin, SHUT_OFF_RETALIATION_LIMITS.protectedActivityMax);
  const actionErr = fieldErrorMessage(t, actionLabel, fieldErrors?.adverseAction, SHUT_OFF_RETALIATION_LIMITS.adverseActionMin, SHUT_OFF_RETALIATION_LIMITS.adverseActionMax);
  const supportErr = fieldErrorMessage(t, supportLabel, fieldErrors?.requestedSupport, SHUT_OFF_RETALIATION_LIMITS.requestedSupportMin, SHUT_OFF_RETALIATION_LIMITS.requestedSupportMax);
  return <>
    <ShutOffResponseSteps />
    <fieldset className="case-intake__retaliation">
      <legend>{t("caseIntake.shutOffReportHeading")}</legend>
      <p className="case-intake__help">{t("caseIntake.shutOffReportIntro")}</p>
      <label>{personLabel}<BusyInput pending={pendingWrite} name="retaliationManagementPerson" maxLength={SHUT_OFF_RETALIATION_LIMITS.managementPersonMax} required disabled={disabled} aria-invalid={personErr ? true : undefined} aria-describedby={personErr ? `${id}-ret-person ${id}-ret-person-err` : `${id}-ret-person`} {...field("managementPerson")} /></label>
      <CaseTextLimit id={`${id}-ret-person`} className="case-intake__help" count={values.managementPerson?.length ?? 0} max={SHUT_OFF_RETALIATION_LIMITS.managementPersonMax}>{t("caseIntake.shutOffPersonHelp", { min: SHUT_OFF_RETALIATION_LIMITS.managementPersonMin, max: SHUT_OFF_RETALIATION_LIMITS.managementPersonMax })}</CaseTextLimit>
      {personErr && <p id={`${id}-ret-person-err`} className="case-files__error" role="alert">{personErr}</p>}

      <label>{activityLabel}<BusyTextarea pending={pendingWrite} name="retaliationProtectedActivity" maxLength={SHUT_OFF_RETALIATION_LIMITS.protectedActivityMax} required disabled={disabled} aria-invalid={activityErr ? true : undefined} aria-describedby={activityErr ? `${id}-ret-activity ${id}-ret-activity-err` : `${id}-ret-activity`} {...field("protectedActivity")} /></label>
      <CaseTextLimit id={`${id}-ret-activity`} className="case-intake__help" count={values.protectedActivity?.length ?? 0} max={SHUT_OFF_RETALIATION_LIMITS.protectedActivityMax}>{t("caseIntake.shutOffActivityHelp", { min: SHUT_OFF_RETALIATION_LIMITS.protectedActivityMin, max: SHUT_OFF_RETALIATION_LIMITS.protectedActivityMax })}</CaseTextLimit>
      {activityErr && <p id={`${id}-ret-activity-err`} className="case-files__error" role="alert">{activityErr}</p>}

      <label>{actionLabel}<BusyTextarea pending={pendingWrite} name="retaliationAdverseAction" maxLength={SHUT_OFF_RETALIATION_LIMITS.adverseActionMax} required disabled={disabled} aria-invalid={actionErr ? true : undefined} aria-describedby={actionErr ? `${id}-ret-action ${id}-ret-action-err` : `${id}-ret-action`} {...field("adverseAction")} /></label>
      <CaseTextLimit id={`${id}-ret-action`} className="case-intake__help" count={values.adverseAction?.length ?? 0} max={SHUT_OFF_RETALIATION_LIMITS.adverseActionMax}>{t("caseIntake.shutOffActionHelp", { min: SHUT_OFF_RETALIATION_LIMITS.adverseActionMin, max: SHUT_OFF_RETALIATION_LIMITS.adverseActionMax })}</CaseTextLimit>
      {actionErr && <p id={`${id}-ret-action-err`} className="case-files__error" role="alert">{actionErr}</p>}

      <label>{supportLabel}<BusyTextarea pending={pendingWrite} name="retaliationRequestedSupport" maxLength={SHUT_OFF_RETALIATION_LIMITS.requestedSupportMax} disabled={disabled} aria-invalid={supportErr ? true : undefined} aria-describedby={supportErr ? `${id}-ret-support ${id}-ret-support-err` : `${id}-ret-support`} {...field("requestedSupport")} /></label>
      <CaseTextLimit id={`${id}-ret-support`} className="case-intake__help" count={values.requestedSupport?.length ?? 0} max={SHUT_OFF_RETALIATION_LIMITS.requestedSupportMax}>{t("caseIntake.shutOffSupportHelp", { min: SHUT_OFF_RETALIATION_LIMITS.requestedSupportMin, max: SHUT_OFF_RETALIATION_LIMITS.requestedSupportMax })}</CaseTextLimit>
      {supportErr && <p id={`${id}-ret-support-err`} className="case-files__error" role="alert">{supportErr}</p>}
    </fieldset>
  </>;
}

function dateOnly(value, lang) {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? new Date(`${value}T12:00:00`) : null;
  return parsed && !Number.isNaN(parsed.getTime())
    ? dateTimeFormat(lang, { year: "numeric", month: "short", day: "numeric" }).format(parsed)
    : null;
}

// What happened, the incident date, the remedy and the filing status of one
// case, read on open. Hidden entirely where the details are not available
// (null) or none of the four was recorded (cases opened before the columns), and shown as "Not recorded" field by field otherwise. A failed read
// says so and offers another try, in every window that draws this block.
export function CaseDetailsSummary({ caseId, loadDetails }) {
  const { t, lang } = useLang();
  const [state, setState] = useState({ caseId: null, details: undefined, failed: false, again: false, attempt: 0 });
  const [attempt, setAttempt] = useState(0);
  const heading = useRef(null);
  const retried = useRef(null);
  useEffect(() => {
    if (!caseId || !loadDetails) return undefined;
    let live = true;
    loadDetails(caseId).then(
      (details) => {
        if (!live) return;
        // Whoever pressed Try again gets an answer: "not available" keeps the
        // notice, and a case with nothing recorded says so field by field.
        const again = retried.current === caseId;
        setState({ caseId, details, failed: again && !details, again, attempt });
      },
      () => { if (live) setState({ caseId, details: undefined, failed: true, again: false, attempt }); },
    );
    return () => { live = false; };
  }, [caseId, loadDetails, attempt]);
  // Leaving the case ends its second try: coming back is a first opening.
  useEffect(() => () => { retried.current = null; }, [caseId]);
  // A read that succeeds on another try replaces the button that was pressed;
  // focus goes to the heading unless the person has moved on.
  useLayoutEffect(() => {
    if (state.failed || retried.current === null || retried.current !== state.caseId) return;
    retried.current = null;
    if (!document.activeElement || document.activeElement === document.body) heading.current?.focus();
  }, [state]);
  if (!loadDetails || state.caseId !== caseId) return null;
  if (state.failed) {
    const pending = state.attempt !== attempt;
    return <div className="case-intake__unavailable">
      <SpokenMessage className="case-intake__help">{t(pending ? "app.loading" : "caseIntake.detailsUnavailable")}</SpokenMessage>
      <BusyButton className="outline-pill" type="button" pending={pending} onClick={() => { retried.current = caseId; setAttempt((value) => value + 1); }}>{t("caseIntake.retry")}</BusyButton>
    </div>;
  }
  const details = state.details;
  if (!details || !(state.again || details.description || details.incidentDate || details.remedySought || details.filingStatus)) return null;
  const none = t("caseIntake.notRecorded");
  const filing = details.filingStatus === "informal" ? t("caseIntake.filingInformal")
    : details.filingStatus === "filed" ? t("caseIntake.filingFiled") : none;
  return <section className="case-intake__details" aria-label={t("caseIntake.detailsTitle")}>
    <h3 ref={heading} tabIndex={-1}>{t("caseIntake.detailsTitle")}</h3>
    <dl>
      <dt>{t("caseIntake.description")}</dt><dd className="case-intake__description">{details.description || none}</dd>
      <dt>{t("caseIntake.incidentDate")}</dt><dd>{dateOnly(details.incidentDate, lang) || none}</dd>
      <dt>{t("caseIntake.remedy")}</dt><dd>{details.remedySought || none}</dd>
      <dt>{t("caseIntake.filingStatus")}</dt><dd>{filing}</dd>
    </dl>
  </section>;
}
