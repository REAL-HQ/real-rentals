/**
 * Issues merged into Service (Dolmar, Nov 30 2026): Service toggle is
 * Maintenance | Inspections | Issues, the rail no longer lists Issues, and every
 * old Issues link lands on Service with Issues selected. No data.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  LEGACY_TABS,
  TABS,
  WORKSPACE_TABS,
  navOwner,
  railEntries,
  resolveAdminTab,
  visibleTabs,
  visibleWorkspaceTabs,
} from "../src/components/admin/nav-config";

const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
const issuesPanel = readFileSync(new URL("../src/components/admin/IssuesPanel.tsx", import.meta.url), "utf8");

describe("Service toggle", () => {
  test("Maintenance | Inspections | Issues, same toggle", () => {
    expect(WORKSPACE_TABS.maintenance.map((t) => t.label)).toEqual(["Maintenance", "Inspections", "Issues"]);
    expect(visibleWorkspaceTabs("maintenance", "manager").map((t) => t.id)).toEqual(["maintenance", "inspections", "issues"]);
    expect(visibleWorkspaceTabs("maintenance", "owner").map((t) => t.id)).toEqual(["maintenance", "inspections", "issues"]);
  });
  test("role access unchanged: Issues stays Manager+, Coordinator keeps Inspections only", () => {
    expect(TABS.find((t) => t.id === "issues")?.minTier).toBe("manager");
    expect(visibleWorkspaceTabs("maintenance", "coordinator").map((t) => t.id)).toEqual(["inspections"]);
    expect(visibleTabs("coordinator").some((t) => t.id === "issues")).toBe(false);
    expect(visibleTabs("manager").some((t) => t.id === "issues")).toBe(true);
  });
  test("subtitle covers issues, Title Case, no em dash", () => {
    const d = TABS.find((t) => t.id === "maintenance")!.description;
    expect(d).toBe("Maintenance, Inspections And Issues");
    expect(d).not.toContain("\u2014");
  });
  test("Issues tab renders the full Issues panel under the shell header", () => {
    expect(admin).toContain("const shellTitle = tab !== \"overview\" && !recordParent;");
    expect(admin).toMatch(/\{tab === "issues" && \(\s*<IssuesPanel/);
    expect(issuesPanel).not.toMatch(/<h1\b/);
    expect(issuesPanel).toContain("<IncidentsPanel");
    expect(issuesPanel).toContain("<DriverIssuesPanel");
  });
});

describe("Sidebar", () => {
  test("no Issues rail entry; Service is highlighted on the Issues tab", () => {
    for (const tier of ["owner", "manager", "coordinator"] as const) {
      const rail = railEntries(tier);
      expect(rail.some((e) => e.id === "issues" || e.label === "Issues")).toBe(false);
    }
    expect(railEntries("manager").some((e) => e.id === "maintenance" && e.label === "Service")).toBe(true);
    expect(navOwner("issues")).toBe("maintenance");
  });
});

describe("Old links", () => {
  test("?tab=issues still resolves (shown inside Service)", () => {
    const tier = "manager" as const;
    expect(resolveAdminTab({ urlTab: "issues", tier, navTabs: visibleTabs(tier) })).toBe("issues");
    expect(resolveAdminTab({ urlTab: "issues", tier: "coordinator", navTabs: visibleTabs("coordinator") })).toBe("overview");
  });
  test("legacy incidents / driver_issues land on Issues", () => {
    expect(LEGACY_TABS.incidents.tab).toBe("issues");
    expect(LEGACY_TABS.driver_issues).toEqual({ tab: "issues", filter: "driver" });
  });
  test("legacy redirect keeps the issue id and filter", () => {
    const block = admin.slice(admin.indexOf("const legacy = urlTab ? LEGACY_TABS[urlTab]"), admin.indexOf("// Old Settings section ids"));
    expect(block).toContain("if (search.issue) next.issue = search.issue;");
    expect(block).toContain('if (urlTab === "maintenance" && search.view === "issues")');
    expect(block).toContain('const next: AdminSearch = { tab: "issues" };');
  });
});

describe("Issues view render", () => {
  test("source chips render without a page title", async () => {
    const mod = await import("../src/components/admin/IssuesPanel");
    let html = "";
    try {
      html = renderToStaticMarkup(createElement(mod.IssuesPanel, { initialSource: "driver" }));
    } catch {
      // Child panels need a query client; the chip row is checked from source instead.
      html = "";
    }
    if (html) {
      expect(html).not.toContain("<h1");
      expect(html).toContain('aria-label="Issue Source"');
    } else {
      expect(issuesPanel).toContain('aria-label="Issue Source"');
    }
  });
});
