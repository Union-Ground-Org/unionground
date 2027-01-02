import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../components/Dialog.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { createPhotoStore } from "./photoStore.js";
import "./profilePhoto.css";

export const ProfilePhotoContext = createContext(null);

export function ProfilePhotoProvider({ children, member, actor, writer, lineage, enabled }) {
  const viewerId = member?.id;
  const chapterId = member?.chapterId;
  const scopeKey = JSON.stringify([viewerId, member?.organizationId, chapterId, lineage, actor]);
  const store = useMemo(() => enabled && lineage && chapterId && viewerId && viewerId === writer?.userId
    ? createPhotoStore({ viewerId, viewerName: member?.fullName, chapterId, lineage, writer, scopeKey }) : null,
  [enabled, lineage, chapterId, viewerId, writer, scopeKey, member?.fullName]);
  return <ProfilePhotoContext.Provider value={store}>{children}</ProfilePhotoContext.Provider>;
}

export function usePhoto(store, target) {
  const subscribe = useCallback((notify) => store.subscribe(target, notify), [store, target]);
  return useSyncExternalStore(subscribe, () => store.snapshot(target), () => null);
}

// Use the existing initials or icon while loading and on any failure. An
// avatar inside an action stays decorative; the conversation header opens it.
export function ProfilePhoto({ self, userId, conversationId, name, children, inline = false }) {
  const store = useContext(ProfilePhotoContext);
  const person = self ? store?.viewerId : userId;
  const target = useMemo(() => conversationId ? { conversationId } : { userId: person }, [conversationId, person]);
  const fallback = children ?? (name && <span className="profile-photo__initials" aria-hidden="true">
    {name.trim().split(/\s+/u).slice(0, 2).map((part) => part[0]).join("")}
  </span>);
  // Without a photo store (demo, restricted or signed-out sessions) or a
  // target, keep the initials so no avatar disappears (4.1 Demo and Looks).
  if (!store || (!conversationId && !person) || (!inline && !name)) return fallback || null;
  return <LoadedPhoto key={JSON.stringify([store.scopeKey, target])} store={store} target={target} name={name} inline={inline}>
    {fallback}
  </LoadedPhoto>;
}

function LoadedPhoto({ store, target, name, inline, children }) {
  const { t } = useLang();
  const value = usePhoto(store, target);
  const [broken, setBroken] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [checking, setChecking] = useState(false);
  if (!value?.photo || broken === value.revision) return children;
  const image = <img className="profile-photo__image ph-no-capture" data-sentry-mask="true" src={value.photo}
    alt="" onError={() => setBroken(value.revision)} />;
  if (inline) return image;
  return <>
    <button type="button" className="profile-photo__open" aria-haspopup="dialog"
      aria-label={t("settings.photo.open", { name })}
      aria-busy={checking} onClick={async (event) => {
        if (checking) return;
        const opener = event.currentTarget;
        opener.focus({ preventScroll: true });
        setChecking(true);
        const current = await store.enlarge(target);
        setChecking(false);
        if (current?.photo && opener.isConnected && opener === document.activeElement) {
          setExpanded({ revision: current.revision, host: opener.closest(".sg-app") || document.body });
        }
      }}>
      {image}
    </button>
    {expanded?.revision === value.revision && createPortal(
      <Dialog title={target.userId === store.viewerId ? t("settings.photo.title") : name}
        eyebrow={target.userId === store.viewerId ? undefined : t("settings.photo.title")} onClose={() => setExpanded(null)}>
        <img className="profile-photo__large ph-no-capture" data-sentry-mask="true" src={value.photo}
          alt={t("settings.photo.of", { name })} onError={() => setBroken(value.revision)} />
      </Dialog>, expanded.host,
    )}
  </>;
}
