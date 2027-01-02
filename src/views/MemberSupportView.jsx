import { StewardAway } from "../features/caseNotes/StewardAway.jsx";
import { GroupClockNote, GroupInstantInput, unresolvedTime } from "../components/GroupTimeInput.jsx";
import { minuteInstant } from "../lib/localDateTime.js";
import { prepareBusyWrite, runBusyWrite } from "../lib/busyWrite.js";
import { BusyButton } from "../components/BusyControls.jsx";
import { Button } from "../components/Button.jsx";
import { Pager } from "../components/Pager.jsx";
import { usePagedList } from "../lib/usePagedQueue.js";
import { useRoutedTab, RoutedTabLink, useWorkspace, workspaceHref } from "../components/WorkspacePages.jsx";
import { NewerSavedChoice } from "../components/NewerSavedChoice.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatCalendarDay, formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { CHAPTER_SWITCH_IN_PROGRESS } from "../lib/chapterWriteFence.js";
import { groupEntryZone, useGroupTimeZones, zoneForGroup } from "../lib/groupTimeZones.js";
import { groupTimeZone, zoneDay } from "../lib/zoneTime.js";
import { featureActorIdentityKey } from "../lib/featureActorIdentity.js";
import { useRequestGeneration } from "../lib/useRequestGeneration.js";
import { ONBOARDING_GUIDE_REFRESH_EVENT } from "../lib/onboardingGuide.js";
import { publicContact } from "../lib/publicContact.js";
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePageExplainerAccess } from "../features/pageExplainers/access.js";
import {
  ACCOMMODATION_TYPES,
  EMERGENCY_SCENARIOS,
  HR_CONTACT_DISPOSITIONS,
  MEMBER_SUPPORT_STAFF_HATS,
  MEMBER_SUPPORT_TABS,
  canCloseMentorshipPair,
  canReadMemberSupport,
  asksForOwnHandoffs,
  canInitiateMemberHandoff,
  canOpenMemberHandoffs,
  handoffListRefused,
  handoffPeopleChanged,
  classifyEmergencyResolveError,
  needsAlertReview,
  alertPairKey,
  attemptOf,
  sameAttempt,
  holdsTypedWork,
  classifyMemberSupportError,
  createMemberSupportAdapter,
  normalizeMemberSupportActor,
  stewardsNotifiedCount,
  supportCopyAction,
  supportCopyPdf,
} from "../features/memberSupport/index.js";
import { alertFailureKind } from "../features/memberSupport/alertFailure.js";
import { hrDirectoryValues, readHrDirectory } from "../features/memberSupport/hrDirectory.js";
import { changedFields, checkBeforeSave, enterField, isServerRefusal, newerFields, rememberSent, savedEdit, sentFor, startEdit, storedToName } from "../lib/sharedFormEdit.js";
import { sharedEditText } from "../lib/i18n/sharedFormEdit.js";
import { isMemberSupportRefusal, refusedSince, stewardAlertAccess, workspaceRevision } from "../features/memberSupport/stewardAlertAccess.js";
import { readStewardAlertWords } from "../features/memberSupport/stewardAlertWords.js";
import { openOnboardingSteps } from "../features/memberSupport/onboardingOversight.js";
import { MemberGuidePreview, OnboardingChapterProgress, OnboardingProgressPeople, OnboardingProgressSummary, OnboardingRowFollowUp, OnboardingSetupSection, SkipStepForm } from "../features/memberSupport/OnboardingAdminSide.jsx";
import { nextStepPosition } from "../features/onboardingGuideEngine/adminSide.js";
import "../features/memberSupport/member-support.css";
import { Icon } from "../alt/icons.jsx";
import { HelpCrumbs } from "../alt/help/HelpParts.jsx";
import { HelpMatcher } from "../alt/help/HelpMatcher.jsx";
import "../lib/i18n/features/altHelpPagesStrings.js";
import "../lib/i18n/features/onboardingAdminStrings.js";
import { FlowValue } from "../components/FlowValue.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "./fern-help-workspaces.css";
// Each
// item's status is a toned chip (ok, due, danger, info), not one grey badge.
import { Chip } from "../components/Chip.jsx";
import { statusTone } from "../lib/statusTone.js";
import { duringTypedTextWrite, useStepUpText } from "../lib/stepUpText.js";
import { useKeptForm, useKeptGone, useKeptNames, useKeptWaiting } from "../lib/keptDrafts.jsx";
import { useKeptSend } from "../lib/keptSend.js";
import { isSignInRefusal, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { isStepUpRequired } from "../lib/sessionRestriction.js";

// The rights guide's own words on retaliation, opened by
// qaRetaliationGuideOpener; null where the member's rights guide has no such
// guide (outside the United States), and then nothing shows.
const RetaliationGuideContext = createContext(null);

// Who can read support records, from the server's access facts.
// A member also gets the retaliation guide link under that line,
// under the guide's "not legal advice" line, as Member questions, Voting and
// Collective actions show it.
function SupportAccessNotice({ model }) {
  const { t } = useLang();
  const openRetaliationGuide = useContext(RetaliationGuideContext);
  const mode = model.supportAccess?.mode;
  const key = mode === "totals" ? "supportAccessTotals" : mode === "steward" ? "supportAccessSteward"
    : model.supportAccess?.hasCoveringSteward === false ? "supportAccessNoSteward" : "supportAccessMember";
  const note = <p className="member-support-note">{t(`altHelpPages.${key}`)}</p>;
  if (mode === "totals" || mode === "steward" || typeof openRetaliationGuide !== "function") return note;
  return <>
    {note}
    <p className="member-support-note">{t("qaProtection.notLegalAdvice")}</p>
    <p className="member-support-note" data-member-support-retaliation-guide=""><a href="/m/rights" onClick={(event) => { event.preventDefault(); openRetaliationGuide(); }}>{t("qaProtection.retaliationLink")}</a></p>
  </>;
}

function SupportTotalsPanel({ model, title, metric }) {
  const { t } = useLang();
  const value = model.supportSummary?.[metric];
  return <section className="member-support-panel" aria-label={title}>
    <h2>{title}</h2>
    <SupportAccessNotice model={model} />
    {metric && <><p><strong>{value == null ? t("altHelpPages.supportTotalHidden") : value}</strong> · {t("altHelpPages.supportTotalRecords")}</p>
      {value == null && <p className="member-support-muted">{t("altHelpPages.supportTotalFloor", { floor: model.supportSummary?.floor || 25 })}</p>}</>}
  </section>;
}

function inlineTerm(value) {
  const firstWord = value.replace(/ .*/, "");
  return firstWord.length > 1 && firstWord === firstWord.toUpperCase()
    ? value
    : value.charAt(0).toLowerCase() + value.slice(1);
}

// A value with no catalogue label reads as the translated "Not
// listed", never as the stored value with its underscores swapped for spaces.
function machineLabel(map, value, unlisted) {
  return map?.[value] || unlisted;
}

function scenarioCopy(copy, item) {
  return copy.rights.scenarios[item.id] || item;
}

// Local bilingual copy for the shared desk chrome, the five member-support
// panels, and the focused handoffs page.
const COPY = {
  en: {
    eyebrow: "Worker support",
    workspaceAria: "Worker support workspace",
    title: "Rights, requests, and development",
    description: "Use one protected workspace for urgent guidance, accommodation intake, HR outreach, onboarding, and mentorship.",
    staffScope: "{hat} workspace",
    hats: { steward: "Committee", coordinator: "Campaign lead", advisor: "Advisor", admin: "Admin", vp: "Campaign chair" },
    memberScope: "my records",
    unlisted: "Not listed",
    tabs: { rights: "Emergency rights", accommodations: "Accommodations", hr: "HR contact", onboarding: "Onboarding", mentorship: "Mentorship", handoffs: "Handoffs" },
    loading: "Loading worker support…",
    states: {
      signIn: ["Sign in again", "Sign in again to open worker support."],
      stepUp: ["Sign in again", "Use your password to open worker support."],
      empty: ["Organization setup is still empty", "These programs become available after an Admin creates the first organization and turns on participation."],
      mfa_required: ["Two-step sign-in required", "Your current sign-in hasn't passed two-step verification. Sign in again and enter your two-step code, then come back. Your two-step setup is in Settings."],
      unauthorized: ["Worker support isn't open to this role", "Go back to Worker, or choose a staff role this account actually has. Ask an Admin if a role you need is missing."],
      unavailable: ["Worker support isn't available right now", "Try again later. If it keeps failing, ask an administrator."],
      error: ["Worker support could not be loaded", "Try again. No protected record was changed. If it keeps failing, ask an administrator."],
    },
    stateActions: { signInAgain: "Sign in again", twoStepSettings: "Two-step settings", backToMember: "Back to Worker", writeSupport: "Write to support" },
    retry: "Try again",
    saveFailed: "That change could not be saved.",
    invalidInput: "Some details were not accepted. Check the form and try again.",
    handoffs: {
      title: "Committee handoffs",
      pending: "{count} pending",
      intro: "The new committee member takes over only after they confirm the handoff. Completed handoffs stay in history.",
      oversightOnly: "Your role can review handoff history. A committee member, campaign lead, Admin or campaign chair starts a handoff.",
      searchMembers: "Search workers",
      search: "Search",
      searchMembersAria: "Search workers for handoff",
      searchStewards: "Search receiving committee members",
      searchStewardsAria: "Search receiving committee members",
      searchMinimum: "Type at least {count} characters to search.",
      memberSearchFailed: "Worker search could not be completed.",
      stewardSearchFailed: "Committee member search could not be completed.",
      loadFailed: "Handoff history could not be loaded.",
      olderFailed: "Older handoffs could not be loaded.",
      member: "Worker",
      steward: "Receiving committee member",
      note: "Handoff note",
      noteHint: "Include only the context the receiving committee member needs.",
      chooseMember: "Choose from search results",
      chooseMemberAndSteward: "Choose a worker and a receiving committee member to send the handoff.",
      receivedOnly: "Handoffs sent to you appear here. A Campaign lead, Admin or campaign chair starts a handoff.",
      peopleChanged: "That worker or committee member can no longer be part of this handoff. Search again and choose who should receive it.",
      send: "Send handoff",
      sent: "Handoff sent for acknowledgement.",
      status: "Status",
      historyTitle: "Handoff history",
      statuses: { "": "All", pending: "Pending", acknowledged: "Acknowledged", declined: "Declined", cancelled: "Cancelled" },
      directions: { incoming: "Incoming", outgoing: "Outgoing", overseen: "Overseen" },
      noHistory: ["No handoff history", "Incoming, outgoing, and overseen handoffs will appear here."],
      dateUnavailable: "Date unavailable",
      acknowledge: "Acknowledge",
      acknowledged: "Handoff acknowledged and relationship updated.",
      decline: "Decline",
      declined: "Handoff declined.",
      cancel: "Cancel",
      cancelConfirm: "Cancel the pending handoff for {name}?",
      cancelled: "Handoff cancelled.",
      loadOlder: "Load older handoffs",
    },
    rights: {
      eyebrow: "Time-sensitive guidance",
      intro: "Use this checklist during an urgent situation at work, such as a surprise disciplinary meeting or unsafe work.",
      notStarted: "Not started",
      scenarioAria: "Emergency scenario",
      alertsTitle: "Open committee member alerts",
      noAlerts: ["No open alerts", "Worker alerts that need a response will appear here."],
      alertGone: ["The alert you opened is no longer open.", "The alert you opened is no longer open. This worker is still waiting.", "The alert you opened is no longer open. These workers are still waiting."],
      stepsSaved: "{completed} of {total} checklist steps saved.",
      resolveAlert: "Resolve alert",
      alertResolved: "Alert for {name} resolved.",
      step: "Step {n}",
      notes: "Private incident notes",
      notesHint: "Only include what an authorized committee member needs to respond.",
      save: "Save progress",
      saved: "Checklist progress saved.",
      alertSteward: "Alert a committee member now",
      stewardAlerted: "Committee member alerted",
      urgentSent: "Urgent committee member alert sent.",
      rateLimited: "Committee member alerts are limited to five an hour, and five were sent in the last hour. You can alert a committee member again by {time}.",
      markResolved: "Mark alert resolved",
      emergencyResolved: "Emergency alert resolved.",
      resolveErrors: {
        changed: "The alert changed. Review the latest alert before resolving it.",
        update_required: "Update the app or reload the website before resolving this alert.",
        unconfirmed: "We couldn’t confirm that this alert was resolved. Review the latest alert before trying again.",
        unavailable: "Resolving alerts is unavailable right now. Try again later.",
        review_send: "Check your latest alert. An earlier send does not confirm that these changes were saved.",
        already_resolved: "This emergency alert has already been resolved.",
        mfa_required: "Two-step verification is required on this session to resolve an emergency alert.",
        steward_required: "Only an active committee member covering this worker in this campaign can resolve this emergency alert.",
        not_in_coverage: "This open alert is no longer in your committee member coverage for this campaign, or it was already closed.",
        not_open: "This checklist does not have an open emergency alert.",
      },
      // The chip is the steward ALERT's state, not the checklist's;
      // a bare "resolved" over an unchecked step read as a finished list.
      statuses: { draft: "Saved, no alert sent", alerted: "Committee member alerted", unreached: "No committee member notified", resolved: "Alert resolved" },
      statusOn: "{status} · {date}",
      // An alert that reached nobody says so at once, with what to do.
      unreached: {
        title: "No committee member could be notified.",
        saved: "Your checklist and notes are saved, but nobody was told about this alert.",
        administrator: "Your campaign Admin can name a committee member.",
      },
      scenarios: {
        disciplinary_meeting: {
          label: "Disciplinary meeting",
          summary: "Ask whether it could lead to discipline, ask for a coworker to be present, and keep a record while you reach the committee.",
          steps: [
            "Ask whether the meeting could lead to discipline.",
            "Ask for a coworker to be present. The employer may say no, but asking is still worth it.",
            "Stay calm. Don't guess or speculate, don't sign anything you disagree with, and ask for a copy of anything you are given or asked to sign.",
            "Right after, write down the time, place, people, and documents, and tell a committee member or organizer.",
          ],
        },
        pre_discipline_response: {
          label: "Pre-discipline response",
          summary: "Use the response window to understand the charges, gather records, and prepare a supported answer.",
          steps: [
            "Request the allegations and supporting material in writing.",
            "Confirm the response deadline.",
            "Contact a committee member before submitting a response.",
            "Keep a copy of everything submitted.",
          ],
        },
        unsafe_work: {
          label: "Unsafe work",
          summary: "Address immediate danger first, then preserve facts and use the appropriate safety channel.",
          steps: [
            "Move away from immediate danger when you can do so safely.",
            "Notify the appropriate emergency or workplace safety contact.",
            "Document the condition without exposing protected worker information.",
            "Contact a committee member for follow-through.",
          ],
        },
      },
    },
    accommodations: {
      eyebrow: "Ask for a change at work",
      title: "Accommodation requests",
      openCount: "{count} open",
      requestType: "Request type",
      description: "What change or support are you requesting?",
      descriptionHint: "Do not add medical records or a diagnosis unless the process explicitly requires it.",
      submit: "Submit request",
      submitted: "Accommodation request submitted.",
      empty: ["No requests yet", "After you send a request, you can check its status here."],
      typeUnavailable: "Unavailable",
      dateUnavailable: "date unavailable",
      staffUpdate: "Staff update:",
      withdraw: "Withdraw request",
      withdrawn: "Request withdrawn.",
      statusFor: "Status for {name}",
      staffNoteFor: "Staff note for {name}",
      update: "Update",
      statusUpdated: "Request status updated.",
      types: { schedule: "Schedule", equipment: "Equipment", workspace: "Workspace", leave: "Leave", communication: "Communication", remote_work: "Remote work", other: "Other" },
      statuses: { submitted: "Submitted", under_review: "Under review", approved: "Approved by the employer", denied: "Denied by the employer", withdrawn: "Withdrawn" },
      employerNote: "Your committee member records where each request stands with your employer. Your employer decides it.",
      reason: "Reason:",
      reasonFor: "Reason for {name} (the worker reads this)",
      denialReasonHint: "A denial needs a written reason. The worker reads it on the request.",
      denialReasonMissing: "Write the reason before you save a denial.",
      listTitle: "Requests",
      status: "Status",
      allStatuses: "All",
      editUpdate: "Update status",
      editUpdateFor: "Update status for {name}",
      cancelEdit: "Cancel",
      pages: "Accommodation request pages",
      // The History fold.
      history: "History",
      historyCount: "History ({count})",
      historyFor: "{label}, {name}'s request",
      historyLoading: "Loading the history…",
      historyFailed: "The history could not be loaded.",
      historyRetry: "Try again",
      historyEmpty: "No change is recorded yet. Changes made before December 11, 2026 were not kept.",
      historyTo: "to",
      recordedBy: { member: "Recorded by the worker", steward: "Recorded by a committee member", coordinator: "Recorded by a campaign lead", advisor: "Recorded by an Advisor", admin: "Recorded by an Admin", vp: "Recorded by the campaign chair" },
      // Only while the database names no change (before is applied).
      reasonGiven: "Reason given",
      // An earlier change's reason, opened when the fold opens.
      reasonOpening: "Opening the reason…",
      reasonRefused: "You don't have access to this reason.",
      reasonUnavailable: "This reason can't be opened right now.",
      reasonRetry: "Try again to open this reason",
    },
    hr: {
      eyebrow: "Keep track of your conversations",
      title: "HR contact",
      directoryName: "Human Resources",
      call: "Call",
      email: "Email",
      hours: "Hours:",
      emptyDirectory: ["HR directory is not configured", "An Admin can add this organization’s HR contact details."],
      recordContact: "Record contact",
      member: "Worker",
      chooseMember: "Choose a worker",
      channel: "Channel",
      purpose: "Purpose",
      disposition: "Outcome",
      when: "When",
      followUpDate: "Follow-up date",
      followUpRequired: "Enter a date when you choose “Follow-up due”.",
      note: "Note",
      saveContact: "Save contact",
      contactSaved: "HR contact recorded.",
      configureDirectory: "Configure HR directory",
      notes: "Notes",
      saveDirectory: "Save directory",
      directorySaved: "HR directory saved.",
      directoryEnabled: "Show this HR directory to workers",
      directoryEnabledHelp: "A hidden directory is not shown to workers. Its details stay in this form. To show it again, save with this box checked.",
      directoryUnchanged: "There was nothing to save. The HR directory already has these details.",
      directoryChanged: "The HR directory was not saved, because someone else changed it first. Check the form and save again.",
      directoryUnchecked: "We couldn't check the details saved now, so the HR directory wasn't saved. Try again.",
      directoryClash: "Someone else changed “{field}” while you had this form open. It is now “{now}”. What you entered is still here and is not saved. If you save it, it replaces theirs.",
      directoryClashBlank: "Someone else changed “{field}” while you had this form open. It is now blank. What you entered is still here and is not saved. If you save it, it replaces theirs.",
      directoryClashOn: "Someone else checked “{field}” while you had this form open. Your choice is still here and is not saved. If you save it, it replaces theirs.",
      directoryClashOff: "Someone else unchecked “{field}” while you had this form open. Your choice is still here and is not saved. If you save it, it replaces theirs.",
      directoryChangedAway: "The HR directory was not saved, because someone else changed it first. Open it again to make your change.",
      directorySwitching: "You're switching campaigns, so the HR directory wasn't saved. Save again when the switch is done. If it doesn't finish, reload the page.",
      directoryLoading: "Loading the HR directory…",
      directoryLoadFailed: "The HR directory is hidden, and its details couldn't be loaded. Try again to change it.",
      directoryOtherUnion: "Your account has another union open now, so the HR directory was not saved. Open this union again, then save again.",
      directoryNoRow: "We couldn't read the saved HR directory, so nothing was saved. Your sign-in, your role or the union open on your account may have changed. Check them, then save again.",
      directoryNoRowOpen: "We couldn't read the hidden HR directory. Your sign-in, your role or the union open on your account may have changed. Check them, then try again.",
      directoryKept: "Someone else changed {fields} while you had this form open. Those changes were kept.",
      fieldName: "“{field}”",
      emptyHistory: ["No HR contact history", "When you record a contact, it appears here."],
      dateUnavailable: "date unavailable",
      followUp: "Follow up {date}",
      fields: { name: "Name", title: "Title", department: "Department", email: "Email", phone: "Phone", hours: "Hours" },
      channels: { email: "Email", phone: "Phone", meeting: "Meeting", letter: "Letter", portal: "Portal", other: "Other" },
      dispositions: { planned: "Planned", attempted: "Attempted", reached: "Reached", follow_up_due: "Follow-up due", resolved: "Resolved" },
    },
    onboarding: {
      eyebrow: "Getting started",
      title: "New-worker onboarding",
      notAssigned: "Not assigned",
      statusUnavailable: "Unavailable",
      // Owner
      // decision October 8, 2026 (11:28 AM ET). Content only: shown while the
      // organization has no active step of its own, never stored, never a plan.
      defaultProgram: {
        title: "Getting started",
        note: "Your {chapter} has no onboarding steps turned on right now, so here is where most new workers start. When your {chapter} turns on its own steps, they replace this list.",
        steps: [
          ["Welcome", "Union Ground is where you find your organizing rights, your committee contact and your {chapter}’s news.", "/m"],
          ["Finish your profile", "Open your profile (Settings on the web, Account in the app) and check that your name is right. Then check your {chapter} (in Settings on the web, at the top of Home in the app), so your committee knows who you are.", "/m/settings"],
          ["Meet your committee contact", "Use Find my committee contact on Home to see who to reach. Send them a short hello in Messages so you know who to ask.", "/m"],
          ["Read the organizing guide", "Open Organizing rights and start with the first lesson.", "/m/rights"],
        ],
        staffNote: "Until you add an active step, workers see the Union Ground starting list (welcome, finish your profile, meet your committee contact, read the organizing guide). Your first active step replaces it. Worker plans start only from your own steps.",
      },
      startPlan: "Start my onboarding plan",
      started: "Onboarding plan started.",
      completeStep: "Complete “{title}”",
      stepCompleted: "Onboarding step completed.",
      manage: "Manage onboarding",
      stepTitle: "Step title",
      position: "Position",
      description: "Description",
      addStep: "Add step",
      stepSaved: "Onboarding step saved.",
      programSteps: "Program steps",
      stepActive: "active",
      stepInactive: "turned off",
      activateStep: "Turn on",
      deactivateStep: "Turn off",
      activateStepName: "Turn on step {title}",
      deactivateStepName: "Turn off step {title}",
      stepActivated: "Onboarding step turned on.",
      stepDeactivated: "Onboarding step turned off.",
      startMemberPlan: "Start selected worker plan",
      memberToStart: "Worker to start",
      chooseMember: "Choose a worker",
      memberStarted: "Worker onboarding plan started.",
      noStartableMembers: "Every worker in the directory already has an onboarding plan.",
      stepsComplete: "{completed} of {total} steps complete",
      statuses: { not_started: "Not started", in_progress: "In progress", completed: "Completed", draft: "Draft", active: "Active" },
      oversightTitle: "Worker progress",
      stalled: "Stalled",
      stalledDetail: "Under {percent}% complete more than {days} days after onboarding was assigned",
      autoEnrolled: "Enrolled automatically",
      progress: "{completed} of {total} steps ({percent}%)",
      stepFor: "Step for {name}",
      chooseStep: "Choose a step",
      chooseStepFirst: "Choose a step to continue.",
      startNeedsActiveStep: "Turn on at least one step before you start a worker's plan.",
      markComplete: "Mark complete",
      skipStep: "Skip step",
      resetProgress: "Reset progress",
      resetConfirm: "Reset all onboarding progress for {name}? This cannot be undone.",
      stepMarkedComplete: "Step marked complete.",
      stepSkipped: "Step skipped.",
      progressReset: "Onboarding progress reset.",
      overridesOff: "You can see each worker’s progress. Staff edits are off in Feature switches & limits.",
      rosterTruncated: "Showing {shown} of {total} workers.",
    },
    mentorship: {
      eyebrow: "Pairing and outcomes",
      title: "Mentorship",
      activeCount: "{count} active",
      createPairing: "Create a pairing",
      mentor: "Mentor",
      mentee: "Mentee",
      choose: "Choose",
      startDate: "Start date",
      create: "Create pairing",
      created: "Mentorship pair created.",
      empty: ["No mentorship pair yet", "Staff can create a formal pairing without exposing it outside its participants and authorized team."],
      started: "Started {date}",
      dateUnavailable: "date unavailable",
      outcome: "Outcome:",
      goals: "Goals",
      noGoals: "No goals yet.",
      goalUpdated: "Mentorship goal updated.",
      newGoal: "New goal for {name}",
      addGoal: "Add goal",
      goalSaved: "Mentorship goal saved.",
      notes: "Notes",
      newNote: "New note for {name}",
      addNote: "Add note",
      noteSaved: "Mentorship note saved.",
      closePairing: "Close pairing",
      statusUpdated: "Mentorship status updated.",
      statusFor: "New status for {name}",
      outcomeFor: "Outcome for {name}",
      statuses: { active: "Active", completed: "Completed", cancelled: "Cancelled" },
    },
  },
  es: {
    eyebrow: "Apoyo a trabajadores",
    workspaceAria: "Espacio de apoyo a trabajadores",
    title: "Derechos, solicitudes y desarrollo",
    description: "Usa un espacio protegido para orientación urgente, solicitudes de adaptación, contacto con RR. HH., incorporación y mentoría.",
    staffScope: "espacio de {hat}",
    hats: { steward: "comité", coordinator: "líder de campaña", advisor: "asesoría", admin: "Administrador/a", vp: "presidencia de campaña" },
    memberScope: "mis registros",
    unlisted: "Sin especificar",
    tabs: { rights: "Derechos de emergencia", accommodations: "Adaptaciones", hr: "Contacto de RR. HH.", onboarding: "Incorporación", mentorship: "Mentoría", handoffs: "Traspasos" },
    loading: "Cargando apoyo a trabajadores…",
    states: {
      signIn: ["Inicia sesión de nuevo", "Vuelve a iniciar sesión para abrir Apoyo para trabajadores."],
      stepUp: ["Inicia sesión de nuevo", "Usa tu contraseña para abrir Apoyo para trabajadores."],
      empty: ["La organización aún está vacía", "Estos programas estarán disponibles cuando un/a Administrador/a cree la primera organización y active la participación."],
      mfa_required: ["Se requiere verificación en dos pasos", "Tu sesión actual no ha pasado la verificación en dos pasos. Inicia sesión de nuevo e introduce tu código de dos pasos; luego vuelve. Tu configuración de dos pasos está en Ajustes."],
      unauthorized: ["El apoyo a trabajadores no está abierto para este rol", "Vuelve a Trabajador/a o elige un rol de personal que esta cuenta realmente tenga. Si te falta un rol, pídeselo a una administración."],
      unavailable: ["El apoyo a trabajadores no está disponible ahora mismo", "Inténtalo más tarde. Si sigue fallando, pídele ayuda a una administración."],
      error: ["No se pudo cargar el apoyo a trabajadores", "Inténtalo de nuevo. Ningún registro protegido se modificó. Si sigue fallando, pídele ayuda a una administración."],
    },
    stateActions: { signInAgain: "Iniciar sesión de nuevo", twoStepSettings: "Configuración de dos pasos", backToMember: "Volver a Trabajador/a", writeSupport: "Escribir a soporte" },
    retry: "Intentar de nuevo",
    saveFailed: "No se pudo guardar ese cambio.",
    invalidInput: "Algunos datos no fueron aceptados. Revisa el formulario y vuelve a intentarlo.",
    handoffs: {
      title: "Traspasos del comité",
      pending: "{count} pendientes",
      intro: "El nuevo miembro del comité se hace cargo solo después de confirmar el traspaso. Los traspasos completados quedan en el historial.",
      oversightOnly: "Tu función puede revisar el historial de traspasos. Un traspaso lo inicia un miembro del comité, un líder de campaña, un/a Administrador/a o la presidencia de campaña.",
      searchMembers: "Buscar trabajadores",
      search: "Buscar",
      searchMembersAria: "Buscar trabajadores para el traspaso",
      searchStewards: "Buscar al miembro del comité que recibe",
      searchStewardsAria: "Buscar al miembro del comité que recibe",
      searchMinimum: "Escribe al menos {count} caracteres para buscar.",
      memberSearchFailed: "No se pudo completar la búsqueda de trabajadores.",
      stewardSearchFailed: "No se pudo completar la búsqueda de miembros del comité.",
      loadFailed: "No se pudo cargar el historial de traspasos.",
      olderFailed: "No se pudieron cargar traspasos anteriores.",
      member: "Trabajador/a",
      steward: "Miembro del comité que recibe",
      note: "Nota de traspaso",
      noteHint: "Incluye solo el contexto que necesita el miembro del comité que recibe al trabajador.",
      chooseMember: "Elige de los resultados de búsqueda",
      chooseMemberAndSteward: "Elige a un trabajador y al miembro del comité que lo recibirá para enviar el traspaso.",
      receivedOnly: "Aquí aparecen los traspasos que recibes. Los inicia un líder de campaña, un/a Administrador/a o la presidencia de campaña.",
      peopleChanged: "Ese trabajador o miembro del comité ya no puede formar parte de este traspaso. Busca de nuevo y elige quién debe recibirlo.",
      send: "Enviar traspaso",
      sent: "Traspaso enviado para confirmación.",
      status: "Estado",
      historyTitle: "Historial de traspasos",
      statuses: { "": "Todos", pending: "Pendiente", acknowledged: "Confirmado", declined: "Rechazado", cancelled: "Cancelado" },
      directions: { incoming: "Entrante", outgoing: "Saliente", overseen: "Supervisado" },
      noHistory: ["Sin historial de traspasos", "Los traspasos entrantes, salientes y supervisados aparecerán aquí."],
      dateUnavailable: "Fecha no disponible",
      acknowledge: "Confirmar",
      acknowledged: "Traspaso confirmado y relación actualizada.",
      decline: "Rechazar",
      declined: "Traspaso rechazado.",
      cancel: "Cancelar",
      cancelConfirm: "¿Cancelar el traspaso pendiente de {name}?",
      cancelled: "Traspaso cancelado.",
      loadOlder: "Cargar traspasos anteriores",
    },
    rights: {
      eyebrow: "Orientación urgente",
      intro: "Usa esta lista durante una situación urgente en el trabajo, como una reunión disciplinaria inesperada o una tarea insegura.",
      notStarted: "No iniciado",
      scenarioAria: "Escenario de emergencia",
      alertsTitle: "Alertas abiertas de miembro del comité",
      noAlerts: ["Sin alertas abiertas", "Las alertas de trabajadores que necesitan respuesta aparecerán aquí."],
      alertGone: ["La alerta que abriste ya no está abierta.", "La alerta que abriste ya no está abierta. Este trabajador sigue esperando.", "La alerta que abriste ya no está abierta. Estos trabajadores siguen esperando."],
      stepsSaved: "{completed} de {total} pasos de la lista guardados.",
      resolveAlert: "Resolver alerta",
      alertResolved: "Alerta de {name} resuelta.",
      step: "Paso {n}",
      notes: "Notas privadas del incidente",
      notesHint: "Incluye solo lo que necesita para responder un miembro del comité autorizado.",
      save: "Guardar progreso",
      saved: "Progreso de la lista guardado.",
      alertSteward: "Alertar a un miembro del comité ahora",
      stewardAlerted: "Alerta enviada a un miembro del comité",
      urgentSent: "Alerta urgente enviada a un miembro del comité.",
      rateLimited: "Las alertas al comité tienen un límite de cinco por hora y ya se enviaron cinco en la última hora. Podrás volver a alertar a un miembro del comité a más tardar el {time}.",
      markResolved: "Marcar alerta como resuelta",
      emergencyResolved: "Alerta de emergencia resuelta.",
      resolveErrors: {
        changed: "La alerta cambió. Revisa la alerta más reciente antes de marcarla como resuelta.",
        update_required: "Actualiza la aplicación o vuelve a cargar el sitio web antes de resolver esta alerta.",
        unconfirmed: "No pudimos confirmar que se resolvió esta alerta. Revisa la alerta más reciente antes de volver a intentarlo.",
        unavailable: "No se pueden resolver alertas en este momento. Vuelve a intentarlo más tarde.",
        review_send: "Revisa tu alerta más reciente. Un envío anterior no confirma que se guardaron estos cambios.",
        already_resolved: "Esta alerta de emergencia ya fue resuelta.",
        mfa_required: "Se requiere la verificación en dos pasos en esta sesión para resolver una alerta de emergencia.",
        steward_required: "Solo un miembro del comité activo que cubra a este trabajador en esta campaña puede resolver esta alerta de emergencia.",
        not_in_coverage: "Esta alerta abierta ya no está en tu cobertura de miembro del comité en esta campaña, o ya se cerró.",
        not_open: "Esta lista no tiene una alerta de emergencia abierta.",
      },
      statuses: { draft: "Guardado, sin alerta", alerted: "Miembro del comité alertado", unreached: "Sin aviso a un miembro del comité", resolved: "Alerta resuelta" },
      statusOn: "{status} · {date}",
      unreached: {
        title: "No se pudo avisar a nadie con el rol de miembro del comité.",
        saved: "Tu lista y tus notas están guardadas, pero nadie recibió esta alerta.",
        administrator: "Tu Administrador/a de campaña puede nombrar a alguien como miembro del comité.",
      },
      scenarios: {
        disciplinary_meeting: {
          label: "Reunión disciplinaria",
          summary: "Pregunta si podría llevar a una medida disciplinaria, pide que esté presente un compañero o compañera de trabajo y lleva un registro mientras contactas al comité.",
          steps: [
            "Pregunta si la reunión podría llevar a una medida disciplinaria.",
            "Pide que esté presente un compañero o compañera de trabajo. El empleador puede negarse, pero vale la pena pedirlo.",
            "Mantén la calma. No adivines ni especules, no firmes nada con lo que no estés de acuerdo y pide una copia de todo lo que te entreguen o te pidan firmar.",
            "Justo después, anota la hora, el lugar, las personas y los documentos, y cuéntaselo a un miembro del comité o a un organizador.",
          ],
        },
        pre_discipline_response: {
          label: "Respuesta previa a la disciplina",
          summary: "Usa el plazo de respuesta para entender los cargos, reunir registros y preparar una respuesta con apoyo.",
          steps: [
            "Solicita por escrito las acusaciones y el material de respaldo.",
            "Confirma la fecha límite de respuesta.",
            "Contacta a un miembro del comité antes de enviar una respuesta.",
            "Conserva una copia de todo lo enviado.",
          ],
        },
        unsafe_work: {
          label: "Trabajo inseguro",
          summary: "Atiende primero el peligro inmediato, luego conserva los hechos y usa el canal de seguridad apropiado.",
          steps: [
            "Aléjate del peligro inmediato cuando puedas hacerlo de forma segura.",
            "Notifica al contacto de emergencia o de seguridad del trabajo apropiado.",
            "Documenta la condición sin exponer información protegida del trabajador/a.",
            "Contacta a un miembro del comité para el seguimiento.",
          ],
        },
      },
    },
    accommodations: {
      eyebrow: "Pide un cambio en el trabajo",
      title: "Solicitudes de adaptación",
      openCount: "{count} abiertas",
      requestType: "Tipo de solicitud",
      description: "¿Qué cambio o apoyo solicitas?",
      descriptionHint: "No agregues historiales médicos ni un diagnóstico a menos que el proceso lo exija.",
      submit: "Enviar solicitud",
      submitted: "Solicitud de adaptación enviada.",
      empty: ["Aún no hay solicitudes", "Después de enviar una solicitud, puedes consultar su estado aquí."],
      typeUnavailable: "No disponible",
      dateUnavailable: "fecha no disponible",
      staffUpdate: "Actualización del personal:",
      withdraw: "Retirar solicitud",
      withdrawn: "Solicitud retirada.",
      statusFor: "Estado de {name}",
      staffNoteFor: "Nota del personal para {name}",
      update: "Actualizar",
      statusUpdated: "Estado de la solicitud actualizado.",
      types: { schedule: "Horario", equipment: "Equipo", workspace: "Espacio de trabajo", leave: "Permiso", communication: "Comunicación", remote_work: "Trabajo remoto", other: "Otro" },
      statuses: { submitted: "Enviada", under_review: "En revisión", approved: "Aprobada por el empleador", denied: "Denegada por el empleador", withdrawn: "Retirada" },
      employerNote: "Tu miembro del comité registra en qué punto está cada solicitud con tu empleador. Tu empleador la decide.",
      reason: "Motivo:",
      reasonFor: "Motivo para {name} (el trabajador lo lee)",
      denialReasonHint: "Una denegación necesita un motivo escrito. El trabajador lo lee en la solicitud.",
      denialReasonMissing: "Escribe el motivo antes de guardar una denegación.",
      listTitle: "Solicitudes",
      status: "Estado",
      allStatuses: "Todas",
      editUpdate: "Actualizar estado",
      editUpdateFor: "Actualizar estado de {name}",
      cancelEdit: "Cancelar",
      history: "Historial",
      historyCount: "Historial ({count})",
      historyFor: "{label}, solicitud de {name}",
      historyLoading: "Cargando el historial…",
      historyFailed: "No se pudo cargar el historial.",
      historyRetry: "Intentar de nuevo",
      historyEmpty: "Aún no hay cambios registrados. Los cambios anteriores al 11 de diciembre de 2026 no se guardaron.",
      historyTo: "a",
      recordedBy: { member: "Registrado por el trabajador", steward: "Registrado por un miembro del comité", coordinator: "Registrado por un líder de campaña", advisor: "Registrado por quien es Asesor/a", admin: "Registrado por quien es Administrador/a", vp: "Registrado por la presidencia de campaña" },
      reasonGiven: "Se dio un motivo",
      reasonOpening: "Abriendo el motivo…",
      reasonRefused: "No tienes acceso a este motivo.",
      reasonUnavailable: "Este motivo no se puede abrir ahora.",
      reasonRetry: "Volver a intentar abrir este motivo",
      pages: "Páginas de solicitudes de adaptación",
    },
    hr: {
      eyebrow: "Lleva un registro de tus conversaciones",
      title: "Contacto de RR. HH.",
      directoryName: "Recursos humanos",
      call: "Llamar",
      email: "Correo",
      hours: "Horario:",
      emptyDirectory: ["El directorio de RR. HH. no está configurado", "Cualquier Administrador/a puede agregar los datos de contacto de RR. HH. de esta organización."],
      recordContact: "Registrar contacto",
      member: "Trabajador/a",
      chooseMember: "Elige un trabajador/a",
      channel: "Canal",
      purpose: "Propósito",
      disposition: "Resultado",
      when: "Cuándo",
      followUpDate: "Fecha de seguimiento",
      followUpRequired: "Ingresa una fecha cuando elijas “Seguimiento pendiente”.",
      note: "Nota",
      saveContact: "Guardar contacto",
      contactSaved: "Contacto de RR. HH. registrado.",
      configureDirectory: "Configurar directorio de RR. HH.",
      notes: "Notas",
      saveDirectory: "Guardar directorio",
      directorySaved: "Directorio de RR. HH. guardado.",
      directoryEnabled: "Mostrar este directorio de RR. HH. a los trabajadores",
      directoryEnabledHelp: "Un directorio oculto no se muestra a los trabajadores. Sus datos siguen en este formulario. Para mostrarlo de nuevo, guarda con esta casilla marcada.",
      directoryUnchanged: "No había nada que guardar. El directorio de RR. HH. ya tiene estos datos.",
      directoryChanged: "No se guardó el directorio de RR. HH., porque otra persona lo cambió antes. Revisa el formulario y guarda de nuevo.",
      directoryUnchecked: "No pudimos comprobar los datos guardados ahora, así que no se guardó el directorio de RR. HH. Inténtalo de nuevo.",
      directoryClash: "Otra persona cambió «{field}» mientras tenías abierto este formulario. Ahora es «{now}». Lo que escribiste sigue aquí y no está guardado. Si lo guardas, reemplaza lo suyo.",
      directoryClashBlank: "Otra persona cambió «{field}» mientras tenías abierto este formulario. Ahora está en blanco. Lo que escribiste sigue aquí y no está guardado. Si lo guardas, reemplaza lo suyo.",
      directoryClashOn: "Otra persona marcó «{field}» mientras tenías abierto este formulario. Tu elección sigue aquí y no está guardada. Si la guardas, reemplaza la suya.",
      directoryClashOff: "Otra persona desmarcó «{field}» mientras tenías abierto este formulario. Tu elección sigue aquí y no está guardada. Si la guardas, reemplaza la suya.",
      directoryChangedAway: "No se guardó el directorio de RR. HH., porque otra persona lo cambió antes. Ábrelo de nuevo para hacer tu cambio.",
      directorySwitching: "Estás cambiando de campaña, así que no se guardó el directorio de RR. HH. Guarda de nuevo cuando termine el cambio. Si no termina, recarga la página.",
      directoryLoading: "Cargando el directorio de RR. HH.…",
      directoryLoadFailed: "El directorio de RR. HH. está oculto y no se pudieron cargar sus datos. Inténtalo de nuevo para cambiarlo.",
      directoryOtherUnion: "Tu cuenta tiene ahora abierto otro sindicato, así que no se guardó el directorio de RR. HH. Abre de nuevo este sindicato y guarda otra vez.",
      directoryNoRow: "No pudimos leer el directorio de RR. HH. guardado, así que no se guardó nada. Puede que haya cambiado tu inicio de sesión, tu rol o el sindicato abierto en tu cuenta. Compruébalo y guarda de nuevo.",
      directoryNoRowOpen: "No pudimos leer el directorio de RR. HH. oculto. Puede que haya cambiado tu inicio de sesión, tu rol o el sindicato abierto en tu cuenta. Compruébalo e inténtalo de nuevo.",
      directoryKept: "Otra persona cambió {fields} mientras tenías abierto este formulario. Esos cambios se conservaron.",
      fieldName: "«{field}»",
      emptyHistory: ["Sin historial de contacto con RR. HH.", "Cuando registres un contacto, aparecerá aquí."],
      dateUnavailable: "fecha no disponible",
      followUp: "Seguimiento {date}",
      fields: { name: "Nombre", title: "Cargo", department: "Departamento", email: "Correo", phone: "Teléfono", hours: "Horario" },
      channels: { email: "Correo", phone: "Teléfono", meeting: "Reunión", letter: "Carta", portal: "Portal", other: "Otro" },
      dispositions: { planned: "Planificado", attempted: "Intentado", reached: "Contactado", follow_up_due: "Seguimiento pendiente", resolved: "Resuelto" },
    },
    onboarding: {
      eyebrow: "Primeros pasos",
      title: "Incorporación de nuevos trabajadores",
      notAssigned: "No asignado",
      statusUnavailable: "No disponible",
      defaultProgram: {
        title: "Primeros pasos",
        note: "Tu {chapter} no tiene pasos de incorporación activos en este momento, así que aquí está por dónde empiezan la mayoría de los trabajadores nuevos. Cuando tu {chapter} active sus propios pasos, reemplazarán esta lista.",
        steps: [
          ["Bienvenida", "En Union Ground encuentras tus derechos de organización, tu contacto del comité y las noticias de tu {chapter}.", "/m"],
          ["Completa tu perfil", "Abre tu perfil (Ajustes en la web, Cuenta en la app) y revisa que tu nombre sea correcto. Luego revisa tu {chapter} (en Ajustes en la web, arriba en Inicio en la app), para que tu comité sepa quién eres.", "/m/settings"],
          ["Conoce a tu contacto del comité", "Usa Encontrar mi contacto del comité en Inicio para ver a quién acudir. Envíale un saludo breve en Mensajes para saber a quién preguntar.", "/m"],
          ["Lee la guía de organización", "Abre Derechos de organización y empieza por la primera lección.", "/m/rights"],
        ],
        staffNote: "Hasta que añadas un paso activo, los trabajadores ven la lista inicial de Union Ground (bienvenida, completa tu perfil, conoce a tu contacto del comité, lee la guía de organización). Tu primer paso activo la reemplaza. Los planes de los trabajadores solo empiezan con tus propios pasos.",
      },
      startPlan: "Empezar mi plan de incorporación",
      started: "Plan de incorporación iniciado.",
      completeStep: "Completar “{title}”",
      stepCompleted: "Paso de incorporación completado.",
      manage: "Gestiona la incorporación",
      stepTitle: "Título del paso",
      position: "Posición",
      description: "Descripción",
      addStep: "Agregar paso",
      stepSaved: "Paso de incorporación guardado.",
      programSteps: "Pasos del programa",
      stepActive: "activo",
      stepInactive: "desactivado",
      activateStep: "Activar",
      deactivateStep: "Desactivar",
      activateStepName: "Activar el paso {title}",
      deactivateStepName: "Desactivar el paso {title}",
      stepActivated: "Paso de incorporación activado.",
      stepDeactivated: "Paso de incorporación desactivado.",
      startMemberPlan: "Empezar el plan del trabajador/a seleccionado/a",
      memberToStart: "Trabajador/a para empezar",
      chooseMember: "Elegir un trabajador/a",
      memberStarted: "Plan de incorporación del trabajador/a iniciado.",
      noStartableMembers: "Todos los trabajadores del directorio ya tienen un plan de incorporación.",
      stepsComplete: "{completed} de {total} pasos completos",
      statuses: { not_started: "No iniciado", in_progress: "En curso", completed: "Completado", draft: "Borrador", active: "Activo" },
      oversightTitle: "Progreso de los trabajadores",
      stalled: "Estancado",
      stalledDetail: "Menos del {percent}% completado más de {days} días después de asignar la incorporación",
      autoEnrolled: "Inscrito automáticamente",
      progress: "{completed} de {total} pasos ({percent}%)",
      stepFor: "Paso para {name}",
      chooseStep: "Elegir un paso",
      chooseStepFirst: "Elige un paso para continuar.",
      startNeedsActiveStep: "Activa al menos un paso antes de empezar el plan de un trabajador.",
      markComplete: "Marcar como completado",
      skipStep: "Omitir paso",
      resetProgress: "Reiniciar progreso",
      resetConfirm: "¿Reiniciar todo el progreso de incorporación de {name}? No se puede deshacer.",
      stepMarkedComplete: "Paso marcado como completado.",
      stepSkipped: "Paso omitido.",
      progressReset: "Progreso de incorporación reiniciado.",
      overridesOff: "Puedes consultar el progreso de cada trabajador. Los cambios del personal están desactivados en Funciones y límites.",
      rosterTruncated: "Mostrando {shown} de {total} trabajadores.",
    },
    mentorship: {
      eyebrow: "Emparejamiento y resultados",
      title: "Mentoría",
      activeCount: "{count} activas",
      createPairing: "Crear un emparejamiento",
      mentor: "Mentor",
      mentee: "Aprendiz",
      choose: "Elegir",
      startDate: "Fecha de inicio",
      create: "Crear emparejamiento",
      created: "Emparejamiento de mentoría creado.",
      empty: ["Aún no hay emparejamiento de mentoría", "El personal puede crear un emparejamiento formal sin exponerlo fuera de sus participantes y el equipo autorizado."],
      started: "Inició {date}",
      dateUnavailable: "fecha no disponible",
      outcome: "Resultado:",
      goals: "Metas",
      noGoals: "Aún no hay metas.",
      goalUpdated: "Meta de mentoría actualizada.",
      newGoal: "Nueva meta para {name}",
      addGoal: "Agregar meta",
      goalSaved: "Meta de mentoría guardada.",
      notes: "Notas",
      newNote: "Nueva nota para {name}",
      addNote: "Agregar nota",
      noteSaved: "Nota de mentoría guardada.",
      closePairing: "Cerrar emparejamiento",
      statusUpdated: "Estado de mentoría actualizado.",
      statusFor: "Nuevo estado para {name}",
      outcomeFor: "Resultado para {name}",
      statuses: { active: "Activa", completed: "Completada", cancelled: "Cancelada" },
    },
  },
};

//  W4-18: the handoff searches name their minimum beside Search.
const HANDOFF_SEARCH_MIN = 2;
function fill(template, vars) { return template.replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match); }

