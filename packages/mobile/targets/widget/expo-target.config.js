// The WidgetKit extension: mail, calendar and combined widgets for the home
// screen, the lock screen and StandBy. It renders from the snapshot the app
// writes into the shared App Group (lib/widgets.ts).
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: "widget",
  name: "WhiskWidgets",
  displayName: "Whisk",
  bundleIdentifier: ".widgets",
  deploymentTarget: "17.0",
  icon: "../../assets/icon.png",
  frameworks: ["SwiftUI", "WidgetKit"],
  colors: {
    $accent: { color: "#c93a0e", darkColor: "#ef5a24" },
    $widgetBackground: { color: "#f6f3ec", darkColor: "#161310" },
  },
  entitlements: {
    "com.apple.security.application-groups": config.ios.entitlements["com.apple.security.application-groups"],
  },
});
