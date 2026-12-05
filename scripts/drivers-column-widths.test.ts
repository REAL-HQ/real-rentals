/**
 * Drivers list column widths. Class checks only.
 * The table fills the card at 1024, 1280 and 1512 with no dead space on the
 * right: Name takes the width the fixed columns leave, the actions column is a
 * narrow fixed slot pinned far right, and the name is not capped at 105px.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const src = readFileSync("src/components/admin/DriversPanel.tsx", "utf8");
const table = src.slice(src.indexOf('data-testid="drivers-table"') - 80);
const head = table.slice(0, table.indexOf("</thead>"));

describe("drivers column widths", () => {
  test("the table stays full width and fixed with no min-width scroll", () => {
    expect(src).toContain('<table className="w-full table-fixed text-sm" data-testid="drivers-table">');
    expect(src).not.toContain("max-lg:min-w-[56rem]");
  });

  test("Name takes the leftover width at lg and up", () => {
    expect(head).toContain('label="Name"');
    expect(head).toContain('className="max-lg:w-[28%] text-left font-medium px-2 py-2.5 border-b border-border"');
  });

  test("the other columns keep their shares", () => {
    for (const [w, label] of [
      ["w-[11%]", "Contact"],
      ["w-[13%]", "Status"],
      ["w-[12%]", "Phone"],
      ["w-[16%] xl:w-[18%]", "Email"],
      ["w-[13%]", "Readiness"],
      ["w-[11%]", "Applied"],
    ]) {
      expect(head).toContain(`label="${label}"`);
      expect(head).toContain(`className="${w}`);
    }
  });

  test("the actions column is a narrow fixed slot pinned right", () => {
    expect(head).toContain("w-10 px-2 py-2.5 border-b border-border text-right sticky right-0");
    expect(head).not.toContain("w-[7%]");
  });

  test("the name fills its cell and truncates only when it must", () => {
    expect(src).toContain('<div className="flex min-w-0 items-center gap-2 max-lg:max-w-[12rem]" data-testid="driver-name-cell">');
    expect(src).toContain('<span className="min-w-0 truncate" title={a.full_name ?? undefined}>');
    expect(src).not.toContain("max-w-[105px]");
  });
});
