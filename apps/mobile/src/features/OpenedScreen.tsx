import { Ionicons } from '@expo/vector-icons';
import { useIsFocused, usePathname, useRouter } from 'expo-router';
import { lazy, Suspense, useCallback, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { TaskCreated } from '../components/TaskQuickAddSheet';
import { AndroidTabRail, SideTabList } from '../components/AndroidTabRail';
import type { AndroidTab } from '../components/AndroidTabCapsule';
import { PersonalReminderSheet } from '../components/PersonalReminderSheet';
import { PlusChooser } from '../components/PlusChooser';
import { ScheduleMeetingSheet } from '../components/ScheduleMeetingSheet';
import { compassPageForPath } from '../lib/compassPages';
import { ANDROID_TAB_CAPSULE_BOTTOM_GAP } from '../lib/chromeGeometry';
import { EdgeReserve, OpenedEdgeContext, edgeControls, type OpenedControls, type OpenedEdge } from '../lib/openedEdge';
import { openMoreMenu, type MoreChoice } from '../lib/moreMenu';
import { phoneTabs, useTabUnread } from '../lib/phoneTabs';
import type { NativeUiText } from '../lib/nativeUiCopy';
import type { PlusChoiceKey } from '../lib/plusChooser';
import { protectedEdges, useReadingRegions } from '../lib/readingRegions';
import { singlePane } from '../lib/readingSpace';
import { ANDROID_RAIL_WIDTH, SIDE_TABS_BOTTOM, SIDE_TABS_TOP, edgeObstacles, sideColumnTop } from '../lib/sideTabTools';
import { announceTaskCreated } from '../lib/taskCreated';
import { useToolKeyboardTop } from '../lib/toolKeyboard';
import { useBusinessRequests } from '../lib/useBusinessWriter';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { usePlusChooser } from './usePlusChooser';

const TaskQuickAdd = lazy(() => import('../components/TaskQuickAddSheet').then((module) => ({ default: module.TaskQuickAdd })));
const MoreSheet = lazy(() => import('./OpenedMoreSheet'));

/** What an opened screen offers to add, in this order, and Ask Compass after them. */
const OPENED_ADD: readonly PlusChoiceKey[] = ['task', 'meeting', 'reminder', 'compass'];
const ADD_ICONS: Partial<Record<PlusChoiceKey, MoreChoice['icon']>> = { task: 'checkbox-outline', meeting: 'calendar-outline', reminder: 'alarm-outline', compass: 'compass-outline' };
/** In More the choices stand among other actions, so each says that it adds. */
const addLabel = (t: NativeUiText, key: PlusChoiceKey, fallback: string) => (
  key === 'task' ? t('New task') : key === 'meeting' ? t('Schedule a meeting') : key === 'reminder' ? t('Set reminder') : fallback
);
/** Five 48 pt tabs with their gaps and padding, and the gap above them (AndroidTabRail). */
const ANDROID_TABS_BLOCK = 4 * minimumTouchTarget + 3 * spacing.xs + 2 * spacing.xs + spacing.sm;

/**
 * Around a conversation, channel, task or case (src/features/detailLayout.tsx):
 * the four tabs stay on the side edge with Add, More and Back above them, and
 * on an ordinary phone the add choices go to the screen's More. The header
 * (PinnedHeader) says what it has and draws whatever the edge does not hold.
 */
export function OpenedScreen({ tab, openedFrom, children }: PropsWithChildren<{
  /** The tab this kind of screen belongs to. */
  tab: 'messages' | 'work';
  /** The tab it was opened from, when one is under it. */
  openedFrom?: string;
}>) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const focused = useIsFocused();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const regions = useReadingRegions(window.width, window.height);
  const edge = regions?.verticalEdge ?? 0;
  const side = edge === 1 ? 'left' : 'right';
  const keyboardTop = useToolKeyboardTop(edge !== 0);
  const tabs = phoneTabs(t, useTabUnread());

  // Messages is not a tab here: its screens sit under Home.
  const under = tab === 'messages' ? 'home' : tab;
  const plus = usePlusChooser(under);
  const [taskAsked, setTaskAsked] = useState(false);
  const [taskMounted, setTaskMounted] = useState(false);
  const { choices: allChoices, choose: choosePlus } = plus;
  const choices = useMemo(() => OPENED_ADD.flatMap((key) => allChoices.filter((choice) => choice.key === key))
    .map((choice) => ({ ...choice, usual: false, subtitle: undefined })), [allChoices]);
  const choose = useCallback((key: PlusChoiceKey) => {
    if (key === 'task') { setTaskMounted(true); setTaskAsked(true); return; }
    // Compass names this screen (a case, a conversation), not the tab under it.
    if (key === 'compass') { router.push({ pathname: '/compass', params: { from: compassPageForPath(pathname)?.origin ?? tab } }); return; }
    choosePlus(key);
  }, [choosePlus, pathname, router, tab]);
  const add = useMemo<readonly MoreChoice[]>(() => choices.map((choice) => ({
    label: addLabel(t, choice.key, choice.label), icon: ADD_ICONS[choice.key], run: () => choose(choice.key),
  })), [choices, choose, t]);

  const [controls, setControls] = useState<OpenedControls | null>(null);
  const [menu, setMenu] = useState<readonly MoreChoice[] | null>(null);
  const showMenu = useCallback((next: readonly MoreChoice[]) => {
    // Android's dialog holds three buttons; a longer list opens in the shared sheet.
    if (Platform.OS === 'ios' || next.length <= 2) openMoreMenu(t, next);
    else setMenu(next);
  }, [t]);

  // A page above a fold across the window has its edge there too.
  const fold = regions?.divisions[0];
  const safe = protectedEdges(insets, regions);
  const pane = fold && fold.width >= fold.height ? singlePane({ ...window, ...safe, division: fold }) : safe;
  const paneTop = pane.top - safe.top;
  const paneHeight = window.height - paneTop - (pane.bottom - safe.bottom);
  const keyboard = keyboardTop - paneTop;
  const typing = keyboard < paneHeight;
  const wants = { add: choices.length > 0, more: controls?.more ?? false, back: Boolean(controls?.backLabel) };
  const needed = (Number(wants.add) + Number(wants.more)) * (minimumTouchTarget + spacing.xs) - spacing.xs;
  const android = Platform.OS === 'android';
  let showTabs = !typing;
  let end: number;
  let top: number;
  if (android) {
    end = Math.min(paneHeight - insets.bottom, keyboard) - ANDROID_TAB_CAPSULE_BOTTOM_GAP;
    top = insets.top + spacing.sm;
    showTabs &&= end - top >= ANDROID_TABS_BLOCK;
    if (showTabs) end -= ANDROID_TABS_BLOCK;
  } else {
    const obstacles = edgeObstacles(side, insets, window.width, regions?.occlusions);
    showTabs &&= paneHeight - SIDE_TABS_TOP >= sideColumnTop(0, 1, insets.top, obstacles, paneTop);
    end = showTabs ? paneHeight - SIDE_TABS_TOP - spacing.md : Math.min(paneHeight - insets.bottom, keyboard) - spacing.sm;
    top = sideColumnTop(end, needed, insets.top, obstacles, paneTop);
  }
  const held = edge && controls ? edgeControls(end - top, wants) : { tools: false, back: false, height: 0 };

  const opened = useMemo<OpenedEdge>(() => ({ add, tools: held.tools, back: held.back, publish: setControls, menu: showMenu }), [add, held.tools, held.back, showMenu]);

  // Pops to the tabs under this screen and shows the one tapped; the tab this
  // screen came from is where Back leads, so tapping it returns to its page.
  const selectTab = (name: AndroidTab['name']) => { router.dismissTo(`/${name}`); };
  const current = tabs.find(({ name }) => name === openedFrom)?.name ?? under;

  const plusControl = held.tools && choices.length ? <PlusChooser beside={android} choices={choices} onChoose={choose} /> : null;
  const more = held.tools && wants.more ? <EdgeButton icon="ellipsis-horizontal" label={t('More options')} busy={controls?.moreBusy} testID="opened-edge-more" onPress={() => controls?.run('more')} /> : null;
  const back = held.back && controls?.backLabel ? <EdgeButton icon={android ? 'arrow-back' : 'chevron-back'} label={controls.backLabel} testID="opened-edge-back" onPress={() => controls.run('back')} /> : null;

  // A screen reader reads a system alert aloud as it opens, so it names neither the task nor its list (#15979).
  // Open belongs to the person, workspace and role that made the task.
  const owners = useBusinessRequests(router);
  const created = ({ task, draftKept }: TaskCreated) => {
    announceTaskCreated();
    const { isCurrent } = owners.capture();
    Alert.alert(t('Task created.'), draftKept ? t('What you typed since then is still in New task.') : undefined, [
      { text: t('Open'), onPress: () => { if (isCurrent()) router.push(`/task/${encodeURIComponent(task.id)}` as never); } },
      { text: t('Close'), style: 'cancel' },
    ]);
  };

  // One tree in every pose, so a fold never remounts the page or its draft.
  return (
    <View style={styles.host}>
      <OpenedEdgeContext.Provider value={opened}>
        <EdgeReserve.Provider value={android && edge ? ANDROID_RAIL_WIDTH : 0}>{children}</EdgeReserve.Provider>
      </OpenedEdgeContext.Provider>
      {edge && controls ? (android ? (
        <AndroidTabRail tabs={showTabs ? tabs : []} current={current} keyboard={typing ? window.height - keyboardTop : 0} plus={plusControl}
          tools={more || back ? <View style={styles.androidTools}>{more}{back}</View> : null} onSelect={selectTab} />
      ) : (
        <View pointerEvents="box-none" testID={`opened-edge-${side}`} style={[styles.column, { [side]: Math.max(0, Math.min(spacing.xl, Math.max(insets[side], minimumTouchTarget) - minimumTouchTarget)), top: paneTop, height: paneHeight }]}>
          <View pointerEvents="box-none" style={[styles.tools, { top: end - held.height, height: held.height }]}>
            {plusControl ? <View style={[styles.round, elevation.level2, styles.plus]}><PlusBacking>{plusControl}</PlusBacking></View> : null}
            {more}
            {back}
          </View>
          {showTabs ? <SideTabList tabs={tabs} current={current} onSelect={selectTab} style={styles.tabs} tabStyle={[styles.tab, { borderColor: theme.card }]} /> : null}
        </View>
      )) : null}
      <ScheduleMeetingSheet enabled={focused} />
      <PersonalReminderSheet enabled={focused} />
      {taskMounted ? <Suspense fallback={null}><TaskQuickAdd requested={taskAsked} onRequested={() => setTaskAsked(false)} onCreated={created} /></Suspense> : null}
      {menu ? <Suspense fallback={null}><MoreSheet choices={menu} onClose={() => setMenu(null)} /></Suspense> : null}
    </View>
  );
}

