// Runs inside a native reader's WebView so the mobile app fits mail colors
// with the same pass the web reader runs. The host inlines it in <head>, ahead
// of the untrusted mail, and it waits for the body to parse: an unclosed
// <textarea> or comment in the mail cannot swallow it there.
// The host passes the theme and page color as data attributes on <html>.
// Bundled to a string by scripts/build-mail-theme-frame.ts.
import { adaptToTheme, type MailTheme } from "./mailTheme";

function fit(): void {
  const root = document.documentElement;
  adaptToTheme(document, root.dataset.mailTheme as MailTheme, root.dataset.mailPage ?? "");
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fit, { once: true });
else fit();
