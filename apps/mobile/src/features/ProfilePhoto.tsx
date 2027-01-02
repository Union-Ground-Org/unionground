import { useIsFocused } from 'expo-router';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Image, Pressable, View } from 'react-native';

import { Avatar } from '../components/ui';
import { peerInitials } from '../lib/peerConversations';
import { useNativeUi } from '../lib/useNativeUi';
import { photoAccess, requestPhoto, type PhotoAccess, type PhotoTarget } from '../services/profilePhoto';
import { useApp } from '../state/AppProvider';
import { minimumTouchTarget } from '../theme/tokens';

const PhotoSheet = lazy(async () => ({ default: (await import('../components/BottomSheet')).BottomSheet }));

// The only shared value is a change counter. Bytes belong to a mounted,
// focused view; requests from a previous chapter cannot populate its successor.
let revision = 0;
const listeners = new Set<() => void>();
export function invalidateProfilePhotos() {
  revision += 1;
  for (const notify of listeners) notify();
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
const getRevision = () => revision;

type PortraitProps = {
  name: string;
  size: number;
  interactive?: boolean;
  children?: ReactNode;
  userId?: string;
  conversationId?: string;
  glowUserId?: string;
};

export function ProfilePhoto(props: PortraitProps) {
  const app = useApp();
  const access = photoAccess(app);
  const fallback = props.userId ? <Avatar size={props.size} glowUserId={props.userId} initials={peerInitials({ peerName: props.name, peerInitials: '' })} /> : props.children;
  // Keep the initials while photos are off (demo, restricted) or refreshing.
  if (!access || app.refreshing) return <>{fallback}</>;
  const scope = JSON.stringify([access.viewerId, access.chapterId, app.organizationID, app.authorizedRoles, app.chosenStaffRole, props.userId, props.conversationId]);
  return <FocusedPhoto key={scope} {...props} access={access}>
    {fallback}
  </FocusedPhoto>;
}

function FocusedPhoto(props: PortraitProps & { access: PhotoAccess }) {
  const focused = useIsFocused();
  const version = useSyncExternalStore(subscribe, getRevision);
  return focused ? <Portrait key={version} {...props} /> : <>{props.children}</>;
}

function Portrait({ access, userId, conversationId, name, size, interactive = true, children, glowUserId }: PortraitProps & { access: PhotoAccess }) {
  const { viewerId, chapterId, token } = access;
  const { t } = useNativeUi();
  const [read, setRead] = useState<{ load: () => Promise<string | null>; photo: string; open?: boolean; checking?: boolean } | null>(null);
  const opener = useRef<View>(null);
  const load = useCallback(async () => {
    const target: PhotoTarget = conversationId != null ? { conversationId } : { userId: userId ?? viewerId };
    const { photo } = await requestPhoto({ viewerId, chapterId, token }, { action: 'read', ...target });
    return photo;
  }, [viewerId, chapterId, token, userId, conversationId]);
  useEffect(() => {
    let current = true;
    void load()
      .then((photo) => { if (current) setRead(photo ? { load, photo } : null); })
      .catch(() => { if (current) setRead(null); });
    return () => { current = false; };
  }, [load]);
  if (read?.load !== load) return <>{children}</>;
  const { checking = false, open = false } = read;
  const avatar = <Image accessible={false} source={{ uri: read.photo }} onError={() => setRead(null)}
    style={{ width: size, height: size, borderRadius: size / 2 }} />;
  if (!interactive) return avatar;
  // A thumbnail can stay on screen for some time. Recheck the permission and
  // the image itself before expanding it, including after a peer blocks us.
  const enlarge = async () => {
    if (checking) return;
    setRead({ ...read, checking: true });
    const photo = await load().catch(() => null); // swallow-ok: failed reauthorization removes the thumbnail and returns to initials
    setRead((previous) => previous?.load !== load ? previous : photo ? { load, photo, open: true } : null);
  };
  return <>
    <Pressable ref={opener} accessibilityRole="button" accessibilityLabel={t('View larger photo of {name}', { name })}
      accessibilityState={{ busy: checking }} onPress={() => void enlarge()}
      style={({ pressed }) => ({ minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, alignItems: 'center', opacity: pressed || checking ? 0.75 : 1 })}>
      {avatar}
    </Pressable>
    <Suspense fallback={null}>
      <PhotoSheet open={open} title={name} returnFocusRef={opener} onClose={() => setRead({ ...read, open: false })}>
        <Image source={{ uri: read.photo }} accessibilityLabel={name} accessibilityRole="image"
          style={{ width: '100%', maxWidth: 384, aspectRatio: 1, alignSelf: 'center' }} />
      </PhotoSheet>
    </Suspense>
  </>;
}
