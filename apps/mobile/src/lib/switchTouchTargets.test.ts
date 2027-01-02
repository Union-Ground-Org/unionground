import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

type PressableProbe = {
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean; disabled?: boolean; busy?: boolean };
  disabled?: boolean;
  style?: { minWidth?: number; minHeight?: number };
  onPress?: () => void;
  children?: ReactNode;
};
type SwitchProbe = { value: boolean; onValueChange?: unknown; disabled?: boolean };
type ViewProbe = { collapsable?: boolean; pointerEvents?: string; accessibilityElementsHidden?: boolean; importantForAccessibility?: string; children?: ReactNode };
const rendered = vi.hoisted(() => ({ pressables: [] as PressableProbe[], switches: [] as SwitchProbe[], views: [] as ViewProbe[] }));
vi.mock('react-native', () => {
  const container = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    View: (props: ViewProbe) => { rendered.views.push(props); return createElement('div', null, props.children); },
    Text: container, TextInput: container,
    Pressable: (props: PressableProbe) => { rendered.pressables.push(props); return createElement('div', null, props.children); },
    StyleSheet: { create: <T,>(value: T) => value, hairlineWidth: 1 },
    Switch: (props: SwitchProbe) => { rendered.switches.push(props); return null; },
  };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../components/ui', () => ({ Button: () => null }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
import { LearningToggleRow } from '../features/learning/LearningControls';
import { SwitchControl } from '../components/SwitchControl';

const mobileRoot = fileURLToPath(new URL('../../', import.meta.url));
const switchControl = readFileSync(join(mobileRoot, 'src/components/SwitchControl.tsx'), 'utf8');
const temporary: string[] = [];
afterEach(() => {
  rendered.pressables.length = 0;
  rendered.switches.length = 0;
  rendered.views.length = 0;
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true });
});

function audit(control: string, file = 'src/SwitchFixture.tsx') {
  const root = mkdtempSync(join(tmpdir(), 'switch-target-audit-'));
  temporary.push(root);
  for (const copied of ['scripts/touch-target-audit.mjs', 'src/theme/tokens.ts', 'src/lib/chromeGeometry.ts', 'src/components/HatSwitcher.tsx', 'src/components/PinnedHeader.tsx']) {
    mkdirSync(dirname(join(root, copied)), { recursive: true });
    copyFileSync(join(mobileRoot, copied), join(root, copied));
  }
  mkdirSync(join(root, 'app'));
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), control);
  return spawnSync(process.execPath, [join(root, 'scripts/touch-target-audit.mjs')], { encoding: 'utf8' });
}

