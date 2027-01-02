import { useLocalSearchParams, useRouter } from 'expo-router';

import { SystemBButtons } from '../../src/theme/buttonSystem';
import { FeatureScreen } from '../../src/features/FeatureScreen';
import { PinnedHeaderScreen } from '../../src/components/PinnedHeader';
import { Screen, StateMessage } from '../../src/components/ui';
import { featureTitle, isFeatureKey, isSystemBAreaFeatureKey } from '../../src/lib/featureCatalog';
import { nativeChapterText } from '../../src/lib/nativeUiCopy';
import { ChapterTasksRoute } from '../../src/features/ChapterTaskTools';
import { useApp } from '../../src/state/AppProvider';
import { TaskDocumentHandoffProvider } from '../../src/features/TaskDocumentHandoffProvider';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { useMemberNavigationLabels } from '../../src/services/memberSwitches';

export default function FeatureRoute() {
  const { catalogLabel, language, t } = useNativeUi();
  const { previewHat, mode } = useApp();
  const router = useRouter();
  const { key, source, view, add, chapter, visit } = useLocalSearchParams<{ key?: string; source?: string; view?: string; add?: string; chapter?: string; visit?: string }>();
  const { chapterTerm, chaptersTerm, casesLabel, rightsLabel } = useMemberNavigationLabels({
    chapter: key === 'chapter' || ((key === 'chapter-notices' || key === 'admin' || key === 'chapters' || key === 'voting' || key === 'chapter-health' || key === 'vp') && language === 'en'),
    cases: key === 'cases' && language === 'en',
    rights: key === 'rights' && language === 'en',
  });
  if (!key || !isFeatureKey(key)) {
    const title = t('That workspace is not in this app');
    return (
      <PinnedHeaderScreen screenName={title} language={language}>
        <Screen>
          <StateMessage fitWords title={title} body={t('Union Ground only opens destinations that exist in the product.')} />
        </Screen>
      </PinnedHeaderScreen>
    );
  }
  // #13579 area 3: Chapter tasks is no longer a screen. Its tasks are My
  // work's Chapter view; its saved filters and Archived open here from the
  // Display sheet (ChapterTaskTools).
  if (key === 'tasks') return <ChapterTasksRoute source={source} view={view} />;
  const chaptersLabel = key === 'chapters' || key === 'chapter-health' ? chaptersTerm : undefined;
  const content = (
    <PinnedHeaderScreen screenName={casesLabel ?? rightsLabel ?? nativeChapterText(
      key === 'vp' && source === 'chapter-history'
        ? t('Campaign history')
        : key === 'advisor' && source === 'chapter'
          ? t('Campaign of your organization')
          : catalogLabel(featureTitle(key)), chapterTerm, language, chaptersLabel)} language={language}>
      <FeatureScreen
        key={`${previewHat ?? 'none'}:${key}:${source ?? 'index'}:${chapter ?? ''}:${visit ?? ''}`}
        featureKey={key}
        sourceID={source}
        chapterID={chapter}
        visitID={visit}
        chapterLabel={chapterTerm}
        chaptersLabel={chaptersLabel}
        casesLabel={casesLabel}
        rightsLabel={rightsLabel}
        openCaseRequested={add === 'case'}
        onOpenCaseRequested={() => router.setParams({ add: undefined })}
      />
    </PinnedHeaderScreen>
  );
  // Record #13874: System B on the buttons of the areas' functions (featureCatalog).
  return <SystemBButtons enabled={isSystemBAreaFeatureKey(key)}>{content}</SystemBButtons>;
}
