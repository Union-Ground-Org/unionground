import { runBusyWrite, prepareBusyWrite } from "../lib/busyWrite.js";
import { countKey, t as translate } from "../lib/i18n.js";
import { ActingOfficers } from "../components/ActingOfficers.jsx";
import { STAFF_PLANES } from "../lib/staffPlanes.js";
import { BusyButton, BusyInput, BusySelect } from "../components/BusyControls.jsx";
import { PlatformAnnouncementSettings } from "../features/platformAnnouncements/PlatformAnnouncements.jsx";
import { UnitSettingsPanel } from "../features/chapterAccess/UnitSettingsPanel.jsx";
import { PracticeHistorySettingsEntry } from "../features/learningPeriod/LearningPeriod.jsx";
import { PulseScorePrivacySetting } from "../components/PulseScorePrivacySetting.jsx";
import { FormAutofillSetting } from "../components/FormAutofillSetting.jsx";
import { ChapterSetupLink } from "../components/NoChapterYetNotice.jsx";
import { NEW_PASSWORD_MIN } from "../lib/passwordPolicy.js";
import { rememberPasswordNudgeDismissal } from "../features/memberHome/ChoosePasswordCard.jsx";
import "../components/workplace-roster.css";
import { WorkspaceSection, WorkspaceOverview, useWorkspace, useWorkspaceTitle, WorkspaceCardTitle, WorkspaceCardHead } from "../components/WorkspacePages.jsx";
import { usePhoneWidth } from "../lib/usePhoneWidth.js";
import { PageExplainer, PageWithHelp } from "../features/pageExplainers/PageExplainer.jsx";
import { usePageExplainerAccess } from "../features/pageExplainers/access.js";
import { LEARNING_EDITOR_PATH } from "../features/pageExplainers/lookup.js";
import { useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useCalendarFeed } from "../lib/useCalendarFeed.js";
import { AtSign, Bell, BriefcaseBusiness, CalendarDays, ChartNoAxesColumnIncreasing, ChevronRight, Clock3, FilePenLine, FolderKanban, Gift, Globe2, Keyboard, LogOut, MapPin, Megaphone, MessageCircle, MessageSquare, Monitor, Moon, PenLine, Scale, Search, Smartphone, Timer, Vote } from "lucide-react";
import { LearningLearnArea, LearningManageGate } from "../features/learningContent/LearningLearnArea.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { isFormInProgress } from "../lib/formStatuses.js";
import { isUpcomingMemberEvent } from "../lib/eventModel.js";
import { homeViewerTimeZone } from "../lib/homeFeed.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { ENGAGEMENT_EMAIL_PREFERENCE_KEYS, NOTIFICATION_TOPIC_KEYS, REMINDER_PREFERENCE_KEYS, countMemberActionsThisYear } from "../lib/memberApi.js";
import { leadershipRoleLine, titleOnlyRole } from "../lib/chapterLeadership.js";
import { privacyStatements } from "../features/messaging/visibility.js";
import { BidRoundNoticeCard, MySeniorityCard } from "../features/seniority/MySeniorityCard.jsx";
import { bidNoticeIdFromSearch } from "../lib/notificationDestinations.js";
import { MfaSettings } from "../components/MfaSettings.jsx";
import { adminSetupPathFromSearch } from "../lib/setupSecurityReturn.js";
import { STEWARD_PRESENCE, noStewardCopy } from "../lib/stewardConversations.js";
import { MessageWorkflowPicker } from "../components/MessageWorkflowPicker.jsx";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { timeZoneChoices, useGroupTimeZones, usePersonTimeZone, zoneChoicesKeeping, zonePlaceLabel } from "../lib/groupTimeZones.js";
import { BOOKING_TIME_ZONES } from "../lib/appointmentDetailsApi.js";
import { useMessageWorkflowPreference } from "../lib/messageWorkflow.js";
import { isDemoAnalyticsEnabled, setDemoAnalyticsEnabled, subscribeDemoAnalytics } from "../lib/deferredObservability.js";
import { featureLimit } from "../lib/featureSwitches.js";
import { setKeyboardShortcutsEnabled, useKeyboardShortcutsAvailable, useKeyboardShortcutsEnabled } from "../lib/keyboardShortcuts.js";
import { NavUsageSettingsCard } from "../features/memberHome/NavUsageSettingsCard.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import "./fern-settings.css";
import { SiteViewSettingsCard } from "../alt/SiteViewSettingsCard.jsx";
import { AltAccountPage } from "../alt/help/AltAccountPage.jsx";
import { HelpCrumbs } from "../alt/help/HelpParts.jsx";
import "../lib/i18n/features/altHelpPagesStrings.js";
import "../lib/i18n/features/learningContentStrings.js";
import { ProfilePhoto } from "../features/profilePhoto/ProfilePhoto.jsx";
import { PhotoEditor, PhotoPractice } from "../features/profilePhoto/PhotoEditor.jsx";
import { sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";

const SETUP_REVIEW_NEXT = "setup-review";
const SETUP_REVIEW_PATH = "/m/admin/setup-review";
// Roles & access, where an administrator names a steward (the launch checklist's step).
const STEWARD_ASSIGNMENT_PATH = "/m/organize/record";

// ============================================================================
// The Union Base "More" hub (prototype page id `settings`, screen label
// "Mobile · More"). This is the screen the bottom nav's ☰ More tab lands on at
// /m/settings: profile card, steward CTA, UNION and DO SOMETHING link lists,
// then the settings/chapter/security/account stacks — rebuilt pixel-to-pixel
// from the prototype with every live capability of the old Settings screen
// re-housed inside the prototype's card patterns.
// ============================================================================

const TOPIC_COPY = {
  deadlines: { labelKey: "settings.topicDeadlines", subKey: "settings.topicDeadlinesSub", icon: Clock3 },
  cases: { labelKey: "settings.topicCases", subKey: "settings.topicCasesSub", icon: FolderKanban },
  forms: { labelKey: "settings.topicForms", subKey: "settings.topicFormsSub", icon: FilePenLine },
  votes: { labelKey: "settings.topicVotes", subKey: null, icon: Vote },
  events: { labelKey: "settings.topicEvents", subKey: "settings.topicEventsSub", icon: MapPin },
  // Rendered for EVERYONE, deliberately: the tasks SURFACE is staff-only but
  // the notices are not — the assignee roster has no role filter, so a
  // role-less member can be handed a task and will receive the assignment
  // notice. Hiding the toggle from exactly that member would make the notice
  // unmutable for its least-consenting audience.
  tasks: { labelKey: "settings.topicTasks", ownNameKey: "staff.chapterWork", subKey: "settings.topicTasksSub", icon: BriefcaseBusiness },
  appointments: { labelKey: "settings.topicAppointments", subKey: "settings.topicAppointmentsSub", icon: CalendarDays },
  workload: { labelKey: "nav.workload", subKey: "settings.topicWorkloadSub", icon: ChartNoAxesColumnIncreasing },
  // REQ-UG-CHANNEL-CONTROLS-RESTORED-20261001: channel mentions, @here and
  // keyword alerts. Per-channel levels and mute live on each channel; this
  // switch decides whether those notices may also leave the app.
  messages: { labelKey: "settings.topicMessages", subKey: "settings.topicMessagesSub", icon: AtSign },
};

// An organization may give the tasks page a name of its own. The switch then
// says that name, as the page does.
function topicLabel(lang, t, { labelKey, ownNameKey }) {
  const own = ownNameKey ? t(ownNameKey) : "";
  return own && own !== translate(lang, ownNameKey) ? own : t(labelKey);
}

// Derived from the persistence list, never restated: a topic the writer cannot
// persist must not be offered as a switch.
// Union Ground carries no dues, so a dues topic is never offered even if a
// shared persistence list still names it.
const NOTIFICATION_TOPICS = NOTIFICATION_TOPIC_KEYS.filter((key) => key !== "dues").map((key) => ({ key, ...TOPIC_COPY[key] }));

// Union email from the engagement outbox (broadcasts, surveys, welcome mail).
// A one-click unsubscribe link in each email turns the matching switch off.
const ENGAGEMENT_EMAIL_COPY = {
  announcements: { labelKey: "settings.emailAnnouncements", subKey: "settings.emailAnnouncementsSub", icon: Megaphone },
  surveys: { labelKey: "settings.emailSurveys", subKey: "settings.emailSurveysSub", icon: Vote },
  welcome: { labelKey: "settings.emailWelcome", subKey: "settings.emailWelcomeSub", icon: Megaphone },
};
const ENGAGEMENT_EMAIL_CHOICES = ENGAGEMENT_EMAIL_PREFERENCE_KEYS.map((key) => ({ key, ...ENGAGEMENT_EMAIL_COPY[key] }));

// REQ-UG-ONBOARDING-ADMIN-SERVER-GAPS-20261104: the member's switch
// for the onboarding reminder staff can send; the server refuses a reminder
// while it is off. Shown with the topics, written like an email choice.
const REMINDER_COPY = {
  onboarding: { labelKey: "settings.topicOnboarding", subKey: "settings.topicOnboardingSub", icon: Timer },
};
const REMINDER_CHOICES = REMINDER_PREFERENCE_KEYS.map((key) => ({ key, ...REMINDER_COPY[key] }));
const NOTIFICATION_CHOICES = [...NOTIFICATION_TOPICS, ...REMINDER_CHOICES];
const PRACTICE_NOTIFICATION_CHOICES = NOTIFICATION_CHOICES.map((choice) => choice.key === "onboarding"
  ? { ...choice, subKey: "settings.topicOnboardingPracticeSub" }
  : choice);
// Choices that a write sends only when the member flips that switch.
const WRITE_WHEN_FLIPPED_KEYS = [...ENGAGEMENT_EMAIL_PREFERENCE_KEYS, ...REMINDER_PREFERENCE_KEYS];

// An absent key means "enabled" everywhere — in the enqueue trigger and here —
// so unset topics must render on.
const DEFAULT_TOPIC_PREFS = Object.fromEntries([...NOTIFICATION_TOPIC_KEYS, ...WRITE_WHEN_FLIPPED_KEYS].map((key) => [key, true]));

const DEMO_SESSIONS = [
  {
    handle: "demo-current",
    deviceLabel: "windows_computer",
    browserLabel: "chrome",
    current: true,
    lastActiveAt: "2026-08-12T15:30:00Z",
    sample: true,
  },
  {
    handle: "demo-remote",
    deviceLabel: "apple_mobile",
    browserLabel: "safari",
    current: false,
    lastActiveAt: "2026-08-11T19:15:00Z",
    sample: true,
  },
];

// The prototype's iOS-style pill switch (46×28, 22px knob). The pill itself is
// the switch control; the row around it is static so the accessible name stays
// the visible label and the sub-line stays the description.
function Toggle({ id, checked, pending = false, busy, onToggle, describedBy }) {
  return (
    <BusyButton
      type="button"
      className={checked ? "morehub-toggle is-on" : "morehub-toggle"}
      role="switch"
      aria-checked={checked}
      aria-labelledby={`${id}-label`}
      aria-describedby={describedBy ? `${id}-sub` : undefined}
      aria-busy={busy || undefined}
      pending={pending || busy}
      onClick={onToggle}
    >
      <span className="morehub-toggle__knob" aria-hidden="true" />
    </BusyButton>
  );
}

// A toggle row in the desktop prototype's settings-card row pattern: emoji
// glyph in a fixed 24px slot, bold label + muted sub, pill switch on the right.
function ToggleRow({ icon, id, label, sub, checked, pending = false, busy, onToggle }) {
  const Icon = icon;
  return (
    <div className="setin-row setin-row--toggle">
      {Icon ? <span className="setin-row__icon" aria-hidden="true"><Icon size={18} /></span> : null}
      <span className="setin-row__text">
        <strong id={`${id}-label`}>{label}</strong>
        {sub ? <small id={`${id}-sub`}>{sub}</small> : null}
      </span>
      <Toggle id={id} checked={checked} pending={pending} busy={busy} onToggle={onToggle} describedBy={Boolean(sub)} />
    </div>
  );
}

function formatQuietTime(value, t) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value || "");
  if (!match) return null;
  const hours = Number(match[1]);
  if (hours > 23) return null;
  const suffix = t(hours >= 12 ? "settings.quietPm" : "settings.quietAm");
  return `${hours % 12 || 12}:${match[2]} ${suffix}`;
}

function sessionDeviceIcon(session) {
  return /(mobile|phone|iphone|android)/i.test(session?.deviceLabel || "") ? Smartphone : Monitor;
}

