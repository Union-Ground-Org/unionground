import { useEffect, useMemo, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import "../../lib/i18n/features/caseReadersStrings.js";
import "./caseReaders.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

/** The answer for one case, or for the chapter the member has open; null while it is on its way. */
function useCaseReaders(read, caseId, detail) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  // Coverage can change without an assignment or a change to the case ID.
  const request = useMemo(() => ({ read, caseId, detail, revision }), [read, caseId, detail, revision]);
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  useEffect(() => {
    if (!request.read) return undefined;
    let live = true;
    const publish = (answer) => {
      if (live) setResult({ request, answer: answer ?? { state: "unknown", contact: null } });
    };
    Promise.resolve().then(() => request.read(request.caseId)).then(publish, () => publish(null));
    return () => { live = false; };
  }, [request]);
  return result?.request === request ? result.answer : null;
}

/** "Nobody ... can open this case", with the way to somebody inside the sentence. */
export function CaseReaderSentence({ answer, onMessages = null, onMessageOfficer = null }) {
  const { t } = useLang();
  if (answer?.state === "unknown") return t("caseReaders.unknown");
  if (answer?.state !== "nobody") return null;
  const { contact } = answer;
  if (!contact) return t("caseReaders.nobodyInPerson");
  const who = t(`caseReaders.contact.${contact.kind}`);
  const go = contact.kind === "steward" ? onMessages : onMessageOfficer && (() => onMessageOfficer(contact.person));
  if (!go) return t("caseReaders.nobody", { contact: who });
  const mark = "\u0000";
  const [before, after] = t("caseReaders.nobody", { contact: mark }).split(mark);
  return <>{before}<button type="button" className="case-readers__link" onClick={() => go()}>{who}</button>{after}</>;
}

/** While filing: says something only when nobody can open the case, or when that could not be checked. Never blocks. */
export function CaseReaderNotice({ read, caseId = null, detail, onMessages, onMessageOfficer }) {
  const answer = useCaseReaders(read, caseId, detail);
  if (answer?.state !== "nobody" && answer?.state !== "unknown") return null;
  return <SpokenMessage className="case-readers__notice" data-case-readers={answer.state}>
    <CaseReaderSentence answer={answer} onMessages={onMessages} onMessageOfficer={onMessageOfficer} />
  </SpokenMessage>;
}

/** On a case that nobody holds yet: the words beside "Assigned to". */
export function CaseReaderAssignee({ read, caseId, detail, onMessages, onMessageOfficer }) {
  const { t } = useLang();
  const answer = useCaseReaders(read, caseId, detail);
  if (!answer) return t("caseReaders.checking");
  if (answer.state === "open") return t("caseReaders.open");
  return <span data-case-readers={answer.state}><CaseReaderSentence answer={answer} onMessages={onMessages} onMessageOfficer={onMessageOfficer} /></span>;
}
