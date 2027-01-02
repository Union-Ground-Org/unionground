import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { Button } from "../../../components/Button.jsx";
import { Dialog } from "../../../components/Dialog.jsx";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../../../lib/i18n/zonedDates.js";
import { withLoadDeadline } from "../../../lib/loadDeadline.js";
import { useRequestGeneration } from "../../../lib/useRequestGeneration.js";
import { useWeeklyCheckInFlow } from "../useWeeklyCheckInFlow.js";
import { WEEKLY_CHECK_IN_OFF, WEEKLY_MEASURES, WEEKLY_MEASURE_WORDS, WEEKLY_SAFETY, WEEKLY_WORKLOADS, weeklyCheckInCopy } from "../weeklyCheckIn.js";
import { PulseTable } from "./PulseChart.jsx";
import "../../../components/charts/paretoChart.css";
import "./pulseWeeklyCheckIn.css";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

// Area 7: the weekly check-in on the website's Pulse. The server says
// whether it is on, which week is open for this member and what a chapter may
// see; while it is off, held, refused or not in the database, nothing shows.
// The words and the steps are the phones' too.

const OFF = { state: WEEKLY_CHECK_IN_OFF, failed: false };

/** The server's answer for one scope: a person, chapter and role. */
export function useWeeklyCheckIn(source, hat, scope) {
  const requests = useRequestGeneration(JSON.stringify([scope, hat]));
  const [result, setResult] = useState({ requests: null, ...OFF });
  const current = result.requests === requests ? result : OFF;
  const known = useRef(OFF);
  known.current = current;
  const active = Boolean(source) && scope !== null;
  const read = useCallback(async () => {
    const ticket = requests.begin();
    try {
      const state = await withLoadDeadline(source.read(hat));
      if (ticket.isCurrent()) setResult({ requests, state, failed: false });
      return state;
    } catch (error) {
      // Only a check-in the server already said is on may say a read failed;
      // before that a failure would reveal a held feature.
      if (ticket.isCurrent()) {
        setResult(known.current.state.released
          ? { requests, state: { released: true, checkIn: null, weeks: [] }, failed: true } : { requests, ...OFF });
      }
      throw error;
    }
  }, [requests, source, hat]);
  const refresh = useCallback(() => {
    void read().catch(() => undefined); // swallow-ok: read() has set the failed state the page shows.
  }, [read]);
  useEffect(() => { if (active) refresh(); }, [active, refresh]);
  // When the open week ends, ask again; the server alone decides what is open.
  const closes = current.state.checkIn?.closes ?? null;
  useEffect(() => {
    const wait = closes === null ? 0 : Date.parse(closes) - Date.now();
    if (!active || !(wait > 0) || wait > 8 * 24 * 60 * 60 * 1000) return undefined;
    const timer = setTimeout(refresh, wait + 1000);
    return () => clearTimeout(timer);
  }, [active, closes, refresh]);
  return { ...current, scope, key: JSON.stringify([scope, hat]), read, refresh, save: source?.save };
}

function words(lang) {
  return weeklyCheckInCopy[lang === "es" ? "es" : "en"];
}

/** A member's own check-in for this week: one line on Pulse and its dialog.
 *  Another person, chapter or role starts over, so a dialog left open for the
 *  last one neither stays nor hides the new one's card. */
export function PulseWeeklyCheckIn({ check, onOpenVoice }) {
  return <OwnCheckIn key={check.key} check={check} onOpenVoice={onOpenVoice} />;
}

function OwnCheckIn({ check, onOpenVoice }) {
  const { lang } = useLang();
  const t = words(lang);
  const title = useId();
  // The week and answers the dialog opened on. A later read never replaces
  // them under the person's hands: every save names the revision it saw.
  const [opened, setOpened] = useState(null);
  const { checkIn } = check.state;
  const scopeID = check.scope;
  if (!checkIn && !opened) return null;
  const answered = checkIn?.answer.kind === "answered";
  const close = () => { setOpened(null); check.refresh(); };
  const own = (item) => ({ scopeID, periodID: item.period, ...item.answer });
  return <>
    {checkIn && <section className="pulse-detail plane-card pulse-weekly" aria-labelledby={title}>
      <h2 className="pulse-section__title" id={title}>{t.title}</h2>
      <p className="pulse-note">{answered ? t.answered : checkIn.answer.kind === "withdrawn" ? t.withdrawn : t.invite}</p>
      <div className="pulse-actions">
        <button type="button" className={answered ? "pulse-button" : "pulse-button pulse-button--primary"}
          onClick={() => setOpened({ own: own(checkIn), minimum: checkIn.minimum })}>{answered ? t.openAnswered : t.open}</button>
      </div>
    </section>}
    {opened && <Dialog title={t.title} onClose={close} size="wide">
      <CheckInBody own={opened.own} minimum={opened.minimum} t={t}
        commit={(change) => check.save(change)}
        reconcile={async (asking) => {
          const { checkIn: latest } = await check.read();
          return latest && latest.period === asking.periodID ? own(latest) : "unavailable";
        }}
        onHelp={onOpenVoice ? () => { close(); onOpenVoice(); } : null} />
    </Dialog>}
  </>;
}

