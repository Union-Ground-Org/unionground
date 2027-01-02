import { useEffect, useId, useRef, useState } from "react";
import { runBusyWrite } from "../lib/busyWrite.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { createStewardMessageKeys, STEWARD_MESSAGE_LIMIT, stewardMessageWords } from "../lib/stewardMessages.js";
import { BusyButton, BusySelect, BusyTextarea } from "./BusyControls.jsx";
import { workspaceHref } from "./WorkspacePages.jsx";
import "./stewardMessage.css";

/**
 * One message from a Steward to a person the server names. It says who
 * gets it and who can read it before anything is sent, shows exactly what is
 * sent, and says so when nobody can receive it.
 *
 * `api` holds listStewardMessageRecipients(purpose, caseId) and
 * sendStewardMessage(message), and stewardMessageKeys where the keys outlive
 * this part. Where this person has no such message, or the
 * server has no such function yet, it draws nothing. `body` is the first text;
 * with `fixed` it is sent as it stands, in one tap. `label(name)` words the
 * button. A changed `body` replaces the text only while nobody has edited it.
 * `asked`: somebody pressed a button for this part, so it always answers: no
 * such message to send here reads as nobody who can receive it.
 */
export function StewardMessage({ api, purpose, caseId = null, heading, intro = null, body, fixed = false, label = null, onSent = null, asked = false }) {
  const { lang } = useLang();
  const id = useId();
  const [read, setRead] = useState({ phase: "loading", people: null });
  const [attempt, setAttempt] = useState(0);
  const [pickedId, setPickedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState(null);
  const [sent, setSent] = useState(null);
  const locks = useRef(new Set());
  const live = useRef(true);
  const sentRef = useRef(null);
  const [ownKeys] = useState(() => createStewardMessageKeys());
  const keys = api?.stewardMessageKeys ?? ownKeys;
  const list = api?.listStewardMessageRecipients;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!list) return undefined;
    let current = true;
    // A list read again after a refusal keeps the screen and the typed words.
    setRead((prior) => (prior.phase === "ready" ? prior : { phase: "loading", people: null }));
    Promise.resolve().then(() => list(purpose, caseId)).then(
      (people) => { if (current) setRead((prior) => (people ? { phase: "ready", people } : prior.phase === "ready" ? prior : asked ? { phase: "ready", people: [] } : { phase: "none", people: null })); },
      (error) => { if (current) setRead((prior) => (prior.phase === "ready" ? prior : { phase: error?.offered === false && !asked ? "none" : "error", people: null })); },
    );
    return () => { current = false; };
  }, [list, purpose, caseId, attempt, asked]);
  useEffect(() => { if (sent) sentRef.current?.focus(); }, [sent]);
  const person = read.people?.find((row) => row.id === pickedId) ?? read.people?.[0] ?? null;
  const ready = read.phase === "ready";
  // An answer that came while this part was away is said once, on opening it,
  // whoever on the list it was sent to.
  useEffect(() => {
    const late = ready && draft === null ? keys.takeLate(null, { purpose, caseId, body }) : null;
    if (late) setSent(late);
  }, [keys, ready, purpose, caseId, body, draft]);

  // Nothing shows until the answer is in: a button that then goes away is worse than none.
  if (!list || read.phase === "loading" || read.phase === "none") return null;
  const words = stewardMessageWords(lang, person?.name ?? "");
  const member = purpose === "member_share";
  const value = fixed ? body : draft ?? body;
  const frame = (children) => <section className="steward-message" aria-labelledby={`${id}-heading`}>
    <h4 className="steward-message__heading" id={`${id}-heading`}>{heading}</h4>
    {intro && <p className="steward-message__text">{intro}</p>}
    {children}
  </section>;
  if (read.phase === "error") {
    return frame(<>
      <p className="steward-message__text" role="alert">{words.unread}</p>
      <button type="button" className="dialog-secondary steward-message__action" onClick={() => setAttempt((count) => count + 1)}>{words.retry}</button>
    </>);
  }
  if (sent) {
    return frame(<>
      <p className="steward-message__text" role="status" ref={sentRef} tabIndex={-1}>{stewardMessageWords(lang, sent.name).sent}</p>
      <div className="steward-message__actions">
        <a className="dialog-secondary steward-message__action" target="_blank" rel="noopener noreferrer"
          href={workspaceHref(sent.via === "peer" ? `/m/messages?peerConversation=${encodeURIComponent(sent.conversationId)}` : "/m/messages")}>{words.open}</a>
        {!fixed && <button type="button" className="dialog-secondary steward-message__action" onClick={() => { setSent(null); setDraft(null); }}>{words.another}</button>}
      </div>
    </>);
  }
  if (!person) return frame(<p className="steward-message__text">{member ? words.nobodyMember : words.nobody}</p>);
  const count = Array.from(value.trim()).length;
  const wrong = count < 1 || count > STEWARD_MESSAGE_LIMIT;
  function send(event) {
    event?.preventDefault();
    if (wrong) { setFailure({ reason: "words", name: person.name }); return undefined; }
    const message = { purpose, caseId, recipientId: person.id, body: value };
    // The same words may have arrived while nobody was looking, also at somebody else.
    const late = keys.takeLate(null, message);
    if (late) { setFailure(null); setSent(late); return undefined; }
    return runBusyWrite(locks, "send", async (releaseBusyWrite) => {
      const current = keys.start(null, { ...message, name: person.name });
      setSending(true); setFailure(null);
      try {
        const answer = await api.sendStewardMessage({ ...message, operationId: current.operationId });
        current.answered(answer, live.current);
        if (!live.current) return;
        setSent({ ...answer, name: person.name });
        onSent?.(answer);
      } catch (error) {
        const { answer, reason } = current.failed(error, live.current);
        if (!live.current) return;
        if (answer) { setSent(answer); return; }
        setFailure({ reason, name: person.name });
        // Someone else may be able to receive it now.
        if (reason === "recipient") setAttempt((count) => count + 1);
      } finally {
        if (live.current) setSending(false);
        releaseBusyWrite();
      }
    });
  }
  return frame(<form className="steward-message__form" onSubmit={send}>
    {read.people.length > 1
      ? <label className="steward-message__label">{words.to}
        <BusySelect className="steward-message__field" value={person.id} pending={sending} onChange={(event) => setPickedId(event.target.value)}>
          {read.people.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
        </BusySelect>
      </label>
      : <p className="steward-message__text"><strong>{words.to}:</strong> {person.name} · {member ? words.member : words.coordinator}</p>}
    {purpose === "case_help" && !person.named && <p className="steward-message__text">{words.standIn}</p>}
    <p className="steward-message__text">{member ? words.memberReaders : words.readers}</p>
    {fixed
      ? <p className="steward-message__text"><strong>{words.what}:</strong> {body}</p>
      : <label className="steward-message__label">{words.edit}
        <BusyTextarea className="steward-message__field" value={value} pending={sending} data-unsaved={draft !== null && draft !== body} rows={4}
          aria-invalid={failure?.reason === "words" || undefined} aria-describedby={failure ? `${id}-failure` : undefined}
          onChange={(event) => { setDraft(event.target.value); setFailure(null); }} />
      </label>}
    {failure && <p className="steward-message__text" id={`${id}-failure`} role="alert">{stewardMessageWords(lang, failure.name)[failure.reason]}</p>}
    <div className="steward-message__actions">
      <BusyButton type="submit" className="dialog-primary steward-message__action" pending={sending}>{sending ? words.sending : label ? label(person.name) : words.send}</BusyButton>
    </div>
  </form>);
}
