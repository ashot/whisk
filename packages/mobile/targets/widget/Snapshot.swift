import Foundation
import WidgetKit

// The snapshot the app writes into the shared App Group (lib/widgets.ts and
// lib/widgetSnapshot.ts). Every widget renders from it alone: the extension
// never reaches the network, so what shows is what the phone has.

let appGroup = "group.com.ashotp.tersemail"
let snapshotKey = "snapshot"

struct MailThread: Codable, Hashable, Identifiable {
  let id: String
  let from: String
  let subject: String
  let snippet: String
  let at: Double
  let unread: Bool
  let starred: Bool
  let hue: Double

  var date: Date { Date(timeIntervalSince1970: at / 1000) }
  var url: URL { link("thread/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)") }
}

struct CalEvent: Codable, Hashable, Identifiable {
  let id: String
  let title: String
  let start: Double
  let end: Double
  let allDay: Bool
  let color: String
  let colorDark: String
  let location: String?
  let join: String?
  let response: String?

  var startDate: Date { Date(timeIntervalSince1970: start / 1000) }
  var endDate: Date { Date(timeIntervalSince1970: end / 1000) }
  var url: URL { link("event/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)") }
  var asksReply: Bool { response == "needsAction" }

  func live(at now: Date) -> Bool { !allDay && startDate <= now && endDate > now }
  func over(at now: Date) -> Bool { endDate <= now }
  func on(day: Date) -> Bool {
    let cal = Calendar.current
    let dayStart = cal.startOfDay(for: day)
    let dayEnd = cal.date(byAdding: .day, value: 1, to: dayStart)!
    // A zero-length event (a deadline) is a point on the day it starts.
    return startDate < dayEnd && (endDate > dayStart || startDate >= dayStart)
  }
}

struct Mail: Codable, Hashable {
  let unread: Int
  let total: Int
  let threads: [MailThread]
}

struct Snapshot: Codable, Hashable {
  let v: Int
  let signedIn: Bool
  let mail: Mail
  let events: [CalEvent]

  static let empty = Snapshot(v: 1, signedIn: false, mail: Mail(unread: 0, total: 0, threads: []), events: [])

  static func load() -> Snapshot? {
    guard
      let json = UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey),
      let data = json.data(using: .utf8)
    else { return nil }
    return try? JSONDecoder().decode(Snapshot.self, from: data)
  }

  /// Today's events, all-day first, then by start.
  func events(on day: Date) -> [CalEvent] {
    events.filter { $0.on(day: day) }.sorted {
      $0.allDay != $1.allDay ? $0.allDay : ($0.start, $0.end) < ($1.start, $1.end)
    }
  }

  func timed(on day: Date) -> [CalEvent] { events(on: day).filter { !$0.allDay } }

  /// The meeting happening now or next, as the app's next meeting bar picks
  /// it: one running wins over the next until that is under 5 minutes away.
  func next(after now: Date) -> CalEvent? {
    let candidates = events.filter { !$0.allDay && $0.endDate > now }.sorted { $0.start < $1.start }
    let live = candidates.filter { $0.startDate <= now }
    let upcoming = candidates.first { $0.startDate > now }
    if let upcoming, live.isEmpty || upcoming.startDate.timeIntervalSince(now) <= 5 * 60 { return upcoming }
    return live.last
  }

  /// Events still ahead (or running) from `now`, through the snapshot's horizon.
  func upcoming(after now: Date, limit: Int) -> [CalEvent] {
    let today = Calendar.current.startOfDay(for: now)
    return Array(
      events.filter { $0.allDay ? $0.endDate > today : $0.endDate > now }.prefix(limit))
  }
}

func link(_ path: String) -> URL { URL(string: "tersemail://\(path)")! }
let inboxURL = link("")
let calendarURL = link("calendar")

func calendarURL(day: Date) -> URL {
  let f = DateFormatter()
  f.calendar = Calendar(identifier: .gregorian)
  f.dateFormat = "yyyy-MM-dd"
  return link("calendar?day=\(f.string(from: day))")
}

// MARK: - Timeline

struct WhiskEntry: TimelineEntry {
  let date: Date
  let snapshot: Snapshot
  /// Placeholder and gallery previews draw sample data, redacted or not.
  var preview = false
}

struct WhiskProvider: TimelineProvider {
  func placeholder(in context: Context) -> WhiskEntry {
    WhiskEntry(date: .now, snapshot: .sample, preview: true)
  }

