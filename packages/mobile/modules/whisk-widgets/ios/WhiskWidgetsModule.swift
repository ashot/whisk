import ExpoModulesCore
import WidgetKit

// The app's half of the widgets: it writes the snapshot the extension reads
// (targets/widget/Snapshot.swift) into their shared App Group, then asks
// WidgetKit to redraw. A reload asked by the app in front does not count
// against the widgets' refresh budget.
public class WhiskWidgetsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WhiskWidgets")

    Function("write") { (group: String, key: String, value: String) -> Bool in
      guard let defaults = UserDefaults(suiteName: group) else { return false }
      defaults.set(value, forKey: key)
      return true
    }

    Function("reload") {
      WidgetCenter.shared.reloadAllTimelines()
    }
  }
}
