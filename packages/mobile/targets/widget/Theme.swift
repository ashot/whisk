import SwiftUI
import WidgetKit

// The reading room on a widget: the family palette (@platform/design), paper
// warm light, ink warm dark, one vermilion accent spent only where attention
// goes. Headings set in the system serif, the nearest face to Newsreader a
// widget can draw without bundling fonts.

struct Palette {
  let bg, raised, ink, muted, faint, rule, accent, star: Color

  static let light = Palette(
    bg: Color(hex: "#f6f3ec"), raised: Color(hex: "#fdfbf6"), ink: Color(hex: "#201c17"),
    muted: Color(hex: "#6b6355"), faint: Color(hex: "#8a806c"), rule: Color(hex: "#e4ddce"),
    accent: Color(hex: "#c93a0e"), star: Color(hex: "#c98a0e"))
  static let dark = Palette(
    bg: Color(hex: "#161310"), raised: Color(hex: "#1e1a15"), ink: Color(hex: "#ece5d8"),
    muted: Color(hex: "#a49a8a"), faint: Color(hex: "#8f8676"), rule: Color(hex: "#2b261f"),
    accent: Color(hex: "#ef5a24"), star: Color(hex: "#d9a940"))
}

private struct PaletteKey: EnvironmentKey {
  static let defaultValue = Palette.light
}

extension EnvironmentValues {
  var palette: Palette {
    get { self[PaletteKey.self] }
    set { self[PaletteKey.self] = newValue }
  }
}

extension Color {
  init(hex: String) {
    var s = hex.trimmingCharacters(in: .whitespaces)
    if s.hasPrefix("#") { s.removeFirst() }
    var v: UInt64 = 0
    Scanner(string: s).scanHexInt64(&v)
    if s.count == 3 {
      let r = (v >> 8) & 0xF, g = (v >> 4) & 0xF, b = v & 0xF
      self.init(red: Double(r * 17) / 255, green: Double(g * 17) / 255, blue: Double(b * 17) / 255)
    } else {
      self.init(
        red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
  }
}

extension Font {
  static func serif(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
    .system(size: size, weight: weight, design: .serif)
  }
  static func ui(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
    .system(size: size, weight: weight)
  }
}

/// Paints the widget's paper and hands the palette for the current
/// appearance to everything inside.
struct Paper<Content: View>: View {
  @Environment(\.colorScheme) private var scheme
  @ViewBuilder var content: Content

  var body: some View {
    let p = scheme == .dark ? Palette.dark : Palette.light
    content
      .environment(\.palette, p)
      .foregroundStyle(p.ink)
      .containerBackground(for: .widget) { p.bg }
  }
}

/// A widget on the lock screen, StandBy's dimmed night mode, or a tinted
/// home screen draws without its own colors.
struct Accessory<Content: View>: View {
  @ViewBuilder var content: Content
  var body: some View {
    content.containerBackground(for: .widget) { Color.clear }
  }
}

// MARK: - Shared pieces

struct CalendarSwatch: View {
  @Environment(\.colorScheme) private var scheme
  @Environment(\.widgetRenderingMode) private var mode
  let event: CalEvent
  var width: CGFloat = 3

  var body: some View {
    RoundedRectangle(cornerRadius: width / 2)
      .fill(mode == .fullColor ? event.tint(scheme) : Color.primary.opacity(0.6))
      .frame(width: width)
  }
}

extension CalEvent {
  func tint(_ scheme: ColorScheme) -> Color { Color(hex: scheme == .dark ? colorDark : color) }
}

struct SenderDot: View {
  @Environment(\.colorScheme) private var scheme
  let thread: MailThread
  var size: CGFloat = 22

  var body: some View {
    // The app paints hsl(h, 46%, 42%) light and hsl(h, 38%, 62%) dark.
    let dark = scheme == .dark
    Circle()
      .fill(Color(hue: thread.hue / 360, saturation: dark ? 0.38 : 0.46, lightness: dark ? 0.62 : 0.42))
      .frame(width: size, height: size)
      .overlay(
        Text(initial(thread.from))
          .font(.ui(size * 0.46, .semibold))
          .foregroundStyle(dark ? Palette.dark.bg : Palette.light.raised)
      )
  }

  private func initial(_ name: String) -> String {
    name.first.map { String($0).uppercased() } ?? "?"
  }
}

extension Color {
  /// HSL to SwiftUI's HSB.
  init(hue: Double, saturation: Double, lightness: Double) {
    let v = lightness + saturation * min(lightness, 1 - lightness)
    let s = v == 0 ? 0 : 2 * (1 - lightness / v)
    self.init(hue: hue, saturation: s, brightness: v)
  }
}

struct Heading: View {
  @Environment(\.palette) private var p
  let title: String
  var detail: String? = nil
  var accentDetail = false

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 6) {
      Text(title).font(.serif(15, .semibold))
      Spacer(minLength: 4)
      if let detail {
        Text(detail)
          .font(.ui(11, .medium))
          .foregroundStyle(accentDetail ? p.accent : p.muted)
          .widgetAccentable(accentDetail)
      }
    }
    .lineLimit(1)
  }
}

