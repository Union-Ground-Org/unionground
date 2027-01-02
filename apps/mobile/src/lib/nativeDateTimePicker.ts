import type { ComponentType } from 'react';

// The system date and time dialog, loaded at first use as ReminderPicker does:
// Metro bundles the require, and the vitest transform never parses the
// package's Flow-typed source. Tests replace this module.
export type NativePickerEvent = { type?: string; nativeEvent?: { timestamp?: number } };
export type NativeDateTimePickerProps = {
  value: Date;
  mode: 'date' | 'time' | 'datetime';
  minimumDate?: Date;
  timeZoneName?: string;
  display?: 'default';
  /** iPhone: the language the picker's own words are written in. */
  locale?: string;
  /** iPhone: the open button, the chosen day and the arrows take the app's colour, not the system blue. */
  accentColor?: string;
  onChange: (event: NativePickerEvent) => void;
};

let loaded: ComponentType<NativeDateTimePickerProps> | null | undefined;

export function loadNativeDateTimePicker(): ComponentType<NativeDateTimePickerProps> | null {
  if (loaded === undefined) {
    try {
      const module = require('@react-native-community/datetimepicker') as { default: ComponentType<NativeDateTimePickerProps> };
      loaded = module.default;
    } catch {
      // swallow-ok: a build without the native module shows the field's
      // "date picker unavailable" line instead.
      loaded = null;
    }
  }
  return loaded;
}
