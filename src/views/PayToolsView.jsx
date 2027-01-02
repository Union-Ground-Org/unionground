import { useRoutedTab, RoutedTabLink } from "../components/WorkspacePages.jsx";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  authorizePay,
  createMemoryPayCatalog,
  createPayRpcAdapter,
  createPayTools,
  presentCalculation,
  presentComparison,
  presentLoading,
  presentRetry,
} from "../features/pay/index.js";
import { withPayInputFeedback } from "../features/pay/webInputFeedback.js";
import { findMarkedRate, offerMarkedRate } from "../features/pay/mark.js";
import { usePayMark } from "../lib/payMark.js";
import { useGroupCalendarDay } from "../lib/useGroupCalendarDay.js";
import { MyPay, MyPayCell } from "../components/MyPay.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { localeFor } from "../lib/i18n/format.js";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";
import { usePayScopedActor } from "../lib/mi1PayWiring.js";
import { canLead } from "../lib/payLeaders.js";
import AltBargainingPage from "../alt/record/AltBargainingPage.jsx";
import { loadCaseworkBargainingTable } from "../lib/caseworkApi.js";
import { Button } from "../components/Button.jsx";
import { runBusyWrite, useBusyScope } from "../lib/busyWrite.js";
import { useKeptDraft } from "../lib/keptDrafts.jsx";
import { useKeptSend } from "../lib/keptSend.js";
import { useOrganizationCurrency } from "../lib/organizationCurrency.js";
import { OrganizationCurrencyRequired } from "../components/OrganizationCurrencyRequired.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "./fern-member-economics.css";
import "./payTools.css";
import SpokenMessage from "../components/SpokenMessage.jsx";

const TABS = [
  { id: "calculator", label: "pay.calculatorTab" },
  { id: "tables", label: "pay.tablesTab" },
  { id: "compare", label: "pay.compareTab" },
  // No Contract or Bargaining tab: published contract pay content needs a
  // contract, which a campaign still forming a union does not have.
];

const EMPTY_CALCULATOR = Object.freeze({
  regularHours: "40", overtimeHours: "0", overtimeMultiplier: "", nightHours: "0", nightMultiplier: "", weekendHours: "0", weekendMultiplier: "",
  standbyHours: "0", standbyHourlyRate: "", hourlyRate: "", amountPaid: "", raisePercent: "", unpaidPeriods: "", grade: "", stepNumber: "",
  effectiveOn: "", hoursPerYear: "", checksPerYear: "",
});
const EMPTY_COMPARISON = Object.freeze({
  leftGrade: "", leftStep: "", leftDate: "", rightGrade: "", rightStep: "", rightDate: "", comparisonHoursPerYear: "", comparisonChecksPerYear: "",
});
const fieldsOf = (values, setValues) => (name) => ({
  value: values[name], onChange: (event) => { const { value } = event.target; setValues((current) => ({ ...current, [name]: value })); },
});

function numberOrZero(value) {
  return value.trim() === "" ? 0 : Number(value);
}

// These hints say "dollars"; an organization in another currency reads
// the same hint naming its currency.
const CURRENCY_HINTS = new Set(["pay.inputAmountPaid", "pay.inputHourlyRate", "pay.inputStandbyRate"]);

// `hint` is guidance shown under the field. It is never a placeholder: a
// placeholder of a sentence was cut mid-word in a narrow field.
function PayInput({ label, feedback, hint = null, ...inputProps }) {
  const { t, lang } = useLang();
  const currency = useOrganizationCurrency();
  const id = useId();
  const [reason, max] = feedback || [];
  const key = reason && currency !== "USD" && CURRENCY_HINTS.has(reason) ? `${reason}.inCurrency` : reason;
  const message = key && t(key, { currency, ...(max == null ? {} : { max: new Intl.NumberFormat(lang).format(max) }) });
  const describedBy = [feedback ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="xus-field">
      <label htmlFor={id}>{label}</label>
      <input {...inputProps} id={id} className="xus-input" aria-invalid={feedback ? true : undefined} aria-describedby={describedBy} />
      {hint && <small className="xus-note" id={`${id}-hint`}>{hint}</small>}
      {feedback && <small className="xus-note xus-note--error" id={`${id}-error`} role="alert">{message}</small>}
    </div>
  );
}