struct EmptyLine: View {
  @Environment(\.palette) private var p
  let text: String
  var body: some View {
    Text(text).font(.serif(13).italic()).foregroundStyle(p.muted)
  }
}

struct SignedOut: View {
  @Environment(\.palette) private var p
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("Whisk").font(.serif(17, .semibold))
      Text("Open Whisk and sign in to see your mail and calendar here.")
        .font(.ui(12)).foregroundStyle(p.muted)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

// MARK: - Sample data for the gallery and placeholders

extension Snapshot {
  static var sample: Snapshot {
    let cal = Calendar.current
    let now = Date.now
    let day = cal.startOfDay(for: now)
    func at(_ h: Double, _ dayOffset: Int = 0) -> Double {
      (cal.date(byAdding: .day, value: dayOffset, to: day)!.timeIntervalSince1970 + h * 3600) * 1000
    }
    let hour = Double(cal.component(.hour, from: now)) + Double(cal.component(.minute, from: now)) / 60
    let base = max(8, min(hour.rounded(.down), 15))
    let ms = now.timeIntervalSince1970 * 1000
    return Snapshot(
      v: 1, signedIn: true,
      mail: Mail(unread: 3, total: 12, threads: [
        MailThread(id: "s1", from: "Maya Lin", subject: "Draft of the Q1 plan", snippet: "Left a few notes on the hiring section, mostly about timing.", at: ms - 6 * 60_000, unread: true, starred: false, hue: 24),
        MailThread(id: "s2", from: "Jonas, Priya 3", subject: "Offsite venue", snippet: "The second place can hold all of us on the 14th.", at: ms - 52 * 60_000, unread: true, starred: true, hue: 61),
        MailThread(id: "s3", from: "Stripe", subject: "Your December invoice", snippet: "Invoice #4021 for $240.00 is ready.", at: ms - 3 * 3_600_000, unread: true, starred: false, hue: 40),
        MailThread(id: "s4", from: "Theo Park", subject: "Re: launch checklist", snippet: "Done on my side. Copy is final.", at: ms - 26 * 3_600_000, unread: false, starred: false, hue: 80),
        MailThread(id: "s5", from: "Ana Ruiz", subject: "Dinner Thursday?", snippet: "We could do 7 at the usual place.", at: ms - 50 * 3_600_000, unread: false, starred: false, hue: 33),
        MailThread(id: "s6", from: "GitHub", subject: "Your weekly digest", snippet: "4 pull requests merged this week.", at: ms - 74 * 3_600_000, unread: false, starred: false, hue: 52),
      ]),
      events: [
        CalEvent(id: "e0", title: "Ana's birthday", start: at(0), end: at(24), allDay: true, color: "#3d7a44", colorDark: "#6aa872", location: nil, join: nil, response: nil),
        CalEvent(id: "e1", title: "Standup", start: at(base + 0.5), end: at(base + 0.75), allDay: false, color: "#4a6fa5", colorDark: "#7d9fd0", location: nil, join: "https://meet.google.com/x", response: nil),
        CalEvent(id: "e2", title: "Design review", start: at(base + 1.5), end: at(base + 2.5), allDay: false, color: "#c93a0e", colorDark: "#ef5a24", location: "Studio", join: nil, response: nil),
        CalEvent(id: "e3", title: "Lunch with Theo", start: at(base + 3), end: at(base + 4), allDay: false, color: "#3d7a44", colorDark: "#6aa872", location: "Tartine", join: nil, response: "needsAction"),
        CalEvent(id: "e4", title: "1:1 Maya", start: at(base + 5), end: at(base + 5.5), allDay: false, color: "#4a6fa5", colorDark: "#7d9fd0", location: nil, join: "https://meet.google.com/y", response: nil),
        CalEvent(id: "e5", title: "Planning", start: at(10, 1), end: at(11, 1), allDay: false, color: "#4a6fa5", colorDark: "#7d9fd0", location: nil, join: nil, response: nil),
        CalEvent(id: "e6", title: "Dentist", start: at(15, 1), end: at(16, 1), allDay: false, color: "#8a6a2e", colorDark: "#c9a35e", location: nil, join: nil, response: nil),
      ])
  }
}
