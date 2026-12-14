import { describe, expect, test } from "bun:test";
import { BRANDS, brandDefines, brandId } from "./brand.config";

describe("brand config", () => {
  test("an unset brand is whisk.email; an unknown one fails the build", () => {
    expect(brandId(undefined)).toBe("whisk");
    expect(brandId("union")).toBe("union");
    expect(() => brandId("nope")).toThrow();
  });

  test("defines every leaf as a literal, never the objects", () => {
    const defines = brandDefines(BRANDS.whisk);
    expect(defines["__BRAND__.name"]).toBe('"Whisk"');
    expect(defines["__BRAND__.embedded"]).toBe("false");
    expect(defines["__BRAND__.storage.token"]).toBe('"mail:token"');
    expect(defines["__BRAND__"]).toBeUndefined();
    expect(defines["__BRAND__.storage"]).toBeUndefined();
  });

  test("whisk.email keeps the storage keys it has always used", () => {
    expect(BRANDS.whisk.storage).toEqual({
      token: "mail:token",
      theme: "mail:theme",
      auth: "mail",
      authDb: "mail-auth",
      storeDb: "mail-store",
    });
  });

  test("Union Mail shares no storage key with whisk.email", () => {
    const whisk = new Set(Object.values(BRANDS.whisk.storage));
    for (const value of Object.values(BRANDS.union.storage)) expect(whisk.has(value)).toBe(false);
  });
});