// A tappable list row in the prototype's 54px hub pattern: glyph, bold label,
// optional red/gold badge or muted meta, chevron.
function HubRow({ icon, label, badge, badgeTone, meta, onActivate, href, refused = false, busy = false }) {
  // A destination the shell's route guard would refuse is not offered at all:
  // rendering it hands the member a control whose only outcome is a bounced
  // URL and a refusal toast (see navTarget below).
  if (refused) return null;
  const Icon = icon;
  const inner = (
    <>
      <span className="morehub-row__icon" aria-hidden="true"><Icon size={19} /></span>
      <span className="morehub-row__label">{label}</span>
      {badge ? <span className={badgeTone === "gold" ? "morehub-row__badge morehub-row__badge--gold" : "morehub-row__badge"}>{badge}</span> : null}
      {meta ? <span className="morehub-row__meta">{meta}</span> : null}
      <span className="morehub-row__chev" aria-hidden="true"><ChevronRight size={18} /></span>
    </>
  );
  if (href) {
    return <a className="morehub-row morehub-row--nav" href={href} target="_blank" rel="noopener noreferrer">{inner}</a>;
  }
  return <BusyButton type="button" className="morehub-row morehub-row--nav" pending={busy} aria-busy={busy || undefined} onClick={onActivate}>{inner}</BusyButton>;
}

// REQ-UG-MEMBER-FIND-MY-STEWARD-HOME-ENTRY-20260922. A steward decides for
// themselves whether members see a direct address or number beside their name
// on the Find-my-steward card. This is the ONLY writer: the RPC behind it takes
// no steward id, so nobody can publish someone else's channel, and the default
// with no saved row is the in-app conversation alone.
// REQ-UG-MEMBER-OFFICER-MESSAGING-AND-VISIBILITY-20261030: a
// chapter officer or administrator shares here too (members-only: the members
// of their chapter, on Who runs this chapter); bodyKey says where it shows.
function StewardContactVisibilityCard({ api, uid, t, bodyKey = "settings.stewardContactBody" }) {
  const busyWriteRef = useRef(new Set());
  const [value, setValue] = useState(null);
  const [state, setState] = useState("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => api.load())
      .then((loaded) => { if (live) { setValue(loaded); setState("ready"); } })
      .catch(() => { if (live) setState("error"); });
    return () => { live = false; };
  }, [api]);

  if (state === "loading") return <section className="setin-card"><p>{t("settings.stewardContactLoading")}</p></section>;
  if (state === "error") {
    return <section className="setin-card"><p role="alert">{t("settings.stewardContactError")}</p></section>;
  }

  const patch = (next) => setValue((current) => ({ ...current, ...next }));
  const save = async () => {
    return runBusyWrite(busyWriteRef, "busy", async (releaseBusyWrite) => {
      setBusy(true);
      try {
        const saved = await api.save(value);
        setValue(saved);
        setState("saved");
      } catch (error) {
        setState(sharedDemoPracticeRefusalKey(error) ? "practice" : "saveError");
      } finally {
        setBusy(false);

        releaseBusyWrite();
      }
    });
  };

  return (
    <section className="setin-card steward-contact" aria-labelledby={`${uid}-steward-contact-title`}>
      <div className="setin-card__head">
        <h2 id={`${uid}-steward-contact-title`}>{t("settings.stewardContactTitle")}</h2>
        <p>{t(bodyKey)}</p>
      </div>
      <div className="steward-contact__row">
        <label htmlFor={`${uid}-steward-share-email`}>
          <input
            id={`${uid}-steward-share-email`}
            type="checkbox"
            checked={value.shareEmail}
            onChange={(event) => patch({ shareEmail: event.target.checked })}
          />
          {t("settings.stewardContactShareEmail")}
        </label>
        <label htmlFor={`${uid}-steward-email`}>
          <span>{t("settings.stewardContactEmail")}</span>
          <input
            id={`${uid}-steward-email`}
            type="email"
            value={value.contactEmail ?? ""}
            onChange={(event) => patch({ contactEmail: event.target.value })}
          />
        </label>
      </div>
      <div className="steward-contact__row">
        <label htmlFor={`${uid}-steward-share-phone`}>
          <input
            id={`${uid}-steward-share-phone`}
            type="checkbox"
            checked={value.sharePhone}
            onChange={(event) => patch({ sharePhone: event.target.checked })}
          />
          {t("settings.stewardContactSharePhone")}
        </label>
        <label htmlFor={`${uid}-steward-phone`}>
          <span>{t("settings.stewardContactPhone")}</span>
          <input
            id={`${uid}-steward-phone`}
            type="tel"
            value={value.contactPhone ?? ""}
            onChange={(event) => patch({ contactPhone: event.target.value })}
          />
        </label>
      </div>
      <BusyButton type="button" className="dialog-primary" pending={busy} onClick={save}>
        {busy ? t("settings.stewardContactSaving") : t("settings.stewardContactSave")}
      </BusyButton>
      {state === "saved" && <p className="steward-contact__note" role="status">{t("settings.stewardContactSaved")}</p>}
      {(state === "saveError" || state === "practice") && <p className="steward-contact__note" role="alert">{t(state === "practice" ? "rpcError.sharedDemoPracticeOnly" : "settings.stewardContactSaveError")}</p>}
      <p className="steward-contact__note">{t("settings.stewardContactDefault")}</p>
    </section>
  );
}

// REQ-UG-PROFILE-WORKPLACE-JOB-PHONE-AND-PRONOUNS-20261006. The
// member keeps their own pronouns, job, worksite and phone here and decides
// who sees them. Nothing is shared by default; "admins" shows the shared
// fields in the member directory to administrators and, for their own chapter,
// to its President and Secretary-Treasurer (private.member_directory_officer,
// item 2 inside "Owner item 4"). No other role reads them by name.
function ProfileDetailsCard({ api, uid, t }) {
  const busyWriteRef = useRef(new Set());
  const [value, setValue] = useState(null);
  const [savedValue, setSavedValue] = useState(null);
  const [state, setState] = useState("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => api.load())
      .then((loaded) => { if (live) { setValue(loaded); setSavedValue(loaded); setState("ready"); } })
      .catch(() => { if (live) setState("error"); });
    return () => { live = false; };
  }, [api]);

  if (state === "loading") return <section className="setin-card"><p>{t("settings.profileDetailsLoading")}</p></section>;
  if (state === "error") {
    return <section className="setin-card"><p role="alert">{t("settings.profileDetailsError")}</p></section>;
  }

  const patch = (next) => {
    setValue((current) => ({ ...current, ...next }));
    setState("dirty");
  };
  const save = async (event) => {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      event.preventDefault();
      if (busy) return;
      return async (releaseBusyWrite) => {
      setBusy(true);
      try {
        const saved = await api.save(value, savedValue);
        setValue(saved);
        setSavedValue(saved);
        setState(api.practice ? "practice" : "saved");
      } catch (error) {
        // Only the server's phone-format refusal is about the phone; anything
        // else (offline, session, timeout) gets the plain not-saved message.
        const badPhone = error?.code === "22023" && /invalid phone number/.test(error?.message ?? "");
        setState(error?.code === "PT409" ? "conflict" : badPhone ? "phoneError" : "saveError");
      } finally {
        setBusy(false);

        releaseBusyWrite();
      }
          };
    }, event);
  };
  const text = (key, field, props = {}) => (
    <label htmlFor={`${uid}-profile-${field}`}>
      {t(key)}
      <BusyInput
        id={`${uid}-profile-${field}`}
        value={value[field] ?? ""}
        pending={busy}
        onChange={(event) => patch({ [field]: event.target.value })}
        {...props}
      />
    </label>
  );
  const visibility = (key, field) => (
    <label htmlFor={`${uid}-profile-${field}`}>
      {t(key)}
      <BusySelect id={`${uid}-profile-${field}`} value={value[field]} pending={busy} onChange={(event) => patch({ [field]: event.target.value })}>
        <option value="only_me">{t("settings.profileDetailsOnlyMe")}</option>
        <option value="admins">{t("settings.profileDetailsAdmins")}</option>
      </BusySelect>
    </label>
  );

  return (
    <form className="setin-card profile-details" aria-labelledby={`${uid}-profile-details-title`} onSubmit={save}>
      <div className="setin-card__head">
        <h2 id={`${uid}-profile-details-title`}>{t("settings.profileDetailsTitle")}</h2>
        <p>{t("settings.profileDetailsBody")}</p>
      </div>
      <div className="profile-details__grid">
        {text("settings.profileDetailsPronouns", "pronouns", { maxLength: 40, autoComplete: "off" })}
        {text("settings.profileDetailsJobTitle", "jobTitle", { maxLength: 120, autoComplete: "organization-title" })}
        {text("settings.profileDetailsWorksite", "worksite", { maxLength: 160, autoComplete: "off", list: `${uid}-worksites` })}
        {text("roster.shift", "shift", { maxLength: 120, list: `${uid}-shifts` })}
        {text("roster.classification", "classification", { maxLength: 120, list: `${uid}-classifications` })}
        {[['worksite','worksites'],['shift','shifts'],['classification','classifications']].map(([field, list]) => <datalist id={`${uid}-${list}`} key={field}>
          {(value.workplaceOptions?.[field] ?? []).map((option) => <option key={option} value={option} />)}
        </datalist>)}
        {visibility("settings.profileDetailsVisibility", "detailsVisibility")}
        {text("settings.profileDetailsPhone", "phone", { type: "tel", inputMode: "tel", maxLength: 40, autoComplete: "tel" })}
        {visibility("settings.profileDetailsPhoneVisibility", "phoneVisibility")}
      </div>
      <p className="profile-details__note">{t("roster.visibility")} {t("roster.suggestions")}</p>
      <BusyButton type="submit" className="dialog-primary" pending={busy}>
        {busy ? t("settings.profileDetailsSaving") : t("settings.profileDetailsSave")}
      </BusyButton>
      {state === "saved" && <p className="profile-details__note" role="status">{t("settings.profileDetailsSaved")}</p>}
      {state === "practice" && <p className="profile-details__note" role="status">{t("rpcError.sharedDemoPracticeOnly")}</p>}
      {state === "dirty" && !busy && <p className="profile-details__note" role="status">{t("settings.profileDetailsUnsaved")}</p>}
      {state === "conflict" && <p className="profile-details__note" role="alert">{t("settings.profileDetailsConflict")}</p>}
      {state === "saveError" && <p className="profile-details__note" role="alert">{t("settings.profileDetailsSaveError")}</p>}
      {state === "phoneError" && <p className="profile-details__note" role="alert">{t("settings.profileDetailsPhoneError")}</p>}
      <p className="profile-details__note">
        {savedValue.detailsVisibility === "admins" || savedValue.phoneVisibility === "admins"
          ? t("settings.profileDetailsShared")
          : t("settings.profileDetailsDefault")}
      </p>
    </form>
  );
}

