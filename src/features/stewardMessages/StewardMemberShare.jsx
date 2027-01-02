import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyInput } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { loadLanguage } from "../../lib/i18n.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { createOperationKeys, operationIntent } from "../../lib/operationKey.js";
import { stewardMessageRefusal } from "../../lib/stewardMessages.js";
import { fillShareWords, memberShareMessage, memberShareParts, shareTooLong, stewardMemberShare } from "../../lib/stewardMemberShare.js";

// On the case they hold, a Steward sends the
// member the parts of the preparation they choose. The preview is the message,
// word for word, and nothing is chosen for them.

// One key per message until the server answers, also after this window closed:
// sending the same words again after a lost answer never sends them twice.
const keys = createOperationKeys(undefined, { maxAgeMs: Infinity });

// Who can receive it: { state: "hidden" | "nobody" | "failed" | "ready",
// recipient, retry }. "hidden" while the first read runs and while the server
// does not have the routine or has nothing to send from this case, so the
// screen shows what it showed before.
export function useMemberShareRecipient(api, caseId) {
  const read = api?.sendStewardMessage ? api.listStewardMessageRecipients : null;
  const [view, setView] = useState({ caseId: null, state: "hidden", recipient: null });
  const generation = useRef(0);
  const retry = useCallback(async () => {
    const ticket = ++generation.current;
    const settle = (state, recipient = null) => { if (ticket === generation.current) setView({ caseId, state, recipient }); };
    if (!read || !caseId) { settle("hidden"); return; }
    try {
      const rows = await read("member_share", caseId);
      if (rows === null) settle("hidden");
      else settle(rows.length ? "ready" : "nobody", rows[0] ?? null);
    } catch {
      settle("failed");
    }
  }, [caseId, read]);
  useEffect(() => { void retry(); return () => { generation.current += 1; }; }, [retry]);
  return view.caseId === caseId ? { ...view, retry } : { state: "hidden", recipient: null, retry };
}

export function MemberShareSection({ share, api, ...props }) {
  const { lang } = useLang();
  const words = stewardMemberShare(lang);
  if (share.state === "hidden") return null;
  if (share.state === "ready") return <StewardMemberShare key={share.recipient.id} recipient={share.recipient} onSend={api.sendStewardMessage} {...props} />;
  return <p className="meeting-guide__text" role="status">{share.state === "nobody" ? words.nobody : words.loadFailed}
    {share.state === "failed" && <> <button type="button" className="cwk-btn cwk-btn--ghost" onClick={share.retry}>{words.retry}</button></>}
  </p>;
}

