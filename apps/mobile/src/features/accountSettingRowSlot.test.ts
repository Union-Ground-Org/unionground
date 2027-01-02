import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// BUG-UNIONGROUND-AUDIT-APPS-TEXT-CUT-OFF-20261207 (#12780, finding
// ios-member-036): on iPhone the "Show a Refresh button" description drew as
// one clipped line ("pull dov") beside its switch. That switch starts inside
// the loading boundary and then renders bare, and the text kept the line
// breaks of its first, wider layout. The control now sits in a slot as wide
// as the iOS switch from the first layout, so the words never change width
// under it, and the words take the width that is left and wrap there.
const account = readFileSync(new URL('../../app/(tabs)/account.tsx', import.meta.url), 'utf8');
const settingRow = account.slice(account.indexOf('function SettingRow('), account.indexOf('const styles ='));

describe('Account setting rows', () => {
  it('give the words the free width and the control a fixed slot', () => {
    expect(settingRow).toContain('<View style={styles.settingCopy}>');
    expect(settingRow).toContain('{children ? <View style={styles.settingControl}>{children}</View> : null}');
    expect(account).toContain('settingCopy: { flex: 1, flexShrink: 1, minWidth: 0 },');
    expect(account).toMatch(/settingControl: \{ flexShrink: 0, minWidth: (\d+), alignItems: 'flex-end' \},/);
    const slot = Number(account.match(/settingControl: \{ flexShrink: 0, minWidth: (\d+)/)?.[1]);
    // The iOS 27 switch is 63 pt wide.
    expect(slot).toBeGreaterThanOrEqual(63);
  });
});