// REQ-UG-WHO-RUNS-THIS-CHAPTER-AND-ONE-WORD-FOR-STAFF-20261006. One
// screen naming the chapter's officers, President and administrators, and the
// one place the app defines "staff" and "staff hat". Name, title and role only.
// REQ-UG-MEMBER-OFFICER-MESSAGING-AND-VISIBILITY-20261030: each
// person the server says the member may write to has a Message button, and an
// email or phone appears only when that officer shared it with members.
function ChapterLeadershipCard({ api, uid, t, onMessage = null, viewerIsAdmin = false, adminHatWorn = false }) {
  const [state, setState] = useState({ phase: "loading", people: [], chapterId: null });
  const [reads, setReads] = useState(0);
  const [granting, setGranting] = useState(null);
  // Record 8435: every grant shares one busy state, so they share one lock. It
  // ends where granting does, so a grant that throws at once leaves a ready
  // button that sends.
  const grantWriteRef = useRef(new Set());
  const [grantNote, setGrantNote] = useState(null);

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => api.load())
      .then((loaded) => { if (live) setState({ phase: "ready", people: loaded?.people ?? [], chapterId: loaded?.chapterId ?? null }); })
      .catch(() => { if (live) setState({ phase: "error", people: [], chapterId: null }); });
    return () => { live = false; };
  }, [api, reads]);

  // REQ-UG-SCOPED-ROLES-AND-OFFICER-ACCESS-20261030 (, finding
  // 69): someone titled President without President access sees who can give
  // it, and a chapter administrator can give it from here.
  // The viewer's own roles count as well as their row: the roster is capped,
  // and an administrator ranked past the cap still administers.
  // set_member_chapter_role checks the authority either way.
  // Giving access is a chapter-administration action, so it is offered only
  // under the explicitly worn Admin hat, the rule the desk rail follows
  // (AGENTS.md). Under Member or another hat the
  // roster stays readable and the action is not shown.
  const me = state.people.find((person) => person.id === api.selfId) ?? null;
  const viewerAdministers = adminHatWorn && (viewerIsAdmin || Boolean(me?.administrator || me?.organizationAdministrator));
  const chapterAdministrators = state.people.filter((person) => person.id !== api.selfId && person.administrator);
  const roleLabel = (role) => t(role === "president" ? "settings.leadershipPresident" : "settings.leadershipAdministrator");

  function grantPresident(person) {
    return runBusyWrite(grantWriteRef, "grant-president", (unlock) => grantPresidentNow(person, unlock));
  }

  async function grantPresidentNow(person, unlock) {
    if (granting || !state.chapterId || typeof api.grantPresident !== "function") { unlock(); return; }
    setGranting(person.id);
    setGrantNote(null);
    try {
      await api.grantPresident(person.id, state.chapterId);
      setGrantNote({ ok: true, text: t("settings.leadershipGranted", { name: person.name }) });
      setReads((count) => count + 1);
    } catch {
      setGrantNote({ ok: false, text: t("settings.leadershipGrantFailed") });
    } finally {
      setGranting(null);
      unlock();
    }
  }

  function accessPath(person) {
    const role = titleOnlyRole(person);
    if (!role) return null;
    if (person.id === api.selfId) {
      return <p className="chapter-leadership__access">{chapterAdministrators.length
        ? t("settings.leadershipTitleOnlySelf", { title: person.title, role: roleLabel(role), names: chapterAdministrators.map((admin) => admin.name).join(", ") })
        : t("settings.leadershipTitleOnlySelfNoAdmin", { title: person.title, role: roleLabel(role) })}</p>;
    }
    if (role === "president" && viewerAdministers && typeof api.grantPresident === "function") {
      return <BusyButton type="button" className="chapter-leadership__grant" pending={Boolean(granting)} onClick={() => grantPresident(person)}>
        {t("settings.leadershipGrantPresident", { name: person.name })}
      </BusyButton>;
    }
    return null;
  }

  return (
    <section className="setin-card chapter-leadership" aria-labelledby={`${uid}-leadership-title`}>
      <div className="setin-card__head">
        <h2 id={`${uid}-leadership-title`}>{t("settings.leadershipTitle")}</h2>
        <p>{t("settings.leadershipBody")}</p>
        {state.chapterId && <ActingOfficers key={JSON.stringify([api.selfId, state.chapterId])} api={api} chapterId={state.chapterId} />}
      </div>
      {state.phase === "loading" && <p>{t("settings.leadershipLoading")}</p>}
      {state.phase === "error" && <p role="alert">{t("settings.leadershipError")}</p>}
      {state.phase === "ready" && state.people.length === 0 && <p>{t("settings.leadershipEmpty")}</p>}
      {state.phase === "ready" && state.people.length > 0 && (
        <ul className="chapter-leadership__list">
          {state.people.map((person) => (
            <li key={person.id}>
              <strong>{person.name}</strong>
              <small>{leadershipRoleLine(person, t)}</small>
              {person.contact?.email && <small>{t("officerContact.email")}: <a href={`mailto:${person.contact.email}`}>{person.contact.email}</a></small>}
              {person.contact?.phone && <small>{t("officerContact.phone")}: <a href={`tel:${person.contact.phone}`}>{person.contact.phone}</a></small>}
              {onMessage && person.canMessage && (
                <button type="button" className="dialog-secondary chapter-leadership__message" aria-label={t("officerContact.messageNamed", { name: person.name })} onClick={() => onMessage(person)}>
                  {t("officerContact.message")}
                </button>
              )}
              {accessPath(person)}
            </li>
          ))}
        </ul>
      )}
      {grantNote && <p className="chapter-leadership__note" role={grantNote.ok ? "status" : "alert"}>{grantNote.text}</p>}
      <p className="chapter-leadership__note">{t("settings.leadershipStaffDefinition")}</p>
    </section>
  );
}

const SMS_INACTIVE_KEYS = { error: "settings.smsError", disabled: "settings.smsDisabled" };
// Match set_my_sms_consent: + followed by 8–15 digits, starting with 1–9.
const SMS_PHONE_DIGITS = { min: 8, max: 15 };
const SMS_PHONE_PATTERN = new RegExp(`^\\+[1-9][0-9]{${SMS_PHONE_DIGITS.min - 1},${SMS_PHONE_DIGITS.max - 1}}$`, "u");

function normalizeSmsPhone(value) {
  const compact = value.replace(/[\s()[\]-]/gu, "");
  const phone = /^[0-9]{10}$/u.test(compact) ? `+1${compact}` : compact;
  return SMS_PHONE_PATTERN.test(phone) ? phone : null;
}

// /m/settings?learning=manage is the governed quotes-and-lessons editor for
// every hat: Settings is a shared account view, so staff reach it without
// changing hat and no route guard is widened. Only the editor page mounts
// there; the server decides who may manage anything and refuses the rest.
// learningContent is App's wiring (session, per-session client factory,
// selected organization and chapter, language).
export function SettingsView(props) {
  const { learningContent = null, learningSection = null, onLearningSection = null, alt = false, onOpenHome = null } = props;
  const { t } = useLang();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const editorHat = useWorkspace()?.hat || "member";
  if (learningSection === "manage" && learningContent) {
    // The editor is this page's own About this page entry; the shared mount
    // draws nothing for ?learning=manage.
    const manage = <PageWithHelp help={<PageExplainer pathname={LEARNING_EDITOR_PATH} hat={editorHat} allowDeferred />}><LearningLearnArea {...learningContent} section="manage" returnTo="settings" onSection={onLearningSection} /></PageWithHelp>;
    // Under the alternate shell the editor keeps its own h1 below the
    // prototype's crumb trail (REQ-UG-ALT-PORT-MEMBER-PAGES-20261030).
    if (alt) {
      return (
        <div className={fern ? "ug-alt-help fern-settings" : "ug-alt-help"}>
          <section className={fern ? "ug-page-hero ug-alt-help-hero fern-settings__account-hero" : "ug-page-hero ug-alt-help-hero"}><div className="ug-wrap"><HelpCrumbs onOpenHome={onOpenHome} trail={[{ label: t("altHelpPages.account"), href: "/m/settings", onOpen: () => onLearningSection?.("library") }, { label: t("learningContent.library.manage") }]} /></div></section>
          <div className="ug-wrap ug-legacy">{manage}</div>
        </div>
      );
    }
    return (
      <div className={fern ? "screen fern-settings" : "screen"}>
        {manage}
      </div>
    );
  }
  return <SettingsHub {...props} fern={fern} />;
}

function SettingsCalendarFeed({ loadStatus, rotate, revoke, stepUpPrompt }) {
  const { t } = useLang();
  const { status, link, busy, retrying, retry, mint, turnOff, nextActionRef } = useCalendarFeed(loadStatus, rotate, revoke);
  const [copied, setCopied] = useState(false);
  const replaceWarningId = useId();
  const active = status === "active";
  const ready = active || status === "inactive";

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // The field stays selectable when the clipboard is unavailable.
    }
  }

  if (status === "refused") return stepUpPrompt;

  return <>
    <p className="setin-note">{t("settings.calendarSub")}</p>
    <p className="setin-note">{t("settings.calendarShareWarning")}</p>
    {loadStatus && <p className={ready ? "visually-hidden" : "setin-note"} role="status">
      {status === "loading" && t("settings.calendarStatusLoading")}
      {status === "error" && t("settings.calendarStatusFailed")}
    </p>}
    {link && (
      <>
        <p className="setin-note">{t("settings.calendarOnceWarning")}</p>
        <div className="setin-linkbox">
          <input value={link} readOnly aria-label={t("settings.calendarHeading")} onFocus={(event) => event.target.select()} />
          <button type="button" className="dialog-primary" onClick={copyLink}>{copied ? t("settings.calendarCopied") : t("rights.copy")}</button>
        </div>
      </>
    )}
    {active && rotate && <p id={replaceWarningId} className="setin-note">{t("settings.calendarReplaceWarning")}</p>}
    <div className="setin-actions">
      {(status === "error" || retrying) && <BusyButton type="button" className="dialog-secondary" pending={retrying} onClick={retry}>{t("settings.calendarStatusRetry")}</BusyButton>}
      {ready && rotate && <BusyButton ref={!active ? nextActionRef : undefined} type="button" className="dialog-primary" pending={busy} aria-describedby={active ? replaceWarningId : undefined} onClick={() => mint(() => setCopied(false))}>{t(active ? "settings.calendarReplaceLink" : "settings.calendarGetLink")}</BusyButton>}
      {active && revoke && <BusyButton ref={nextActionRef} type="button" className="dialog-secondary" pending={busy} onClick={(event) => turnOff(event, () => setCopied(false))}>{t("settings.calendarRevoke")}</BusyButton>}
    </div>
  </>;
}

