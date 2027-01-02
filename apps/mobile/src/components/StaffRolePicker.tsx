import { StyleSheet, View } from 'react-native';

import { LIVE_STAFF_ROLE_LABELS } from '../lib/hatFunctions';
import { haptics } from '../services/haptics';
import { useApp } from '../state/AppProvider';
import { useNativeUi } from '../lib/useNativeUi';
import { spacing } from '../theme/tokens';
import { Body, Button } from './ui';

// A live account holding more than one server-confirmed staff role picks which
// one the app works as. The pick lasts for the session and narrows the desks
// shown; every server check still runs on the real assignments. One-role
// accounts have nothing to choose and see nothing.
// `asked`: the page above has already said to choose a role.
export function StaffRolePicker({ asked = false }: { asked?: boolean }) {
  const { mode, staffRoleChoices, chosenStaffRole, chooseStaffRole } = useApp();
  const { t, catalogLabel } = useNativeUi();
  if (mode !== 'authenticated' || staffRoleChoices.length < 2) return null;
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={t('Staff role')}>
      {asked ? null : <Body muted>
        {chosenStaffRole
          ? t('You hold more than one staff role. Working as {role}. Choose another to switch:', { role: catalogLabel(LIVE_STAFF_ROLE_LABELS[chosenStaffRole]) })
          : t('You hold more than one staff role. Choose which one to work as:')}
      </Body>}
      {staffRoleChoices.map((role) => (
        <Button fitWords keepPill
          key={role}
          label={catalogLabel(LIVE_STAFF_ROLE_LABELS[role])}
          variant="secondary"
          selected={chosenStaffRole === role}
          onPress={() => {
            void haptics.select();
            chooseStaffRole(role);
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
});
