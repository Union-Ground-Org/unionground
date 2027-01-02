import { ReasonedPressable } from './ReasonedPressable';
import { useId, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Modal } from './AdaptiveModal';

import { Body, Button, Heading } from './ui';
import { RESIDENCE_REGIONS } from '../../../../src/lib/residenceRegions.js';
import {
  legalAcceptanceAgeLabel,
  legalAcceptanceCopy,
  type LegalAcceptanceLanguage,
} from '../lib/legalAcceptance';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { nativeUiText } from '../lib/nativeUiCopy';
import { useReduceMotion } from '../lib/reduceMotion';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';

type Region = { code: string; en: string; es: string };
const REGIONS = RESIDENCE_REGIONS as readonly Region[];

// The native invitation clickwrap and the
// re-acceptance card ask where the person lives, then show the one age
// attestation that state selects, the same rule and list as the website
// (src/components/ResidenceAgeFields.jsx). Changing the state clears the
// checkbox, because the sentence the person agreed to has changed. The server
// derives the rule from the state again.
export function ResidenceAgeFields({ residenceState, onResidenceState, ageAttested, onAgeAttested, disabled = false, disabledReason, language }: {
  residenceState: string;
  onResidenceState: (code: string) => void;
  ageAttested: boolean;
  onAgeAttested: (value: boolean) => void;
  disabled?: boolean;
  disabledReason?: string;
  language?: LegalAcceptanceLanguage;
}) {
  const nativeUi = useNativeUi();
  const activeLanguage: LegalAcceptanceLanguage = language ?? nativeUi.language;
  const t = nativeUiText(activeLanguage);
  const copy = legalAcceptanceCopy(activeLanguage);
  const regionName = (region: Region) => (activeLanguage === 'es' ? region.es : region.en);
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const [open, setOpen] = useState(false);
  //  (M1-2): a checked age box cleared by a new state says so, through the
  // app's announcement queue, until the box is checked again.
  const [recheck, setRecheck] = useState(false);
  const announce = useAccessibilityAnnouncementQueue(useId());
  const chosen = REGIONS.find((region) => region.code === residenceState);
  const ageLabel = legalAcceptanceAgeLabel(residenceState, activeLanguage);
  const reason = disabledReason ?? t('Wait for the current action to finish.');
  return (
    <>
      <ReasonedPressable
        accessibilityRole="button"
        accessibilityLabel={`${copy.state}: ${chosen ? regionName(chosen) : copy.stateChoose}`}
        accessibilityState={{ disabled }}
        disabled={disabled} disabledReason={reason} reasonShown
        onPress={() => setOpen(true)}
        style={[styles.row, { borderColor: theme.border }]}
      >
        <Body muted>{copy.state}</Body>
        <Body>{chosen ? regionName(chosen) : copy.stateChoose}</Body>
      </ReasonedPressable>
      {disabled ? <Body muted>{reason}</Body> : null}
      <Body muted>{copy.ageHelp}</Body>
      {ageLabel ? (
        <ReasonedPressable
          accessibilityRole="checkbox"
          accessibilityLabel={ageLabel}
          accessibilityState={{ checked: ageAttested, disabled }}
          disabled={disabled} disabledReason={reason} reasonShown
          onPress={() => { if (!ageAttested) setRecheck(false); onAgeAttested(!ageAttested); }}
          style={[styles.row, { borderColor: theme.border }]}
        ><Body>{ageAttested ? '☑' : '☐'} {ageLabel}</Body></ReasonedPressable>
      ) : null}
      {recheck && ageLabel && !ageAttested ? <Body>{copy.ageRecheck}</Body> : null}
      <Modal visible={open} animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={() => setOpen(false)}>
        <View style={[styles.sheet, { backgroundColor: theme.background }]}>
          <Heading level={2}>{copy.state}</Heading>
          <FlatList
            style={styles.list}
            data={REGIONS}
            keyExtractor={(region) => region.code}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityLabel={regionName(item)}
                accessibilityState={{ checked: item.code === residenceState }}
                onPress={() => {
                  onResidenceState(item.code);
                  if (ageAttested) {
                    setRecheck(true);
                    announce(copy.ageRecheck);
                  }
                  onAgeAttested(false);
                  setOpen(false);
                }}
                style={[styles.option, { borderColor: theme.border }]}
              ><Body>{item.code === residenceState ? '● ' : ''}{regionName(item)}</Body></Pressable>
            )}
          />
          <Button label={t('Cancel')} variant="secondary" onPress={() => setOpen(false)} />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: minimumTouchTarget, justifyContent: 'center', padding: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md },
  sheet: { flex: 1, gap: spacing.md, padding: spacing.lg, paddingTop: spacing.xl },
  // The list takes the space between the heading and Cancel and scrolls
  // inside it; without flex it grows to all 57 rows and pushes Cancel off screen.
  list: { flex: 1 },
  option: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth },
});
