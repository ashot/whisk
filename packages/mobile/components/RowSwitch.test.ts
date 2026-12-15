import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// A live Switch inside a toggle row flips twice on a tap (once from the
// switch, once from the row), so the value never changes. Every toggle row
// draws RowSwitch, which takes no touches.
const ROOT = join(import.meta.dir, "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "ios" || name === "android" || name.startsWith(".")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith(".tsx") ? [path] : [];
  });
}

test("only RowSwitch renders a native Switch", () => {
  const offenders = [join(ROOT, "app"), join(ROOT, "components")]
    .flatMap(sources)
    .filter((path) => !path.endsWith("RowSwitch.tsx"))
    .filter((path) => /<Switch\b/.test(readFileSync(path, "utf8")))
    .map((path) => path.slice(ROOT.length + 1));
  expect(offenders).toEqual([]);
});

test("RowSwitch takes no touches and has no handler of its own", () => {
  const src = readFileSync(join(ROOT, "components/RowSwitch.tsx"), "utf8");
  expect(src).toContain('pointerEvents="none"');
  expect(src).not.toContain("onValueChange");
});
