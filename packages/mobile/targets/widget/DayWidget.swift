import SwiftUI
import WidgetKit

// Your Day: all of today at once. On the lock screen, a bar of the whole day
// with every meeting on it and a tick at now, over the meetings still ahead.
// On the home screen, the day drawn on an hour scale.

struct DayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "WhiskDay", provider: WhiskProvider()) { entry in
      DayView(entry: entry)
    }
    .configurationDisplayName("Your Day")
    .description("All of today: every meeting on one line, and what is left.")
    .supportedFamilies([.accessoryRectangular, .systemSmall, .systemMedium, .systemLarge])
  }
}

struct DayView: View {
  @Environment(\.widgetFamily) private var family
  let entry: WhiskEntry

  var body: some View {
    let snap = entry.snapshot
    let now = entry.date
    switch family {
    case .accessoryRectangular:
      Accessory { DayRectangular(snap: snap, now: now) }.widgetURL(calendarURL(day: now))
    default:
      Paper {
        if !snap.signedIn { SignedOut() } else {
          switch family {
          case .systemSmall: DaySmall(snap: snap, now: now)
          case .systemMedium: DayMedium(snap: snap, now: now)
          default: DayLarge(snap: snap, now: now)
          }
        }
      }
      .widgetURL(calendarURL(day: now))
      .redacted(reason: entry.preview ? .placeholder : [])
    }
  }
}

// MARK: - The day's span and lanes

/// The hours a day view spans: at least 8 to 18, stretched to whole hours
/// around the first and last meetings.
struct DaySpan {
  let start: Date
  let end: Date
  let firstHour: Int
  let lastHour: Int

  init(events: [CalEvent], day: Date, minStart: Int = 8, minEnd: Int = 18) {
    let cal = Calendar.current
    let dayStart = cal.startOfDay(for: day)
    let dayEnd = cal.date(byAdding: .day, value: 1, to: dayStart)!
    var first = minStart, last = minEnd
    for e in events {
      let s = max(e.startDate, dayStart), en = min(e.endDate, dayEnd)
      first = min(first, cal.component(.hour, from: s))
      let endHour = en >= dayEnd ? 24 : cal.component(.hour, from: en) + (cal.component(.minute, from: en) > 0 ? 1 : 0)
      last = max(last, endHour)
    }
    firstHour = first
    lastHour = max(last, first + 1)
    start = cal.date(byAdding: .hour, value: firstHour, to: dayStart)!
    end = cal.date(byAdding: .hour, value: lastHour, to: dayStart)!
  }

  var length: TimeInterval { end.timeIntervalSince(start) }

  func fraction(_ d: Date) -> CGFloat {
    CGFloat(min(max(d.timeIntervalSince(start) / length, 0), 1))
  }

  func contains(_ d: Date) -> Bool { d >= start && d <= end }
}

/// Side-by-side lanes for overlapping meetings: each event takes the first
/// lane free at its start; `of` is how many lanes its cluster needed.
struct Placed: Identifiable {
  let event: CalEvent
  let lane: Int
  let of: Int
  var id: String { event.id }
}

func placeLanes(_ events: [CalEvent]) -> [Placed] {
  var out: [Placed] = []
  var cluster: [(CalEvent, Int)] = []
  var laneEnds: [Date] = []
  var clusterEnd = Date.distantPast
  func flush() {
    let n = max(1, laneEnds.count)
    out += cluster.map { Placed(event: $0.0, lane: $0.1, of: n) }
    cluster = []
    laneEnds = []
  }
  for e in events.sorted(by: { ($0.start, $0.end) < ($1.start, $1.end) }) {
    if e.startDate >= clusterEnd { flush() }
    let end = max(e.endDate, e.startDate.addingTimeInterval(15 * 60))
    if let free = laneEnds.firstIndex(where: { $0 <= e.startDate }) {
      laneEnds[free] = end
      cluster.append((e, free))
    } else {
      laneEnds.append(end)
      cluster.append((e, laneEnds.count - 1))
    }
    clusterEnd = max(clusterEnd, end)
  }
  flush()
  return out
}

// MARK: - The bar of the whole day

/// Every meeting of the day as a block on one line, with a tick at now.
/// On the lock screen it draws in the system's single tint: meetings already
/// over fade, the one running and those ahead stay solid.
struct DayBar: View {
  @Environment(\.colorScheme) private var scheme
  @Environment(\.widgetRenderingMode) private var mode
  let events: [CalEvent]
  let span: DaySpan
  let now: Date
  var height: CGFloat = 10

