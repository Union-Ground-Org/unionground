import * as SecureStore from 'expo-secure-store';

import { normalizeMessageLayout, type MessageLayout } from '../lib/messageWorkflow';

// #13571: the person's Messages layout, Sections or Newest first, kept per
// account on this phone. It keeps the old workflow key, so a workflow stored
// before the three workflows were retired reads as Sections; the retired
// first-visit sheet's marker is deleted when the layout is read.
const layoutKey = 'org.unionground.app.messaging-workflow-v1';
const retiredOnboardingKey = 'org.unionground.app.messaging-workflow-onboarded-v1';
type PreferenceChannel = { listeners: Set<(layout: MessageLayout, request: number) => void>; writeTail: Promise<unknown>; requested: number };
const channels = new Map<string, PreferenceChannel>();

function accountChannel(userID?: string): PreferenceChannel {
  const key = userID ?? '';
  let channel = channels.get(key);
  if (!channel) {
    channel = { listeners: new Set(), writeTail: Promise.resolve(), requested: 0 };
    channels.set(key, channel);
  }
  return channel;
}

// Encode every character, rather than stripping it, so distinct ids cannot collide.
function accountKey(base: string, userID?: string): string {
  return userID === undefined ? base : `${base}.${Array.from(userID, (char) => char.codePointAt(0)!.toString(16)).join('-')}`;
}

// Each update is numbered when it is requested, the order the person made it.
// Writes run in that order; subscribers receive the number so a screen can
// tell an older write from its own newer choice.
export function latestMessageLayoutRequest(userID?: string): number {
  return accountChannel(userID).requested;
}

export function subscribeMessageLayoutPreference(listener: (layout: MessageLayout, request: number) => void, userID?: string): () => void {
  const { listeners } = accountChannel(userID);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function readMessageLayoutPreference(userID?: string): Promise<MessageLayout> {
  void SecureStore.deleteItemAsync(accountKey(retiredOnboardingKey, userID))
    .catch(() => undefined); // swallow-ok: nothing reads the retired marker; it is only tidied away
  return normalizeMessageLayout(await SecureStore.getItemAsync(accountKey(layoutKey, userID)));
}

/** Rejects when the phone could not store the choice; the screen then goes back to the old layout and says why. */
export function saveMessageLayoutPreference(layout: MessageLayout, userID?: string): Promise<MessageLayout> {
  const value = normalizeMessageLayout(layout);
  const channel = accountChannel(userID);
  const request = ++channel.requested;
  const run = channel.writeTail.then(async () => {
    await SecureStore.setItemAsync(accountKey(layoutKey, userID), value);
    channel.listeners.forEach((listener) => listener(value, request));
    return value;
  });
  channel.writeTail = run.catch(() => undefined);
  return run;
}
