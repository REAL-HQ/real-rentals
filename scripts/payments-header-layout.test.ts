/**
 * Workspace headers that have a section toggle share one layout: the pill
 * sits on the title row at the far right, and the subtitle stays under the
 * title. Drivers, Payments, Service, and Partners all use it. Class checks only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const admin = readFileSync("src/routes/admin.tsx", "utf8");
const nav = readFileSync("src/components/admin/nav-config.ts", "utf8");
const ui = readFileSync("src/components/admin/ui.tsx", "utf8");

describe("Workspace headers put the section toggle on the title row", () => {
  it("uses one title-row layout for every workspace toggle, with the subtitle underneath", () => {
    assert.match(admin, /const shellTitle = tab !== "overview" && !recordParent/);
    assert.doesNotMatch(admin, /paymentsHeader/);
    assert.doesNotMatch(admin, /-mx-4 px-4 md:mx-0 md:px-0 mb-3 overflow-x-auto/);
    assert.match(admin, /<PageHeader/);
    assert.match(admin, /actions=\{headerActions\}/);
    assert.match(admin, /headerActions = sectionToggle/);
    const header = ui.slice(ui.indexOf("export function PageHeader"), ui.indexOf("export function FlatCard"));
    assert.match(header, /flex flex-wrap items-center justify-between gap-x-4 gap-y-2/);
    assert.match(header, /<h1 className="shrink-0 text-\[22px\] font-semibold tracking-tight text-\[#111114\]">\{title\}<\/h1>/);
    assert.match(header, /\{actions\}/);
    assert.match(header, /text-\[13px\] text-\[#9A9AA3\]/);
    assert.ok(header.indexOf("<h1") < header.indexOf("{actions}"));
    assert.ok(header.indexOf("{actions}") < header.indexOf("{description"));
    assert.doesNotMatch(header, /gradient|border-l-|border-t-\[|accent/);
  });

  it("covers Drivers, Payments, Service, and Partners with the same toggle", () => {
    assert.match(nav, /drivers: \[\{ id: "drivers", label: "Drivers" \}, \{ id: "dnc", label: "DNC" \}, \{ id: "add_drivers", label: "Add Driver" \}\]/);
    assert.match(nav, /payments: \[\{ id: "payments", label: "Payments" \}, \{ id: "charges", label: "Charges" \}/);
    assert.match(nav, /maintenance: \[\{ id: "maintenance", label: "Maintenance" \}, \{ id: "inspections", label: "Inspections" \}, \{ id: "issues", label: "Issues" \}\]/);
    assert.match(nav, /partners: \[\{ id: "partners", label: "Owners" \}, \{ id: "vendors", label: "Vendors" \}\]/);
    assert.match(admin, /workspaceTabs\.length > 1 && !recordParent/);
    assert.match(admin, /ownerTab in WORKSPACE_TABS/);
  });

  it("keeps the segmented toggle's markup and still hides the shell title on records", () => {
    assert.match(ui, /role="tablist"/);
    assert.match(ui, /inline-flex w-max rounded-lg bg-\[#F0F0F2\] p-0\.5/);
    assert.match(ui, /bg-white text-\[#111114\] shadow-sm/);
    assert.match(ui, /text-\[#55555E\] hover:text-\[#111114\]/);
    assert.match(admin, /<SegmentedTabs/);
    assert.match(admin, /aria-selected=\{tab === v\.id\}/);
    assert.match(admin, /segmentedTabClass\(tab === v\.id\)/);
    assert.match(admin, /tab !== "overview" && !recordParent/);
  });
});
