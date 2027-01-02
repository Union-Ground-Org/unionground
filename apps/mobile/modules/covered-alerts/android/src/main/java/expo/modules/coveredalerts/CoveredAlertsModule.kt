package expo.modules.coveredalerts

import android.os.Handler
import android.os.Looper
import androidx.fragment.app.DialogFragment
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.fragment.app.FragmentManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// The app lock (#16084): an open alert stands above it. Under the lock the
// alert is hidden, unanswered; it comes back for the same person, and closes
// when they have signed out.
class CoveredAlertsModule : Module() {
  private val main = Handler(Looper.getMainLooper())

  // DialogFragment.onStart calls show() again after a trip to the background.
  // Hide only React Native's Alert, including one committed after the cover.
  private var coveredManager: FragmentManager? = null
  private var alertsCovered = false
  private val alerts = object : FragmentManager.FragmentLifecycleCallbacks() {
    override fun onFragmentStarted(fm: FragmentManager, f: Fragment) {
      if (fm === coveredManager) reactAlert(f)?.dialog?.hide()
    }
  }

  private fun reactAlert(fragment: Fragment): DialogFragment? =
    (fragment as? DialogFragment)?.takeIf { it.tag == "com.facebook.catalyst.react.dialog.DialogModule" }

  private fun coverAlerts(covered: Boolean, keep: Boolean) {
    alertsCovered = covered
    val manager = (appContext.currentActivity as? FragmentActivity)?.supportFragmentManager ?: coveredManager
    coveredManager?.unregisterFragmentLifecycleCallbacks(alerts)
    coveredManager = if (covered) manager else null
    coveredManager?.registerFragmentLifecycleCallbacks(alerts, false)
    manager?.fragments?.mapNotNull(::reactAlert)?.forEach { alert ->
      when {
        !keep -> alert.dismissAllowingStateLoss()
        covered -> alert.dialog?.hide()
        !alert.isRemoving -> alert.dialog?.show()
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("CoveredAlerts")

    AsyncFunction("coverAlertsAsync") { covered: Boolean, keep: Boolean ->
      coverAlerts(covered, keep)
    }.runOnQueue(Queues.MAIN)

    OnActivityEntersForeground {
      // A cover raised while paused may have found no attached activity.
      main.post { if (alertsCovered) coverAlerts(true, true) }
    }

    OnDestroy {
      main.post {
        coveredManager?.unregisterFragmentLifecycleCallbacks(alerts)
        coveredManager = null
      }
    }
  }
}
