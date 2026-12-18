import SwiftUI
import WidgetKit

// Inbox: the Important list as the app shows it, newest first, with its
// unread count. Each row opens its thread; the rest opens the inbox.

struct InboxWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "WhiskInbox", provider: WhiskProvider()) { entry in
      InboxView(entry: entry)
    }
    .configurationDisplayName("Inbox")
    .description("Your important mail and how much of it is unread.")
    .supportedFamilies([
      .systemSmall, .systemMedium, .systemLarge, .systemExtraLarge,
      .accessoryCircular, .accessoryRectangular, .accessoryInline,
    ])
  }
}

struct InboxView: View {
  @Environment(\.widgetFamily) private var family
  let entry: WhiskEntry

  var body: some View {
    let snap = entry.snapshot
    switch family {
    case .accessoryCircular:
      Accessory { InboxCircular(mail: snap.mail) }.widgetURL(inboxURL)
    case .accessoryRectangular:
      Accessory { InboxRectangular(mail: snap.mail, signedIn: snap.signedIn) }.widgetURL(inboxURL)
    case .accessoryInline:
      Accessory { InboxInline(mail: snap.mail) }.widgetURL(inboxURL)
    default:
      Paper {
        if !snap.signedIn { SignedOut() } else {
          switch family {
          case .systemSmall: InboxSmall(mail: snap.mail, now: entry.date)
          case .systemMedium: InboxList(mail: snap.mail, now: entry.date, rows: 3, snippets: false)
          case .systemExtraLarge: InboxList(mail: snap.mail, now: entry.date, rows: 7, snippets: true)
          default: InboxList(mail: snap.mail, now: entry.date, rows: 6, snippets: true)
          }
        }
      }
      .widgetURL(inboxURL)
      .redacted(reason: entry.preview ? .placeholder : [])
    }
  }
}

func unreadLabel(_ n: Int) -> String { n == 0 ? "All read" : "\(n) unread" }

struct InboxSmall: View {
  @Environment(\.palette) private var p
  let mail: Mail
  let now: Date

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .firstTextBaseline) {
        Text("Inbox").font(.serif(15, .semibold))
        Spacer()
        Image(systemName: "envelope").font(.ui(12)).foregroundStyle(p.faint)
      }
      Text("\(mail.unread)")
        .font(.serif(40, .regular))
        .foregroundStyle(mail.unread > 0 ? p.accent : p.ink)
        .widgetAccentable()
        .contentTransition(.numericText())
        .padding(.top, 2)
      Text("unread")
        .font(.ui(11, .medium)).foregroundStyle(p.muted)
      Spacer(minLength: 6)
      if let top = mail.threads.first(where: \.unread) ?? mail.threads.first {
        Text(top.from).font(.ui(12, .semibold)).lineLimit(1)
        Text(top.subject).font(.ui(11)).foregroundStyle(p.muted).lineLimit(2)
      } else {
        EmptyLine(text: "Nothing important.")
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct InboxList: View {
  @Environment(\.palette) private var p
  let mail: Mail
  let now: Date
  let rows: Int
  let snippets: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Heading(title: "Inbox", detail: unreadLabel(mail.unread), accentDetail: mail.unread > 0)
        .padding(.bottom, 6)
      if mail.threads.isEmpty {
        EmptyLine(text: "Nothing important. The rest is under Other.")
        Spacer(minLength: 0)
      } else {
        let shown = Array(mail.threads.prefix(rows))
        ForEach(Array(shown.enumerated()), id: \.element.id) { i, t in
          if i > 0 { Rectangle().fill(p.rule).frame(height: 0.5) }
          Link(destination: t.url) {
            ThreadLine(thread: t, now: now, snippet: snippets)
          }
          .frame(maxHeight: .infinity)
        }
        if shown.count < rows { Spacer(minLength: 0) }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

struct ThreadLine: View {
  @Environment(\.palette) private var p
  let thread: MailThread
  let now: Date
  var snippet = false

  var body: some View {
    HStack(alignment: .center, spacing: 8) {
      SenderDot(thread: thread, size: snippet ? 26 : 22)
      VStack(alignment: .leading, spacing: 1) {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
          Text(thread.from)
            .font(.ui(12.5, thread.unread ? .semibold : .regular))
            .lineLimit(1)
          if thread.starred {
            Image(systemName: "star.fill").font(.ui(8)).foregroundStyle(p.star)
          }
          Spacer(minLength: 2)
          Text(thread.date.mailAge(now: now))
            .font(.ui(10.5)).foregroundStyle(thread.unread ? p.accent : p.faint)
            .widgetAccentable(thread.unread)
        }
        Text(thread.subject)
          .font(.ui(12, thread.unread ? .medium : .regular))
          .foregroundStyle(thread.unread ? p.ink : p.muted)
          .lineLimit(1)
        if snippet && !thread.snippet.isEmpty {
          Text(thread.snippet).font(.ui(11)).foregroundStyle(p.faint).lineLimit(1)
        }
      }
    }
  }
}

// MARK: - Lock screen

struct InboxCircular: View {
  let mail: Mail
  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      VStack(spacing: -1) {
        Image(systemName: mail.unread > 0 ? "envelope.badge" : "envelope").font(.ui(12))
        Text("\(mail.unread)").font(.serif(19, .semibold)).minimumScaleFactor(0.6)
      }
    }
    .widgetAccentable()
  }
}

struct InboxRectangular: View {
  let mail: Mail
  let signedIn: Bool
  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      HStack(spacing: 4) {
        Image(systemName: "envelope").font(.ui(11))
        Text(signedIn ? unreadLabel(mail.unread) : "Whisk").font(.ui(13, .semibold))
      }
      .widgetAccentable()
      if !signedIn {
        Text("Sign in to see mail").font(.ui(12)).opacity(0.7)
      } else if mail.threads.isEmpty {
        Text("Nothing important").font(.ui(12)).opacity(0.7)
      } else {
        ForEach(mail.threads.filter(\.unread).prefix(2).ifEmpty(mail.threads.prefix(2))) { t in
          Text("\(Text(t.from).fontWeight(.semibold)) \(t.subject)")
            .font(.ui(12)).lineLimit(1)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct InboxInline: View {
  let mail: Mail
  var body: some View {
    if let top = mail.threads.first(where: \.unread) {
      Label("\(mail.unread) · \(top.from)", systemImage: "envelope.badge")
    } else {
      Label("Inbox · all read", systemImage: "envelope")
    }
  }
}

extension ArraySlice {
  func ifEmpty(_ other: ArraySlice<Element>) -> ArraySlice<Element> { isEmpty ? other : self }
}
