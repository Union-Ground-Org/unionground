import { useRef, useSyncExternalStore } from 'react';
import { resumeDraftReadsFailed, subscribeResumeDrafts, type ResumeDraftReadFailure } from '../lib/resumeDraftHolder';
import type { SavedWorkFailure } from '../lib/retainedDraft';
import { View } from 'react-native';
import type { NativeUiText } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { useApp } from '../state/AppProvider';
import { spacing } from '../theme/tokens';
import { Body, Button, Notice } from './ui';

// What stands in a form's place while its held work is kept back: its loading
// line, if it has one, and after a failed or refused session read the reason
// with Try again, because no further read is under way then.
export function SavedWorkWaiting({ failure, line = null }: { failure: SavedWorkFailure; line?: string | null }) {
  if (failure) return <SavedWorkCheckFailed refused={failure === 'refused'} />;
  return line === null ? null : <Body muted>{line}</Body>;
}

// #9459 M1-21: said beside a form whose held work a failed session read keeps
// concealed. refresh() re-reads the workspace, memberships and staff roles.
export function SavedWorkCheckFailed({ fitWords = false, retryLabel, refused = false }: { fitWords?: boolean; retryLabel?: string; refused?: boolean } = {}) {
  const { t } = useNativeUi();
  const { refresh, refreshing } = useApp();
  // The connection is named only when the read got no reply (#9482 pre-final).
  const noAnswer = useSyncExternalStore(subscribeResumeDrafts, resumeDraftReadsFailed, (): ResumeDraftReadFailure => false) === 'no-answer';
  // One refresh at a time, even for a second press before the busy state draws (#9482).
  const inFlight = useRef(false);
  const retry = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    void refresh('user-refresh').finally(() => { inFlight.current = false; });
  };
  return (
    <View style={{ flex: 1, gap: spacing.sm }}>
      {/* Notice queues the iPhone announcement and is a polite live region (ledger 725). */}
      <Notice fitWords={fitWords}>{refused ? t('These items could not be loaded. Retry to check your current access.') : noAnswer ? t('Your saved work could not be checked. Check your connection and try again.') : t('Your saved work could not be checked. Try again.')}</Notice>
      <Button label={retryLabel ?? t('Try again')} variant="secondary" disabled={refreshing} busy={refreshing} onPress={retry} />
    </View>
  );
}

// #16389 follow-up: kept words look like saved ones when the person comes back.
// One line under the field says that they are not saved, or not sent, yet; the
// field's own hint says it to a screen reader. `false`: nothing is waiting, or
// the outcome of a send is not known, which its own message says.
export type KeptWords = false | 'save' | 'send';
const keptWordsText = (t: NativeUiText, kept: Exclude<KeptWords, false>): string => (kept === 'send' ? t('Your unsent words') : t('Not saved yet.'));
export function keptWordsHint(t: NativeUiText, kept: KeptWords, hint?: string): string | undefined {
  // What the field needs comes first.
  return kept ? [hint, keptWordsText(t, kept)].filter(Boolean).join(' ') : hint;
}
export function KeptWordsLine({ kept }: { kept: KeptWords }) {
  const { t } = useNativeUi();
  return kept ? <View accessibilityLiveRegion="polite"><Body fitWords>{keptWordsText(t, kept)}</Body></View> : null;
}
