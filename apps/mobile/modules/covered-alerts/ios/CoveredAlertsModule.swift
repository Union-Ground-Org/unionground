import ExpoModulesCore
import UIKit

// The app lock (#16084). React Native shows each alert in a window of its own
// above everything else, so the lock cannot lie over it. Under the lock that
// window is hidden, unanswered; it comes back when the same person has the app
// again, and goes for good when they have signed out.
private enum CoveredAlerts {
  private static var windows: [UIWindow] = []

  static func set(covered: Bool, keep: Bool) {
    if covered {
      let open = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).filter {
        !$0.isHidden && $0.windowLevel >= .alert && $0.rootViewController?.presentedViewController is UIAlertController
      }
      open.forEach { $0.isHidden = true }
      windows += open
      return
    }
    let due = windows
    windows = []
    for window in due {
      if keep { window.makeKeyAndVisible() } else { window.rootViewController?.dismiss(animated: false) }
    }
  }
}

public final class CoveredAlertsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CoveredAlerts")

    AsyncFunction("coverAlertsAsync") { (covered: Bool, keep: Bool) in
      CoveredAlerts.set(covered: covered, keep: keep)
    }.runOnQueue(.main)
  }
}
