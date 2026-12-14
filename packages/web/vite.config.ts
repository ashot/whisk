import { resolve } from "node:path";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import react from "@vitejs/plugin-react";
import { releaseManifest } from "@platform/desktop/vite";
import { designTokens } from "@platform/design/vite";
import { BRANDS, brandDefines, brandId } from "./brand.config";

// Which product this build is (brand.config.ts). Unset means whisk.email.
const brand = BRANDS[brandId(process.env.VITE_BRAND)];

const whisk: UserConfig = {
  // release.json: the manifest the desktop shell's offline copy refreshes from.
  // designTokens: the family sheet (@platform/design) at the top of every
  // page's head, so the first paint and index.html's boot script read it.
  plugins: [react(), releaseManifest(), designTokens()],
  // @platform/auth is a file: dep with its own peer copies of react and
  // @convex-dev/auth in bun's isolated store. Auth state lives in a React
  // context, so the bundle must hold exactly one instance of each.
  resolve: { dedupe: ["react", "react-dom", "@convex-dev/auth", "@auth/core", "convex"] },
  define: brandDefines(brand),
  server: { port: 3300, strictPort: true },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        privacy: resolve(__dirname, "privacy/index.html"),
        terms: resolve(__dirname, "terms/index.html"),
        // The desktop app's floating meeting card (packages/desktop/main.js).
        meetingAlert: resolve(__dirname, "meeting-alert/index.html"),
      },
    },
  },
};

// Union Mail: the app alone, served by unionhq.com under /mail-app/ and framed
// by its /app/mail page. No landing, legal pages, desktop manifest or meeting
// card; its own public files (public-union/: manifest, icons, mark).
//
// unionhq.com is a Next.js app, so these headers belong in its next.config.ts
// for /mail-app/:path*, not in a Cloudflare _headers file:
//   Content-Security-Policy: frame-ancestors https://unionhq.com
//   X-Frame-Options: SAMEORIGIN   (same origin as the framing page)
// plus Cache-Control "public, max-age=31536000, immutable" on
// /mail-app/assets/* and "no-cache" on /mail-app/ and /mail-app/index.html.
const union: UserConfig = {
  ...whisk,
  base: "/mail-app/",
  publicDir: "public-union",
  plugins: [react(), designTokens(), unionHtml()],
  // 3300 and 3301 belong to Union landing's dev.sh; dev:union names this port too.
  server: { port: 3410, strictPort: true },
  build: {
    outDir: "dist-union",
    rollupOptions: { input: { main: resolve(__dirname, "index.html") } },
  },
};

export default defineConfig(brand.embedded ? union : whisk);

/** index.html as Union Mail: its title and icon, no crawler landing or site
 *  verification, the theme under Union's storage key, and the asset-cache
 *  healer looking under the /mail-app/ base. Each edit must find its target,
 *  so a change to index.html breaks this build instead of shipping Whisk's. */
function unionHtml(): Plugin {
  const icon = '<link rel="icon" type="image/svg+xml" href="/union-mark.svg" />';
  const edits: Array<[RegExp, string]> = [
    [/<title>[^<]*<\/title>/, `<title>${brand.title}</title>`],
    [/\s*<meta\s+name="description"[\s\S]*?\/>/, ""],
    [/\s*<meta\s+name="google-site-verification"[\s\S]*?\/>/, ""],
    [/(<meta name="apple-mobile-web-app-title" content=")[^"]*"/, `$1${brand.name}"`],
    [/<link\s+rel="icon"[\s\S]*?\/>/, icon],
    [/"mail:theme"/, JSON.stringify(brand.storage.theme)],
    [/\s*<style>\s*html\.js #static-landing[\s\S]*?<\/style>/, ""],
    [/\s*<div id="static-landing">[\s\S]*?<\/div>/, ""],
    [/\^="\/assets\/"/g, '^="/mail-app/assets/"'],
  ];
  return {
    name: "union-html",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        for (const [pattern, replacement] of edits) {
          if (!pattern.test(html)) throw new Error(`union-html: index.html has no match for ${pattern}`);
          pattern.lastIndex = 0;
          html = html.replace(pattern, replacement);
        }
        return html;
      },
    },
  };
}
