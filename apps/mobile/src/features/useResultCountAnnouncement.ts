import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { useOutcomeAnnouncement } from '../lib/outcomeAnnouncement';

// A list's result count is spoken only after the member's own filter or search
// change, never when a background refresh moves the count (a task-discussion or
// conversation poll), A11Y-UG-FOCUS-AND-ACCESSIBLE-NAME-GAPS-FROM-REVIEWS-20261117.
// `searchKey` names what the member chose (filter and query); `message` is the
// count's text. iOS hears one announcement once the member has paused for
// 450 ms, with the count at that moment. Android reads the count through its
// live region, so the returned value is the region's politeness: polite only
// while the member's change is settling, none afterwards, which keeps a later
// refresh silent there too.
//
// Every key change is a member request, numbered, so typing and then clearing
// back to the settled query within 450 ms (A -> B -> A) still announces.
// The number is kept from render to render the way React
// keeps derived state ("storing information from previous renders").
//
// `spoken` is for a line that holds a name: it is said instead, to VoiceOver and
// TalkBack alike, and the line is then never a live region. It goes the way of
// every notice (outcomeAnnouncement.ts): not behind the lock or another page, and
// once for each change of the member's, with the count of the moment it is said.
export function useResultCountAnnouncement(searchKey: string, message: string, spoken?: string): 'polite' | 'none' {
  const [observed, setObserved] = useState({ key: searchKey, request: 0 });
  const [settledRequest, setSettledRequest] = useState(0);
  let request = observed.request;
  if (observed.key !== searchKey) {
    request += 1;
    setObserved({ key: searchKey, request });
  }
  const pending = request !== settledRequest;
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setTimeout(() => {
      if (spoken === undefined && Platform.OS === 'ios') void AccessibilityInfo.announceForAccessibility(message);
      setSettledRequest(request);
    }, 450);
    return () => clearTimeout(timer);
  }, [message, spoken, pending, request]);
  useOutcomeAnnouncement(!pending && settledRequest > 0 && spoken ? spoken : null, `count:${settledRequest}`);
  return pending && spoken === undefined ? 'polite' : 'none';
}
