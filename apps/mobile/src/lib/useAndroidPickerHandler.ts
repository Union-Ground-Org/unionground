import { useCallback, useLayoutEffect, useRef } from 'react';
import { Platform } from 'react-native';

// BUG-UNIONGROUND-ANDROID-TIME-PICKER-RESETS-WHILE-OPEN-20261223: on Android
// @react-native-community/datetimepicker sets an open dialog back to its `value`
// each time it receives another `onChange`. Every refresh of a screen passed a
// new one, so a clock turned to 2:22 PM went back to 10:22 PM and OK saved that.
// This hands Android one handler for the field's life, which always runs the
// newest `pick`. Pass a `value` that does not change while the dialog is open
// either. iPhone keeps the handler as given: the isolated picker there tells
// one opening from the next by it (DateTimeField, ledger 1770).
//
// `opening` counts the presses that open the field; use it as the picker's `key`
// too. A quick second press opens a new dialog, and the library then closes the
// first, which answers "dismissed" a moment later. Each opening has its own
// handler, so that late answer does not close the new dialog (#15712). Only a
// "dismissed" is ignored: when two presses come almost together the library can
// keep the first dialog, and a date chosen there is still the person's answer.
export function useAndroidPickerHandler<Event>(pick: (event: Event) => void, opening = 0): (event: Event) => void {
  const latest = useRef({ pick, opening });
  useLayoutEffect(() => { latest.current = { pick, opening }; });
  const steady = useCallback((event: Event) => {
    const dismissed = (event as { type?: string } | null | undefined)?.type === 'dismissed';
    if (latest.current.opening === opening || !dismissed) latest.current.pick(event);
  }, [opening]);
  return Platform.OS === 'android' ? steady : pick;
}
