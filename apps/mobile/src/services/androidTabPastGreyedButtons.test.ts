import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

const requireHere = createRequire(import.meta.url);
const { tabPastGreyedButtons } = requireHere('../../plugins/with-android-tab-past-greyed-buttons.js') as { tabPastGreyedButtons: (source: string) => string };
const { sendWritesOnce } = requireHere('../../plugins/with-android-send-writes-once.js') as { sendWritesOnce: (source: string) => string };
const generated = `package org.unionground.app

import com.facebook.react.PackageList
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        }
    )
  }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}
`;
const reactNative = (file: string) => readFileSync(requireHere.resolve('react-native/package.json').replace('package.json', `ReactAndroid/src/main/${file}`), 'utf8');

// Only what prebuild writes. How Tab moves was run on Android's own focus code
// with these classes (#17019); a real phone shows it in the app.
describe('Android Tab goes past a greyed button (#17019)', () => {
  it('puts its scroll views before React Native’s, once', () => {
    const once = tabPastGreyedButtons(generated);
    expect(tabPastGreyedButtons(once)).toBe(once);
    expect(once).toContain('PackageList(this).packages.apply {\n          add(0, TabPastGreyedButtons)\n');
    expect(once.match(/if \(next == null \|\| next\.isEnabled\) next else parent\?\.focusSearch\(focused, direction\)/g)).toHaveLength(2);
  });

  it('shares the generated file with the other plugin in either order', () => {
    for (const both of [tabPastGreyedButtons(sendWritesOnce(generated)), sendWritesOnce(tabPastGreyedButtons(generated))]) {
      expect(both).toContain('add(0, TabPastGreyedButtons)');
      expect(both).toContain('.addInterceptor(SendWritesOnce)');
    }
  });

  it('stops the build when the generated file no longer has the place for it', () => {
    expect(() => tabPastGreyedButtons(generated.replace('packages.apply {', 'packages.also {'))).toThrow('MainApplication.kt changed');
    expect(() => tabPastGreyedButtons(tabPastGreyedButtons(generated).replace('add(0, ', 'add('))).toThrow('MainApplication.kt changed');
  });

  it('is registered with the app', () => {
    expect(readFileSync(new URL('../../app.config.ts', import.meta.url), 'utf8')).toContain("'./plugins/with-android-tab-past-greyed-buttons.js'");
  });

  // When this fails, React Native has changed its search: check whether the plugin can go.
  it('is still needed: React Native’s search does not ask whether a control is greyed', () => {
    const search = reactNative('jni/react/fabric/FocusOrderingHelper.cpp');
    expect(search).toContain('props->focusable || props->accessible');
    expect(search).not.toMatch(/enabled|disabled|accessibilityState/i);
    expect(reactNative('java/com/facebook/react/views/scroll/ReactScrollView.java')).toContain('findNextFocusableView(this, focused, direction)');
  });
});
