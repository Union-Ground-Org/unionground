// The two screens of some foldables have different densities. Without
// `density` in configChanges, Android restarts the activity when such a phone
// folds, and an unsent draft and the open page go with it (#15462). The same
// happens when the person changes the system text size and `fontScale` is
// missing: the activity restarts, and an open window and what was typed go
// with it (#16082). Expo's template already keeps the activity through the
// size changes.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

function keepThroughFold(manifest) {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifest);
  const changes = (activity.$['android:configChanges'] ?? '').split('|').filter(Boolean);
  for (const needed of ['screenSize', 'smallestScreenSize', 'screenLayout', 'orientation', 'density', 'fontScale']) {
    if (!changes.includes(needed)) changes.push(needed);
  }
  activity.$['android:configChanges'] = changes.join('|');
  return manifest;
}

module.exports = (config) => withAndroidManifest(config, (modConfig) => {
  modConfig.modResults = keepThroughFold(modConfig.modResults);
  return modConfig;
});
module.exports.keepThroughFold = keepThroughFold;
