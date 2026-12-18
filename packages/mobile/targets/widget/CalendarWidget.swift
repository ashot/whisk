import SwiftUI
import WidgetKit

// Up Next: the meeting happening now or next, then what follows. Each event
// opens in the app; the rest opens the calendar on today.

struct UpNextWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "WhiskUpNext", provider: WhiskProvider()) { entry in
      UpNextView(entry: entry)
    }
    .configurationDisplayName("Up Next")
    .description("Your next meeting and the ones after it.")
    .supportedFamilies([
      .systemSmall, .systemMedium, .systemLarge,
      .accessoryCircular, .accessoryRectangular, .accessoryInline,
    ])
  }
}

struct UpNextView: View {
  @Environment(\.widgetFamily) private var family
  let entry: WhiskEntry

  var body: some View {
    let snap = entry.snapshot
    let now = entry.date
    let next = snap.next(after: now)
    switch family {
    case .accessoryCircular:
      Accessory { NextCircular(event: next, now: now) }.widgetURL(next?.url ?? calendarURL)
    case .accessoryRectangular:
      Accessory { NextRectangular(snap: snap, now: now) }.widgetURL(next?.url ?? calendarURL)
    case .accessoryInline:
      Accessory { NextInline(event: next, now: now) }.widgetURL(next?.url ?? calendarURL)
    default:
      Paper {
        if !snap.signedIn { SignedOut() } else {
          switch family {
          case .systemSmall: NextSmall(snap: snap, now: now)
          case .systemMedium: NextMedium(snap: snap, now: now)
          default: Agenda(snap: snap, now: now, rows: 9)
          }
        }
      }
      .widgetURL(family == .systemSmall ? (next?.url ?? calendarURL) : calendarURL)
      .redacted(reason: entry.preview ? .placeholder : [])
    }
  }
}

struct DateBadge: View {
  @Environment(\.palette) private var p
  let now: Date
  var size: CGFloat = 30

  var body: some View {
    VStack(alignment: .leading, spacing: -2) {
      Text(now.formatted(.dateTime.weekday(.abbreviated)).uppercased())
        .font(.ui(10, .semibold)).tracking(0.6).foregroundStyle(p.accent)
        .widgetAccentable()
      Text(now.formatted(.dateTime.day()))
        .font(.serif(size, .regular))
    }
  }
}

/// The meeting a small widget leads with: its time from now, title and place.
struct NextBlock: View {
  @Environment(\.palette) private var p
  let event: CalEvent
  let now: Date
  var titleSize: CGFloat = 17
  var titleLines = 2

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(eventWhen(event, now: now))
        .font(.ui(11, .semibold))
        .foregroundStyle(event.live(at: now) || event.startDate.timeIntervalSince(now) < 15 * 60 ? p.accent : p.muted)
        .widgetAccentable()
      HStack(alignment: .top, spacing: 6) {
        CalendarSwatch(event: event)
        VStack(alignment: .leading, spacing: 2) {
          Text(event.title).font(.serif(titleSize, .medium)).lineLimit(titleLines)
          Text(placeLine(event)).font(.ui(11)).foregroundStyle(p.muted).lineLimit(1)
        }
      }
      .fixedSize(horizontal: false, vertical: true)
    }
  }
}

func placeLine(_ e: CalEvent) -> String {
  var parts = [timeRange(e)]
  if let loc = e.location, !loc.hasPrefix("http") { parts.append(loc) }
  else if e.join != nil { parts.append("Video call") }
  return parts.joined(separator: " · ")
}

