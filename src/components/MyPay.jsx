import { useId, useState } from "react";
import { isMarkedStep } from "../features/pay/mark.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";

// "My pay" leads the
// Pay-scale tables card, and each published rate can be marked in the list.
// `marking` is usePayMark's answer plus `rate` (findMarkedRate), `rows`, the
// `heading` ref and `onMarked`, which moves focus once the table has redrawn.
// A refusal is remembered with the mark it left in place, so it goes when that
// mark changes.

/** The rate a person marked, with Change and Remove, above the published scale. */
export function MyPay({ marking }) {
  const { t, lang } = useLang();
  const { mark, rate, rows, inBrowser, save, heading } = marking;
  const headingId = useId();
  // A draft belongs to the original person, organization, mode and mark.
  // usePayMark replaces save when any of them changes, including in another tab.
  const [edit, setDraft] = useState(null);
  const draft = edit?.save === save ? edit : null;
  const [told, setTold] = useState(null);
  const problem = told?.mark === mark ? told?.message : null;
  const setProblem = (message) => setTold(message && { message, mark });
  const gradeOf = useId();
  const stepOf = useId();
  const row = rate?.row ?? null;

  // The pressed control leaves with the change, so focus goes to the heading
  // of what it changed.
  async function finish(next) {
    if (!await save(next)) { setProblem("pay.mineNotSaved"); return; }
    setDraft(null);
    setProblem(null);
    heading.current?.focus();
  }
  function cancel() {
    setDraft(null);
    setProblem(null);
    heading.current?.focus();
  }
  function submit(event) {
    event.preventDefault();
    if (!draft.grade || !draft.step) { setProblem(draft.grade ? "pay.mineChooseStep" : "pay.mineChooseGrade"); return; }
    finish({ grade: draft.grade, stepNumber: Number(draft.step) });
  }

  const grades = [...new Set(rows.map((item) => item.grade))];
  const stepsOf = (grade) => [...new Set(rows.filter((item) => item.grade === grade).map((item) => item.stepNumber))].sort((a, b) => a - b).map(String);
  function change() {
    // A grade or step that is no longer published leaves its choice empty.
    const grade = grades.includes(mark.grade) ? mark.grade : "";
    const step = String(mark.stepNumber);
    setProblem(null);
    setDraft({ save, grade, step: stepsOf(grade).includes(step) ? step : "" });
  }

  return (
    <section className="mi1-pay__mine xus-cardbody" aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>{t("pay.mine")}</h2>
      {!mark && <p>{t("pay.mineNone")}</p>}
      {row && <p><strong>{t("pay.mineRate", { grade: row.grade, step: row.stepNumber, hourly: row.hourly, date: formatCalendarDay(row.effectiveOn, lang) })}</strong></p>}
      {rate?.state === "upcoming" && <p>{t("pay.mineUpcoming")}</p>}
      {rate?.state === "unpublished" && <p>{t("pay.mineGone", { grade: mark.grade, step: mark.stepNumber })}</p>}
      <p className="xus-note">{t("pay.minePrivate")} {t(inBrowser ? "pay.mineBrowser" : "pay.mineVisit")}</p>
      {draft ? (
        <form className="mi1-pay__mine-form" onSubmit={submit}>
          <label htmlFor={gradeOf}>{t("pay.grade")}
            <select id={gradeOf} className="xus-input" autoFocus value={draft.grade}
              onChange={(event) => { setProblem(null); setDraft({ ...draft, grade: event.target.value, step: stepsOf(event.target.value).includes(draft.step) ? draft.step : "" }); }}>
              {!draft.grade && <option value="">{t("pay.mineChooseGrade")}</option>}
              {grades.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label htmlFor={stepOf}>{t("pay.step")}
            <select id={stepOf} className="xus-input" value={draft.step} onChange={(event) => { setProblem(null); setDraft({ ...draft, step: event.target.value }); }}>
              {!draft.step && <option value="">{t("pay.mineChooseStep")}</option>}
              {stepsOf(draft.grade).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <div className="xus-btnrow">
            <button type="submit" className="xus-btn xus-btn--go">{t("pay.mineSave")}</button>
            <button type="button" className="xus-btn" onClick={cancel}>{t("pay.mineCancel")}</button>
          </div>
        </form>
      ) : mark ? (
        <div className="xus-btnrow">
          {rows.length > 0 && <button type="button" className="xus-btn" onClick={change}>{t("pay.mineChange")}</button>}
          <button type="button" className="xus-btn" onClick={() => finish(null)}>{t("pay.mineRemove")}</button>
        </div>
      ) : null}
      {problem && <p className="xus-note xus-note--error" role="alert">{t(problem)}</p>}
    </section>
  );
}

/** One rate's cell in the scale: "My pay" on the marked rate, the control on the others. */
export function MyPayCell({ marking, row }) {
  const { t, lang } = useLang();
  const { mark, rate, save, onMarked } = marking;
  const [refused, setRefused] = useState(null);
  if (rate?.row === row) return <strong tabIndex={-1} className="mi1-pay__is-mine"><span aria-hidden="true">✓</span>{t("pay.mine")}</strong>;
  // Another date of the marked step: the mark already covers it.
  if (isMarkedStep(mark, row)) return null;
  return (
    <>
      <button type="button" className="xus-btn"
        aria-label={t("pay.thisIsMineFor", { grade: row.grade, step: row.stepNumber, date: formatCalendarDay(row.effectiveOn, lang) })}
        onClick={async () => {
          if (await save({ grade: row.grade, stepNumber: row.stepNumber })) onMarked();
          else setRefused({ mark });
        }}>
        {t("pay.thisIsMine")}
      </button>
      {refused && refused.mark === mark && <small className="xus-note xus-note--error" role="alert">{t("pay.mineNotSaved")}</small>}
    </>
  );
}
