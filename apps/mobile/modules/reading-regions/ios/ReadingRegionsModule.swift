import ExpoModulesCore
import UIKit

public final class ReadingRegionsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ReadingRegions")
    View(ReadingRegionsView.self) {
      Events("onRegionsChange")
    }
  }
}

// Measure a transparent sibling of the app, so adjusting a pane cannot
// change the geometry we measure. Frames include interaction margins.
public final class ReadingRegionsView: ExpoView {
  let onRegionsChange = EventDispatcher()
  private struct Regions: Equatable {
    let size: CGSize
    let verticalEdge: Int
    let divisions: [CGRect]
    let occlusions: [CGRect]
  }
  private var last: Regions?

  public override func layoutSubviews() {
    super.layoutSubviews()
    #if compiler(>=6.4)
    guard #available(iOS 27.1, *), window != nil, !bounds.isEmpty else { return }
    // UIKit observes these reads during layout. Folding can change a
    // division without changing the window's size or orientation.
    func frames(_ kind: UIView.ReservedRegion.Kind) -> [CGRect] {
      reservedRegions(kind: kind).compactMap { region in
        let frame = region.frame.intersection(bounds)
        guard region.isActive, !frame.isEmpty else { return nil }
        return frame.offsetBy(dx: -bounds.minX, dy: -bounds.minY)
      }
    }
    let next = Regions(size: bounds.size, verticalEdge: traitCollection.verticalBarEdge.rawValue,
                       divisions: frames(.division), occlusions: frames(.occlusion))
    guard next != last else { return }
    last = next
    func rect(_ r: CGRect) -> [String: CGFloat] {
      ["x": r.minX, "y": r.minY, "width": r.width, "height": r.height]
    }
    onRegionsChange([
      "width": bounds.width, "height": bounds.height, "verticalEdge": next.verticalEdge,
      "divisions": next.divisions.map(rect), "occlusions": next.occlusions.map(rect)
    ])
    #endif
  }
}