struct NextSmall: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date

  var body: some View {
    let next = snap.next(after: now)
    let later = snap.timed(on: now).filter { $0.startDate > (next?.startDate ?? now) }
    VStack(alignment: .leading, spacing: 0) {
      DateBadge(now: now, size: 26)
      Spacer(minLength: 4)
      if let next {
        NextBlock(event: next, now: now, titleSize: 15)
        Spacer(minLength: 2)
        Text(later.isEmpty ? (Calendar.current.isDate(next.startDate, inSameDayAs: now) ? "Last one today" : " ") : "\(later.count) more today")
          .font(.ui(10.5)).foregroundStyle(p.faint)
      } else {
        EmptyLine(text: "Nothing else this week.")
        Spacer(minLength: 0)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct NextMedium: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date

  var body: some View {
    let next = snap.next(after: now)
    let rest = snap.upcoming(after: now, limit: 12).filter { !$0.allDay && $0.id != next?.id && $0.startDate >= (next?.startDate ?? now) }
    HStack(alignment: .top, spacing: 14) {
      VStack(alignment: .leading, spacing: 0) {
        DateBadge(now: now, size: 30)
        Spacer(minLength: 4)
        if let next {
          NextBlock(event: next, now: now, titleSize: 15, titleLines: 2)
        } else {
          EmptyLine(text: "Nothing else this week.")
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

      VStack(alignment: .leading, spacing: 5) {
        Text("Later").font(.ui(10, .semibold)).tracking(0.6).foregroundStyle(p.faint)
        if rest.isEmpty {
          EmptyLine(text: "Clear after that.")
        }
        ForEach(rest.prefix(4)) { e in
          Link(destination: e.url) { EventLine(event: e, now: now, showDay: true) }
        }
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }
}

/// One event in a list: the calendar's swatch, the time, the title.
struct EventLine: View {
  @Environment(\.palette) private var p
  let event: CalEvent
  let now: Date
  var showDay = false
  var showPlace = false

  var body: some View {
    let over = event.over(at: now)
    HStack(alignment: .center, spacing: 6) {
      CalendarSwatch(event: event).frame(height: showPlace ? 28 : 14)
      VStack(alignment: .leading, spacing: 0) {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
          Text(timeLabel)
            .font(.ui(11, .medium).monospacedDigit())
            .foregroundStyle(event.live(at: now) ? p.accent : p.muted)
            .widgetAccentable(event.live(at: now))
          Text(event.title).font(.ui(12.5, .medium)).lineLimit(1)
          if event.asksReply {
            Image(systemName: "questionmark.circle").font(.ui(9)).foregroundStyle(p.accent)
          }
        }
        if showPlace, let loc = event.location ?? (event.join != nil ? "Video call" : nil) {
          Text(loc).font(.ui(10.5)).foregroundStyle(p.faint).lineLimit(1)
        }
      }
    }
    .opacity(over ? 0.45 : 1)
  }

  private var timeLabel: String {
    let otherDay = showDay && !Calendar.current.isDate(event.startDate, inSameDayAs: now)
    let day = event.startDate.formatted(.dateTime.weekday(.abbreviated))
    if event.allDay { return otherDay ? "\(day) all day" : "All day" }
    return otherDay ? "\(day) \(event.startDate.clockTiny)" : event.startDate.clockTiny
  }
}

/// The days ahead, grouped under a heading per day, as many rows as fit.
struct Agenda: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date
  let rows: Int

  var body: some View {
    let groups = agendaGroups(snap: snap, now: now, rows: rows)
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .lastTextBaseline) {
        DateBadge(now: now, size: 28)
        Spacer()
        Text(now.formatted(.dateTime.month(.wide).year()))
          .font(.ui(11, .medium)).foregroundStyle(p.muted)
      }
      .padding(.bottom, 6)
      if groups.isEmpty {
        EmptyLine(text: "Nothing on the calendar this week.")
      }
      ForEach(groups, id: \.day) { g in
        Link(destination: calendarURL(day: g.day)) {
          Text(dayLabel(g.day, now: now) + (Calendar.current.isDate(g.day, inSameDayAs: now) ? "" : g.day.formatted(.dateTime.month(.abbreviated).day()).prefixed(" · ")))
            .font(.ui(10, .semibold)).tracking(0.5).textCase(.uppercase)
            .foregroundStyle(p.faint)
            .padding(.top, 5).padding(.bottom, 3)
        }
        ForEach(g.events) { e in
          Link(destination: e.url) { EventLine(event: e, now: now, showPlace: false) }
            .padding(.vertical, 2.5)
        }
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct DayGroup { let day: Date; let events: [CalEvent] }

func agendaGroups(snap: Snapshot, now: Date, rows: Int) -> [DayGroup] {
  let cal = Calendar.current
  var groups: [DayGroup] = []
  var budget = rows
  var day = cal.startOfDay(for: now)
  for _ in 0..<8 {
    // Each heading costs about half a row.
    if budget <= 1 { break }
    let list = snap.events(on: day).filter { cal.isDate(day, inSameDayAs: now) ? !$0.over(at: now) : true }
    if !list.isEmpty {
      let take = Array(list.prefix(max(1, budget - 1)))
      groups.append(DayGroup(day: day, events: take))
      budget -= take.count + 1
    }
    day = cal.date(byAdding: .day, value: 1, to: day)!
  }
  return groups
}

extension String {
  func prefixed(_ p: String) -> String { isEmpty ? self : p + self }
}

// MARK: - Lock screen

struct NextCircular: View {
  let event: CalEvent?
  let now: Date

  var body: some View {
    if let event, event.live(at: now) {
      // Progress through the meeting running now.
      Gauge(value: now.timeIntervalSince(event.startDate), in: 0...max(1, event.endDate.timeIntervalSince(event.startDate))) {
        Image(systemName: "calendar")
      } currentValueLabel: {
        Text(event.endDate.clockTiny).font(.ui(12, .semibold))
      }
      .gaugeStyle(.accessoryCircularCapacity)
      .widgetAccentable()
    } else if let event {
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: -1) {
          Text(event.startDate.clockTiny).font(.ui(15, .semibold)).minimumScaleFactor(0.6)
          Text(shortIn(event, now: now)).font(.ui(9, .medium)).opacity(0.75)
        }
        .padding(4)
      }
      .widgetAccentable()
    } else {
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "calendar").font(.ui(18))
      }
    }
  }
}

func shortIn(_ e: CalEvent, now: Date) -> String {
  let mins = Int((e.startDate.timeIntervalSince(now) / 60).rounded(.up))
  if mins < 60 { return "in \(max(mins, 0))m" }
  if Calendar.current.isDate(e.startDate, inSameDayAs: now) { return "in \(mins / 60)h" }
  return e.startDate.formatted(.dateTime.weekday(.abbreviated))
}

struct NextRectangular: View {
  let snap: Snapshot
  let now: Date

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if !snap.signedIn {
        Text("Whisk").font(.ui(13, .semibold))
        Text("Sign in to see your calendar").font(.ui(12)).opacity(0.7)
      } else if let e = snap.next(after: now) {
        Text(eventWhen(e, now: now)).font(.ui(12, .semibold)).widgetAccentable().lineLimit(1)
        Text(e.title).font(.ui(14, .semibold)).lineLimit(1)
        Text(placeLine(e)).font(.ui(12)).opacity(0.7).lineLimit(1)
      } else {
        Text("Calendar").font(.ui(13, .semibold)).widgetAccentable()
        Text("Nothing else this week").font(.ui(12)).opacity(0.7)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct NextInline: View {
  let event: CalEvent?
  let now: Date
  var body: some View {
    if let event {
      Label(
        event.live(at: now) ? "Now: \(event.title)" : "\(event.startDate.clockTiny) \(event.title)",
        systemImage: "calendar")
    } else {
      Label("No more meetings", systemImage: "calendar")
    }
  }
}
