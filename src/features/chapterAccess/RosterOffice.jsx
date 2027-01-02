import { useEffect, useMemo, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { createRosterOfficeApi } from "../../lib/chapterAccessApi.js";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { BusyButton, BusySelect } from "../../components/BusyControls.jsx";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";
import { StateBlock } from "../../components/Primitives.jsx";
import { RosterInvitations } from "../../components/RosterInvitations.jsx";
import { learningToastAction, useLearningPeriod } from "../learningPeriod/LearningPeriod.jsx";
import { useLearningUndone } from "../learningPeriod/undoneSignal.js";
import "../institutionalRecords/chapterOfficeButtons.css";
import { failedSaveKey, settleLostSave } from "../../lib/lostReply.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// The roster
// officer. Administrators name and remove one here; the officer sends plain
// roster invitations into their own chapter. The database decides every step
// (full session at aal2 with a second factor, the chapter, the held switch);
// these panels render only while the organization's switch is on.

// Which refusal the person sees. Every one says that nothing changed, except
// when the reply was lost and the page could not find out what is true.
export function rosterOfficeRefusalKey(error) {
  const message = String(error?.message ?? "");
  if (/second factor required|step-up required/u.test(message)) return "rosterOffice.stepUp";
  if (/active (chapter|organization) membership required/u.test(message)) return "rosterOffice.notMember";
  if (error?.code === "42501" || /unknown role/u.test(message)) return "rosterOffice.refused";
  return failedSaveKey(error, "rosterOffice.failed");
}

// `switchOn` is the organization's switch as the website last read it. With it
// off (held, or turned off by the organization) the panel shows only people
// who still hold the office, to remove them, and nothing at all
// when there are none or the list cannot be read: held means invisible.
export function RosterOfficeGrants({ client, chapterId, switchOn = true }) {
  const { t } = useLang();
  const learning = useLearningPeriod();
  const api = useMemo(() => createRosterOfficeApi(client), [client]);
  const [state, setState] = useState({ phase: "loading", office: null });
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const [memberId, setMemberId] = useState("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  // { kind: "status" | "alert", key, name }: what happened, or why nothing did.
  const [outcome, setOutcome] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const generation = useRef(0);
  const busyWriteRef = useRef(new Set());
  const section = useRef(null);
  // Search and the member directory link straight here: the page above is long.
  const linked = new URLSearchParams(window.location.search).get("show") === "roster-officer";
  const arrived = useRef(false);
  useEffect(() => {
    if (!linked) arrived.current = false;
    if (!linked || arrived.current || state.phase === "loading" || !section.current) return;
    arrived.current = true;
    section.current.scrollIntoView?.({ block: "start" });
    section.current.focus({ preventScroll: true });
  }, [linked, state.phase]);

  useEffect(() => {
    const current = ++generation.current;
    busyWriteRef.current = new Set();
    setBusy(false);
    setConfirming(null);
    if (!api || !chapterId) return undefined;
    setState({ phase: "loading", office: null });
    withLoadDeadline(() => api.load(chapterId, applied)).then((office) => {
      if (current !== generation.current) return;
      setState({ phase: "ready", office });
      setMemberId((selected) => office.members.some((member) => member.userId === selected) ? selected : "");
    }).catch((error) => {
      // A session without the second step says so, not "could not be loaded".
      if (current === generation.current) setState({ phase: "error", office: null, stepUp: rosterOfficeRefusalKey(error) === "rosterOffice.stepUp" });
    });
    return () => { generation.current += 1; };
  }, [api, chapterId, applied, revision]);

  // An Undo from the practice history takes a naming or removal back: read again.
  useLearningUndone(["chapter_role_grant", "chapter_role_revoke"], () => { setOutcome(null); setRevision((value) => value + 1); });

  // A new chapter starts with nothing typed, chosen or said.
  useEffect(() => { setQuery(""); setApplied(""); setMemberId(""); setOutcome(null); }, [chapterId]);

  if (!api || !chapterId) return null;

  function change(person, enabled) {
    return runBusyWrite(busyWriteRef, "roster-office", async () => {
      const current = generation.current;
      setBusy(true);
      setOutcome(null);
      try {
        await settleLostSave(async () => { await api.setOfficer(chapterId, person.userId, enabled); return true; },
          async () => (await api.load(chapterId)).holders.some((holder) => holder.userId === person.userId) === enabled);
        if (current !== generation.current) return;
        setOutcome({ kind: "status", key: enabled ? "rosterOffice.granted" : "rosterOffice.revoked", name: person.name });
        setMemberId("");
        setRevision((value) => value + 1);
      } catch (error) {
        if (current === generation.current) setOutcome({ kind: "alert", key: rosterOfficeRefusalKey(error), name: person.name });
      } finally {
        if (current === generation.current) setBusy(false);
      }
    });
  }

  const office = state.office;
  const chosen = office?.members.find((member) => member.userId === memberId) ?? null;
  const off = office ? !office.enabled : !switchOn;
  // Off, the panel exists only to remove people who still hold the office.
  if (off && !(office?.holders.length > 0) && !outcome) return null;
  // Naming is journalled: during the learning period the practice history,
  // where Undo lives, opens from here as it does after other changes.
  const undoAction = outcome?.key === "rosterOffice.granted" ? learningToastAction(learning, t) : null;
  return <section ref={section} id="roster-office" tabIndex={-1} className="institutional-section roster-office role-section-target" aria-label={t("rosterOffice.title")}>
    <h3>{t("rosterOffice.title")}</h3>
    <p>{t(off ? "rosterOffice.offNote" : "rosterOffice.grantHelp")}</p>
    {outcome && <SpokenMessage urgent={outcome.kind === "alert"}>{t(outcome.key, { name: outcome.name })}</SpokenMessage>}
    {undoAction && <div className="institutional-actions"><button type="button" onClick={undoAction.run}>{undoAction.label}</button></div>}
    {state.phase === "loading" && <div role="status"><StateBlock kind="loading" headingLevel={4} title={t("rosterOffice.loading")} /></div>}
    {state.phase === "error" && <StateBlock kind="error" headingLevel={4} title={t(state.stepUp ? "rosterOffice.loadStepUp" : "rosterOffice.loadFailed")}
      actionLabel={t("app.tryAgain")} onAction={() => setRevision((value) => value + 1)} />}
    {office && !(off && office.holders.length === 0) && <>
      <h4>{t("rosterOffice.holders")}</h4>
      {office.holders.length === 0
        ? <StateBlock kind="empty" headingLevel={5} title={t("rosterOffice.none")} body={t("rosterOffice.noneHint")} />
        : <ul>{office.holders.map((holder) => <li key={holder.userId}>
          {holder.name}{" "}
          <BusyButton type="button" className="institutional-danger" pending={busy} onClick={() => setConfirming(holder)}>{t("rosterOffice.revoke")}</BusyButton>
        </li>)}</ul>}
      {!off && <><form className="institutional-form" role="search" onSubmit={(event) => { event.preventDefault(); setApplied(query.trim()); }}>
        <label>{t("rosterOffice.search")}<input value={query} maxLength={120} onChange={(event) => setQuery(event.target.value)} /></label>
        <div className="institutional-actions"><BusyButton pending={busy}>{t("rosterOffice.searchButton")}</BusyButton></div>
      </form>
      {office.members.length === 0 && applied
        ? <StateBlock kind="empty" headingLevel={5} title={t("rosterOffice.noMatch")}
          actionLabel={t("rosterOffice.clearSearch")} onAction={() => { setQuery(""); setApplied(""); }} />
        : <form className="institutional-form" onSubmit={(event) => { event.preventDefault(); if (chosen) void change(chosen, true); }}>
          <label>{t("rosterOffice.member")}<BusySelect value={memberId} pending={busy} onChange={(event) => setMemberId(event.target.value)}>
            <option value="">{t("rosterOffice.chooseMember")}</option>
            {office.members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}
          </BusySelect></label>
          <div className="institutional-actions">
            <BusyButton className="institutional-primary" pending={busy} disabled={!chosen} disabledReason={t("rosterOffice.grantNeedsMember")}>{t("rosterOffice.grant")}</BusyButton>
          </div>
        </form>}</>}
    </>}
    {confirming && <ConfirmActionDialog
      title={t("rosterOffice.revokeTitle", { name: confirming.name })}
      effects={[t("rosterOffice.revokeEffect", { name: confirming.name })]}
      affected={confirming.name}
      undo={t("rosterOffice.revokeKeeps")}
      confirmLabel={t("rosterOffice.revokeConfirm")}
      destructive
      busy={busy}
      onClose={() => setConfirming(null)}
      onConfirm={() => { const person = confirming; setConfirming(null); void change(person, false); }}
    />}
  </section>;
}

// The officer's own send: the shared roster flow, locked to their one chapter.
export function RosterOfficeSend({ inviteMember, chapterId, chapterName }) {
  const { t } = useLang();
  const api = useMemo(() => (inviteMember ? { inviteMember } : null), [inviteMember]);
  const chapters = useMemo(() => (chapterId ? [{ id: chapterId, name: chapterName || chapterId }] : []), [chapterId, chapterName]);
  if (!api || !chapters.length) return null;
  return <section className="institutional-section roster-office" aria-label={t("rosterOffice.sendTitle")}>
    <h3>{t("rosterOffice.sendTitle")}</h3>
    <p>{t("rosterOffice.sendHelp", { chapter: chapters[0].name })}</p>
    <RosterInvitations api={api} chapters={chapters} office />
    <p className="xus-note">{t("rosterOffice.directoryNote")}</p>
  </section>;
}
