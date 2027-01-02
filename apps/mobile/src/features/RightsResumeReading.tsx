// REQ-UG-RIGHTS-RESUME-READING-20261029: the rights reader's one
// personal "Save my place" bookmark, kept in the device's secure storage
// under the current backend, account, organization and chapter. The rules
// (what is stored, how a resume resolves) live in lib/rightsResumeReading.
import * as SecureStore from 'expo-secure-store';
import { requestWordsCopy, type CopyRequest } from '../lib/clipboardRequest';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useIsFocused } from 'expo-router';
import { Pressable, StyleSheet, View, type ScrollView } from 'react-native';
import { Text } from '../components/Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePinnedHeaderChrome } from '../components/PinnedHeader';
import { Body, Button, Card, Heading, Notice, StepMark } from '../components/ui';
import { contentStartInset } from '../lib/chrome';
import { mobileConfig } from '../lib/config';
import { useNativeUi } from '../lib/useNativeUi';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useBusinessRequestOwner } from '../lib/useBusinessWriter';
import { rightsCategoryLabel } from '../lib/rightsLessonLanguage';
import {
  createRightsBookmarkStore,
  rightsReadingSections,
  rightsResumeStoreKey,
  type RightsBookmark,
  type RightsReadingLesson,
  type RightsReadingScope,
} from '../lib/rightsResumeReading';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';

import { typeface } from '../theme/typeface';
export const rightsBookmarks = createRightsBookmarkStore({
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
});

export function useRightsReadingScope(): RightsReadingScope | null {
  const { mode, session, organizationID, chapterMemberships, sessionRestricted } = useApp();
  const membership = chapterMemberships.find((entry) => entry.selected);
  const userID = session?.user.id;
  const chapterID = membership?.organizationID === organizationID ? membership?.chapterID : null;
  const backend = mobileConfig.supabaseUrl;
  return useMemo(() => mode === 'authenticated' && !sessionRestricted && backend && userID && organizationID && chapterID
    ? { backend, userID, organizationID, chapterID } : null,
  [mode, sessionRestricted, backend, userID, organizationID, chapterID]);
}

/** The bookmark for exactly this scope; a value read under another scope is never returned. */
export function useRightsBookmark(scope: RightsReadingScope | null) {
  const key = rightsResumeStoreKey(scope);
  const keyRef = useRef(key);
  keyRef.current = key;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [state, setState] = useState<{ key: string | null; bookmark: RightsBookmark | null; readFailed: boolean }>({ key: null, bookmark: null, readFailed: false });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setState({ key, bookmark: null, readFailed: false });
    if (!key) return undefined;
    void rightsBookmarks.read(scopeRef.current)
      .then((bookmark) => { if (current) setState({ key, bookmark, readFailed: false }); })
      .catch(() => { if (current) setState({ key, bookmark: null, readFailed: true }); });
    return () => { current = false; };
  }, [key, reload]);
  const save = useCallback(async (bookmark: RightsBookmark) => {
    const captured = keyRef.current;
    await rightsBookmarks.save(scopeRef.current, bookmark);
    if (keyRef.current === captured) setState({ key: captured, bookmark, readFailed: false });
  }, []);
  const clear = useCallback(async () => {
    const captured = keyRef.current;
    await rightsBookmarks.clear(scopeRef.current);
    if (keyRef.current === captured) setState({ key: captured, bookmark: null, readFailed: false });
  }, []);
  const refresh = useCallback(() => setReload((value) => value + 1), []);
  return {
    available: key !== null,
    bookmark: state.key === key ? state.bookmark : null,
    readFailed: state.key === key && state.readFailed,
    save,
    clear,
    refresh,
  };
}

export function ContinueReadingCard({ title, busy, onContinue, onClear }: {
  title: string | null;
  busy: boolean;
  onContinue: () => void;
  onClear: () => void;
}) {
  // The lesson title is chapter-published and stays as written.
  const { t } = useNativeUi();
  return (
    <Card>
      <Heading level={2}>{t('Continue reading')}</Heading>
      <Body muted>{title ? t('Your saved place in {title}.', { title }) : t('Your saved place in a rights lesson.')}</Body>
      <View style={styles.actions}>
        <Button label={t('Continue reading')} busy={busy} disabled={busy} onPress={onContinue} />
        <Button label={t('Clear saved place')} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={onClear} />
      </View>
    </Card>
  );
}

type ReaderLesson = RightsReadingLesson & { label: string; completedSteps: number[] };

function SayThisWords({ words, identity, section }: { words: string; identity: string; section: number }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const focused = useIsFocused();
  const active = useRef(true);
  const current = useRef({ words, focused });
  current.current = { words, focused };
  const [result, setResult] = useState<CopyRequest | null>(null);
  const announce = useAccessibilityAnnouncementQueue(JSON.stringify(['rights-copy', identity, focused]));
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { if (!focused) setResult(null); }, [focused]);
  function copy() {
    if (!active.current || !current.current.focused || current.current.words !== words) return;
    const requested = requestWordsCopy(words);
    setResult(requested);
    announce(t(requested.ok ? 'Copy requested. Paste to check the words.' : "Copy isn't available on this build."));
  }
  return <View style={[styles.script, { borderLeftColor: theme.primary }]}>
    <Text style={[styles.eyebrow, { color: theme.primary }]}>{t('Say this').toLocaleUpperCase()}</Text>
    <Body>{words}</Body>
    <Button testID={`rights-copy-words-${section}`} label={t('Copy')} accessibilityLabel={t('Copy the words in section {number}', { number: section })}
      variant="secondary" disabled={!focused || result?.ok === false}
      disabledReason={!focused ? t('Return to this guide to copy the words.') : result?.ok === false ? t("Copy isn't available on this build.") : undefined} onPress={copy} />
    {focused && result?.ok === true ? <Body muted>{t('Copy requested. Paste to check the words.')}</Body> : null}
    {focused && result?.ok === false ? <Notice>{t("Copy isn't available on this build.")}</Notice> : null}
  </View>;
}

