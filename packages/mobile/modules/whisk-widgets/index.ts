// The native half lives in ios/WhiskWidgetsModule.swift. Read from Expo's
// module registry (what requireOptionalNativeModule reads first) at call
// time, after Expo has installed it, so this file imports nothing with side
// effects and loads in plain bun tests.

type WhiskWidgetsModule = {
  write(group: string, key: string, value: string): boolean;
  reload(): void;
};

/** Null on Android, in tests, and on a binary built before the widgets
 *  existed (an over-the-air update running on an older build). */
export function whiskWidgets(): WhiskWidgetsModule | null {
  const registry = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo?.modules;
  return (registry?.WhiskWidgets as WhiskWidgetsModule | undefined) ?? null;
}
