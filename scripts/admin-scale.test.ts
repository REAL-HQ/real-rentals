// The back office at 90% (Dolmar, Dec 8 2026). Run: bun test scripts/admin-scale.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { ADMIN_SCALE, ADMIN_SCALE_CLASS } from "../src/components/admin/AdminScale";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("src/styles.css");

describe("admin 90% scale", () => {
  test("the scale is 90% and lives on <html> only at 768px and wider", () => {
    expect(ADMIN_SCALE).toBe(0.9);
    expect(ADMIN_SCALE_CLASS).toBe("admin-scale");
    const rule = /@media \(min-width: 768px\) \{\s*html\.admin-scale \{\s*zoom: 0\.9;\s*\}\s*\}/;
    expect(css).toMatch(rule);
    // Never outside the media query: phones stay as they are.
    const outside = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, "");
    expect(outside).not.toContain("admin-scale");
    // A smaller root font size would miss the px-based sizes.
    expect(css).not.toMatch(/admin-scale[^{]*\{[^}]*font-size/);
  });

  test("full-height areas and menus are corrected for the scale", () => {
    expect(css).toContain("html.admin-scale .min-h-screen");
    expect(css).toContain("min-height: calc(100vh / 0.9);");
    expect(css).toMatch(/html\.admin-scale \[data-radix-popper-content-wrapper\] \{\s*zoom: calc\(1 \/ 0\.9\);/);
    expect(css).toMatch(/html\.admin-scale \[data-radix-popper-content-wrapper\] > \* \{\s*zoom: 0\.9;/);
    expect(css).toContain("--radix-select-trigger-width: calc(var(--radix-popper-anchor-width) / 0.9) !important;");
  });

  test("only the signed-in admin shell turns it on: no public, renter or owner route does", () => {
    const admin = read("src/routes/admin.tsx");
    expect(admin).toContain("<AdminScale />");
    // Inside the shell, not on the sign-in or no-access screens.
    expect(admin.indexOf("<AdminScale />")).toBeLessThan(admin.indexOf('aria-label="Main Navigation"'));
    expect(admin.match(/<AdminScale \/>/g)).toHaveLength(1);
    const routes = readdirSync(new URL("../src/routes", import.meta.url)).filter((name) => /\.tsx?$/.test(name) && name !== "admin.tsx");
    for (const name of routes) expect(read(`src/routes/${name}`), name).not.toMatch(/AdminScale|admin-scale/);
  });
});
