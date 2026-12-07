import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const src = (p: string) => readFileSync(p, "utf8");

test("useAdminSearchState navigate keeps scroll and replaces history", () => {
  const s = src("src/lib/use-admin-search-state.ts");
  expect(s).toMatch(/navigate\(\{ to: "\/admin", resetScroll: false,[^\n]*replace: true/);
});

test("Accounting P&L sub-tab/filter setter keeps scroll", () => {
  const s = src("src/components/admin/accounting/AccountingPanel.tsx");
  expect(s).toMatch(/const go = useCallback\([^\n]*\n\s*void navigate\(\{ to: "\/admin", resetScroll: false, search: \(prev/);
});

test("Payments selectTab keeps scroll and still writes filter/sort", () => {
  const s = src("src/components/admin/PaymentsPanel.tsx");
  expect(s).toMatch(/resetScroll: false, search: \(prev\) => \(\{ \.\.\.prev, filter: tab === "all" \? undefined : statusFilterForTab\(tab\), sort: undefined \}\), replace: true/);
});

test("top-level tab navigation in admin.tsx is unchanged (no resetScroll)", () => {
  const s = src("src/routes/admin.tsx");
  const line = s.split("\n").find((l) => l.includes("search: a.add ? { tab: a.tab"))!;
  expect(line).toBeTruthy();
  expect(line).not.toContain("resetScroll");
  for (const l of s.split("\n").filter((l) => l.includes('search: { tab: "settings", section: "team" }') || l.includes('rootSearch("settings")'))) expect(l).not.toContain("resetScroll");
});
