import { createContext } from "react";
import { CHAPTER_OFFICE_ROLES } from "./chapterOfficeRoles.js";

// One Union Ground identity for every hat (design Step 2; October
// 2026). This replaces the 2026-08-25 per-role rule ("all hats are using the
// same theme" — they must not), the desktop Union Ground Evergreen forcing and
// the five selectable app palettes: every hat renders `union-ground`. The site
// renders light only (REQ-UG-DISABLE-DARK-MODE-WEB-AND-MOBILE-20261105):
// the system colour
// scheme is never read, and the identity has no dark form (deleted by tooling
// ledgers 616 and 636).
//
// Since November 3, 2026 Union green is the only theme and the
// default for every account, so the steward's Harbor Ledger pin
// is gone: the steward hat renders the identity
// like every other hat.
//
// Chapter work (/m/tasks) is a shared staff tool whose capability hat may
// resolve to coordinator even when a steward navigated there, so the theme
// follows the last hat worn outside the tool; a cold entry falls back to the
// capability hat.
export const IDENTITY_WORKSPACE_THEME = "union-ground";
export const WorkspaceThemeContext = createContext(IDENTITY_WORKSPACE_THEME);

// True only inside the signed-in app while its shell draws the workspace
// layout (App sets it beside data-fern-layout, the layout's name in the
// stylesheets). Signed-out pages render outside any workspace theme provider,
// where WorkspaceThemeContext reads its default, so parts that must never
// reach them, such as the heading entrance, read this instead of the theme.
export const FernLayoutContext = createContext(false);

// The layout is the same for everyone; there is one theme and no picker.
/** @param {string | null | undefined} theme */
export function usesFernLayout(theme) {
  return theme === IDENTITY_WORKSPACE_THEME;
}

export const HAT_WORKSPACE_THEMES = {
  member: IDENTITY_WORKSPACE_THEME,
  steward: IDENTITY_WORKSPACE_THEME,
  coordinator: IDENTITY_WORKSPACE_THEME,
  advisor: IDENTITY_WORKSPACE_THEME,
  // The offices are worn on the hub and the shared account pages too, so they
  // take the same look.
  ...Object.fromEntries(CHAPTER_OFFICE_ROLES.map((hat) => [hat, IDENTITY_WORKSPACE_THEME])),
  admin: IDENTITY_WORKSPACE_THEME,
  vp: IDENTITY_WORKSPACE_THEME,
};

export function deriveWorkspaceTheme(view, activeHat, previousHat) {
  const hat = (view === "tasks" || view === "campaigns") && previousHat ? previousHat : activeHat;
  return HAT_WORKSPACE_THEMES[hat] ?? null;
}

// The rendered theme depends on neither the shell width nor the system colour
// scheme: the light identity is the desktop, tablet and phone theme alike.
export function resolveRenderedWorkspaceTheme(workspaceTheme) {
  return workspaceTheme;
}
