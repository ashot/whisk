import SwiftUI
import WidgetKit

// Mail & Calendar: what is next on the calendar beside what is new in the
// inbox, so one widget answers "what do I have to do now".

struct OverviewWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "WhiskOverview", provider: WhiskProvider()) { entry in
      OverviewView(entry: entry)
    }
    .configurationDisplayName("Mail & Calendar")
    .description("Your next meetings beside your newest important mail.")
    .supportedFamilies([
      .systemSmall, .systemMedium, .systemLarge, .systemExtraLarge,
      .accessoryRectangular, .accessoryInline,
    ])
  }
}

struct OverviewView: View {
  @Environment(\.widgetFamily) private var family
  let entry: WhiskEntry

  var body: some View {
    let snap = entry.snapshot
    let now = entry.date
    switch family {
    case .accessoryRectangular:
      Accessory { OverviewRectangular(snap: snap, now: now) }.widgetURL(inboxURL)
    case .accessoryInline:
      Accessory { OverviewInline(snap: snap, now: now) }.widgetURL(inboxURL)
    default:
      Paper {
        if !snap.signedIn { SignedOut() } else {
          switch family {
          case .systemSmall: OverviewSmall(snap: snap, now: now)
          case .systemMedium: OverviewMedium(snap: snap, now: now)
          case .systemExtraLarge: OverviewExtraLarge(snap: snap, now: now)
          default: OverviewLarge(snap: snap, now: now)
          }
        }
      }
      .widgetURL(inboxURL)
      .redacted(reason: entry.preview ? .placeholder : [])
    }
  }
}

struct Divider_: View {
  @Environment(\.palette) private var p
  var vertical = false
  var body: some View {
    Rectangle().fill(p.rule).frame(width: vertical ? 0.5 : nil, height: vertical ? nil : 0.5)
  }
}

struct OverviewSmall: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let next = snap.next(after: now) {
        Link(destination: next.url) {
          NextBlock(event: next, now: now, titleSize: 14, titleLines: 2)
        }
      } else {
        DateBadge(now: now, size: 22)
        EmptyLine(text: "No more meetings.")
      }
      Spacer(minLength: 0)
      Divider_()
      Link(destination: inboxURL) {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
          Text("\(snap.mail.unread)")
            .font(.serif(22))
            .foregroundStyle(snap.mail.unread > 0 ? p.accent : p.ink)
            .widgetAccentable()
          VStack(alignment: .leading, spacing: 0) {
            Text("unread").font(.ui(10.5, .medium)).foregroundStyle(p.muted)
            if let top = snap.mail.threads.first(where: \.unread) {
              Text(top.from).font(.ui(11, .semibold)).lineLimit(1)
            }
          }
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct OverviewMedium: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date

  var body: some View {
    let next = snap.next(after: now)
    let later = snap.upcoming(after: now, limit: 8).filter { !$0.allDay && $0.id != next?.id && $0.startDate >= (next?.startDate ?? now) }
    HStack(alignment: .top, spacing: 12) {
      VStack(alignment: .leading, spacing: 6) {
        DateBadge(now: now, size: 22)
        if let next {
          Link(destination: next.url) { NextBlock(event: next, now: now, titleSize: 14, titleLines: 1) }
          ForEach(later.prefix(2)) { e in
            Link(destination: e.url) { EventLine(event: e, now: now, showDay: true) }
          }
        } else {
          EmptyLine(text: "No more meetings.")
        }
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

      Divider_(vertical: true)

      VStack(alignment: .leading, spacing: 5) {
        Heading(title: "Inbox", detail: unreadLabel(snap.mail.unread), accentDetail: snap.mail.unread > 0)
        if snap.mail.threads.isEmpty { EmptyLine(text: "Nothing important.") }
        ForEach(snap.mail.threads.prefix(3)) { t in
          Link(destination: t.url) { CompactThread(thread: t) }
        }
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }
}

/// A thread in two short lines, no avatar: for half-width columns.
struct CompactThread: View {
  @Environment(\.palette) private var p
  let thread: MailThread

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 4) {
        if thread.unread {
          Circle().fill(p.accent).frame(width: 5, height: 5).widgetAccentable()
        }
        Text(thread.from).font(.ui(11.5, thread.unread ? .semibold : .regular)).lineLimit(1)
      }
      Text(thread.subject).font(.ui(11)).foregroundStyle(p.muted).lineLimit(1)
    }
  }
}

struct OverviewLarge: View {
  @Environment(\.palette) private var p
  let snap: Snapshot
  let now: Date

  var body: some View {
    let all = snap.events(on: now)
    let timed = all.filter { !$0.allDay }
    let span = DaySpan(events: timed, day: now)
    let ahead = Array(snap.upcoming(after: now, limit: 4))
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .firstTextBaseline) {
        Text(now.formatted(.dateTime.weekday(.wide).month(.abbreviated).day())).font(.serif(15, .semibold))
        Spacer()
        Text(timed.isEmpty ? "No meetings" : "\(timed.count) meetings")
          .font(.ui(11, .medium)).foregroundStyle(p.muted)
      }
      Link(destination: calendarURL(day: now)) {
        VStack(spacing: 3) {
          DayBar(events: timed, span: span, now: now, height: 10)
          HourTicks(span: span)
        }
      }
      .padding(.top, 8).padding(.bottom, 6)
      if ahead.isEmpty { EmptyLine(text: "Nothing else this week.").padding(.bottom, 4) }
      ForEach(ahead) { e in
        Link(destination: e.url) { EventLine(event: e, now: now, showDay: true) }
          .padding(.vertical, 2)
      }
      Divider_().padding(.vertical, 8)
      InboxList(mail: snap.mail, now: now, rows: 4, snippets: false)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct OverviewExtraLarge: View {
  let snap: Snapshot
  let now: Date

  var body: some View {
    HStack(alignment: .top, spacing: 18) {
      Agenda(snap: snap, now: now, rows: 12)
      Divider_(vertical: true)
      InboxList(mail: snap.mail, now: now, rows: 7, snippets: true)
    }
  }
}

// MARK: - Lock screen

struct OverviewRectangular: View {
  let snap: Snapshot
  let now: Date

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      if !snap.signedIn {
        Text("Whisk").font(.ui(13, .semibold))
        Text("Sign in to see mail and calendar").font(.ui(12)).opacity(0.7)
      } else {
        if let e = snap.next(after: now) {
          Label {
            Text(e.live(at: now) ? "Now " : "\(e.startDate.clockTiny) ").font(.ui(12, .semibold))
              + Text(e.title).font(.ui(12))
          } icon: { Image(systemName: "calendar") }
          .lineLimit(1)
          .widgetAccentable()
        } else {
          Label("No more meetings", systemImage: "calendar").font(.ui(12)).lineLimit(1)
        }
        Label {
          Text(unreadLabel(snap.mail.unread)).font(.ui(12, .semibold))
        } icon: { Image(systemName: "envelope") }
        .lineLimit(1)
        if let t = snap.mail.threads.first(where: \.unread) ?? snap.mail.threads.first {
          Text("\(Text(t.from).fontWeight(.semibold)) \(t.subject)")
            .font(.ui(12)).opacity(0.75).lineLimit(1)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct OverviewInline: View {
  let snap: Snapshot
  let now: Date
  var body: some View {
    if let e = snap.next(after: now) {
      Text("\(e.startDate.clockTiny) \(e.title) · \(snap.mail.unread) unread")
    } else {
      Text("\(snap.mail.unread) unread")
    }
  }
}
