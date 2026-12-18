import SwiftUI
import WidgetKit

@main
struct WhiskWidgets: WidgetBundle {
  var body: some Widget {
    OverviewWidget()
    DayWidget()
    UpNextWidget()
    InboxWidget()
  }
}
