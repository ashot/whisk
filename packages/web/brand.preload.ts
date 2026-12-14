// Under Vite, `__BRAND__.x` is replaced at build time (brand.config.ts). Bun
// runs the sources directly, so tests see whisk.email's brand as a global.
import { BRANDS } from "./brand.config";

(globalThis as { __BRAND__?: unknown }).__BRAND__ = BRANDS.whisk;
