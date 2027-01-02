import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { archivableMessageIds, partitionArchivedMessages, readArchiveStates } from "./messageArchive.js";

// The reader's archive for one direct conversation (see
// messageArchive.js). `api.archiveStates` and `api.setArchived` come from the
// messaging api; without them nothing is hidden and no archive control shows.
// A read that failed hides nothing either, and says so with a retry.
export function useMessageArchive({ api, messages, scopeKey, focusMessageId = null, readerPerspective = "member" }) {
  const enabled = Boolean(api?.archiveStates && api?.setArchived);
  const ids = useMemo(() => archivableMessageIds(messages), [messages]);
  const idsKey = ids.join(",");
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const [loaded, setLoaded] = useState(null);
  const [overrides, setOverrides] = useState({});
  const [revision, setRevision] = useState(0);
  // A hand choice belongs to this person in this conversation; another
  // conversation or person never inherits one.
  useEffect(() => { setOverrides({}); setLoaded(null); }, [scopeKey]);
  useEffect(() => {
    if (!enabled || !idsKey) return undefined;
    let current = true;
    Promise.resolve().then(() => api.archiveStates(idsRef.current)).then(
      (result) => { if (current) setLoaded({ scopeKey, ...readArchiveStates(result) }); },
      // Any failed read, the first or a later one, leaves the conversation
      // whole (LEDGER-1634: an earlier good answer is not kept, so what shows
      // is never a window the server did not just confirm). A refusal (42501:
      // a PIN-only session that must step up, or a lost sign-in) says nothing
      // here; the session's own prompts cover it. Any other failure offers a
      // retry.
      (error) => { if (current) setLoaded({ scopeKey, failed: error?.code !== "42501" }); },
    );
    return () => { current = false; };
    // The api object is rebuilt on renders; the ids and scope decide a read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, idsKey, scopeKey, revision]);

  const read = loaded?.scopeKey === scopeKey ? loaded : null;
  // The last good answer keeps applying while a newer read is out, so a
  // message arriving does not bring the whole archive back on screen; a read
  // that fails replaces it.
  const windowSize = enabled ? read?.windowSize ?? null : null;
  const states = useMemo(() => ({ ...(read?.states || {}), ...overrides }), [read, overrides]);
  const { visible, archived } = useMemo(
    () => partitionArchivedMessages(messages, { windowSize, states, focusMessageId, readerPerspective }),
    [messages, windowSize, states, focusMessageId, readerPerspective],
  );

  const setArchived = useCallback(async (messageId, archive) => {
    const result = await api.setArchived(messageId, archive);
    const state = result?.state === "archived" || result?.state === "restored" ? result.state : null;
    if (!state || state !== (archive ? "archived" : "restored")) throw new Error("Archive not confirmed.");
    setOverrides((current) => ({ ...current, [messageId]: state }));
    return result;
  }, [api]);

  return {
    enabled,
    ready: Boolean(windowSize),
    failed: Boolean(enabled && read?.failed),
    // Archiving by hand is for members; the server answers who may.
    canArchive: Boolean(enabled && windowSize && read?.canArchive),
    visible: enabled ? visible : messages,
    archived: enabled ? archived : [],
    archive: (messageId) => setArchived(messageId, true),
    restore: (messageId) => setArchived(messageId, false),
    retry: () => setRevision((value) => value + 1),
  };
}
