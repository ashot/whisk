import React, { useMemo } from "react";
import DOMPurify from "dompurify";

// Google Calendar stores notes as plain text or as the small HTML subset its
// editor writes (bold, links, lists, line breaks). Tools like Notion Calendar
// write that HTML too, so it has to render instead of showing its tags.
const TAGS = ["a", "b", "strong", "i", "em", "u", "br", "p", "div", "span", "ul", "ol", "li"];
const LOOKS_HTML = /<\/?(?:a|b|strong|i|em|u|br|p|div|span|ul|ol|li)\b[^>]*>/i;

export function notesHtml(text: string): string | null {
  if (!LOOKS_HTML.test(text)) return null;
  const fragment = DOMPurify.sanitize(text, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ["href"],
    RETURN_DOM_FRAGMENT: true,
  });
  for (const link of fragment.querySelectorAll("a")) {
    if (!/^(https?:|mailto:)/i.test(link.getAttribute("href") ?? "")) {
      link.removeAttribute("href");
      continue;
    }
    link.target = "_blank";
    link.rel = "noreferrer";
  }
  const box = document.createElement("div");
  box.append(fragment);
  return box.innerHTML;
}

export function EventNotes({ text }: { text: string }): React.ReactElement {
  const html = useMemo(() => notesHtml(text), [text]);
  return html === null ? (
    <p className="calendar-notes">{text}</p>
  ) : (
    <div
      className="calendar-notes is-html"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