// Read the local day of a timestamp in the reader's group. Stored calendar
// dates, such as a follow-up date, are formatted without a zone conversion.
function memberTimestampDay(value, lang, timeZone) {
  return formatCalendarDay(zoneDay(value, timeZone), lang);
}

// The server counts the people an urgent alert
// notified, and an alerted checklist that notified nobody reads as that, never
// as "Steward alerted". An alert sent before the count existed has none and
// keeps the earlier reading.
function alertStatusKey(checklist) {
  if (checklist?.status !== "alerted") return checklist?.status;
  return stewardsNotifiedCount(checklist.stewardsNotified) === 0 ? "unreached" : "alerted";
}

// By the server's own times: was this alert sent after that one?
const isLater = (one, other) => Date.parse(one?.alertedAt) > Date.parse(other?.alertedAt);

// `outcome` is the answer of this page's own alert call for the scenario.
// Its receipt supersedes the row on screen when sent. A read showing
// a different attempt than either one speaks for itself, even at equal time.
function alertOutcomeStands(checklist, outcome) {
  if (!outcome || outcome.confirmed || outcome.stewardsNotified === null) return false;
  if (!checklist) return true;
  if (checklist.status === "resolved" && isLater(outcome, checklist)) return true;
  // Sent before anything was read: the server's own times tell which is older.
  if (outcome.blind && !sameAttempt(outcome, checklist)) return !(Date.parse(checklist.alertedAt) >= Date.parse(outcome.alertedAt));
  if (!sameAttempt(outcome, checklist)) return sameAttempt(checklist, outcome.before);
  return checklist.status !== "resolved"
    && (checklist.status !== "alerted" || stewardsNotifiedCount(checklist.stewardsNotified) === null);
}

// A read that failed, not one that was refused. Only then may the
// member's own checklist stay, or be offered without what could not be read.
const readFailed = (state) => state === "error" || state === "unavailable";

// The Emergency rights a page shows that has no reading of its own now: the
// reader's own rows from the last one, or none, with what this page stored
// since. Nobody else's words, and an alert whose place a newer one took is not
// shown as open.
function rightsWithoutReading(last, stored, actor, changed) {
  const rows = (last?.emergencyChecklists ?? []).filter((row) => !row.memberUserId || row.memberUserId === last.viewerUserId)
    .map((row) => (row.status === "alerted" && changed(row) ? { ...row, status: "draft", attemptId: null, alertedAt: null, replaced: true } : row));
  const known = rows.map((row) => (stored[row.scenario] ? { ...row, ...stored[row.scenario] } : row));
  const added = Object.keys(stored).filter((scenario) => !rows.some((row) => row.scenario === scenario))
    .map((scenario) => ({ id: null, memberUserId: null, scenario, status: "draft", attemptId: null, alertedAt: null, stewardsNotified: null, ...stored[scenario] }));
  return {
    state: "ready", unread: !last, stale: true, staff: false, viewerUserId: actor.userId, emergencyChecklists: [...known, ...added],
    supportAccess: last?.supportAccess ?? { mode: actor.selectedHat === "steward" ? "steward" : "member", hasCoveringSteward: null },
  };
}

// The member's own checklist for a scenario in a loaded desk.
function ownChecklist(model, scenarioId) {
  return model.emergencyChecklists.find((item) => item.scenario === scenarioId
    && (!item.memberUserId || item.memberUserId === model.viewerUserId));
}

// A successful read that shows the attempt or its replacement
// confirms it: from then on the read speaks, and a later failed read does not
// bring the answer back beside the error card.
function confirmAlertOutcomes(byScenario, model) {
  let changed = false;
  const next = {};
  for (const [scenario, outcome] of Object.entries(byScenario)) {
    const confirms = outcome && !outcome.confirmed && !alertOutcomeStands(ownChecklist(model, scenario), outcome);
    next[scenario] = confirms ? { ...outcome, confirmed: true } : outcome;
    changed ||= Boolean(confirms);
  }
  return changed ? next : byScenario;
}

function alertReach(checklist, outcome) {
  if (alertOutcomeStands(checklist, outcome)) return outcome.stewardsNotified === 0 ? "unreached" : "alerted";
  return checklist ? alertStatusKey(checklist) : null;
}

// An alerted or resolved checklist names the day of that state, so an old
// alert's "Alert resolved" is not read as the answer to a newer request.
function checklistStatus(copy, checklist, lang, timeZone, outcome = null) {
  const fromOutcome = alertOutcomeStands(checklist, outcome);
  const status = machineLabel(copy.statuses, alertReach(checklist, outcome), (COPY[lang] || COPY.en).unlisted);
  const at = fromOutcome ? outcome.alertedAt
    : checklist.status === "resolved" ? checklist.resolvedAt : checklist.status === "alerted" ? checklist.alertedAt : null;
  const date = memberTimestampDay(at, lang, timeZone);
  return date ? fill(copy.statusOn, { status, date }) : status;
}

// An alert that reached nobody says so at once, with what to do. Out of
// the panel (when the reload after the alert failed) it names its scenario.
// `saved` is false while the member has words that are not saved: the note then
// leaves out the line that says they are.
function UnreachedAlertNote({ viewCopy, scenarioId, live = false, labelled = false, saved = true }) {
  const { t } = useLang();
  const copy = viewCopy.rights;
  const scenario = EMERGENCY_SCENARIOS.find((item) => item.id === scenarioId) || EMERGENCY_SCENARIOS[0];
  const scenarioText = scenarioCopy(viewCopy, scenario);
  const steps = scenario.id === "disciplinary_meeting"
    ? [t("learn.noStewardFallback")]
    : scenario.id === "unsafe_work"
      ? [scenarioText.steps[0], scenarioText.steps[1], copy.unreached.administrator]
      : [scenarioText.steps[1], copy.unreached.administrator];
  return <div className="member-support-note" role={live ? "alert" : undefined} data-alert-reach="unreached" data-scenario={scenario.id}>
    {labelled && <p>{scenarioText.label}</p>}
    <strong>{copy.unreached.title}</strong>
    {saved && <p>{copy.unreached.saved}</p>}
    {steps.map((line) => <p key={line}>{line}</p>)}
  </div>;
}