// `factsIn(lang)` is what the case offers to share, in the message's language.
function StewardMemberShare({ caseId, recipient, factsIn, agreedOn = "", notesRead = { shown: 0, all: 0 }, onSend }) {
  const { lang } = useLang();
  const words = stewardMemberShare(lang);
  const id = useId();
  const busyWriteRef = useRef(new Set());
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [messageLang, setMessageLang] = useState(lang === "es" ? "es" : "en");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [sent, setSent] = useState(null);
  // A message whose answer was lost: shown and sent again exactly as it was,
  // under its own key, whatever changes on the case meanwhile.
  const [unsure, setUnsure] = useState(null);
  const trigger = useRef(null);
  const outcome = useRef(null);
  const name = recipient.name;
  const say = (text, more = {}) => fillShareWords(text, { ...more, name });
  const facts = factsIn(messageLang);
  const offered = memberShareParts(facts);
  const body = unsure?.body ?? memberShareMessage(messageLang, chosen, facts);
  const tooLong = shareTooLong(words, body, chosen);
  useEffect(() => { if (sent) outcome.current?.focus(); }, [sent]);
  // Closing brings the button back; the keyboard goes with it.
  const closed = useRef(false);
  useEffect(() => { if (!open && closed.current) { closed.current = false; trigger.current?.focus(); } }, [open]);
  // The step and the deadline are named in the message's language, so its words load first.
  const speak = (value) => {
    setFailure("");
    if (value === "en") { setMessageLang("en"); return; }
    void loadLanguage(value).then((loaded) => { if (loaded) setMessageLang(value); else setFailure(words.languageFailed); });
  };
  const start = () => { setChosen([]); setFailure(""); setSent(null); setUnsure(null); setOpen(true); };
  const close = () => { setOpen(false); setChosen([]); setFailure(""); setSent(null); setUnsure(null); closed.current = true; };
  const send = () => runBusyWrite(busyWriteRef, "share", async () => {
    const intent = operationIntent("member_share", { caseId, to: recipient.id, body });
    const message = unsure ?? { body, lang: messageLang, operationId: keys.keyFor(intent) };
    setBusy(true);
    setFailure("");
    try {
      await onSend({ purpose: "member_share", caseId, recipientId: recipient.id, body: message.body, operationId: message.operationId });
      keys.settle(intent);
      setUnsure(null);
      setSent(message);
    } catch (error) {
      const reason = stewardMessageRefusal(error);
      if (reason === "unconfirmed") setUnsure(message);
      else setFailure(say(words[reason] ?? words.refused));
    } finally { setBusy(false); }
  });
  if (!open) return <button ref={trigger} type="button" className="cwk-btn cwk-btn--soft" onClick={start}>{say(words.open)}</button>;
  if (sent) return <section className="member-share" aria-labelledby={`${id}-title`}>
    <h4 id={`${id}-title`} className="meeting-guide__heading" ref={outcome} tabIndex={-1}>{say(words.title)}</h4>
    <p className="meeting-guide__text" role="status">{say(words.sent)}</p>
    <p className="member-share__message" lang={sent.lang}>{sent.body}</p>
    <div className="detail-record__actions"><button type="button" className="cwk-btn cwk-btn--ghost" onClick={start}>{words.another}</button></div>
  </section>;
  return <section className="member-share" aria-labelledby={`${id}-title`}>
    <h4 id={`${id}-title`} className="meeting-guide__heading">{say(words.title)}</h4>
    <p className="meeting-guide__text">{words.intro}</p>
    <p className="meeting-guide__text">{say(words.readers)}</p>
    {!unsure && <><fieldset className="member-share__parts">
      <legend className="member-share__legend">{words.choose}</legend>
      {offered.map((part) => <label key={part} className="member-share__part">
        <BusyInput type="checkbox" checked={chosen.includes(part)} pending={busy}
          onChange={(event) => { const on = event.target.checked; setFailure(""); setChosen((now) => on ? [...now, part] : now.filter((row) => row !== part)); }} />
        <span>{fillShareWords(words.parts[part], { date: agreedOn })}</span>
      </label>)}
    </fieldset>
    {!offered.includes("agreed") && <p className="meeting-guide__text">{!notesRead ? words.agreedUnread : notesRead.all > notesRead.shown ? fillShareWords(words.agreedOlder, notesRead) : words.agreedFirst}</p>}
    <fieldset className="member-share__parts">
      <legend className="member-share__legend">{words.language}</legend>
      {[["en", "English"], ["es", "Español"]].map(([value, label]) => <label key={value} className="member-share__part">
        <BusyInput type="radio" name={`${id}-lang`} value={value} checked={messageLang === value} pending={busy} onChange={() => speak(value)} />
        <span lang={value}>{label}</span>
      </label>)}
    </fieldset></>}
    <h5 className="member-share__legend" id={`${id}-preview`}>{say(words.preview)}</h5>
    <div role="group" aria-labelledby={`${id}-preview`}>
      {body ? <p className="member-share__message" lang={unsure?.lang ?? messageLang}>{body}</p> : <p className="meeting-guide__text">{words.previewEmpty}</p>}
    </div>
    {/* A refused retry does not prove the first try did not arrive: both stay. */}
    {unsure && !busy && <p role="alert">{say(words.unconfirmed)}</p>}
    {failure && <p role="alert">{failure}</p>}
    <div className="detail-record__actions">
      <BusyButton type="button" className="cwk-btn cwk-btn--green" pending={busy} disabled={!body || Boolean(tooLong)}
        disabledReason={tooLong || words.previewEmpty} onClick={send}>{busy ? words.sending : unsure ? words.again : say(words.send)}</BusyButton>
      <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={close}>{unsure ? words.closeUnconfirmed : words.close}</BusyButton>
    </div>
  </section>;
}
