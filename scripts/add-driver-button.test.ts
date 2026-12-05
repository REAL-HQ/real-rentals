/**
 * Drivers header: Drivers | DNC stay the segmented toggle and Add Driver is its own
 * button beside it (Dolmar, Nov 29 2026). Source checks plus nav rules. No data.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { WORKSPACE_ACTION_TABS, navOwner, visibleWorkspaceTabs } from "../src/components/admin/nav-config";

const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
const ui = readFileSync(new URL("../src/components/admin/ui.tsx", import.meta.url), "utf8");
const block = admin.slice(admin.indexOf("const toggleTabs ="), admin.indexOf("const headerActions ="));

describe("Add Driver button", () => {
  test("Add Driver is an action tab; Drivers and DNC are not", () => {
    expect(WORKSPACE_ACTION_TABS.has("add_drivers")).toBe(true);
    expect(WORKSPACE_ACTION_TABS.has("drivers")).toBe(false);
    expect(WORKSPACE_ACTION_TABS.has("dnc")).toBe(false);
  });
  test("same tab, access and rail highlight as before", () => {
    expect(visibleWorkspaceTabs("drivers", "manager").map((t) => t.id)).toEqual(["drivers", "dnc", "add_drivers"]);
    expect(visibleWorkspaceTabs("drivers", "coordinator").map((t) => t.id)).toEqual(["drivers", "dnc"]);
    expect(navOwner("add_drivers")).toBe("drivers");
  });
  test("toggle holds only non-action tabs; action tabs render as a separate link", () => {
    expect(block).toContain("const toggleTabs = workspaceTabs.filter((v) => !WORKSPACE_ACTION_TABS.has(v.id));");
    expect(block).toContain("const actionTabs = workspaceTabs.filter((v) => WORKSPACE_ACTION_TABS.has(v.id));");
    expect(block).toContain("{toggleTabs.map((v) => (");
    expect(block).not.toContain("{workspaceTabs.map(");
    const tablist = block.indexOf("<SegmentedTabs");
    const action = block.indexOf("{actionTabs.map((v) => (");
    expect(tablist).toBeGreaterThan(-1);
    expect(ui).toContain('role="tablist"');
    expect(action).toBeGreaterThan(tablist);
    expect(block.slice(action)).not.toContain('role="tab"');
    expect(block).toContain("search={rootSearch(v.id)}");
  });
  test("white outlined button, same row, wraps on narrow screens", () => {
    expect(block).toContain('className="flex max-w-full flex-wrap items-center justify-end gap-2"');
    expect(block).toMatch(/rounded-lg border bg-white px-3 text-\[13px\] font-medium/);
    expect(block).not.toContain("bg-[#D03020]");
    expect(block).not.toContain("\u2014");
  });
});
