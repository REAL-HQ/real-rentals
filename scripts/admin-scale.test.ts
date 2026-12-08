// The back office at 90% (Dolmar, Dec 8 2026). Run: bun test scripts/admin-scale.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { ADMIN_SCALE, ADMIN_SCALE_CLASS, BACK_OFFICE_SCALE_ROUTES } from "../src/components/admin/AdminScale";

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

  test("every back-office route turns it on, and no public or renter route does", () => {
    // Dolmar, Dec 8 2026: all back-office pages for every role, the sign-in screens and the Owner Portal included.
    expect([...BACK_OFFICE_SCALE_ROUTES]).toEqual(["admin.tsx", "login.tsx", "set-password.tsx", "invite.tsx", "auth/confirm.tsx", "owner.tsx"]);
    for (const name of BACK_OFFICE_SCALE_ROUTES) {
      const source = read(`src/routes/${name}`);
      expect(source.match(/<AdminScale \/>/g), name).toHaveLength(1);
      expect(source, name).toContain('import { AdminScale } from "@/components/admin/AdminScale";');
    }
    // /admin: on the route entry, so its own sign-in and no-access screens are scaled too.
    const admin = read("src/routes/admin.tsx");
    expect(admin.indexOf("<AdminScale />")).toBeLessThan(admin.indexOf("function Admin("));
    // Every other route file, at any depth: public pages, apply, booking, signing and the renter portal.
    const walk = (dir: string): string[] => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(`${dir}/${entry.name}`) : /\.tsx?$/.test(entry.name) ? [`${dir}/${entry.name}`] : []));
    const scaled = new Set(BACK_OFFICE_SCALE_ROUTES.map((name) => `src/routes/${name}`));
    const others = walk("src/routes").filter((path) => !scaled.has(path));
    expect(others).toContain("src/routes/portal.tsx");
    expect(others).toContain("src/routes/index.tsx");
    expect(others).toContain("src/routes/apply.tsx");
    for (const path of others) expect(read(path), path).not.toMatch(/AdminScale|admin-scale/);
  });
});