// The server allows five first steward alerts in a
// rolling hour. Its refusal names no time, but the oldest of those five is
// under an hour old, so one hour from now is the latest the next alert can
// wait: the notice gives that time in the reader's group zone. The time shows
// whole minutes, so it is rounded up to the next minute (ledger 1578 (a)): a
// bound of 3:05:20 reads 3:06, never 3:05, when an alert would still be refused.
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
function alertLimitNotice(error, copy, t, lang, timeZone, regionalFormats, now = Date.now()) {
  if (classifyMemberSupportError(error) !== "rate_limited") return null;
  const latest = Math.ceil((now + HOUR_MS) / MINUTE_MS) * MINUTE_MS;
  return `${t("altHelpPages.alertFailed.limited")} ${fill(copy.rateLimited, { time: formatGroupMoment(new Date(latest).toISOString(), lang, timeZone, regionalFormats) })}`;
}

function memberStamp(value, lang, fallback, timeZone, regionalFormats) {
  return formatGroupMoment(value, lang, timeZone, regionalFormats) || fallback;
}

function Field({ label: fieldLabel, children, hint = null, hintId = undefined, wide = false }) {
  return <label className={wide ? "member-support-field member-support-field--wide" : "member-support-field"}>
    <span>{fieldLabel}</span>
    {children}
    {hint && <small id={hintId}>{hint}</small>}
  </label>;
}

// A failed load is an interruption rather than a routine update, so the error
// card is announced assertively; the other bounded states stay polite. An
// unmapped state renders the error copy and counts as a failure too. The key
// remounts the card on that boundary because screen readers ignore a role that
// changes on an element already in the accessibility tree.
// Every bounded state names a next step beside Try again
// (UX-UG-MEMBER-SUPPORT-ERROR-STATES-DEAD-END-20261018). A two-step
// denial is private.mfa_satisfied() saying no: an enrolled factor not yet
// completed on this session, a session invalidated by a reset, or a recovery
// lock. Each of those is recovered by signing in again, never by enrolling,
// so that state offers Sign in again first and the two-step settings page
// second. The role state goes back to Member through the shell so a worn
// staff hat comes off; a missing or failed desk offers the support mailbox.
// The page's own button and actions classes are reused; nothing new is drawn.
const STATE_NEXT_STEPS = Object.freeze({
  mfa_required: { kind: "signin", path: "/m/settings/security", view: "settings", label: "twoStepSettings" },
  unauthorized: { kind: "route", path: "/m", view: "today", hat: "member", label: "backToMember" },
  unavailable: { kind: "mail", label: "writeSupport" },
  error: { kind: "mail", label: "writeSupport" },
});

// An in-app destination outside this desk. Back to Member under a worn staff
// hat is an identity change, so the shell's switchHat owns that hop (the same
// call the rail's Home entry makes); otherwise the shell's navigate does, then
// a mounted workspace router; rendered alone (tests, embeds) the anchor is an
// ordinary link to the same place. Modified clicks keep the browser's meaning.
function StateRouteLink({ path, view, hat = null, actorHat = null, onNavigate, onSwitchHat, className, children }) {
  const workspace = useWorkspace();
  const switches = Boolean(hat && onSwitchHat && actorHat !== hat);
  const hop = switches ? () => onSwitchHat(hat) : (onNavigate ? () => onNavigate(view, path) : (workspace ? () => workspace.open(path, view) : null));
  return <a className={className} href={workspaceHref(path)} onClick={(event) => {
    if (!hop || [event.metaKey, event.ctrlKey, event.shiftKey, event.altKey].some(Boolean)) return;
    event.preventDefault();
    hop();
  }}>{children}</a>;
}

function StateCard({ model, loading, onRetry, actorHat, onNavigate, onSwitchHat, onSignOut, copy, stillAlert = false, refusesAlert = false }) {
  const { t } = useLang();
  if (loading) return <section className="member-support-state" role="status" key="member-support-state-loading"><h2>{copy.loading}</h2></section>;
  if (model.state === "ready") return null;
  const signIn = model.refusal === "sign-in" || model.refusal === "step-up-required";
  const mapped = signIn ? copy.states[model.refusal === "sign-in" ? "signIn" : "stepUp"] : copy.states[model.state];
  const failed = !mapped || model.state === "error";
  const text = mapped || copy.states.error;
  const nextStep = (failed ? STATE_NEXT_STEPS.error : STATE_NEXT_STEPS[model.state]) || null;
  // Union Ground publishes no support mailbox yet (src/lib/publicContact.js),
  // so the mail step appears only once one exists; until then retry stands alone.
  const supportContact = publicContact("support");
  const kind = signIn ? "signin" : nextStep && !(nextStep.kind === "mail" && !supportContact) ? nextStep.kind : "none";
  const retry = <button type="button" className={`member-support-button${kind === "mail" ? "" : " member-support-button--secondary"}`} onClick={onRetry}>{copy.retry}</button>;
  return <section className="member-support-state" role={failed ? "alert" : "status"} data-state={failed ? "error" : model.state} key={failed ? "member-support-state-failed" : `member-support-state-${model.state}`}>
    <h2>{text[0]}</h2><p>{stillAlert ? t("altHelpPages.alertStillPossible") : text[1]}</p>
    {refusesAlert && <p>{t("altHelpPages.alertRefusedMeanwhile")}</p>}
    <div className="member-support-actions">
      {kind === "signin" && onSignOut && <button type="button" className="member-support-button" onClick={() => onSignOut()}>{copy.stateActions.signInAgain}</button>}
      {kind === "route" && <StateRouteLink path={nextStep.path} view={nextStep.view} hat={nextStep.hat} actorHat={actorHat} onNavigate={onNavigate} onSwitchHat={onSwitchHat} className="member-support-button">{copy.stateActions[nextStep.label]}</StateRouteLink>}
      {retry}
      {kind === "mail" && <a className="member-support-button member-support-button--secondary" href={supportContact.href}>{copy.stateActions[nextStep.label]}</a>}
      {kind === "signin" && !signIn && <StateRouteLink path={nextStep.path} view={nextStep.view} onNavigate={onNavigate} className="member-support-button member-support-button--secondary">{copy.stateActions[nextStep.label]}</StateRouteLink>}
    </div>
  </section>;
}

function Empty({ title, body }) {
  return <div className="member-support-empty"><strong>{title}</strong><p>{body}</p></div>;
}

