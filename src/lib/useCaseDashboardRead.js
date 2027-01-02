import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLang } from "./LanguageContext.jsx";

const INITIAL_STATE = { loading: true, error: false, data: null };

export function useCaseDashboardRead(api, onNotice, { enabled = true } = {}) {
  const { t } = useLang();
  const readDashboard = api.loadCaseDashboards;
  const [snapshot, setSnapshot] = useState(null);
  // A replacement reader cannot reuse the previous counts or capability,
  // even when the dashboard is off screen.
  if (snapshot && snapshot.reader !== readDashboard) setSnapshot(null);
  const state = snapshot && snapshot.reader === readDashboard ? snapshot : INITIAL_STATE;
  const [unavailable, setUnavailable] = useState(null);
  const markUnavailable = useCallback((loader) => setUnavailable(() => loader), []);
  const deadlineLoader = api.loadCaseDashboardDeadlineCases;
  const loadDeadlineCases = state.data?.deadlineDrilldownAvailable !== false && deadlineLoader !== unavailable
    ? deadlineLoader : null;
  const search = new URLSearchParams(window.location.search);
  const bucket = search.get("caseDeadline");
  const deadlinePage = loadDeadlineCases && (bucket === "due" || bucket === "overdue") ? {
    bucket, kind: bucket === "overdue" ? search.get("kind") : null, after: search.get("after"),
  } : null;
  // A direct deadline link needs only the list. Keep a pending or successful
  // tile read across subpages, but don't start one off the dashboard route.
  const keepRead = state !== INITIAL_STATE && (state.loading || Boolean(state.data));
  const readTiles = keepRead || (enabled && !deadlinePage);
  // Aggregates do not depend on language or the rest of the desk API.
  // Keep current presentation callbacks separate from the read identity.
  const currentContext = useRef({ api, onNotice, t });
  useLayoutEffect(() => {
    currentContext.current = { api, onNotice, t };
  }, [api, onNotice, t]);
  const loadedReader = useRef(null);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const requestApi = currentContext.current.api;
    if (requestApi.loadCaseDashboards !== readDashboard) return;
    const attempt = ++generation.current;
    const isCurrent = () => attempt === generation.current && currentContext.current.api.loadCaseDashboards === readDashboard;
    if (loadedReader.current !== readDashboard) loadedReader.current = null;
    setSnapshot((current) => ({
      ...(current && current.reader === readDashboard ? current : INITIAL_STATE),
      reader: readDashboard,
      loading: true,
      error: false,
    }));
    try {
      const data = await requestApi.loadCaseDashboards({ onOpenReady: (openTiles) => {
        if (!isCurrent()) return;
        loadedReader.current = readDashboard;
        setSnapshot((current) => ({
          ...current,
          data: openTiles,
        }));
      } });
      if (!isCurrent()) return;
      loadedReader.current = readDashboard;
      setSnapshot({ reader: readDashboard, loading: false, error: false, data });
    } catch {
      if (!isCurrent()) return;
      if (loadedReader.current === readDashboard) {
        // A failed refresh keeps the last good aggregates visible.
        setSnapshot((current) => ({
          ...current,
          loading: false,
          error: true,
        }));
        return;
      }
      setSnapshot({ reader: readDashboard, loading: false, error: true, data: null });
      const notice = currentContext.current;
      notice.onNotice?.(notice.t("caseDash.unavailable"));
    }
  }, [readDashboard]);

  useEffect(() => {
    if (!readTiles) return;
    void load();
    return () => { generation.current += 1; };
  }, [load, readTiles]);

  return { state, load, deadlinePage, loadDeadlineCases, markUnavailable };
}