/**
 * The lesson starts at the top of SectionBeside in both layouts: the
 * lesson switcher is either beside it or absent. The title above the
 * pair and the saved section can lay out in either order on a resize.
 */
export function RightsReadingSections({ lesson, readerTop, scrollRef, scrollAnchor, savedAnchor, failedAnchor, saving, onSave, progressBusy, onToggleStep }: {
  lesson: ReaderLesson;
  readerTop: number | null;
  scrollRef: RefObject<ScrollView | null>;
  scrollAnchor: string | null;
  savedAnchor: string | null;
  /** Storage failure is shown at the section the member tried to save. */
  failedAnchor: string | null;
  saving: boolean;
  onSave: (anchor: string) => void;
  progressBusy: boolean;
  onToggleStep: (index: number) => void;
}) {
  const theme = useTheme();
  const { t, language } = useNativeUi();
  const owner = useBusinessRequestOwner();
  const { sampleHat } = useApp();
  const insets = useSafeAreaInsets();
  const pinned = usePinnedHeaderChrome();
  const topInset = pinned?.contentInset ?? contentStartInset(insets.top);
  const [target, setTarget] = useState<{ anchor: string; y: number } | null>(null);
  useLayoutEffect(() => {
    if (readerTop === null || !target || target.anchor !== scrollAnchor) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, readerTop + target.y - topInset), animated: false });
  }, [readerTop, scrollAnchor, scrollRef, target, topInset]);
  const sections = rightsReadingSections(lesson);
  return <>
    {sections.map((section, index) => (
      <View
        key={section.anchor}
        style={styles.section}
        onLayout={(event) => {
          if (section.anchor !== scrollAnchor) return;
          setTarget({ anchor: section.anchor, y: event.nativeEvent.layout.y });
        }}
      >
        <Card>
          {section.kind === 'steps'
            ? <>
              <Text style={[styles.eyebrow, { color: theme.primary }]}>{t(lesson.steps.length === 1 ? '{label} · {done}/{total} STEP' : '{label} · {done}/{total} STEPS', { label: rightsCategoryLabel(lesson.label, language).toLocaleUpperCase(), done: lesson.completedSteps.length, total: lesson.steps.length })}</Text>
              {lesson.steps.map((step, index) => {
                const done = lesson.completedSteps.includes(index);
                return <Pressable key={`${index}:${step}`} testID={`rights-step-${index + 1}`} accessibilityRole="checkbox"
                  accessibilityLabel={done ? `${t('Done')}: ${step}` : step}
                  accessibilityState={{ checked: done, disabled: progressBusy, busy: progressBusy }} disabled={progressBusy}
                  onPress={() => onToggleStep(index)} style={({ pressed }) => [styles.step, pressed ? { backgroundColor: theme.muted } : null]}>
                  <StepMark done={done} />
                  <Body style={styles.stepText}>{step}</Body>
                </Pressable>;
              })}
              {progressBusy ? <Body muted>{t('Saving…')}</Body> : null}
            </>
            : <SayThisWords key={JSON.stringify([owner.person, owner.workspace, sampleHat, language, lesson.id, section.anchor])}
              identity={JSON.stringify([owner.person, owner.workspace, sampleHat, language, lesson.id, section.anchor])} words={section.text[0] ?? ''} section={index + 1} />}
          {savedAnchor === section.anchor ? <Body muted>{t('Your saved place is here.')}</Body> : null}
        </Card>
        {/* Tooling ledger 992: each section's button names its own place for
            screen readers; the visible label stays short. */}
        <Button
          testID={`rights-save-place-section-${index + 1}`}
          label={t('Save my place')}
          accessibilityLabel={section.kind === 'steps'
            ? t('Save my place at the steps')
            : t('Save my place at section {number} of {total}', { number: index + 1, total: sections.length })}
          variant="secondary"
          busy={saving}
          disabled={saving}
          onPress={() => onSave(section.anchor)}
        />
        {failedAnchor === section.anchor ? <Notice>{t('Your place could not be saved on this device. Try again.')}</Notice> : null}
      </View>
    ))}
  </>;
}

const styles = StyleSheet.create({
  actions: { gap: spacing.sm },
  section: { gap: spacing.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: minimumTouchTarget },
  stepText: { flex: 1 },
  script: { borderLeftWidth: 3, paddingLeft: spacing.md, gap: spacing.xs },
  eyebrow: { fontSize: 12, lineHeight: 17, ...typeface.controlStrong, letterSpacing: 0.5 },
});
