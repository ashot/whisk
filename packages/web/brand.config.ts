// The product a build of packages/web presents as. One build serves one brand,
// chosen by VITE_BRAND at build time: whisk.email (the default) or Union Mail,
// the same screens framed inside Union's signed-in app at unionhq.com/app/mail.
//
// The app reads a brand through the `__BRAND__` global (src/brand.d.ts). It is
// not a runtime object: Vite's `define` swaps every leaf access such as
// `__BRAND__.name` for its literal value, so the whisk.email bundle compiles to
// exactly the bytes it had when the strings were written inline. Read leaves
// only; `__BRAND__` or `__BRAND__.storage` on their own are undefined at runtime.

export type Brand = {
  /** The product name in copy, titles and notifications. */
  name: string;
  /** The page title before a thread takes it over. */
  title: string;
  /** Rail mark: a text glyph, or an image drawn in the text colour. */
  markGlyph: string;
  /** Path under the build's base of a one-colour SVG mark; "" for the glyph. */
  markSrc: string;
  /** Framed by a host page that hands the session over (Union Mail): no
   *  sign-in screens of its own, and sign-out and reconnect go to the host. */
  embedded: boolean;
  /** Where this build keeps its state on the device, so two brands on one
   *  browser never share a mailbox cache or a login. */
  storage: {
    /** localStorage key of the session token. */
    token: string;
    /** localStorage key of the theme the boot script in index.html reads. */
    theme: string;
    /** Convex Auth's storage namespace. */
    auth: string;
    /** IndexedDB holding Convex Auth's durable values. */
    authDb: string;
    /** IndexedDB holding the mailbox cache and outbox. */
    storeDb: string;
  };
};

export const BRANDS = {
  whisk: {
    name: "Whisk",
    title: "Whisk: a better home for your Gmail",
    markGlyph: "✉︎",
    markSrc: "",
    embedded: false,
    storage: {
      token: "mail:token",
      theme: "mail:theme",
      auth: "mail",
      authDb: "mail-auth",
      storeDb: "mail-store",
    },
  },
  union: {
    name: "Union Mail",
    title: "Union Mail",
    markGlyph: "",
    markSrc: "union-mark.svg",
    embedded: true,
    storage: {
      token: "union-mail:token",
      theme: "union-mail:theme",
      auth: "union-mail",
      authDb: "union-mail-auth",
      storeDb: "union-mail-store",
    },
  },
} satisfies Record<string, Brand>;

export type BrandId = keyof typeof BRANDS;

export function brandId(value: string | undefined): BrandId {
  if (!value || value === "whisk") return "whisk";
  if (value in BRANDS) return value as BrandId;
  throw new Error(`VITE_BRAND=${value} is not one of ${Object.keys(BRANDS).join(", ")}`);
}

/** Vite `define` entries for one brand: `__BRAND__.name`, `__BRAND__.storage.token`… */
export function brandDefines(brand: Brand): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (value: unknown, path: string) => {
    if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
    } else {
      out[path] = JSON.stringify(value);
    }
  };
  walk(brand, "__BRAND__");
  return out;
}
