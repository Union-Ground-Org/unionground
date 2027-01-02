// When Tab leaves a scroll view, React Native 0.86 first looks for a control it
// has clipped away. It searches its own tree, which knows whether a control can
// be focused but not whether it is greyed. With a greyed button last on the page
// it answered with that button, Android could not focus it, and Tab stayed where
// it was: in "Add a comment…" on a task and on the last New status choice in the
// Casework hub (A11Y-UNIONGROUND-ANDROID-TAB-KEY-STUCK-BEFORE-A-GREYED-BUTTON-20261231).
// The app's scroll views drop such an answer for the next control Android itself
// finds outside. A clipped control that can be used is still found, but not one that
// lies beyond a greyed one: a FlatList, or removeClippedSubviews, whose rows can be
// greyed needs the search repeated from there (today only the state picker clips).
const { withMainApplication } = require('expo/config-plugins');

const ANCHOR = '        PackageList(this).packages.apply {\n';
// First in the list: React Native asks the packages in order and takes the
// first that knows the name.
const PACKAGE = `${ANCHOR}          add(0, TabPastGreyedButtons)
`;
const SCROLL_VIEWS = `
/** Added by plugins/with-android-tab-past-greyed-buttons.js. */
internal object TabPastGreyedButtons : com.facebook.react.ReactPackage, com.facebook.react.ViewManagerOnDemandReactPackage {
  private val managers = mapOf<String, () -> com.facebook.react.uimanager.ViewManager<*, *>>(
    com.facebook.react.views.scroll.ReactScrollViewManager.REACT_CLASS to { Down() },
    com.facebook.react.views.scroll.ReactHorizontalScrollViewManager.REACT_CLASS to { Across() },
  )

  override fun getViewManagerNames(reactContext: com.facebook.react.bridge.ReactApplicationContext) = managers.keys
  override fun createViewManager(reactContext: com.facebook.react.bridge.ReactApplicationContext, viewManagerName: String) =
    managers[viewManagerName]?.invoke()
  override fun createViewManagers(reactContext: com.facebook.react.bridge.ReactApplicationContext) =
    emptyList<com.facebook.react.uimanager.ViewManager<*, *>>()
  @Deprecated("Named by ReactPackage; this package has no modules.")
  override fun createNativeModules(reactContext: com.facebook.react.bridge.ReactApplicationContext) =
    emptyList<com.facebook.react.bridge.NativeModule>()

  private class Down : com.facebook.react.views.scroll.ReactScrollViewManager() {
    override fun createViewInstance(context: com.facebook.react.uimanager.ThemedReactContext) = DownView(context)
  }

  private class Across : com.facebook.react.views.scroll.ReactHorizontalScrollViewManager() {
    override fun createViewInstance(context: com.facebook.react.uimanager.ThemedReactContext) = AcrossView(context)
  }

  class DownView(context: android.content.Context) : com.facebook.react.views.scroll.ReactScrollView(context) {
    override fun focusSearch(focused: android.view.View, direction: Int): android.view.View? {
      val next = super.focusSearch(focused, direction)
      return if (next == null || next.isEnabled) next else parent?.focusSearch(focused, direction)
    }
  }

  class AcrossView(context: android.content.Context) : com.facebook.react.views.scroll.ReactHorizontalScrollView(context) {
    override fun focusSearch(focused: android.view.View, direction: Int): android.view.View? {
      val next = super.focusSearch(focused, direction)
      return if (next == null || next.isEnabled) next else parent?.focusSearch(focused, direction)
    }
  }
}
`;

function tabPastGreyedButtons(source) {
  if (source.includes(PACKAGE) && source.includes(SCROLL_VIEWS)) return source;
  if (source.includes('TabPastGreyedButtons') || source.split(ANCHOR).length !== 2) {
    throw new Error('Android Tab past greyed buttons: the generated MainApplication.kt changed.');
  }
  return source.replace(ANCHOR, PACKAGE) + SCROLL_VIEWS;
}

function withAndroidTabPastGreyedButtons(config) {
  return withMainApplication(config, (modConfig) => {
    modConfig.modResults.contents = tabPastGreyedButtons(modConfig.modResults.contents);
    return modConfig;
  });
}

module.exports = withAndroidTabPastGreyedButtons;
module.exports.tabPastGreyedButtons = tabPastGreyedButtons;
module.exports.SCROLL_VIEWS = SCROLL_VIEWS;
