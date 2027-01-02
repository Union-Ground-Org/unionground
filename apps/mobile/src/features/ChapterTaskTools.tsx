// What is left of the retired Chapter tasks screen (record #13579 area 3). The
// chapter's tasks are My work's Chapter view now, in the same rows. Nothing the
// screen kept is lost: its text filter with saved filters, and Archived with
// Restore, open from the Display sheet under Chapter, on the same
// /feature/tasks route:
//
//   /feature/tasks                 -> My work, Chapter
//   /feature/tasks?source=<id>     -> the task's own screen (/task/<id>, #13580)
//   /feature/tasks?view=filters    -> Saved filters (the filter in force on My work)
//   /feature/tasks?view=archived   -> Archived tasks, with Restore
//
// New task is the tab bar's Add on My work (standards 3.5).
import { Redirect, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useScreenKeyboardRevealBlocks } from '../components/keyboardRevealBlocks';
import { PinnedHeaderScreen } from '../components/PinnedHeader';
import { TextInput } from '../components/Text';
import { Body, Screen, StateMessage } from '../components/ui';
import { useChapterTaskTools } from '../lib/chapterTaskAccess';
import { chapterTasksHref, useMyWorkFilters } from '../lib/myWorkFilters';
import { useNativeUi } from '../lib/useNativeUi';
import { workFilterScopeKey } from '../services/workFilterPresets';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { NativeTaskArchive } from './NativeTaskArchive';
import { WorkFilterButton, WorkFilterPresetsCard } from './WorkFilterPresetsCard';

export function ChapterTasksRoute({ source, view }: { source?: string; view?: string }) {
  if (!source && view === 'filters') return <ChapterTaskFiltersScreen />;
  if (!source && view === 'archived') return <ChapterTaskArchiveScreen />;
  if (!source && view === 'new') return <Redirect href={{ pathname: '/work', params: { add: 'task' } } as never} />;
  return <Redirect href={chapterTasksHref(source) as never} />;
}

// While the app is still settling the session (booting, or signed in with the
// dashboard not read yet), nobody's access is known: the page says it is
// loading rather than refusing (ledger 1700), and decides once settled.
function NotForThisRole({ title }: { title: string }) {
  const { t, language } = useNativeUi();
  const { mode, dashboard } = useApp();
  const settling = mode === 'booting' || (mode === 'authenticated' && !dashboard);
  return (
    <PinnedHeaderScreen screenName={title} language={language}>
      <Screen>
        {settling
          ? <StateMessage fitWords title={title} body={t('Loading campaign tasks')} />
          : <StateMessage fitWords title={title} body={t("Only staff who manage the campaign's tasks can open this.")} />}
      </Screen>
    </PinnedHeaderScreen>
  );
}

// The saved filters' store key: this account and chapter on this backend, as
// the Chapter tasks screen kept them, so nobody's saved filters are lost.
function useFilterScope(canKeepFilters: boolean): string | null {
  const { session, organizationID, chapterMemberships } = useApp();
  const membership = chapterMemberships.find((entry) => entry.selected);
  if (!canKeepFilters || !session || !organizationID || !membership?.chapterID) return null;
  // Expo configuration is read only on this page, as the screen did.
  const { mobileConfig } = require('../lib/config') as typeof import('../lib/config');
  return mobileConfig.supabaseUrl
    ? workFilterScopeKey({ backend: mobileConfig.supabaseUrl, account: session.user.id, organization: organizationID, chapter: membership.chapterID })
    : null;
}

function ChapterTaskFiltersScreen() {
  const { t, language } = useNativeUi();
  const { session } = useApp();
  const { canKeepFilters } = useChapterTaskTools();
  const filterScope = useFilterScope(canKeepFilters);
  const title = t('Saved filters');
  if (!filterScope) return <NotForThisRole title={title} />;
  return (
    <PinnedHeaderScreen screenName={title} language={language}>
      <ChapterTaskFilters key={filterScope} scope={filterScope} person={session?.user.id ?? null} />
    </PinnedHeaderScreen>
  );
}

function ChapterTaskFilters({ scope, person }: { scope: string; person: string | null }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const [filters, setFilters] = useMyWorkFilters(person);
  // A filter applies to the Chapter view, so choosing one shows that view.
  const setQuery = (query: string) => setFilters({ scope: 'chapter', query });
  const reveal = useScreenKeyboardRevealBlocks();
  const filterReveal = reveal.block('filter');
  return (
    <Screen>
      {reveal.relay}
      {/* The filter lifts Reset filter with it above the keyboard (#11056). */}
      <View {...filterReveal.block} style={styles.inline}>
        <TextInput {...filterReveal.field} testID="chapter-task-filter" accessibilityLabel={t('Filter tasks')} value={filters.query} onChangeText={setQuery}
          placeholder={t('Filter tasks')} placeholderTextColor={theme.quietForeground} keyboardAppearance={theme.appearance}
          style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]} />
        <WorkFilterButton label={t('Reset filter')} onPress={() => setQuery('')} />
      </View>
      <WorkFilterPresetsCard scope={scope} query={filters.query} onQuery={setQuery} />
      {/* Says where the filter works, and closes the page: the function sweep
          reads it as proof the saved-filter card above was drawn whole. */}
      <Body muted>{t('This filter applies to the Campaign list on My work.')}</Body>
    </Screen>
  );
}

function ChapterTaskArchiveScreen() {
  const { t, language } = useNativeUi();
  const router = useRouter();
  const { session, dashboard } = useApp();
  const { canArchive } = useChapterTaskTools();
  const [filters, setFilters] = useMyWorkFilters(session?.user.id ?? null);
  const title = t('Archived tasks');
  if (!canArchive) return <NotForThisRole title={title} />;
  return (
    <PinnedHeaderScreen screenName={title} language={language}>
      <Screen>
        <NativeTaskArchive
          key={`${session?.user.id}:${dashboard?.member.chapterID}`}
          onClose={() => router.back()}
          onRestored={() => setFilters({ revision: filters.revision + 1 })}
        />
      </Screen>
    </PinnedHeaderScreen>
  );
}

const styles = StyleSheet.create({
  inline: { gap: spacing.sm },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, fontSize: 16, lineHeight: 22 },
});
