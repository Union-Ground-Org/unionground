package expo.modules.readingregions

import android.app.Activity
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Rect
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class ReadingRegionsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ReadingRegions")
    View(ReadingRegionsView::class) {
      Events("onRegionsChange")
    }
  }
}

/**
 * The Android half of the iPhone Duo's sensor: a transparent sibling of the
 * app that reports where a fold or hinge splits the app's own window. A flat
 * open display reports none, so it never gets a gap in the middle; a
 * half-open fold and a physical hinge always report theirs.
 */
class ReadingRegionsView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onRegionsChange by EventDispatcher<Map<String, Any>>()
  private var scope: CoroutineScope? = null
  private var folds: List<Rect> = emptyList()
  private var last: Map<String, Any>? = null

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val activity = appContext.currentActivity ?: return
    followPosture(activity, resources.configuration)
    scope?.cancel()
    scope = MainScope().also {
      it.launch {
        WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { info ->
          folds = info.displayFeatures.filterIsInstance<FoldingFeature>()
            .filter { fold -> fold.isSeparating || fold.occlusionType == FoldingFeature.OcclusionType.FULL }
            .map { fold -> fold.bounds }
          publish()
        }
      }
    }
  }

  override fun onDetachedFromWindow() {
    scope?.cancel()
    scope = null
    super.onDetachedFromWindow()
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    publish()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    // Quick Settings can change fontScale without pausing this activity.
    // RN 0.86's DeviceInfo only refreshes its cached scale on resume. Ask
    // just that module to compare and publish Dimensions, never resume the
    // host (which would also run the session check and dismiss windows).
    val react = appContext.reactContext as? ReactContext
    if (react != null && react.hasActiveReactInstance()) {
      (react.getNativeModule("DeviceInfo") as? LifecycleEventListener)?.onHostResume()
    }
    appContext.currentActivity?.let { followPosture(it, newConfig) }
  }

  // Phones and the narrow cover stay upright, as in the manifest. An open
  // foldable may turn, as the iPhone Duo does; Android 16 already allows it.
  private fun followPosture(activity: Activity, config: Configuration) {
    if (activity.isInMultiWindowMode) return
    val next = if (config.smallestScreenWidthDp >= OPEN_FOLDABLE_DP) {
      ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    } else {
      ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }
    if (activity.requestedOrientation != next) activity.requestedOrientation = next
  }

  // Fold bounds are in the window's pixels; the app lays out in this view's
  // density-independent ones.
  private fun publish() {
    if (width == 0 || height == 0) return
    val density = resources.displayMetrics.density
    val origin = IntArray(2)
    getLocationInWindow(origin)
    val divisions = folds.mapNotNull { fold ->
      val left = (fold.left - origin[0]).coerceIn(0, width)
      val right = (fold.right - origin[0]).coerceIn(0, width)
      val top = (fold.top - origin[1]).coerceIn(0, height)
      val bottom = (fold.bottom - origin[1]).coerceIn(0, height)
      // A fold with no thickness still divides; one outside this window does not.
      if (right - left <= 0 && bottom - top <= 0) return@mapNotNull null
      mapOf(
        "x" to left / density, "y" to top / density,
        "width" to (right - left) / density, "height" to (bottom - top) / density,
      )
    }
    val next = mapOf(
      "width" to width / density, "height" to height / density,
      "divisions" to divisions, "occlusions" to emptyList<Any>(),
    )
    if (next == last) return
    last = next
    onRegionsChange(next)
  }

  private companion object {
    // The shortest side from which src/lib/readingRegions.ts uses the open layouts.
    const val OPEN_FOLDABLE_DP = 600
  }
}