function SettingsHub({ fern, unitSettingsApi = null, alt = false, onOpenHome = null, keyboardShortcutsOffered = true, announcementContext = null, data, siteView = null, onProfile, onNavigate, canNavigateView = null, memberHatOpensHeldPlanes = false, stewardPresence = null, adminHatWorn = false, onSignOut, signingOut = false, onAddShortcut, lang, onLanguage, onNotificationPrefs, onFocusSettings, push, onPushSubscribe, onPushRefresh, onPushUnsubscribe, onCalendarRotate, onCalendarRevoke, loadCalendarFeedStatus, calendarFeedScope, authClient, onMfaChanged, onLoadSessions, onRevokeSession, onSignOutEverywhere, sessionDemo = false, sharedAccount = false, visitorMessageWorkflow = null, memberPinSurface = true, sessionRestricted = false, stepUpPrompt = null, stewardContactApi = null, onMessageOfficer = null, chapterLeadershipApi = null, seniorityApi = null, profileDetailsApi = null, pulseScorePreferenceApi = null, formAutofillApi = null, learningContent = null, onLearningSection = null, requestsPanel = null, personalReminders = null, navPins = null }) {
  const busyWriteRef = useRef(new Set());
  const pageTitle = useWorkspaceTitle(null);
  const workspace = useWorkspace();
  const helpLast = usePhoneWidth();
  const { t, lang: uiLang, regionalFormats } = useLang();
  // Every switch is named from OUTSIDE the pill via `${id}-label` / `${id}-sub`
  // ids. Those used to be fixed strings ("push", "dnd", …), so two mounted
  // copies of this view would collide and cross-wire aria-labelledby — scope
  // every id under this instance's useId prefix instead.
  const uid = useId();
  const member = data.member || {};
  // A signed-in session's last activity is a moment shown on the
  // reader's own clock: their unit clock inside the open chapter, else that
  // chapter's, else the organization's, never a fixed Eastern clock.
  const sessionZone = homeViewerTimeZone(useGroupTimeZones()?.zones, member.chapterId ?? null);
  const isSteward = (data.roles || []).includes("steward");
  // UX-UG-ADMIN-NOT-TOLD-ONBOARDING-NEEDS-CHECKLIST-20261018: a new
  // organization's creator lands here (?next=setup-review) to turn on two-step
  // sign-in. Once it is on and the admin role is back, offer setup next.
  const offerSetupNext = typeof window !== "undefined"
    && new URLSearchParams(window.location.search).get("next") === SETUP_REVIEW_NEXT
    && (data.roles || []).includes("admin")
    && data.staffMfa?.enrolled === true && data.staffMfa?.blocked !== true;
  const demoAnalyticsEnabled = useSyncExternalStore(subscribeDemoAnalytics, () => isDemoAnalyticsEnabled());
  const [demoAnalyticsUnsaved, setDemoAnalyticsUnsaved] = useState(false);
  const keyboardShortcutsOn = useKeyboardShortcutsEnabled();
  const keyboardShortcutsAvailable = useKeyboardShortcutsAvailable();
  const [keyboardShortcutsUnsaved, setKeyboardShortcutsUnsaved] = useState(false);
  // A member who turned shortcuts on elsewhere must
  // still reach the switch to turn them off. Once it has been shown on this
  // visit it stays, so turning it off does not pull it out from under them.
  const [keyboardShortcutsShown, setKeyboardShortcutsShown] = useState(keyboardShortcutsOn);
  useEffect(() => { if (keyboardShortcutsOn) setKeyboardShortcutsShown(true); }, [keyboardShortcutsOn]);
  // Optimistic topic toggles: flip locally first, then persist; revert if the
  // write fails so the switch never lies about what the server holds.
  const [prefs, setPrefs] = useDeviceParityState("settings.notificationPrefs", () => ({
    ...DEFAULT_TOPIC_PREFS,
    ...(member.notificationPrefs || {}),
    // An unset welcome choice follows announcements, which governed welcome
    // mail before it had its own switch (the database applies the same rule).
    ...(Object.hasOwn(member.notificationPrefs || {}, "welcome")
      ? {}
      : { welcome: member.notificationPrefs?.announcements !== false }),
  }));
  const [prefsBusy, setPrefsBusy] = useState(false);
  const accountWorkflow = useMessageWorkflowPreference(visitorMessageWorkflow ? "" : member.id || "");
  const [messageWorkflow, saveMessageWorkflow] = visitorMessageWorkflow ?? accountWorkflow;
  // A layout this browser could not store goes back to the one before, and the card says why.
  const [messageWorkflowFailed, setMessageWorkflowFailed] = useState(null);
  const setMessageWorkflow = (next) => {
    const previous = messageWorkflow;
    setMessageWorkflowFailed(saveMessageWorkflow(next) === false ? previous : null);
  };
  const [pushBusy, setPushBusy] = useState(false);
  const [sms, setSms] = useState(null);
  const [smsPhone, setSmsPhone] = useState("");
  const [smsBusy, setSmsBusy] = useState(false);
  const [smsError, setSmsError] = useState("");
  const [smsWriteUnconfirmed, setSmsWriteUnconfirmed] = useState(false);
  const [smsPhoneError, setSmsPhoneError] = useState("");
  const [focusBusy, setFocusBusy] = useState(false);
  const [sessions, setSessions] = useState(sessionDemo ? DEMO_SESSIONS : null);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const sortedSessions = [...(sessions || [])].sort((a, b) =>
    (Date.parse(b.lastActiveAt) || 0) - (Date.parse(a.lastActiveAt) || 0));
  const visibleSessions = showAllSessions ? sortedSessions : sortedSessions.slice(0, 10);
  const [sessionsError, setSessionsError] = useState(false);
  const [sessionActionError, setSessionActionError] = useState("");
  const [sessionNotice, setSessionNotice] = useState("");
  const [confirmSession, setConfirmSession] = useState(null);
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  const [sessionBusy, setSessionBusy] = useState("");
  const [returnSessionFocus, setReturnSessionFocus] = useState("");
  const [returnEverywhereFocus, setReturnEverywhereFocus] = useState(false);
  const sessionConfirmRef = useRef(null);
  const everywhereConfirmRef = useRef(null);
  const sessionActionRefs = useRef(new Map());
  const everywhereActionRef = useRef(null);
  const sessionNoticeRef = useRef(null);
  // Quiet hours offer the full world list, led by the person's
  // group's zone, which saves empty (null) so the hours follow that group. A
  // zone the person chose stays selected and selectable, and empty is never
  // shown or written as New York.
  const personTimeZone = usePersonTimeZone();
  const groupZones = useGroupTimeZones()?.zones;
  const zonesReleased = groupZones?.released === true;
  // The clock an empty zone follows on the server: that of the chapter open
  // there, which another tab may have changed.
  const homeTimeZone = groupZones?.homeTimeZone ?? personTimeZone;
  const savedTimeZone = member.quietHoursTimezone || "";
  // The quiet-hours zone is held in state, so a pick made before
  // the group-zone read answers survives the list changing under it; a newly
  // saved or loaded zone resets it.
  const [quietZone, setQuietZone] = useState(savedTimeZone);
  useEffect(() => { setQuietZone(savedTimeZone); }, [savedTimeZone]);
  const focusTimeZones = useMemo(() => zoneChoicesKeeping(savedTimeZone, timeZoneChoices()), [savedTimeZone]);

  // Live counts for the hub-row metas: prototype values ("1 EARNED", "3 this
  // month", "1 DRAFT") are seed data — these are the member's real numbers.
  // data.events carries the full chapter archive (past rows included) so the
  // Events screen can show attendance history and cancellations. The shortcut
  // counts the same upcoming events as the Events page's Coming up KPI.
  const nowMs = Date.now();
  const upcomingEvents = (data.events || []).filter((item) => isUpcomingMemberEvent(item, nowMs)).length;
  const inProgressForms = (data.forms || []).filter(isFormInProgress).length;

  // Name the hat being worn, as the rail does, so an
  // Admin or President reading their own profile is not told they are a Member.
  const wornHatKey = STAFF_PLANES.find((plane) => plane.key === workspace?.hat)?.labelKey ?? null;
  const roleLine = [
    wornHatKey ? t(wornHatKey) : t("morehub.roleMember"),
    !wornHatKey && isSteward ? t("morehub.roleSteward") : null,
    member.chapterName || null,
  ].filter(Boolean).join(" · ");

  const go = (view, path) => { if (onNavigate) onNavigate(view, path); };

  // The hub renders the same rows for every hat, but the shell refuses a
  // member-plane route while a staff hat is worn: the tap changed the URL,
  // the guard snapped it back to the plane, and the member got "Your Steward
  // hat cannot open that page" for a control this hub itself offered.
  // `canNavigateView` is the shell's own guard bound to the selected hat
  // (App's explicitHatAllowsView), so the row and the route it would trigger
  // can never disagree — one call decides both whether the row appears and
  // where it goes, and no hat is switched implicitly. No predicate (the
  // member hat, or a mount that does not pass one) offers every row.
  // The way back to Admin is offered where the shell would open it: under the
  // Admin hat, or under Member when the shell's own entrance rule lets a
  // Member-worn account enter a plane it holds the role for (the SaaS origin
  // with roles known; App answers that as memberHatOpensHeldPlanes). SAMPLE
  // hats are separate persona accounts, so there the Member hat gets no link,
  // and another worn staff hat is refused, so no link either.
  const adminSetupPath = adminSetupPathFromSearch(window.location.search);
  // One rule for every admin-desk link on this page (also the
  // Member tools chapter setup below): no guard passed, the guard lets the worn
  // hat open the admin path, or the Member hat may enter a plane it holds.
  const adminDeskOpens = (path) => !canNavigateView
    || canNavigateView("admin", path)
    || memberHatOpensHeldPlanes;
  const adminLinkAllowed = adminDeskOpens(adminSetupPath);
  const navTarget = (view, path) => ({
    refused: canNavigateView ? !canNavigateView(view, path) : false,
    onActivate: () => go(view, path),
  });

  // Each write sends the WHOLE prefs object, so two toggles in flight at once
  // race: whichever lands last wins and silently undoes the other. The visible
  // result is a switch showing "off" while the server still has the topic on —
  // i.e. mail the member believes they stopped. One write at a time.
  async function togglePref(key) {
    return prepareBusyWrite(busyWriteRef, "prefsBusy", () => {
      if (prefsBusy) return;
      const previous = prefs;
      const next = { ...prefs, [key]: !prefs[key] };
      if (sharedAccount && key === "onboarding") {
        setPrefs(next);
        return;
      }
      return async (releaseBusyWrite) => {
      setPrefs(next);
      setPrefsBusy(true);
      // An engagement email choice is written only when the member flips that
      // switch, so a topic toggle can never re-subscribe someone who used an
      // email's unsubscribe link after this screen loaded.
      const persisted = Object.fromEntries(Object.entries(next)
        .filter(([name]) => !WRITE_WHEN_FLIPPED_KEYS.includes(name) || name === key));
      try {
        await onNotificationPrefs(persisted);
      } catch {
        setPrefs(previous);
      } finally {
        setPrefsBusy(false);

        releaseBusyWrite();
      }
          };
    });
  }

  async function pushAction(action) {
    return prepareBusyWrite(busyWriteRef, "pushBusy", () => {
      if (pushBusy) return;
      return async (releaseBusyWrite) => {
      setPushBusy(true);
      try {
        await action();
      } finally {
        setPushBusy(false);

        releaseBusyWrite();
      }
          };
    });
  }

  const pushAvailable = push && push.supported && !push.denied;

  // The alternate shell's Account figures count this year's actions from the
  // member's own point events when the rewards summary carries no count;
  // null (a dash) until the read lands or when it fails.
  const [actionsThisYear, setActionsThisYear] = useState(null);
  const needsActionCount = alt && Boolean(authClient) && data?.rewards?.actionsYtd == null;
  useEffect(() => {
    if (!needsActionCount) return undefined;
    let active = true;
    countMemberActionsThisYear(authClient).then((count) => { if (active) setActionsThisYear(count); }, () => {});
    return () => { active = false; };
  }, [needsActionCount, authClient]);

  useEffect(() => {
    if (!authClient || sharedAccount) {
      setSms(null);
      setSmsPhone("");
      setSmsPhoneError("");
      setSmsError("");
      setSmsWriteUnconfirmed(false);
      return undefined;
    }
    let active = true;
    setSmsError("");
    Promise.resolve(authClient.rpc("get_my_sms_preference")).then(({ data: value, error }) => {
      if (!active) return;
      if (error || !value) setSmsError("settings.smsUnavailable");
      else {
        setSms(value);
        setSmsWriteUnconfirmed(false);
      }
    }, () => { if (active) setSmsError("settings.smsUnavailable"); });
    return () => { active = false; };
  }, [authClient, sharedAccount]);

  async function saveSms(consented) {
    return prepareBusyWrite(busyWriteRef, "smsBusy", () => {
      if (!authClient || smsBusy) return;
      const phone = consented ? normalizeSmsPhone(smsPhone) : null;
      setSmsError("");
      if (consented && !phone) {
        setSmsPhoneError("settings.smsPhoneInvalid");
        return;
      }
      setSmsPhoneError("");
      return async (releaseBusyWrite) => {
        setSmsBusy(true);
        try {
          const { data: value, error } = await authClient.rpc("set_my_sms_consent", {
            p_phone_e164: phone,
            p_consented: consented,
          });
          if (error) throw error;
          if (value?.consented !== consented || typeof value.activationStatus !== "string") {
            throw new Error("Unreadable SMS consent receipt");
          }
          setSms(value);
          setSmsWriteUnconfirmed(false);
          if (!consented) setSmsPhone("");
        } catch (error) {
          // The chapter-inactive refusal uses the same SQLSTATE.
          if (consented && error?.code === "22023" && error.message === "valid E.164 phone required") {
            setSmsPhoneError("settings.smsPhoneRefused");
          } else if (error?.code === "22023" && error.message === "sms is not active for this chapter") {
            setSmsError("settings.smsChapterRefused");
          } else if (error?.code === "PGRST301" || error?.code === "PGRST303"
            || (error?.code === "42501" && error.message === "authentication required")) {
            setSmsError("settings.smsSignInRefused");
          } else {
            // An error from the network or gateway can arrive after the change.
            setSmsWriteUnconfirmed(true);
            setSmsError("settings.smsConsentUnconfirmed");
          }
        } finally {
          setSmsBusy(false);
          releaseBusyWrite();
        }
      };
    });
  }

  useEffect(() => {
    if (sessionDemo) {
      setSessions(DEMO_SESSIONS);
      setSessionsError(false);
      return undefined;
    }
    if (!onLoadSessions) return undefined;
    let active = true;
    setSessions(null);
    setSessionsError(false);
    Promise.resolve(onLoadSessions()).then(
      (rows) => {
        if (active) setSessions(Array.isArray(rows) ? rows : []);
      },
      () => {
        if (active) {
          setSessions(null);
          setSessionsError(true);
        }
      },
    );
    return () => { active = false; };
  }, [onLoadSessions, sessionDemo]);

  useEffect(() => {
    if (confirmSession) sessionConfirmRef.current?.focus();
  }, [confirmSession]);

  useEffect(() => {
    if (confirmEverywhere) everywhereConfirmRef.current?.focus();
  }, [confirmEverywhere]);

  useEffect(() => {
    if (!returnSessionFocus || confirmSession) return;
    sessionActionRefs.current.get(returnSessionFocus)?.focus();
  }, [confirmSession, returnSessionFocus]);

  useEffect(() => {
    if (!returnEverywhereFocus || confirmEverywhere) return;
    everywhereActionRef.current?.focus();
  }, [confirmEverywhere, returnEverywhereFocus]);

  useEffect(() => {
    if (sessionNotice) sessionNoticeRef.current?.focus();
  }, [sessionNotice]);

  function sessionLabel(session) {
    const device = t(`settings.sessionDevice.${session.deviceLabel || "signed_in_device"}`);
    const browser = t(`settings.sessionBrowser.${session.browserLabel || "browser"}`);
    return `${device} · ${browser}`;
  }

  // App publishes the ordinary sign-out refusal in its notice. Consume that
  // rejection at the hub button; the session confirmation still awaits the
  // original callback so it can show its own inline refusal and retry.
  function signOutFromHub() {
    return Promise.resolve(onSignOut()).catch(() => {});
  }

  async function revokeSelectedSession() {
    return prepareBusyWrite(busyWriteRef, "sessionBusy", () => {
      if (!confirmSession || sessionBusy) return;
      const target = confirmSession;
      return async (releaseBusyWrite) => {
      setSessionBusy(target.handle);
      setSessionActionError("");
      setSessionNotice("");
      try {
        if (!sessionDemo) {
          if (target.current) { await onSignOut(); { releaseBusyWrite(); return; } }
          await onRevokeSession(target.handle);
        }
        setSessions((current) => (current || []).filter((item) => item.handle !== target.handle));
        setConfirmSession(null);
        setSessionNotice(sessionDemo ? t("settings.sessionDemoRevokeSuccess") : t("settings.sessionRevokeSuccess"));
      } catch {
        setSessionActionError(t("settings.sessionRevokeFailed"));
      } finally {
        setSessionBusy("");

        releaseBusyWrite();
      }
          };
    });
  }

  async function signOutAllSessions() {
    return prepareBusyWrite(busyWriteRef, "sessionBusy", () => {
      if (sessionBusy) return;
      return async (releaseBusyWrite) => {
      setSessionBusy("global");
      setSessionActionError("");
      setSessionNotice("");
      try {
        if (sessionDemo) {
          setSessions([]);
          setConfirmEverywhere(false);
          setSessionNotice(t("settings.sessionDemoGlobalSuccess"));
        } else {
          await onSignOutEverywhere();
        }
      } catch {
        setSessionActionError(t("settings.sessionGlobalFailed"));
      } finally {
        setSessionBusy("");

        releaseBusyWrite();
      }
          };
    });
  }

  // Each settings block once, so the classic hub below and the alternate
  // shell's Account and Alerts pages (REQ-UG-ALT-PORT-MEMBER-PAGES-20261030)
  // draw the same controls on the same state and handlers.
  const togglePush = () => pushAction(push.subscribed ? onPushUnsubscribe : onPushSubscribe);
  const toggleDnd = async () => {
    return runBusyWrite(busyWriteRef, "focusBusy", async (releaseBusyWrite) => {
      setFocusBusy(true);
      try { await onFocusSettings({ dndEnabled: !member.dndEnabled }); } catch { /* parent already reports the save failure */ } finally { setFocusBusy(false);
        releaseBusyWrite();
      }
    });
  };
  const quietStart = formatQuietTime(member.quietHoursStart, t);
  const quietEnd = formatQuietTime(member.quietHoursEnd, t);
  const smsConsented = !sharedAccount && sms?.activationStatus === "active" && sms?.consented;
  // Use the catalogue for every status, including inactive chapter states.
  const smsStatus = sharedAccount ? t("settings.smsSharedDemoOff")
    : smsWriteUnconfirmed ? t("settings.smsStatusUnconfirmed")
    : smsConsented ? t("settings.smsConsented", { last4: sms.phoneLast4 || "••••" })
    : sms?.activationStatus === "active" ? t("settings.smsActiveOff")
    : t(SMS_INACTIVE_KEYS[sms?.activationStatus] || "settings.smsInactive");

  const setupNextCard = offerSetupNext ? (
    <section className="setin-card" aria-labelledby={`${uid}-setup-next-title`}>
      <div className="setin-card__head">
        <h2 id={`${uid}-setup-next-title`}>{t("settings.setupNext.title")}</h2>
        <p>{t("settings.setupNext.body")}</p>
      </div>
      <a className="morehub-card-btn" href={SETUP_REVIEW_PATH} onClick={(event) => {
        if (!onNavigate || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate("admin", SETUP_REVIEW_PATH);
      }}>{t("settings.setupNext.link")}</a>
    </section>
  ) : null;

  const profileCard = (
    <section className="morehub-profile">
      <span className="morehub-profile__avatar" aria-hidden="true"><ProfilePhoto self inline>{member.initials}</ProfilePhoto></span>
      <span className="morehub-profile__text">
        <strong>{member.fullName || member.initials}</strong>
        <small>{roleLine}</small>
      </span>
      <button type="button" className="morehub-card-btn" onClick={onProfile}>{t("morehub.card")}</button>
    </section>
  );

  const photoPractice = Boolean(sessionDemo || sharedAccount);
  const profileDetails = !sessionRestricted && (profileDetailsApi || photoPractice) ? <>
    {photoPractice ? <PhotoPractice /> : null}
    {profileDetailsApi ? <>
      <PhotoEditor />
      <ProfileDetailsCard api={profileDetailsApi} uid={uid} t={t} />
    </> : null}
    
  </> : null;
  // How forms use
  // those details, under the same full-session rule.
  const formAutofillSetting = formAutofillApi && !sessionRestricted ? <FormAutofillSetting api={formAutofillApi} uid={uid} t={t} /> : null;

  const visibilityCard = (
    <section className="morehub-visibility" aria-labelledby={`${uid}-visibility-title`}>
      <strong id={`${uid}-visibility-title`}>{t("settings.visibilityTitle")}</strong>
      <p>{t("settings.visibilityBody")}</p>
      {/* The same sentences Messages, Profile and the footer use
          (features/messaging/visibility.js), so no page answers differently. */}
      <ul className="morehub-visibility__list">
        {privacyStatements(t).map((statement) => <li key={statement.key}>{statement.text}</li>)}
      </ul>
    </section>
  );

  // A listed officer may share contact details with members too (the server
  // re-checks that they are on their chapter's leadership list).
  // An officer known only by a display title holds no role; the server's own
  // leadership list (the card below reports it) says whether they are listed.
  // Loaded here, not from the Profile card, so a Privacy page opened directly
  // still offers the editor; keyed by member so another account's answer is
  // never reused.
  const [selfListed, setSelfListed] = useState({ userId: null, listed: false });
  const leadershipEligibilityReadable = Boolean(chapterLeadershipApi && member.chapterName && member.id && !sessionRestricted);
  useEffect(() => {
    if (!leadershipEligibilityReadable) return undefined;
    let live = true;
    const userId = member.id;
    Promise.resolve().then(() => chapterLeadershipApi.load())
      .then((loaded) => { if (live) setSelfListed({ userId, listed: (loaded?.people ?? []).some((person) => person.id === userId) }); })
      .catch(() => { if (live) setSelfListed({ userId, listed: false }); });
    return () => { live = false; };
  }, [chapterLeadershipApi, leadershipEligibilityReadable, member.id]);
  const selfListedLeader = leadershipEligibilityReadable && selfListed.userId === member.id && selfListed.listed;
  // Eligibility is the server's leadership list only: a role name alone is not
  // enough (an organization-wide President grant is not a chapter Presidency,
  // and set_my_steward_contact_visibility would refuse the save).
  const isChapterLeader = selfListedLeader;
  const stewardContact = (isSteward || isChapterLeader) && stewardContactApi
    ? <StewardContactVisibilityCard api={stewardContactApi} uid={uid} t={t} bodyKey={isChapterLeader ? "settings.contactSharingBody" : "settings.stewardContactBody"} />
    : null;

  const noStewardCta = noStewardCopy(stewardPresence);
  const needsChapter = stewardPresence === STEWARD_PRESENCE.noChapter;
  const stewardSetupView = needsChapter ? "admin" : "hub";
  const stewardSetupPath = needsChapter ? SETUP_REVIEW_PATH : STEWARD_ASSIGNMENT_PATH;
  // The chapter Record's unit controls read the worn hat. Check that hat and
  // the exact destination before offering a route to assign a steward.
  const offerNameSteward = Boolean(noStewardCta) && (data.roles || []).includes("admin") && (
    needsChapter
      ? adminDeskOpens(stewardSetupPath)
      : !canNavigateView || (adminHatWorn && canNavigateView(stewardSetupView, stewardSetupPath))
  );
  // Deep-green steward CTA panel.
  const ctaCard = noStewardCta ? (
    <section className="morehub-cta" data-no-steward={stewardPresence}>
      <strong>{t(noStewardCta.title)}</strong>
      <p>{offerNameSteward ? t("morehub.ctaNoStewardAdmin") : t(noStewardCta.who)}</p>
      {offerNameSteward ? (
        <button type="button" onClick={() => go(stewardSetupView, stewardSetupPath)}>
          {t(needsChapter ? "morehub.ctaSetupChapters" : "morehub.ctaNameSteward")}
        </button>
      ) : null}
    </section>
  ) : (
    <section className="morehub-cta">
      <strong>{t("morehub.ctaTitle")}</strong>
      <p>{t("morehub.ctaBody")}</p>
      <button type="button" onClick={() => go("messages", "/m/messages")}><MessageCircle size={18} aria-hidden="true" /> {t("morehub.ctaButton")}</button>
    </section>
  );

  const unionRows = (
    <section className="morehub-list">
      {/* Contributions carry no points total in Union Ground, so the row
          has no badge; "rewards.title" is the "Contributions" label. */}
      <HubRow icon={Gift} label={t("rewards.title")} {...navTarget("rewards", "/m/rewards")} />
      <HubRow icon={CalendarDays} label={t("morehub.appointments")} {...navTarget("appointments", "/m/appointments")} />
      {/* No contract row: a campaign that is still forming a union has no
          contract to read, and contract articles are left out of Union
          Ground until a first contract exists. */}
      <HubRow icon={Scale} label={t("nav.knowRights")} meta={t("morehub.rightsMeta")} {...navTarget("rights", "/m/rights")} />
      <HubRow icon={CalendarDays} label={t("morehub.events")} meta={upcomingEvents > 0 ? t(countKey("morehub.eventsMeta", upcomingEvents), { count: upcomingEvents }) : null} {...navTarget("events", "/m/events")} />
    </section>
  );

  const doRows = (
    <section className="morehub-list">
      {/* Be heard is its own screen as of Wave 2c; My chapter keeps
          a row of its own right below so /m/organize stays one tap away. */}
      <HubRow icon={Megaphone} label={t("morehub.beHeard")} meta={t("morehub.beHeardMeta")} {...navTarget("voice", "/m/voice")} />
      <HubRow icon={FolderKanban} label={t("nav.myChapter")} meta={t("morehub.organizeMeta")} {...navTarget("hub", "/m/organize")} />
      <HubRow icon={FilePenLine} label={t("morehub.forms")} badge={inProgressForms > 0 ? t("morehub.formsInProgress", { count: inProgressForms }) : null} badgeTone="gold" {...navTarget("forms", "/m/forms")} />
      {/* No meta line: the catalogue's workload meta advertises a point award,
          and Union Ground has no points economy. */}
      <HubRow icon={Timer} label={t("morehub.workload")} {...navTarget("workload", "/m/workload")} />
      <HubRow icon={ChartNoAxesColumnIncreasing} label={t("morehub.reports")} meta={t("morehub.reportsMeta")} {...navTarget("numbers", "/m/numbers")} />
      <HubRow icon={Search} label={t("nav.search")} meta={t("morehub.searchMeta")} {...navTarget("search", "/m/search")} />
      <HubRow icon={Vote} label={t("nav.voting")} meta={t("morehub.voiceMeta")} {...navTarget("voting", "/m/voting")} />
    </section>
  );

  // Only a caller the server reports as a manager or platform owner sees
  // this row; the gate reads the policy once and never reads content.
  const learningManage = learningContent && onLearningSection ? (
    <LearningManageGate {...learningContent}>
      <section className="morehub-list" aria-label={t("learningContent.library.manage")}>
        <HubRow icon={PenLine} label={t("learningContent.library.manage")}
          meta={t(learningContent.memberHat ? "learningContent.library.manageStaffSub" : "learningContent.library.manageSub")}
          onActivate={() => onLearningSection("manage")} />
      </section>
    </LearningManageGate>
  ) : null;

  // The hours log: App passes its client for a signed-in account of
  // its own (never the fixture demo or a shared demo persona). The card is
  // drawn only for a person in the Union Ground admin organization; its read
  // tells everyone else the log is not theirs, and the card draws nothing.

  const messageWorkflowCard = (
    <section className="setin-card" aria-labelledby={`${uid}-message-workflow-title`}>
      <WorkspaceSection name="settings-messages"><div className="setin-card__head">
        <WorkspaceCardTitle outline as="h3" id={`${uid}-message-workflow-title`}>{t("inbox.workflow.settingsTitle")}</WorkspaceCardTitle>
        <p>{t("inbox.workflow.settingsBody")}</p>
      </div></WorkspaceSection>
      <PracticeHistorySettingsEntry />
      <PlatformAnnouncementSettings context={announcementContext} locale={lang} />
      <MessageWorkflowPicker value={messageWorkflow} onChange={setMessageWorkflow} compact legendId={`${uid}-message-workflow-title`} />
      {messageWorkflowFailed ? <p className="setin-body-sub" role="alert">{t("inbox.workflow.saveFailed", { layout: t(`inbox.workflow.${messageWorkflowFailed}.title`) })}</p> : null}
    </section>
  );

  // REQ-UG-USAGE-BASED-NAVIGATION-20261001: reset the device-only ranking.
  const navUsageCard = <NavUsageSettingsCard data={data} persist={navPins?.persist ?? (!sessionDemo && memberPinSurface)} pinsOffered={navPins?.offered ?? false} dues={navPins?.dues} />;

  const pushRows = push ? (
    pushAvailable ? (
      <><ToggleRow
        icon={Bell}
        id={`${uid}-push`}
        label={t("morehub.push")}
        sub={t("settings.pushSub")}
        checked={Boolean(push.subscribed)}
        pending={pushBusy}
        busy={pushBusy}
        onToggle={togglePush}
      />
      {push.subscribed && onPushRefresh ? (
        <div className="setin-row">
          <div className="setin-row__text">
            <small id={`${uid}-push-refresh-help`}>{t("settings.pushRefreshSub")}</small>
            <BusyButton type="button" className="dialog-secondary" aria-describedby={`${uid}-push-refresh-help`} pending={pushBusy} aria-busy={pushBusy} onClick={() => pushAction(onPushRefresh)}>{t("settings.pushRefresh")}</BusyButton>
          </div>
        </div>
      ) : null}</>
    ) : (
      <div className="setin-row setin-row--toggle">
        <span className="setin-row__icon" aria-hidden="true"><Bell size={18} /></span>
        <span className="setin-row__text">
          <strong>{t("morehub.push")}</strong>
          <small>{t(push.demo ? "settings.pushDemo" : push.denied ? "settings.pushBlocked" : "settings.pushUnsupported")}</small>
        </span>
      </div>
    )
  ) : null;

  const smsForm = authClient && !sharedAccount && sms?.activationStatus === "active" && !sms?.consented ? (
    <form className="setin-quiet" noValidate onSubmit={(event) => { event.preventDefault(); saveSms(true); }}>
      <label className="setin-quiet-wide">{t("settings.smsPhone")}
        <BusyInput type="tel" inputMode="tel" autoComplete="tel" required value={smsPhone} pending={smsBusy}
          aria-invalid={smsPhoneError ? true : undefined}
          aria-describedby={smsPhoneError ? `${uid}-sms-phone-help ${uid}-sms-phone-error` : `${uid}-sms-phone-help`}
          onChange={(event) => { setSmsPhone(event.target.value); setSmsPhoneError(""); }} />
      </label>
      <p className="setin-note setin-quiet-wide" id={`${uid}-sms-phone-help`}>{t("settings.smsPhoneHelp", SMS_PHONE_DIGITS)}</p>
      {smsPhoneError ? <p className="setin-note setin-quiet-wide auth-message--error" id={`${uid}-sms-phone-error`} role="alert">{t(smsPhoneError, SMS_PHONE_DIGITS)}</p> : null}
      <p className="setin-note setin-quiet-wide">{t("settings.smsConsentHelp")}</p>
      <BusyButton type="submit" className="dialog-primary" pending={smsBusy}>{smsBusy ? t("auth.working") : t("settings.smsTurnOn")}</BusyButton>
    </form>
  ) : null;
  const smsErrorLine = !sharedAccount && smsError ? <p className="setin-note auth-message--error" role="alert">{t(smsError)}</p> : null;

  const quietForm = (
    <form className="setin-quiet" onSubmit={async (event) => {
      return prepareBusyWrite(busyWriteRef, "focusBusy", () => {
        event.preventDefault();
        if (focusBusy) return;
        const values = new FormData(event.currentTarget);
      return async (releaseBusyWrite) => {
        setFocusBusy(true);
        try {
          await onFocusSettings({
            quietHoursStart: String(values.get("start") || ""),
            quietHoursEnd: String(values.get("end") || ""),
            quietHoursTimezone: String(values.get("timezone") || "").trim() || null,
            urgentNotificationsEnabled: values.get("urgent") === "on",
          });
        } catch { /* parent already reports the save failure */ } finally { setFocusBusy(false);
        releaseBusyWrite();
      }
            };
    }, event);
    }}>
      <label>{t("settings.quietStart")}<input type="time" name="start" defaultValue={member.quietHoursStart} /></label>
      <label>{t("settings.quietEnd")}<input type="time" name="end" defaultValue={member.quietHoursEnd} /></label>
      <label className="setin-quiet-wide">{t("settings.timezone")}
        {zonesReleased && !focusTimeZones.length
          ? <input name="timezone" value={quietZone} onChange={(event) => setQuietZone(event.target.value)} placeholder={t("settings.timezoneTypeExample")} autoComplete="off" spellCheck={false} />
          : <select name="timezone" value={quietZone} onChange={(event) => setQuietZone(event.target.value)}>
            <option value="">{zonesReleased ? t("settings.timezoneYourGroup", { zone: zonePlaceLabel(homeTimeZone, uiLang) }) : t("settings.timezoneDefault")}</option>
            {zonesReleased ? focusTimeZones.map((zone) => <option key={zone} value={zone}>{zonePlaceLabel(zone, uiLang)}</option>) : <>
              {[...new Set([savedTimeZone, quietZone])].filter((zone) => zone && !BOOKING_TIME_ZONES.some(([listed]) => listed === zone))
                .map((zone) => <option key={zone} value={zone}>{zonePlaceLabel(zone, uiLang)}</option>)}
              {BOOKING_TIME_ZONES.map(([zone, label]) => <option key={zone} value={zone}>{t(label)}</option>)}
            </>}
          </select>}
      </label>
      <label className="setin-quiet-check"><input type="checkbox" name="urgent" defaultChecked={member.urgentNotificationsEnabled} />{t("settings.allowUrgent")}</label>
      <BusyButton type="submit" className="dialog-primary" pending={focusBusy}>{t("settings.saveQuiet")}</BusyButton>
    </form>
  );
  // The prototype's quiet-hours row shows the saved window as a chip; live
  // keeps the editable form beneath it. The chip is real member state only —
  // nothing renders until both times are saved.
  const quietChip = quietStart && quietEnd ? <span className="setin-chip">{quietStart} — {quietEnd}</span> : null;

  // Prototype pg.settings "Notifications" card: card head with the weekly
  // week promise, CHANNELS eyebrow (push + device rows + quiet hours),
  // then the BY TOPIC eyebrow over one pill row per persistable topic.
  const notificationChoices = sharedAccount ? PRACTICE_NOTIFICATION_CHOICES : NOTIFICATION_CHOICES;
  const notificationsCard = push || onAddShortcut || onNotificationPrefs || onFocusSettings || authClient ? (
    <section className="setin-card" aria-labelledby={`${uid}-notif-title`}>
      <WorkspaceSection name="settings-notifications"><div className="setin-card__head">
        <WorkspaceCardTitle outline as="h3" id={`${uid}-notif-title`}>{t("setin.notifTitle")}</WorkspaceCardTitle>
        <p>{t("setin.notifSub", { n: featureLimit(data.organizationConfiguration, "limits.notifications.member_weekly_nudges", 5) })}</p>
      </div></WorkspaceSection>
      {push || onAddShortcut || onFocusSettings ? (
        <div className="setin-eyebrow">{t("setin.channels")}</div>
      ) : null}
      {pushRows}
      {authClient ? (
        <div className="setin-row setin-row--toggle">
          <span className="setin-row__icon" aria-hidden="true"><MessageSquare size={18} /></span>
          <span className="setin-row__text">
            <strong>{t("settings.smsTitle")}</strong>
            <small>{smsStatus}</small>
          </span>
          {smsConsented ? (
            <BusyButton type="button" className="dialog-secondary" pending={smsBusy} onClick={() => saveSms(false)}>{t("settings.smsTurnOff")}</BusyButton>
          ) : null}
        </div>
      ) : null}
      {smsForm}
      {smsErrorLine}
      {onAddShortcut ? (
        <button type="button" className="setin-row setin-row--toggle setin-row--nav" onClick={onAddShortcut}>
          <span className="setin-row__icon" aria-hidden="true"><Smartphone size={18} /></span>
          <span className="setin-row__text">
            <strong>{t("morehub.shortcut")}</strong>
            <small>{t("morehub.shortcutSub")}</small>
          </span>
          <span className="setin-row__chev" aria-hidden="true">›</span>
        </button>
      ) : null}
      {onFocusSettings ? (
        <>
          <ToggleRow
            icon={Moon}
            id={`${uid}-dnd`}
            label={t("settings.dnd")}
            sub={t("settings.dndSub")}
            checked={Boolean(member.dndEnabled)}
            pending={focusBusy}
            busy={focusBusy}
            onToggle={toggleDnd}
          />
          <div className="setin-row">
            <span className="setin-row__icon" aria-hidden="true"><Clock3 size={18} /></span>
            <span className="setin-row__text">
              <strong>{t("setin.quietTitle")}</strong>
              <small>{t("setin.quietSub")}</small>
            </span>
            {quietChip}
          </div>
          {quietForm}
        </>
      ) : null}
      {onNotificationPrefs ? (
        <>
          {/* Live granularity beyond the prototype's single notifications
              pill, arranged under the desktop prototype's BY TOPIC
              grouping pattern. */}
          <div className="setin-eyebrow">{t("morehub.byTopic")}</div>
          {notificationChoices.map((topic) => (
            <ToggleRow
              key={topic.key}
              icon={topic.icon}
              id={`${uid}-topic-${topic.key}`}
              label={topicLabel(uiLang, t, topic)}
              sub={topic.subKey ? t(topic.subKey) : null}
              checked={Boolean(prefs[topic.key])}
              pending={prefsBusy}
              busy={prefsBusy}
              onToggle={() => togglePref(topic.key)}
            />
          ))}
          <div className="setin-eyebrow">{t("settings.unionEmail")}</div>
          {ENGAGEMENT_EMAIL_CHOICES.map((choice) => (
            <ToggleRow
              key={choice.key}
              icon={choice.icon}
              id={`${uid}-email-${choice.key}`}
              label={t(choice.labelKey)}
              sub={t(choice.subKey)}
              checked={Boolean(prefs[choice.key])}
              pending={prefsBusy}
              busy={prefsBusy}
              onToggle={() => togglePref(choice.key)}
            />
          ))}
        </>
      ) : null}
    </section>
  ) : null;

  // Prototype "Language" card. Its four-language radio list is rendered as
  // the one pinned Español pill (only Spanish is fully translated; a radio
  // group of dead languages is fabricated state).
  // REQ-UG-VISIBLE-ANALYTICS-OPT-OUT-20261016: one browser-wide
  // switch governs every product-analytics producer, the workspace page
  // views on any account and PostHog on the public demo.
  const analyticsCard = (
    <>
    {pulseScorePreferenceApi && !sessionRestricted ? <PulseScorePrivacySetting key={member.id} api={pulseScorePreferenceApi} /> : null}
    <section className="setin-card" aria-labelledby={`${uid}-demo-analytics-title`}>
      <WorkspaceSection name="settings-privacy"><div className="setin-card__head">
        <h2 id={`${uid}-demo-analytics-title`}>{t("settings.demoAnalyticsCard")}</h2>
      </div></WorkspaceSection>
      <ToggleRow
        icon={ChartNoAxesColumnIncreasing}
        id={`${uid}-demo-analytics`}
        label={t("settings.demoAnalyticsTitle")}
        sub={t("settings.demoAnalyticsSub")}
        checked={demoAnalyticsEnabled}
        onToggle={() => {
          const next = !demoAnalyticsEnabled;
          setDemoAnalyticsEnabled(next, { onSaved: (saved) => setDemoAnalyticsUnsaved(!saved) });
        }}
      />
      {demoAnalyticsUnsaved ? <p className="setin-body-sub" role="status">{t("settings.demoAnalyticsUnsaved")}</p> : null}
    </section>
    </>
  );

  // REQ-UG-KEYBOARD-SHORTCUTS-OFF-BY-DEFAULT-20261103: the member's
  // one Keyboard shortcuts switch, off until they turn it on. It needs a
  // member (or the fixture demo's session) to hold the choice.
  //  (site audit B-39): a phone has no keyboard to set shortcuts for, so
  // the phone shell offers the card only while the switch is on (or was on
  // earlier in this visit), never to someone who has not turned them on.
  const keyboardShortcutsCard = keyboardShortcutsAvailable && (keyboardShortcutsOffered || keyboardShortcutsOn || keyboardShortcutsShown) ? (
    <section className="setin-card" aria-labelledby={`${uid}-keyboard-shortcuts-title`}>
      <div className="setin-card__head">
        <h2 id={`${uid}-keyboard-shortcuts-title`}>{t("settings.keyboardShortcutsCard")}</h2>
      </div>
      <ToggleRow
        icon={Keyboard}
        id={`${uid}-keyboard-shortcuts`}
        label={t("settings.keyboardShortcutsTitle")}
        sub={t("settings.keyboardShortcutsSub")}
        checked={keyboardShortcutsOn}
        onToggle={() => setKeyboardShortcutsUnsaved(!setKeyboardShortcutsEnabled(!keyboardShortcutsOn))}
      />
      {/* The switch keeps one short line; which keys work
          opens on request instead of a four-line block beside the switch. */}
      <details className="setin-more">
        <summary>{t("settings.keyboardShortcutsKeysSummary")}</summary>
        <p>{t("settings.keyboardShortcutsKeys")}</p>
      </details>
      {keyboardShortcutsUnsaved ? <p className="setin-body-sub" role="status">{t("settings.keyboardShortcutsUnsaved")}</p> : null}
    </section>
  ) : null;

  // Classic view or the new site view.
  const siteViewCard = <>
    <SiteViewSettingsCard siteView={siteView} />
  </>;

  const languageCard = (
    <section className="setin-card" aria-labelledby={`${uid}-lang-title`}>
      <WorkspaceSection name="settings-language"><WorkspaceCardHead title={t("setin.langTitle")} id={`${uid}-lang-title`}><div className="setin-card__head">
        <h2 id={`${uid}-lang-title`}>{t("setin.langTitle")}</h2>
      </div></WorkspaceCardHead></WorkspaceSection>
      <ToggleRow
        id={`${uid}-lang-es`}
        label={t("morehub.spanish")}
        sub={t("morehub.spanishSub")}
        checked={lang === "es"}
        onToggle={() => onLanguage(lang === "es" ? "en" : "es")}
      />
    </section>
  );

  const noChapterAssigned = data.member && !member.chapterId && !member.chapterMemberships?.length;
  const offerChapterSetup = !sessionRestricted && member.organizationRoles?.includes("admin")
    && data.roles?.includes("admin") && adminDeskOpens("/m/admin/organization");
  const chapterCard = member.chapterName || noChapterAssigned ? (
    <section className="setin-card">
      <WorkspaceSection name="settings-profile"><div className="setin-card__body">
        {member.chapterName ? (
          <>
            <strong className="setin-body-title">{member.chapterName}</strong>
            <p className="setin-body-sub">{t("settings.chapterSub")}</p>
          </>
        ) : (
          <>
            <p className="setin-body-sub">{t("settings.noChapter")}</p>
            {offerChapterSetup && <ChapterSetupLink />}
          </>
        )}
      </div></WorkspaceSection>
    </section>
  ) : null;
  // REQ-UG-STEWARD-SENIORITY-LIST-AND-BID-TRACKER-20261030: the
  // member's own seniority entry and bids; the card hides itself when empty.
  const bidNoticeId = typeof window !== "undefined" && window.location.pathname === "/m/settings/profile"
    ? bidNoticeIdFromSearch(window.location.search) : null;
  let seniorityCard = null;
  if (seniorityApi && !sessionRestricted) {
    seniorityCard = bidNoticeId ? <BidRoundNoticeCard
      key={JSON.stringify([member.id, member.organizationId, member.chapterId, bidNoticeId])}
      api={seniorityApi} noticeId={bidNoticeId} /> : <MySeniorityCard api={seniorityApi} />;
  }
  const leadershipCard = member.chapterName && chapterLeadershipApi && !sessionRestricted
    ? <ChapterLeadershipCard api={chapterLeadershipApi} uid={uid} t={t} onMessage={onMessageOfficer} viewerIsAdmin={(data.roles || []).includes("admin")} adminHatWorn={adminHatWorn} />
    : null;

  // Demo mode has no real auth client, so there is nothing to enrol. A shared
  // SAMPLE demo persona account is every visitor's at once: none of them may
  // set its password, second factor, passkey or PIN
  // (UB-UG-DEMO-STRAIGHT-IN-ENTRY-RESTORED-20261107).
  const securityCard = authClient && !sharedAccount ? (
    <section className="setin-card">
      <WorkspaceSection name="settings-security"><div className="setin-card__body">
        {/* D5-3: password, two-step and passkey settings need a password
            or passkey sign-in; a PIN session sees the step-up instead. */}
        {sessionRestricted ? stepUpPrompt : (
          <>
            <PasswordChangeForm client={authClient} t={t} />
            <MfaSettings
              client={authClient}
              staffMfa={data.staffMfa}
              adminSetupPath={data.roles?.includes("admin") && adminLinkAllowed ? adminSetupPath : null}
              onStandingChanged={onMfaChanged}
              passkeyEnrollmentEnabled={data.organizationConfiguration?.passkeyEnrollmentEnabled !== false}
              recoveryCodeEnrollmentEnabled={data.organizationConfiguration?.recoveryCodeEnrollmentEnabled !== false}
              viewerChapterId={data.member?.chapterId ?? null}
            />
          </>
        )}
        {/* Member-visible switch from get_member_organization_configuration()
            (W1-SETTINGS switches map). The panel's own status read decides
            eligibility across every organization the member belongs to. */}
      </div></WorkspaceSection>
    </section>
  ) : null;

  const calendarBody = sessionRestricted ? stepUpPrompt : <>
    {sharedAccount
      ? <p className="setin-note" role="status">{t("rpcError.sharedDemoPracticeOnly")}</p>
      : <SettingsCalendarFeed key={calendarFeedScope} loadStatus={loadCalendarFeedStatus} rotate={onCalendarRotate} revoke={onCalendarRevoke} stepUpPrompt={stepUpPrompt} />}
    {/* REQ-UG-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030:
        the member's private dates, which the feed above also carries. */}
    {personalReminders && <><h3 className="setin-subhead">{t("personalReminders.calendarTitle")}</h3><p className="setin-note">{t("personalReminders.calendarHelp")}</p>{personalReminders}</>}
  </>;
  const calendarCard = onCalendarRotate ? (
    <section className="setin-card">
      <WorkspaceSection name="settings-calendar"><div className="setin-card__body">
        {calendarBody}
      </div></WorkspaceSection>
    </section>
  ) : null;

  const sessionsCard = onLoadSessions || sessionDemo ? (
    <section className="setin-card" aria-labelledby={`${uid}-sessions-title`}>
      <WorkspaceSection name="settings-sessions"><div className="setin-card__head">
        <WorkspaceCardTitle outline as="h3" id={`${uid}-sessions-title`}>{t("settings.sessionsTitle")}</WorkspaceCardTitle>
        <p>{t("settings.sessionPolicy")}</p>
      </div></WorkspaceSection>
      {sessionRestricted ? stepUpPrompt : <>
      {sessionDemo ? <p className="setin-session-sample"><strong>{t("settings.sessionSampleHeading")}</strong> · {t("settings.sessionSampleNote")}</p> : null}
      {sessionsError ? <p className="setin-session-message" role="alert">{t("settings.sessionsUnavailable")}</p> : null}
      {!sessionsError && sessions === null ? <p className="setin-session-message" role="status">{t("settings.sessionsLoading")}</p> : null}
      {!sessionsError && sessions?.length === 0 ? <p className="setin-session-message">{t("settings.sessionsEmpty")}</p> : null}
      <div id={`${uid}-session-history`}>
      {visibleSessions.map((session) => {
        const label = sessionLabel(session);
        const timestampText = formatGroupMoment(session.lastActiveAt, lang, sessionZone, regionalFormats);
        const timestamp = timestampText ? { dateTime: new Date(session.lastActiveAt).toISOString(), text: timestampText } : null;
        const activityText = `${t(session.current ? "settings.sessionCurrent" : "settings.sessionOther")} · ${t("settings.sessionLastActive", { date: timestamp?.text || t("settings.sessionUnknownDate") })}`;
        const open = confirmSession?.handle === session.handle;
        const SessionIcon = sessionDeviceIcon(session);
        return (
          <div className="setin-session" key={session.handle}>
            <div className="setin-row setin-session-row">
              <span className="setin-row__icon" aria-hidden="true"><SessionIcon size={18} /></span>
              <span className="setin-row__text">
                <strong>{label}</strong>
                <small>{timestamp ? <time dateTime={timestamp.dateTime}>{activityText}</time> : activityText}</small>
              </span>
              {session.sample ? <span className="setin-session-badge">{t("settings.sessionSampleBadge")}</span> : null}
              {(sessionDemo || (session.current ? onSignOut : onRevokeSession)) && !open ? (
                <button
                  ref={(node) => {
                    if (node) sessionActionRefs.current.set(session.handle, node);
                    else sessionActionRefs.current.delete(session.handle);
                  }}
                  type="button"
                  className="setin-session-action"
                  aria-label={t("settings.sessionRevokeNamed", { device: label })}
                  onClick={() => {
                    setSessionActionError("");
                    setSessionNotice("");
                    setConfirmEverywhere(false);
                    setConfirmSession(session);
                  }}
                >
                  {t("settings.sessionRevoke")}
                </button>
              ) : null}
            </div>
            {open ? (
              <div className="setin-session-confirm" role="group" aria-label={t("settings.sessionRevokeConfirmGroup", { device: label })}>
                <p>{t("settings.sessionRevokeWarning", { device: label })}</p>
                {sessionActionError ? <p className="setin-session-error" role="alert">{sessionActionError}</p> : null}
                <div className="setin-actions">
                  <BusyButton ref={sessionConfirmRef} type="button" className="dialog-primary dialog-primary--destructive" pending={Boolean(sessionBusy)} onClick={revokeSelectedSession}>{t("settings.sessionRevokeConfirm")}</BusyButton>
                  <BusyButton type="button" className="dialog-secondary" pending={Boolean(sessionBusy)} onClick={() => { setReturnSessionFocus(session.handle); setConfirmSession(null); setSessionActionError(""); }}>{t("settings.sessionCancel")}</BusyButton>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
      </div>
      {sortedSessions.length > 10 && <div className="setin-actions">
        <BusyButton type="button" className="dialog-secondary" aria-expanded={showAllSessions}
          aria-controls={`${uid}-session-history`} pending={Boolean(sessionBusy)}
          onClick={() => { setShowAllSessions(!showAllSessions); setConfirmSession(null); setSessionActionError(""); }}>
          {showAllSessions ? t("settings.sessionsShowRecent") : t("settings.sessionsShowAll", { count: sortedSessions.length })}
        </BusyButton>
      </div>}
      {sessionNotice ? <p ref={sessionNoticeRef} className="setin-session-notice" role="status" tabIndex={-1}>{sessionNotice}</p> : null}
      {(onSignOutEverywhere || sessionDemo) ? (
        <div className="setin-session-global">
          {!confirmEverywhere ? (
            <button ref={everywhereActionRef} type="button" className="dialog-secondary" onClick={() => { setReturnEverywhereFocus(false); setConfirmSession(null); setSessionActionError(""); setSessionNotice(""); setConfirmEverywhere(true); }}>{t("settings.sessionGlobal")}</button>
          ) : (
            <div className="setin-session-confirm" role="group" aria-label={t("settings.sessionGlobalConfirmGroup")}>
              <p>{t("settings.sessionGlobalWarning")}</p>
              {sessionActionError ? <p className="setin-session-error" role="alert">{sessionActionError}</p> : null}
              <div className="setin-actions">
                <BusyButton ref={everywhereConfirmRef} type="button" className="dialog-primary dialog-primary--destructive" pending={Boolean(sessionBusy)} onClick={signOutAllSessions}>{t("settings.sessionGlobalConfirm")}</BusyButton>
                <BusyButton type="button" className="dialog-secondary" pending={Boolean(sessionBusy)} onClick={() => { setReturnEverywhereFocus(true); setConfirmEverywhere(false); setSessionActionError(""); }}>{t("settings.sessionCancel")}</BusyButton>
              </div>
            </div>
          )}
        </div>
      ) : null}
      </>}
    </section>
  ) : null;

  const accountRows = (
    <section className="morehub-list">
      <HubRow icon={Globe2} label={t("settings.viewPublic")} meta={t("settings.publicMeta")} href="/" />
      {onSignOut ? (
        <HubRow icon={LogOut} label={signingOut ? t("app.signingOut") : t("morehub.signOut")} busy={signingOut} onActivate={signOutFromHub} />
      ) : null}
    </section>
  );
  const footnote = <p className="morehub-footnote">{t("morehub.footerPrivacy")}</p>;
  const requestsCard = requestsPanel && !sessionRestricted ? requestsPanel : null;

  // Security's panel
  // is drawn here, not by WorkspacePages, because only this view knows when
  // the security card is withheld (no auth client, or a shared account):
  // then the panel keeps its purpose and lists no tools.
  // The Security tools the organization has switched off are not named.
  const accountSecurity = Boolean(authClient) && !sharedAccount;
  usePageExplainerAccess({
    passkeyEnrollment: accountSecurity && data.organizationConfiguration?.passkeyEnrollmentEnabled !== false,
    recoveryCodeEnrollment: accountSecurity && data.organizationConfiguration?.recoveryCodeEnrollmentEnabled !== false,
    fullSignIn: !sessionRestricted,
    // The Sessions card's own condition (sessionsCard above).
    sessionsAvailable: Boolean(onLoadSessions || sessionDemo),
  });
  const securityExplainer = <WorkspaceSection name="settings-security"><PageExplainer pathname="/m/settings/security" hat={workspace?.hat || "member"} view="settings" allowDeferred showTools={Boolean(authClient) && !sharedAccount} /></WorkspaceSection>;
  if (alt) {
    return (
      <PageWithHelp help={securityExplainer}><AltAccountPage
        fern={fern}
        topics={notificationChoices}
        emailChoices={ENGAGEMENT_EMAIL_CHOICES}
        notifSub={t("setin.notifSub", { n: featureLimit(data.organizationConfiguration, "limits.notifications.member_weekly_nudges", 5) })}
        actionsThisYear={needsActionCount ? actionsThisYear : null}
        {...{ workspace, uid, t, data, member, roleLine, pageTitle, sharedAccount, onOpenHome, onProfile, onSignOut: onSignOut ? signOutFromHub : null, signingOut, go, navTarget, prefs, prefsBusy, togglePref, push, pushAvailable, pushBusy, togglePush, pushAction, onPushRefresh, authClient, smsConsented, smsStatus, smsBusy, saveSms, smsForm, smsErrorLine, onFocusSettings, focusBusy, toggleDnd, quietForm, quietChip, onAddShortcut, onCalendarRotate, calendarBody, onNotificationPrefs }}
        blocks={{ setupNextCard, profileDetails, visibilityCard, stewardContact, ctaCard, unionRows, doRows, learningManage, messageWorkflowCard, navUsageCard, notificationsCard, analyticsCard, siteViewCard, keyboardShortcutsCard, languageCard, chapterCard, leadershipCard: leadershipCard || seniorityCard ? <>{leadershipCard}{seniorityCard}</> : null, requestsCard, securityCard, calendarCard, sessionsCard, accountRows, footnote }}
      /></PageWithHelp>
    );
  }

  const fernOverview = fern && (!workspace || workspace.section === "overview");
  return (
    <div className={fern ? "screen morehub fern-settings" : "screen morehub"}>
      {!helpLast && securityExplainer}
      {fernOverview ? (
        <header className="fern-settings__header">
          <h1 className="morehub-title">{t("nav.settings")}</h1>
          <div className="fern-settings__identity">
            {profileCard}
            {!sessionRestricted && sessionsCard && sessions && !sessionsError ? (
              <ChartArrival as="section" name={`fern-settings-sessions:${member.id}`} className="fern-settings__stat">
                <span>{t("settings.sessionsEyebrow")}</span>
                <strong><ArrivalCount value={sessions.length} /></strong>
              </ChartArrival>
            ) : null}
          </div>
        </header>
      ) : <h1 className="morehub-title">{pageTitle || t("nav.settings")}</h1>}
      <WorkspaceOverview />

      {setupNextCard ? <WorkspaceSection name="overview">{setupNextCard}</WorkspaceSection> : null}

      {/* Profile card — avatar, name, role · chapter, and the member Card. */}
      {!fernOverview && <WorkspaceSection name={["overview","settings-profile"]}>{profileCard}</WorkspaceSection>}

      {profileDetails ? <WorkspaceSection name="settings-profile">{profileDetails}{formAutofillSetting}</WorkspaceSection> : null}

      {/* REQ-UG-INVITATION-SUGGESTIONS-AND-ACCESS-REQUESTS-20261030 */}
      {requestsCard ? <WorkspaceSection name="settings-requests">{requestsCard}</WorkspaceSection> : null}

      <WorkspaceSection name="settings-privacy">{visibilityCard}</WorkspaceSection>

      {stewardContact ? <WorkspaceSection name="settings-privacy">{stewardContact}</WorkspaceSection> : null}

      <WorkspaceSection name="settings-shortcuts">{ctaCard}</WorkspaceSection>

      <WorkspaceSection name="settings-shortcuts"><h2 className="morehub-eyebrow">{t("morehub.union")}</h2></WorkspaceSection>
      <WorkspaceSection name="settings-shortcuts">{unionRows}</WorkspaceSection>

      <WorkspaceSection name="settings-shortcuts"><h2 className="morehub-eyebrow">{t("morehub.doSomething")}</h2></WorkspaceSection>
      <WorkspaceSection name="settings-shortcuts">{doRows}</WorkspaceSection>

      <WorkspaceSection name="overview"><h2 className="morehub-eyebrow">{t("morehub.settings")}</h2></WorkspaceSection>

      {learningManage ? <WorkspaceSection name="overview">{learningManage}</WorkspaceSection> : null}


      <WorkspaceSection name="settings-messages">{messageWorkflowCard}</WorkspaceSection>

      <WorkspaceSection name="settings-appearance">{navUsageCard}</WorkspaceSection>

      {notificationsCard ? <WorkspaceSection name="settings-notifications">{notificationsCard}</WorkspaceSection> : null}

      <WorkspaceSection name="settings-privacy">{analyticsCard}</WorkspaceSection>

      {/* The Language card leads its page with an h2, followed by the site
          view card's h3 (#9525, ledger 815). */}
      <WorkspaceSection name="settings-language">{languageCard}</WorkspaceSection>

      <WorkspaceSection name={["overview", "settings-language"]}>{siteViewCard}</WorkspaceSection>

      {keyboardShortcutsCard ? <WorkspaceSection name="overview">{keyboardShortcutsCard}</WorkspaceSection> : null}

      {chapterCard ? (
        <>
          <WorkspaceSection name="settings-profile"><h2 className="morehub-eyebrow">{t("morehub.yourChapter")}</h2></WorkspaceSection>
          <WorkspaceSection name="settings-profile">{chapterCard}</WorkspaceSection>
        </>
      ) : null}
      {(member.chapterName || bidNoticeId) && (leadershipCard || seniorityCard) ? (
        <WorkspaceSection name="settings-profile">{leadershipCard}{seniorityCard}</WorkspaceSection>
      ) : null}

      {securityCard ? (
        <>
          <WorkspaceSection name="settings-security"><WorkspaceCardTitle outline className="morehub-eyebrow">{t("morehub.security")}</WorkspaceCardTitle></WorkspaceSection>
          <WorkspaceSection name="settings-security">{securityCard}</WorkspaceSection>
        </>
      ) : null}

      {calendarCard ? (
        <>
          <WorkspaceSection name="settings-calendar"><WorkspaceCardTitle outline className="morehub-eyebrow">{t("settings.calendarHeading")}</WorkspaceCardTitle></WorkspaceSection>
          <WorkspaceSection name="settings-calendar">{calendarCard}</WorkspaceSection>
        </>
      ) : null}

      {sessionsCard ? (
        <>
          <WorkspaceSection name="settings-sessions"><h2 className="morehub-eyebrow">{t("settings.sessionsEyebrow")}</h2></WorkspaceSection>
          <WorkspaceSection name="settings-sessions">{sessionsCard}</WorkspaceSection>
        </>
      ) : null}

      {unitSettingsApi && <WorkspaceSection name="settings-profile"><UnitSettingsPanel api={unitSettingsApi} chapterId={data.member?.chapterId} memberScope scopeKey={`${data.member?.id}:${data.member?.chapterId}:${data.member?.organizationId}`} /></WorkspaceSection>}
      <WorkspaceSection name={["overview","settings-profile"]}><h2 className="morehub-eyebrow">{t("morehub.account")}</h2></WorkspaceSection>
      <WorkspaceSection name={["overview","settings-profile"]}>{accountRows}</WorkspaceSection>

      {footnote}
      {helpLast && securityExplainer}
    </div>
  );
}

const REAUTH_ERROR_CODES = new Set(["reauthentication_needed", "reauthentication_not_valid"]);
const CURRENT_PASSWORD_ERROR_CODES = new Set(["current_password_required", "current_password_invalid", "current_password_mismatch"]);

export function PasswordChangeForm({ client, t }) {
  const busyWriteRef = useRef(new Set());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const requestState = useRef("idle");
  const ruleId = useId();
  const locked = outcome?.kind === "success";

  async function submit(event) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      event.preventDefault();
      // State updates are batched: a second submit in the same render must not
      // start another change whose late failure could replace a success.
      if (requestState.current !== "idle") return;
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const password = String(form.get("password") || "");
      const confirm = String(form.get("confirm") || "");
      if (password.length < NEW_PASSWORD_MIN) {
        setOutcome({ kind: "error", key: "auth.passwordRule" });
        return;
      }
      if (password !== confirm) {
        setOutcome({ kind: "error", key: "auth.passwordMismatch" });
        return;
      }
      const currentPassword = String(form.get("currentPassword") || "");
      if (!currentPassword) {
        setOutcome({ kind: "error", key: "auth.passwordCurrentRequired" });
        return;
      }
      return async (releaseBusyWrite) => {
      requestState.current = "busy";
      setBusy(true);
      setOutcome(null);
      try {
        // Auth validates this proof on the existing session, preserving staff
        // AAL2. The hosted current-password control must also be enabled; the
        // separate secure_password_change flag allows a 24-hour recent session.
        const { data, error } = await client.auth.updateUser({ password, current_password: currentPassword });
        if (error) throw error;
        // Its own call, after the password is safe: writing user_metadata fires
        // the case-graph bookkeeping lock, which must never be able to roll the
        // password back. A null value deletes the emailed-password marker the
        // Home card reads. If it cannot be cleared, hide only the reminder
        // for the stamp returned with the confirmed password change.
        try {
          const { error: markerError } = await client.auth.updateUser({ data: { union_ground_password_issued_at: null } });
          if (markerError) throw markerError;
        } catch {
          rememberPasswordNudgeDismissal(data?.user?.id, data?.user?.user_metadata?.union_ground_password_issued_at);
        }
        formElement.reset();
        requestState.current = "success";
        setOutcome({ kind: "success", key: "auth.passwordChanged" });
      } catch (error) {
        // secure_password_change refuses a session without a recent sign-in no
        // matter how often it retries; every other failure (a dropped
        // connection, a lost response) may not even have failed, so it gets
        // the neutral line instead of the sign-out remedy.
        requestState.current = "idle";
        setOutcome({ kind: "error", key: CURRENT_PASSWORD_ERROR_CODES.has(error?.code) ? "auth.passwordCurrentFailed"
          : REAUTH_ERROR_CODES.has(error?.code) ? "auth.passwordChangeReauth" : "auth.passwordChangeFailed" });
      } finally {
        formElement.elements.namedItem("currentPassword").value = "";
        setBusy(false);

        releaseBusyWrite();
      }
          };
    }, event);
  }

  return (
    <form className="stack-form setin-password-form" onSubmit={submit}>
      <strong className="setin-body-title">{t("auth.passwordChange")}</strong>
      <p className="auth-rule" id={ruleId}><strong>{t("auth.passwordMinimum")}</strong>{" "}{t("auth.passwordAdvice")}</p>
      <label>{t("auth.passwordCurrent")}<BusyInput name="currentPassword" type="password" autoComplete="current-password" required pending={busy} disabled={locked} /></label>
      <label>{t("auth.passwordNew")}<BusyInput name="password" type="password" autoComplete="new-password" required minLength={NEW_PASSWORD_MIN} aria-describedby={ruleId} pending={busy} disabled={locked} /></label>
      <label>{t("auth.passwordConfirm")}<BusyInput name="confirm" type="password" autoComplete="new-password" required minLength={NEW_PASSWORD_MIN} aria-describedby={ruleId} pending={busy} disabled={locked} /></label>
      {/* blocked-control: the passwordChanged status directly below stays until dismissed */}
      <BusyButton type="submit" className="dialog-primary" pending={busy} disabled={locked}>{t("auth.passwordChange")}</BusyButton>
      {outcome ? <div className={`auth-message auth-message--${outcome.kind === "error" ? "error" : "info"}`} role={outcome.kind === "error" ? "alert" : "status"}>
        <p>{t(outcome.key)}</p>
        {outcome.kind === "success" ? <button type="button" className="dialog-secondary" onClick={() => { requestState.current = "idle"; setOutcome(null); }}>{t("auth.passwordOutcomeDismiss")}</button> : null}
      </div> : null}
    </form>
  );
}
