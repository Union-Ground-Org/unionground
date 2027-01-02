import { useContext } from "react";
import { Bell, BriefcaseBusiness, House, Menu, MessageSquare, Search, Vote } from "lucide-react";
import { openCommandPalette, shortcutModifierLabel } from "../lib/commandPalette.js";
import { useKeyboardShortcutsEnabled } from "../lib/keyboardShortcuts.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { FernLayoutContext } from "../lib/workspaceTheme.js";
import { UNREAD_WITHOUT_COUNT, unreadBadgeValue } from "../features/messaging/memberInboxUnreadItems.js";

// The top-bar control is "Search" for every hat;
// staff used to see "Command palette" on the same control. On a page with its
// own search field (the Search page), `focusTargetId` makes it focus
// that field instead of opening a second search.
export function FernTopBar({ user, onNotifications, notificationCount = 0, onSearch, focusTargetId = null, profileRef = null }) {
  const { t } = useLang();
  const shortcuts = useKeyboardShortcutsEnabled();
  const focusPageField = focusTargetId ? () => document.getElementById(focusTargetId)?.focus() : null;
  const opensDialog = !onSearch && !focusPageField;
  return (
    <div className="fern-topbar">
      <button type="button" className="fern-topbar__search" aria-haspopup={opensDialog ? "dialog" : undefined}
        aria-controls={focusPageField ? focusTargetId : undefined}
        aria-keyshortcuts={shortcuts && !focusPageField ? (onSearch ? "/" : "Control+K Meta+K") : undefined}
        onClick={focusPageField ?? onSearch ?? (() => openCommandPalette())}>
        <Search size={19} aria-hidden="true" />
        {t("nav.search")}
        {shortcuts && !focusPageField && <kbd aria-hidden="true">{onSearch ? "/" : shortcutModifierLabel() + "+K"}</kbd>}
      </button>
      {onNotifications && <button type="button" className="fern-topbar__bell"
        aria-label={t("header.notifications", { count: notificationCount })} onClick={onNotifications}>
        <Bell size={19} aria-hidden="true" />
        {notificationCount > 0 && <span className="fern-topbar__dot" aria-hidden="true" />}
      </button>}
      {user?.onProfile && <button ref={profileRef} type="button" className="fern-topbar__profile"
        aria-label={`${user.name}, ${t("header.profile")}`} onClick={user.onProfile}>
        <span className="fern-topbar__initials" aria-hidden="true" data-glyph={user.initials} />
        <span className="fern-topbar__name">{user.name}</span>
      </button>}
    </div>
  );
}

const PHONE_TABS = [
  { view: "today", path: "/m", label: "nav.home", Icon: House },
  { view: "voting", path: "/m/voting", label: "nav.voting", Icon: Vote },
  { view: "messages", path: "/m/messages", label: "nav.messages", Icon: MessageSquare },
  { view: "tasks", path: "/m/tasks", label: "staff.chapterWork", Icon: BriefcaseBusiness },
];

export function FernPhoneTabs({ active, canOpen, onNavigate, onMore, messagesLabel, unread, unreadIncomplete = false, unreadUncounted = false }) {
  const { t } = useLang();
  const messagesBadge = unreadBadgeValue(unread, unreadIncomplete, unreadUncounted);
  return (
    <nav className="fern-phone-tabs" aria-label={t("nav.primary")}>
      {PHONE_TABS.filter(({ view, path }) => canOpen(view, path)).map(({ view, path, label, Icon }) => (
        <a key={view} href={path} aria-current={active === view ? "page" : undefined}
          onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onNavigate(view, path);
          }}>
          <Icon size={17} aria-hidden="true" />
          <span>{t(view === "messages" ? messagesLabel : label)}</span>
          {view === "messages" && messagesBadge !== null && <>
            <sup aria-hidden="true">{messagesBadge}</sup>
            <span className="sr-only">{messagesBadge === UNREAD_WITHOUT_COUNT ? t("altShell.tabUnread") : t("altShell.tabWaiting", { count: messagesBadge })}{unreadIncomplete && !unreadUncounted ? ` ${t("inbox.unreadCountIncomplete")}` : ""}</span>
          </>}
        </a>
      ))}
      <button type="button" onClick={onMore}>
        <Menu size={17} aria-hidden="true" />
        <span>{t("nav.more")}</span>
      </button>
    </nav>
  );
}

// The heading's entrance comes with the workspace layout in the signed-in app,
// never on a signed-out page. Every
// caller labels its heading where the entrance shows.
export function FernHeadingText({ children }) {
  const fernLayout = useContext(FernLayoutContext);
  if (!fernLayout || typeof children !== "string") return children;
  return <span className="fern-heading-text" aria-hidden="true">{children}</span>;
}