function Choices({ name, legend, values, chosen, onChoose, t }) {
  return <fieldset className="pulse-weekly__choices">
    <legend>{legend}</legend>
    {values.map((value) => <label key={value}>
      <input type="radio" name={name} value={value} checked={chosen === value} onChange={() => onChoose(value)} />
      <span>{t[value]}</span>
    </label>)}
  </fieldset>;
}

function CheckInBody({ own, minimum, commit, reconcile, onHelp, t }) {
  const id = useId();
  const flow = useWeeklyCheckInFlow({ own, commit, reconcile, withDeadline: withLoadDeadline });
  const { step } = flow;
  // A step that replaces the pressed control takes the keyboard with it.
  const body = useRef(null);
  const shown = useRef(step.page);
  useEffect(() => {
    if (shown.current === step.page) return;
    shown.current = step.page;
    body.current?.focus();
  }, [step.page]);

  const answers = (given) => <dl className="pulse-weekly__answers">
    <div><dt>{t.workload}</dt><dd>{t[given.workload]}</dd></div>
    <div><dt>{t.safety}</dt><dd>{t[given.safety]}</dd></div>
  </dl>;

  function content() {
    switch (step.page) {
      case "questions": {
        const { workload, safety } = step.draft;
        return <>
          <Choices name={`${id}-workload`} legend={t.workload} values={WEEKLY_WORKLOADS} chosen={workload} t={t}
            onChoose={(value) => flow.choose({ workload: value })} />
          <Choices name={`${id}-safety`} legend={t.safety} values={WEEKLY_SAFETY} chosen={safety} t={t}
            onChoose={(value) => flow.choose({ safety: value })} />
          <p className="pulse-weekly__warning">{t.warning}</p>
          <div className="pulse-actions">
            <Button disabled={!workload || !safety} disabledReason={t.incomplete} onClick={flow.review}>{t.review}</Button>
            {step.own.kind !== "empty" && <Button variant="secondary" onClick={flow.back}>{t.cancel}</Button>}
          </div>
        </>;
      }
      case "review":
        return <>
          {step.notSent && <p role="alert">{t.notSent}</p>}
          {answers(step.answers)}
          <p className="pulse-weekly__warning">{t.warning}</p>
          <div className="pulse-actions">
            <Button onClick={() => void flow.send()}>{step.notSent ? t.sendAgain : t.send}</Button>
            <Button variant="secondary" onClick={flow.change}>{t.change}</Button>
          </div>
        </>;
      case "current":
        return step.own.kind === "answered" ? <>
          <p role="status"><strong>{t.answered}</strong></p>
          {answers(step.own)}
          <div className="pulse-actions">
            <Button onClick={flow.ask}>{t.edit}</Button>
            <Button variant="secondary" onClick={flow.remove}>{t.withdraw}</Button>
          </div>
        </> : <>
          <p role="status">{t.withdrawn}</p>
          <div className="pulse-actions"><Button onClick={flow.ask}>{t.again}</Button></div>
        </>;
      case "removing":
        return <>
          <p>{t.removing}</p>
          <div className="pulse-actions">
            <Button variant="danger" onClick={() => void flow.withdraw()}>{t.confirm}</Button>
            <Button variant="secondary" onClick={flow.back}>{t.cancel}</Button>
          </div>
        </>;
      case "reconcile":
        return <>
          <p role="alert">{step.failed ? t.failed : step.stale ? t.stale : t.uncertain}</p>
          <div className="pulse-actions"><Button onClick={() => void flow.check()}>{step.failed ? t.retry : t.check}</Button></div>
        </>;
      case "unavailable":
        return <p role="alert">{t.unavailable}</p>;
      default:
        return <p role="status">{t[step.page]}</p>;
    }
  }

  return <div className="pulse-weekly__body" ref={body} tabIndex="-1" aria-busy={["sending", "withdrawing", "checking"].includes(step.page) || undefined}>
    <p>{t.privacy}</p>
    <p>{t.shared.replace("{count}", String(minimum))}</p>
    <p>{t.limit}</p>
    {content()}
    {onHelp && <button type="button" className="pulse-link" onClick={onHelp}>{t.help}</button>}
  </div>;
}

