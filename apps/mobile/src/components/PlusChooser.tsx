import { Ionicons } from '@expo/vector-icons';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Modal } from './AdaptiveModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PlusMenuButton } from '../../modules/plus-menu/src/PlusMenuButton';
import { Text } from './Text';
import type { PlusChoice } from '../features/usePlusChooser';
import type { PlusChoiceKey } from '../lib/plusChooser';
import { useReduceMotion } from '../lib/reduceMotion';
import { useNativeUi } from '../lib/useNativeUi';
import { haptics } from '../services/haptics';
import { elevation, overlayDim } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// #13762: + on every tab. One tap opens the
// chooser: + turns into ×, and the choices spring up in a labelled column
// above it while the page stays visible behind them, dimmed. ×, a tap
// outside, Back or Escape closes it. On iPhone with iOS 26 and later the
// column is iPhone's own menu from the button (modules/plus-menu); on Android
// it is the Material FAB menu drawn here. The first choice, the screen's usual
// add, sits nearest the thumb.

/** Room around the column for the pills' shadows (Android draws them clipped otherwise). */
const COLUMN_SHADOW_ROOM = spacing.xl;

/** The words fit at every text size: they shrink a little, never clip. */
const CHOICE_MAX_FONT_SCALE = 1.6;

export type PlusChooserProps = {
  choices: readonly PlusChoice[];
  onChoose: (key: PlusChoiceKey) => void;
  onOpenChange?: (open: boolean) => void;
  /** iPhone's accessory: the words beside + when it has the row to itself. */
  title?: string;
  /** Older iPhones before iOS 26 draw + inside the page with the spring-up column instead of iOS 26's native menu button. */
  inPage?: boolean;
  /** An open Android foldable's side column: the choices open beside +, towards the page. */
  beside?: boolean;
};

export function PlusChooser(props: PlusChooserProps) {
  return !props.inPage && PlusMenuButton ? <NativePlusChooser {...props} Button={PlusMenuButton} /> : <PlusFab {...props} />;
}

function NativePlusChooser({ Button, choices, onChoose, onOpenChange, title }: PlusChooserProps & { Button: NonNullable<typeof PlusMenuButton> }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const menuOpen = useRef(false);
  const report = useRef(onOpenChange);
  report.current = onOpenChange;
  const currentChoices = useRef(choices);
  currentChoices.current = choices;
  useEffect(() => () => {
    // UIKit may remove the button without delivering its close event. Only
    // the accessory that opened a menu may restore the shared Work strip.
    if (!menuOpen.current) return;
    menuOpen.current = false;
    report.current?.(false);
  }, []);

  return (
    <Button
      testID="plus-chooser"
      label={t('Add')}
      title={title}
      tint={theme.primary}
      style={title ? styles.nativeWide : styles.nativeRound}
      choices={choices.map((choice) => ({ id: choice.key, title: choice.label, subtitle: choice.subtitle, systemImage: choice.systemImage, section: choice.section ?? 'add' }))}
      onSelectChoice={(event) => {
        const key = event.nativeEvent.id as PlusChoiceKey;
        if (!currentChoices.current.some((choice) => choice.key === key)) return;
        void haptics.select();
        onChoose(key);
      }}
      onMenuOpenChange={(event) => {
        const { open } = event.nativeEvent;
        if (menuOpen.current === open) return;
        menuOpen.current = open;
        report.current?.(open);
      }}
    />
  );
}

type Anchor = { right: number; bottom: number; top: number; height: number };

function PlusFab({ choices, onChoose, onOpenChange, beside = false }: PlusChooserProps) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const button = useRef<View>(null);
  const window = useWindowDimensions();
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const open = anchor !== null;
  const report = useRef(onOpenChange);
  report.current = onOpenChange;
  const currentChoices = useRef(choices);
  currentChoices.current = choices;
  useEffect(() => { report.current?.(open); }, [open]);
  useEffect(() => { if (open && choices.length === 0) setAnchor(null); }, [open, choices.length]);
  useEffect(() => () => { report.current?.(false); }, []);

  function show() {
    void haptics.select();
    const target = button.current;
    if (!target) return;
    target.measureInWindow((x, y, width, height) => {
      setAnchor({ right: window.width - (x + width), bottom: window.height - (y + height), top: y, height });
    });
  }
  function close() { setAnchor(null); }
  function take(key: PlusChoiceKey) {
    setAnchor(null);
    if (!currentChoices.current.some((choice) => choice.key === key)) return;
    void haptics.select();
    onChoose(key);
  }

  return (
    <>
      <View ref={button} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Add')}
          accessibilityHint={t('Shows what you can add')}
          accessibilityState={{ expanded: open }}
          testID="plus-chooser"
          onPress={show}
          style={({ pressed }) => [
            styles.round,
            elevation.level2,
            { backgroundColor: pressed ? theme.muted : theme.card, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth },
          ]}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Ionicons name="add" size={26} color={theme.primary} />
          </View>
        </Pressable>
      </View>
      {anchor ? <PlusColumn anchor={anchor} beside={beside} choices={choices} onClose={close} onTake={take} /> : null}
    </>
  );
}

