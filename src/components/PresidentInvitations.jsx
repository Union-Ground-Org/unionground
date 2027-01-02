import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BusyButton } from "./BusyControls.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { useKeptAgain, useKeptForm } from "../lib/keptDrafts.jsx";
import { useChoiceLoss } from "../lib/draftChapter.js";
import { invitationDisplayStatus, invitationErrorKey, invitationRevokeErrorKey, invitationStatusLine } from "../lib/adminInvitationApi.js";
import { useExpiryTick } from "../lib/useExpiryTick.js";
import { Chip } from "./Chip.jsx";
import { statusTone } from "../lib/statusTone.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { countKey } from "../lib/i18n.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { invitationHasAddress, invitationName, invitationPersonRows } from "../lib/invitationGroups.js";
import { INVITATION_HISTORY_FIRST, INVITATION_HISTORY_MAX } from "../lib/presidentInvitationScope.js";
import { PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { SectionTitle } from "./Primitives.jsx";
import { WorkspaceListPager, useWorkspace, workspaceHref, workspaceListRows } from "./WorkspacePages.jsx";
import "./PresidentInvitations.css";
import SpokenMessage from "./SpokenMessage.jsx";

const ACTIONABLE = new Set(["pending", "delivery_failed", "expired"]);
const HIDDEN_READ_CODES = new Set(["42501", "PGRST202", "42883"]);
// A refused read (no invitation access) hides the card; anything else is
// transient and keeps what is already shown.
const isRefusedRead = (failure) => HIDDEN_READ_CODES.has(failure?.code) || failure?.status === 403 || failure?.message === "admin role required";

// A chapter President's invitation card on the President plane
// (BUG-UG-CHAPTER-PRESIDENT-CANNOT-INVITE-20261003:
// own chapter only, as plain members). The database decides
// who may invite where: the card lists only the chapters get_member_invitations
// returns and never offers starting access. When the reader refuses (no
// President role for the selected chapter, or a database without the
// President path yet) the card is not shown on the overview. Other failures
// there, and all failures on its own page, offer Try again while the card
// shows that invitations could not be loaded. On the demo the
// card has no Send, Resend or Revoke; its own page says at once, whatever
// the read returns, that the demo does not send invitations (the subtitle,
// which is the only demo sentence:
// retired the separate notice card that looked like an empty input), then
// lists the chapter's invitations or the retry.
// The list shows one chapter at a time: the chapter picked in the form, else
// the open chapter (the read's `chapter`), else the first listed. The read
// returns every chapter the President presides over (an organization-wide
// President presides over all of them), so an unscoped list mixed other
// chapters' invitations under "Invite people into your chapter"
// (BUG-UG-PRESIDENT-INVITATIONS-LIST-HOLDS-OTHER-CHAPTERS-20261125).
export function presidentInvitationChapterId(invitations, pickedId) {
  const chapters = Array.isArray(invitations?.chapters) ? invitations.chapters : [];
  if (pickedId && chapters.some((chapter) => chapter.id === pickedId)) return pickedId;
  const openId = invitations?.chapter?.id;
  if (openId && chapters.some((chapter) => chapter.id === openId)) return openId;
  return chapters[0]?.id ?? null;
}

// The Advisor desk's "Invite people" is
// this card in its advisor mode, with the Admin form's starting access: Member,
// Steward (with one unit of the chapter), Grievance coordinator or Advisor.
// The invitation read names what each chapter may start with
// (grantableRoles, 20261218279000; null means any, as grantsAccess says);
// create_member_invitation decides.
const ADVISOR_STARTING_ROLES = ["steward", "coordinator", "advisor"];
export function advisorStartingRoles(chapter) {
  if (!chapter) return [""];
  const listed = chapter.grantsAccess === true || chapter.grantableRoles == null ? ADVISOR_STARTING_ROLES
    : Array.isArray(chapter.grantableRoles) ? chapter.grantableRoles : [];
  return ["", ...ADVISOR_STARTING_ROLES.filter((role) => listed.includes(role))];
}

export function PresidentInvitations({ api, mode = "president", initialChapterId = "" }) {
  const { t, lang } = useLang();
  const workspace = useWorkspace();
  const advisor = mode === "advisor";
  const [invitations, setInvitations] = useState(null);
  useExpiryTick(invitations?.items ?? []);
  const [form, setForm] = useState({ fullName: "", email: "", chapterId: initialChapterId, locale: lang, initialRole: "", unitId: "" });
  const [units, setUnits] = useState({ phase: "idle", rows: [] });
  // In the form, `chapterId: null` and `initialRole: null` wait for the person:
  // what the draft was for is gone. "" is the untouched default.
  // The Advisor can choose starting access before entering a name or email.
  const written = Boolean(form.fullName.trim() || form.email.trim() || form.initialRole !== "" || form.unitId);
  // These choices can disappear and return while a send is still pending.
  // Keep the observation with the words, outside the submitted form.
  const chapterLoss = useChoiceLoss();
  const roleLoss = useChoiceLoss();
  const unitLoss = useChoiceLoss();
  const { forget, save: saveForm, saving } = useKeptForm(`invitation.${mode}`, {
    read: () => (written ? { form, chapter: chapterLoss.lost, role: roleLoss.lost, unit: unitLoss.lost } : null),
    restore: (value) => {
      chapterLoss.restore(value.chapter);
      roleLoss.restore(value.role);
      unitLoss.restore(value.unit);
      setForm(value.form);
    },
    label: () => t("leave.invitation"),
    reset: () => setForm({ fullName: "", email: "", chapterId: "", locale: lang, initialRole: "", unitId: "" }),
  });
  const [running, setBusy] = useState(null);
  // Also while an invitation from before a menu press is still being sent.
  const busy = running ?? (saving ? "create" : null);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState(false);
  const [success, setSuccess] = useState(false);
  const [revocation, setRevocation] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [visibleEnd, setVisibleEnd] = useState(6);
  const [loadFailure, setLoadFailure] = useState(null);
  const [reading, setReading] = useState(false);
  const historyLimit = useRef(INVITATION_HISTORY_FIRST);
  const [expanded, setExpanded] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const [olderLoaded, setOlderLoaded] = useState(false);
  // Only the newest read may set the list, so a late answer to an older read
  // never replaces a newer one.
  const readSeq = useRef(0);
  const sendingUnavailable = api?.sendingUnavailable === true;
  const subtitle = t(sendingUnavailable ? "vp.inviteDemoSub" : advisor ? "advisor.inviteSub" : "vp.inviteSub");
  const ownPage = workspace?.section === (advisor ? "advisor-invite" : "vp-invitations");
  // On the President's overview the card is a summary, the three newest
  // invitations with links to the invitations page, where the form and the
  // full list stay. Without workspace pages there is no such page, so the
  // whole card shows.
  const summary = !advisor && Boolean(workspace) && !ownPage;
  // On its own page the hero already names the
  // page, so the card says what it is for without repeating the title.
  const heading = ownPage
    ? <p className="xus-note vp-invitations__sub">{subtitle}</p>
    : summary ? <SectionTitle sub={t("vp.invitationsSummarySub")}>{t("vp.invitationsSummaryTitle")}</SectionTitle>
      : <SectionTitle sub={subtitle}>{t("admin.inviteTitle")}</SectionTitle>;

  const load = useCallback(async () => {
    if (!api) return;
    const seq = ++readSeq.current;
    setReading(true);
    try {
      const next = await api.load({ limit: historyLimit.current });
      if (seq !== readSeq.current) return;
      setInvitations(next);
      setLoadFailure(null);
      return next;
    } catch (failure) {
      if (seq !== readSeq.current) return;
      setInvitations(null);
      setLoadFailure(isRefusedRead(failure) ? "unavailable" : "retry");
    } finally {
      if (seq === readSeq.current) setReading(false);
    }
  }, [api]);
  useEffect(() => {
    historyLimit.current = INVITATION_HISTORY_FIRST;
    setExpanded(false);
    setOlderFailed(false);
    setOlderLoaded(false);
    setVisibleEnd(6);
    setConfirming(null);
    load();
  }, [load]);
  useKeptAgain("invitation.", () => load());
  // The advisor mode offers a Steward start with one unit of the chapter; the
  // units come from the organization's unit list (list_chapter_units).
  const loadUnits = useCallback(async () => {
    if (!advisor || !api?.listUnits || sendingUnavailable) return;
    setUnits({ phase: "loading", rows: [] });
    try {
      const rows = await api.listUnits();
      setUnits({ phase: "ready", rows: Array.isArray(rows) ? rows : [] });
    } catch {
      setUnits({ phase: "error", rows: [] });
    }
  }, [advisor, api, sendingUnavailable]);
  useEffect(() => { loadUnits(); }, [loadUnits]);
  // A failed older read keeps the list already shown and says so.
  const loadOlder = async () => {
    if (!api) return;
    const seq = ++readSeq.current;
    setReading(true);
    setOlderFailed(false);
    try {
      const next = await api.load({ limit: INVITATION_HISTORY_MAX });
      if (seq !== readSeq.current) return;
      historyLimit.current = INVITATION_HISTORY_MAX;
      setExpanded(true);
      setInvitations(next);
      setLoadFailure(null);
      // Older rows, and actionable rows the first read held past its cap,
      // land throughout the list, so the pager starts again at page one
      // and says so instead of keeping an offset that now repeats or skips rows.
      setVisibleEnd(6);
      setConfirming(null);
      setOlderLoaded(true);
    } catch (failure) {
      if (seq !== readSeq.current) return;
      if (isRefusedRead(failure)) {
        // Access was withdrawn: drop the names, emails and actions, as the
        // ordinary read does.
        setInvitations(null);
        setLoadFailure("unavailable");
      } else setOlderFailed(true);
    } finally {
      if (seq === readSeq.current) setReading(false);
    }
  };

  const chapters = Array.isArray(invitations?.chapters) ? invitations.chapters : [];
  // The chapter whose invitations are listed.
  const chapterId = presidentInvitationChapterId(invitations, form.chapterId);
  // The
  // chapter the draft goes to. The first word fixes the one shown. When that
  // one is gone, nothing is sent until the person chooses again.
  const known = Boolean(invitations) || loadFailure === "unavailable";
  const chapterLost = known && Boolean(form.chapterId) && !chapters.some((chapter) => chapter.id === form.chapterId);
  const needsChapter = form.chapterId === null || (chapterLost && written);
  const draftChapterId = needsChapter ? "" : chapterId ?? "";
  const startingRoles = advisor ? advisorStartingRoles(chapters.find((chapter) => chapter.id === draftChapterId)) : [""];
  const needsRole = form.initialRole === null || Boolean(draftChapterId && form.initialRole && !startingRoles.includes(form.initialRole));
  const startingRole = !needsRole && startingRoles.includes(form.initialRole) ? form.initialRole : "";
  const chapterUnits = units.rows.filter((unit) => unit.chapterId === draftChapterId);
  const unitId = chapterUnits.some((unit) => unit.id === form.unitId) ? form.unitId : "";
  // A later read may list a dropped chapter, role or unit again. Do not
  // restore an old pick behind the user's back when that happens.
  useLayoutEffect(() => {
    const waits = busy === "create" || !known;
    const went = chapterLoss.went(form.chapterId, chapterLost, waits);
    const lostRole = roleLoss.went(form.initialRole, needsRole, waits);
    // The unit list can confirm a loss even if the separate invitation read
    // failed. Check the draft's pair, not the temporarily blank picker.
    const missingUnit = Boolean(form.chapterId && form.unitId && units.phase === "ready"
      && !units.rows.some((unit) => unit.chapterId === form.chapterId && unit.id === form.unitId));
    const lostUnit = unitLoss.went(form.unitId, missingUnit, waits);
    if (waits) return;
    const settled = { ...form };
    // The access chosen was for that chapter: the next one asks for it again.
    if (went && written) Object.assign(settled, { chapterId: null, initialRole: form.initialRole === "" ? "" : null, unitId: "" });
    else if (went || (!written && (form.chapterId === null || form.automaticChapter))) {
      settled.chapterId = "";
      settled.automaticChapter = false;
    } else if (written && form.chapterId === "" && draftChapterId) {
      settled.chapterId = draftChapterId;
      settled.automaticChapter = true;
    } else if (lostRole) Object.assign(settled, { initialRole: null, unitId: "" });
    else if (lostUnit) settled.unitId = "";
    else return;
    setForm((current) => (current === form ? settled : current));
  }, [chapterLoss, roleLoss, unitLoss, busy, known, form, chapterLost, written, draftChapterId, needsRole, units]);
  // Newest first, as the read orders them. Rows the President can resend or
  // revoke come first only where those actions exist (not on the demo).
  const chapterItems = (invitations?.items ?? []).filter((item) => item?.chapterId === chapterId);
  const people = invitationPersonRows(chapterItems);
  const items = sendingUnavailable ? people
    : [...people].sort((a, b) => Number(ACTIONABLE.has(b.status)) - Number(ACTIONABLE.has(a.status)));
  // The polite status line is derived from the list this render shows, never
  // stored: with more than one chapter listed and no read in flight it says
  // which chapter is shown and how many invitations it lists, in the current
  // language; otherwise it is empty. So it speaks when a pick or a settled
  // read changes the list, and cannot state a count or chapter not on screen.
  const shownChapter = chapters.find((chapter) => chapter.id === chapterId);
  const shownChapterName = shownChapter?.name;
  // The Advisor and fixture loaders return the unfiltered page.
  const canLoadOlder = !expanded && (shownChapter?.firstPageFull ?? chapterItems.length >= INVITATION_HISTORY_FIRST);
  const historyAtLimit = expanded && (shownChapter?.historyAtLimit ?? chapterItems.length >= INVITATION_HISTORY_MAX);
  const listStatus = !summary && !reading && chapters.length > 1 && shownChapterName
    ? t(countKey("vp.invitationsChapterShown", items.length), { count: items.length, chapter: shownChapterName })
    : "";
  // Rendered in every state (first read, failed read, loaded) at the same place,
  // so its text changes on an element already in the page and is spoken.
  const statusLine = <SpokenMessage key="vp-invitations-status" id="vp-invitations-status" className="sr-only">{listStatus}</SpokenMessage>;
  const receipt = revocation && revocation.api === api && !sendingUnavailable
    && (!chapterId || revocation.chapterId === chapterId) ? revocation : null;
  const revoked = receipt?.key === "admin.invitationRevoked";
  const retryTime = receipt?.key === "admin.invitationRevokeLimited"
    ? formatGroupMoment(receipt.retryAt, lang, receipt.timeZone) : "";
  const revokeNotice = receipt ? (
    <SpokenMessage urgent={!revoked} className={revoked ? "xus-note xus-note--success" : "xus-note xus-note--error"}>
      {retryTime ? t("admin.invitationRevokeLimitedUntil", { time: retryTime }) : t(receipt.key)}
    </SpokenMessage>
  ) : null;
  // With no chapter to invite into there is no form: say what became of the words.
  const wordsKept = known && chapters.length === 0 && written && !summary && !sendingUnavailable
    ? <p role="alert" className="xus-note xus-note--error">{t("admin.inviteNoChapterLeft")}</p> : null;
  const showLoadFallback = wordsKept || receipt || loadFailure === "retry" || (ownPage && (sendingUnavailable || loadFailure));
  if (api && chapters.length === 0 && showLoadFallback) {
    return (<>
      {statusLine}
      <section id="vp-invitations" className="message-section vp-invitations" aria-label={t(summary ? "vp.invitationsSummaryTitle" : "admin.inviteTitle")}>
        {heading}
        {revokeNotice}
        {wordsKept}
        {/* What became of the last send stays, also when the list cannot be read. */}
        {error && <p role="alert" className="xus-note xus-note--error">{t(error)}</p>}
        {success && <SpokenMessage className="xus-note xus-note--success">{t("admin.invitationAccepted")}</SpokenMessage>}
        {loadFailure && (
          <div className="xus-inline" style={{ marginTop: 12 }}>
            <p role="alert" className="xus-note">{t("admin.invitationsUnavailable")}</p>
            <BusyButton type="button" className="xus-btn" pending={reading} onClick={load}>{t("app.tryAgain")}</BusyButton>
          </div>
        )}
      </section>
    </>);
  }
  if (!api) return null;
  if (chapters.length === 0 && advisor && ownPage && invitations) {
    return (<>
      {statusLine}
      <section id="vp-invitations" className="message-section vp-invitations" aria-label={t("advisor.inviteTitle")}>
        {heading}
        <p className="xus-note">{t("advisor.inviteChapterNone")}</p>
      </section>
    </>);
  }
  if (chapters.length === 0) return <>{statusLine}{null}</>;
  if (summary) {
    const invitationsPath = "/m/vp/invitations";
    const invitationsHref = workspaceHref(invitationsPath);
    // In-app, as the workspace page menu opens pages: no full page load, so
    // the worn hat and the open chapter stay.
    const openInvitations = (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !workspace?.open) return;
      event.preventDefault();
      workspace.open(invitationsPath);
    };
    return (<>
      {statusLine}
      <section id="vp-invitations" className="message-section vp-invitations vp-invitations--summary" aria-label={t("vp.invitationsSummaryTitle")}>
        {heading}
        {people.length === 0 && <p className="xus-note">{t("admin.invitationsEmpty")}</p>}
        {people.slice(0, 3).map((invitation) => {
          const status = invitationDisplayStatus(invitation);
          return (
            <div key={invitation.id} className="xus-row">
              <div className="xus-rowmain">
                <strong className="xus-name">{invitationName(invitation, t)}</strong>
                {invitation.normalizedEmail && <small className="xus-meta">{invitation.normalizedEmail}</small>}
                <span className="xus-chiprow"><Chip tone={statusTone(status)} size="compact" className="xus-chip" data-status={status}>{t(`admin.invitationStatus.${status}`)}</Chip></span>
              </div>
            </div>
          );
        })}
        <div className="xus-btnrow">
          <a className="xus-btn xus-btn--go" href={invitationsHref} onClick={openInvitations}>{t("admin.inviteTitle")}</a>
          <a className="xus-btn" href={invitationsHref} onClick={openInvitations}>{t("vp.invitationsSeeAll")}</a>
        </div>
      </section>
    </>);
  }
  const visibleItems = workspaceListRows(items, visibleEnd, Boolean(workspace));
  const changePage = (end) => { setVisibleEnd(end); setConfirming(null); };
  function pickChapter(nextId) {
    // A pending send still holds the old role. Replacing a lost chapter
    // requires a fresh choice even if the next one offers the same role.
    const offered = advisor ? advisorStartingRoles(chapters.find((chapter) => chapter.id === nextId)) : [""];
    const replacingLost = needsChapter || (form.chapterId && chapterLoss.lost === form.chapterId);
    // Only a deliberate choice supersedes an observed loss. A list refresh
    // must still require confirmation if the pending send fails.
    chapterLoss.restore(null);
    if (replacingLost) {
      roleLoss.restore(null);
      unitLoss.restore(null);
    }
    setForm((current) => ({
      ...current, chapterId: nextId, automaticChapter: false, unitId: "",
      initialRole: current.initialRole === "" || (!replacingLost && offered.includes(current.initialRole)) ? current.initialRole : null,
    }));
    changePage(6);
  }

  function submit(event) {
    return runBusyWrite(busyWriteRef, "invitation", () => submitNow(event), event);
  }

  async function submitNow(event) {
    event.preventDefault();
    if (busy || !draftChapterId || needsRole || sendingUnavailable) return;
    // A Steward start needs one unit of the chapter; say so and keep the form.
    if (startingRole === "steward" && !unitId) { setSuccess(false); setError("advisor.inviteUnitHelp"); return; }
    // Renewing the same chapter changes automaticChapter, not the invitation.
    // Compare raw fields so even edits trimmed from the payload survive.
    const stillSubmitted = (current) => current.fullName === form.fullName && current.email === form.email
      && current.chapterId === form.chapterId && current.initialRole === form.initialRole
      && current.unitId === form.unitId && current.locale === form.locale;
    setBusy("create"); setError(false); setSuccess(false); setRevocation(null);
    try {
      await saveForm(() => api.inviteMember({
        fullName: form.fullName.trim(), email: form.email.trim(), chapterId: draftChapterId,
        initialRole: startingRole || null, locale: form.locale, formerMember: false,
        ...(startingRole === "steward" ? { unitId } : {}),
      }));
      forget((kept) => stillSubmitted(kept.form));
      setForm((current) => stillSubmitted(current) ? { ...current, fullName: "", email: "", initialRole: "", unitId: "" } : current);
      setSuccess(true);
      await load();
    } catch (failure) {
      setError(invitationErrorKey(failure));
    } finally {
      setBusy(null);
    }
  }

  function mutate(kind, invitation) {
    return runBusyWrite(busyWriteRef, "invitation", () => mutateNow(kind, invitation));
  }

  async function mutateNow(kind, invitation) {
    if (busy) return;
    setBusy(`${kind}:${invitation.id}`); setError(false); setSuccess(false); setConfirming(null); setRevocation(null);
    const recordRevocation = (key, retryAt = null) => setRevocation({
      api, id: invitation.id, chapterId: invitation.chapterId, key, retryAt,
      timeZone: invitation.timeZone ?? chapters.find((chapter) => chapter.id === invitation.chapterId)?.timeZone,
    });
    try {
      if (kind === "resend") {
        await api.resendInvitation(invitation.id);
        setSuccess(true);
        await load();
      } else {
        await api.revokeInvitation(invitation.id);
        // Acceptance does not confirm a change; use only the refreshed list.
        const refreshed = await load();
        const wasRevoked = refreshed?.items?.some((item) => item.id === invitation.id && item.status === "revoked");
        recordRevocation(wasRevoked ? "admin.invitationRevoked" : "admin.invitationRevokeUnconfirmed");
      }
    } catch (failure) {
      if (kind === "revoke") recordRevocation(invitationRevokeErrorKey(failure), failure?.retryAt);
      else {
        setError(invitationErrorKey(failure));
        // A failed send has already replaced this row: read the new one.
        void load();
      }
    } finally {
      setBusy(null);
    }
  }

  return (<>
    {statusLine}
    <section id="vp-invitations" className="message-section vp-invitations" aria-label={t(advisor ? "advisor.inviteTitle" : "admin.inviteTitle")}>
      {heading}
      {/* The demo sends no invitations, but the page
          shows the form it is named for, every field off and Send saying why. */}
      <form className={`${PLANE_CARD_CLASS} xus-form`} style={{ padding: 16, marginTop: 12 }} onSubmit={submit}>
        <div className="xus-formgrid">
          <label className="xus-field">{t("admin.inviteName")}
            <input className="xus-input" autoComplete="name" disabled={sendingUnavailable} value={form.fullName} onChange={(event) => setForm((current) => ({ ...current, fullName: event.target.value }))} minLength={2} maxLength={120} required />
          </label>
          <label className="xus-field">{t("admin.inviteEmail")}
            <input className="xus-input" type="email" inputMode="email" autoComplete="email" disabled={sendingUnavailable} value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} maxLength={254} required />
          </label>
          <label className="xus-field">{t("admin.inviteChapter")}
            {chapters.length > 1 || needsChapter ? (
              <select className="xus-input" disabled={sendingUnavailable} required value={draftChapterId} aria-invalid={needsChapter || undefined} aria-describedby={needsChapter ? "invite-chapter-gone" : undefined} onChange={(event) => pickChapter(event.target.value)}>
                {needsChapter && <option value="" disabled>{t("admin.inviteChooseChapter")}</option>}
                {chapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
              </select>
            ) : (
              <input className="xus-input" value={chapters[0].name} disabled />
            )}
          </label>
          {needsChapter && <p role="alert" id="invite-chapter-gone" className="xus-note xus-note--error">{t(advisor ? "advisor.inviteChapterGone" : "admin.inviteChapterGone")}</p>}
          {advisor && <label className="xus-field">{t("admin.inviteRole")}
            <select className="xus-input" aria-describedby="advisor-invite-role-help" disabled={sendingUnavailable || needsChapter} value={needsRole ? "choose" : startingRole} aria-invalid={needsRole || undefined} onChange={(event) => {
              roleLoss.restore(null);
              setForm((current) => ({ ...current, initialRole: event.target.value, unitId: "" }));
            }}>
              {needsRole && <option value="choose" disabled>{t("advisor.inviteChooseRole")}</option>}
              {startingRoles.map((role) => <option key={role || "member"} value={role}>{role ? t(`access.role.${role}`) : t("admin.inviteMemberRole")}</option>)}
            </select>
          </label>}
          {advisor && (needsRole && needsChapter ? <small id="advisor-invite-role-help" className="xus-note">{t("advisor.inviteChooseRoleFirst")}</small>
            : needsRole ? <p role="alert" id="advisor-invite-role-help" className="xus-note xus-note--error">{t("advisor.inviteRoleGone")}</p>
            : <small id="advisor-invite-role-help" className="xus-note">{t(`admin.inviteRoleHelp.${startingRole || "member"}`)}</small>)}
          {advisor && startingRole === "steward" && <label className="xus-field">{t("access.unit")}
            <select className="xus-input" aria-describedby="advisor-invite-unit-help" disabled={sendingUnavailable} required value={unitId} onChange={(event) => {
              unitLoss.restore(null);
              setForm((current) => ({ ...current, unitId: event.target.value }));
            }}>
              <option value="">{t("access.chooseUnit")}</option>
              {chapterUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
            </select>
          </label>}
          {advisor && startingRole === "steward" && <small id="advisor-invite-unit-help" className="xus-note">{t(units.phase === "error" ? "advisor.inviteUnitsError"
            : units.phase === "ready" && chapterUnits.length === 0 ? "advisor.inviteNoUnits" : "advisor.inviteUnitHelp")}</small>}
          {advisor && startingRole === "steward" && units.phase === "error" && <BusyButton type="button" className="xus-btn" onClick={loadUnits}>{t("app.tryAgain")}</BusyButton>}
          <label className="xus-field">{t("admin.inviteLanguage")}
            <select className="xus-input" disabled={sendingUnavailable} value={form.locale} onChange={(event) => setForm((current) => ({ ...current, locale: event.target.value }))}>
              <option value="en">English</option>
              <option value="es">Español</option>
            </select>
          </label>
        </div>
        <p className="xus-note" id="officer-invite-lifetime">{t("admin.inviteSafety")}</p>
        {error && <p role="alert" className="xus-note xus-note--error">{t(error)}</p>}
        {success && <SpokenMessage className="xus-note xus-note--success">{t("admin.invitationAccepted")}</SpokenMessage>}
        <div className="xus-btnrow">
          <BusyButton type="submit" className="xus-btn xus-btn--go" aria-describedby={sendingUnavailable ? undefined : "officer-invite-lifetime"} pending={Boolean(busy)} disabled={sendingUnavailable || needsChapter || needsRole} disabledReason={sendingUnavailable ? t("admin.invitationSendSampleReason") : needsChapter ? t("admin.inviteChooseChapterFirst") : needsRole ? t("advisor.inviteChooseRoleFirst") : null}>{busy === "create" ? t("admin.invitationSending") : t("admin.invitationSend")}</BusyButton>
        </div>
      </form>
      {receipt && !visibleItems.some((invitation) => invitation.id === receipt.id) && revokeNotice}
      {items.length === 0 && !canLoadOlder && !historyAtLimit && <p className="xus-note">{t("admin.invitationsEmpty")}</p>}
      {visibleItems.map((invitation) => {
        const canAct = !sendingUnavailable && ACTIONABLE.has(invitation.status) && invitationHasAddress(invitation);
        const status = invitationDisplayStatus(invitation);
        const line = [invitationStatusLine(invitation, t, { lang, chapter: invitations?.chapter, chapters, chip: true }), chapters.length > 1 ? invitation.chapterName : ""].filter(Boolean).join(" · ");
        return (
          <div key={invitation.id} className="xus-row">
            <div className="xus-rowmain">
              <strong className="xus-name">{invitationName(invitation, t)}</strong>
              {invitation.normalizedEmail && <small className="xus-meta">{invitation.normalizedEmail}</small>}
              {/* The status is a chip; the line gives its dates and chapter. */}
              <span className="xus-chiprow"><Chip tone={statusTone(status)} size="compact" className="xus-chip" data-status={status}>{t(`admin.invitationStatus.${status}`)}</Chip></span>
              {line && <small className="xus-meta">{line}</small>}
              {invitation.earlierInvitations.length > 0 && <>
                {invitationDisplayStatus(invitation.earlierInvitations.at(-1)) === "expired" && <small className="xus-meta">{t("vp.invitationExpiredThenInvited")}</small>}
                <details className="vp-invitations__history">
                  <summary>{t(countKey("vp.invitationEarlier", invitation.earlierInvitations.length), { count: invitation.earlierInvitations.length })}</summary>
                  <ul className="vp-invitations__history-list">
                    {invitation.earlierInvitations.map((earlier) => {
                      const earlierStatus = invitationDisplayStatus(earlier);
                      const zone = earlier.timeZone ?? chapters.find((chapter) => chapter.id === earlier.chapterId)?.timeZone;
                      const date = formatGroupMoment(earlier.createdAt, lang, zone) || earlier.createdLabel;
                      return <li key={earlier.id}>
                        {earlier.normalizedEmail && <small className="xus-meta">{earlier.normalizedEmail}</small>}
                        <span className="xus-chiprow"><Chip tone={statusTone(earlierStatus)} size="compact" className="xus-chip" data-status={earlierStatus}>{t(`admin.invitationStatus.${earlierStatus}`)}</Chip></span>
                        <small className="xus-meta">{date ? t("vp.invitationEarlierDate", { date }) : t("vp.invitationEarlierDateUnavailable")}</small>
                      </li>;
                    })}
                  </ul>
                </details>
              </>}
              {receipt?.id === invitation.id && revokeNotice}
              {invitation.source === "member" && <small className="xus-meta">{invitation.sentByMemberName ? t("admin.invitationSentByMember", { name: invitation.sentByMemberName }) : t("admin.invitationSentByAMember")}</small>}
            </div>
            {canAct && (
              <span className="xus-rowact">
                <BusyButton type="button" className="xus-btn" pending={Boolean(busy)} aria-label={status === "expired" && !busy ? t("admin.invitationSendNewTo", { name: invitationName(invitation, t) }) : undefined} onClick={() => mutate("resend", invitation)}>{t(status === "expired" ? "admin.invitationSendNew" : "admin.invitationResend")}</BusyButton>
                <BusyButton type="button" className="xus-btn" pending={Boolean(busy)} onClick={() => setConfirming(invitation.id)}>{t("admin.invitationRevoke")}</BusyButton>
              </span>
            )}
            {confirming === invitation.id && (
              <div role="group" aria-label={t("admin.invitationRevokeConfirm", { name: invitation.fullName })} className="xus-confirm">
                <p className="xus-note">{t("admin.invitationRevokeConfirm", { name: invitation.fullName })}</p>
                <div className="xus-btnrow">
                  <BusyButton type="button" className="xus-btn xus-btn--danger" pending={Boolean(busy)} onClick={() => mutate("revoke", invitation)}>{t("admin.invitationRevokeYes")}</BusyButton>
                  <BusyButton type="button" className="xus-btn" pending={Boolean(busy)} onClick={() => setConfirming(null)}>{t("admin.cancel")}</BusyButton>
                </div>
              </div>
            )}
          </div>
        );
      })}
      {/* Keyed by the chapter shown: a new chapter remounts the pager, so its page
          status enters with its text and the chapter status above speaks for the
          change; Next and Previous still change it and speak. */}
      <WorkspaceListPager key={chapterId} count={items.length} end={visibleEnd} onChange={changePage}>
        {items.length > visibleEnd && <button type="button" className="xus-btn xus-show-more" onClick={() => changePage(visibleEnd + 6)}>{t("coordinator.showMore", { count: items.length - visibleEnd })}</button>}
      </WorkspaceListPager>
      {canLoadOlder && (
        <BusyButton type="button" className="xus-btn" pending={reading} onClick={loadOlder}>{t("vp.invitationsLoadOlder")}</BusyButton>
      )}
      {olderFailed && <p role="alert" className="xus-note xus-note--error">{t("vp.invitationsOlderFailed")}</p>}
      <SpokenMessage className="sr-only">{olderLoaded ? t("vp.invitationsOlderLoaded") : ""}</SpokenMessage>
      {historyAtLimit && <p className="xus-note">{t("vp.invitationsHistoryLimit")}</p>}
    </section>
  </>);
}
