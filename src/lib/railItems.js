// Navigation destinations shared by the desktop rail (DesktopRail.jsx), the
// phone navigation cards (mobileNav.js), the alternate shell (alt/nav.js) and
// the navigation preferences. Plain data with no React, so a data check can
// read it without pulling a component in.

// Rail-only destinations: real screens the phone's short navigation has no
// room for, present in the prototype's desktop sidebar.
export const RAIL_EXTRA_ITEMS = [
  { key: "rewards", labelKey: "nav.rewards", path: "/m/rewards", icon: "★" },
  { key: "appointments", labelKey: "nav.appointments", path: "/m/appointments", icon: "📅" },
  { key: "forms", labelKey: "nav.forms", path: "/m/forms", icon: "🖊" },
  { key: "workload", labelKey: "nav.workload", path: "/m/workload", icon: "⏲" },
  { key: "actions", labelKey: "nav.collectiveActions", path: "/m/actions", icon: "✊" },
];

// The shared work tool every staff role may open. Tasks is never a member
// destination; the route gate in App.jsx is the
// other half of that decision.
export const STAFF_WORK_RAIL_ITEM = { key: "tasks", labelKey: "staff.chapterWork", path: "/m/tasks", icon: "☑" };
