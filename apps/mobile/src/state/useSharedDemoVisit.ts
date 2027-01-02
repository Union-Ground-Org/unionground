import { useMemo, useState } from 'react';
import type { HatKey } from '../lib/hatFunctions';
import type { MemberDashboard } from '../models/member';
import type { AppMode } from './AppProvider';

export type DemoPracticeMessage = Readonly<{ sequence: number; body: string }>;

type NotificationRead = Readonly<{ read: boolean; originalRead: boolean }>;

type Visit = {
  owner: { userID: string; hat: HatKey };
  dismissed: readonly string[];
  practised: readonly string[];
  choices: Readonly<Record<string, string>>;
  notificationReads: Readonly<Record<string, NotificationRead>>;
  archivedMessages: Readonly<Record<string, 'archived' | 'restored'>>;
  messages: ReadonlyMap<string, readonly DemoPracticeMessage[]>;
};

export function applyDemoNotificationReads(dashboard: MemberDashboard, reads: Visit['notificationReads']): MemberDashboard {
  const currentIDs = new Set(dashboard.notifications.map(({ id }) => id));
  let unreadOutsideRecent = dashboard.unreadNotificationsBeyondList;
  if (unreadOutsideRecent !== undefined) {
    for (const [id, mark] of Object.entries(reads)) {
      if (!currentIDs.has(id)) unreadOutsideRecent += Number(mark.originalRead) - Number(mark.read);
    }
  }
  return {
    ...dashboard,
    notifications: dashboard.notifications.map((item) => {
      const mark = reads[item.id];
      return mark ? { ...item, readAt: mark.read ? item.readAt ?? 'visit' : null } : item;
    }),
    ...(unreadOutsideRecent === undefined ? {} : { unreadNotificationsBeyondList: Math.max(0, unreadOutsideRecent) }),
  };
}

// Lives in AppProvider so Home route and dashboard remounts cannot erase a
// visitor's read marks. This state is only presentation, and nothing in it is
// sent: Home and Messages read marks (dismissed, which My chapter's briefing
// Mark read shares), Activity read marks (notificationReads), the practice actions a visitor tried in this visit
// (practised: the rights steward request and Mark complete), and the
// practice answers a visitor gave (choices: an event RSVP, an event check-in
// time), each the latest answer for its key.
export function useSharedDemoVisit(mode: AppMode, userID: string | undefined, sampleHat: HatKey | null) {
  const [visit, setVisit] = useState<Visit | null>(null);
  // A challenge or an unavailable assurance check can pause the same visit.
  const awaitingAuthentication = mode === 'booting' || mode === 'mfaRequired';
  let current = visit;
  if (mode === 'authenticated' && userID && sampleHat) {
    if (visit?.owner.userID !== userID || visit.owner.hat !== sampleHat) {
      current = { owner: { userID, hat: sampleHat }, dismissed: [], practised: [], choices: {}, notificationReads: {}, archivedMessages: {}, messages: new Map() };
    }
  } else if (!awaitingAuthentication || visit?.owner.userID !== userID) {
    current = null;
  }
  if (current !== visit) setVisit(current);

  return useMemo(() => {
    if (!current) return null;
    const { owner, dismissed, practised, choices, notificationReads, archivedMessages, messages } = current;
    const mark = (list: 'dismissed' | 'practised', key: string) => {
      setVisit((latest) => {
        // An old press cannot carry a mark into another visit, even when
        // the same person signs in again.
        if (latest?.owner !== owner || latest[list].includes(key)) return latest;
        return { ...latest, [list]: [...latest[list], key] };
      });
    };
    return {
      key: JSON.stringify([owner.userID, owner.hat]),
      dismissed,
      practised,
      choices,
      notificationReads,
      archivedMessages,
      messages,
      setMessageArchived(messageID: string, state: 'archived' | 'restored') {
        setVisit((latest) => {
          if (latest?.owner !== owner || latest.archivedMessages[messageID] === state) return latest;
          return { ...latest, archivedMessages: { ...latest.archivedMessages, [messageID]: state } };
        });
      },
      writeMessage(target: string, body: string) {
        const text = body.trim();
        if (!text) return;
        setVisit((latest) => {
          if (latest?.owner !== owner) return latest;
          const rows = latest.messages.get(target) ?? [];
          const next = new Map(latest.messages);
          next.set(target, [...rows, { sequence: rows.length, body: text }]);
          return { ...latest, messages: next };
        });
      },
      dismiss(key: string) { mark('dismissed', key); },
      practise(key: string) { mark('practised', key); },
      choose(key: string, value: string) {
        setVisit((latest) => {
          if (latest?.owner !== owner || latest.choices[key] === value) return latest;
          return { ...latest, choices: { ...latest.choices, [key]: value } };
        });
      },
      setNotificationRead(notificationID: string, read: boolean, previouslyRead: boolean) {
        setVisit((latest) => {
          if (latest?.owner !== owner) return latest;
          const mark = latest.notificationReads[notificationID];
          if (mark?.read === read) return latest;
          // Keep the stored state from the first action. Later toggles only
          // change the visitor's read mark.
          const originalRead = mark?.originalRead ?? previouslyRead;
          return { ...latest, notificationReads: { ...latest.notificationReads, [notificationID]: { read, originalRead } } };
        });
      },
    };
  }, [current]);
}
