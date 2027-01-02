// REQ-UG-ADMIN-OVERVIEW-GOALS-AND-ACTIVITY-LOG-20261030: the admin
// overview's one list of what is waiting on an administrator, read from the
// desk the overview already loaded (no extra request). The progress count of
// setting up the organization is the guide's milestone ring above the desk,
// not a second tally here.
import { useWorkspace } from "../../components/WorkspacePages.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { chapterGapWord, gapNeedsAdmin } from "../../lib/caseReaders.js";
import "../../lib/i18n/features/adminAttentionStrings.js";
import "../../lib/i18n/features/caseReadersStrings.js";
import "../caseReaders/caseReaders.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const WAITING_GOVERNANCE = new Set(["submitted", "reviewing"]);
// Member requests are decided on the Requests page (Settings), the place the
// request notifications name.
const REQUESTS_PAGE = Object.freeze({ path: "/m/settings/requests", view: "settings" });
const INVITATION_ATTENTION = { invitationsFailed: "delivery_failed", invitationsPending: "pending" };

function expired(value, now) {
  const at = Date.parse(value ?? "");
  return Number.isFinite(at) && at <= now;
}

export function invitationNeedsAttention(invitation, status, now) {
  return invitation?.status === status && (status === "delivery_failed" || (status === "pending" && !expired(invitation.expiresAt, now)));
}

/**
 * What needs an administrator now, from the admin desk payload. A source the
 * desk could not read (null) is reported as unreadable rather than as zero.
 * @returns {{ items: { key: string, count: number, sectionId?: string, page?: { path: string, view: string }, atLeast?: boolean }[], unreadable: string[] }}
 */
export function adminAttentionItems(desk, now = Date.now()) {
  const items = [];
  const unreadable = [];
  const add = (key, count, sectionId) => { if (count > 0) items.push({ key, count, sectionId }); };

  // BUG-UG-INVITATION-SUGGESTIONS-HIDDEN-FROM-ADMIN-DESK-20261102:
  // the server lists only the requests this viewer may decide, so the counts
  // never include a request they cannot act on. A further page means the
  // count is a floor.
  if (desk?.memberRequests === null) unreadable.push("memberRequests");
  else if (desk?.memberRequests) {
    const pending = desk.memberRequests.items.filter((item) => item?.status === "pending");
    const atLeast = desk.memberRequests.hasMore === true;
    for (const [key, kind] of [["invitationSuggestions", "invitation_suggestion"], ["accessRequests", "access_request"]]) {
      const count = pending.filter((item) => item.kind === kind).length;
      if (count > 0) items.push({ key, count, page: REQUESTS_PAGE, atLeast });
    }
  }

  if (desk?.invitations === null) unreadable.push("invitations");
  else {
    const invitations = Array.isArray(desk?.invitations?.items) ? desk.invitations.items : [];
    for (const [key, status] of Object.entries(INVITATION_ATTENTION)) {
      add(key, invitations.filter((item) => invitationNeedsAttention(item, status, now)).length, "admin-invitations");
    }
  }
  if (desk?.failedLoginInbox === null) unreadable.push("failedLogins");
  else {
    // The inbox page is bounded; its uncapped open count is the answer when present.
    const inbox = desk?.failedLoginInbox;
    if (Number.isInteger(inbox?.openCount)) {
      add("failedLogins", inbox.openCount, "admin-failed-logins");
    } else {
      const count = (inbox?.items ?? []).filter((item) => item?.status === "open").length;
      if (count > 0) items.push({ key: "failedLogins", count, sectionId: "admin-failed-logins", atLeast: true });
    }
  }
  if (desk?.mfaPolicy === null) unreadable.push("staffTwoStep");
  else if (desk?.mfaPolicy) add("staffTwoStep", Math.max(0, (Number(desk.mfaPolicy.staffTotal) || 0) - (Number(desk.mfaPolicy.staffEnrolled) || 0)), "admin-mfa");
  if (desk?.governance === null) unreadable.push("governance");
  else add("governance", (desk?.governance ?? []).filter((item) => WAITING_GOVERNANCE.has(item?.status)).length, "admin-governance");

  return { items, unreadable };
}