// `alt` (REQ-UG-ALT-PORT-MEMBER-PAGES-20261030): under the alternate
// shell the same tabs and tools sit in the prototype's Bargaining page
// (src/alt/record/AltBargainingPage.jsx); the classic page is unchanged.
function PayToolsViewBody({ alt = false, onOpenHome = null, lang = "en", actor, client = null, api = null, demo = false, canSavePayMark, authKey }) {
  const currency = useOrganizationCurrency();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  void lang;
  const { t, lang: language } = useLang();
  const locale = localeFor(language);
  const { actor: scopedActor, retry: retrySessionScope } = usePayScopedActor(client, actor);
  const catalogApi = useMemo(() => api || (client ? createPayRpcAdapter(client) : null), [api, client]);
  const [catalog, setCatalog] = useState(() => createMemoryPayCatalog());
  const [catalogState, setCatalogState] = useState("ready");
  const catalogRequest = useRef(0);
  // Writes are bound to the organization this page rendered.
  const leader = canLead(scopedActor);
  // The alternate shell's live table: the chapter's bargaining sessions and
  // proposals. RLS alone decides who reads them (stewards, coordinators,
  // advisors, admins and VPs, at chapter or organization scope); anyone else
  // gets no sessions and keeps the page's "nothing posted" state.
  const tableChapterId = alt && client ? scopedActor.chapterId || null : null;
  const [bargainingTable, setBargainingTable] = useState(null);
  useEffect(() => {
    if (!tableChapterId) {
      setBargainingTable(null);
      return undefined;
    }
    let active = true;
    setBargainingTable({ state: "loading", sessions: [] });
    loadCaseworkBargainingTable(client, tableChapterId).then(
      (sessions) => { if (active) setBargainingTable({ state: "success", sessions }); },
      () => { if (active) setBargainingTable({ state: "error", sessions: [] }); },
    );
    return () => { active = false; };
  }, [client, tableChapterId]);
  const tools = useMemo(
    () => createPayTools({ actor: scopedActor, catalog, currency, locale }),
    [catalog, scopedActor, currency, locale],
  );
  const [tab, setTab] = useRoutedTab("pay", "calculator");
  // The numbers stay over a menu press (keptDrafts.jsx); the result is worked
  // out again with Calculate. A rate that is only offered is not typed.
  const [calculator, setCalculator] = useKeptDraft("pay.calculator", EMPTY_CALCULATOR, { label: () => t("pay.leaveCalculator") });
  const [comparing, setComparing] = useKeptDraft("pay.comparison", EMPTY_COMPARISON, { label: () => t("pay.leaveComparison") });
  const calculatorField = fieldsOf(calculator, setCalculator);
  const comparisonField = fieldsOf(comparing, setComparing);
  const {
    regularHours, overtimeHours, overtimeMultiplier, nightHours, nightMultiplier, weekendHours, weekendMultiplier, standbyHours, standbyHourlyRate,
    hourlyRate, amountPaid, raisePercent, unpaidPeriods, grade, stepNumber, effectiveOn, hoursPerYear, checksPerYear,
  } = calculator;
  const { leftGrade, leftStep, leftDate, rightGrade, rightStep, rightDate, comparisonHoursPerYear, comparisonChecksPerYear } = comparing;
  const [rateTouched, setRateTouched] = useState(false);
  const [resultState, setResult] = useState(null);
  const [comparisonState, setComparison] = useState(null);
  // Keep successful results in cents until render so switching languages
  // reformats an existing estimate without rerunning the calculation.
  const result = resultState?.ok ? presentCalculation(resultState, { currency: resultState.currency, locale }) : resultState;
  const comparison = comparisonState?.ok ? presentComparison(comparisonState, { currency: comparisonState.currency, locale }) : comparisonState;
  const [fromTouched, setFromTouched] = useState(false);
  const rejectedForm = useRef(null);

  // A submit can produce the same feedback again. Use the submitted form
  // once its latest invalid markers have been committed, in document order.
  useLayoutEffect(() => {
    const form = rejectedForm.current;
    rejectedForm.current = null;
    form?.querySelector('input[aria-invalid="true"]')?.focus();
  }, [resultState, comparisonState]);

  const reloadCatalog = useCallback(async () => {
    const request = ++catalogRequest.current;
    setComparison(null);
    if (scopedActor.organizationScopeState !== "ready") {
      setCatalog(createMemoryPayCatalog());
      setCatalogState(scopedActor.organizationScopeState);
      setResult((current) => {
        if (scopedActor.organizationScopeState === "loading") {
          return current?.state === "loading" ? current : null;
        }
        if (current?.state === "loading") return presentRetry(current.title);
        return current?.state === "retry" ? current : null;
      });
      return;
    }
    setResult(null);
    if (!catalogApi || !scopedActor.selectedOrganizationId) {
      setCatalog(createMemoryPayCatalog());
      setCatalogState("ready");
      return;
    }
    setCatalogState("loading");
    const loaded = await catalogApi.loadCatalog();
    if (request !== catalogRequest.current) return;
    if (!loaded.ok) {
      setCatalog(createMemoryPayCatalog());
      setCatalogState("retry");
      setResult((current) => current?.state === "loading"
        ? presentRetry(current.title)
        : current);
      return;
    }
    setCatalog(loaded.catalog);
    setCatalogState("ready");
    setResult((current) => current?.state === "loading" ? null : current);
  }, [catalogApi, scopedActor.organizationScopeState, scopedActor.selectedOrganizationId]);

  const retryPayData = useCallback(() => {
    if (scopedActor.organizationScopeState === "retry") {
      setCatalogState("loading");
      setResult((current) => current?.state === "retry"
        ? presentLoading(current.title)
        : current);
      retrySessionScope();
      return;
    }
    void reloadCatalog();
  }, [reloadCatalog, retrySessionScope, scopedActor.organizationScopeState]);

  useEffect(() => {
    void reloadCatalog();
    return () => {
      catalogRequest.current += 1;
    };
  }, [reloadCatalog]);

  const tables = catalogState === "loading"
    ? presentLoading(t("pay.tablesTab"))
    : catalogState === "retry"
      ? presentRetry(t("pay.tablesTab"))
      : tools.presentTables({});

  // The rate this person marked as theirs. It stands in for the
  // estimate's and the comparison's starting fields only while they are empty.
  const payMark = usePayMark({ userId: scopedActor.userId, organizationId: scopedActor.selectedOrganizationId, demo, canSave: canSavePayMark, authKey });
  const [justMarked, setJustMarked] = useState(false);
  const markHeading = useRef(null);
  // Marking a rate replaces the pressed button, so focus goes to the rate that
  // now carries the mark, or to My pay when the filters leave that rate out.
  useEffect(() => {
    if (!justMarked) return;
    const card = markHeading.current?.closest(".xus-card");
    (card?.querySelector(".mi1-pay__is-mine") ?? markHeading.current)?.focus();
    setJustMarked(false);
  }, [justMarked]);
  const today = useGroupCalendarDay({ chapterId: scopedActor.chapterId });
  const scaleRows = tables.state === "success" ? tables.rows : [];
  const scaleRead = tables.state === "success" || (tables.state === "empty" && !tables.reason);
  const markedRate = scaleRead ? findMarkedRate(scaleRows, payMark.mark, today) : null;
  const marking = payMark.available && scaleRead && (scaleRows.length > 0 || payMark.mark)
    ? { ...payMark, rate: markedRate, rows: scaleRows, heading: markHeading, onMarked: () => setJustMarked(true) } : null;
  const from = offerMarkedRate({ grade: leftGrade, step: leftStep, date: leftDate }, fromTouched, markedRate?.row ?? null);
  const published = offerMarkedRate({ grade, step: stepNumber }, rateTouched, markedRate?.row ?? null);
  function editFrom(change) {
    const next = { ...from, ...change };
    setComparing((current) => ({ ...current, leftGrade: next.grade, leftStep: next.step, leftDate: next.date }));
    setFromTouched(true);
  }
  function editPublished(change) {
    const next = { ...published, ...change };
    setCalculator((current) => ({ ...current, grade: next.grade, stepNumber: next.step }));
    setRateTouched(true);
  }

  function calculate(event) {
    event.preventDefault();
    const hourly = hourlyRate.trim() === "" ? undefined : Number(hourlyRate);
    const usesCatalogRate = hourlyRate.trim() === ""
      && (published.grade.trim() !== "" || published.step.trim() !== "");
    if (scopedActor.organizationScopeState !== "ready") {
      setResult(scopedActor.organizationScopeState === "loading"
        ? presentLoading(t("pay.calculatorTitle"))
        : presentRetry(t("pay.calculatorTitle")));
      return;
    }
    if (usesCatalogRate && catalogState !== "ready") {
      setResult(catalogState === "loading"
        ? presentLoading(t("pay.calculatorTitle"))
        : presentRetry(t("pay.calculatorTitle")));
      return;
    }
    const rules = {};
    if (overtimeMultiplier.trim() !== "") rules.overtimeMultiplier = Number(overtimeMultiplier);
    if (nightMultiplier.trim() !== "") rules.nightMultiplier = Number(nightMultiplier);
    if (weekendMultiplier.trim() !== "") rules.weekendMultiplier = Number(weekendMultiplier);
    if (standbyHourlyRate.trim() !== "") {
      rules.standbyHourlyCents = Math.round(Number(standbyHourlyRate) * 100);
    }
    if (hoursPerYear.trim() !== "") rules.hoursPerYear = Number(hoursPerYear);
    if (checksPerYear.trim() !== "") rules.checksPerYear = Number(checksPerYear);
    const input = {
      hours: {
        regular: numberOrZero(regularHours),
        overtime: numberOrZero(overtimeHours),
        night: numberOrZero(nightHours),
        weekend: numberOrZero(weekendHours),
        standby: numberOrZero(standbyHours),
      },
      hourlyRate: hourlyRate.trim() === "" ? undefined : hourly,
      amountPaid: amountPaid.trim() === "" ? undefined : Number(amountPaid),
      raisePercent: raisePercent.trim() === "" ? undefined : Number(raisePercent),
      unpaidPayPeriods: unpaidPeriods.trim() === "" ? 0 : Number(unpaidPeriods),
      grade: published.grade.trim() || undefined,
      stepNumber: published.step.trim() === "" ? undefined : Number(published.step),
      effectiveOn: effectiveOn || undefined,
    };
    const calculated = tools.calculate(input, rules);
    if (calculated.ok) {
      setResult({ ...calculated, currency });
      return;
    }
    const presentation = withPayInputFeedback(presentCalculation(calculated), rules, input);
    if (presentation.fieldFeedback) rejectedForm.current = event.currentTarget;
    setResult(presentation);
  }

  function compare(event) {
    event.preventDefault();
    if (catalogState !== "ready") {
      setComparison(catalogState === "loading"
        ? presentLoading(t("pay.comparisonTitle"))
        : presentRetry(t("pay.comparisonTitle")));
      return;
    }
    const rules = {
      hoursPerYear: comparisonHoursPerYear.trim() === "" ? undefined : Number(comparisonHoursPerYear),
      checksPerYear: comparisonChecksPerYear.trim() === "" ? undefined : Number(comparisonChecksPerYear),
    };
    const compared = tools.compare(
      {
        grade: from.grade.trim() || undefined,
        stepNumber: from.step.trim() === "" ? undefined : Number(from.step),
        effectiveOn: from.date || undefined,
      },
      {
        grade: rightGrade.trim() || undefined,
        stepNumber: rightStep.trim() === "" ? undefined : Number(rightStep),
        effectiveOn: rightDate || undefined,
      },
      rules,
    );
    if (compared.ok) {
      setComparison({ ...compared, currency });
      return;
    }
    const next = withPayInputFeedback(presentComparison(compared), rules);
    if (next.fieldFeedback) rejectedForm.current = event.currentTarget;
    setComparison(next);
  }

  const tabBar = (
    <div className={alt ? "ug-seg ug-rec-seg" : "mwl-tabs"} role="group" aria-label={t("pay.title")}>
      {TABS.filter((entry) => !entry.leaders || leader).map(({ id, label }) => (
        <RoutedTabLink group="pay" value={id}
          key={id}
          type="button"
          className={alt ? "ug-rec-seg-tab" : "mwl-tab"}
          aria-pressed={tab === id}
          onClick={() => setTab(id)}
        >
          {t(label)}
        </RoutedTabLink>
      ))}
    </div>
  );
  const publisher = <CatalogPublisher
    key={scopedActor.selectedOrganizationId ?? "no-organization"}
    actor={scopedActor}
    api={catalogApi}
    onPublished={reloadCatalog}
  />;
  const separatePublisher = authorizePay({ actor: scopedActor, organizationId: scopedActor.selectedOrganizationId, capability: "write_catalog" }).ok;
  const tabPanels = (
    <>
      {tab === "calculator" && (
        <section className="plane-card xus-card mi1-pay__calculation">
          <form className="xus-formgrid xus-cardbody mi1-pay__calculator" onSubmit={calculate} onChange={() => { if (result?.fieldFeedback) setResult(null); }}>
            <PayInput label={t("pay.regularHours")} feedback={result?.fieldFeedback?.regular}
              inputMode="decimal" {...calculatorField("regularHours")} />
            <PayInput label={t("pay.overtimeHours")} feedback={result?.fieldFeedback?.overtime}
              inputMode="decimal" {...calculatorField("overtimeHours")} />
            {numberOrZero(overtimeHours) > 0 || overtimeMultiplier.trim() !== "" ? (
              <PayInput label={t("pay.overtimeMultiplier")} feedback={result?.fieldFeedback?.overtimeMultiplier}
                inputMode="decimal" {...calculatorField("overtimeMultiplier")} hint={t("pay.ruleUnsetHint")} />
            ) : null}
            <PayInput label={t("pay.nightHours")} feedback={result?.fieldFeedback?.night}
              inputMode="decimal" {...calculatorField("nightHours")} />
            {numberOrZero(nightHours) > 0 || nightMultiplier.trim() !== "" ? (
              <PayInput label={t("pay.nightMultiplier")} feedback={result?.fieldFeedback?.nightMultiplier}
                inputMode="decimal" {...calculatorField("nightMultiplier")} hint={t("pay.ruleUnsetHint")} />
            ) : null}
            <PayInput label={t("pay.weekendHours")} feedback={result?.fieldFeedback?.weekend}
              inputMode="decimal" {...calculatorField("weekendHours")} />
            {numberOrZero(weekendHours) > 0 || weekendMultiplier.trim() !== "" ? (
              <PayInput label={t("pay.weekendMultiplier")} feedback={result?.fieldFeedback?.weekendMultiplier}
                inputMode="decimal" {...calculatorField("weekendMultiplier")} hint={t("pay.ruleUnsetHint")} />
            ) : null}
            <PayInput label={t("pay.standbyHours")} feedback={result?.fieldFeedback?.standby}
              inputMode="decimal" {...calculatorField("standbyHours")} />
            {numberOrZero(standbyHours) > 0 || standbyHourlyRate.trim() !== "" ? (
              <PayInput label={t("pay.standbyHourlyRate")} feedback={result?.fieldFeedback?.standbyHourlyCents}
                inputMode="decimal" {...calculatorField("standbyHourlyRate")} hint={t("pay.ruleUnsetHint")} />
            ) : null}
            <PayInput label={t("pay.hourlyRate")} feedback={result?.fieldFeedback?.hourlyRate}
              inputMode="decimal" {...calculatorField("hourlyRate")} hint={t("pay.hourlyRateHint")} />
            <PayInput label={t("pay.grade")} feedback={result?.fieldFeedback?.grade}
              value={published.grade} onChange={(event) => editPublished({ grade: event.target.value })} hint={published.offered ? t("pay.mineOffered") : null} />
            <PayInput label={t("pay.step")} feedback={result?.fieldFeedback?.stepNumber}
              inputMode="numeric" value={published.step} onChange={(event) => editPublished({ step: event.target.value })} />
            {hourlyRate.trim() === "" && (published.grade.trim() !== "" || published.step.trim() !== "") ? (
              <PayInput label={t("pay.calculationDate")} feedback={result?.fieldFeedback?.effectiveOn}
                type="date" {...calculatorField("effectiveOn")} />
            ) : null}
            <PayInput label={t("pay.amountPaid")} feedback={result?.fieldFeedback?.amountPaid}
              inputMode="decimal" {...calculatorField("amountPaid")} />
            <PayInput label={t("pay.raisePercent")} feedback={result?.fieldFeedback?.raisePercent}
              inputMode="decimal" {...calculatorField("raisePercent")} />
            <PayInput label={t("pay.unpaidPeriods")} feedback={result?.fieldFeedback?.unpaidPayPeriods}
              inputMode="numeric" {...calculatorField("unpaidPeriods")} />
            {(raisePercent.trim() !== "" || hoursPerYear.trim() !== "" || checksPerYear.trim() !== "") ? (
              <>
                <PayInput label={t("pay.hoursPerYear")} feedback={result?.fieldFeedback?.hoursPerYear}
                  inputMode="numeric" {...calculatorField("hoursPerYear")} hint={t("pay.ruleUnsetHint")} />
                <PayInput label={t("pay.checksPerYear")} feedback={result?.fieldFeedback?.checksPerYear}
                  inputMode="numeric" {...calculatorField("checksPerYear")} hint={t("pay.ruleUnsetHint")} />
              </>
            ) : null}
            <button type="submit" className="xus-btn xus-btn--go">{t("pay.calculate")}</button>
          </form>
          {result ? (
            <PayPresentation presentation={result} onRetry={retryPayData} retryLabel={t("app.tryAgain")} />
          ) : (
            <p className="xus-note xus-cardbody">{t("pay.calculatorHint")}</p>
          )}
        </section>
      )}

      {tab === "tables" && <>
        <section className="plane-card xus-card">
          {marking && <MyPay marking={marking} />}
          <PayPresentation presentation={tables} onRetry={retryPayData} retryLabel={t("app.tryAgain")} scaleFilters marking={marking} />
          {!separatePublisher && publisher}
        </section>
        {separatePublisher && <section className="plane-card xus-card mi1-pay__publishing" aria-label={t("pay.publisherTitle")}>{publisher}</section>}
      </>}


      {tab === "compare" && (tables.state === "success" ? (
        <section className="plane-card xus-card mi1-pay__calculation">
          <form className="xus-form xus-cardbody mi1-pay__compare-form" onSubmit={compare} onChange={() => { if (comparison?.fieldFeedback) setComparison(null); }}>
            <PayInput label={t("pay.leftGrade")} feedback={comparison?.fieldFeedback?.["left.grade"]}
              value={from.grade} onChange={(event) => editFrom({ grade: event.target.value })} hint={from.offered ? t("pay.mineOffered") : null} />
            <PayInput label={t("pay.leftStep")} feedback={comparison?.fieldFeedback?.["left.stepNumber"]}
              inputMode="numeric" value={from.step} onChange={(event) => editFrom({ step: event.target.value })} />
            <PayInput label={t("pay.leftDate")} feedback={comparison?.fieldFeedback?.["left.effectiveOn"]}
              type="date" value={from.date} onChange={(event) => editFrom({ date: event.target.value })} />
            <PayInput label={t("pay.rightGrade")} feedback={comparison?.fieldFeedback?.["right.grade"]}
              {...comparisonField("rightGrade")} />
            <PayInput label={t("pay.rightStep")} feedback={comparison?.fieldFeedback?.["right.stepNumber"]}
              inputMode="numeric" {...comparisonField("rightStep")} />
            <PayInput label={t("pay.rightDate")} feedback={comparison?.fieldFeedback?.["right.effectiveOn"]}
              type="date" {...comparisonField("rightDate")} />
            <PayInput label={t("pay.hoursPerYear")} feedback={comparison?.fieldFeedback?.hoursPerYear}
              inputMode="numeric" {...comparisonField("comparisonHoursPerYear")} hint={t("pay.ruleUnsetHint")} />
            <PayInput label={t("pay.checksPerYear")} feedback={comparison?.fieldFeedback?.checksPerYear}
              inputMode="numeric" {...comparisonField("comparisonChecksPerYear")} hint={t("pay.ruleUnsetHint")} />
            <button type="submit" className="xus-btn xus-btn--go">{t("pay.compare")}</button>
          </form>
          {comparison ? (
            <PayPresentation presentation={comparison} onRetry={retryPayData} retryLabel={t("app.tryAgain")} />
          ) : (
            <p className="xus-note xus-cardbody">{t("pay.comparisonHint")}</p>
          )}
        </section>
      ) : (
        <section className="plane-card xus-card">
          <PayPresentation presentation={tables} onRetry={retryPayData} retryLabel={t("app.tryAgain")} />
          {tables.state === "empty" && !tables.reason
            && authorizePay({ actor: scopedActor, organizationId: scopedActor.selectedOrganizationId, capability: "write_catalog" }).ok
            && typeof catalogApi?.upsertGrade === "function" && typeof catalogApi?.upsertStep === "function" && (
              <div className="xus-cardbody">
                <RoutedTabLink group="pay" value="tables" className="xus-btn" onClick={() => setTab("tables")}>
                  {t("pay.publisherTitle")}
                </RoutedTabLink>
              </div>
            )}
        </section>
      ))}
    </>
  );

  if (alt) return <AltBargainingPage fern={fern} tables={tables} bargaining={bargainingTable} tabs={tabBar} onOpenHome={onOpenHome}>{tabPanels}</AltBargainingPage>;

  return (
    <div className="screen mi1-pay-screen" data-mi1-surface="pay-tools">
      <header className="phead">
        <div className="phead__copy">
          <h1 className="phead__title">{t("pay.title")}</h1>
        </div>
      </header>
      {tabBar}

      {tabPanels}
    </div>
  );
}