function SupportCopy({ kind, model, actor, adapter, busy, timeZone }) {
  const { lang, regionalFormats } = useLang();
  const action = supportCopyAction(model, actor, kind, lang);
  const eligible = Boolean(action && !action.reason);
  const copyScope = useMemo(
    () => (eligible
      ? {
        adapter,
        kind,
        userId: actor.userId,
        organizationId: actor.selectedOrganizationId,
        chapterId: actor.chapterId,
        hat: actor.selectedHat,
        membershipStatus: actor.membershipStatus,
        modelOrganizationId: model.organizationId,
        modelViewerUserId: model.viewerUserId,
        modelMemberUserId: model.memberUserId,
      }
      : null),
    [
      adapter,
      kind,
      eligible,
      actor.userId,
      actor.selectedOrganizationId,
      actor.chapterId,
      actor.selectedHat,
      actor.membershipStatus,
      model.organizationId,
      model.viewerUserId,
      model.memberUserId,
    ],
  );
  const requests = useRequestGeneration(copyScope);
  const [pending, setPending] = useState(null);
  const [failed, setFailed] = useState(null);
  const detail = useId();
  if (!action) return null;
  async function download() {
    const ticket = requests.begin();
    setPending(requests);
    setFailed(null);
    try {
      const fresh = await adapter.load(actor);
      if (!ticket.isCurrent()) return;
      const bytes = await supportCopyPdf(fresh, actor, kind, lang, timeZone, regionalFormats);
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      try {
        const link = document.createElement("a");
        link.download = `${action.title}.pdf`;
        link.href = url;
        if (ticket.isCurrent()) link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      if (ticket.isCurrent()) setFailed(requests);
    } finally {
      if (ticket.isCurrent()) setPending(null);
    }
  }
  return <div className="member-support-card">
    <h3>{action.title}</h3>
    <p className="member-support-note" id={detail}>{action.detail} {action.control}</p>
    <BusyButton type="button" className="member-support-button member-support-button--secondary"
      aria-label={action.name} aria-describedby={detail} pending={pending === requests || busy}
      disabled={Boolean(action.reason)} disabledReason={action.reason} onClick={download}>{action.button}</BusyButton>
    {failed === requests && <p className="composer-not-sent" role="alert">{action.failure}</p>}
  </div>;
}

// Buttons here remove or disable themselves when their write is done; the
// focus then goes to the result they name.
function useFocusHandoff() {
  const focusHandoff = useRef(null);
  const rememberFocus = (event, target) => {
    if (event.currentTarget === document.activeElement) {
      focusHandoff.current = { control: event.currentTarget, target };
    }
  };
  useEffect(() => {
    const moved = event => {
      if (focusHandoff.current && event.target !== focusHandoff.current.control) focusHandoff.current = null;
    };
    document.addEventListener("focusin", moved);
    return () => document.removeEventListener("focusin", moved);
  }, []);
  // A completed alert disables its action; resolving removes its action or
  // card. Move to the stable result before the browser's focus fixup runs,
  // but only while the member has stayed on the action they started.
  useLayoutEffect(() => {
    const handoff = focusHandoff.current;
    if (!handoff || (handoff.control.isConnected && !handoff.control.disabled)) return;
    focusHandoff.current = null;
    if (document.activeElement === handoff.control || document.activeElement === document.body) handoff.target.current?.focus();
  });
  return rememberFocus;
}

// The names come from a second read. When only that one is late, a
// name the Steward has already seen stays.
function withKnownAlertNames(rows, before) {
  return rows.map((row) => (row.memberLabel ? row : { ...row, memberLabel: before.find((known) => known.id === row.id)?.memberLabel || "" }));
}

function openStewardAlerts(model) {
  return model.state === "ready" && model.staff
    ? model.emergencyChecklists.filter((item) => item.status === "alerted" && item.memberUserId !== model.viewerUserId)
    : [];
}

// The members waiting for a Steward, with their own words. `known` is false
// while only the short read has answered: it can show an alert, never prove
// that there is none. `opened` is the alert whose Open alert was
// pressed on the Casework desk: it stands first and the keyboard goes
// there once, unless the reader is already using something else. When it is no
// longer open a line says so, so nobody takes one member's words for another's.
function StewardAlertList({ alerts: open, known = true, opened = null, openedHandled = false, reachedRef, onResolved = null, actor, adapter, busy, commit, copy: viewCopy }) {
  const copy = viewCopy.rights;
  const headingRef = useRef(null);
  const listRef = useRef(null);
  // Without the full read the list leaves with its last alert; the focus then
  // goes to the page's notice, which says what was done.
  useLayoutEffect(() => {
    const list = listRef.current;
    const notice = list?.closest("[data-mi1-surface='member-support']")?.querySelector(".member-support-notice");
    return () => {
      if (!notice || !list.contains(document.activeElement)) return;
      notice.tabIndex = -1;
      notice.focus();
    };
  }, []);
  const rememberFocus = useFocusHandoff();
  const openedRef = useRef(null);
  const alerts = opened ? [...open].sort((a, b) => Number(b.id === opened) - Number(a.id === opened)) : open;
  const pressed = Boolean(opened) && alerts[0]?.id === opened;
  const gone = Boolean(opened) && known && !pressed && !openedHandled;
  // That line is live, so it is also said when the keyboard stays elsewhere.
  // Going there says it too: then the live setting goes first, before the
  // browser tells the screen reader, and it is said once.
  const goneRef = useRef(null);
  useLayoutEffect(() => {
    if (!(pressed || gone) || reachedRef.current === opened) return;
    reachedRef.current = opened;
    const at = document.activeElement;
    if (at && !at.contains(openedRef.current)) return;
    goneRef.current?.setAttribute("aria-live", "off");
    openedRef.current?.focus();
  }, [gone, opened, pressed, reachedRef]);
  return <div ref={listRef} className="member-support-list" role="region" aria-labelledby="member-support-alerts-title">
    <h3 ref={headingRef} tabIndex={-1} id="member-support-alerts-title">{copy.alertsTitle}</h3>
    {opened && <div ref={goneRef} className="member-support-alert-gone" aria-live="polite" aria-atomic="true" data-opened-alert-gone="">
      {gone && <p ref={openedRef} tabIndex={-1}>{copy.alertGone[Math.min(alerts.length, 2)]}</p>}
    </div>}
    {alerts.length === 0 ? known && <Empty title={copy.noAlerts[0]} body={copy.noAlerts[1]} /> : alerts.map((item) => {
      const alertedScenario = EMERGENCY_SCENARIOS.find((entry) => entry.id === item.scenario);
      const alertedText = alertedScenario ? scenarioCopy(viewCopy, alertedScenario) : null;
      const memberName = item.memberLabel || viewCopy.handoffs.member;
      const situation = alertedText?.label || viewCopy.unlisted;
      // Named, so a screen reader says whose alert it has come to.
      const target = pressed && item.id === opened ? { ref: openedRef, tabIndex: -1, "aria-label": `${memberName}, ${situation}` } : {};
      return <article {...target} className="member-support-card" key={alertPairKey(item)}>
        <div className="member-support-card__heading"><div><strong>{memberName}</strong><span>{situation}</span></div><Chip tone={statusTone(item.status)} className="member-support-status" data-status={item.status}>{machineLabel(copy.statuses, alertStatusKey(item), viewCopy.unlisted)}</Chip></div>
        <p>{fill(copy.stepsSaved, { completed: item.completedSteps.length, total: alertedScenario?.steps.length || 0 })}</p>
        {item.notes && <p className="member-support-note">{item.notes}</p>}
        <BusyButton pending={busy} className="member-support-button member-support-button--secondary" type="button" onClick={event => { rememberFocus(event, headingRef); return commit(
          () => adapter.resolveEmergencyChecklist(actor, item.id, item.attemptId),
          fill(copy.alertResolved, { name: memberName }), () => onResolved?.(item),
          {
            named: true,
            resolving: item,
            failureText: (error) => emergencyResolveFailureNotice(error, copy),
            reloadOnFailure: (error) => {
              const reason = classifyEmergencyResolveError(error, { resolveAction: true });
              return ["changed", "unconfirmed", "already_resolved", "not_in_coverage", "not_open"].includes(reason);
            },
          },
        ); }}>{copy.resolveAlert}</BusyButton>
      </article>;
    })}
  </div>;
}

// An alert to a Steward that has no answer after this long says so, and can be
// sent again. The first one may still arrive: the server merges the two.
const ALERT_ANSWER_MS = 15_000;
// An alert stores the notes it carries over the ones on the server. A page that
// never read those asks for them once more, and for no longer than this.
const READ_FIRST_MS = 3_000;
// A first reading that takes longer than this no longer keeps the button away.
const SLOW_READ_MS = 3_000;
const NOTES_MAX = 4_000;
const OLD_REST = "support.rights-rest";
// Do the lines of `part` stand in `whole`, together and in the same order? The beginning
// of a longer line can be a newer, shorter correction ("Called John", "Called John Smith
// at 5"), and "Closed" under "South gate" says nothing about the North gate.
const writtenLines = (notes) => notes.trim().split(/\r\n|\r|\n/);
const linesOf = (notes) => writtenLines(notes).map((line) => line.trim());
const standsAt = (all, some, start) => some.every((line, index) => all[start + index] === line);
function holdsLines(whole, part) {
  const [all, some] = [linesOf(whole), linesOf(part)];
  return all.some((_, start) => standsAt(all, some, start));
}
// Two saved parts that did not fit in an alert, both readable.
const joinRest = (earlier, rest) => (!earlier || holdsLines(rest, earlier) ? rest : holdsLines(earlier, rest) ? earlier : `${earlier}\n\n${rest}`);
// Two texts as one: the typed one above, whole, then the saved one, unless it stands in
// the typed one as it is, and the ticks of both. A saved text that begins with the typed
// one, as after an alert whose answer was lost, only adds what follows. Saved words beyond
// the server's length are cut at a word, with `sign` where there is room for it; `rest` is
// what did not go.
function withSavedBelow(typed, saved, sign) {
  const top = typed.notes.trim();
  const typedLines = linesOf(top);
  const onTop = standsAt(linesOf(saved.notes), typedLines, 0) ? typedLines.length : 0;
  const below = holdsLines(top, saved.notes) ? "" : writtenLines(saved.notes).slice(onTop).join("\n");
  const gap = onTop ? "\n" : "\n\n";
  const completed = [...new Set([...typed.completed, ...saved.completed])].sort((a, b) => a - b);
  const joined = [top, below].filter(Boolean).join(gap);
  if (joined.length <= NOTES_MAX) return { notes: joined, completed, rest: "" };
  const room = NOTES_MAX - top.length - gap.length - sign.length - 1;
  const piece = room > 0 ? /^[^]*(?=\s)/.exec(below.slice(0, room + 1))?.[0].trimEnd() ?? "" : "";
  const signed = [top, [piece, sign].filter(Boolean).join("\n")].join(gap);
  return { notes: signed.length <= NOTES_MAX ? signed : top, completed, rest: below.slice(piece.length).trim() };
}
let alertsMade = 0;

// Notes beside the form, which can be long: they scroll in a box of their own,
// so the field below stays near. The keyboard reaches it as well.
function LongNotes({ title, children, action = null }) {
  const id = useId();
  return <div className="member-support-note">
    <strong id={id}>{title}</strong>
    <div className="member-support-note__scroll" role="region" aria-labelledby={id} tabIndex={0}>{children}</div>
    {action}
  </div>;
}

// An alert without an answer, with the check that reads whether
// it arrived. A failed check says the same again, so the line is a new one.
function LostAlert({ lost, label = "", busy, onCheck }) {
  const { t } = useLang();
  if (!lost) return null;
  return <>
    <p key={`${lost.number}:${lost.checks ?? 0}`} className="composer-not-sent" role="alert" data-lost-alert={lost.scenario}>{label && <><strong>{label}</strong>{" "}</>}{lost.text}</p>
    <BusyButton pending={busy} className="member-support-button member-support-button--secondary" type="button" onClick={onCheck}>{t("altHelpPages.alertCheck")}</BusyButton>
  </>;
}

function EmergencyRightsPanel({ alertsLead, model, actor, adapter, busy, commit, copy: viewCopy, onNavigate, timeZone, copyAllowed, alertOutcomes = {}, onAlertOutcome = () => {}, lostAlerts = {}, onLostAlert, onOwnChecklistSaved = () => {}, onOwnStored = () => {}, onReadFirst, settledAlerts, checkingLost, onCheckAlert }) {
  const copy = viewCopy.rights;
  const { lang, t, regionalFormats } = useLang();
  const receiptRef = useRef(null);
  const rememberFocus = useFocusHandoff();
  // The page opens on the situation of an alert that still waits for its answer.
  const [waitingAlert] = useKeptNames("support.alert:");
  const [scenarioId, setScenarioId] = useState(() => (EMERGENCY_SCENARIOS.find((item) => waitingAlert === `support.alert:${item.id}`) || EMERGENCY_SCENARIOS[0]).id);
  const scenario = EMERGENCY_SCENARIOS.find((item) => item.id === scenarioId) || EMERGENCY_SCENARIOS[0];
  // What became of the last alert, by situation, and beside it what became of
  // the last save: no save takes away what is said about an alert. `away`: it
  // was said while the member had another situation open, and is told there
  // until they open this one.
  const [checklistFeedback, setChecklistFeedback] = useState({});
  const [saveFeedback, setSaveFeedback] = useState({});
  const feedback = checklistFeedback[scenario.id] || null;
  const openScenario = useRef(scenario.id);
  openScenario.current = scenario.id;
  const tellOf = (id, set = setChecklistFeedback) => (result) => set((now) => ({ ...now, [id]: result && { ...result, away: openScenario.current !== id } }));
  const showSaveFeedback = tellOf(scenario.id, setSaveFeedback);
  const openSituation = (id) => {
    setScenarioId(id);
    for (const set of [setChecklistFeedback, setSaveFeedback]) set((now) => (now[id]?.away ? { ...now, [id]: { ...now[id], away: false } } : now));
  };
  const saveTold = saveFeedback[scenario.id] || null;
  const receipt = feedback?.failed ? "" : feedback?.text;
  const scenarioText = scenarioCopy(viewCopy, scenario);
  const persisted = ownChecklist(model, scenario.id);
  // The answer of this page's own alert call for this scenario, kept
  // by the desk (so it outlives this panel) and shown at once, before or
  // without a reload that carries it.
  const outcome = alertOutcomes[scenario.id] || null;
  const reach = alertReach(persisted, outcome);
  // Announced when it answers this page's own alert; read on a later visit, shown only.
  const freshUnreached = reach === "unreached" && outcome?.stewardsNotified === 0;
  const alertAnswered = (alerted, result, stored, { shown: before, shownBlind: blind, going }) => {
    onLostAlert(alerted, null);
    onAlertOutcome(alerted, result?.id
      ? { before, blind, attemptId: result.attemptId, stewardsNotified: stewardsNotifiedCount(result.stewardsNotified), alertedAt: result.alertedAt ?? null, saved: stored && !result.newerKept, went: result.newerKept ? null : going }
      : null);
  };
  // An alert on its way goes along when the member opens another page or
  // another situation: on return the page says so, and its answer is read here. It keeps no other situation, and no other save, waiting.
  const [inFlight, setInFlight] = useState({});
  const alerting = inFlight[scenario.id];
  const setAlerting = (id, value) => setInFlight((all) => ({ ...all, [id]: value }));
  const [panel] = useState(() => { alertsMade += 1; return alertsMade; });
  const onScreen = useRef(false);
  const alertClocks = useRef({});
  useEffect(() => {
    const clocks = alertClocks.current;
    onScreen.current = true;
    return () => { onScreen.current = false; Object.values(clocks).forEach(clearTimeout); };
  }, []);
  // The last alert sent for each situation; null once a Steward is known to be
  // told, so what comes of any other one after that changes nothing. An answer
  // that reached nobody silences no newer alert.
  const newestAlert = useRef({});
  // The number up to which this page's alerts were resolved, by situation, and
  // when the resolved one was sent.
  const resolvedAlerts = useRef({});
  const reachOf = (id) => alertReach(ownChecklist(model, id), alertOutcomes[id] || null);
  const toldIds = EMERGENCY_SCENARIOS.filter((item) => reachOf(item.id) === "alerted").map((item) => item.id).join();
  useLayoutEffect(() => {
    for (const id of toldIds ? toldIds.split(",") : []) {
      newestAlert.current[id] = null;
      clearTimeout(alertClocks.current[id]);
      setChecklistFeedback((now) => (now[id]?.lost || now[id]?.nobody ? { ...now, [id]: { text: copy.urgentSent, failed: false, away: now[id].away } } : now));
    }
  }, [toldIds, copy.urgentSent]);
  // The newest alert of each situation that a check found on the server.
  const [landedAlerts, setLandedAlerts] = useState({});
  const [resolving, setResolving] = useState(null);
  const waitingWords = useKeptWaiting();
  // What became of an alert that failed, in words. One without an
  // answer is kept by the desk so other tabs still show it until settled.
  const alertTrouble = (error, sent) => {
    if (needsAlertReview(error)) return { failed: true, text: copy.resolveErrors.review_send };
    const kind = alertFailureKind(error);
    const limited = alertLimitNotice(error, copy, t, lang, timeZone, regionalFormats);
    if (!limited && kind === "notConfirmed") {
      if (settledAlerts.has(sent.number)) return null;
      const lost = { ...sent, text: t("altHelpPages.alertNotConfirmed") };
      onLostAlert(sent.scenario, lost);
      return { failed: true, lost, text: lost.text };
    }
    // A refusal says nothing about an earlier unconfirmed alert, which a Steward may have.
    if (sent.earlier && !settledAlerts.has(sent.earlier.number)) {
      const lost = { ...sent.earlier, tries: sent.tries, text: t("altHelpPages.alertFailed.earlierOpen") };
      onLostAlert(sent.scenario, lost);
      return { failed: true, lost, text: lost.text };
    }
    onLostAlert(sent.scenario, null);
    return { failed: true, lost: null, text: limited || t(sharedDemoPracticeRefusalKey(error) ?? `altHelpPages.alertFailed.${kind}`) };
  };
  const watchAlert = (sent) => {
    clearTimeout(alertClocks.current[sent.scenario]);
    alertClocks.current[sent.scenario] = setTimeout(() => {
      if (settledAlerts.has(sent.number)) return;
      const lost = { ...sent, text: t("altHelpPages.alertNotConfirmed") };
      onLostAlert(sent.scenario, lost);
      tellOf(sent.scenario)({ text: lost.text, failed: true, lost });
    }, Math.max(0, sent.at + ALERT_ANSWER_MS - Date.now()));
  };
  // Follow all three on return, including the two whose notes are closed.
  const alertForm = (id) => ({
    read: () => (reachOf(id) === "alerted" ? null : inFlight[id] ?? lostAlerts[id] ?? null),
    restore: (sent) => { setAlerting(id, sent); if (sent.panel !== panel && reachOf(id) !== "alerted") watchAlert(sent); },
    label: (sent) => t("altHelpPages.leaveAlert", { situation: scenarioCopy(viewCopy, EMERGENCY_SCENARIOS.find((item) => item.id === sent.scenario) || scenario).label }),
    reset: () => setAlerting(id, null),
    same: (a, b) => a.scenario === b.scenario,
    ended: ({ saved, error, result }, sent, elsewhere) => {
      setAlerting(id, null);
      // One that this page itself sent is told by sendAlert, wherever it is.
      if (!elsewhere || sent.panel === panel) return;
      addOldRest(sent.scenario, sent.rest);
      clearTimeout(alertClocks.current[sent.scenario]);
      const tell = tellOf(sent.scenario);
      if (!saved) {
        if (newestAlert.current[sent.scenario] !== null) {
          const next = alertTrouble(error, sent);
          if (next) tell(next);
        }
        return;
      }
      const nobody = stewardsNotifiedCount(result?.stewardsNotified) === 0;
      if (nobody && newestAlert.current[sent.scenario] === null) return;
      alertAnswered(sent.scenario, result, sent.stored, sent);
      if (sent.stored && !result?.newerKept) onOwnStored(sent.scenario, sent.going);
      const storedHereNow = sent.stored && !result?.newerKept;
      sentEarlier(commit, alertReceipt(result, sent.stored), (told) => tell(told && { ...told, nobody: nobody && !told.failed, stored: storedHereNow }));
    },
  });
  const toSend = (item) => ({ notes: item.notes, completedSteps: item.completed });
  const [meeting, response, unsafe] = EMERGENCY_SCENARIOS;
  const alertSend = {
    [meeting.id]: useKeptSend(`support.alert:${meeting.id}`, alertForm(meeting.id)),
    [response.id]: useKeptSend(`support.alert:${response.id}`, alertForm(response.id)),
    [unsafe.id]: useKeptSend(`support.alert:${unsafe.id}`, alertForm(unsafe.id)),
  }[scenario.id];
  // Saved words an alert had no room for, by situation. The server no longer has
  // them, so they stay until they are closed: with the drafts when another tab or
  // page is opened, and laid there when the member left before they were known.
  const [oldRest, setOldRest] = useState({});
  const addOldRest = (id, rest) => {
    if (rest) setOldRest((now) => ({ ...now, [id]: joinRest(now[id], rest) }));
  };
  useKeptForm(OLD_REST, {
    read: () => (Object.values(oldRest).some(Boolean) ? oldRest : null),
    restore: (kept) => setOldRest((now) => ({ ...kept, ...now })),
    label: () => t("altHelpPages.leaveOldRest"),
    reset: () => setOldRest({}),
  });
  const layAside = useKeptGone().aside;
  const closeOldRest = () => {
    setOldRest((now) => ({ ...now, [scenario.id]: "" }));
    formRef.current?.querySelector("textarea")?.focus();
  };
  // One press, one alert: the button shows that one is on its way only a moment later.
  const pressedAt = useRef({});
  const sendAlert = (event) => {
    const alerted = scenario.id;
    if (Date.now() - (pressedAt.current[alerted] ?? -Infinity) < ALERT_ANSWER_MS) return undefined;
    pressedAt.current[alerted] = Date.now();
    rememberFocus(event, receiptRef);
    // Nobody compares two texts before a Steward is told: while both are shown,
    // the alert goes out with what is saved, replaces neither, and the choice
    // stays open. Nor is anything read again first: the alert says which saved
    // text it was written over, and where another one is stored by now, the
    // server leaves that one and says so.
    let going = newerSaved ? savedWork : work;
    let over = newerSaved || base.id !== scenario.id ? savedWork : base.over;
    const earlierSent = newerSaved ? [] : base.sent.map((item) => toSend(item.work));
    const sent = newerSaved ? null : sending(going);
    const blind = model.unread && !persisted && !outcome;
    const earlier = feedback?.lost ?? lostAlerts[alerted] ?? null;
    alertsMade += 1;
    const call = { scenario: alerted, stored: Boolean(sent), going: toSend(going), panel, number: alertsMade, at: pressedAt.current[alerted],
      before: earlier ? earlier.before : attemptOf(persisted) ?? attemptOf(outcome),
      // The one on the page at the press: this call's answer takes its place.
      shown: attemptOf(persisted) ?? attemptOf(outcome),
      // Not known which alert came before: the page has read none.
      blind: earlier ? Boolean(earlier.blind) : blind, shownBlind: blind,
      tries: (earlier?.tries ?? 0) + 1, earlier };
    const tell = tellOf(alerted);
    let trouble = null;
    let nobody = false;
    let newerKept = false;
    let silent = false;
    let shownWork = savedWork;
    // What is stored is not replaced unread where that can be helped, and words
    // typed in the emergency always go: the alert carries both, and the form
    // holds both. What does not fit stays readable on the page. Whatever becomes
    // of that reading, the alert goes out, with what the form holds by then.
    const readFirst = async () => {
      call.reading = true;
      const read = onReadFirst().catch(() => null); // swallow-ok: a reading that fails only leaves the page unread, which it says; the alert must still go out.
      const next = await Promise.race([read, new Promise((resolve) => { setTimeout(resolve, READ_FIRST_MS); })]);
      call.reading = false;
      const carry = (item) => {
        going = item;
        sent.work = item;
        call.going = toSend(item);
      };
      if (typedNow.current.id === alerted) carry(typedNow.current.work);
      if (next?.state !== "ready") return;
      const entry = ownChecklist(next, alerted);
      Object.assign(call, { shown: attemptOf(entry), shownBlind: false }, earlier ? {} : { before: attemptOf(entry), blind: false });
      over = { notes: entry?.notes ?? "", completed: entry?.completedSteps ?? [] };
      shownWork = over;
      if (isBlank(over) || sameWork(over, going)) return;
      const saved = over;
      const joinWith = (item) => (isBlank(item) ? { ...saved, rest: "" } : withSavedBelow(item, saved, t("altHelpPages.alertOldCut")));
      const { rest, ...joined } = joinWith(going);
      Object.assign(sent, { typed: going, rest, joined: true, shown: onScreen.current && openScenario.current === alerted });
      carry(joined);
      call.rest = rest;
      if (onScreen.current) addOldRest(alerted, rest);
      else if (rest) layAside(OLD_REST, { ...oldRest, [alerted]: joinRest(oldRest[alerted], rest) }, t("altHelpPages.leaveOldRest"));
      setBase((now) => (now.id === alerted ? { ...now, over } : now));
      if (!sent.shown) return;
      setNotes((now) => joinWith({ notes: now, completed: [] }).notes);
      setCompleted((now) => joinWith({ notes: "", completed: now }).completed);
    };
    showSaveFeedback(null);
    return commit(async () => {
      newestAlert.current[alerted] = call.number;
      setAlerting(alerted, call);
      onLostAlert(alerted, null);
      watchAlert(call);
      const { saved, error, result } = await alertSend.send(call, async () => {
        if (blind) await readFirst().catch(() => null); // swallow-ok: whatever goes wrong before it, the alert goes out with the typed words.
        return adapter.alertEmergencySteward(actor, { scenario: alerted, ...toSend(going), over: call.shownBlind ? null : toSend(over), sent: earlierSent });
      }, { again: true });
      if (pressedAt.current[alerted] === call.at) delete pressedAt.current[alerted];
      const newest = newestAlert.current[alerted];
      nobody = saved && stewardsNotifiedCount(result?.stewardsNotified) === 0;
      newerKept = Boolean(saved && result?.newerKept);
      silent = !saved ? newest !== call.number || settledAlerts.has(call.number)
        : nobody ? newest === null
          : call.number <= (resolvedAlerts.current[alerted]?.number ?? 0);
      // A call that hung until its successor was resolved has opened a new alert.
      const late = silent && saved && !nobody && isLater(result, resolvedAlerts.current[alerted]);
      if (late) silent = false;
      if (newest === call.number || (saved && !nobody)) clearTimeout(alertClocks.current[alerted]);
      if (sent && (newerKept || needsAlertReview(error))) {
        // Neither a conflict nor a replay confirms this draft as an earlier save.
        setBase((now) => now.id === alerted ? { ...now, sent: now.sent.filter((item) => item !== sent) } : now);
      }
      if (!saved) { trouble = silent ? null : alertTrouble(error, call); throw error; }
      if (silent || (!late && newest === null && settledAlerts.has(call.number))) { silent = true; return result; }
      if (sent && !newerKept) storedHere(sent, true, shownWork);
      if (!nobody) newestAlert.current[alerted] = null;
      alertAnswered(alerted, result, Boolean(sent), call);
      return result;
    }, (result) => (!onScreen.current && nobody
      ? (call.stored && !result?.newerKept ? `${copy.unreached.title} ${copy.unreached.saved}` : [copy.unreached.title, result?.newerKept ? t("altHelpPages.alertKeptNewer") : ""].filter(Boolean).join(" "))
      : alertReceipt(result, call.stored)), null, {
      apart: `alert:${call.number}`,
      reloadOnFailure: needsAlertReview,
      failureText: () => trouble?.text,
      onResult: (told) => {
        if (silent || (told?.failed && !trouble)) return undefined;
        if (told?.failed && trouble?.lost) {
          if (onScreen.current) tell(trouble);
          return undefined;
        }
        if (told && !onScreen.current) return false;
        if (onScreen.current) tell(told?.failed ? trouble : told && { ...told, nobody, stored: call.stored && !newerKept });
        return undefined;
      },
    });
  };
  // The desk reads whether an alert without an answer arrived; it sends none.
  // If this panel closed while the read ran, the desk says so in its notice.
  const checkAlert = (event, id) => {
    rememberFocus(event, receiptRef);
    return onCheckAlert(id, ({ text, failed, found, nobody, stored, lost }) => {
      if (found && !nobody) newestAlert.current[id] = null;
      if (!onScreen.current) return false;
      if (found) setLandedAlerts((now) => ({ ...now, [id]: lost.number }));
      const verdict = found
        ? { text: nobody && !found.newerKept ? "" : alertReceipt(found, stored), failed: false, nobody, stored }
        : { text, failed };
      setChecklistFeedback((now) => ({ ...now, [id]: { ...verdict, away: openScenario.current !== id } }));
      return undefined;
    });
  };
  // An alert stores the notes it carries, unless newer ones are saved. Until it
  // has its answer nothing else is saved for its situation, or the older words
  // could land on top; and where it carries the typed ones, the choice below
  // waits for it too.
  const alertOut = alertSend.waiting && reach !== "alerted" && !(alerting?.number <= landedAlerts[scenario.id]);
  // "Notes saved" and "alert sent" are separate messages: when the server says
  // nobody was notified, the receipt says only that the notes were saved.
  // While both texts are shown nothing was saved, and the note below says the rest.
  // Where newer notes were kept, it says why the ones from here were not saved.
  const alertReceipt = (result, stored = !newerSaved) => [
    stewardsNotifiedCount(result?.stewardsNotified) !== 0 ? copy.urgentSent : stored && !result?.newerKept ? copy.saved : "",
    result?.newerKept ? t("altHelpPages.alertKeptNewer") : "",
  ].filter(Boolean).join(" ");
  const stewardAlerts = model.staff
    ? model.emergencyChecklists.filter((item) => item.status === "alerted" && item.memberUserId !== model.viewerUserId)
    : [];
  const savedNotes = persisted?.notes || "";
  const [completed, setCompleted] = useState(persisted?.completedSteps || []);
  const [notes, setNotes] = useState(savedNotes);
  // Notes a step-up brought back, for the reset below to put in place. They go
  // back only over the notes they were typed over. Saving them again changes
  // nothing, so a save without an answer does not hold them back.
  const returned = useRef(null);
  useStepUpText(`support-rights:${scenario.id}`,
    () => (notes.trim() && notes !== savedNotes ? { notes, completed, over: savedNotes } : null),
    (kept) => { if (kept.over === savedNotes) returned.current = { notes: kept.notes, completed: kept.completed }; });
  // Notes and ticks not saved yet stay with their situation: another one can
  // be pressed, or another page opened, and they come back (keptDrafts.jsx).
  const sameWork = (a, b) => a.notes.trim() === b.notes.trim() && a.completed.join() === b.completed.join();
  const isBlank = (item) => !item.notes.trim() && !item.completed.length;
  const savedWork = { notes: savedNotes, completed: persisted?.completedSteps || [] };
  const work = { notes, completed };
  // What the form holds when an alert that read first goes out.
  const typedNow = useRef({ id: scenario.id, work });
  useLayoutEffect(() => { typedNow.current = { id: scenario.id, work: { notes, completed } }; });
  // What this situation's words are written over: `over` is what the form was
  // filled with, or what this page saved; `before` is what the page still shows
  // until it has read that save; `sent` is what this person sent from here and
  // whose answer is still out or was lost. It goes along when the page is left.
  // Anything else saved meanwhile, on a phone for example, is newer: the person
  // sees both and chooses.
  const writtenOver = (over, before = null, sent = []) => ({ id: scenario.id, over, before, sent });
  const [base, setBase] = useState(() => writtenOver(savedWork));
  const written = base.id === scenario.id && !sameWork(work, base.over) && !sameWork(work, savedWork);
  // The words in the form went out, and what is stored holds them with newer ones below.
  // A page that has read nothing knows of no newer text: its words stay in the form.
  const newer = written && !(model.unread && !persisted) && ![base.over, base.before, ...base.sent.map((item) => item.work)].some((item) => item && sameWork(savedWork, item));
  const storedWithNewer = newer && base.sent.some((item) => sameWork(item.work, work))
    && holdsTypedWork({ notes: savedWork.notes, completedSteps: savedWork.completed }, { notes: work.notes, completedSteps: work.completed });
  // While an alert reads first, it puts both texts together itself.
  const newerSaved = newer && !storedWithNewer && !alerting?.reading;
  // Another situation may be open when an answer comes: its words keep their base.
  const sending = (sent) => {
    const item = { work: sent, landed: false };
    setBase((now) => (now.id === scenario.id ? { ...now, sent: [...now.sent, item] } : now));
    return item;
  };
  // `older` marks what was sent before an alert that has its answer: a save that
  // lands after it puts older words over the alert's. Those stay in the form.
  const overtakenBy = (saved, words, sent) => !isBlank(words) && !sameWork(saved, words) && sent.some((item) => item.older && sameWork(item.work, saved));
  const storedHere = (item, alert = false, before = savedWork) => {
    item.landed = true;
    rightsKept.forget((kept) => sameWork(kept, item.work) || Boolean(item.typed && sameWork(kept, item.typed)));
    // Only for that call: a later reset, for another person, empties the form.
    item.landed = false;
    onOwnStored(scenario.id, toSend(item.work));
    setBase((now) => {
      if (now.id !== scenario.id) return now;
      if (!alert) return { ...writtenOver(item.work, savedWork), overtaken: Boolean(item.older) };
      const earlierSaves = now.sent.slice(0, Math.max(0, now.sent.indexOf(item)));
      for (const save of earlierSaves) save.older = true;
      return writtenOver(item.work, before, earlierSaves);
    });
  };
  const goOnWith = (next) => {
    setBase(writtenOver(savedWork));
    setNotes(next.notes);
    setCompleted(next.completed);
  };
  const formRef = useRef(null);
  const typing = useRef(false);
  useLayoutEffect(() => { typing.current = Boolean(formRef.current?.contains(document.activeElement)); });
  // Words that came back are drawn one step later. Until then they are read
  // from here: a page that opens on the situation of an alert leaves the first
  // situation in that very step, and its words would count as gone.
  const coming = useRef(null);
  useLayoutEffect(() => { coming.current = null; });
  const rightsKept = useKeptForm(`support.rights:${scenario.id}`, {
    // Also while an older save can still land on words the alert has stored.
    read: () => (written || (base.id === scenario.id && !isBlank(work) && base.sent.some((item) => item.older && !sameWork(item.work, work) && (!item.ended || base.before))) ? { ...work, over: base.over, before: base.before, sent: base.sent } : coming.current?.id === scenario.id ? coming.current.kept : null),
    restore: (kept) => { returned.current = kept; coming.current = sameWork(kept, savedWork) ? null : { id: scenario.id, kept }; },
    label: () => t("altHelpPages.leaveRights", { situation: scenarioText.label }),
    // Words an earlier visit sent and the server now has: they stay, as saved.
    reset: () => (base.sent.some((item) => item.landed && sameWork(item.work, work)) ? setBase(writtenOver(work, savedWork)) : goOnWith(savedWork)),
  });
  useEffect(() => {
    const kept = returned.current;
    returned.current = null;
    // Reading the page again never takes away what was typed since, nor what
    // this page saved and has not read yet.
    if (!kept && base.id === scenario.id) {
      if (sameWork(work, savedWork)) { setBase(writtenOver(savedWork, null, base.sent.filter((item) => item.older))); return; }
      if (sameWork(work, base.over) && overtakenBy(savedWork, work, base.sent)) { setBase({ ...writtenOver(savedWork), overtaken: true }); return; }
      if (!sameWork(work, base.over) || (base.before && sameWork(savedWork, base.before))) return;
    }
    const late = Boolean(kept?.sent) && overtakenBy(savedWork, kept, kept.sent);
    // Words the alert stored are not typed ones: where something newer was saved since, that is shown.
    const back = late || !kept?.over || !sameWork(kept, kept.over) || (kept.before && sameWork(savedWork, kept.before)) ? kept : null;
    setBase(late ? { ...writtenOver(savedWork), overtaken: true }
      : back?.over && !sameWork(back, savedWork) ? writtenOver(back.over, back.before, back.sent)
        : writtenOver(savedWork, null, (kept?.sent ?? []).filter((item) => item.older)));
    setCompleted((back || savedWork).completed);
    setNotes((back || savedWork).notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new situation or a new read of it fills the form
  }, [persisted, scenario.id]);
  // An alert carried older notes that this form never showed, because the member
  // had left it: they go below the typed words before anything can be saved.
  const unseen = base.id === scenario.id && written ? base.sent.find((item) => item.joined && !item.shown && sameWork(savedWork, item.work)) : null;
  useEffect(() => {
    if (!unseen) return;
    unseen.shown = true;
    const { rest, ...joined } = withSavedBelow(work, savedWork, t("altHelpPages.alertOldCut"));
    addOldRest(scenario.id, unseen.rest);
    addOldRest(scenario.id, rest);
    goOnWith(joined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for the alert whose notes were not shown
  }, [unseen]);
  // Then the form takes what is stored, also when the words came back to it with
  // the page: saving the typed ones alone would erase the newer ones.
  useEffect(() => {
    if (storedWithNewer) goOnWith(savedWork);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each time the stored text is found to hold these words
  }, [storedWithNewer]);
  const saveChecklist = async () => {
    const saving = scenario.id;
    const savedPayload = { notes, completed };
    const sent = sending(savedPayload);
    onOwnChecklistSaved(saving, toSend(savedPayload));
    const result = await adapter.saveEmergencyChecklist(actor, { scenario: saving, completedSteps: completed, notes }).finally(() => { sent.ended = true; });
    storedHere(sent);
    return result;
  };
  const toggle = (index) => setCompleted((current) => current.includes(index)
    ? current.filter((item) => item !== index)
    : [...current, index].sort((a, b) => a - b));
  const choiceItems = (item) => [
    { label: copy.notes, text: item.notes.trim() },
    { label: t("newerSaved.steps"), text: scenarioText.steps.filter((_, index) => item.completed.includes(index)).join("\n") },
  ];
  // Words typed on after an alert are not what the Steward has: that stays
  // readable beside them. Until a reading shows the alert it is what went with
  // it; where an older save came after it, that save; otherwise what is stored.
  const unconfirmed = alertOutcomeStands(persisted, outcome);
  const wentWithAlert = reach !== "alerted" || !written || newerSaved || (unconfirmed && !outcome.went) ? null
    : base.overtaken ? base.over
      : unconfirmed && !model.stale ? { notes: outcome.went.notes, completed: outcome.went.completedSteps }
        : persisted ? savedWork : null;
  const stepsChecked = scenarioText.steps.filter((_, index) => completed.includes(index)).length;
  // A disabled button gives up focus (the HTML focus fixup rule), which would
  // drop a keyboard or screen-reader user to the top of the page mid-save. These
  // stay focusable while a write runs; commit refuses a second one. Only Save
  // waits for the choice between two texts.
  const toldElsewhere = EMERGENCY_SCENARIOS.filter((item) => item.id !== scenario.id
    && (lostAlerts[item.id] || (checklistFeedback[item.id]?.away && (checklistFeedback[item.id].text || checklistFeedback[item.id].nobody))));
  // Saving over notes the page has not read could replace newer ones, and unlike an alert it can wait.
  const unread = Boolean(model.unread) && !persisted;
  const alertPending = alertOut && !lostAlerts[scenario.id] && !feedback?.failed && !feedback?.nobody;
  const actions = <>
    <div aria-live="polite">{toldElsewhere.map(({ id }) => (lostAlerts[id]
      ? <div className="member-support-actions" key={id}>
          <LostAlert lost={lostAlerts[id]} label={scenarioCopy(viewCopy, EMERGENCY_SCENARIOS.find((item) => item.id === id)).label} busy={checkingLost === id} onCheck={(event) => checkAlert(event, id)} />
        </div>
      : checklistFeedback[id].nobody
        ? <UnreachedAlertNote key={id} viewCopy={viewCopy} scenarioId={id} live labelled saved={checklistFeedback[id].stored && !waitingWords(`support.rights:${id}`).length} />
        : <div className="member-support-actions" key={id}>
            <p className={checklistFeedback[id].failed ? "composer-not-sent" : "member-support-note"} role={checklistFeedback[id].failed ? "alert" : undefined}><strong>{scenarioCopy(viewCopy, EMERGENCY_SCENARIOS.find((item) => item.id === id)).label}</strong>{" "}{checklistFeedback[id].text}</p>
          </div>))}
    {EMERGENCY_SCENARIOS.filter((item) => item.id !== scenario.id && saveFeedback[item.id]?.away).map(({ id }) => <p key={id} className={saveFeedback[id].failed ? "composer-not-sent" : "member-support-note"} role={saveFeedback[id].failed ? "alert" : undefined}><strong>{scenarioCopy(viewCopy, EMERGENCY_SCENARIOS.find((item) => item.id === id)).label}</strong>{" "}{saveFeedback[id].text}</p>)}</div>
    <div className="member-support-actions">
      {!newerSaved && !unread && <BusyButton pending={busy || alertOut} className="member-support-button" type="submit">{copy.save}</BusyButton>}
      {/* An alert that notified nobody can be sent again. */}
      {/* blocked-control: the button itself reads "Steward alerted" once the alert has notified someone. */}
      <BusyButton disabled={reach === "alerted"} pending={resolving === scenario.id || alertPending} className="member-support-button member-support-button--urgent" type="button" aria-describedby={unread ? "member-support-rights-unread" : undefined} onClick={sendAlert}>{reach === "alerted" ? copy.stewardAlerted : copy.alertSteward}</BusyButton>
      {/* Within the shell's session generation, retire the press target on
          a change of actor or attempt. The notes editor stays mounted. */}
      {persisted?.status === "alerted" && <BusyButton
        key={JSON.stringify([featureActorIdentityKey(actor), alertPairKey(persisted)])}
        pending={busy || alertOut} className="member-support-button member-support-button--secondary" type="button" onClick={event => { rememberFocus(event, receiptRef); return commit(
        async () => {
          setResolving(scenario.id);
          try {
            return await adapter.resolveEmergencyChecklist(actor, persisted.id, persisted.attemptId);
          } finally { setResolving(null); }
        },
        // Resolved, now or before, it ends what was said about the alert; refused, it does not.
        copy.emergencyResolved, () => {
          onAlertOutcome(scenario.id, null);
          onLostAlert(scenario.id, null);
          resolvedAlerts.current[scenario.id] = { number: alertsMade, alertedAt: persisted.alertedAt };
          tellOf(scenario.id)(null);
        }, {
          resolving: persisted,
          onResult: (told) => {
            if (!onScreen.current) return false;
            if (told && !told.failed) tellOf(scenario.id)(told);
            else showSaveFeedback(told);
            return undefined;
          },
          failureText: (error) => emergencyResolveFailureNotice(error, copy),
          reloadOnFailure: (error) => {
            const reason = classifyEmergencyResolveError(error, { resolveAction: true });
            return ["changed", "unconfirmed", "already_resolved", "not_in_coverage", "not_open"].includes(reason);
          },
        },
      ); }}>{copy.markResolved}</BusyButton>}
    </div>
    {alertPending && <p className="member-support-note" role="status">{t("altHelpPages.alertOnItsWay")}</p>}
    <p ref={receiptRef} tabIndex={-1} className={receipt ? "member-support-note" : "sr-only"} aria-live="polite" aria-atomic="true">{receipt}</p>
    <p className={saveTold && !saveTold.failed ? "member-support-note" : "sr-only"} aria-live="polite" aria-atomic="true">{saveTold && !saveTold.failed ? saveTold.text : ""}</p>
    {written && base.overtaken && !isBlank(work) && reach !== null && <p className="composer-not-sent" role="alert">{t("altHelpPages.alertOlderSave")}</p>}
    {reach === "unreached" && <UnreachedAlertNote viewCopy={viewCopy} scenarioId={scenario.id} live={freshUnreached || Boolean(feedback?.nobody)} saved={!written && (Boolean(saveTold && !saveTold.failed) || (feedback?.stored !== false && !feedback?.failed && outcome?.saved !== false))} />}
    {lostAlerts[scenario.id]
      ? <LostAlert lost={lostAlerts[scenario.id]} busy={checkingLost === scenario.id} onCheck={(event) => checkAlert(event, scenario.id)} />
      : feedback?.failed && <p className="composer-not-sent" role="alert">{feedback.text}</p>}
    {saveTold?.failed && <p className="composer-not-sent" role="alert">{saveTold.text}</p>}
  </>;
  if (model.supportAccess?.mode === "totals") return <SupportTotalsPanel model={model} title={t("altHelpPages.emergencyChecklist")} metric="emergencyAlerts" />;
  return <section className="member-support-panel" aria-labelledby="member-support-rights-title">
    <div className="member-support-panel__heading">
      <div>
        <p className="member-support-eyebrow">{copy.eyebrow}</p>
        <h2 id="member-support-rights-title">{t("altHelpPages.emergencyChecklist")}</h2>
        <p>{copy.intro}</p>
        {actor.selectedHat === "member" && <StateRouteLink path="/m/rights" view="rights" onNavigate={onNavigate} className="member-support-button member-support-button--secondary">{t("nav.knowRights")}</StateRouteLink>}
      </div>
      {!((unread && !outcome) || (persisted?.replaced && !alertOutcomeStands(persisted, outcome))) && <span className="member-support-status">{persisted?.status || alertOutcomeStands(persisted, outcome) ? checklistStatus(copy, persisted, lang, timeZone, outcome) : copy.notStarted}</span>}
    </div>
    <SupportAccessNotice model={model} />
    <div className="member-support-choice-grid" role="group" aria-label={copy.scenarioAria}>
      {EMERGENCY_SCENARIOS.map((item) => {
        const text = scenarioCopy(viewCopy, item);
        return <button
          type="button"
          className="member-support-choice"
          aria-pressed={scenario.id === item.id}
          key={item.id}
          onClick={() => openSituation(item.id)}
        ><strong>{text.label}</strong><span>{text.summary}</span></button>;
      })}
    </div>
    {model.staff && !alertsLead && <div className="member-support-list">
      <StewardAlertList alerts={stewardAlerts} {...{ actor, adapter, busy, commit, copy: viewCopy }} />
    </div>}
    <form ref={formRef} className="member-support-form" onSubmit={(event) => {
      event.preventDefault();
      if (newerSaved || unread || alertOut) return;
      commit(saveChecklist, copy.saved, null, {
        onResult: showSaveFeedback,
      });
    }}>
      {model.stale && <p className="member-support-note" id="member-support-rights-unread">{t(unread ? "altHelpPages.alertPageUnread" : "altHelpPages.alertPageStale")}</p>}
      {newerSaved ? <>
        {actions}
        <NewerSavedChoice typing={typing} waiting={alertOut && alerting?.stored} saved={choiceItems(savedWork)} typed={choiceItems(work)}
          onSaved={() => goOnWith(savedWork)} onTyped={() => goOnWith(work)} />
      </> : <>
        <p className="member-support-muted">{t("altHelpPages.emergencyChecklistProgress", { checked: stepsChecked, total: scenarioText.steps.length })}</p>
        <div className="member-support-checklist">
          {scenarioText.steps.map((step, index) => <label className="member-support-check" key={step}>
            <input type="checkbox" checked={completed.includes(index)} onChange={() => toggle(index)} />
            <span><strong>{fill(copy.step, { n: index + 1 })}</strong>{step}</span>
          </label>)}
        </div>
        {oldRest[scenario.id] && !unread && <LongNotes title={t("altHelpPages.alertOldRest")}
          action={<button type="button" className="member-support-button member-support-button--secondary" onClick={closeOldRest}>{t("altHelpPages.alertOldRestClose")}</button>}>
          <p>{oldRest[scenario.id]}</p>
        </LongNotes>}
        {wentWithAlert && <LongNotes title={t("altHelpPages.savedWithAlert")}>
          {choiceItems(wentWithAlert).map(({ label, text }) => <p key={label}>{label}: {text || t("newerSaved.empty")}</p>)}
        </LongNotes>}
        <Field label={copy.notes} hint={copy.notesHint}>
          <textarea maxLength={4000} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
        {actions}
      </>}
    </form>
    {copyAllowed && !model.stale && <SupportCopy kind="rights" {...{ model, actor, adapter, busy, timeZone }} />}
  </section>;
}

// 25 requests stood in one
// 3,600 px column, open and decided mixed, each with an always-open staff row
// that repeated the note above it. Open requests now come first, a status
// filter heads the list, ten show a page, and the staff row opens from
// Update status.
const ACCOMMODATION_PAGE_SIZE = 10;
const ACCOMMODATION_STATUS_ORDER = ["submitted", "under_review", "approved", "denied", "withdrawn"];

// Open requests (submitted or under review) first; each group keeps the
// order the read returned.
function accommodationsInOrder(items) {
  const decided = (status) => (status === "submitted" || status === "under_review" ? 0 : 1);
  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => (decided(a.item.status) - decided(b.item.status)) || (a.index - b.index))
    .map(({ item }) => item);
}

// A
// changed request carries a "History (n)" fold under its reason, closed at
// first, the same for the member and on the staff desk. Each change, newest
// first, reads from and to, who recorded it by role, when in the reader's
// group zone, and its reason. The newest change's reason is the one on the
// card. Every other change's reason opens in words through the
// protected reveal path when the fold opens, once per change; while it opens
// the row says so, and a refusal or a reason that cannot be opened is named in
// words (the second with Try again), the fold and the other rows untouched.
// A database without the reveal yet names no change, so those read "Reason
// given".
function AccommodationHistory({ item, actor, adapter, copy, lang, timeZone, unlisted }) {
  const { regionalFormats } = useLang();
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState({ state: "loading", rows: [] });
  const listId = useId();
  const read = useEffectEvent(() => adapter.listAccommodationHistory(actor, item.id));
  // Opened reasons by change id; failed ids wait for Try again, and a
  // refusal holds for the request (it is one rule for the whole card).
  const [reveal, setReveal] = useState({ reasons: {}, failed: {}, refused: false });
  const readReasons = useEffectEvent(() => adapter.listAccommodationHistoryReasons(actor, item.id));
  useEffect(() => {
    let live = true;
    setHistory((current) => ({ state: "loading", rows: current.rows }));
    read().then(
      (rows) => { if (live) setHistory({ state: "ready", rows }); },
      () => { if (live) setHistory((current) => ({ state: "error", rows: current.rows })); },
    );
    return () => { live = false; };
  }, [item.id, item.status, item.staffNote, item.updatedAt, attempt]);
  const ready = history.state === "ready";
  const label = ready ? fill(copy.historyCount, { count: history.rows.length }) : copy.history;
  const rows = [...history.rows].reverse();
  // The card and its history are separate reads, so the
  // card's words go only on the change the card was read with: its status, at
  // its saved time (the transition writes both in one transaction). Changes in
  // one transaction share that time, so only the newest match (rows are newest
  // first, in the history's order) carries them; every other change reads
  // "Reason given".
  const ownIndex = item.staffNote && item.updatedAt
    ? rows.findIndex((row) => row.toStatus === item.status && row.changedAt === item.updatedAt)
    : -1;
  const statusLabel = (status) => machineLabel(copy.statuses, status, unlisted);
  const waiting = reveal.refused ? [] : rows
    .filter((row, index) => row.hasReason && row.id && index !== ownIndex && !Object.hasOwn(reveal.reasons, row.id) && !reveal.failed[row.id])
    .map((row) => row.id);
  const waitingKey = open ? waiting.join(",") : "";
  useEffect(() => {
    if (!waitingKey) return undefined;
    let live = true;
    const ids = waitingKey.split(",");
    readReasons().then(
      (entries) => {
        if (!live) return;
        const byId = new Map(entries.map((entry) => [entry.id, entry]));
        setReveal((current) => {
          const reasons = { ...current.reasons }, failed = { ...current.failed };
          for (const id of ids) {
            const entry = byId.get(id);
            if (entry && !entry.unavailable) reasons[id] = entry.reason;
            else failed[id] = true;
          }
          return { ...current, reasons, failed };
        });
      },
      (error) => {
        if (!live) return;
        setReveal((current) => (String(error?.code || "") === "42501"
          ? { ...current, refused: true }
          : { ...current, failed: { ...current.failed, ...Object.fromEntries(ids.map((id) => [id, true])) } }));
      },
    );
    return () => { live = false; };
  }, [waitingKey]);
  const reasonOf = (row, index) => {
    if (!row.hasReason) return null;
    if (index === ownIndex) return `${copy.reason} ${item.staffNote}`;
    if (!row.id) return copy.reasonGiven;
    if (reveal.refused) return copy.reasonRefused;
    if (Object.hasOwn(reveal.reasons, row.id)) return `${copy.reason} ${reveal.reasons[row.id]}`;
    if (reveal.failed[row.id]) {
      return <>{copy.reasonUnavailable}<Button variant="text" aria-label={copy.reasonRetry} onClick={() => setReveal((current) => ({ ...current, failed: {} }))}>{copy.historyRetry}</Button></>;
    }
    return <span role="status">{copy.reasonOpening}</span>;
  };
  return <div className="member-support-history">
    <Button variant="text" className="member-support-history__toggle" aria-expanded={open} aria-controls={listId} aria-label={fill(copy.historyFor, { label, name: item.memberLabel })} onClick={() => setOpen((value) => !value)}>{label}</Button>
    <div id={listId} hidden={!open}>{open && (history.state === "error"
      ? <p className="composer-not-sent" role="alert">{copy.historyFailed} <Button variant="text" onClick={() => setAttempt((value) => value + 1)}>{copy.historyRetry}</Button></p>
      : !ready ? <p className="member-support-note" role="status">{copy.historyLoading}</p>
        : rows.length === 0 ? <p className="member-support-note">{copy.historyEmpty}</p>
          : <ol className="member-support-history__list">{rows.map((row, index) => {
            const reason = reasonOf(row, index);
            return <li key={`${row.changedAt}-${index}`}>
              <span>{statusLabel(row.fromStatus)} <span aria-hidden="true">→</span><span className="sr-only"> {copy.historyTo} </span> {statusLabel(row.toStatus)}</span>
              {" · "}<span>{copy.recordedBy[row.role] || unlisted}</span>
              {" · "}<time dateTime={row.changedAt}>{memberStamp(row.changedAt, lang, copy.dateUnavailable, timeZone, regionalFormats)}</time>
              {reason && <>{" · "}<span>{reason}</span></>}
            </li>;
          })}</ol>)}</div>
  </div>;
}

function AccommodationCard({ item, model, actor, adapter, busy, commit, copy, unlisted, requestTypeLabel, lang, timeZone }) {
  const [editing, setEditing] = useState(false);
  const toggleRef = useRef(null);
  const formId = useId();
  const canUpdate = model.staff && model.supportAccess?.mode === "steward" && item.canReview === true && !["withdrawn"].includes(item.status);
  // A denial needs a written reason the
  // member reads. The status records where the request stands with the
  // employer; the employer decides it, not the union.
  const [draftStatus, setDraftStatus] = useState(item.status);
  const [reasonMissing, setReasonMissing] = useState(false);
  // The form remounts with the saved status each time it
  // opens, so the reason label, hint and alert start from that status too.
  const toggleEditing = () => {
    if (!editing) {
      setDraftStatus(item.status);
      setReasonMissing(false);
    }
    setEditing(!editing);
  };
  const noteRef = useRef(null);
  const hintId = useId();
  const denying = draftStatus === "denied";
  return <article className="member-support-card">
    <div className="member-support-card__heading"><div><strong>{item.memberLabel}</strong><span>{requestTypeLabel(item.requestType)} · {memberTimestampDay(item.submittedAt, lang, timeZone) || copy.dateUnavailable}</span></div><Chip tone={statusTone(item.status)} className="member-support-status" data-status={item.status}>{machineLabel(copy.statuses, item.status, unlisted)}</Chip></div>
    <p>{item.description}</p>
    {item.staffNote && <p className="member-support-note"><strong>{item.status === "denied" ? copy.reason : copy.staffUpdate}</strong> {item.staffNote}</p>}
    {item.status !== "submitted" && <AccommodationHistory item={item} actor={actor} adapter={adapter} copy={copy} lang={lang} timeZone={timeZone} unlisted={unlisted} />}
    {item.memberUserId === model.viewerUserId && ["submitted", "under_review"].includes(item.status) && <BusyButton pending={busy} type="button" className="member-support-button member-support-button--secondary" onClick={() => commit(
      () => adapter.transitionAccommodation(actor, { requestId: item.id, status: "withdrawn" }),
      copy.withdrawn,
    )}>{copy.withdraw}</BusyButton>}
    {canUpdate && <button ref={toggleRef} type="button" className="member-support-button member-support-button--secondary" aria-expanded={editing} aria-controls={formId} aria-label={editing ? undefined : fill(copy.editUpdateFor, { name: item.memberLabel })} onClick={toggleEditing}>{editing ? copy.cancelEdit : copy.editUpdate}</button>}
    {canUpdate && <div id={formId} hidden={!editing}>{editing && <form className="member-support-inline" onSubmit={(event) => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      if (data.get("status") === "denied" && !String(data.get("staffNote") || "").trim()) {
        setReasonMissing(true);
        noteRef.current?.focus();
        return;
      }
      commit(() => adapter.transitionAccommodation(actor, { requestId: item.id, status: data.get("status"), staffNote: data.get("staffNote") }), copy.statusUpdated, () => { setEditing(false); toggleRef.current?.focus(); });
    }}><select name="status" defaultValue={item.status} onChange={(event) => { setDraftStatus(event.target.value); setReasonMissing(false); }} aria-label={fill(copy.statusFor, { name: item.memberLabel })}><option value="under_review">{copy.statuses.under_review}</option><option value="approved">{copy.statuses.approved}</option><option value="denied">{copy.statuses.denied}</option></select><textarea ref={noteRef} name="staffNote" rows={2} maxLength={2000} defaultValue={item.staffNote} aria-required={denying || undefined} aria-invalid={reasonMissing || undefined} aria-describedby={denying ? hintId : undefined} onInput={() => setReasonMissing(false)} aria-label={fill(denying ? copy.reasonFor : copy.staffNoteFor, { name: item.memberLabel })} />{denying && <p id={hintId} className={reasonMissing ? "composer-not-sent" : "member-support-note"} role={reasonMissing ? "alert" : undefined}>{reasonMissing ? copy.denialReasonMissing : copy.denialReasonHint}</p>}<BusyButton pending={busy} className="member-support-button" type="submit">{copy.update}</BusyButton></form>}</div>}
  </article>;
}

// A write through the page's own commit, which needs a failure thrown.
async function sentOnce(send, value, write) {
  const { saved, error, result } = await send.send(value, write);
  if (!saved) throw error;
  return result;
}

// A request or note whose answer was lost is sent again by the adapter that sent
// it first: that one holds the key of those very words, so the server knows the
// repeat, also after the member left the page and came back. Changed words get a
// key of their own from it. It is kept with the words and dropped with them, and
// for these two writes it holds the key for as long (adapter.js).
function useFirstSender(adapter) {
  const first = useRef(null);
  return useMemo(() => ({
    kept: () => first.current,
    keep: (sender) => { first.current = sender ?? null; },
    use: () => (first.current ??= adapter),
  }), [adapter]);
}

// Saved by a visit before this one. After another tab of this page, that visit's
// commit still runs, refuses this one and reads the page again itself: so the
// receipt is given first.
function sentEarlier(commit, text, setFeedback) {
  setFeedback({ text, failed: false });
  commit(async () => {}, text, null, { onResult: setFeedback });
}

function AccommodationPanel({ model, actor, adapter, busy: working, commit, copy: viewCopy, timeZone }) {
  const { lang, t } = useLang();
  const copy = viewCopy.accommodations;
  const requestTypeLabel = (type) => Object.hasOwn(copy.types, type) ? copy.types[type] : copy.typeUnavailable;
  const [feedback, setFeedback] = useState(null);
  const receipt = feedback?.failed ? "" : feedback?.text;
  const [status, setStatus] = useState("");
  const shown = accommodationsInOrder(model.accommodations).filter((item) => !status || item.status === status);
  const paged = usePagedList(shown, ACCOMMODATION_PAGE_SIZE);
  const requestForm = useRef(null);
  // Sent again after a lost answer, the request may have arrived the first time
  // and be in other hands by now.
  const requestReceipt = (request) => (["under_review", "approved"].includes(request?.status)
    ? t("altHelpPages.requestAlreadyArrived", { status: machineLabel(copy.statuses, request.status, viewCopy.unlisted) }) : copy.submitted);
  const sender = useFirstSender(adapter);
  const requestSend = useKeptSend("support.accommodation", {
    read: () => {
      const { requestType, description } = requestForm.current?.elements ?? {};
      return description?.value.trim() ? { requestType: requestType.value, description: description.value, sender: sender.kept() } : null;
    },
    restore: (kept) => { sender.keep(kept.sender); for (const name of ["requestType", "description"]) requestForm.current.elements[name].value = kept[name]; },
    label: () => t("altHelpPages.leaveAccommodation"),
    reset: () => { sender.keep(null); requestForm.current?.reset(); },
    same: (a, b) => a.requestType === b.requestType && a.description === b.description,
    ended: ({ saved, error, result }, { description }, elsewhere) => {
      if (saved) sender.keep(null);
      if (saved && requestForm.current?.elements.description.value === description) requestForm.current.reset();
      if (!elsewhere) return;
      if (saved) sentEarlier(commit, requestReceipt(result), setFeedback);
      else setFeedback({ text: failureNotice(error, viewCopy, viewCopy.saveFailed, t), failed: true });
    },
  });
  const busy = working || requestSend.waiting;
  const requestKey = "support-accommodation-new";
  useStepUpText(requestKey, () => {
    const { requestType, description } = requestForm.current?.elements ?? {};
    return description?.value.trim() ? { requestType: requestType.value, description: description.value } : null;
  }, (kept) => {
    const { requestType, description } = requestForm.current?.elements ?? {};
    if (!description || description.value) return;
    requestType.value = kept.requestType;
    description.value = kept.description;
  });
  if (model.supportAccess?.mode === "totals") return <SupportTotalsPanel model={model} title={copy.title} metric="accommodations" />;
  return <section className="member-support-panel" aria-labelledby="member-support-accommodation-title">
    <div className="member-support-panel__heading">
      <div><p className="member-support-eyebrow">{copy.eyebrow}</p><h2 id="member-support-accommodation-title">{copy.title}</h2></div>
      <span className="member-support-status">{fill(copy.openCount, { count: model.accommodationSummary.open })}</span>
    </div>
    <SupportAccessNotice model={model} />
    <p className="member-support-note">{copy.employerNote}</p>
    <form ref={requestForm} className="member-support-form member-support-form--compact" onSubmit={(event) => {
      event.preventDefault();
      if (requestSend.waiting) return;
      const request = Object.fromEntries(new FormData(event.currentTarget));
      commit(() => sentOnce(requestSend, request, () => duringTypedTextWrite(requestKey, () => sender.use().createAccommodation(actor, request),
        { sent: (typed) => typed.description === request.description })), requestReceipt, null, { onResult: setFeedback });
    }}>
      <Field label={copy.requestType}><select name="requestType" required>{ACCOMMODATION_TYPES.map((type) => <option value={type} key={type}>{requestTypeLabel(type)}</option>)}</select></Field>
      <Field label={copy.description} hint={copy.descriptionHint}>
        <textarea name="description" required minLength={1} maxLength={4000} />
      </Field>
      <BusyButton pending={busy} className="member-support-button" type="submit">{copy.submit}</BusyButton>
      <p className={receipt ? "member-support-note" : "sr-only"} aria-live="polite" aria-atomic="true">{receipt}</p>
      {feedback?.failed && <p className="composer-not-sent" role="alert">{feedback.text}</p>}
    </form>
    {model.accommodations.length > 0 && <div className="member-support-handoff-filter"><p className="member-support-handoff-filter__title">{copy.listTitle}<span className="member-support-handoff-filter__count">{shown.length}</span></p><label>{copy.status}<select value={status} onChange={(event) => { setStatus(event.target.value); paged.setPage(1); }}>{["", ...ACCOMMODATION_STATUS_ORDER].map((value) => <option value={value} key={value || "all"}>{value ? copy.statuses[value] : copy.allStatuses}</option>)}</select></label></div>}
    <div className="member-support-list">
      {model.accommodations.length === 0 ? <Empty title={copy.empty[0]} body={copy.empty[1]} /> : paged.rows.map((item) => <AccommodationCard key={item.id} item={item} model={model} actor={actor} adapter={adapter} busy={busy} commit={commit} copy={copy} unlisted={viewCopy.unlisted} requestTypeLabel={requestTypeLabel} lang={lang} timeZone={timeZone} />)}
    </div>
    {paged.total > paged.pageSize && <Pager total={paged.total} page={paged.page} pageSize={paged.pageSize} onPageChange={paged.setPage} labels={{ navigation: copy.pages }} />}
  </section>;
}

function HrContactPanel({ model, actor, client, directorySent, chapterWrite, onNotice, adapter, busy: working, commit, copy: viewCopy, timeZone, entryZone, copyAllowed }) {
  const { lang, t, regionalFormats } = useLang();
  const copy = viewCopy.hr;
  const followUpHintId = useId();
  const directory = model.hrDirectory;
  const [disposition, setDisposition] = useState(HR_CONTACT_DISPOSITIONS[0]);
  const [followUpOn, setFollowUpOn] = useState("");
  const [feedback, setFeedback] = useState(null);
  const receipt = feedback?.failed ? "" : feedback?.text;
  const followUpRequired = disposition === "follow_up_due";
  const totalsOnly = model.supportAccess?.mode === "totals";
  const contactForm = useRef(null);
  // When the contact happened: the moment, on the clock the list below shows. It starts at now, and text that clock could not read stays text.
  const [occurredAt, setOccurredAt] = useState(() => minuteInstant(Date.now()));
  const occurredClockId = useId();
  const latestOccurredAt = useRef(occurredAt);
  latestOccurredAt.current = occurredAt;
  const contactValues = () => (contactForm.current ? { ...Object.fromEntries(new FormData(contactForm.current)), occurredAt: latestOccurredAt.current } : {});
  const emptyContact = () => { contactForm.current?.reset(); setOccurredAt(minuteInstant(Date.now())); setDisposition(HR_CONTACT_DISPOSITIONS[0]); setFollowUpOn(""); };
  const sender = useFirstSender(adapter);
  const contactSend = useKeptSend("support.hr", {
    read: () => { const typed = contactValues(); return typed.purpose?.trim() || typed.note?.trim() ? { ...typed, sender: sender.kept() } : null; },
    restore: (kept) => {
      sender.keep(kept.sender);
      const fields = contactForm.current.elements;
      for (const name of ["memberUserId", "channel", "purpose", "note"]) if (fields.namedItem(name)) fields.namedItem(name).value = kept[name] ?? "";
      setOccurredAt(kept.occurredAt ?? "");
      setDisposition(kept.disposition);
      setFollowUpOn(kept.followUpOn);
    },
    label: () => t("altHelpPages.leaveHr"),
    reset: () => { sender.keep(null); emptyContact(); },
    same: (a, b) => JSON.stringify({ ...a, sender: null }) === JSON.stringify({ ...b, sender: null }),
    ended: ({ saved, error }, value, elsewhere) => {
      if (saved) sender.keep(null);
      const now = contactValues();
      if (saved && now.purpose === value.purpose && now.note === value.note) emptyContact();
      if (!elsewhere) return;
      if (saved) sentEarlier(commit, copy.contactSaved, setFeedback);
      else setFeedback({ text: failureNotice(error, viewCopy, viewCopy.saveFailed, t), failed: true });
    },
  });
  const busy = working || contactSend.waiting;
  const contactKey = "support-hr-contact-new";
  useStepUpText(contactKey, () => {
    const typed = contactValues();
    return typed.purpose?.trim() || typed.note?.trim() ? typed : null;
  }, (kept) => {
    const fields = contactForm.current?.elements;
    if (!fields) return;
    for (const name of ["channel", "purpose", "note"]) fields.namedItem(name).value = kept[name];
    setOccurredAt(kept.occurredAt);
    setDisposition(kept.disposition);
    setFollowUpOn(kept.followUpOn);
  });
  return <section className="member-support-panel" aria-labelledby="member-support-hr-title">
    <div className="member-support-panel__heading"><div><p className="member-support-eyebrow">{copy.eyebrow}</p><h2 id="member-support-hr-title">{copy.title}</h2></div></div>
    {directory ? <article className="member-support-card member-support-directory">
      <div><strong>{directory.name || copy.directoryName}</strong><span>{[directory.title, directory.department].filter(Boolean).join(" · ")}</span></div>
      <div className="member-support-actions">{directory.phone && <a className="member-support-button member-support-button--secondary" href={`tel:${directory.phone.replace(/\s/g, "")}`}>{copy.call}</a>}{directory.email && <a className="member-support-button member-support-button--secondary" href={`mailto:${directory.email}`}>{copy.email}</a>}</div>
      {directory.hours && <p><strong>{copy.hours}</strong> {directory.hours}</p>}{directory.notes && <p>{directory.notes}</p>}
    </article> : <Empty title={copy.emptyDirectory[0]} body={copy.emptyDirectory[1]} />}
    {totalsOnly ? <SupportTotalsPanel model={model} title={copy.historyTitle || copy.title} metric="hrContacts" /> : <SupportAccessNotice model={model} />}
    {!totalsOnly && <><form ref={contactForm} className="member-support-form member-support-form--grid" onSubmit={(event) => {
      event.preventDefault(); if (contactSend.waiting || (followUpRequired && !followUpOn) || !entryZone || !occurredAt || unresolvedTime(occurredAt)) return; const form = event.currentTarget; const data = new FormData(form);
      commit(() => sentOnce(contactSend, contactValues(), () => duringTypedTextWrite(contactKey, async () => sender.use().recordHrContact(actor, {
        memberUserId: data.get("memberUserId") || null,
        channel: data.get("channel"), purpose: data.get("purpose"),
        disposition: data.get("disposition"), note: data.get("note"),
        occurredAt, followUpOn: data.get("followUpOn") || null,
      }), { sent: (typed) => typed.purpose === data.get("purpose") && typed.note === data.get("note") })), copy.contactSaved, null, {
        onResult: (result) => {
          if (!form.isConnected) return false;
          setFeedback(result);
        },
      });
    }}>
      <h3>{copy.recordContact}</h3>
      {model.staff && <Field label={copy.member}><select name="memberUserId" required><option value="">{copy.chooseMember}</option>{model.mentorshipDirectory.filter((person) => person.userId === model.viewerUserId || model.hrTargets.includes(person.userId)).map((person) => <option value={person.userId} key={person.userId}>{person.label}</option>)}</select></Field>}
      <Field label={copy.channel}><select name="channel" required>{["email", "phone", "meeting", "letter", "portal", "other"].map((item) => <option value={item} key={item}>{machineLabel(copy.channels, item, viewCopy.unlisted)}</option>)}</select></Field>
      <Field label={copy.purpose}><input name="purpose" required maxLength={240} /></Field>
      <Field label={copy.disposition}><select name="disposition" required value={disposition} onChange={(event) => setDisposition(event.target.value)}>{HR_CONTACT_DISPOSITIONS.map((item) => <option value={item} key={item}>{machineLabel(copy.dispositions, item, viewCopy.unlisted)}</option>)}</select></Field>
      <Field label={copy.when}><GroupInstantInput name="occurredAt" value={occurredAt} onChange={setOccurredAt} zone={entryZone} noteId={occurredClockId} required /></Field>
      <GroupClockNote id={occurredClockId} zone={entryZone} className="member-support-field--wide" />
      <Field label={copy.followUpDate} hint={followUpRequired ? copy.followUpRequired : null} hintId={followUpHintId}><input name="followUpOn" type="date" required={followUpRequired} aria-describedby={followUpRequired ? followUpHintId : undefined} value={followUpOn} onChange={(event) => setFollowUpOn(event.target.value)} /></Field>
      {/* The note and Save take the form's full
          width, so the two columns end together instead of leaving a hole
          under Follow-up date. */}
      <Field label={copy.note} wide><textarea name="note" maxLength={4000} /></Field>
      <div className="member-support-form__actions">
        {/* blocked-control: the Follow-up date field's hint says to enter a date when Follow-up due is chosen, and describes this button. */}
        <BusyButton pending={busy} disabled={followUpRequired && !followUpOn} aria-describedby={followUpRequired && !followUpOn ? followUpHintId : undefined} className="member-support-button" type="submit">{copy.saveContact}</BusyButton>
        <p className={receipt ? "member-support-note" : "sr-only"} aria-live="polite" aria-atomic="true">{receipt}</p>
        {feedback?.failed && <p className="composer-not-sent" role="alert">{feedback.text}</p>}
      </div>
    </form>
    {copyAllowed && <SupportCopy kind="hr" {...{ model, actor, adapter, busy, timeZone }} />}
    <div className="member-support-list">{model.hrContacts.length === 0 ? <Empty title={copy.emptyHistory[0]} body={copy.emptyHistory[1]} /> : model.hrContacts.map((item) => <article className="member-support-card" key={item.id}><div className="member-support-card__heading"><div><strong>{item.memberLabel}</strong><span>{machineLabel(copy.channels, item.channel, viewCopy.unlisted)} · {memberStamp(item.occurredAt, lang, copy.dateUnavailable, timeZone, regionalFormats)}</span></div><Chip tone={statusTone(item.disposition)} className="member-support-status" data-status={item.disposition}>{machineLabel(copy.dispositions, item.disposition, viewCopy.unlisted)}</Chip></div><p>{item.purpose}</p>{item.note && <p className="member-support-note">{item.note}</p>}{item.followUpOn && <small>{fill(copy.followUp, { date: formatCalendarDay(item.followUpOn, lang) || copy.dateUnavailable })}</small>}</article>)}</div>
    </>}
    {/* The HR directory settings close the page instead of
        splitting the contact form from its history. */}
    {model.configurationStaff && <details className="member-support-disclosure"><summary>{copy.configureDirectory}</summary><HrDirectorySettings key={model.organizationId} {...{ model, actor, client, directorySent, adapter, busy, commit, chapterWrite, onNotice, copy: viewCopy }} /></details>}
  </section>;
}

// The stored directory the form starts from and follows. The workspace
// read leaves a hidden directory out, so its details are read here, and the
// form opens only once they are known: a blank start would take them for a
// colleague's change, and a save could wipe what the person was never shown.
function HrDirectorySettings({ model, client, directorySent, copy: viewCopy, ...form }) {
  const { t } = useLang();
  const copy = viewCopy.hr;
  const hidden = !model.hrDirectory && model.hrDirectoryHidden;
  const [load, setLoad] = useState({ row: null, failures: 0, trying: hidden, ended: null, renews: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!hidden) { setLoad({ row: null, failures: 0, trying: false, ended: null }); return undefined; }
    let live = true;
    const failed = (ended, renews = false) => { if (live) setLoad((current) => ({ ...current, failures: current.failures + 1, trying: false, ended, renews })); };
    setLoad((current) => ({ ...current, trying: true }));
    readHrDirectory(client, model.organizationId)
      // A directory is never removed. The table gives no row, and no error, when the role
      // or the second step is missing or another union is open: it does not say which.
      .then((row) => { if (!row) failed("noRow", true); else if (live) setLoad({ row, failures: 0, trying: false, ended: null }); })
      // An expired sign-in can renew itself in place, and nothing else reads again then.
      .catch((error) => failed(accessRefusalKey(error), ["PGRST301", "PGRST303"].includes(error?.code) && /\bjwt expired\b/i.test(error?.message ?? "")));
    return () => { live = false; };
  }, [hidden, client, model, attempt]);
  const shownRow = useMemo(() => (hidden ? null : hrDirectoryValues(model.hrDirectory)), [hidden, model.hrDirectory]);
  const lastRef = useRef(null);
  const latest = (hidden ? load.row : shownRow) ?? lastRef.current;
  useEffect(() => { lastRef.current = latest; }, [latest]);
  const retries = !load.ended || load.renews || load.ended === "stepUp.notice";
  const reason = useRef(null);
  // Try again was pressed and is gone: the focus was on that button.
  useEffect(() => { if (attempt > 0 && load.failures && !retries) reason.current?.focus(); }, [attempt, load.failures, retries]);
  if (latest) return <HrDirectoryForm kept={directorySent} read={latest} focusFirst={attempt > 0} {...{ model, client, copy: viewCopy, ...form }} />;
  if (!load.failures) return <p className="member-support-note" role="status">{copy.directoryLoading}</p>;
  // The button stays, busy, while it reads again, so the focus stays with it;
  // each failure is a new alert, so it is announced again. Where the sign-in or
  // the access ended, that is said, and a try that cannot help is not offered.
  const said = !load.ended ? copy.directoryLoadFailed : load.ended === "noRow" ? copy.directoryNoRowOpen : t(load.ended);
  return <div className="composer-not-sent">
    <span key={load.failures} ref={reason} tabIndex={-1} role="alert">{said}</span>{retries && <> <Button variant="text" pending={load.trying} onClick={() => setAttempt((value) => value + 1)}>{viewCopy.retry}</Button></>}
  </div>;
}

