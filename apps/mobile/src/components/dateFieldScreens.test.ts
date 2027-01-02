import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816,
// ios-member-117 Workload, ios-steward-193 Pay and Dues): every date a phone screen
// asks for is chosen in the shared DateField (the system date picker), with
// the screen's typed field kept only as its fallback. The field's behaviour is
// read from the rendered component (dateField.screen.test.tsx); this pins the
// wiring of each screen, by the value each date field writes.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const screens: { file: string; dates: string[] }[] = [
  { file: '../features/mi1/PayToolsScreen.tsx', dates: ['value={from.date} onChange={(next) => editFrom({ date: next })}', 'value={rightDate} onChange={setRightDate}', "label={t('Calculation date')} value={effectiveOn} onChange={setEffectiveOn}", "label={requiredLabel('Rate effective date')} value={effectiveOn} onChange={setEffectiveOn}"] },
  { file: '../features/MemberSupportScreen.tsx', dates: ['value={followUpOn} onChange={setFollowUpOn}'] },
  { file: '../features/FeatureScreen.tsx', dates: ['value={measuredOn} onChange={setMeasuredOn}'] },
  { file: '../features/LiveFeatureScreens.tsx', dates: ["value={typeof value === 'string' ? value : ''} onChange={onChange} fallback"] },
  { file: '../features/NativeUnitSettings.tsx', dates: ["value={String(answer(field.key) ?? '')} onChange={(value) => setValue(field.key, value)} editable={!locked} fallback"] },
  { file: '../features/ScheduleMeetingCard.tsx', dates: ["value={draft.repeatThrough ?? ''} onChange={(repeatThrough) => change({ repeatThrough })}"] },
];

describe('date fields use the system date picker', () => {
  it.each(screens)('$file', ({ file, dates }) => {
    const source = read(file);
    for (const date of dates) {
      const at = source.indexOf(date);
      expect(at, date).toBeGreaterThan(-1);
      // The value is written by a DateField, not by a bare text field.
      expect(source.lastIndexOf('<DateField', at), date).toBeGreaterThan(source.lastIndexOf('<TextInput', at));
    }
  });
});
