import ExpoModulesCore
import UIKit

// #13762: on iPhone with iOS 26 and later
// the phone's + sits in UIKit's bottom accessory above the system tab bar, and
// one tap opens iPhone's own menu of the things the person may add. UIKit
// draws the menu, its dimming, Reduce Motion, VoiceOver's list and Back
// (Escape on a keyboard), so this view only builds the menu from what the
// JavaScript chooser decided and reports which choice was taken.

struct PlusMenuChoice: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  /// Marks the screen's usual add; drawn as a heading over that choice.
  @Field var subtitle: String? = nil
  @Field var systemImage: String? = nil
  /// Choices in another section are drawn past a thin line (record #13905's
  /// App feedback choice goes there).
  @Field var section: String = "add"
}

public final class PlusMenuModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PlusMenu")

    View(PlusMenuButtonView.self) {
      Events("onSelectChoice", "onMenuOpenChange")

      Prop("choices") { (view, choices: [PlusMenuChoice]) in
        view.choices = choices
      }

      Prop("label") { (view, label: String) in
        view.label = label
      }

      Prop("title") { (view, title: String?) in
        view.title = title
      }

      Prop("tint") { (view, tint: UIColor?) in
        view.tint = tint
      }
    }
  }
}

/// A system button whose tap shows its menu, and which tells the view when the
/// menu opens and closes so + can turn into × and the strip can step aside.
final class PlusMenuSystemButton: UIButton {
  var onMenuOpenChange: ((Bool) -> Void)?

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    super.contextMenuInteraction(interaction, willDisplayMenuFor: configuration, animator: animator)
    onMenuOpenChange?(true)
  }

  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: UIContextMenuInteractionAnimating?
  ) {
    super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
    onMenuOpenChange?(false)
  }
}

public final class PlusMenuButtonView: ExpoView {
  let onSelectChoice = EventDispatcher()
  let onMenuOpenChange = EventDispatcher()

  private let button = PlusMenuSystemButton(type: .system)
  private var open = false

  var choices: [PlusMenuChoice] = [] {
    didSet { rebuildMenu() }
  }

  var label: String = "" {
    didSet { button.accessibilityLabel = label }
  }

  var title: String? {
    didSet { restyle() }
  }

  var tint: UIColor? {
    didSet { restyle() }
  }

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    button.translatesAutoresizingMaskIntoConstraints = false
    button.showsMenuAsPrimaryAction = true
    // The first choice, the screen's usual add, sits nearest the button and
    // so nearest the thumb.
    button.preferredMenuElementOrder = .priority
    button.accessibilityTraits = .button
    button.onMenuOpenChange = { [weak self] isOpen in
      guard let self, self.open != isOpen else { return }
      self.open = isOpen
      self.restyle()
      self.onMenuOpenChange(["open": isOpen])
    }
    addSubview(button)
    NSLayoutConstraint.activate([
      button.topAnchor.constraint(equalTo: topAnchor),
      button.bottomAnchor.constraint(equalTo: bottomAnchor),
      button.leadingAnchor.constraint(equalTo: leadingAnchor),
      button.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    restyle()
  }

  private func restyle() {
    var configuration = UIButton.Configuration.plain()
    configuration.image = UIImage(
      systemName: open ? "xmark" : "plus",
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)
    )
    configuration.imagePadding = 8
    if let title, !title.isEmpty {
      var text = AttributedString(title)
      text.font = UIFontMetrics(forTextStyle: .body).scaledFont(
        for: UIFont.systemFont(ofSize: 16, weight: .semibold),
        maximumPointSize: 22
      )
      configuration.attributedTitle = text
      configuration.titleLineBreakMode = .byTruncatingTail
    }
    configuration.baseForegroundColor = tint
    button.configuration = configuration
  }

  private func rebuildMenu() {
    // Each section is one inline group, and UIKit draws a thin line between
    // groups. The screen's usual add is a group of its own under a small
    // heading ("Usual here"): UIKit reads an item's second line into its name,
    // so the mark is a heading and the choice keeps its plain name everywhere.
    var sections: [(key: String, title: String, items: [UIMenuElement])] = []
    for choice in choices {
      let id = choice.id
      let image = choice.systemImage.flatMap { UIImage(systemName: $0) }
      let action = UIAction(title: choice.title, image: image) { [weak self] _ in
        self?.onSelectChoice(["id": id])
      }
      let key = choice.subtitle.map { "usual:\($0)" } ?? choice.section
      if let index = sections.firstIndex(where: { $0.key == key }) {
        sections[index].items.append(action)
      } else {
        sections.append((key: key, title: choice.subtitle ?? "", items: [action]))
      }
    }
    let groups = sections.map { UIMenu(title: $0.title, options: .displayInline, children: $0.items) as UIMenuElement }
    button.menu = sections.count == 1 && sections[0].title.isEmpty
      ? UIMenu(title: "", children: sections[0].items)
      : UIMenu(title: "", children: groups)
  }
}