// The save function replaces the whole directory, so a save first reads
// what is stored, sends the stored value of every field the person left alone,
// and stops when somebody else changed a field the person changed too: the form
// says so, shows the newer value, and keeps what was entered to save again. A
// change that lands between that read and the write is refused by the database,
// which gets the time of what was read; the form then reads again and goes by the
// same rule. One without that comparison yet replaces it, as before.
// The function also picks the organization itself, the one selected as it runs,
// so the read and the write go through `chapterWrite` as one: a switch in this
// window waits for both, and no save starts while one is under way. A switch on
// another device is refused by the database as well.
const HR_SAVE_TRIES = 3;

// The sign-in or the access ended: the reason to name, not a try again. Null for
// anything else, and for the demo's own refusal.
function accessRefusalKey(error) {
  if (sharedDemoPracticeRefusalKey(error)) return null;
  if (isStepUpRequired(error)) return "stepUp.notice";
  if (isSignInRefusal(error) || error?.message === "mfa required" || /^PGRST30[1-3]$/.test(error?.code ?? "")) return "rpcError.authenticationRequired";
  return error?.code === "42501" ? "rpcError.notPermitted" : null;
}

function HrDirectoryForm({ kept, read, focusFirst, model, actor, client, adapter, busy, commit, chapterWrite, onNotice, copy: viewCopy }) {
  const { lang, t } = useLang();
  const copy = viewCopy.hr;
  const clashId = useId();
  const [edit, setEdit] = useState(() => startEdit(read));
  const [feedback, setFeedback] = useState(null);
  const formRef = useRef(null);
  // Opened by Try again: the focus was on that button.
  useEffect(() => { if (focusFirst) formRef.current?.querySelector("input")?.focus(); }, [focusFirst]);
  // What this form has sent without an answer: never somebody else's change.
  const [sent] = useState(() => rememberSent(kept));
  useEffect(() => { setEdit(sent.follow(read)); }, [read, sent]);
  const enter = (name) => (event) => {
    const value = name === "enabled" ? event.target.checked : event.target.value;
    setEdit((current) => enterField(current, name, value));
  };
  const labelOf = (name) => (name === "enabled" ? copy.directoryEnabled : name === "notes" ? copy.notes : machineLabel(copy.fields, name, viewCopy.unlisted));
  const clashes = newerFields(edit), theirs = storedToName(edit);
  const clashText = (name) => (name === "enabled" ? (theirs.enabled ? copy.directoryClashOn : copy.directoryClashOff)
    : theirs[name] ? copy.directoryClash : copy.directoryClashBlank);
  const field = (name) => ({ name, value: edit.draft[name], onChange: enter(name), "aria-describedby": clashes.includes(name) ? `${clashId}-${name}` : undefined });

  const readStored = async () => {
    let stored;
    try { stored = await readHrDirectory(client, model.organizationId); } catch (failure) {
      if (accessRefusalKey(failure)) throw failure;
      throw new Error("hr_directory_unchecked", { cause: failure });
    }
    // A directory is never removed: this person may not read it now.
    if (!stored && (model.hrDirectory || model.hrDirectoryHidden)) throw new Error("hr_directory_no_row");
    return stored;
  };
  // One read and one save. `changed` is null when the database refused the save
  // because the directory had changed since that read; nothing is written then.
  const saveOnce = async (entered) => {
    const stored = await readStored();
    const now = stored ?? {};
    const back = sent.changedBack(now);
    const checked = checkBeforeSave(sent.own(entered, now), now);
    setEdit(sent.take(now));
    // What was left as somebody else had changed it and no answer has named yet. It
    // stays with the page: this form is gone as soon as another part is opened.
    // A form opened while the save that named it was still running has not heard that: the
    // page remembers the value each name was given for, so it is not news a second time.
    const named = kept.named ?? {};
    const unnamed = [...new Set([...(kept.unnamed ?? []), ...checked.edit.kept.filter((name) => !(name in named) || named[name] !== now[name])])];
    kept.unnamed = unnamed;
    if (back) { sent.clear(); throw new Error("hr_directory_unclear"); }
    if (checked.clashes.length) throw new Error("hr_directory_changed");
    const set = changedFields(checked.edit);
    if (set.length) {
      sent.add(checked.edit, now, checked.edit.draft);
      // A field this save sets is the person's own if the answer is lost.
      kept.unnamed = unnamed.filter((name) => !set.includes(name));
      kept.named = Object.fromEntries(Object.entries(named).filter(([name]) => !set.includes(name)));
      try { await adapter.saveHrDirectory(actor, checked.edit.draft, stored); } catch (failure) {
        sent.refused(failure);
        if (isServerRefusal(failure)) Object.assign(kept, { unnamed, named });
        if (failure?.code !== "PT409") throw failure;
        if (failure.details === "hr_directory_other_organization") throw new Error("hr_directory_other_union", { cause: failure });
        return { changed: null, edit: checked.edit };
      }
      sent.confirmed();
    }
    // Named once, with this answer. Not one the person has set since.
    const told = unnamed.filter((name) => !set.includes(name));
    kept.unnamed = [];
    kept.named = { ...kept.named, ...Object.fromEntries(told.map((name) => [name, now[name]])) };
    const others = (names) => names.filter((name) => !unnamed.includes(name));
    setEdit((current) => ({ ...(set.length ? savedEdit(current, checked.edit.draft) : current), kept: others(current.kept), untold: others(current.untold) }));
    return { changed: set.length > 0, kept: told };
  };
  const save = async () => {
    let entered = edit;
    for (let tries = 0; tries < HR_SAVE_TRIES; tries += 1) {
      const result = await saveOnce(entered);
      if (result.changed !== null) return result;
      entered = result.edit;
    }
    throw new Error("hr_directory_changed");
  };
  const saved = ({ changed, kept }) => {
    if (!changed && !kept.length) return copy.directoryUnchanged;
    const fields = new Intl.ListFormat(lang, { type: "conjunction" }).format(kept.map((name) => fill(copy.fieldName, { field: labelOf(name) })));
    return [changed ? copy.directorySaved : "", kept.length ? fill(copy.directoryKept, { fields }) : ""].filter(Boolean).join(" ");
  };
  const refusal = (error) => ({
    hr_directory_changed: formRef.current ? copy.directoryChanged : copy.directoryChangedAway,
    hr_directory_unchecked: copy.directoryUnchecked,
    hr_directory_unclear: sharedEditText(lang, "unclear"),
    hr_directory_no_row: copy.directoryNoRow,
    hr_directory_other_union: copy.directoryOtherUnion,
    [CHAPTER_SWITCH_IN_PROGRESS]: copy.directorySwitching,
  })[error?.message] ?? (accessRefusalKey(error) ? t(accessRefusalKey(error)) : undefined);

  return <form ref={formRef} className="member-support-form member-support-form--grid" onSubmit={(event) => {
    event.preventDefault();
    const form = event.currentTarget;
    commit(() => chapterWrite(save), saved, null, { failureText: refusal, onResult: (result) => {
      if (form.isConnected) { setFeedback(result); return undefined; }
      // The form is gone, and maybe the whole page: the app says it was not saved.
      if (!result?.failed) return false;
      onNotice(result.text, null, { failure: true });
      return undefined;
    } });
  }}>
    {["name", "title", "department", "email", "phone", "hours"].map((name) => <Field label={labelOf(name)} key={name}><input {...field(name)} maxLength={name === "email" ? 320 : name === "hours" ? 500 : 160} type={name === "email" ? "email" : "text"} /></Field>)}
    <Field label={copy.notes}><textarea {...field("notes")} maxLength={2000} /></Field>
    <label className="member-support-check-field"><input type="checkbox" name="enabled" checked={edit.draft.enabled} onChange={enter("enabled")} aria-describedby={clashes.includes("enabled") ? `${clashId}-enabled` : undefined} /> {copy.directoryEnabled}</label>
    <p className="member-support-muted">{copy.directoryEnabledHelp}</p>
    <div className="member-support-form__actions">
      {clashes.map((name) => <p key={name} id={`${clashId}-${name}`} className="composer-not-sent" role="alert">{fill(clashText(name), { field: labelOf(name), now: theirs[name] })}</p>)}
      {/* The second half of a double click never saves: a newer value the first
          half has just shown could not have been read yet. */}
      <BusyButton pending={busy} className="member-support-button" type="submit" onClick={(event) => { if (event.detail > 1) event.preventDefault(); }}>{copy.saveDirectory}</BusyButton>
      <p className={feedback && !feedback.failed ? "member-support-note" : "sr-only"} aria-live="polite" aria-atomic="true">{feedback && !feedback.failed ? feedback.text : ""}</p>
      {feedback?.failed && <p className="composer-not-sent" role="alert">{feedback.text}</p>}
    </div>
  </form>;
}

