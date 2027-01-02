import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { getChapterLeadership } from "../../lib/memberApi.js";
import { readMyCaseReaders } from "../../lib/caseReaders.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { isPermissionRefusal } from "../connectedWorkflows/landing.js";
import { CaseReaderSentence } from "../caseReaders/CaseReaderNotice.jsx";
import { rpcErrorTextAtRender } from "../../lib/rpcErrorText.js";
import "../../lib/i18n/features/caseIntakeStrings.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const denied = (error) => isPermissionRefusal(error) || error?.status === 401;

// A filing that ended without a case after the member left the form. A second
// attempt that was refused says nothing about the first, so it stays unconfirmed.
// `onRefresh` comes on My cases itself, where the member threw away the draft of
// a filing without an answer: there the list is what they have to check.
// `discarded` says that it is about that earlier filing, because what became of
// the next one can stand beside it.
export function NotFiledAway({ discarded = false, unconfirmed, notSent, error, onCases, onRefresh = null, onDismiss }) {
  const { t } = useLang();
  const page = t("nav.myCases");
  const [list, setList] = useState(null);
  async function refresh() {
    if (list === "pending") return;
    setList("pending");
    let ok;
    try { ok = await onRefresh(); } catch { ok = false; } // swallow-ok: the page says that the check failed.
    setList(ok === false ? "failed" : "done");
  }
  return <section className="mcases-panel">
    <p role="alert">{unconfirmed ? t(discarded ? "caseIntake.wizard.discardedUnanswered" : "caseIntake.wizard.awayUnanswered", { page })
      : <>{t(notSent ? "caseIntake.wizard.notSent" : "caseIntake.wizard.notOpened")}{" "}
        {error && error !== "caseIntake.wizard.saveFailed" && <>{rpcErrorTextAtRender(t, error)}{" "}</>}
        {t("caseIntake.wizard.draftWaits", { page })}</>}</p>
    {list === "done" && <SpokenMessage>{t("caseIntake.wizard.casesRefreshed", { page })}</SpokenMessage>}
    {list === "failed" && <p role="alert">{t("caseIntake.wizard.awayUnverified")}</p>}
    <div className="member-case-wizard__actions">
      {onRefresh ? <BusyButton type="button" className="dialog-primary" pending={list === "pending"} onClick={refresh}>{t("caseIntake.wizard.refreshCases", { page })}</BusyButton>
        : <button type="button" className="dialog-primary" onClick={onCases}>{t(unconfirmed ? "caseIntake.wizard.checkCases" : "caseIntake.wizard.resume", { page })}</button>}
      <button type="button" className="dialog-secondary" onClick={onDismiss}>{t("dialogs.close")}</button>
    </div>
  </section>;
}