function PlusBacking({ children }: PropsWithChildren) {
  const theme = useTheme();
  return <View style={[styles.round, styles.clip, { backgroundColor: theme.card }]}>{children}</View>;
}

function EdgeButton({ icon, label, busy = false, onPress, testID }: { icon: 'ellipsis-horizontal' | 'chevron-back' | 'arrow-back'; label: string; busy?: boolean; onPress: () => void; testID: string }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} testID={testID}
      disabled={busy} accessibilityState={{ disabled: busy, busy }}
      onPress={() => { void haptics.select(); onPress(); }}
      style={({ pressed }) => [styles.round, elevation.level2, { backgroundColor: pressed ? theme.muted : theme.card, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }]}>
      {busy ? <ActivityIndicator size="small" color={theme.primary} accessible={false} />
        : <Ionicons name={icon} size={22} color={theme.primary} accessible={false} allowFontScaling={false} />}
    </Pressable>
  );
}

const LINE = StyleSheet.hairlineWidth;
const styles = StyleSheet.create({
  host: { flex: 1 },
  // Above the page's own floating header (zIndex 30), beside which it stands.
  column: { position: 'absolute', width: minimumTouchTarget, zIndex: 31 },
  tools: { position: 'absolute', left: 0, right: 0, gap: spacing.xs },
  androidTools: { gap: spacing.xs },
  round: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  plus: { backgroundColor: 'transparent' },
  clip: { overflow: 'hidden' },
  // The place and size of the system's own side tab bar, its line outside the tabs.
  tabs: { position: 'absolute', left: -LINE, right: -LINE, bottom: SIDE_TABS_BOTTOM - LINE, height: SIDE_TABS_TOP - SIDE_TABS_BOTTOM + 2 * LINE, padding: 0, gap: 0 },
  // A border in the capsule's own colour keeps the marked tab inside its line.
  tab: { height: (SIDE_TABS_TOP - SIDE_TABS_BOTTOM) / 5, borderWidth: 3 },
});