// The Union Ground starting list for an organization with no active step of
// its own: static guidance with no progress, so nothing is written for it.
// Members only ever receive active steps (get_member_support_workspace), so a
// member cannot tell "none added" from "all turned off"; the note is true for
// both.
// BUG-UG-ONBOARDING-LINKS-PRESERVE-WORKSPACE-CONTEXT-20261020: each
// built-in step is a StateRouteLink, so an ordinary click hops in place through
// the shell's navigate (keeping the demo or embed context the href also
// carries) and a modified click stays the browser's.
const DEFAULT_STEP_VIEWS = Object.freeze({ "/m": "today", "/m/settings": "settings", "/m/rights": "rights" });

function DefaultOnboardingProgram({ copy, onNavigate = null }) {
  const { t } = useLang();
  const rightsGuide = t("nav.knowRights");
  const stewardFinder = t("nav.findSteward");
  const chapter = inlineTerm(t("connectionSuggestions.chapter"));
  return <div className="member-support-default-program">
    <h3>{copy.title}</h3>
    <p className="member-support-muted">{fill(copy.note, { chapter })}</p>
    <div className="member-support-checklist">{copy.steps.map(([title, description, href], index) => <StateRouteLink className="member-support-check member-support-check--link" path={href} view={DEFAULT_STEP_VIEWS[href] ?? "today"} onNavigate={onNavigate} key={title}><span className="member-support-check__marker" aria-hidden="true">{index + 1}</span><span><strong>{title}</strong>{fill(description, { rightsGuide, stewardFinder, chapter })}</span></StateRouteLink>)}</div>
  </div>;
}

function onboardingStatusLabel(copy, status) {
  return Object.hasOwn(copy.statuses, status) ? copy.statuses[status] : copy.statusUnavailable;
}

// `coachMark` is
// the guide engine's proposed coach mark for the next step's Complete button:
// it renders inline under that button only when its anchor is this step.
function OnboardingPanel({ model, actor, client, chapterWrite, onNotice, adapter, busy, commit, copy: viewCopy, onNavigate = null, coachMark = null, guideSwitches = null }) {
  const copy = viewCopy.onboarding;
  const completed = new Set(model.onboardingPlan?.completedStepIds || []);
  const next = model.onboardingProgram.find((step) => step.active && !completed.has(step.id));
  const started = new Set(model.onboardingRoster.map((item) => item.memberUserId).filter(Boolean));
  const startable = model.mentorshipDirectory.filter((person) => !started.has(person.userId));
  const hasActiveStep = model.onboardingProgram.some((step) => step.active);
  return <section className="member-support-panel" aria-labelledby="member-support-onboarding-title">
    <div className="member-support-panel__heading"><div><p className="member-support-eyebrow">{copy.eyebrow}</p><h2 id="member-support-onboarding-title">{copy.title}</h2></div><span className="member-support-status">{model.onboardingPlan ? onboardingStatusLabel(copy, model.onboardingPlan.status) : copy.notAssigned}</span></div>
    {!hasActiveStep ? <DefaultOnboardingProgram copy={copy.defaultProgram} onNavigate={onNavigate} /> : <div className="member-support-checklist">{model.onboardingProgram.filter((step) => step.active).map((step, index) => <div className="member-support-check member-support-check--static" key={step.id}><span className="member-support-check__marker" aria-hidden="true">{completed.has(step.id) ? "✓" : index + 1}</span><span><strong>{step.title}</strong>{step.description}</span></div>)}</div>}
    {!model.onboardingPlan && hasActiveStep && <BusyButton pending={busy} className="member-support-button" type="button" onClick={() => commit(() => adapter.startOnboarding(actor), copy.started)}>{copy.startPlan}</BusyButton>}
    {model.onboardingPlan && next && <BusyButton pending={busy} className="member-support-button" type="button" data-guide-anchor="next-step" aria-describedby={coachMark?.anchor === `next-step:${next.id}` ? coachMark.describedBy : undefined} onClick={() => commit(() => adapter.completeOnboardingStep(actor, next.id), copy.stepCompleted)}>{fill(copy.completeStep, { title: next.title })}</BusyButton>}
    {model.onboardingPlan && next && coachMark?.anchor === `next-step:${next.id}` && coachMark.element}
    {model.configurationStaff && <details className="member-support-disclosure"><summary>{copy.manage}</summary><OnboardingSetupSection {...{ program: model.onboardingProgram, organizationId: model.organizationId, client, chapterWrite, onNotice, actor, adapter, busy, commit, viewCopy: copy, guideSwitches }}>{!hasActiveStep && <p className="member-support-muted">{copy.defaultProgram.staffNote}</p>}<form key={model.onboardingProgram.length} className="member-support-form member-support-form--grid" onSubmit={(event) => {
      event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
      commit(() => adapter.saveOnboardingStep(actor, { title: data.get("title"), description: data.get("description"), position: data.get("position"), active: true }), copy.stepSaved, () => form.reset());
    }}><Field label={copy.stepTitle}><input name="title" required maxLength={160} /></Field><Field label={copy.position}><input name="position" type="number" min="0" max="1000" required defaultValue={nextStepPosition(model.onboardingProgram) ?? ""} /></Field><Field label={copy.description}><textarea name="description" maxLength={2000} /></Field><BusyButton pending={busy} className="member-support-button" type="submit">{copy.addStep}</BusyButton></form>
      </OnboardingSetupSection>
      <MemberGuidePreview program={model.onboardingProgram} guideSwitches={guideSwitches} />
      <h3>{copy.startMemberPlan}</h3>{startable.length === 0 ? <p className="member-support-muted">{copy.noStartableMembers}</p> : <form className="member-support-inline" onSubmit={(event) => {
      event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
      commit(() => adapter.startOnboarding(actor, data.get("memberUserId")), copy.memberStarted, () => form.reset());
    }}><select name="memberUserId" required defaultValue="" aria-label={copy.memberToStart}><option value="">{copy.chooseMember}</option>{startable.map((person) => <option value={person.userId} key={person.userId}>{person.label}</option>)}</select><BusyButton pending={busy} disabled={!hasActiveStep} disabledReason={copy.startNeedsActiveStep} className="member-support-button" type="submit">{copy.startMemberPlan}</BusyButton></form>}<OnboardingOversight {...{ model, actor, adapter, busy, commit, copy }} /></details>}
  </section>;
}

// REQ-UG-ONBOARDING-AUTO-ASSIGN-AND-STEWARD-OVERSIGHT-20261001: the staff
// roster with the organization's stalled flag and audited complete / skip /
// reset. Before the oversight RPC answers (or if it cannot), the plain roster
// from the workspace stays on screen.
function OnboardingOversight({ model, actor, adapter, busy, commit, copy }) {
  const [oversight, setOversight] = useState(null);
  useEffect(() => {
    let cancelled = false;
    adapter.loadOnboardingOversight(actor)
      .then((next) => { if (!cancelled) setOversight(next.state === "ready" ? next : null); })
      .catch(() => { if (!cancelled) setOversight(null); });
    return () => { cancelled = true; };
  }, [adapter, actor, model]);
  if (!oversight) {
    return <div className="member-support-list">{model.onboardingRoster.map((item) => <article className="member-support-card" key={item.id}><div className="member-support-card__heading"><strong>{item.memberLabel}</strong><Chip tone={statusTone(item.status)} className="member-support-status" data-status={item.status}>{onboardingStatusLabel(copy, item.status)}</Chip></div><small>{fill(copy.stepsComplete, { completed: (item.completedStepIds || []).length, total: model.onboardingProgram.filter((step) => step.active).length })}</small></article>)}</div>;
  }
  return <section className="member-support-list" aria-labelledby="member-support-onboarding-oversight-title">
    <h3 id="member-support-onboarding-oversight-title">{copy.oversightTitle}</h3>
    {!oversight.staffOverridesEnabled && <p className="member-support-muted">{copy.overridesOff}</p>}
    {oversight.memberCount > oversight.members.length && <p className="member-support-muted">{fill(copy.rosterTruncated, { shown: oversight.members.length, total: oversight.memberCount })}</p>}
    <OnboardingProgressSummary oversight={oversight} />
    <OnboardingChapterProgress oversight={oversight} />
    <OnboardingProgressPeople members={oversight.members} memberCount={oversight.memberCount} stalledFlag={oversight.stalledFlagEnabled} renderRow={(row) => <OnboardingOversightRow key={row.planId} {...{ row, oversight, actor, adapter, busy, commit, copy }} />} />
  </section>;
}

function OnboardingOversightRow({ row, oversight, actor, adapter, busy, commit, copy }) {
  const { t } = useLang();
  const [stepId, setStepId] = useState("");
  const [skipping, setSkipping] = useState(false);
  const skipReasonId = useId();
  const open = openOnboardingSteps(oversight, row);
  const change = (action, success, reason = null) => commit(
    () => adapter.updateMemberOnboarding(actor, { planId: row.planId, action, stepId: action === "reset" ? null : stepId, reason }),
    success,
    () => { setStepId(""); setSkipping(false); },
  );
  return <article className={`member-support-card${row.stalled ? " member-support-card--attention" : ""}`}>
    <div className="member-support-card__heading">
      <strong>{row.memberLabel}</strong>
      <Chip tone={statusTone(row.status)} className="member-support-status" data-status={row.status}>{onboardingStatusLabel(copy, row.status)}</Chip>
      {row.stalled && <span className="member-support-status member-support-status--warning">{copy.stalled}</span>}
    </div>
    <small>{fill(copy.progress, { completed: row.completedSteps, total: oversight.totalSteps, percent: row.percentComplete })}</small>
    {row.stalled && <small>{fill(copy.stalledDetail, { percent: oversight.stalledBelowPercent, days: oversight.stalledAfterDays })}</small>}
    {row.autoEnrolled && <small>{copy.autoEnrolled}</small>}
    {row.status !== "completed" && open.length > 0 && <small>{t("onboardingAdmin.progress.nextStep", { title: open[0].title })}</small>}
    {oversight.staffOverridesEnabled && <div className="member-support-inline">
      {open.length > 0 && <select value={stepId} onChange={(event) => { setStepId(event.target.value); setSkipping(false); }} aria-label={fill(copy.stepFor, { name: row.memberLabel })}>
        <option value="">{copy.chooseStep}</option>
        {open.map((step) => <option key={step.id} value={step.id}>{step.title}</option>)}
      </select>}
      {open.length > 0 && <BusyButton type="button" className="member-support-button" pending={busy} disabled={!stepId} disabledReason={copy.chooseStepFirst} onClick={() => change("complete", copy.stepMarkedComplete)}>{copy.markComplete}</BusyButton>}
      {open.length > 0 && (
        <>{/* blocked-control: the same reason, "Choose a step to continue.", shows under Mark complete beside it; a hidden copy describes this button for a screen reader. */}
        <BusyButton type="button" className="member-support-button member-support-button--secondary" pending={busy} disabled={!stepId} aria-describedby={!stepId ? skipReasonId : undefined} aria-expanded={skipping} onClick={() => setSkipping(true)}>{copy.skipStep}</BusyButton><span id={skipReasonId} hidden>{copy.chooseStepFirst}</span></>)}
      {(row.completedSteps > 0 || row.status === "in_progress" || row.status === "completed") && <BusyButton type="button" className="member-support-button member-support-button--secondary" pending={busy} onClick={() => window.confirm(fill(copy.resetConfirm, { name: row.memberLabel })) && change("reset", copy.progressReset)}>{copy.resetProgress}</BusyButton>}
    </div>}
    {oversight.staffOverridesEnabled && skipping && stepId && <SkipStepForm key={stepId} stepTitle={open.find((step) => step.id === stepId)?.title ?? ""} busy={busy} onSubmit={(reason) => change("skip", copy.stepSkipped, reason)} onCancel={() => setSkipping(false)} />}
    <OnboardingRowFollowUp {...{ row, oversight, actor, adapter, busy, commit }} />
  </article>;
}

// A failure notice is always the view's own translated sentence. The server's
// message text is never shown: the database refuses a handoff without a chapter
// with one fixed sentence, which is mapped to its translation here, and every
// other failure gets the caller's fallback.
function emergencyResolveFailureNotice(error, copy) {
  const reason = classifyEmergencyResolveError(error, { resolveAction: true });
  return reason ? copy.resolveErrors?.[reason] ?? null : null;
}

const CHAPTER_REQUIRED = /^A handoff records a chapter\./;
function failureNotice(error, copy, fallback, t) {
  const practice = sharedDemoPracticeRefusalKey(error);
  if (practice) return t(practice);
  if (classifyMemberSupportError(error) === "invalid_input") return copy.invalidInput;
  if (CHAPTER_REQUIRED.test(String(error?.message || ""))) return t("altHelpPages.handoffChapterRequired");
  return fallback;
}

function MentorshipPanel({ model, actor, adapter, busy, commit, copy: viewCopy }) {
  // Creating and closing a pairing stays organization staff work (the RPCs check organization grants); a covering chapter steward keeps notes and goals.
  const { lang } = useLang();
  const copy = viewCopy.mentorship;
  const pairs = usePagedList(model.mentorshipPairs, 5);
  const [drafts, setDrafts] = useState({});
  function setDraft(id, field, value) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], [field]: value } }));
  }
  function draftField(id, field, fallback = "") {
    return {
      value: drafts[id]?.[field] ?? fallback,
      onChange: (event) => setDraft(id, field, event.target.value),
    };
  }
  // Organization staff create pairings in totals mode too; the
  // form names only directory people, never a pair's private details.
  const createForm = model.configurationStaff ? <form className="member-support-form member-support-form--grid" onSubmit={(event) => {
      event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
      commit(() => adapter.createMentorshipPair(actor, { mentorUserId: data.get("mentorUserId"), menteeUserId: data.get("menteeUserId"), startedOn: data.get("startedOn") || null }), copy.created, () => form.reset());
    }}><h3>{copy.createPairing}</h3><Field label={copy.mentor}><select required name="mentorUserId"><option value="">{copy.choose}</option>{model.mentorshipDirectory.map((person) => <option value={person.userId} key={person.userId}>{person.label}</option>)}</select></Field><Field label={copy.mentee}><select required name="menteeUserId"><option value="">{copy.choose}</option>{model.mentorshipDirectory.map((person) => <option value={person.userId} key={person.userId}>{person.label}</option>)}</select></Field><Field label={copy.startDate}><input name="startedOn" type="date" /></Field><BusyButton pending={busy} className="member-support-button" type="submit">{copy.create}</BusyButton></form> : null;
  if (model.supportAccess?.mode === "totals") return <>
    <SupportTotalsPanel model={model} title={copy.title} />
    {createForm && <section className="member-support-panel" aria-label={copy.createPairing}>{createForm}</section>}
  </>;
  return <section className="member-support-panel" aria-labelledby="member-support-mentorship-title">
    <SupportAccessNotice model={model} />
    <div className="member-support-panel__heading"><div><p className="member-support-eyebrow">{copy.eyebrow}</p><h2 id="member-support-mentorship-title">{copy.title}</h2></div><span className="member-support-status">{fill(copy.activeCount, { count: model.mentorshipPairs.filter((pair) => pair.status === "active").length })}</span></div>
    {createForm}
    <div className="member-support-list">{model.mentorshipPairs.length === 0 ? <Empty title={copy.empty[0]} body={copy.empty[1]} /> : pairs.rows.map((pair) => <article className="member-support-card" key={pair.id}>
      <div className="member-support-card__heading"><div><strong>{pair.mentorLabel} → {pair.menteeLabel}</strong><span>{fill(copy.started, { date: formatCalendarDay(pair.startedOn, lang) || copy.dateUnavailable })}</span></div><Chip tone={statusTone(pair.status)} className="member-support-status" data-status={pair.status}>{machineLabel(copy.statuses, pair.status, viewCopy.unlisted)}</Chip></div>
      {pair.outcome && <p className="member-support-note"><strong>{copy.outcome}</strong> {pair.outcome}</p>}
      <div className="member-support-subgrid"><div><h3>{copy.goals}</h3>{pair.goals.length === 0 ? <p className="member-support-muted">{copy.noGoals}</p> : pair.goals.map((goal) => <BusyButton pending={busy} type="button" className="member-support-goal" aria-pressed={goal.completed} key={goal.id} onClick={() => commit(() => adapter.saveMentorshipGoal(actor, { pairId: pair.id, goalId: goal.id, title: goal.title, completed: !goal.completed }), copy.goalUpdated)}><span aria-hidden="true">{goal.completed ? "✓" : "○"}</span>{goal.title}</BusyButton>)}<form className="member-support-inline" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); commit(() => adapter.saveMentorshipGoal(actor, { pairId: pair.id, title: data.get("title"), completed: false }), copy.goalSaved, () => setDraft(pair.id, "goal", "")); }}><input name="title" {...draftField(pair.id, "goal")} required maxLength={200} aria-label={fill(copy.newGoal, { name: pair.menteeLabel })} /><BusyButton pending={busy} className="member-support-button" type="submit">{copy.addGoal}</BusyButton></form></div><div><h3>{copy.notes}</h3>{pair.notes.map((note) => <p className="member-support-note" key={note.id}><strong>{note.authorLabel}</strong><br />{note.body}</p>)}<form className="member-support-inline" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); commit(() => adapter.addMentorshipNote(actor, { pairId: pair.id, body: data.get("body") }), copy.noteSaved, () => setDraft(pair.id, "note", "")); }}><input name="body" {...draftField(pair.id, "note")} required maxLength={4000} aria-label={fill(copy.newNote, { name: pair.menteeLabel })} /><BusyButton pending={busy} className="member-support-button" type="submit">{copy.addNote}</BusyButton></form></div></div>
      {canCloseMentorshipPair(model, pair) && <form className="member-support-inline" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); commit(() => adapter.transitionMentorshipPair(actor, { pairId: pair.id, status: data.get("status"), outcome: data.get("outcome") }), copy.statusUpdated); }}><select name="status" {...draftField(pair.id, "status", "completed")} aria-label={fill(copy.statusFor, { name: pair.menteeLabel })}><option value="completed">{copy.statuses.completed}</option><option value="cancelled">{copy.statuses.cancelled}</option></select><input name="outcome" {...draftField(pair.id, "outcome")} maxLength={2000} aria-label={fill(copy.outcomeFor, { name: pair.menteeLabel })} /><BusyButton pending={busy} className="member-support-button" type="submit">{copy.closePairing}</BusyButton></form>}
    </article>)}</div>
    {pairs.total > pairs.pageSize && <Pager total={pairs.total} page={pairs.page} pageSize={pairs.pageSize}
      onPageChange={pairs.setPage} labels={{ navigation: copy.title }} />}
  </section>;
}

