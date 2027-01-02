import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

type StyleItem = { $: Record<string, string>; _: string };
type Styles = { resources: { $: Record<string, string>; style?: { $: { name: string; parent?: string }; item: StyleItem[] }[] } };

const require = createRequire(import.meta.url);
const { withAdvanceWidthText } = require('../../plugins/with-android-text-advance-width.js') as { withAdvanceWidthText: (styles: Styles) => Styles };

const styles = (): Styles => ({ resources: { $: {}, style: [
  { $: { name: 'AppTheme', parent: 'Theme.AppCompat.DayNight.NoActionBar' }, item: [{ $: { name: 'colorPrimary' }, _: '@color/colorPrimary' }] },
  { $: { name: 'Theme.App.SplashScreen', parent: 'Theme.SplashScreen' }, item: [] },
] } });
const appTheme = (value: Styles) => value.resources.style!.find((style) => style.$.name === 'AppTheme')!;

// Only the prebuild transform. That the words are drawn whole on Android 15 and
// later is the device proof on the pull request.
describe('Android text breaks its lines the way it was measured', () => {
  it('asks every text view of the app theme for advance widths, once', () => {
    const once = withAdvanceWidthText(styles());
    const twice = withAdvanceWidthText(once);
    const items = appTheme(twice).item.filter((item) => item.$.name === 'android:useBoundsForWidth');
    expect(items).toEqual([{ $: { name: 'android:useBoundsForWidth', 'tools:targetApi': '35' }, _: 'false' }]);
    expect(appTheme(twice).item.some((item) => item.$.name === 'colorPrimary')).toBe(true);
    expect(twice.resources.style!.find((style) => style.$.name === 'Theme.App.SplashScreen')!.item).toEqual([]);
  });

  it('is registered with the app', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(new URL('../../app.config.ts', import.meta.url), 'utf8')).toContain("'./plugins/with-android-text-advance-width.js'");
  });
});
