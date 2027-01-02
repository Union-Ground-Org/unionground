import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PageQuestion } from "../caseCorrections/PageQuestion.jsx";
import { safetyText } from "../../lib/ulpDeadline.js";
import { localeFor } from "../../lib/i18n.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { prepareBusyWrite } from "../../lib/busyWrite.js";
import { formatCalendarDay, formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { closingMacroCount, closingMacroReason, closingMacroText } from "../../lib/i18n/closingMacro.js";
import { wallClockMillis } from "../../lib/zoneTime.js";
import { MacroActions } from "./MacroActions.jsx";
import { isPastDue, macroEffects, readClosing, statusAfter } from "./closingMacro.js";
import "./closingMacro.css";

const KINDS = new Set(["filing", "response", "hearing", "appeal", "follow_up"]);

function deadlineName(deadline, t) {
  if (deadline.source === "case") return t("coordinator.clockCase");
  if (deadline.source === "filing") return t("caseworkUlp.deadline");
  if (deadline.source === "safety") return t("caseworkUlp.safetyDeadline");
  const kind = KINDS.has(deadline.kind) ? t(`caseHistory.value.kind.${deadline.kind}`) : t("coordinator.clockStep");
  return deadline.label ? `${kind} · ${deadline.label}` : kind;
}

// A day stays that day for everyone. A moment is shown on the desk's clock and,
// where the group that set it lives by another one, on that clock too.
function deadlineDate(deadline, { lang, regionalFormats, clock }) {
  const day = formatCalendarDay(deadline.dueAt, lang);
  if (day) return day;
  const zone = clock?.zone ?? deadline.timeZone;
  const shown = formatGroupMoment(deadline.dueAt, lang, zone, regionalFormats);
  const at = Date.parse(deadline.dueAt);
  return clock?.released && wallClockMillis(at, zone) !== wallClockMillis(at, deadline.timeZone)
    ? `${shown} (${formatGroupMoment(deadline.dueAt, lang, deadline.timeZone, regionalFormats)})` : shown;
}

/**
 * The question before a macro closes cases. It reads the macro, the
 * cases and their running deadlines when it opens and again on the confirming
 * press; when anything differs from what the person read, it shows the new
 * facts and runs nothing. `onRun(macro, state)` writes and answers "", what went
 * wrong, or `{ changed: true }` when the server found a change after that look.
 */
export function ClosingMacroQuestion({ macro: pressed, ids, api, names, clock = null, onListed, onRun, onClose, onEdited, isUnconfirmed }) {
  const { t, lang, regionalFormats } = useLang();
  const [shown, setShown] = useState(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [priorUnconfirmed, setPriorUnconfirmed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [running, setRunning] = useState(false);
  const live = useRef(false);
  const locks = useRef(new Set());
  const problemRef = useRef(null);
  const statusRef = useRef(null);
  const confirming = useRef(false);
  const say = (key, vars) => closingMacroText(lang, key, vars);

  const read = async () => {
    // A new check can fail or change the question. Neither settles a lost
    // reply, even if the person cancelled and reopened the same batch.
    setPriorUnconfirmed(isUnconfirmed());
    try {
      const now = await readClosing(api, { id: pressed.id, ids, names });
      if (!live.current) return null;
      if (!macroEffects(now.macro).closes) {
        onListed(now.listed);
        onEdited();
        return null;
      }
      return now;
    } catch (cause) {
      if (live.current) { setReason(cause?.reason ?? "deadlines"); setShown(null); if (cause?.listed) onListed(cause.listed); }
      return null;
    }
  };
  const check = async () => {
    setChecking(true); setReason(""); setProblem("");
    const found = await read();
    if (!live.current) return;
    if (found) { setShown(found); onListed(found.listed); }
    setChecking(false);
  };
  const first = useRef(check);
  useLayoutEffect(() => {
    live.current = true;
    void first.current();
    return () => { live.current = false; };
  }, []);
  // After a confirming press that ran nothing, focus goes to the reason: a
  // second press must not answer a question that has just changed.
  useEffect(() => { if ((problem || reason) && confirming.current) { confirming.current = false; problemRef.current?.focus(); } }, [problem, reason]);

  const confirm = () => prepareBusyWrite(locks, "run", () => {
    if (!shown || checking) return undefined;
    return async () => {
      setRunning(true); setProblem(""); confirming.current = true;
      try {
        const now = await read();
        if (!live.current || !now) return;
        if (now.print !== shown.print) { setShown(now); onListed(now.listed); setProblem(say("changed")); return; }
        const failure = await onRun(now.macro, now.state);
        // Changed between this look and the save: the server ran nothing.
        if (failure?.changed) {
          const newer = live.current ? await read() : null;
          if (newer) { setShown(newer); onListed(newer.listed); setProblem(say("changed")); }
          return;
        }
        if (live.current && failure) {
          // The write result itself includes any remaining uncertainty.
          setPriorUnconfirmed(false);
          setProblem(failure);
        }
      } finally { if (live.current) setRunning(false); }
    };
  });

  const macro = shown?.macro ?? pressed;
  const outcomes = (shown?.cases ?? []).map((item) => ({ item, ...statusAfter(macro.actions, item.status) }));
  const closing = outcomes.filter((entry) => entry.closed);
  const already = outcomes.filter(({ item }) => item.status === "resolved").length;
  const endsOpen = closing.some((entry) => entry.status === "active");
  const withDates = (shown?.cases ?? []).filter((item) => item.deadlines.length > 0 || item.safetyUndated);
  const without = (shown?.cases ?? []).filter((item) => item.deadlines.length === 0 && !item.safetyUndated);
  const total = withDates.reduce((sum, item) => sum + item.deadlines.length, 0);
  const hasUndated = withDates.some((item) => item.safetyUndated);
  const summary = [
    total || !hasUndated ? closingMacroCount(lang, total ? "total" : "total.none", total) : "",
    hasUndated ? `${t("caseworkUlp.safetyChip")}. ${t("caseworkUlp.safetyUnconfirmed")}` : "",
  ].filter(Boolean).join(" ");
  const caseName = (item) => item.reference || item.id;
  const filing = withDates.some((item) => item.safetyUndated || item.deadlines.some((deadline) => deadline.source === "filing" || deadline.source === "safety" || deadline.kind === "filing"));

  return <PageQuestion
    portalClassName="closing-macro-question"
    eyebrow={say("eyebrow")}
    title={closingMacroCount(lang, "title", ids.length, { name: macro.name })}
    confirmLabel={closingMacroCount(lang, closing.length > 0 && !endsOpen ? "confirm" : "run", closing.length > 0 && !endsOpen ? closing.length : ids.length)}
    confirmDisabled={!shown || checking}
    confirmHint={say("hold")}
    busy={running}
    busyLabel={t("caseBulk.working")}
    closePending={running}
    onConfirm={() => { void confirm(); }}
    onClose={() => { if (!running) onClose(); }}
  >
    {/* One line that stays mounted, so the end of the check is read aloud. */}
    <p className="confirm-action__fact" role="status" ref={statusRef} tabIndex={-1}>{checking ? say("checking") : shown ? summary : ""}</p>
    {priorUnconfirmed && <p className="closing-macro__problem" role="alert">{say("unconfirmed")}</p>}
    {problem && <p className="closing-macro__problem" role="alert" ref={problemRef} tabIndex={-1}>{problem}</p>}
    {reason && !checking && <div className="closing-macro__reason">
      <p className="closing-macro__problem" role="alert" ref={problemRef} tabIndex={-1}>{closingMacroReason(lang, reason)}</p>
      <button type="button" className="dialog-secondary" onClick={() => { statusRef.current?.focus(); void check(); }}>{say("again")}</button>
    </div>}
    {shown && <>
      <h3 className="confirm-action__label">{t("confirmAction.whatHappens")}</h3>
      <p className="confirm-action__fact">{say("order")}</p>
      <MacroActions actions={macro.actions} names={shown.names} />
      {closing.length > 0 && <p className="confirm-action__fact">{endsOpen ? say("reopens") : closingMacroCount(lang, "closes", closing.length)}</p>}
      {already > 0 && <p className="confirm-action__fact">{closingMacroCount(lang, "already", already)}</p>}
      {withDates.length > 0 && <>
        <h3 className="confirm-action__label">{say("deadlines")}</h3>
        <ul className="closing-macro__cases">
          {withDates.map((item) => <li key={item.id}><b>{caseName(item)}</b>
            <ul>
              {item.safetyOfficeUnknown && <li>{t("caseworkUlp.safetyStaff.unknown")}</li>}
              {item.safetyUndated && item.safetyCheckDay !== false && <li>{say("safetyUndated")}</li>}
              {item.deadlines.map((deadline) => deadline.source === "safety" && deadline.safety
                ? <li key={deadline.id}>{safetyText(t, localeFor(lang), deadline.safety, isPastDue(deadline) ? "behind" : "ahead", { staff: true })}</li>
                : <li key={deadline.id}>
              {say("due", { name: deadlineName(deadline, t), date: deadlineDate(deadline, { lang, regionalFormats, clock }) })}
              {isPastDue(deadline) && <> <span className="closing-macro__past">({say(deadline.source === "safety" ? "pastSafety" : "past")})</span></>}
            </li>)}</ul>
          </li>)}
        </ul>
        <p className="confirm-action__fact">{say("stay")}{filing && ` ${say("filing")}`}</p>
      </>}
      {without.length > 0 && <p className="confirm-action__fact">{say("noneOn", { cases: without.map(caseName).join(", ") })}</p>}
      <p className="confirm-action__fact"><strong>{t("confirmAction.undo")}</strong> {say("undo")}</p>
    </>}
  </PageQuestion>;
}