  func getSnapshot(in context: Context, completion: @escaping (WhiskEntry) -> Void) {
    let snap = Snapshot.load()
    let usable = snap.map { $0.signedIn && ($0.mail.total > 0 || !$0.events.isEmpty) } ?? false
    completion(WhiskEntry(date: .now, snapshot: usable ? snap! : .sample, preview: !usable && context.isPreview))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<WhiskEntry>) -> Void) {
    let snap = Snapshot.load() ?? .empty
    let now = Date.now
    let dates = Self.redrawDates(for: snap, from: now)
    let entries = dates.map { WhiskEntry(date: $0, snapshot: snap) }
    // The app reloads the timeline whenever its data changes; this policy
    // only keeps the clock-driven parts (next meeting, the now line) moving.
    completion(Timeline(entries: entries, policy: .after(dates.last ?? now.addingTimeInterval(3600))))
  }

  /// When the picture changes with no new data: each event's start and end,
  /// five-minute steps through the next three hours (for "in 12 min" and the
  /// now line), and midnight, when today becomes tomorrow.
  static func redrawDates(for snap: Snapshot, from now: Date) -> [Date] {
    let cal = Calendar.current
    let horizon = now.addingTimeInterval(12 * 3600)
    var dates: Set<Date> = [now]
    for e in snap.events where !e.allDay {
      for d in [e.startDate.addingTimeInterval(-5 * 60), e.startDate, e.endDate] where d > now && d < horizon {
        dates.insert(d)
      }
    }
    let base = cal.date(bySetting: .second, value: 0, of: now) ?? now
    let minute = cal.component(.minute, from: base)
    var step = cal.date(byAdding: .minute, value: 5 - minute % 5, to: base)!
    while step < now.addingTimeInterval(3 * 3600) {
      dates.insert(step)
      step = step.addingTimeInterval(5 * 60)
    }
    if let midnight = cal.date(byAdding: .day, value: 1, to: cal.startOfDay(for: now)) {
      dates.insert(midnight)
    }
    return dates.sorted().prefix(90).map { $0 }
  }
}

// MARK: - Formatting

extension Date {
  /// "9:30 AM"
  var clockFull: String { formatted(date: .omitted, time: .shortened) }
  /// "9a", "2:30p": the tightest form, for the lock screen.
  var clockTiny: String {
    let cal = Calendar.current
    let h = cal.component(.hour, from: self)
    let m = cal.component(.minute, from: self)
    let uses24 = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: .current)?.contains("a") == false
    if uses24 { return m == 0 ? "\(h)" : String(format: "%d:%02d", h, m) }
    let h12 = h % 12 == 0 ? 12 : h % 12
    let suffix = h < 12 ? "a" : "p"
    return m == 0 ? "\(h12)\(suffix)" : String(format: "%d:%02d%@", h12, m, suffix)
  }
  /// "now", "3m", "Tue", "Dec 4": how the inbox row dates mail.
  func mailAge(now: Date) -> String {
    let cal = Calendar.current
    if cal.isDate(self, inSameDayAs: now) { return clockFull }
    if let days = cal.dateComponents([.day], from: cal.startOfDay(for: self), to: cal.startOfDay(for: now)).day, days < 7 {
      return formatted(.dateTime.weekday(.abbreviated))
    }
    return formatted(.dateTime.month(.abbreviated).day())
  }
}

/// "in 12 min", "in 1 hr 5 min", "now", "ends in 20 min".
func eventWhen(_ e: CalEvent, now: Date) -> String {
  if e.allDay { return "All day" }
  if e.live(at: now) {
    return "Now · until \(e.endDate.clockFull)"
  }
  let mins = Int((e.startDate.timeIntervalSince(now) / 60).rounded(.up))
  if mins <= 0 { return "Now" }
  if mins < 60 { return "In \(mins) min" }
  if Calendar.current.isDate(e.startDate, inSameDayAs: now) {
    let h = mins / 60, m = mins % 60
    if h < 3 { return m == 0 ? "In \(h) hr" : "In \(h) hr \(m) min" }
    return e.startDate.clockFull
  }
  return dayLabel(e.startDate, now: now) + " " + e.startDate.clockFull
}

func dayLabel(_ day: Date, now: Date) -> String {
  let cal = Calendar.current
  if cal.isDate(day, inSameDayAs: now) { return "Today" }
  if let tomorrow = cal.date(byAdding: .day, value: 1, to: now), cal.isDate(day, inSameDayAs: tomorrow) { return "Tomorrow" }
  return day.formatted(.dateTime.weekday(.wide))
}

/// "9–9:30a", "11:30a–1p"
func timeRange(_ e: CalEvent) -> String {
  e.allDay ? "All day" : "\(e.startDate.clockTiny)–\(e.endDate.clockTiny)"
}
