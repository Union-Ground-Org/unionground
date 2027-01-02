// Android's tab bar can be GONE and still retain its old frame. React Native
// checks the view's pointer-events mode before traversing that frame.
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

const IMPORT = 'import com.google.android.material.bottomnavigation.BottomNavigationView';
const CLASS = ') : BottomNavigationView(context) {';
const PATCHED_IMPORT = `import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
${IMPORT}`;
const PATCHED_CLASS = `) : BottomNavigationView(context), ReactPointerEventsView {
    // Skip the hidden bar and its children even if its old bounds are still laid out.
    override val pointerEvents: PointerEvents
        get() = if (visibility == VISIBLE) PointerEvents.AUTO else PointerEvents.NONE
`;

function repairHiddenTabHitTesting(source) {
  const original = source.replace(PATCHED_IMPORT, IMPORT).replace(PATCHED_CLASS, CLASS);
  if (original.includes('ReactPointerEventsView') ||
      original.includes('com.facebook.react.uimanager.PointerEvents') ||
      original.split(IMPORT).length !== 2 || original.split(CLASS).length !== 2) {
    throw new Error('Android hidden tab hit testing: pinned react-native-screens anchors changed.');
  }
  const repaired = original.replace(IMPORT, PATCHED_IMPORT).replace(CLASS, PATCHED_CLASS);
  if (source !== original && source !== repaired) {
    throw new Error('Android hidden tab hit testing: existing patch is incomplete.');
  }
  return repaired;
}

function withAndroidHiddenTabHitTesting(config) {
  return withDangerousMod(config, ['android', async (modConfig) => {
    const manifest = require.resolve('react-native-screens/package.json', {
      paths: [modConfig.modRequest.projectRoot],
    });
    const nativeFile = path.join(path.dirname(manifest),
      'android/src/main/java/com/swmansion/rnscreens/gamma/tabs/container/CustomBottomNavigationView.kt');
    const source = fs.readFileSync(nativeFile, 'utf8');
    const repaired = repairHiddenTabHitTesting(source);
    if (repaired !== source) fs.writeFileSync(nativeFile, repaired);
    return modConfig;
  }]);
}

module.exports = withAndroidHiddenTabHitTesting;
module.exports.repairHiddenTabHitTesting = repairHiddenTabHitTesting;
