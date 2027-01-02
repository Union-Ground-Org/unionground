import { useEffect, useEffectEvent } from "react";
import { AUTH_PATHS, normalizeAppPath } from "./appRoutes.js";
import { applyPageMetadata, setShellScreen } from "./pageMetadata.js";

// MemberApp chooses the landing page, sign-in screen or workspace from the
// session. Route-level metadata only reruns on a new pathname, so this hook
// also follows the active screen. A null screen keeps the current metadata
// while the session settles..
export function useSignInPathMetadata(screen) {
  useEffect(() => {
    if (!screen) return;
    setShellScreen(screen);
    applyPageMetadata(window.location.pathname);
  }, [screen]);
  useEffect(() => () => setShellScreen(null), []);
}

// Mounted with the workspace after the sign-in and setup screens are gone.
// Finish on the workspace entrance while keeping an existing /m deep link.
export function SignInWorkspaceAddress({ routeLocation, onReplace }) {
  const syncRoute = useEffectEvent(onReplace);
  useEffect(() => {
    if (!AUTH_PATHS.has(normalizeAppPath(window.location.pathname))) return;
    syncRoute();
  }, [routeLocation]);
  return null;
}