// Mirrors the catalog normalizer's step bounds so a bad value is refused at the field.
function isCatalogStep(value) {
  return /^\d{1,2}$/.test(value.trim()) && Number(value) >= 1;
}

const publishOrThrow = (action) => async () => {
  const result = await action();
  if (!result.ok) throw Object.assign(new Error("Not published"), { refusal: result });
  return result;
};

function CatalogPublisher({ actor, api, onPublished }) {
  const { t } = useLang();
  // A published rate is in the organization's currency.
  const currency = useOrganizationCurrency();
  const [gradeCode, setGradeCode] = useState("");
  const [gradeTitle, setGradeTitle] = useState("");
  const [jobFamily, setJobFamily] = useState("");
  const [stepCount, setStepCount] = useState("");
  const [description, setDescription] = useState("");
  const [stepGrade, setStepGrade] = useState("");
  const [publishedStep, setPublishedStep] = useState("");
  const [publishedEffectiveOn, setPublishedEffectiveOn] = useState("");
  const [publishedHourlyRate, setPublishedHourlyRate] = useState("");
  const [working, setBusy] = useState(null);
  // Another tab or a menu press keeps both forms. A publish that still ran when
  // the officer left is waited for, and its answer is said here (keptSend.js).
  const gradeValues = { gradeCode, gradeTitle, jobFamily, stepCount, description };
  const stepValues = { stepGrade, publishedStep, publishedEffectiveOn, publishedHourlyRate };
  const fillGrade = (next) => { setGradeCode(next.gradeCode); setGradeTitle(next.gradeTitle); setJobFamily(next.jobFamily); setStepCount(next.stepCount); setDescription(next.description); };
  const fillStep = (next) => { setStepGrade(next.stepGrade); setPublishedStep(next.publishedStep); setPublishedEffectiveOn(next.publishedEffectiveOn); setPublishedHourlyRate(next.publishedHourlyRate); };
  const publishing = (kind, values, fill, label) => {
    const reset = () => fill(Object.fromEntries(Object.keys(values).map((name) => [name, ""])));
    return {
      read: () => (Object.values(values).some((value) => value.trim()) ? values : null), restore: fill, label, reset,
      same: (one, other) => JSON.stringify(one) === JSON.stringify(other),
      ended: ({ saved, error }, sent, elsewhere) => {
        if (!elsewhere) return;
        setStatus(published(kind, saved ? { ok: true } : error.refusal));
        if (!saved) return;
        // Newer words typed while the answer was out stay.
        if (JSON.stringify(values) === JSON.stringify(sent)) reset();
        void onPublished();
      },
    };
  };
  const gradeForm = useKeptSend("pay.publish-grade", publishing("grade", gradeValues, fillGrade, () => t("pay.leaveGrade")));
  const stepForm = useKeptSend("pay.publish-step", publishing("step", stepValues, fillStep, () => t("pay.leaveStep")));
  const busy = working ?? (gradeForm.waiting ? "grade" : stepForm.waiting ? "step" : null);
  // Record 8435: a synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());
  const [status, setStatus] = useState(null);
  const [stepErrors, setStepErrors] = useState({ stepCount: false, publishedStep: false });
  const organizationId = actor.selectedOrganizationId;
  // Record 8435: the parent remounts this form for each organization, which
  // ends busy and the lock together; a publish from an earlier mount must not
  // reload the catalog the page now shows.
  const publishScope = useBusyScope(organizationId);
  const writeGate = authorizePay({ actor, organizationId, capability: "write_catalog" });
  const hasWriters = typeof api?.upsertGrade === "function" && typeof api?.upsertStep === "function";

  function published(kind, result) {
    if (result?.ok) return { state: "success", message: kind === "grade" ? t("pay.gradePublished") : t("pay.stepPublished") };
    return { state: "error", message: result?.reason === "invalid_input" ? t("pay.publisherInvalid") : t("pay.publisherFailed") };
  }

  function publish(kind, action) {
    return runBusyWrite(busyWriteRef, `publish:${publishScope.generation}`, () => publishNow(kind, action));
  }

  async function publishNow(kind, action) {
    const generation = publishScope.generation;
    setBusy(kind);
    setStatus(null);
    try {
      const answer = await (kind === "grade" ? gradeForm.send(gradeValues, publishOrThrow(action)) : stepForm.send(stepValues, publishOrThrow(action)));
      if (!answer || !publishScope.isCurrent(generation)) return;
      setStatus(published(kind, answer.saved ? { ok: true } : answer.error.refusal));
      if (answer.saved) await onPublished();
    } catch {
      if (publishScope.isCurrent(generation)) setStatus({ state: "error", message: t("pay.publisherFailed") });
    } finally {
      if (publishScope.isCurrent(generation)) setBusy(null);
    }
  }

  if (!writeGate.ok) {
    return <p className="xus-note xus-cardbody xus-cardbody--divided">{t("pay.publisherRestricted")}</p>;
  }
  if (!actor.mfaSatisfied) {
    return <p className="xus-note xus-cardbody xus-cardbody--divided">{t("pay.publisherMfa")}</p>;
  }
  if (!hasWriters) {
    return <p className="xus-note xus-cardbody xus-cardbody--divided">{t("pay.publisherUnavailable")}</p>;
  }

  return (
    <div className="xus-cardbody">
      <h2>{t("pay.publisherTitle")}</h2>
      <p className="xus-note">{t("pay.publisherHelp")}</p>
      <form className="xus-form" onSubmit={(event) => {
        event.preventDefault();
        const stepCountInvalid = stepCount.trim() !== "" && !isCatalogStep(stepCount);
        setStepErrors((current) => ({ ...current, stepCount: stepCountInvalid }));
        if (stepCountInvalid) return;
        void publish("grade", () => api.upsertGrade(actor, {
          organizationId,
          grade: gradeCode,
          title: gradeTitle,
          jobFamily: jobFamily || null,
          stepCount: stepCount.trim() === "" ? null : Number(stepCount),
          description: description || null,
        }));
      }}>
        <h3>{t("pay.publishGradeTitle")}</h3>
        <div className="xus-formgrid">
          <label className="xus-field">
            {t("pay.catalogGrade")}
            <input className="xus-input" required value={gradeCode} onChange={(event) => setGradeCode(event.target.value)} />
          </label>
          <label className="xus-field">
            {t("pay.gradeTitle")}
            <input className="xus-input" required maxLength={120} value={gradeTitle} onChange={(event) => setGradeTitle(event.target.value)} />
          </label>
          <label className="xus-field">
            {t("pay.jobFamily")}
            <input className="xus-input" maxLength={80} value={jobFamily} onChange={(event) => setJobFamily(event.target.value)} />
          </label>
          <label className="xus-field">
            {t("pay.stepCount")}
            <input className="xus-input" inputMode="numeric" min="1" max="99" value={stepCount} aria-invalid={stepErrors.stepCount || undefined} aria-describedby={stepErrors.stepCount ? "pay-step-count-error" : undefined} onChange={(event) => setStepCount(event.target.value)} />
          </label>
          {stepErrors.stepCount ? <p className="xus-note xus-note--error" id="pay-step-count-error">{t("pay.stepRangeInvalid")}</p> : null}
        </div>
        <label className="xus-field">
          {t("pay.gradeDescription")}
          <textarea className="xus-input xus-input--area" maxLength={400} value={description} onChange={(event) => setDescription(event.target.value)} />
        </label>
        <Button type="submit" className="pay-publish-submit" pending={busy !== null}>
          {busy === "grade" ? t("pay.publishing") : t("pay.publishGrade")}
        </Button>
      </form>
      <form className="xus-form xus-cardbody--divided mi1-pay__publisher-form" onSubmit={(event) => {
        event.preventDefault();
        const publishedStepInvalid = !isCatalogStep(publishedStep);
        setStepErrors((current) => ({ ...current, publishedStep: publishedStepInvalid }));
        if (publishedStepInvalid) return;
        void publish("step", () => api.upsertStep(actor, {
          organizationId,
          grade: stepGrade,
          stepNumber: Number(publishedStep),
          effectiveOn: publishedEffectiveOn,
          hourlyRate: Number(publishedHourlyRate),
          currency,
        }));
      }}>
        <h3>{t("pay.publishStepTitle")}</h3>
        <p className="xus-note">{t("pay.publishStepHelp")}</p>
        <div className="xus-formgrid">
          <label className="xus-field">
            {t("pay.stepGrade")}
            <input className="xus-input" required value={stepGrade} onChange={(event) => setStepGrade(event.target.value)} />
          </label>
          <label className="xus-field">
            {t("pay.catalogStep")}
            <input className="xus-input" required inputMode="numeric" min="1" max="99" value={publishedStep} aria-invalid={stepErrors.publishedStep || undefined} aria-describedby={stepErrors.publishedStep ? "pay-catalog-step-error" : undefined} onChange={(event) => setPublishedStep(event.target.value)} />
          </label>
          {stepErrors.publishedStep ? <p className="xus-note xus-note--error" id="pay-catalog-step-error">{t("pay.stepRangeInvalid")}</p> : null}
          <label className="xus-field">
            {t("pay.catalogEffectiveOn")}
            <input className="xus-input" required type="date" value={publishedEffectiveOn} onChange={(event) => setPublishedEffectiveOn(event.target.value)} />
          </label>
          <label className="xus-field">
            {t("pay.catalogHourlyRate")}
            <input className="xus-input" required inputMode="decimal" value={publishedHourlyRate} onChange={(event) => setPublishedHourlyRate(event.target.value)} />
          </label>
        </div>
        <Button type="submit" className="pay-publish-submit" pending={busy !== null}>
          {busy === "step" ? t("pay.publishing") : t("pay.publishStep")}
        </Button>
      </form>
      {status ? (
        <SpokenMessage className={`xus-note xus-note--${status.state}`}>{status.message}</SpokenMessage>
      ) : null}
    </div>
  );
}

