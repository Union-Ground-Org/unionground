import { useId, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { caseHandoffWords, fillHandoffWords as fill, handoffProblem, ownLoadLine } from "../../lib/caseHandoffWords.js";
import { caseTypeLabel } from "../../lib/caseRowLine.js";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { useCaseHandoffOffers, useOwnLoad } from "./useCaseHandoff.js";
import "./caseHandoff.css";

// On the caseload, the cases other Stewards ask this one to take.
// An offer says what kind of case it is, its step and its next day; the member's
// name and everything else open with the case, after it is accepted.
export function CaseHandoffOffers({ client, onAccepted = null, onOpenCase = null, refreshKey = null }) {
  const { t, lang } = useLang();
  const words = caseHandoffWords(lang);
  const id = useId();
  const status = useRef(null);
  const [answered, setAnswered] = useState(null);
  const { state, offers, busy, error, setError, load, answer } = useCaseHandoffOffers(() => client, refreshKey);
  if (state === "loading" || state === "hidden") return null;
  if (state === "ready" && !offers.length && !answered && !error) return null;
  const reply = async (action, offer) => {
    const result = await answer(action, offer.id);
    if (!result) return;
    setAnswered({ text: fill(action === "accept" ? words.accepted : words.declined, { name: offer.from }), caseId: result.caseId ?? null });
    await Promise.all([load(), action === "accept" ? onAccepted?.() : null]);
    status.current?.focus();
  };
  // An acceptance whose reply was lost may have moved the case: the caseload is read again too.
  const checkAgain = () => {
    setError("");
    return Promise.all([load(), error ? onAccepted?.() : null]);
  };
  return <section className="cwk-panel case-handoff__offers" aria-labelledby={`${id}-title`}>
    <h3 className="cwk-panel__title" id={`${id}-title`}>{words.offersTitle}</h3>
    {offers.length > 0 && <p>{words.offersHelp}</p>}
    {offers.length > 0 && <ul className="case-handoff__list">{offers.map((offer) => <li key={offer.id} className="case-handoff__offer">
      <strong id={`${id}-${offer.id}`}>{fill(words.offerFrom, { name: offer.from })}</strong>
      <dl className="detail-facts">
        <div><dt>{words.kind}</dt><dd>{caseTypeLabel(offer.caseType, t)}</dd></div>
        <div><dt>{words.due}</dt><dd>{formatCalendarDay(offer.dueOn, lang) || words.noDue}</dd></div>
      </dl>
      <div className="detail-record__actions">
        <BusyButton type="button" className="cwk-btn cwk-btn--green" pending={busy} aria-describedby={`${id}-${offer.id}`} onClick={() => void reply("accept", offer)}>{words.accept}</BusyButton>
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} aria-describedby={`${id}-${offer.id}`} onClick={() => void reply("decline", offer)}>{words.decline}</BusyButton>
      </div>
    </li>)}</ul>}
    {(error || state === "error") && <>
      <p role="alert">{handoffProblem(words, error || "load")}</p>
      <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void checkAgain()}>{error ? words.refresh : words.retry}</button>
    </>}
    <p ref={status} role="status" tabIndex={-1} className="case-handoff__said">{answered?.text ?? ""}</p>
    {answered?.caseId && onOpenCase && <button type="button" className="cwk-btn cwk-btn--soft" onClick={() => onOpenCase(answered.caseId)}>{words.openCase}</button>}
  </section>;
}

// The Steward's own load, on the caseload it describes. `refreshKey` is the
// desk's last read, so a case opened, closed or handed over counts at once.
export function StewardOwnLoad({ client, refreshKey = null }) {
  const { lang } = useLang();
  const load = useOwnLoad(() => client, refreshKey);
  return load ? <p className="cwk-panel__note">{ownLoadLine(caseHandoffWords(lang), load, lang === "es" ? "es-US" : "en-US")}</p> : null;
}