  var body: some View {
    GeometryReader { geo in
      let w = geo.size.width
      let placed = placeLanes(events)
      ZStack(alignment: .topLeading) {
        Capsule().fill(Color.primary.opacity(mode == .fullColor ? 0.08 : 0.18))
        ForEach(placed) { p in
          let x0 = span.fraction(p.event.startDate) * w
          let x1 = max(span.fraction(p.event.endDate) * w, x0 + 3)
          let laneH = height / CGFloat(p.of)
          RoundedRectangle(cornerRadius: min(2.5, laneH / 2))
            .fill(fill(p.event))
            .frame(width: max(x1 - x0 - 1, 2), height: max(laneH - (p.of > 1 ? 1 : 0), 2))
            .offset(x: x0, y: CGFloat(p.lane) * laneH)
            .opacity(p.event.over(at: now) ? (mode == .fullColor ? 0.35 : 0.4) : 1)
        }
        if span.contains(now) {
          let x = span.fraction(now) * w
          Capsule()
            .fill(mode == .fullColor ? Color(hex: scheme == .dark ? "#ef5a24" : "#c93a0e") : Color.primary)
            .frame(width: 2, height: height + 6)
            .offset(x: x - 1, y: -3)
            .widgetAccentable()
        }
      }
    }
    .frame(height: height)
  }

  private func fill(_ e: CalEvent) -> Color {
    mode == .fullColor ? e.tint(scheme) : Color.primary.opacity(0.9)
  }
}

// MARK: - Lock screen: the full day

struct DayRectangular: View {
  let snap: Snapshot
  let now: Date

  var body: some View {
    let all = snap.events(on: now)
    let timed = all.filter { !$0.allDay }
    let allDay = all.filter(\.allDay)
    let ahead = timed.filter { !$0.over(at: now) }
    let span = DaySpan(events: timed, day: now)
    VStack(alignment: .leading, spacing: 3) {
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Text(now.formatted(.dateTime.weekday(.abbreviated).day()))
          .font(.ui(13, .bold))
          .widgetAccentable()
        Text(header(timed: timed, ahead: ahead, allDay: allDay))
          .font(.ui(12, .medium)).opacity(0.75)
          .lineLimit(1)
      }
      if snap.signedIn {
        HStack(spacing: 4) {
          Text(hourLabel(span.firstHour)).font(.ui(9, .medium)).opacity(0.65)
          DayBar(events: timed, span: span, now: now, height: 9)
          Text(hourLabel(span.lastHour)).font(.ui(9, .medium)).opacity(0.65)
        }
        .padding(.vertical, 2)
        Text(rest(ahead: ahead, allDay: allDay))
          .font(.ui(12))
          .lineLimit(2)
          .fixedSize(horizontal: false, vertical: true)
      } else {
        Text("Open Whisk to sign in").font(.ui(12)).opacity(0.7)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }

  private func header(timed: [CalEvent], ahead: [CalEvent], allDay: [CalEvent]) -> String {
    if timed.isEmpty { return allDay.isEmpty ? "No meetings" : "No meetings · \(allDay.count) all day" }
    if ahead.isEmpty { return "Done · \(timed.count) today" }
    return ahead.count == timed.count ? "\(timed.count) today" : "\(ahead.count) of \(timed.count) left"
  }

  /// What is left, tightest form: "Now Standup · 11:30a Design · 2p Lunch".
  private func rest(ahead: [CalEvent], allDay: [CalEvent]) -> AttributedString {
    var parts: [AttributedString] = []
    for e in ahead {
      var t = AttributedString(e.live(at: now) ? "Now " : "\(e.startDate.clockTiny) ")
      t.font = .ui(12, .semibold)
      var title = AttributedString(e.title)
      title.font = .ui(12)
      parts.append(t + title)
    }
    if ahead.isEmpty {
      if let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: now),
        let first = snap.timed(on: tomorrow).first
      {
        var t = AttributedString("Tomorrow \(first.startDate.clockTiny) ")
        t.font = .ui(12, .semibold)
        parts.append(t + AttributedString(first.title))
      } else {
        parts.append(AttributedString("Nothing left today"))
      }
    }
    for e in allDay.prefix(1) { parts.append(AttributedString(e.title)) }
    var out = AttributedString()
    for (i, p) in parts.enumerated() {
      if i > 0 { out += AttributedString(" · ") }
      out += p
    }
    return out
  }
}

