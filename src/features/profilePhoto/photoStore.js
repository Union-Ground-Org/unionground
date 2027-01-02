import { sessionIDFromAccessToken } from "../../lib/exactSessionStorage.js";

const waiting = { pending: true, photo: null };
const unavailable = { error: "unavailable", photo: null };
const isImage = (value) => typeof value === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/u.test(value);

// Capturing a session for each dispatch allows token refresh but never sends
// an edit under a different sign-in, even in another tab of the same account.
async function send(scope, target, action, image, controller) {
  if (navigator.onLine === false) throw new Error("offline");
  const { viewerId, chapterId, writer, lineage } = scope;
  const { signal } = controller;
  const session = await writer.session();
  if (signal.aborted || session?.user?.id !== viewerId || sessionIDFromAccessToken(session.access_token) !== lineage) {
    throw new Error("unauthenticated");
  }
  const response = await fetch("/api/profile-photo", {
    method: "POST", cache: "no-store", redirect: "error", signal,
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ viewerId, chapterId, action, ...target, image }),
  });
  const result = await response.json();
  if (!response.ok || !result?.ok) throw new Error(result?.code || "unavailable");
  if (result.photo !== null && !isImage(result.photo)) throw new Error("invalid-image");
  if (typeof result.skipped !== "boolean" || (action === "save" && !result.photo)
    || (action === "remove" && result.photo) || (action === "skip" && !result.skipped)) throw new Error("unavailable");
  return { photo: result.photo, skipped: result.skipped, revision: Symbol() };
}

function request(scope, target, action, image, controller) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("unavailable"));
    }, 20000);
  });
  return Promise.race([send(scope, target, action, image, controller), deadline]).finally(() => clearTimeout(timer));
}

// Only mounted views share a read, and only in one viewer/chapter/hat.
// Discard the bytes on tab suspension and recheck access on return.
export function createPhotoStore(scope) {
  const entries = new Map();
  const keyFor = (target) => target.conversationId ? `thread:${target.conversationId}` : `person:${target.userId}`;
  function publish(entry, value) {
    entry.value = value;
    for (const notify of entry.listeners) notify();
  }
  async function refresh(entry, keepThumbnail = false) {
    entry.controller?.abort();
    const controller = new AbortController();
    entry.controller = controller;
    if (!keepThumbnail || document.hidden) publish(entry, waiting);
    if (document.hidden) return;
    try {
      const value = await request(scope, entry.target, "read", undefined, controller);
      if (controller.signal.aborted || entry.controller !== controller) return;
      publish(entry, value);
      return value;
    } catch (error) {
      if (entry.controller === controller) publish(entry, { ...unavailable, error: error.details ?? error.message });
    }
  }
  function refreshAll() {
    for (const entry of entries.values()) refresh(entry);
  }
  return {
    scopeKey: scope.scopeKey,
    viewerId: scope.viewerId,
    viewerName: scope.viewerName,
    subscribe(target, notify) {
      const key = keyFor(target);
      let entry = entries.get(key);
      if (!entry) {
        entry = { target, listeners: new Set(), value: waiting };
        entries.set(key, entry);
        if (entries.size === 1) document.addEventListener("visibilitychange", refreshAll);
        refresh(entry);
      }
      entry.listeners.add(notify);
      return () => {
        entry.listeners.delete(notify);
        if (!entry.listeners.size) {
          entry.controller?.abort();
          entries.delete(key);
          if (!entries.size) document.removeEventListener("visibilitychange", refreshAll);
        }
      };
    },
    snapshot: (target) => entries.get(keyFor(target))?.value ?? waiting,
    async enlarge(target) {
      const entry = entries.get(keyFor(target));
      return entry && refresh(entry, true);
    },
    retry(target) {
      const entry = entries.get(keyFor(target));
      if (entry) refresh(entry);
    },
    async change(action, image, controller) {
      const target = { userId: scope.viewerId };
      const value = await request(scope, target, action, image, controller).catch((error) => {
        if (["scope", "unauthenticated", "demo"].includes(error.message) || error.details === "writer_session_changed") {
          for (const current of entries.values()) {
            current.controller?.abort();
            current.controller = null;
            publish(current, { ...unavailable, error: "scope" });
          }
        }
        throw error;
      });
      const entry = entries.get(keyFor(target));
      if (entry && !controller.signal.aborted && !document.hidden) {
        entry.controller?.abort();
        entry.controller = null;
        publish(entry, value);
      }
    },
  };
}
