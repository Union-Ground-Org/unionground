import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';
import { View } from 'react-native';
import { Body, Button, Card, Heading } from '../components/ui';
import { formatBallotClosingTime } from '../lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../lib/useSessionViewerTimeZone';
import { useBusinessWriter } from '../lib/useBusinessWriter';
import { AppCoverContext } from '../lib/appCover';
import { isDemoPractice, PRACTICE_ONLY } from '../lib/demoPracticeAnswer';
import { NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useRequestGeneration } from '../lib/useRequestGeneration';
import { useNativeUi } from '../lib/useNativeUi';
import { loadArchivedCampaignDrafts, restoreCampaignDraft, type ArchivedCampaignDraft } from '../services/campaignRegistry';

// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): a ballot
// or pulse draft that staff archive waits here with its options. Restore puts
// it back in the campaign list as a draft; nothing is published or sent. The
// list is read only when the person opens it. Ledger 1162: the parent mounts
// it once per person and workspace (its key), bumps refreshKey after a draft
// is archived so an open list reads again, and the card says when older
// archived drafts are past the newest 50.
export function ArchivedCampaignDraftsCard({ onRestored, refreshKey = 0 }: { onRestored: () => unknown; refreshKey?: number }) {
  const { t, language } = useNativeUi();
  const { viewerZone } = useSessionViewerTimeZone();
  const writer = useBusinessWriter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ArchivedCampaignDraft[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<{ text: string; isCurrent: () => boolean; practice?: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const openRef = useRef(false);
  const deferred = useContext(NoticeAnnouncementsDeferred);
  const covered = useContext(AppCoverContext) !== 'none' || deferred;
  const navigation = useContext(NavigationContext);
  const listening = useRequestGeneration(null);
  const pending = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    function silence() {
      listening.invalidate();
      pending.current?.();
    }
    const off = navigation?.addListener('blur', silence);
    return () => { off?.(); silence(); };
  }, [covered, language, listening, navigation]);
  // A failed restore also reloads. Speak only the final visible error.
  const heard = useRef<typeof error>(null);
  const announce = useAccessibilityAnnouncementQueue('archived-drafts');
  useEffect(() => {
    if (open && !covered && !busyKey && error && !error.practice && error !== heard.current && error.isCurrent() && (!navigation || navigation.isFocused())) {
      pending.current = announce(error.text, () => { heard.current = error; });
      return pending.current;
    }
  }, [announce, busyKey, covered, error, navigation, open]);

  // keepShown: the read after a successful restore. If it fails, the list
  // already shown (less the restored draft) stays, with no load error beside
  // "Draft restored"; the next open or Try again reads it (#12652).
  const load = useCallback(async ({ keepShown = false }: { keepShown?: boolean } = {}) => {
    const { isCurrent } = listening.capture();
    setError(null);
    try {
      const page = await loadArchivedCampaignDrafts();
      setItems(page.items);
      setMore(page.more);
      return true;
    } catch {
      if (keepShown) return false;
      setItems(null);
      setMore(false);
      setError({ isCurrent, text: t('Archived drafts didn’t load. Check your connection and try again.') });
      return false;
    }
  }, [listening, t]);

  // Only a new refreshKey reads again; a new load (its translator) does not.
  const seenRefresh = useRef(refreshKey);
  useEffect(() => {
    if (seenRefresh.current === refreshKey) return;
    seenRefresh.current = refreshKey;
    if (openRef.current) void load();
  }, [refreshKey, load]);

  function toggle() {
    const next = !open;
    openRef.current = next;
    setOpen(next);
    setNotice(null);
    if (next) void load();
    else listening.invalidate();
  }

  async function restore(item: ArchivedCampaignDraft) {
    if (busyRef.current) return;
    const { isCurrent } = listening.capture();
    busyRef.current = true;
    setBusyKey(`${item.kind}-${item.id}`);
    setNotice(null);
    try {
      await restoreCampaignDraft(writer, item);
      const left = (items ?? []).filter(row => row.id !== item.id || row.kind !== item.kind).length;
      setItems(current => (current ?? []).filter(row => row.id !== item.id || row.kind !== item.kind));
      setNotice(t('Draft restored. It is back in the list as a draft.'));
      // Ledger 1168: keep the shown list on a failed re-read only while it
      // still shows a draft; an emptied list says it didn't load, with Try again.
      if (more) await load({ keepShown: left > 0 });
      await onRestored();
    } catch (cause) {
      const refreshed = await load();
      if (isDemoPractice(cause)) {
        setError({ isCurrent, practice: true, text: t(PRACTICE_ONLY) });
      } else {
        // Only the first sentence of the localized restore message is certain
        // if the follow-up read failed. Give the retry instruction with it.
        const restoreError = t('That draft couldn’t be restored. It may already be back, or you may no longer manage it. The list is refreshed.');
        const text = refreshed ? restoreError : restoreError.replace(/\. .+$/u, '.') + ' '
          + t('Archived drafts didn’t load. Check your connection and try again.');
        setError({ isCurrent, text });
      }
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  }

  const title = (item: ArchivedCampaignDraft) => (language === 'es' && item.titleEs ? item.titleEs : item.title);
  return (
    <Card>
      <Heading level={3}>{t('Archived drafts')}</Heading>
      <Body muted>{t('Drafts you archive wait here with their options. Restoring one puts it back in the list as a draft. Nothing is published or sent.')}</Body>
      <Button label={t(open ? 'Hide archived drafts' : 'Show archived drafts')} variant="secondary" onPress={toggle} />
      {open && error ? (
        <View accessibilityRole="alert">
          <Body>{error.text}</Body>
          <Button label={t('Try again')} variant="secondary" onPress={() => { void load(); }} />
        </View>
      ) : null}
      {open && notice ? <View accessibilityLiveRegion="polite"><Body>{notice}</Body></View> : null}
      {open && !error && items === null ? <Body muted>{t('Loading archived drafts.')}</Body> : null}
      {open && items?.length === 0 && !notice && !more ? <Body muted>{t('No archived drafts.')}</Body> : null}
      {open ? items?.map(item => {
        const key = `${item.kind}-${item.id}`;
        const when = formatBallotClosingTime(item.archivedAt, language, viewerZone);
        return (
          <View key={key}>
            <Body>{`${title(item)} · ${t(item.kind === 'ballot' ? 'Vote' : 'Pulse')}`}</Body>
            <Body muted>{[
              when ? t('Archived {when}', { when }) : null,
              t(item.optionCount === 1 ? '{count} option' : '{count} options', { count: item.optionCount }),
            ].filter(Boolean).join(' · ')}</Body>
            <Button label={t(busyKey === key ? 'Restoring…' : 'Restore as draft')} accessibilityLabel={t('Restore draft {title}', { title: title(item) })}
              variant="secondary" busy={busyKey === key} onPress={() => { void restore(item); }} />
          </View>
        );
      }) : null}
      {open && more && (items?.length ?? 0) > 0 ? <Body muted>{t('Showing the {count} most recently archived drafts. Restore some to see older ones.', { count: items?.length ?? 0 })}</Body> : null}
    </Card>
  );
}