function PayPresentation({ presentation, onRetry = null, retryLabel = "Try again", scaleFilters = false, marking = null }) {
  const { t, lang } = useLang();
  if (!presentation || presentation.fieldFeedback) return null;
  if (presentation.state !== "success") {
    return (
      <div className="empty-state">
        <SpokenMessage>{localizedPayMessage(presentation, t)}</SpokenMessage>
        <small>{t("pay.disclaimer")}</small>
        {presentation.state === "retry" && onRetry ? (
          <button type="button" className="xus-btn" onClick={onRetry}>{retryLabel}</button>
        ) : null}
      </div>
    );
  }
  const showAnnual = presentation.rows?.some((row) => row.annual != null);
  return (
    // The scale holds controls, so it is not a status message: marking
    // a rate would read the whole table out again.
    <div className="xus-cardbody mi1-pay__result" {...(scaleFilters ? {} : { role: "status", "aria-live": "polite" })}>
      {presentation.rate ? (
        <p>{t("pay.hourlyRate")}: <strong>{presentation.rate.hourly}</strong> · {t("pay.annual")}: {presentation.rate.annual ?? t("pay.notSet")}</p>
      ) : null}
      {presentation.cards?.map((card) => (
        <p key={card.kind}>
          {t(`pay.bucket.${card.kind}`)}: {card.hours} {t("pay.hoursShort")} × {card.rate} = <strong>{card.amount}</strong>
        </p>
      ))}
      {presentation.grossOwed ? <p className="mi1-pay__headline">{t("pay.grossOwed")}: <strong>{presentation.grossOwed}</strong></p> : null}
      {presentation.amountPaid ? <p>{t("pay.amountPaid")}: {presentation.amountPaid}</p> : null}
      {presentation.underpayment ? <p>{t("pay.underpayment")}: {presentation.underpayment}</p> : null}
      {presentation.backPay ? <p>{t("pay.backPay")}: <strong>{presentation.backPay}</strong></p> : null}
      {presentation.raise ? (
        <>
          <p>{t("pay.raiseResult")}: {presentation.raise.percent}%</p>
          <p>{t("pay.currentAnnual")}: {presentation.raise.nowAnnual}</p>
          <p>{t("pay.newAnnual")}: {presentation.raise.newAnnual}</p>
          <p>{t("pay.annualRaiseDelta")}: {presentation.raise.annualDelta}</p>
          <p>{t("pay.perCheckDelta")}: {presentation.raise.perCheckDelta}</p>
          <p>{t("pay.raiseRetro")}: {presentation.raise.retro}</p>
        </>
      ) : null}
      {presentation.left && presentation.right ? (
        <>
          <p>
            {t("pay.comparisonFrom")}: {presentation.left.grade} · {t("pay.step")} {presentation.left.stepNumber} · {presentation.left.hourly} · {formatCalendarDay(presentation.left.effectiveOn, lang)}
          </p>
          <p>
            {t("pay.comparisonTo")}: {presentation.right.grade} · {t("pay.step")} {presentation.right.stepNumber} · {presentation.right.hourly} · {formatCalendarDay(presentation.right.effectiveOn, lang)}
          </p>
          <p className="mi1-pay__headline">{t("pay.hourlyDelta")}: <strong>{presentation.hourlyDelta}</strong></p>
          <p>{t("pay.annualDelta")}: {presentation.annualDelta}</p>
          <p>{t("pay.perCheckDelta")}: {presentation.perCheckDelta}</p>
        </>
      ) : null}
      {presentation.rows?.length > 0 && <PayScaleTable rows={presentation.rows} showAnnual={showAnnual} filters={scaleFilters} marking={marking} />}
      {!(scaleFilters && presentation.rows?.length > 0) && <p className="xus-note">{t("pay.disclaimer")}</p>}
    </div>
  );
}

