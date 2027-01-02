import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../components/Button.jsx";
import { Dialog } from "../../components/Dialog.jsx";
import { Switch } from "../../components/Surfaces.jsx";
import { useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { LANGUAGE_SELF_NAMES } from "../../lib/languages.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { useStepUpText } from "../../lib/stepUpText.js";
import {
  APP_FEEDBACK_MAX_LENGTH,
  characterCount,
  readAppFeedbackContext,
  readMyAppFeedback,
  sendAppFeedback,
} from "./appFeedbackSender.js";
import {
  DESKTOP_BROWSER, MOBILE_BROWSER, UNKNOWN_BROWSER, UNKNOWN_SYSTEM,
  sameDetails, webFeedbackDetails,
} from "./webFeedbackDetails.js";
import "./app-feedback-sender.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// The English values the website sends, shown in the reader's language.
const SHOWN = {
  [DESKTOP_BROWSER]: "appFeedback.desktopBrowser",
  [MOBILE_BROWSER]: "appFeedback.mobileBrowser",
  [UNKNOWN_BROWSER]: "appFeedback.unknownBrowser",
  [UNKNOWN_SYSTEM]: "appFeedback.unknownSystem",
};

function newKey() {
  return globalThis.crypto?.randomUUID?.() ?? null;
}

// area 3: the website's App feedback, opened from one line on Member
// voice, for feedback to Union Ground's developers. The line shows only while
// the server says app feedback is released for this person, organization,
// chapter and role; nothing shows while the switch is off. The form
// says who reads it, shows what goes with the words before sending, keeps the
// words through a failed send, and lists what the person sent and whether it
// was read. The server decides every refusal. The phone's twin is
// apps/mobile/src/features/AppFeedbackForm.tsx; retries work the same way. The host keys this component by scope, so one instance only ever
// reads one scope.
export function AppFeedbackEntry({ client, scope, timeZone = null, makeKey = newKey, destination = "developers", settled = null, recheck }) {
  const { t, lang, regionalFormats } = useLang();
  const fieldId = useId();
  const [contextState, setContextState] = useState({ state: "loading" });
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState("");
  const [reply, setReply] = useState(false);
  const [attempt, setAttempt] = useState(null);
  const [status, setStatus] = useState("edit");
  const [retryReason, setRetryReason] = useState(null);
  // When the demo's limit frees a slot, from a refused send.
  const [limitRetryAt, setLimitRetryAt] = useState(null);
  // Each completed read schedules the next check, even if its retry time
  // or failure is identical. No timer runs while a read is pending.
  const [refresh, setRefresh] = useState({ pending: false, failed: false });
  const [mine, setMine] = useState({ state: "loading" });
  const [older, setOlder] = useState(null);
  // Words that may already have gone come back as such, with the key they went
  // under, so sending them again cannot keep them twice. Where that
  // key can never go again (no reply contact), the form still says so.
  useStepUpText(`app-feedback:${scope?.organizationId}:${scope?.chapterId ?? ""}:${scope?.role}`,
    () => (words.trim() ? { words, reply, attempt, retryReason, status: attempt && status !== "edit" ? "unconfirmed" : status === "retryNotSent" ? status : "edit" } : null),
    (kept) => { setWords(kept.words); setReply(kept.reply); setAttempt(kept.attempt); setRetryReason(kept.retryReason); setStatus(kept.status); });
  // A menu press keeps the words too (keptDrafts.jsx). Words that were being
  // sent wait for the same answer when the person comes back.
  const settleNow = useRef(settle);
  // The words the server is known to have, until something else is typed: only
  // their "Sent" is still to be drawn.
  const arrived = useRef(null);
  useLayoutEffect(() => { settleNow.current = settle; });
  const { forget } = useKeptForm("app-feedback", {
    read: () => {
      if (!words.trim() || arrived.current === JSON.stringify([words, reply])) return null;
      const flight = sending.current;
      // A first send that has not left yet is stopped with the page.
      const tried = flight && !flight.dispatched && !flight.retry ? null : attempt;
      return { words, reply, attempt: tried, retryReason, status: tried && status !== "edit" ? "unconfirmed" : status === "retryNotSent" ? status : "edit", flight: flight?.dispatched ? flight : null };
    },
    restore: ({ flight, ...kept }) => {
      setWords(kept.words);
      setReply(kept.reply);
      setAttempt(kept.attempt);
      setRetryReason(kept.retryReason);
      setStatus(flight ? "sending" : kept.status);
      if (!flight) return;
      sending.current = flight;
      void flight.answer.then((outcome) => { if (sending.current === flight) settleNow.current(outcome, flight); });
    },
    label: () => t("appFeedback.leave"),
    // This send follows its own answer across visits, outside keeper.save.
    canDiscard: () => !sending.current,
    reset: () => { sending.current = null; arrived.current = null; setWords(""); setReply(false); setAttempt(null); setRetryReason(null); setStatus("edit"); },
  });
  const live = useRef(true);
  // The send under way: whether its request has left, and whether it repeats
  // an earlier unconfirmed one.
  const sending = useRef(null);
  const visit = useRef(0);
  const contextRun = useRef(0);
  const mineRun = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  // Closing the form or losing the route stops a send that has not left yet.
  // Once the request has left, only its own answer says what happened to it.
  const stopSend = useCallback(() => {
    const flight = sending.current;
    if (flight?.dispatched) return;
    visit.current += 1;
    if (!flight) return;
    sending.current = null;
    if (!flight.retry) setAttempt(null);
    setStatus(flight.retry ? "unconfirmed" : "edit");
  }, []);
  // When Sent replaces the form, or the form replaces Sent, keyboard focus
  // goes to the control that took the place of the one pressed, never to the
  // page behind the dialog.
  const wordsRef = useRef(null);
  const sendMoreRef = useRef(null);
  const focusNext = useRef(null);
  const formRef = useRef(null);
  useEffect(() => {
    const target = focusNext.current === "sendMore" ? sendMoreRef.current : focusNext.current === "words" ? wordsRef.current : null;
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; visit.current += 1; };
  }, []);

  // After a refused send the context is read again behind the form, which
  // keeps the words, the reason and Send in view, also if that read fails.
  const loadContext = useCallback((again = false) => {
    const run = ++contextRun.current;
    setRefresh((prior) => ({ pending: true, failed: again && prior.failed }));
    if (!again) setContextState({ state: "loading" });
    void readAppFeedbackContext(client, scopeRef.current).then((read) => {
      if (!live.current || run !== contextRun.current) return;
      if (again && read.state !== "ready" && read.state !== "off") setRefresh({ pending: false, failed: true });
      else {
        setRefresh({ pending: false, failed: false });
        setContextState(read);
        // A fresh answer from the server replaces a refused send's retry time.
        setLimitRetryAt(null);
        if (read.state === "ready" && !read.context.limit?.retryAt) {
          setStatus((now) => (now === "limited" ? "edit" : now));
          setRetryReason((reason) => (reason === "limited" ? null : reason));
        }
      }
    });
  }, [client]);

  const loadMine = useCallback(() => {
    const run = ++mineRun.current;
    setMine({ state: "loading" });
    setOlder(null);
    void readMyAppFeedback(client).then((read) => {
      if (live.current && run === mineRun.current) setMine(read);
    });
  }, [client]);

  const loadOlder = useCallback(() => {
    if (mine.state !== "ready" || !mine.hasOlder) return;
    const run = mineRun.current;
    setOlder("loading");
    void readMyAppFeedback(client, mine.rows.at(-1)).then((read) => {
      if (!live.current || run !== mineRun.current) return;
      if (read.state !== "ready") { setOlder("failed"); return; }
      setOlder(null);
      setMine((current) => current.state === "ready"
        ? { state: "ready", rows: [...current.rows, ...read.rows.filter((row) => !current.rows.some((kept) => kept.id === row.id))], hasOlder: read.hasOlder }
        : current);
    });
  }, [client, mine]);

  // Each answer about the route is followed by a fresh context read. While the
  // route stays with the developers, the form and a send in flight stay too.
  const readyRef = useRef(false);
  readyRef.current = contextState.state === "ready";
  useEffect(() => {
    if (destination === "developers") loadContext(readyRef.current);
    else {
      contextRun.current += 1;
      stopSend();
      setContextState({ state: "off" });
    }
  }, [destination, settled, loadContext, stopSend]);

  // The demo's limit: when the slot frees, read the limits
  // again so Send opens without waiting for another render.
  const demoRetryAt = contextState.state === "ready" && contextState.context.demo
    ? [contextState.context.limit?.retryAt, limitRetryAt].filter(Boolean).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null : null;
  // Only the server says when the slot is free: the device clock
  // just times the next read, at least once a minute and every 30 seconds
  // once the stated time looks past, so a clock that runs fast or slow can
  // neither open Send early nor keep it closed long.
  useEffect(() => {
    if (!demoRetryAt || refresh.pending) return undefined;
    const wait = Date.parse(demoRetryAt) - Date.now();
    const timer = globalThis.setTimeout(() => loadContext(true), wait > 0 ? Math.min(wait + 250, 60_000) : 30_000);
    return () => globalThis.clearTimeout(timer);
  }, [demoRetryAt, refresh, loadContext]);

  // The line on Member voice exists only once the server has said yes.
  const admitted = destination === "developers" && contextState.state === "ready";
  const readable = admitted && !refresh.failed;
  useEffect(() => {
    if (open && readable) loadMine();
    else {
      mineRun.current += 1;
      setMine({ state: "loading" });
    }
    return () => { mineRun.current += 1; };
  }, [open, readable, loadMine]);
  const retryRoute = () => recheck ? recheck() : loadContext(admitted);
  const recoverable = Boolean(words || attempt);
  const done = status === "sent" || status === "kept";
  const doneText = done && <SpokenMessage>{t(status === "kept" ? "appFeedback.kept" : "appFeedback.sent")}</SpokenMessage>;
  if (!admitted && !open && !recoverable) {
    // The answer came after the form was closed and the route was lost: there
    // is no form left to open, so it is said here.
    if (done) return doneText;
    return destination === "developers" && contextState.state !== "loading" ? <SpokenMessage>
      {t("appFeedback.recover")} <Button variant="secondary" onClick={retryRoute}>{t("appFeedback.retry")}</Button>
    </SpokenMessage> : null;
  }

  const context = admitted ? contextState.context : null;
  const body = words.trim();
  // The words are sent trimmed, so the limit counts what is sent.
  const count = characterCount(body);
  const tooLong = count > APP_FEEDBACK_MAX_LENGTH;
  const demo = context?.demo === true;
  const canReply = !demo && Boolean(context?.replyName && context.replyEmail);
  const replyAllowed = reply && canReply;
  const current = webFeedbackDetails(lang);
  // The same words and reply choice as an unconfirmed send go again with its
  // key and every detail it sent, even in another language, so the server
  // finds the same request and cannot keep it twice. Changed words or reply
  // choice are a new request with a new key.
  const pinned = attempt && attempt.body === body && attempt.reply === reply ? attempt : null;
  const details = pinned?.details ?? current;
  const sentReply = pinned ? pinned.replyAllowed : replyAllowed;
  const earlierDetails = pinned !== null && (!sameDetails(pinned.details, current) || pinned.replyAllowed !== replyAllowed);
  const busy = status === "sending";
  const sentAt = (value) => formatGroupMoment(value, lang, timeZone, regionalFormats);
  // The demo's limit is full while the server's last word (the context, or a
  // refused send not yet followed by a fresh context) names a retry time.
  const retryAt = demoRetryAt;
  const limitFull = retryAt !== null;
  const blockedReason = refresh.failed ? t("appFeedback.recover") : !body ? t("appFeedback.emptyReason")
    : tooLong ? t("appFeedback.tooLong", { max: APP_FEEDBACK_MAX_LENGTH.toLocaleString(lang) })
      : limitFull ? t("appFeedback.limitBlocked", { time: sentAt(retryAt) }) : null;

  function show() {
    setOpen(true);
    if (!readable) recheck?.();
  }

  function close() {
    stopSend();
    setOpen(false);
  }

  async function send(event) {
    event?.preventDefault();
    if (!context || blockedReason || sending.current) return;
    let next = pinned;
    if (!next) {
      const key = makeKey();
      if (!key) { setStatus("noKey"); return; }
      next = { key, body, reply, replyAllowed, details: current };
    }
    const ticket = visit.current;
    const flight = { dispatched: false, retry: pinned !== null };
    const sent = JSON.stringify([words, reply]);
    sending.current = flight;
    setAttempt(next);
    setStatus("sending");
    flight.answer = sendAppFeedback(client, {
      body, details: next.details, scope: scopeRef.current, replyAllowed: next.replyAllowed, clientKey: next.key,
      // Once it has left, its answer counts also for a person who left the page.
    }, () => flight.dispatched || (live.current && visit.current === ticket), () => { flight.dispatched = true; });
    const outcome = await flight.answer;
    if (live.current && visit.current === ticket) { settle(outcome, flight); return; }
    // Kept by the server after the person left: nothing to bring back. A visit
    // that waits for the same answer says so first.
    await null;
    if (isKept(outcome, flight)) forget((now) => JSON.stringify([now.words, now.reply]) === sent);
  }

  // The key already holds feedback: after an unconfirmed send with these
  // words, that send was kept, and the words are not refused.
  function isKept(outcome, flight) {
    return outcome.kind === "sent" || (outcome.kind === "keyTaken" && flight.retry);
  }

  function settle(outcome, flight) {
    sending.current = null;
    if (isKept(outcome, flight)) {
      arrived.current = JSON.stringify([words, reply]);
      setAttempt(null);
      setWords("");
      setReply(false);
      setStatus(outcome.kind === "sent" ? "sent" : "kept");
      // Each demo send uses a slot, so the limits are read again before Send more.
      if (demo) loadContext(true);
      // Only when focus was still in the form that Sent replaces.
      const active = globalThis.document?.activeElement;
      if (!active || active === globalThis.document.body || formRef.current?.contains(active)) focusNext.current = "sendMore";
      loadMine();
      return;
    }
    if (outcome.kind === "unconfirmed") setStatus("unconfirmed");
    else if (flight.retry) {
      // This send kept nothing, but the earlier one may have been kept, so
      // the form says so and why, and its key and details stay for the next
      // try. Without a reply contact the same request can never go again.
      setRetryReason(outcome.kind === "keyTaken" ? "invalid" : outcome.kind);
      if (outcome.kind === "noContact") setAttempt(null);
      setStatus("retryNotSent");
    } else {
      // A definite refusal kept nothing, so its key is spent with it.
      setAttempt(null);
      setStatus(outcome.kind === "keyTaken" ? "invalid" : outcome.kind);
    }
    if (outcome.kind === "limited") { setLimitRetryAt(outcome.retryAt); loadContext(true); }
    if (outcome.kind === "refused" || outcome.kind === "noContact") retryRoute();
  }

  function edit(next) {
    arrived.current = null;
    setWords(next);
    if (status !== "edit" && status !== "sending") setStatus("edit");
  }

  const shown = (value) => (SHOWN[value] ? t(SHOWN[value]) : value);
  const limitedText = retryAt ? t("appFeedback.limitedUntil", { time: sentAt(retryAt) }) : t("appFeedback.limited");
  const failure = status === "retryNotSent"
    ? [t("appFeedback.retryNotSent"), retryReason === "noContact" ? t("appFeedback.noContact")
      : retryReason === "refused" ? t("appFeedback.notReleased") : retryReason === "limited" ? limitedText : null].filter(Boolean).join(" ")
    : status === "limited" ? limitedText
      : ["refused", "invalid", "unconfirmed", "noContact", "noKey"].includes(status) ? t(`appFeedback.${status}`) : null;

  return <>
    {(admitted || recoverable) && <p className="app-feedback-entry">
      <span>{t(readable ? "appFeedback.line" : "appFeedback.held")}</span>
      <Button variant="text" onClick={show}>{t(readable ? "appFeedback.title" : "appFeedback.draft")}</Button>
    </p>}
    {open && <Dialog title={t(readable ? "appFeedback.title" : "appFeedback.draft")} onClose={close} wide>
      <p className="app-feedback-who">{t(readable ? "appFeedback.whoReads" : "appFeedback.held")}</p>
      {contextState.state === "loading" && <p role="status">{t("appFeedback.loading")}</p>}
      {!context && recoverable && <>
        <label htmlFor={`${fieldId}-held`}>{t("appFeedback.words")}</label>
        <textarea id={`${fieldId}-held`} rows={5} value={words} readOnly />
        {failure && <p role="alert">{failure}</p>}
      </>}
      {!context && contextState.state !== "loading" && <>
        <p role="alert">{t(destination === "chapter" ? "appFeedback.chapter" : "appFeedback.recover")}</p>
        <Button variant="secondary" onClick={retryRoute}>{t("appFeedback.retry")}</Button>
      </>}
      {doneText}
      {context && done && <>
        <Button ref={sendMoreRef} variant="secondary" onClick={() => { focusNext.current = "words"; setStatus("edit"); }}>{t("appFeedback.sendMore")}</Button>
      </>}
      {context && !done && <form ref={formRef} className="stack-form app-feedback-form" onSubmit={send} noValidate>
        <label htmlFor={`${fieldId}-words`}>{t("appFeedback.words")}</label>
        <textarea ref={wordsRef} id={`${fieldId}-words`} rows={5} value={words} readOnly={busy}
          placeholder={t("appFeedback.wordsHint")} aria-describedby={`${fieldId}-limit`}
          aria-invalid={tooLong || undefined} onChange={(event) => edit(event.target.value)} />
        <p id={`${fieldId}-limit`} className="app-feedback-limit">
          {t("appFeedback.limit", { max: APP_FEEDBACK_MAX_LENGTH.toLocaleString(lang) })}{" "}
          <span className="app-feedback-count">{count.toLocaleString(lang)} / {APP_FEEDBACK_MAX_LENGTH.toLocaleString(lang)}</span>
        </p>
        <h3>{t("appFeedback.sentWith")}</h3>
        {earlierDetails && <p>{t("appFeedback.earlierDetails")}</p>}
        <dl className="app-feedback-details">
          <div><dt>{t("appFeedback.screen")}</dt><dd>{t("hub.voice.title")}</dd></div>
          <div><dt>{t("appFeedback.websiteVersion")}</dt><dd>{details.appVersion}</dd></div>
          <div><dt>{t("appFeedback.browser")}</dt><dd>{shown(details.browser)}, {shown(details.device)}</dd></div>
          <div><dt>{t("appFeedback.system")}</dt><dd>{shown(details.system)}</dd></div>
          <div><dt>{t("appFeedback.language")}</dt><dd>{LANGUAGE_SELF_NAMES[details.language]}</dd></div>
          <div><dt>{t("appFeedback.role")}</dt><dd>{t(`pulse.hats.${context.role}`)}</dd></div>
          <div><dt>{t("appFeedback.union")}</dt><dd>{context.union}</dd></div>
        </dl>
        <p>{t("appFeedback.nothingElse")}</p>
        {demo && <p className="app-feedback-demo">{t("appFeedback.demo")}</p>}
        {demo && <p>{t("appFeedback.demoLimit", { perSession: context.limit.perSession, hours: context.limit.hours, allSessions: context.limit.allSessions })}</p>}
        {!demo && <><div className="app-feedback-reply">
          <span id={`${fieldId}-reply`}>{t("appFeedback.reply")}</span>
          <Switch label={t("appFeedback.reply")} checked={replyAllowed} disabled={!canReply || busy}
            aria-describedby={`${fieldId}-reply-note`} onChange={setReply} />
        </div>
        <p id={`${fieldId}-reply-note`}>{!canReply ? t("appFeedback.noContact")
          : sentReply ? t("appFeedback.replyOn", { name: context.replyName, email: context.replyEmail })
            : t("appFeedback.replyOff")}</p></>}
        {failure && <p role="alert">{failure}</p>}
        {refresh.failed && <>
          <p role="alert">{t("appFeedback.contextFailed")}</p>
          <Button variant="secondary" onClick={retryRoute}>{t("appFeedback.retry")}</Button>
        </>}
        <Button type="submit" pending={busy} disabled={Boolean(blockedReason)} disabledReason={blockedReason ?? undefined}>
          {t(busy ? "appFeedback.sending" : "appFeedback.send")}
        </Button>
      </form>}
      {readable && <section className="app-feedback-mine" aria-labelledby={`${fieldId}-mine`}>
        <h3 id={`${fieldId}-mine`}>{t("appFeedback.mine")}</h3>
        {mine.state === "loading" && <p role="status">{t("appFeedback.loading")}</p>}
        {(mine.state === "failed" || mine.state === "refused" || mine.state === "off") && <>
          <p role="alert">{t("appFeedback.mineFailed")}</p>
          <Button variant="secondary" onClick={() => { recheck?.(); loadMine(); }}>{t("appFeedback.retry")}</Button>
        </>}
        {mine.state === "ready" && mine.rows.length === 0 && <p>{t("appFeedback.mineEmpty")}</p>}
        {mine.state === "ready" && mine.rows.length > 0 && <ul className="app-feedback-mine__list">
          {mine.rows.map((row) => <li key={row.id}>
            <p className="app-feedback-mine__words">{row.body}</p>
            <p className="app-feedback-mine__meta">
              {sentAt(row.createdAt) && <><time dateTime={row.createdAt}>{sentAt(row.createdAt)}</time> · </>}
              <strong>{t(row.read ? "appFeedback.read" : "appFeedback.unread")}</strong>
            </p>
          </li>)}
        </ul>}
        {mine.state === "ready" && mine.hasOlder && <>
          {older === "failed" && <p role="alert">{t("appFeedback.olderFailed")}</p>}
          <Button variant="secondary" pending={older === "loading"} onClick={loadOlder}>{t("appFeedback.older")}</Button>
        </>}
      </section>}
    </Dialog>}
  </>;
}