const canCountPendingHandoffs = (filterStatus) => filterStatus === "" || filterStatus === "pending";

async function readHandoffPage(adapter, actor, filterStatus) {
  try {
    const page = await adapter.listHandoffs(actor, { status: filterStatus || null });
    return { ...page, filterStatus };
  } catch (error) {
    return { items: [], nextCursor: null, loadFailed: true, refused: handoffListRefused(error), filterStatus };
  }
}

function pendingHandoffCount(model) {
  const page = model.handoffSummary ?? model.handoffs;
  if (page?.loadFailed || !canCountPendingHandoffs(page?.filterStatus)) return null;
  return page.items.filter((item) => item.status === "pending").length;
}

function HandoffsPanel({ model, actor, adapter, busy, commit, onNotice, status, onStatusChange, onHistorySettled, onRefused, copy: viewCopy, timeZone }) {
  const { lang, t, regionalFormats } = useLang();
  const copy = viewCopy.handoffs;
  const pending = pendingHandoffCount(model);
  const [memberQuery, setMemberQuery] = useState("");
  const [stewardQuery, setStewardQuery] = useState("");
  const [members, setMembers] = useState([]);
  const [stewards, setStewards] = useState([]);
  const [memberId, setMemberId] = useState("");
  const [stewardId, setStewardId] = useState("");
  const [note, setNote] = useState("");
  const [history, setHistory] = useState(() => model.handoffs.filterStatus === status ? model.handoffs : null);
  const [failureAttempt, setFailureAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryLock = useRef(new Set());
  const historyRead = useRef(0);
  const previousDeskPage = useRef(model.handoffs);
  const statusSelect = useRef(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const shownHistory = history?.filterStatus === status ? history : null;
  const restoreHistory = useEffectEvent(() => {
    const currentStatus = statusRef.current;
    if (model.handoffs.filterStatus !== currentStatus) void filter(currentStatus);
  });
  useEffect(() => {
    const read = historyRead.current;
    // Wait past the Strict Mode effect replay and skip if a newer read has started.
    queueMicrotask(() => {
      if (read === historyRead.current) restoreHistory();
    });
    return () => { historyRead.current += 1; };
  }, []);
  useEffect(() => {
    const page = model.handoffs;
    if (page === previousDeskPage.current) return;
    previousDeskPage.current = page;
    if (page.filterStatus !== statusRef.current) return;
    historyRead.current += 1;
    setHistory(page);
    if (page.loadFailed) setFailureAttempt((attempt) => attempt + 1);
  }, [model.handoffs]);
  async function search(setter, operation, fallback) {
    try { setter(await operation()); }
    catch (error) { onNotice(failureNotice(error, viewCopy, fallback, t)); }
  }
  async function filter(nextStatus) {
    statusRef.current = nextStatus;
    onStatusChange(nextStatus);
    const read = ++historyRead.current;
    const page = await readHandoffPage(adapter, actor, nextStatus);
    if (read !== historyRead.current || page.filterStatus !== statusRef.current) return;
    if (page.refused && !model.configurationStaff) { onRefused(); return; }
    setHistory(page);
    if (page.loadFailed) setFailureAttempt((attempt) => attempt + 1);
    if (canCountPendingHandoffs(nextStatus) && (page.loadFailed || pending === null)) {
      onHistorySettled(model.handoffs, page, nextStatus);
    }
  }
  function retryHistory() {
    return runBusyWrite(retryLock, "retry", async () => {
      statusSelect.current?.focus();
      setRetrying(true);
      try { await filter(status); } finally { setRetrying(false); }
    });
  }
  async function loadOlder() {
    if (!shownHistory?.nextCursor) return;
    const read = historyRead.current;
    try {
      const page = await adapter.listHandoffs(actor, {
        status: status || null,
        beforeCreatedAt: shownHistory.nextCursor.createdAt,
        beforeId: shownHistory.nextCursor.id,
      });
      if (read !== historyRead.current) return;
      setHistory((current) => ({
        ...current, items: [...current.items, ...page.items], nextCursor: page.nextCursor,
      }));
    } catch (error) {
      if (read !== historyRead.current) return;
      if (!model.configurationStaff && handoffListRefused(error)) { onRefused(); return; }
      onNotice(failureNotice(error, viewCopy, copy.olderFailed, t));
    }
  }
  return <section className="member-support-panel" aria-labelledby="member-support-handoffs-title">
    <div className="member-support-panel__heading">
      <h2 id="member-support-handoffs-title">{copy.title}</h2>
      {pending !== null && <span className="member-support-status">{fill(copy.pending, { count: pending })}</span>}
    </div>
    <p className="member-support-muted">{copy.intro}</p>
    {canInitiateMemberHandoff(actor) ? <>
    <div className="member-support-handoff-searches">
      <form className="member-support-inline" onSubmit={(event) => { event.preventDefault(); if (memberQuery.trim().length < HANDOFF_SEARCH_MIN) return; search(setMembers, () => adapter.searchHandoffMembers(actor, memberQuery.trim()), copy.memberSearchFailed); }}><input value={memberQuery} onChange={(event) => setMemberQuery(event.target.value)} minLength={HANDOFF_SEARCH_MIN} placeholder={copy.searchMembers} aria-label={copy.searchMembersAria} /><BusyButton type="submit" pending={busy} disabled={memberQuery.trim().length < HANDOFF_SEARCH_MIN} disabledReason={fill(copy.searchMinimum, { count: HANDOFF_SEARCH_MIN })} className="member-support-button">{copy.search}</BusyButton></form>
      <form className="member-support-inline" onSubmit={(event) => { event.preventDefault(); if (stewardQuery.trim().length < HANDOFF_SEARCH_MIN) return; search(setStewards, () => adapter.searchHandoffStewards(actor, stewardQuery.trim()), copy.stewardSearchFailed); }}><input value={stewardQuery} onChange={(event) => setStewardQuery(event.target.value)} minLength={HANDOFF_SEARCH_MIN} placeholder={copy.searchStewards} aria-label={copy.searchStewardsAria} /><BusyButton type="submit" pending={busy} disabled={stewardQuery.trim().length < HANDOFF_SEARCH_MIN} disabledReason={fill(copy.searchMinimum, { count: HANDOFF_SEARCH_MIN })} className="member-support-button">{copy.search}</BusyButton></form>
    </div>
    <form className="member-support-form member-support-form--grid" onSubmit={(event) => { event.preventDefault(); commit(() => adapter.initiateHandoff(actor, { memberUserId: memberId, toStewardId: stewardId, note }), copy.sent, () => { setMemberId(""); setStewardId(""); setNote(""); },
      { failureText: (error) => (handoffPeopleChanged(error) ? copy.peopleChanged : null) }); }}>
      <Field label={copy.member}><select value={memberId} onChange={(event) => setMemberId(event.target.value)} required><option value="">{copy.chooseMember}</option>{members.map((person) => <option key={person.userId} value={person.userId}>{person.displayName}</option>)}</select></Field>
      <Field label={copy.steward}><select value={stewardId} onChange={(event) => setStewardId(event.target.value)} required><option value="">{copy.chooseMember}</option>{stewards.map((person) => <option key={person.userId} value={person.userId}>{person.displayName}</option>)}</select></Field>
      <Field label={copy.note} hint={copy.noteHint}><textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} /></Field>
      <BusyButton type="submit" className="member-support-button" pending={busy} disabled={(!memberId) || (!stewardId)} disabledReason={copy.chooseMemberAndSteward}>{copy.send}</BusyButton>
    </form>
    </> : <p className="member-support-muted">{model.configurationStaff ? copy.oversightOnly : copy.receivedOnly}</p>}
    {/* The status filter heads the list it filters,
        beside the list's name and how many handoffs it shows. */}
    <div className="member-support-handoff-filter"><p className="member-support-handoff-filter__title">{copy.historyTitle}{shownHistory && !shownHistory.loadFailed ? <span className="member-support-handoff-filter__count">{shownHistory.items.length}</span> : null}</p><label>{copy.status}<select ref={statusSelect} value={status} onChange={(event) => filter(event.target.value)}>{["", "pending", "acknowledged", "declined", "cancelled"].map((value) => <option value={value} key={value || "all"}>{copy.statuses[value]}</option>)}</select></label></div>
    <div className="member-support-list">{!shownHistory ? <p role="status">{t("app.loading")}</p> : shownHistory.loadFailed ? <div>
      <p key={failureAttempt} role="alert">{copy.loadFailed}</p>
      <BusyButton type="button" pending={retrying} className="member-support-button member-support-button--secondary" onClick={retryHistory}>{viewCopy.retry}</BusyButton>
    </div> : shownHistory.items.length === 0 ? <Empty title={copy.noHistory[0]} body={copy.noHistory[1]} /> : shownHistory.items.map((handoff) => <article className="member-support-card" key={handoff.id}>
      <div className="member-support-card__heading"><div><strong>{handoff.memberName}</strong><span>{handoff.fromStewardName} → {handoff.toStewardName} · {copy.directions[handoff.direction] || viewCopy.unlisted}</span></div><Chip tone={statusTone(handoff.status)} className="member-support-status" data-status={handoff.status}>{copy.statuses[handoff.status] || viewCopy.unlisted}</Chip></div>
      {handoff.note && <p className="member-support-note">{handoff.note}</p>}
      <small>{memberStamp(handoff.createdAt, lang, copy.dateUnavailable, timeZone, regionalFormats)}</small>
      <div className="member-support-actions">{handoff.canAcknowledge && <BusyButton type="button" pending={busy} className="member-support-button" onClick={() => commit(() => adapter.acknowledgeHandoff(actor, handoff.id), copy.acknowledged)}>{copy.acknowledge}</BusyButton>}{handoff.canDecline && <BusyButton type="button" pending={busy} className="member-support-button member-support-button--secondary" onClick={() => commit(() => adapter.declineHandoff(actor, handoff.id), copy.declined)}>{copy.decline}</BusyButton>}{handoff.canCancel && <BusyButton type="button" pending={busy} className="member-support-button member-support-button--secondary" onClick={() => window.confirm(fill(copy.cancelConfirm, { name: handoff.memberName })) && commit(() => adapter.cancelHandoff(actor, handoff.id), copy.cancelled)}>{copy.cancel}</BusyButton>}</div>
    </article>)}{shownHistory?.nextCursor && <BusyButton type="button" pending={busy} className="member-support-button member-support-button--secondary" onClick={loadOlder}>{copy.loadOlder}</BusyButton>}</div>
  </section>;
}

// REQ-UG-ALT-PORT-MEMBER-PAGES-20261030: the alternate shell's Help
// page (prototype pages/help.js /help) draws each desk program as one of the
// prototype's program cards. Its glyph and its "who it is for" chip.
const ALT_PROGRAMS = Object.freeze({
  rights: { icon: "shield", tag: "urgent" },
  accommodations: { icon: "hand", tag: "work" },
  hr: { icon: "briefcase", tag: "work" },
  onboarding: { icon: "flag", tag: "new" },
  mentorship: { icon: "users", tag: "new" },
  handoffs: { icon: "swap", tag: "staff" },
});
const ALT_PROGRAM_TAGS = Object.freeze(["all", "urgent", "work", "new", "staff"]);

// The live figure a program card shows where the prototype shows an amount:
// counted from the loaded desk, never a sample.
function altProgramFigure(id, model, copy, t) {
  if (model.supportAccess?.mode === "totals" && ["rights", "accommodations", "hr", "mentorship"].includes(id)) {
    const metric = { rights: "emergencyAlerts", accommodations: "accommodations", hr: "hrContacts" }[id];
    // The protected totals count every accommodation request and
    // the alerts still open, so they carry their own labels.
    const sub = id === "rights" ? t("altHelpPages.supportTotal_rights_fig")
      : id === "accommodations" ? t("altHelpPages.supportTotal_accommodations_fig") : t(`altHelpPages.prog_${id}_fig`);
    return { value: model.supportSummary?.[metric] ?? null, privacyHidden: true, sub };
  }
  if (id === "rights") {
    // "A steward has been alerted" only when the server said someone was notified.
    const alerted = model.emergencyChecklists.some((item) => alertStatusKey(item) === "alerted"
      && (!item.memberUserId || item.memberUserId === model.viewerUserId));
    return { value: EMERGENCY_SCENARIOS.length, sub: t(alerted ? "altHelpPages.prog_rights_alerted" : "altHelpPages.prog_rights_fig") };
  }
  if (id === "accommodations") return { value: model.accommodationSummary.open, sub: t("altHelpPages.prog_accommodations_fig") };
  if (id === "hr") return { value: model.hrContacts.length, sub: t("altHelpPages.prog_hr_fig") };
  if (id === "onboarding") {
    const active = model.onboardingProgram.filter((step) => step.active);
    if (model.onboardingPlan && active.length) {
      const done = new Set(model.onboardingPlan.completedStepIds || []);
      const completed = active.filter((step) => done.has(step.id)).length;
      return { value: `${completed}/${active.length}`, sub: t("altHelpPages.prog_onboarding_done", { completed, total: active.length }) };
    }
    return { value: active.length || copy.onboarding.defaultProgram.steps.length, sub: t("altHelpPages.prog_onboarding_fig") };
  }
  if (id === "mentorship") return { value: model.mentorshipPairs.filter((pair) => pair.status === "active").length, sub: t("altHelpPages.prog_mentorship_fig") };
  const pending = pendingHandoffCount(model);
  if (pending === null) return { value: null, sub: copy.handoffs.loadFailed };
  return { value: pending, sub: t("altHelpPages.prog_handoffs_fig") };
}

export function MemberSupportView({ onOpenRetaliationGuide = null, ...props }) {
  return <RetaliationGuideContext.Provider value={onOpenRetaliationGuide}>
    <MemberSupportWorkspace {...props} />
  </RetaliationGuideContext.Provider>;
}

// `api` stands in for the services built over `client`: the public demo's desk.
function MemberSupportWorkspace({ actor, client, api = null, chapterWrite = (start) => start(), onNotice = () => {}, refreshKey = 0, onNavigate = null, onSwitchHat = null, onSignOut = null, coachMark = null, alt = false, onOpenHome = null, guideSwitches = null }) {
  const busyWriteRef = useRef(new Set());
  const { lang, t } = useLang();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const copy = COPY[lang] || COPY.en;
  const actorRef = useRef(actor);
  actorRef.current = actor;
  const actorKey = featureActorIdentityKey(actor);
  const scopedActor = useMemo(() => {
    void actorKey;
    return normalizeMemberSupportActor(actorRef.current);
  }, [actorKey]);
  const clock = useGroupTimeZones();
  const zones = clock?.zones;
  const memberClock = zones?.memberClock;
  // Organization-wide rows do not identify an owning chapter. Show the
  // reader's current group clock; a unit clock applies only in its chapter.
  const timeZone = memberClock && memberClock.chapterId === scopedActor.chapterId
    ? groupTimeZone(memberClock) : zoneForGroup(zones, { chapterId: scopedActor.chapterId });
  // The same clock for a typed time, and null until it is known.
  const entryZone = groupEntryZone(clock, scopedActor.chapterId ? { chapterId: scopedActor.chapterId } : null) && timeZone;
  const adapter = useMemo(() => api || createMemberSupportAdapter(client), [api, client]);
  // What the page keeps was read under one revision of this reader's
  // access. It is compared in every render, so nothing kept from before a
  // refusal is drawn again: not after another chapter or role, not after a
  // failed retry, and not after another screen was let back in.
  const access = useMemo(() => stewardAlertAccess(client, scopedActor), [client, scopedActor]);
  const verdict = useSyncExternalStore(access.subscribe, access.verdict, access.verdict);
  const [loadedModel, setModel] = useState(() => ({ state: "empty" }));
  const [modelRead, setModelRead] = useState(() => ({ actorKey: null, revision: null }));
  const modelActorKey = modelRead.actorKey;
  const model = useMemo(() => (modelRead.actorKey === actorKey && refusedSince(verdict, modelRead.revision)
    ? { ...verdict.reason } : loadedModel), [actorKey, loadedModel, modelRead, verdict]);
  // The last reading of the member's own checklists, what this page
  // stored after it, and a count that grows when an alert is resolved or
  // replaced here. With them an alert can still be sent when a reading fails.
  // A refusal or another person's page empties both.
  const [lastRead, setLastRead] = useState(null);
  const [ownStored, setOwnStored] = useState(() => ({ actorKey, byScenario: {} }));
  const keepOwnStored = useCallback((scenario, work) => setOwnStored((current) => ({
    actorKey, byScenario: { ...(current.actorKey === actorKey ? current.byScenario : {}), [scenario]: work },
  })), [actorKey]);
  const [alertMarks, setAlertMarks] = useState(0);
  const [slowFor, setSlowFor] = useState(null);
  const [busy, setBusy] = useState(false);
  // The notice line belongs to the actor identity it was written for.
  // The desk is replaced on an identity change, and so is its notice; a save,
  // search or history read that answers after the change says nothing there.
  const [noticeState, setNoticeState] = useState(() => ({ actorKey, text: "" }));
  // A notice that names a member loses the name with the access to it.
  const notice = noticeState.actorKey !== actorKey ? ""
    : refusedSince(verdict, noticeState.namedAt) ? copy.rights.emergencyResolved : noticeState.text;
  // The answer of each urgent alert this page sent, by scenario, for
  // this actor only. The desk keeps it, so a failed reload that replaces the
  // panel with the error card still leaves the member told.
  const [alertOutcomeState, setAlertOutcomeState] = useState(() => ({ actorKey, byScenario: {} }));
  const alertOutcomes = alertOutcomeState.actorKey === actorKey ? alertOutcomeState.byScenario : {};
  const recordAlertOutcome = useCallback((scenario, outcome) => setAlertOutcomeState((current) => ({
    actorKey,
    byScenario: { ...(current.actorKey === actorKey ? current.byScenario : {}), [scenario]: outcome },
  })), [actorKey]);
  // Open alerts stand first on the page. Once one was shown the list
  // keeps that place, so nothing a Steward is reading moves when the rest loads.
  const [alertWords, setAlertWords] = useState(() => ({ actorKey, revision: 0, rows: [] }));
  const [alertsLeadFor, setAlertsLeadFor] = useState(null);
  // The alerts whose answer was lost, by situation, for this
  // actor, until a reading says whether they arrived. The desk keeps them, so
  // another tab does not hide them. `before` identifies the earlier attempt.
  const [lostAlertState, setLostAlertState] = useState(() => ({ actorKey, byScenario: {} }));
  const lostAlerts = lostAlertState.actorKey === actorKey ? lostAlertState.byScenario : {};
  const lostAlertsRef = useRef(lostAlerts);
  lostAlertsRef.current = lostAlerts;
  const keepLostAlert = useCallback((scenario, lost) => setLostAlertState((current) => ({
    actorKey,
    byScenario: { ...(current.actorKey === actorKey ? current.byScenario : {}), [scenario]: lost },
  })), [actorKey]);
  const [settledAlerts] = useState(() => new Set());
  const settleLostAlert = useCallback((lost) => {
    settledAlerts.add(lost.number);
    if (lost.earlier) settledAlerts.add(lost.earlier.number);
    keepLostAlert(lost.scenario, null);
  }, [keepLostAlert, settledAlerts]);
  const [checkingLost, setCheckingLost] = useState(null);
  const checkingLostRef = useRef(null);
  const [tab, setTab] = useRoutedTab("support", "rights");
  // What the HR directory form has sent, kept while another part is open.
  const [directorySaves] = useState(() => new Map());
  const [handoffStatus, setHandoffStatus] = useState("");
  const handoffStatusRef = useRef(handoffStatus);
  handoffStatusRef.current = handoffStatus;
  const actorKeyRef = useRef(actorKey);
  actorKeyRef.current = actorKey;
  const setNotice = useCallback((text, namedAt = null) => {
    if (actorKeyRef.current === actorKey) setNoticeState({ actorKey, text, namedAt });
  }, [actorKey]);
  useEffect(() => {
    setNoticeState((current) => (current.actorKey === actorKey ? current : { actorKey, text: "" }));
  }, [actorKey]);
  // First load and actor-identity changes replace the desk. A post-write
  // revalidation of the same actor stays silent so the open panel tree
  // never unmounts. HandoffsPanel.filter already refetches listHandoffs;
  // this callback must not rebuild when only the status filter changes. final: each load is numbered, and only the newest may set
  // the model, so an earlier response that lands late (the first load, after
  // a notice's refresh) never replaces a newer one.
  const loadGenerationRef = useRef(0);
  // The newest reading, whoever asked for it, and the newest one that the page
  // shows, both with their order. An alert that reads first starts one `beside`
  // the page's own: neither makes the other void, and the older never replaces
  // the newer, nor a failed one a page that is there; a newer refusal closes it.
  const pageRead = useRef(null);
  const shownRead = useRef({ generation: 0, order: 0 });
  const readOrder = useRef(0);
  const alertSession = useMemo(() => ({ actor: scopedActor, adapter, resolved: new Set(), changed: new Set() }), [scopedActor, adapter]);
  const currentSession = useRef(null);
  const resolvePress = useRef(null);
  const resolvedHere = useCallback((row) => alertSession.resolved.has(alertPairKey(row)), [alertSession]);
  useLayoutEffect(() => {
    currentSession.current = alertSession;
    return () => { currentSession.current = null; };
  }, [alertSession]);
  // `keepPage`: a read that fails leaves the page as it is, and says so to its
  // caller; a refusal still closes it. Answers with what was read, or null when
  // it is out of date.
  const load = useCallback(async ({ keepPage = false, beside = false } = {}) => {
    const requestedActorKey = actorKey;
    const generation = beside ? loadGenerationRef.current : ++loadGenerationRef.current;
    const order = ++readOrder.current;
    const { revision } = access.verdict();
    let wholeReady = false;
    const isCurrent = () => currentSession.current === alertSession && actorKeyRef.current === requestedActorKey && generation === loadGenerationRef.current;
    const showAlertWords = (rows) => {
      if (!rows || !isCurrent() || wholeReady || refusedSince(access.verdict(), revision)) return;
      setAlertWords((current) => ({
        actorKey: requestedActorKey,
        revision,
        rows: withKnownAlertNames(rows.filter((row) => !resolvedHere(row) && !alertSession.changed.has(alertPairKey(row))),
          current.actorKey === requestedActorKey && current.revision === revision ? current.rows : []),
      }));
      if (rows.length) setAlertsLeadFor(requestedActorKey);
    };
    // Beside the full read, so a member's words are there at once and
    // stay there when the full read does not answer. When only a member's name
    // was late, ask once more so the card does not stay on "Member".
    // After a refusal only the full read may bring the words back.
    if (access.allowed()) void readStewardAlertWords(client, scopedActor, { unnamed: "" }).then(async (rows) => {
      showAlertWords(rows);
      if (!rows?.some((row) => !row.memberLabel) || !isCurrent() || wholeReady || refusedSince(access.verdict(), revision)) return;
      const again = await readStewardAlertWords(client, scopedActor, { unnamed: "" });
      if (!wholeReady) showAlertWords(again);
    });
    const read = adapter.load(scopedActor);
    pageRead.current = { actorKey: requestedActorKey, generation, read };
    const next = await read;
    // A refresh still showing a server-rejected attempt is not current.
    // Treat it as a failed read, never as proof of an empty list.
    if (next.state === "ready" && next.emergencyChecklists.some((row) =>
      row.status === "alerted" && alertSession.changed.has(alertPairKey(row)))) next.state = "error";
    if (next.state === "ready" && (next.configurationStaff || asksForOwnHandoffs(next))) {
      const filterStatus = handoffStatusRef.current;
      const history = readHandoffPage(adapter, scopedActor, filterStatus);
      if (!canCountPendingHandoffs(filterStatus)) {
        next.handoffSummary = await readHandoffPage(adapter, scopedActor, "pending");
      }
      next.handoffs = await history;
      next.handoffParty = !next.handoffs.refused;
    }
    if (!isCurrent()) return null;
    if (shownRead.current.generation === generation
      && (order < shownRead.current.order || readFailed(next.state))) return next;
    if (next.state === "ready") shownRead.current = { generation, order };
    if (keepPage && next.state !== "ready" && !isMemberSupportRefusal(next)) return next;
    if (next.state === "ready") {
      wholeReady = true;
      next.emergencyChecklists = next.emergencyChecklists.map((row) => row.status === "alerted" && resolvedHere(row)
        ? { ...row, status: "resolved" } : row);
      setAlertWords({ actorKey: requestedActorKey, revision, rows: openStewardAlerts(next) });
      setAlertOutcomeState((current) => (current.actorKey === requestedActorKey
        ? { ...current, byScenario: confirmAlertOutcomes(current.byScenario, next) } : current));
      // Any reading that shows the alert reached a Steward settles it: the page
      // says so itself. One that notified nobody stays until checked so its
      // warning does not vanish silently on another situation or tab.
      Object.values(lostAlertsRef.current).filter(Boolean).forEach((lost) => {
        const entry = ownChecklist(next, lost.scenario);
        if (entry?.status === "alerted" && !sameAttempt(entry, lost.before)
          && stewardsNotifiedCount(entry.stewardsNotified) !== 0) {
          settleLostAlert(lost);
        }
      });
    }
    if (openStewardAlerts(next).length) setAlertsLeadFor(requestedActorKey);
    setModel(next);
    setModelRead({ actorKey: requestedActorKey, revision: workspaceRevision(scopedActor, next, revision) });
    if (!readFailed(next.state)) {
      setLastRead(next.state === "ready" ? { actorKey: requestedActorKey, revision: workspaceRevision(scopedActor, next, revision), model: next } : null);
      setOwnStored({ actorKey: requestedActorKey, byScenario: {} });
    }
    return next;
  }, [access, adapter, client, scopedActor, actorKey, settleLostAlert, alertSession, resolvedHere]);
  // For an alert from a page that has read nothing: the first reading that
  // succeeds, the one that is loading the page or a new one beside it. It was
  // read for the person who pressed, so it counts after they have left as well.
  const readFirst = useCallback(() => {
    const out = pageRead.current;
    const own = out?.actorKey === actorKey && out.generation === loadGenerationRef.current ? [out.read] : [];
    load({ keepPage: true, beside: true }).catch(() => null); // swallow-ok: the page stays as it is; what the alert needs is read below.
    const ready = async (read) => {
      const answer = await read;
      if (answer.state !== "ready") throw new Error("not read");
      return answer;
    };
    return Promise.any([...own, pageRead.current.read].map(ready));
  }, [actorKey, load]);
  // Opening a Member support notice reloads the
  // page even when it is already open, so a status changed elsewhere shows.
  useEffect(() => { load(); }, [actorKey, load, refreshKey]);
  // The same when a reload of the page is refused while Handoffs is open.
  const handoffsRefused = modelActorKey === actorKey && model.state === "ready" && asksForOwnHandoffs(model) && !model.handoffParty;
  useEffect(() => { if (handoffsRefused && tab === "handoffs") setTab("rights", { replace: true }); }, [handoffsRefused, tab, setTab]);
  // A later read that the server refuses closes the panel, as the first one would.
  const closeHandoffs = () => {
    if (actorKeyRef.current !== actorKey) return;
    setModel((current) => ({ ...current, handoffParty: false }));
    setTab("rights", { replace: true });
  };
  const settleHandoffHistory = (previousPage, page, status) => {
    if (actorKeyRef.current !== actorKey || handoffStatusRef.current !== status) return;
    // The filter owns the displayed page. Updating the count must not replace the
    // workspace's input page and interrupt a newer filter or retry.
    setModel((current) => current.handoffs === previousPage ? { ...current, handoffSummary: page } : current);
  };
  // `reloadOnFailure` re-reads the desk after a failed write that may have
  // changed something first (an onboarding step move), or decides from the error; `failureText` gives
  // that write its own sentence. Returning false from `onResult` uses the
  // desk notice when the initiating form has closed.
  // One write at a time. Buttons that keep focus while a write runs mark it
  // with aria-disabled instead of disabled, so this guard, not the attribute,
  // refuses a second click. `apart` names a write that keeps nothing else
  // waiting, and waits for none: an alert to a Steward.
  const committingRef = useRef(false);
  const commit = useCallback(async (operation, success, after = null, { reloadOnFailure = false, failureText = null, onResult = null, apart = null, named = false, resolving = null } = {}) => {
    return prepareBusyWrite(busyWriteRef, apart ?? "busy", () => {
      if (!apart && committingRef.current) return;
      return async (releaseBusyWrite) => {
      const applicable = () => (!resolving && !apart) || currentSession.current === alertSession;
      // An answer about an alert whose place a newer one has taken on
      // the page is not told as if it were about the newer one. The page says
      // that the alert changed and reads again: that press may have closed it.
      const press = resolving ? { item: resolving, overtaken: false } : null;
      if (press) resolvePress.current = press;
      const overtaken = () => Boolean(press?.overtaken);
      const reviewLatest = async () => {
        const changed = copy.rights.resolveErrors.changed;
        report(changed, true);
        alertSession.changed.add(alertPairKey(resolving));
        setAlertMarks((count) => count + 1);
        const next = await load();
        if (onResult && next && next.state !== "ready" && !readFailed(next.state)) setNotice(changed);
      };
      if (!apart) { committingRef.current = true; setBusy(true); }
      // `named`: the success names a member, as this person could read them now.
      const namedAt = named ? access.verdict().revision : null;
      setNotice("");
      onResult?.(null);
      const report = (text, failed = false) => {
        if (!onResult || onResult({ text, failed }) === false) setNotice(text, failed ? null : namedAt);
      };
      try {
        const result = await operation();
        if (!applicable()) return;
        if (resolving) {
          alertSession.resolved.add(alertPairKey(resolving));
          setAlertMarks((count) => count + 1);
        }
        if (overtaken()) { await reviewLatest(); return; }
        after?.();
        report(typeof success === "function" ? success(result) : success);
        // The shell's onboarding guide (stage card, guided navigation) re-reads
        // the member's progress right away instead of at the next navigation.
        window.dispatchEvent(new Event(ONBOARDING_GUIDE_REFRESH_EVENT));
        await load();
      } catch (error) {
        if (!applicable()) return;
        if (overtaken()) { await reviewLatest(); return; }
        const failure = failureText?.(error) || failureNotice(error, copy, copy.saveFailed, t);
        report(failure, true);
        if (typeof reloadOnFailure === "function" ? reloadOnFailure(error) : reloadOnFailure) {
          window.dispatchEvent(new Event(ONBOARDING_GUIDE_REFRESH_EVENT));
          // A changed alert must never come back from the fallback cache, nor one
          // that the server calls resolved or not open.
          const refused = resolving ? classifyEmergencyResolveError(error) : null;
          if (["changed", "already_resolved", "not_open"].includes(refused)) {
            (refused === "changed" ? alertSession.changed : alertSession.resolved).add(alertPairKey(resolving));
            setAlertMarks((count) => count + 1);
            setAlertWords((current) => ({ ...current, rows: current.rows.filter((row) =>
              row.id !== resolving.id || !sameAttempt(row, resolving)) }));
            // Over already: the page forgets what it said about it, as after a Resolve of its own.
            if (refused !== "changed") after?.();
          }
          const next = await load();
          // The editor's inline alert unmounts when the read is refused. Keep
          // its explanation on the desk. After one that only failed it stays.
          if (resolving && onResult && next && next.state !== "ready" && !readFailed(next.state)) setNotice(failure);
        }
      } finally {
        if (!apart) { committingRef.current = false; setBusy(false); }

        releaseBusyWrite();
      }
          };
    });
  }, [access, load, copy, t, setNotice, alertSession]);
  const ownChecklistSavesRef = useRef({});
  const recordOwnChecklistSave = useCallback((scenario, work) => {
    ownChecklistSavesRef.current[scenario] = [...(ownChecklistSavesRef.current[scenario] ?? []), work];
  }, []);
  useEffect(() => { ownChecklistSavesRef.current = {}; }, [actorKey]);
  const situation = (id) => scenarioCopy(copy, EMERGENCY_SCENARIOS.find((item) => item.id === id)).label;
  // Reads whether a lost alert arrived; it never sends one. A read that fails
  // keeps the page and says the same again. Every new alert gets an attempt ID of its
  // own, so an earlier one that reached nobody is not taken for it.
  const checkLostAlert = async (scenario, tell) => {
    const asked = lostAlerts[scenario];
    if (!asked || checkingLostRef.current) return;
    checkingLostRef.current = scenario;
    setCheckingLost(scenario);
    let next;
    try { next = await load({ keepPage: true }); } finally { checkingLostRef.current = null; setCheckingLost(null); }
    if (!next) return;
    if (next.state !== "ready") { keepLostAlert(scenario, { ...asked, checks: (asked.checks ?? 0) + 1 }); return; }
    settleLostAlert(asked);
    setNotice("");
    const answer = (result) => {
      if (tell(result) === false) setNotice(`${situation(scenario)}: ${result.text}`);
    };
    const entry = ownChecklist(next, scenario);
    const open = entry?.status === "alerted";
    const nobody = stewardsNotifiedCount(entry?.stewardsNotified) === 0;
    const entryNotes = (entry?.notes ?? "").trim();
    const entrySteps = [...(entry?.completedSteps ?? [])].sort().join();
    const knownOwn = [...(ownChecklistSavesRef.current[scenario] ?? [])];
    for (let cur = asked; cur; cur = cur.earlier) {
      if (cur.going) knownOwn.push(cur.going);
    }
    const matchesOwn = knownOwn.some((item) => (item.notes ?? "").trim() === entryNotes && [...(item.completedSteps ?? [])].sort().join() === entrySteps)
      // Newer notes were saved elsewhere, and the alert's own stand above them.
      || Boolean(asked.going && entry && holdsTypedWork({ notes: entry.notes ?? "", completedSteps: entry.completedSteps ?? [] }, asked.going));
    const keptNewer = Boolean(asked.stored && asked.going && !matchesOwn);
    const nobodyText = keptNewer
      ? `${copy.rights.unreached.title} ${t("altHelpPages.alertKeptNewer")}`
      : asked.stored
        ? `${copy.rights.unreached.title} ${copy.rights.unreached.saved}`
        : copy.rights.unreached.title;
    // Sent by a page that had read nothing: an alert that is over by now can be
    // an earlier one, so it proves nothing about this one.
    const arrived = open && (!nobody || asked.blind) || (!asked.blind && attemptOf(entry) !== null && !sameAttempt(entry, asked.before));
    if (!arrived && asked.blind && entry?.status === "resolved") { answer({ text: t("altHelpPages.alertEarlierResolved"), failed: true }); return; }
    if (!arrived) { answer({ text: t("altHelpPages.alertNotArrived"), failed: true }); return; }
    // One of several is resolved: the page cannot tell whether it was the last.
    if (!open && asked.tries > 1) { answer({ text: t("altHelpPages.alertEarlierResolved"), failed: true }); return; }
    const found = { stewardsNotified: stewardsNotifiedCount(entry.stewardsNotified), newerKept: keptNewer };
    if (!open && nobody) { answer({ text: nobodyText, failed: true }); return; }
    recordAlertOutcome(scenario, { ...found, attemptId: entry.attemptId, alertedAt: entry.alertedAt, saved: asked.stored && !keptNewer, confirmed: true });
    answer({ text: nobody ? nobodyText : keptNewer ? `${copy.rights.urgentSent} ${t("altHelpPages.alertKeptNewer")}` : copy.rights.urgentSent, failed: false, found, nobody: open && nobody, stored: asked.stored && !keptNewer, lost: asked });
  };
  // The desk belongs to the actor the loaded model was built for. Any other
  // actor identity replaces the desk behind the loading state instead of
  // silently refreshing someone else's records in place.
  const deskLoading = modelActorKey !== actorKey;
  usePageExplainerAccess({ handoffStart: model.state === "ready" ? Boolean(model.configurationStaff) : undefined });
  const altHow = (id) => t(id === "handoffs" && !model.configurationStaff ? "altHelpPages.prog_handoffs_how_received" : `altHelpPages.prog_${id}_how`);
  const [altQuery, setAltQuery] = useState("");
  const [altTag, setAltTag] = useState("all");
  const [matchOpen, setMatchOpen] = useState(false);
  const [altFocus, setAltFocus] = useState(0);
  const altDetailRef = useRef(null);
  useEffect(() => { if (altFocus) altDetailRef.current?.focus(); }, [altFocus]);

  useEffect(() => {
    if (!deskLoading) return undefined;
    const timer = setTimeout(() => setSlowFor(actorKey), SLOW_READ_MS);
    return () => clearTimeout(timer);
  }, [deskLoading, actorKey]);
  // Emergency rights stay on a page that could not be read, or takes long. The
  // server takes an alert without anything that was read. It refuses one from
  // who may not read either, so a refusal leaves only its next step; so does a
  // role that sees totals only, which has no alert button on a read page.
  const mayAlert = Boolean(client) && canReadMemberSupport(scopedActor)
    && (scopedActor.selectedHat === "steward" || !MEMBER_SUPPORT_STAFF_HATS.includes(scopedActor.selectedHat));
  const rightsModel = useMemo(() => {
    void alertMarks;
    const settled = (read) => (read.emergencyChecklists.some((row) => row.status === "alerted" && resolvedHere(row))
      ? { ...read, emergencyChecklists: read.emergencyChecklists.map((row) => (row.status === "alerted" && resolvedHere(row) ? { ...row, status: "resolved" } : row)) } : read);
    if (!deskLoading && model.state === "ready") return settled(model);
    if (!mayAlert || !(deskLoading ? slowFor === actorKey : readFailed(model.state))) return null;
    const last = !deskLoading && lastRead?.actorKey === actorKey && !refusedSince(verdict, lastRead.revision) ? settled(lastRead.model) : null;
    return rightsWithoutReading(last, ownStored.actorKey === actorKey ? ownStored.byScenario : {}, scopedActor, (row) => alertSession.changed.has(alertPairKey(row)));
  }, [actorKey, alertMarks, alertSession, deskLoading, lastRead, mayAlert, model, ownStored, resolvedHere, scopedActor, slowFor, verdict]);

  const alertsKnown = !deskLoading && model.state === "ready";
  const leadAlerts = alertsKnown ? openStewardAlerts(model)
    : alertWords.actorKey === actorKey && !refusedSince(verdict, alertWords.revision)
      && (deskLoading || model.state === "error" || model.state === "unavailable") ? alertWords.rows : [];
  useLayoutEffect(() => {
    // Remembered while the answer is out, also when a later reading fails.
    const press = resolvePress.current;
    if (press && (alertsKnown ? model.emergencyChecklists : leadAlerts).some((row) => row.id === press.item.id && !sameAttempt(row, press.item))) press.overtaken = true;
  });
  // The alert named by Open alert on the Casework desk, for the reader and chapter it was
  // opened in. Two-step verification may settle after a new tab opens: that keeps it.
  const named = new URLSearchParams(window.location.search).get("alert");
  const openedIn = `${scopedActor.userId}:${scopedActor.selectedOrganizationId}:${scopedActor.chapterId}`;
  const [link, setLink] = useState({ openedIn, named });
  if (link.named !== named) setLink({ openedIn, named });
  const opened = link.named === named && link.openedIn === openedIn ? named : null;
  const reachedAlert = useRef(null);
  const alertsLead = tab === "rights" && (leadAlerts.length > 0 || Boolean(alertsKnown && model.staff && (opened || alertsLeadFor === actorKey)));
  const dropAlertWords = (item) => setAlertWords((current) => ({
    ...current, rows: current.rows.filter((row) => row.id !== item.id || !sameAttempt(row, item)),
  }));
  const alertList = alertsLead
    ? <div className="member-support-panel member-support-alerts-first" key={actorKey}><StewardAlertList alerts={leadAlerts} known={alertsKnown} opened={opened} openedHandled={Boolean(opened) && [...alertSession.resolved].some((key) => key.startsWith(`${opened}:`))} reachedRef={reachedAlert} onResolved={dropAlertWords} {...{ actor: scopedActor, adapter, busy, commit, copy }} /></div> : null;
  const deskReady = !deskLoading && model.state === "ready";
  // The new look has no tabs beside an error, so there they stand on every one.
  const rightsShown = Boolean(rightsModel) && (tab === "rights" || (alt && !deskReady));
  // One place in the tree, read or not: nothing typed or told in it is lost when a reading fails or works again.
  const panels = <>
    {deskReady && tab === "rights" && scopedActor.selectedHat === "member" && client && scopedActor.chapterId && <StewardAway key={actorKey} client={client} chapter={scopedActor.chapterId} zone={timeZone} />}
    {rightsShown && <EmergencyRightsPanel key={`rights:${actorKey}`} alertsLead={alertsLead} copyAllowed={actor?.selectedHat === "member"} {...{ model: rightsModel, actor: scopedActor, adapter, busy, commit, copy, onNavigate, timeZone, alertOutcomes, onAlertOutcome: recordAlertOutcome, lostAlerts, onLostAlert: keepLostAlert, onOwnChecklistSaved: recordOwnChecklistSave, onOwnStored: keepOwnStored, onReadFirst: readFirst, settledAlerts, checkingLost, onCheckAlert: checkLostAlert }} />}
    {deskReady && tab === "accommodations" && <AccommodationPanel {...{ model, actor: scopedActor, adapter, busy, commit, copy, timeZone }} />}
    {deskReady && tab === "hr" && <HrContactPanel copyAllowed={actor?.selectedHat === "member"} {...{ model, actor: scopedActor, client, directorySent: sentFor(directorySaves, actorKey), chapterWrite, onNotice, adapter, busy, commit, copy, timeZone, entryZone }} />}
    {deskReady && tab === "onboarding" && <OnboardingPanel {...{ model, actor: scopedActor, client, chapterWrite, onNotice, adapter, busy, commit, copy, onNavigate, coachMark, guideSwitches }} />}
    {deskReady && tab === "mentorship" && <MentorshipPanel {...{ model, actor: scopedActor, adapter, busy, commit, copy }} />}
    {deskReady && tab === "handoffs" && canOpenMemberHandoffs(model) && <HandoffsPanel {...{ model, actor: scopedActor, adapter, busy, commit, onNotice: setNotice, status: handoffStatus, onStatusChange: setHandoffStatus, onHistorySettled: settleHandoffHistory, onRefused: closeHandoffs, copy, timeZone }} />}
  </>;
  const scope = model.staff || alertsLead ? fill(copy.staffScope, { hat: machineLabel(copy.hats, scopedActor.selectedHat, copy.unlisted) }) : copy.memberScope;
  const stateCard = <StateCard model={model} loading={deskLoading} onRetry={load} actorHat={scopedActor.selectedHat} onNavigate={onNavigate} onSwitchHat={onSwitchHat} onSignOut={client ? onSignOut : null} copy={copy} stillAlert={rightsShown} refusesAlert={mayAlert && isMemberSupportRefusal(model)} />;
  // When the reload after an alert was refused, or another tab is open,
  // the panel is gone; an alert that reached nobody still says so beside the card.
  const unreachedOutside = deskLoading || rightsShown || model.state === "ready" ? null
    : EMERGENCY_SCENARIOS.filter((item) => alertOutcomes[item.id]?.stewardsNotified === 0 && !alertOutcomes[item.id].confirmed)
      .map((item) => <UnreachedAlertNote key={item.id} viewCopy={copy} scenarioId={item.id} live labelled saved={alertOutcomes[item.id].saved !== false} />);
  // Beside another tab, or the error card, the desk itself shows a lost alert.
  const lostOutside = deskLoading || rightsShown ? null
    : Object.values(lostAlerts).filter(Boolean).map((lost) => <div className="member-support-list" key={lost.scenario}>
      <LostAlert lost={lost} label={situation(lost.scenario)} busy={checkingLost === lost.scenario} onCheck={() => checkLostAlert(lost.scenario, ({ text }) => setNotice(`${situation(lost.scenario)}: ${text}`))} />
    </div>);
  const noticeLine = <><p className="member-support-notice" role="status" aria-live="polite">{notice}</p>{unreachedOutside}{lostOutside}</>;

  // REQ-UG-ALT-PORT-MEMBER-PAGES-20261030: the alternate shell's Help
  // page (prototype pages/help.js /help). The hero with its matcher, the
  // search and "who it is for" chips over a grid of program cards, one per
  // desk tab, each carrying its live count; the open program's own panel
  // (the same forms, lists and server actions as the classic desk) follows
  // in the prototype's split with its terms beside it.
  if (alt) {
    const ready = !deskLoading && model.state === "ready";
    const programs = MEMBER_SUPPORT_TABS.filter((item) => !item.staffOnly || canOpenMemberHandoffs(model)).map((item) => ({
      id: item.id,
      name: copy.tabs[item.id] || item.label,
      eyebrow: copy[item.id].eyebrow,
      summary: t(`altHelpPages.prog_${item.id}_sum`),
      ...ALT_PROGRAMS[item.id],
    }));
    const needle = altQuery.trim().toLowerCase();
    const shown = programs.filter((program) => (altTag === "all" || program.tag === altTag)
      && (!needle || `${program.name} ${program.eyebrow} ${program.summary}`.toLowerCase().includes(needle)));
    const tags = ALT_PROGRAM_TAGS.filter((tag) => tag === "all" || programs.some((program) => program.tag === tag));
    const selected = programs.find((program) => program.id === (deskReady ? tab : "rights")) || programs[0];
    const openProgram = (id) => { setTab(id); setAltFocus((count) => count + 1); };
    const card = (program) => {
      const figure = altProgramFigure(program.id, model, copy, t);
      const current = program.id === selected.id;
      return <article className="ug-pg ug-alt-help-pg" aria-labelledby={`ug-pg-${program.id}`} data-current={current || undefined} key={program.id}>
        <div className="ug-pg-top"><span className="ug-ic" aria-hidden="true"><Icon name={program.icon} /></span><span><b id={`ug-pg-${program.id}`}>{program.name}</b><span>{program.eyebrow}</span></span></div>
        {(!fern || figure.value !== null || figure.privacyHidden) && <div className="ug-amt ug-tnum">{figure.privacyHidden && figure.value == null ? t("altHelpPages.supportTotalHidden") : fern ? <FlowValue value={figure.value} countIn /> : (figure.value ?? "—")}</div>}
        <div className="ug-amt-sub">{figure.sub}</div>
        <p className="ug-for">{program.summary}</p>
        {!fern && <><div className="ug-meter-lbl">{t("altHelpPages.hardLabel")}</div>
        <div className="ug-meter" role="img" aria-label={t("altHelpPages.hardAria")}><i /><i /><i /><b>{t("altHelpPages.hardNone")}</b></div>
        <div className="ug-meter-why">{t("altHelpPages.hardWhy")}</div></>}
        <ul className="ug-pg-list"><li><Icon name="users" /><span>{t(`altHelpPages.prog_${program.id}_who`)}</span></li><li><Icon name="check" /><span>{altHow(program.id)}</span></li></ul>
        <div className="ug-pg-actions"><button className={`ug-btn ug-btn-sm ${current ? "ug-btn-soft" : "ug-btn-dark"}`} type="button" aria-current={current || undefined} onClick={() => openProgram(program.id)}>{t(current ? "altHelpPages.opened" : "altHelpPages.open")}{" "}<span className="ug-sr">{program.name}</span></button></div>
      </article>;
    };
    const figure = ready ? altProgramFigure(selected.id, model, copy, t) : null;
    const title = t("nav.memberSupport");
    return <div className="ug-alt-help" data-mi1-surface="member-support">
      <section className="ug-page-hero ug-alt-help-hero">
        <div className="ug-wrap ug-help-hero">
          <div className={fern ? "fern-help-hero fern-help-support-intro" : undefined}>
            <HelpCrumbs onOpenHome={onOpenHome} trail={[{ label: title }]} />
            <h1>{title}</h1>
            <p className="ug-lede">{t("altHelpPages.helpLede", { count: programs.length })}</p>
            <p className="ug-alt-help-scope"><span className="ug-tag ug-t-win">{t("altHelpPages.scope")}: {scope}</span></p>
            <div className="ug-btn-row ug-alt-help-cta">
              {/* blocked-control: the page's state card below says it is loading or why it could not open, and describes this button. */}
              <button className="ug-btn ug-btn-dark" type="button" disabled={!ready} aria-describedby={!ready ? "member-support-help-state" : undefined} onClick={() => setMatchOpen(true)}>{t("altHelpPages.helpMatch")}</button>
              <StateRouteLink path="/m/rights" view="rights" onNavigate={onNavigate} className="ug-btn ug-btn-soft">{t("nav.knowRights")}</StateRouteLink>
            </div>
          </div>
          <div className="ug-note ug-warn ug-alt-help-note"><Icon name="info" /><span>{t("altHelpPages.helpNote")}</span></div>
        </div>
        {ready ? <div className="ug-wrap"><div className="ug-toolbar">
          <label className="ug-search-in"><span className="ug-sr">{t("altHelpPages.helpSearch")}</span><Icon name="search" /><input type="search" placeholder={t("altHelpPages.helpSearch")} value={altQuery} onChange={(event) => setAltQuery(event.target.value)} /></label>
          <div className="ug-chips" role="group" aria-label={t("altHelpPages.helpFor")}>
            {tags.map((tag) => <button className="ug-chip" type="button" aria-pressed={altTag === tag} key={tag} onClick={() => setAltTag(tag)}>{t(`altHelpPages.tag_${tag}`)} <span className="ug-n">{tag === "all" ? programs.length : programs.filter((program) => program.tag === tag).length}</span></button>)}
          </div>
        </div></div> : null}
      </section>
      <div className="ug-wrap ug-legacy ug-alt-help-state">{noticeLine}{alertList}<div id="member-support-help-state">{stateCard}</div></div>
      {ready ? <section className="ug-wrap ug-alt-help-programs" aria-label={title}>
          <div className="ug-pg-grid">
            {shown.length ? shown.map(card) : <div className="ug-empty ug-alt-help-empty"><b>{t("altHelpPages.helpNone")}</b>{t("altHelpPages.helpNoneBody")}</div>}
          </div>
        </section> : null}
      {ready || rightsShown ? <section className="ug-wrap ug-split ug-alt-help-detail" ref={altDetailRef} tabIndex={-1} aria-labelledby="ug-alt-help-detail-title">
          <div className="ug-legacy">{panels}</div>
          <aside className="ug-alt-help-aside">
            <div className="ug-panel-w">
              <h3 id="ug-alt-help-detail-title">{selected.name}</h3>
              <dl className="ug-dl">
                <dt>{t("altHelpPages.detailWho")}</dt><dd>{t(`altHelpPages.prog_${selected.id}_who`)}</dd>
                <dt>{t("altHelpPages.detailHow")}</dt><dd>{altHow(selected.id)}</dd>
                {figure && <><dt>{t("altHelpPages.detailNow")}</dt><dd>{fern && figure.value === null ? figure.sub : <>{figure.value ?? "—"} · {figure.sub}</>}</dd></>}
              </dl>
              {onNavigate ? <div className="ug-btn-row ug-alt-help-row">
                <button className="ug-btn ug-btn-dark ug-btn-sm" type="button" onClick={() => onNavigate("messages", "/m/messages")}><Icon name="msg" />{t("altHelpPages.messageSteward")}</button>
              </div> : null}
            </div>
          </aside>
        </section> : null}
      {matchOpen ? <HelpMatcher
        programs={programs}
        onClose={() => setMatchOpen(false)}
        onPick={(id) => { setMatchOpen(false); openProgram(id); }}
        onSay={onNavigate ? () => { setMatchOpen(false); onNavigate("rights", "/m/rights"); } : null}
      /> : null}
    </div>;
  }

  return <section className="member-support-desk" aria-label={copy.workspaceAria} data-mi1-surface="member-support">
    <header className={fern ? "member-support-header fern-help-hero" : "member-support-header"}><div><p className="member-support-eyebrow">{copy.title}</p><h1>{t("nav.memberSupport")}</h1><p className="fern-help-support-description">{copy.description}</p></div><span className="member-support-scope">{scope}</span></header>
    <div className="member-support-tabs" role="group" aria-label={copy.eyebrow}>{MEMBER_SUPPORT_TABS.filter((item) => !item.staffOnly || canOpenMemberHandoffs(model)).map((item) => <RoutedTabLink group="support" value={item.id} className="member-support-tab" type="button" aria-pressed={tab === item.id} key={item.id} onClick={() => setTab(item.id)}>{copy.tabs[item.id] || item.label}</RoutedTabLink>)}</div>
    {noticeLine}
    {alertList}
    {stateCard}
    {panels}
  </section>;
}