// A few chapters are named one by one; more of the same kind share a line.
const GAP_LINES = 3;
const ROLES_PATH = "/m/organize/record?part=roles";

// Chapters whose setup
// leaves nobody who can open a member's case. About the setup only: the list
// never says whether a case exists. It cannot be dismissed.
function CaseReaderGaps({ gaps, chapterId }) {
  const { t, lang } = useLang();
  const workspace = useWorkspace();
  return ["none", "noneReadingOn", "two_step", "part"].flatMap((reason) => {
    const rows = gaps.filter((gap) => chapterGapWord(gap) === reason);
    if (rows.length > GAP_LINES) {
      const chapters = new Intl.ListFormat(lang, { type: "conjunction" }).format(rows.map((gap) => gap.chapterName));
      return [<li key={reason} data-attention="caseReaders">{t(`caseReaders.chapters.${reason}`, { count: rows.length, chapters })} {t("caseReaders.eachChapter")}</li>];
    }
    return rows.map((gap) => {
      const label = t(`caseReaders.chapter.${chapterGapWord(gap)}`, { chapter: gap.chapterName });
      return <li key={`${reason}:${gap.chapterId}`} data-attention="caseReaders">
        {gap.chapterId === chapterId && workspace?.open
          ? <a href={ROLES_PATH} onClick={(event) => { event.preventDefault(); workspace.open(ROLES_PATH, "hub"); }}>{label}</a>
          : <>{label}{gap.chapterId !== chapterId && ` ${t("caseReaders.otherChapter")}`}</>}
      </li>;
    });
  });
}

export function AdminAttention({ desk, caseReaderGaps = undefined, checking = false, chapterId = null, now = Date.now() }) {
  const { t } = useLang();
  const gaps = (caseReaderGaps ?? []).filter(gapNeedsAdmin);
  const workspace = useWorkspace();
  const { items, unreadable } = adminAttentionItems(desk, now);
  const pageFor = (sectionId) => workspace?.pages?.find((page) => page.sectionId === sectionId) ?? null;
  return <section className="admin-attention" aria-labelledby="admin-attention-title">
    <h2 id="admin-attention-title">{t("adminAttention.title")}</h2>
    {items.length + gaps.length > 0 ? <ul>
      <CaseReaderGaps gaps={gaps} chapterId={chapterId} />
      {items.map((item) => {
        // This policy counts the organization admin in its staff total.
        const readerOnly = item.key === "staffTwoStep" && item.count === 1 && desk.mfaPolicy.callerEnrolled === false;
        const label = readerOnly ? t("adminAttention.staffTwoStep.self") : t(`adminAttention.${item.key}.${item.atLeast ? "atLeast" : item.count === 1 ? "one" : "other"}`, { count: item.count });
        const page = item.page ? { path: item.page.path, viewKey: item.page.view } : pageFor(item.sectionId);
        const status = INVITATION_ATTENTION[item.key];
        const path = status && page ? `${page.path}?invitationStatus=${status}` : page?.path;
        return <li key={item.key} data-attention={item.key}>
          {page && workspace?.open
            ? <a href={path} onClick={(event) => {
              event.preventDefault();
              workspace.open(path, page.viewKey || workspace.view);
            }}>{label}</a>
            : label}
        </li>;
      })}
    </ul> : checking ? <p role="status">{t("caseReaders.homeChecking")}</p>
      : caseReaderGaps !== null && unreadable.length === 0 && <p>{t("adminAttention.none")}</p>}
    {caseReaderGaps === null && <SpokenMessage className="admin-attention__unreadable">{t("caseReaders.chapter.unknown")}</SpokenMessage>}
    {unreadable.length > 0 && <SpokenMessage className="admin-attention__unreadable">{t("adminAttention.unreadable")}</SpokenMessage>}
  </section>;
}