// UX-UNIONGROUND-AUDIT-APPS-TOUCH-TARGET-TOO-SMALL-20261207 (#12839,
// ios-member-047, ios-steward-127): the Dec 7 audit measured Account's
// switches at 28 pt tall on iPhone although each was styled 48 x 48. UIKit
// keeps a UISwitch at its own size, and a tap outside it (or in a hitSlop)
// lands on React Native's host view, so neither prop widened the tap area.
// Every switch is now SwitchControl: a 48pt Pressable owns the tap, the role
// and the state, and the native Switch inside it is drawn only.
// Source walks and audit subprocesses can exceed five seconds when the shared
// workstation is busy. Give each case headroom while keeping the live audit.
describe('touch-target audit: every switch is SwitchControl', { timeout: 30_000 }, () => {
  it('passes the shipped app, whose one native Switch is the drawing inside SwitchControl', () => {
    const result = spawnSync(process.execPath, [join(mobileRoot, 'scripts/touch-target-audit.mjs')], { encoding: 'utf8' });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toMatch(/PASS\tsrc\/components\/SwitchControl\.tsx:\d+ <Switch>\t48 x 48 dp SwitchControl target/);
    expect(result.stdout).toContain('1 native Switch elements scanned');
  });

  it('puts every on/off setting on SwitchControl', () => {
    const files = spawnSync('git', ['grep', '-lE', '<SwitchControl([[:space:]>]|$)', '--', 'src', 'app'], { cwd: mobileRoot, encoding: 'utf8' })
      .stdout.split('\n').filter((file) => file && !/\.test\.tsx?$/u.test(file)).sort();
    expect(files).toEqual([
      'app/(tabs)/account.tsx',
      // #13570: the Display sheet's "Show Done" (and any list's done switch).
      'src/components/DisplaySheet.tsx',
      // #12625: Report a problem's "Include recent steps".
      'src/components/ReportProblem.tsx',
      // #13905 area 2: App feedback's "The developers may reply to me".
      'src/features/AppFeedbackForm.tsx',
      'src/features/AppointmentHoursCard.tsx',
      // #14158: a case handoff's private reminders on the case.
      'src/features/CaseHandoffCard.tsx',
      'src/features/CaseRowTopicCards.tsx',
      // #14467: Coordinator People's Needs follow-up (#14563).
      'src/features/CoordinatorPeopleScreen.tsx',
      // #13856: My reports' Customize sheet shows or hides each card (ledger 1709).
      'src/features/MyReportsCustomizeSheet.tsx',
      'src/features/NativeUnitSettings.tsx',
      'src/features/NotificationPreferencesCard.tsx',
      'src/features/OfflineAvailabilityScreen.tsx',
      'src/features/PulseScorePrivacyCard.tsx',
      'src/features/ScheduleMeetingCard.tsx',
      'src/features/learning/LearningControls.tsx',
    ]);
  });

  it.each(['Quotes', 'Mini-lessons'])('mounts the %s learning control as a 48 by 48 pt switch target that toggles', (label) => {
    const change = vi.fn();
    for (const value of [false, true]) {
      renderToStaticMarkup(createElement(LearningToggleRow, { label, value, onValueChange: change }));
      const target = rendered.pressables.at(-1);
      expect(target?.accessibilityRole).toBe('switch');
      expect(target?.accessibilityLabel).toBe(label);
      expect(target?.accessibilityState?.checked).toBe(value);
      expect(target?.style?.minWidth).toBeGreaterThanOrEqual(48);
      expect(target?.style?.minHeight).toBeGreaterThanOrEqual(48);
      target?.onPress?.();
      expect(change).toHaveBeenLastCalledWith(!value);
      // The native Switch only draws the state: it has no handler of its own
      // and sits in a view that takes no touches and is hidden from readers.
      const drawn = rendered.switches.at(-1);
      expect(drawn?.value).toBe(value);
      expect(drawn?.onValueChange).toBeUndefined();
      const holder = rendered.views.find((view) => view.pointerEvents === 'none');
      expect(holder?.accessibilityElementsHidden).toBe(true);
      expect(holder?.importantForAccessibility).toBe('no-hide-descendants');
    }
  });

  it.each<[string, { disabled?: boolean; busy?: boolean }]>([
    ['disabled', { disabled: true }],
    ['busy', { busy: true }],
  ])('refuses a press while %s, and says so to screen readers', (_state, props) => {
    const change = vi.fn();
    renderToStaticMarkup(createElement(SwitchControl, { accessibilityLabel: 'Product analytics', value: false, onValueChange: change, ...props }));
    const target = rendered.pressables.at(-1);
    expect(target?.disabled).toBe(true);
    expect(target?.accessibilityState?.disabled).toBe(true);
    expect(rendered.switches.at(-1)?.disabled).toBe(true);
  });

  it('keeps the drawn switch in a real view that takes no touches', () => {
    renderToStaticMarkup(createElement(SwitchControl, { accessibilityLabel: 'Product analytics', value: true, onValueChange: vi.fn() }));
    const holder = rendered.views.find((view) => view.pointerEvents === 'none');
    expect(holder?.collapsable).toBe(false);
    expect(rendered.pressables.at(-1)?.disabled).toBe(false);
  });

  it('refuses a native Switch outside SwitchControl, including a renamed import', () => {
    for (const name of ['Switch', 'PreferenceSwitch']) {
      const result = audit(`import { Switch as ${name} } from 'react-native'; export const Control = () => <${name} accessibilityLabel="Example" />;`);
      expect(result.status, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain('SwitchFixture.tsx');
      expect(result.stdout).toContain('draw it with src/components/SwitchControl.tsx');
    }
  });

  it('no longer accepts 48 dp style bounds or a hitSlop on the native Switch', () => {
    for (const props of ['style={{ minWidth: minimumTouchTarget, minHeight: minimumTouchTarget }}', 'hitSlop={12}', 'hitSlop={10}']) {
      const name = 'Switch';
      const result = audit(`import { Switch } from 'react-native'; export const Control = () => <${name} ${props} />;`);
      expect(result.status, result.stdout + result.stderr).toBe(1);
    }
  });

  it('also audits a namespace import', () => {
    const result = audit('import * as Native from \'react-native\'; export const Control = () => <Native.Switch />;');
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain('<Native.Switch>');
  });

  it('refuses a SwitchControl whose native Switch still takes touches or whose target is under 48', () => {
    expect(audit(switchControl, 'src/components/SwitchControl.tsx').status).toBe(0);
    const touchable = switchControl.replace(' pointerEvents="none"', '');
    expect(touchable).not.toBe(switchControl);
    const live = audit(touchable, 'src/components/SwitchControl.tsx');
    expect(live.status, live.stdout + live.stderr).toBe(1);
    expect(live.stdout).toContain('the Switch itself still takes touches');
    const small = switchControl.replace('minHeight: minimumTouchTarget', 'minHeight: 32');
    expect(small).not.toBe(switchControl);
    expect(audit(small, 'src/components/SwitchControl.tsx').status).toBe(1);
  });
});

// #12816 (ios-member-188): an off switch drew a dark mutedForeground knob, so it
// read as on (or disabled) beside a white-knobbed on switch. Every switch keeps
// the native white knob in both states; the green track alone says "on".
describe('native switch knob', () => {
  it('never draws the off state with a dark knob', () => {
    const scan = spawnSync('git', ['grep', '-nE', 'thumbColor=\\{[^}]*mutedForeground', '--', 'src', 'app'], { cwd: mobileRoot, encoding: 'utf8' });
    expect(scan.stdout.trim(), scan.stderr).toBe('');
    expect(scan.status).toBe(1);
  });

  // #13018 follow-up: with the white knob, the light muted off track (#E2DCCB)
  // all but vanished on Android. Every off track is the theme border (#7D7668,
  // 4.02:1 on the canvas, 4.5:1 under the white knob), as Offline already was.
  it('never draws the off track in the light muted colour', () => {
    const scan = spawnSync('git', ['grep', '-nE', 'trackColor=\\{\\{ ?false: theme\\.muted', '--', 'src', 'app'], { cwd: mobileRoot, encoding: 'utf8' });
    expect(scan.stdout.trim(), scan.stderr).toBe('');
    expect(scan.status).toBe(1);
  });

  // UX-UNIONGROUND-AUDIT-APPS-COMPONENT-INCONSISTENT-20261207 (#12865):
  // one switch. Every switch passes the same colours: the border off track, the
  // primary on track and the white knob (the Offline switch lacked the knob).
  // No switch sets ios_backgroundColor: React Native paints it as the Switch
  // view's own rounded background, and these switches are sized to the 48pt
  // touch target, so it drew a border-coloured slab taller than the 31pt
  // iPhone switch (#13329 final round). Since #12839 every switch is drawn by
  // the one native Switch inside SwitchControl.
  it('draws every switch with the same off track, on track and knob', () => {
    const files = spawnSync('git', ['grep', '-lE', '<Switch([[:space:]>]|$)', '--', 'src', 'app'], { cwd: mobileRoot, encoding: 'utf8' })
      .stdout.split('\n').filter((file) => file && !/\.test\.tsx?$/u.test(file));
    expect(files).toEqual(['src/components/SwitchControl.tsx']);
    for (const file of files) {
      const source = readFileSync(join(mobileRoot, file), 'utf8');
      for (const block of source.match(/<Switch[\s>][\s\S]*?\/>/gu) ?? []) {
        expect(block, file).toContain('trackColor={{ false: theme.border, true: theme.primary }}');
        expect(block, file).not.toContain('ios_backgroundColor');
        expect(block, file).toContain('thumbColor={theme.primaryForeground}');
      }
    }
  });
});


  it('rejects hitSlop that leaves the 27 dp native height below 48 dp', () => {
    const name = 'Switch';
    const result = audit(`import { Switch } from 'react-native'; export const Control = () => <${name} hitSlop={10} />;`);
    expect(result.status, result.stdout + result.stderr).toBe(1);
  });


  it('does not count hitSlop outside a short parent', () => {
    const name = 'Switch';
    const result = audit(`import { Switch, View } from 'react-native'; export const Control = () => <View style={{ height: 27 }}><${name} hitSlop={12} /></View>;`);
    expect(result.status, result.stdout + result.stderr).toBe(1);
  });