/**
 * The closed weeks, newest first, one at a time. A
 * week without figures keeps its place as the dashed Hidden slot with one
 * reason, whatever the cause. A member also sees and can delete their own
 * answers for a week while they are kept.
 */
export function PulseWeeklyCheckInWeeks({ check }) {
  const { lang, t: tr } = useLang();
  const t = words(lang);
  const title = useId();
  const [monday, setMonday] = useState(null);
  const [deleted, setDeleted] = useState(null);
  if (!check.state.released) return null;
  const { weeks } = check.state;
  const index = Math.max(0, weeks.findIndex((week) => week.monday === monday));
  const week = weeks[index];
  if (!check.failed && !week) return null;
  const label = week ? t.week.replace("{day}", formatCalendarDay(week.monday, lang)) : "";
  const older = weeks[index + 1], newer = weeks[index - 1];
  const key = week && JSON.stringify([check.scope, week.monday]);
  return <section className="pulse-detail plane-card pulse-weekly" aria-labelledby={title}>
    <h2 className="pulse-section__title" id={title}>{t.summaryTitle}</h2>
    {check.failed ? <SpokenMessage className="pulse-note pulse-note--alert">
      {t.summaryFailed} <button type="button" className="pulse-link" onClick={check.refresh}>{t.retry}</button>
    </SpokenMessage> : <>
      {week.figures ? <>
        <PulseTable lang={lang} caption={label} copy={{ labelHeader: tr("pulse.measure"), valueHeader: tr("pulse.valueHeader") }}
          figures={{ rows: WEEKLY_MEASURES.map((measure) => ({ label: t[WEEKLY_MEASURE_WORDS[measure]], value: week.figures[measure].toLocaleString(lang) })) }} />
        <p className="pulse-note">{t.rounded}</p>
      </> : <>
        <p className="pulse-note">{label}</p>
        <div className="pulse-note">
          <svg aria-hidden="true" width="100%" height="60" viewBox="0 0 100 60" preserveAspectRatio="none">
            <rect className="ug-pareto__hidden" x="15" width="70" y="1" height="58" vectorEffect="non-scaling-stroke" />
          </svg>
          <strong>{t.hidden}</strong> — {t.hiddenReason}
        </div>
      </>}
      {deleted === key ? <SpokenMessage className="pulse-note">{t.ownDeleted}</SpokenMessage>
        : week.own && <OwnAnswers key={`${key}:${week.own.revision}`} own={week.own} check={check} t={t} onDeleted={() => setDeleted(key)} />}
      {(older || newer) && <div className="pulse-actions">
        {older && <button type="button" className="pulse-button" onClick={() => setMonday(older.monday)}>{t.older}</button>}
        {newer && <button type="button" className="pulse-button" onClick={() => setMonday(newer.monday)}>{t.newer}</button>}
      </div>}
    </>}
  </section>;
}

function OwnAnswers({ own, check, onDeleted, t }) {
  const [step, setStep] = useState("shown");
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  async function remove() {
    if (step === "deleting") return;
    setStep("deleting");
    let result = null;
    try {
      result = await check.save({ scopeID: check.scope, periodID: own.period, operation: "delete", expected: own.revision });
    } catch { // swallow-ok: with no receipt the deletion is said to be unconfirmed below and offered again.
    }
    if (!live.current) return;
    if (result?.kind === "confirmed") onDeleted(); else setStep("failed");
    check.refresh();
  }
  const confirming = step === "confirm" || step === "deleting";
  return <div className="pulse-weekly__own">
    <h3 className="pulse-card__title">{t.ownTitle}</h3>
    <p className="pulse-note">{t.workload}: {t[own.workload]} · {t.safety} {t[own.safety]}</p>
    {step === "failed" && <p className="pulse-note pulse-note--alert" role="alert">{t.ownFailed}</p>}
    {confirming && <p className="pulse-note" role="status">{t.ownConfirm}</p>}
    <div className="pulse-actions">
      {confirming ? <>
        <BusyButton type="button" className="pulse-button" pending={step === "deleting"} onClick={() => void remove()}>
          {step === "deleting" ? t.ownDeleting : t.ownConfirmYes}
        </BusyButton>
        {step === "confirm" && <button type="button" className="pulse-button" onClick={() => setStep("shown")}>{t.cancel}</button>}
      </> : <button type="button" className="pulse-button" onClick={() => setStep("confirm")}>{t.ownDelete}</button>}
    </div>
  </div>;
}