// The pay-scale tab listed every grade, step and
// year in one table with no way to narrow it. A long scale (more than
// PAY_SCALE_FILTER_FROM rows) gets Grade and Year choices. Year starts on the
// rates in force: the year of the newest effective date on or before today,
// so early in a year rates that take effect later do not hide last year's. With no rate in force yet it starts on All.
const PAY_SCALE_FILTER_FROM = 12;

function defaultPayYear(rows, today = new Date()) {
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const inForce = rows.map((row) => String(row.effectiveOn).slice(0, 10)).filter((on) => /^\d{4}-\d{2}-\d{2}$/u.test(on) && on <= day).sort().at(-1);
  return inForce ? inForce.slice(0, 4) : "";
}

function PayScaleTable({ rows, showAnnual, filters = false, marking = null }) {
  const { t, lang } = useLang();
  const gradeId = useId();
  const yearId = useId();
  const grades = useMemo(() => [...new Set(rows.map((row) => row.grade))], [rows]);
  const years = useMemo(() => [...new Set(rows.map((row) => String(row.effectiveOn).slice(0, 4)))].sort().reverse(), [rows]);
  const filterable = filters && rows.length > PAY_SCALE_FILTER_FROM;
  const [grade, setGrade] = useState("");
  const [year, setYear] = useState(() => defaultPayYear(rows));
  const chosenGrade = grades.includes(grade) ? grade : "";
  const chosenYear = years.includes(year) ? year : "";
  const shown = filterable
    ? rows.filter((row) => (!chosenGrade || row.grade === chosenGrade) && (!chosenYear || String(row.effectiveOn).startsWith(`${chosenYear}-`)))
    : rows;
  return (
    <>
      {/* The estimate note sits above a long scale, not
          after it. */}
      {filters && <p className="xus-note">{t("pay.disclaimer")}</p>}
      {filterable && (
        <div className="mi1-pay__filters" role="group" aria-label={t("pay.scaleFilters")}>
          <label htmlFor={gradeId}>{t("pay.grade")}
            <select id={gradeId} className="xus-input" value={chosenGrade} onChange={(event) => setGrade(event.target.value)}>
              <option value="">{t("pay.allGrades")}</option>
              {grades.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label htmlFor={yearId}>{t("pay.scaleYear")}
            <select id={yearId} className="xus-input" value={chosenYear} onChange={(event) => setYear(event.target.value)}>
              <option value="">{t("pay.allYears")}</option>
              {years.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <p className="mi1-pay__filter-count" aria-live="polite">{t("pay.scaleShowing", { shown: shown.length, total: rows.length })}</p>
        </div>
      )}
      {/* A styled table in every look, capped so a long
          scale scrolls inside the card instead of stretching the page. */}
      {shown.length > 0 && (
        <div className="mi1-pay__table-scroll" role="region" tabIndex={0} aria-label={t("pay.tablesTab")}>
          <table className="mi1-pay__table">
            <thead>
              <tr>
                <th scope="col">{t("pay.grade")}</th>
                <th scope="col">{t("pay.step")}</th>
                <th scope="col">{t("pay.effectiveOn")}</th>
                <th scope="col" className="mi1-pay__num">{t("pay.hourlyRate")}</th>
                {showAnnual && <th scope="col" className="mi1-pay__num">{t("pay.annual")}</th>}
                {marking && <th scope="col">{t("pay.mine")}</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={`${row.grade}-${row.stepNumber}-${row.effectiveOn}`}>
                  <td>{row.grade}</td>
                  <td>{row.stepNumber}</td>
                  <td>{formatCalendarDay(row.effectiveOn, lang)}</td>
                  <td className="mi1-pay__num">{row.hourly}</td>
                  {showAnnual && <td className="mi1-pay__num">{row.annual ?? t("pay.notSet")}</td>}
                  {marking && <td className="mi1-pay__mark"><MyPayCell marking={marking} row={row} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filterable && shown.length === 0 && <p className="xus-note">{t("pay.scaleNoMatch")}</p>}
    </>
  );
}

function localizedPayMessage(presentation, t) {
  if (presentation.state === "loading") return t("pay.loading");
  if (presentation.state === "retry" || presentation.reason === "catalog_unavailable") {
    return t("pay.catalogRetry");
  }
  switch (presentation.reason) {
    case "empty_organization":
      return t("pay.noOrganization");
    case "wrong_organization":
      return t("pay.wrongOrganization");
    case "membership_inactive":
    case "missing_actor":
    case "unauthorized":
      return t("pay.unauthorized");
    case "scale_not_found":
      return t("pay.scaleNotFound");
    case "calculation_date_required":
      return t("pay.calculationDateRequired");
    case "calculation_rules_unset":
      return t("pay.calculationRulesUnset");
    case "invalid_input":
      return t("pay.invalidInput");
    case "catalog_empty":
      return t("pay.catalogEmpty");
    default:
      return presentation.state === "empty" ? t("pay.catalogEmpty") : t("pay.failure");
  }
}

// Shown only once the organization's currency is known.
export function PayToolsView(props) {
  return <OrganizationCurrencyRequired><PayToolsViewBody {...props} /></OrganizationCurrencyRequired>;
}