// Mounted beside the route, not inside its loading or error boundary. A
// receipt can disappear during any read. No continuation owns the next set.
export function FiledAwayCases({ entries, missing, view, current, client, verifyChapter, verifyCase,
  refresh, retire, onCases, onMessages, onMessageOfficer }) {
  const { t } = useLang();
  const [result, setResult] = useState(null);
  const [list, setList] = useState(null);
  const owner = useRef(null);
  const checking = useRef(null);
  const reading = useRef(null);
  const visit = useMemo(() => ({ view }), [view]);
  const active = () => owner.current === entries && current();
  const page = t("nav.myCases");

  async function checkMembership(valid = active) {
    if (!valid()) return false;
    const same = await withLoadDeadline(verifyChapter);
    if (!valid()) return false;
    if (!same) retire();
    return same;
  }

  function failed(error) {
    if (!active()) return;
    if (denied(error)) retire();
    else setResult({ entries, failed: true });
  }

  // Coverage can change on return. Check live membership after each delayed
  // ownership read, before any further lookup, and again before publication.
  async function check(contact = null) {
    if (!entries.length || !active()) return;
    // A return makes even the last in-flight chapter answer obsolete.
    // Collapse further returns into one new read, never a contact press.
    if (checking.current?.entries === entries) {
      if (!contact) checking.current.again = true;
      return;
    }
    const attempt = { entries, again: false };
    checking.current = attempt;
    const valid = () => checking.current === attempt && !attempt.again && active();
    setResult(null);
    try {
      if (!await checkMembership(valid) || !valid()) return;
      const receipts = [];
      for (const item of entries) {
        if (!valid()) return;
        const owned = await withLoadDeadline(() => verifyCase(item.caseId));
        if (!valid()) return;
        if (!owned) { retire(); return; }
        if (!await checkMembership(valid) || !valid()) return;
        // The normal reader maps an unavailable answer to "unknown". Keep
        // a scope refusal distinct and fence its optional leadership request.
        let stopped = false;
        const scoped = {
          async rpc(name, args) {
            if (stopped || !valid()) return null;
            let response;
            try {
              response = name === "get_my_case_reader_status"
                ? await client.rpc("get_my_case_reader_status", args)
                : await client.rpc("get_chapter_leadership");
            }
            catch (error) { response = { error }; }
            if (stopped || !valid()) return null;
            if (denied(response?.error) || denied(response)) {
              stopped = true;
              if (valid()) retire();
              return null;
            }
            return response;
          },
        };
        const answer = await readMyCaseReaders(scoped, item.caseId, async () => {
          if (stopped || !await checkMembership(valid) || stopped || !valid()) return null;
          return getChapterLeadership(scoped);
        });
        if (stopped || !valid()) return;
        stopped = true;
        if (!await checkMembership(valid) || !valid()) return;
        receipts.push({ ...item, answer });
      }
      if (!valid()) return;
      setResult({ entries, receipts });
      // A late check never takes someone away from a newer page, nor opens
      // Messages for a different person than the one they pressed.
      if (contact && contact.visit === latest.current.visit) {
        const next = receipts.find((item) => item.caseId === contact.caseId)?.answer.contact;
        if (next?.kind === contact.kind && next.person?.id === contact.person?.id) {
          if (next.kind === "steward") onMessages();
          else onMessageOfficer(next.person);
        }
      }
    } catch (error) {
      if (valid()) failed(error);
    } finally {
      if (checking.current === attempt) {
        checking.current = null;
        if (attempt.again && active()) void latest.current.check();
      }
    }
  }

  const latest = useRef(null);
  useLayoutEffect(() => { latest.current = { check, visit }; });
  useLayoutEffect(() => {
    owner.current = entries;
    const again = () => void latest.current.check();
    const visible = () => { if (document.visibilityState === "visible") again(); };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", visible);
    return () => {
      owner.current = null;
      checking.current = null;
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [entries]);
  useLayoutEffect(() => { void latest.current.check(); }, [entries, view]);

  async function checkList() {
    if (!active() || reading.current) return;
    reading.current = entries;
    setList({ entries, phase: "pending" });
    try {
      if (!await checkMembership() || !active()) return;
      let phase = "done";
      try { await withLoadDeadline(refresh); }
      catch (error) {
        if (denied(error)) throw error;
        phase = "failed";
      }
      if (await checkMembership() && active()) setList({ entries, phase });
    } catch (error) {
      if (!active()) return;
      if (denied(error)) { retire(); return; }
      // This check may be older than the answer on screen: say that the list
      // failed and ask about the case anew, never replace the newer answer.
      setList({ entries, phase: "failed" });
      void latest.current.check();
    }
    finally {
      reading.current = null;
      setList((last) => last?.phase === "pending" ? null : last);
    }
  }

  const checked = result?.entries === entries ? result : null;
  const pending = list?.phase === "pending";
  const phase = list?.entries === entries ? list.phase : null;
  return <section className="mcases-panel">
    {!checked ? <p role="status">{t("caseIntake.wizard.checkCase")}</p>
      : checked.failed ? <>
        <p role="alert">{t("caseIntake.wizard.awayUnverified")}</p>
        <button type="button" className="dialog-secondary" onClick={() => void check()}>{t("caseIntake.wizard.retryCaseCheck")}</button>
      </> : <>
        {/* One line for all receipts: of two that arrive together Orca says one, and
            "nobody can open it, your deadlines still run" must not be the one it drops. */}
        {checked.receipts.length > 0 && <SpokenMessage as="div">{checked.receipts.map(({ caseId, reference, answer }) => {
          const contact = () => void check({ ...answer.contact, caseId, visit });
          return <div key={caseId}>
            <div>
              <p>{t(missing.some((item) => item.caseId === caseId) ? "caseIntake.wizard.openMissing" : "caseIntake.wizard.created", { page })}</p>
              <p>{reference ? t("caseIntake.wizard.reference", { reference }) : t("caseIntake.wizard.referenceUnavailable")}</p>
            </div>
            {answer.state !== "open" && <p className="case-readers__notice" data-case-readers={answer.state}>
              <CaseReaderSentence answer={answer} onMessages={contact} onMessageOfficer={contact} />
            </p>}
          </div>;
        })}</SpokenMessage>}
      </>}
    {/* Beside the button they answer, also while the case itself is being checked. */}
    {!checked?.failed && <>
      {pending && <p role="status">{t("caseIntake.wizard.refreshingCases", { page })}</p>}
      {phase === "done" && <SpokenMessage>{t("caseIntake.wizard.casesRefreshed", { page })}</SpokenMessage>}
      {phase === "failed" && <p role="alert">{t("caseIntake.wizard.casesRefreshFailed", { page })}</p>}
    </>}
    {missing.length > 0 && !checked?.failed && <BusyButton type="button" className="dialog-secondary" pending={pending} onClick={checkList}>
      {t("caseIntake.wizard.refreshCases", { page })}
    </BusyButton>}
    {view !== "cases" && <button type="button" className="dialog-secondary" onClick={onCases}>
      {t("caseIntake.wizard.checkCases", { page })}
    </button>}
  </section>;
}
