import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { View, type View as NativeView } from 'react-native';

import { Button } from '../../components/ui';
import type { NamedItemKind } from '../../lib/conversationNamedItems';
import { KeptDraftsContext } from '../../lib/keptDrafts';
import { useOpenWindowOwner } from '../../lib/useBusinessWriter';
import { useNativeUi } from '../../lib/useNativeUi';
import { useApp } from '../../state/AppProvider';

// #14123: the way into Share in a
// conversation from a task or a saved form. The sheet, with its gesture-driven
// BottomSheet, expo-crypto and haptics, loads with a plain require when it
// first opens (as ScheduleMeetingCard loads expo-crypto and ChapterTaskTools
// its config), so the task and forms screens load none of it until Share is
// pressed. A shared demo visit writes nothing to the server, so it offers no
// Share; neither does a session that is not signed in.

type SheetProps = { kind: NamedItemKind; id: string; onClose: () => void; onShown?: () => void; onSent?: () => void; returnFocusRef?: RefObject<NativeView | null> };

/**
 * Whether Share is offered, and the scope a sheet belongs to: a new person or
 * organization closes it. The session check on each return to the app does
 * not, so the sheet and what was typed in it are still there.
 */
export function useShareItems(): { offered: boolean; scopeKey: string } {
  const { mode, session, sharedDemoVisit } = useApp();
  const scopeKey = useOpenWindowOwner();
  return {
    offered: (mode === 'authenticated' || mode === 'booting') && Boolean(session) && !sharedDemoVisit,
    scopeKey,
  };
}

export function LazyShareItemSheet(props: SheetProps) {
  const { ShareItemSheet } = require('./ShareItemSheet') as typeof import('./ShareItemSheet');
  return <ShareItemSheet {...props} />;
}

/** `opening` is this one press on Share: a window opened later, also for the same item, is another. */
type OpenedShare = { scopeKey: string; id: string; opening: object };
const openedShare = (stored: unknown): OpenedShare | null => (stored && typeof stored === 'object' && 'id' in stored ? stored as OpenedShare : null);

/**
 * The one Share window of a list of saved items (Forms). It belongs to the
 * page, not to an item's card. The session check on each return to the app
 * takes the page away and the list is read again, so the feature route keeps
 * which item is being shared (KeptDraftsContext), and the window is open again
 * at once, also for an item from an earlier page of the list (#16082).
 */
export function useShareItemWindow(kind: NamedItemKind) {
  const { offered, scopeKey } = useShareItems();
  const kept = useContext(KeptDraftsContext);
  const name = `share-item:${kind}`;
  // The window belongs to whoever opened it, and to nobody after them.
  const [opened, setOpened] = useState<OpenedShare | null>(() => openedShare(kept?.read(name)?.value));
  useEffect(() => { setOpened((current) => (current?.scopeKey === scopeKey ? current : null)); }, [scopeKey]);
  const opener = useRef<NativeView | null>(null);
  const change = (next: OpenedShare | null) => { kept?.write(name, next); setOpened(next); };
  const current = opened?.scopeKey === scopeKey ? opened : null;
  return {
    kind, offered, scopeKey, opener,
    openID: offered && current ? current.id : null,
    open: (id: string) => change({ scopeKey, id, opening: {} }),
    close: () => change(null),
    // A sent message is finished: a later return opens no empty window. Its
    // answer can come after the person opened another one, which stays (#16428).
    sent: () => { if (current && openedShare(kept?.read(name)?.value)?.opening === current.opening) kept?.write(name, null); },
  };
}
type ShareItemWindow = ReturnType<typeof useShareItemWindow>;

/** Share in a conversation as a button on an item's card (a saved form). */
export function ShareItemAction({ share, id, accessibilityLabel }: { share: ShareItemWindow; id: string; accessibilityLabel?: string }) {
  const { t } = useNativeUi();
  const button = useRef<NativeView | null>(null);
  const { opener, openID, offered } = share;
  // Closing the window returns to this button, also after the page was drawn anew.
  useEffect(() => { if (openID === id) opener.current = button.current; }, [id, openID, opener]);
  if (!offered || !id) return null;
  return (
    <View ref={button}>
      <Button label={t('Share in a conversation')} accessibilityLabel={accessibilityLabel} variant="secondary" onPress={() => share.open(id)} />
    </View>
  );
}

/** The window those buttons open, drawn once on the page. */
export function ShareItemWindowSheet({ share }: { share: ShareItemWindow }) {
  const { kind, openID, scopeKey } = share;
  return openID ? <LazyShareItemSheet key={`${scopeKey}:${kind}:${openID}`} kind={kind} id={openID} onClose={share.close} onSent={share.sent} returnFocusRef={share.opener} /> : null;
}
