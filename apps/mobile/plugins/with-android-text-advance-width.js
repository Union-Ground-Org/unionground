// Android 15 and later break a text view's lines by the ink of its letters, not
// by their advance widths (TextView.useBoundsForWidth, on for apps that target
// API 35). React Native measures the same text by advance widths, so a text as
// wide as its words was one pixel short whenever its first letter leans left of
// its own box ("Wed", "jue"). Its last word then wrapped onto a line the view
// has no room for and was not drawn: "Wed, Mar 18, 2026 · 1:30 PM", its time
// zone gone. The app's theme asks every text view to break lines the way it was
// measured. Older Android versions ignore the value.
const { AndroidConfig, withAndroidStyles } = require('expo/config-plugins');

const NAME = 'android:useBoundsForWidth';

function withAdvanceWidthText(styles) {
  return AndroidConfig.Styles.assignStylesValue(styles, {
    add: true,
    parent: AndroidConfig.Styles.getAppThemeGroup(),
    name: NAME,
    value: 'false',
    targetApi: '35',
  });
}

function withAndroidTextAdvanceWidth(config) {
  return withAndroidStyles(config, (modConfig) => {
    modConfig.modResults = withAdvanceWidthText(modConfig.modResults);
    return modConfig;
  });
}

module.exports = withAndroidTextAdvanceWidth;
module.exports.withAdvanceWidthText = withAdvanceWidthText;
