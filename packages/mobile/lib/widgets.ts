// Keeps the widgets' snapshot (lib/widgetSnapshot.ts) current: after the
// store hydrates, and on every change after it, the snapshot is rebuilt from
// the local store, written into the App Group the widget extension reads,
// and the widgets are asked to redraw. Only a snapshot that changed is
// written, so a sync that restamps rows costs no widget reload.
import { AppState, Platform } from "react-native";
import { whiskWidgets } from "../modules/whisk-widgets";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { widgetSnapshot } from "./widgetSnapshot";

/** Must match ios.entitlements in app.json and the widget's Snapshot.swift. */
export const WIDGET_APP_GROUP = "group.com.ashotp.tersemail";
export const WIDGET_SNAPSHOT_KEY = "snapshot";
const SETTLE_MS = 1_500;

let bound = false;
let last = "";
let timer: ReturnType<typeof setTimeout> | null = null;

function publish(): void {
  timer = null;
  const s = mailStore.getState() as any;
  if (!s.hydrated) return;
  let json: string;
  try {
    json = JSON.stringify(widgetSnapshot(s));
  } catch (e) {
    console.warn("[widgets] could not build the snapshot", e);
    return;
  }
  const native = whiskWidgets();
  if (json === last || !native) return;
  if (!native.write(WIDGET_APP_GROUP, WIDGET_SNAPSHOT_KEY, json)) return;
  last = json;
  native.reload();
}

function schedule(): void {
  if (!timer) timer = setTimeout(publish, SETTLE_MS);
}

/** Start publishing. Idempotent; boot() calls it for the app and the
 *  background push task alike. */
export function bindWidgets(): void {
  if (bound || Platform.OS !== "ios" || !whiskWidgets()) return;
  bound = true;
  mailStore.subscribe(schedule);
  schedule();
  // Leaving the app is the last chance to land a pending change.
  AppState.addEventListener("change", (next) => {
    if (next !== "background") return;
    if (timer) clearTimeout(timer);
    publish();
  });
}