func hourLabel(_ h: Int) -> String {
  let cal = Calendar.current
  let d = cal.date(bySettingHour: h % 24, minute: 0, second: 0, of: .now) ?? .now
  return d.clockTiny
}

// MARK: - Home screen

struct DaySmall: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date

  var body: some View {
    let all = snap.events(on: now)
    let timed = all.filter { !$0.allDay }
    let span = DaySpan(events: timed, day: now)
    let shown = Array(all.filter { !$0.over(at: now) }.prefix(4))
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .firstTextBaseline) {
        DateBadge(now: now, size: 24)
        Spacer()
        Text(timed.isEmpty ? "Free" : "\(timed.count)")
          .font(.serif(15)).foregroundStyle(p.muted)
      }
      DayBar(events: timed, span: span, now: now, height: 8)
        .padding(.top, 6).padding(.bottom, 8)
      if shown.isEmpty {
        EmptyLine(text: timed.isEmpty ? "No meetings today." : "Done for today.")
        TomorrowLines(snap: snap, now: now, limit: 2).padding(.top, 4)
      }
      ForEach(shown) { e in
        HStack(spacing: 5) {
          CalendarSwatch(event: e, width: 2.5).frame(height: 12)
          Text(e.allDay ? "" : e.startDate.clockTiny)
            .font(.ui(10.5, .medium).monospacedDigit())
            .foregroundStyle(e.live(at: now) ? p.accent : p.muted)
          Text(e.title).font(.ui(11.5, .medium)).lineLimit(1)
        }
        .padding(.vertical, 1.5)
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct DayMedium: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date

  var body: some View {
    let all = snap.events(on: now)
    let timed = all.filter { !$0.allDay }
    let allDay = all.filter(\.allDay)
    let span = DaySpan(events: timed, day: now)
    let ahead = all.filter { !$0.over(at: now) }
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(now.formatted(.dateTime.weekday(.wide).month(.abbreviated).day()))
          .font(.serif(15, .semibold))
        Spacer()
        Text(timed.isEmpty ? "No meetings" : "\(timed.count) meetings · \(bookedLabel(timed, now: now))")
          .font(.ui(11, .medium)).foregroundStyle(p.muted)
      }
      VStack(spacing: 3) {
        DayBar(events: timed, span: span, now: now, height: 12)
        HourTicks(span: span)
      }
      .padding(.top, 8).padding(.bottom, 6)
      if ahead.isEmpty {
        EmptyLine(text: timed.isEmpty ? (allDay.first?.title ?? "A clear day.") : "Done for today.")
        TomorrowLines(snap: snap, now: now, limit: 2).padding(.top, 4)
      }
      let cols = [GridItem(.flexible(), spacing: 10, alignment: .leading), GridItem(.flexible(), spacing: 10, alignment: .leading)]
      LazyVGrid(columns: cols, alignment: .leading, spacing: 4) {
        ForEach(ahead.prefix(6)) { e in
          Link(destination: e.url) { EventLine(event: e, now: now) }
        }
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

/// Tomorrow's first meetings, under a day that is over.
struct TomorrowLines: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date
  let limit: Int

  var body: some View {
    let cal = Calendar.current
    let tomorrow = cal.date(byAdding: .day, value: 1, to: cal.startOfDay(for: now))!
    let list = Array(snap.events(on: tomorrow).prefix(limit))
    if !list.isEmpty {
      VStack(alignment: .leading, spacing: 3) {
        Text("Tomorrow").font(.ui(10, .semibold)).tracking(0.5).textCase(.uppercase).foregroundStyle(p.faint)
        ForEach(list) { e in
          Link(destination: e.url) { EventLine(event: e, now: now) }
        }
      }
    }
  }
}

/// "3.5 h booked"
func bookedLabel(_ events: [CalEvent], now: Date) -> String {
  let placed = events.sorted { $0.start < $1.start }
  var total: TimeInterval = 0
  var cursor = Date.distantPast
  for e in placed {
    let s = max(e.startDate, cursor)
    if e.endDate > s { total += e.endDate.timeIntervalSince(s) }
    cursor = max(cursor, e.endDate)
  }
  let hours = total / 3600
  return hours < 1 ? "\(Int(total / 60)) min booked" : String(format: hours.truncatingRemainder(dividingBy: 1) == 0 ? "%.0f h booked" : "%.1f h booked", hours)
}

struct HourTicks: View {
  @Environment(\.palette) private var p
  let span: DaySpan

  var body: some View {
    let hours = span.lastHour - span.firstHour
    let step = hours <= 8 ? 2 : hours <= 14 ? 3 : 4
    GeometryReader { geo in
      ForEach(Array(stride(from: span.firstHour, through: span.lastHour, by: step)), id: \.self) { h in
        let x = CGFloat(h - span.firstHour) / CGFloat(hours) * geo.size.width
        Text(hourLabel(h))
          .font(.ui(9, .medium)).foregroundStyle(p.faint)
          .fixedSize()
          .position(x: min(max(x, 8), geo.size.width - 8), y: 5)
      }
    }
    .frame(height: 10)
  }
}

/// The day on an hour scale: each meeting a block as tall as it is long,
/// side by side where they overlap, with a line at now.
struct DayLarge: View {
  @Environment(\.palette) private var p
  @Environment(\.colorScheme) private var scheme
  let snap: Snapshot
  let now: Date

  var body: some View {
    let all = snap.events(on: now)
    let timed = all.filter { !$0.allDay }
    let allDay = all.filter(\.allDay)
    let span = DaySpan(events: timed, day: now)
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .lastTextBaseline) {
        DateBadge(now: now, size: 28)
        Spacer()
        Text(timed.isEmpty ? "No meetings" : "\(timed.count) meetings · \(bookedLabel(timed, now: now))")
          .font(.ui(11, .medium)).foregroundStyle(p.muted)
      }
      if !allDay.isEmpty {
        HStack(spacing: 4) {
          ForEach(allDay.prefix(2)) { e in
            Text(e.title).font(.ui(10.5, .medium)).lineLimit(1)
              .padding(.horizontal, 6).padding(.vertical, 2)
              .background(RoundedRectangle(cornerRadius: 4).fill(e.tint(scheme).opacity(0.16)))
          }
        }
        .padding(.top, 4)
      }
      HourGrid(events: timed, span: span, now: now)
        .padding(.top, 8)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct HourGrid: View {
  @Environment(\.palette) private var p
  @Environment(\.colorScheme) private var scheme
  let events: [CalEvent]
  let span: DaySpan
  let now: Date
  private let gutter: CGFloat = 30

  var body: some View {
    GeometryReader { geo in
      let h = geo.size.height
      let w = geo.size.width - gutter
      let hours = span.lastHour - span.firstHour
      let step = hours <= 10 ? 1 : 2
      ZStack(alignment: .topLeading) {
        ForEach(Array(stride(from: span.firstHour, through: span.lastHour, by: step)), id: \.self) { hr in
          let y = CGFloat(hr - span.firstHour) / CGFloat(hours) * h
          Text(hourLabel(hr)).font(.ui(9, .medium)).foregroundStyle(p.faint)
            .frame(width: gutter - 6, alignment: .trailing)
            .position(x: (gutter - 6) / 2, y: y)
          Rectangle().fill(p.rule).frame(width: w, height: 0.5).offset(x: gutter, y: y)
        }
        ForEach(placeLanes(events)) { pl in
          let y0 = span.fraction(pl.event.startDate) * h
          let y1 = max(span.fraction(pl.event.endDate) * h, y0 + 14)
          let laneW = w / CGFloat(pl.of)
          Link(destination: pl.event.url) {
            HStack(alignment: .top, spacing: 4) {
              CalendarSwatch(event: pl.event)
              VStack(alignment: .leading, spacing: 0) {
                Text(pl.event.title).font(.ui(11, .semibold)).lineLimit(y1 - y0 > 28 ? 2 : 1)
                if y1 - y0 > 30 {
                  Text(timeRange(pl.event)).font(.ui(9.5)).foregroundStyle(p.muted).lineLimit(1)
                }
              }
              Spacer(minLength: 0)
            }
            .padding(.vertical, 2).padding(.trailing, 3)
            .frame(width: laneW - 2, height: y1 - y0 - 1, alignment: .topLeading)
            .background(RoundedRectangle(cornerRadius: 4).fill(pl.event.tint(scheme).opacity(0.14)))
            .clipShape(RoundedRectangle(cornerRadius: 4))
          }
          .offset(x: gutter + CGFloat(pl.lane) * laneW, y: y0)
          .opacity(pl.event.over(at: now) ? 0.5 : 1)
        }
        if span.contains(now) {
          let y = span.fraction(now) * h
          HStack(spacing: 0) {
            Circle().fill(p.accent).frame(width: 6, height: 6)
            Rectangle().fill(p.accent).frame(height: 1.5)
          }
          .frame(width: w + 3)
          .offset(x: gutter - 3, y: y - 3)
          .widgetAccentable()
        }
      }
    }
  }
}