function PlusColumn({ anchor, beside, choices, onClose, onTake }: { anchor: Anchor; beside: boolean; choices: readonly PlusChoice[]; onClose: () => void; onTake: (key: PlusChoiceKey) => void }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const still = useReduceMotion();
  const rise = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (still) { rise.setValue(1); return; }
    Animated.spring(rise, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 260, mass: 0.8 }).start();
  }, [rise, still]);
  // Beside +, the column takes the roomier direction, up or down from its row.
  const above = anchor.top + anchor.height - insets.top - spacing.md;
  const below = anchor.bottom + anchor.height - insets.bottom - spacing.md;
  const down = beside && below > above;
  // Nearest the thumb first: the column is drawn bottom up from just above ×.
  const ordered = down ? choices : [...choices].reverse();
  const room = Math.max(minimumTouchTarget * 2, beside ? Math.max(above, below) : anchor.top - insets.top - spacing.md);
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Close')}
        testID="plus-chooser-outside"
        onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: overlayDim }]}
      />
      <View pointerEvents="box-none" style={[styles.anchor, { right: anchor.right, bottom: anchor.bottom },
        beside ? styles.beside : null, down ? { bottom: undefined, top: anchor.top, alignItems: 'flex-start' } : null]}>
        <Animated.View
          style={[styles.column, { maxHeight: room, opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [down ? -24 : 24, 0] }) }] }]}
        >
          {/* The scroll only matters at the largest text on a small phone.
              Its padding gives the pills' shadows room, so the scroll's clip
              never cuts them into a visible rectangle. */}
          <ScrollView
            accessibilityRole="menu"
            accessibilityLabel={t('Things you can add')}
            bounces={false}
            style={[styles.columnScroll, beside ? styles.columnBeside : null]}
            contentContainerStyle={styles.columnContent}
          >
            {ordered.map((choice, index) => (
              <Fragment key={choice.key}>
              {/* App feedback (#13905) is its own group: a thin line sets it
                  apart from the things to add below it. */}
              {index > 0 && (ordered[index - 1]?.section ?? 'add') !== (choice.section ?? 'add') ? (
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="plus-choice-divider" style={[styles.divider, { backgroundColor: theme.border }]} />
              ) : null}
              <Pressable
                accessibilityRole="menuitem"
                accessibilityLabel={choice.label}
                accessibilityHint={choice.subtitle}
                testID={`plus-choice-${choice.key}`}
                onPress={() => onTake(choice.key)}
                style={({ pressed }) => [
                  styles.choice,
                  elevation.level2,
                  choice.usual
                    ? { backgroundColor: pressed ? theme.ring : theme.primary }
                    : { backgroundColor: pressed ? theme.muted : theme.card, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth },
                ]}
              >
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.choiceInner}>
                  <View style={styles.choiceWords}>
                    <Text
                      maxFontSizeMultiplier={CHOICE_MAX_FONT_SCALE}
                      style={[styles.choiceLabel, typeface.controlStrong, { color: choice.usual ? theme.primaryForeground : theme.foreground }]}
                    >
                      {choice.label}
                    </Text>
                    {choice.subtitle ? (
                      <Text
                        maxFontSizeMultiplier={CHOICE_MAX_FONT_SCALE}
                        style={[styles.choiceSubtitle, typeface.control, { color: choice.usual ? theme.primaryForeground : theme.mutedForeground }]}
                      >
                        {choice.subtitle}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons name={choice.icon} size={22} color={choice.usual ? theme.primaryForeground : theme.primary} />
                </View>
              </Pressable>
              </Fragment>
            ))}
          </ScrollView>
        </Animated.View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Close')}
          testID="plus-chooser-close"
          onPress={onClose}
          style={({ pressed }) => [
            styles.round,
            elevation.level2,
            { backgroundColor: pressed ? theme.muted : theme.card, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth },
          ]}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Ionicons name="close" size={26} color={theme.primary} />
          </View>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  nativeRound: { width: minimumTouchTarget, height: minimumTouchTarget },
  nativeWide: { flex: 1, minHeight: minimumTouchTarget },
  round: {
    width: minimumTouchTarget,
    height: minimumTouchTarget,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  anchor: { position: 'absolute', alignItems: 'flex-end', gap: spacing.sm },
  beside: { flexDirection: 'row' },
  column: { alignSelf: 'flex-end' },
  // A scroll view grows to its limit by default; this one is as tall as its
  // choices, so they sit just above ×.
  columnScroll: { flexGrow: 0, marginHorizontal: -COLUMN_SHADOW_ROOM, marginBottom: -COLUMN_SHADOW_ROOM },
  // Its first choice lines up with ×; the shadows' room hangs outside.
  columnBeside: { marginVertical: -COLUMN_SHADOW_ROOM },
  columnContent: { alignItems: 'flex-end', gap: spacing.sm, padding: COLUMN_SHADOW_ROOM },
  choice: { minHeight: minimumTouchTarget, borderRadius: radii.pill, justifyContent: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  choiceInner: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  choiceWords: { alignItems: 'flex-end', flexShrink: 1 },
  choiceLabel: { fontSize: 16 },
  choiceSubtitle: { fontSize: 12 },
  divider: { alignSelf: 'stretch', height: StyleSheet.hairlineWidth, marginVertical: spacing.xs },
});
