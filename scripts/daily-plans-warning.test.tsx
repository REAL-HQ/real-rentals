import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { loadDailyRentPlans, loadDailyRentPlansWithStatus } from "../src/lib/daily-rent-plans.server";
import { DailyPlansWarningView, DAILY_PLANS_WARNING_TEXT } from "../src/components/admin/DailyPlansWarning";

const fake = (r: () => any) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => r() }) }) }) });
const quiet = () => { const e = console.error; console.error = () => {}; return () => { console.error = e; }; };

describe("loadDailyRentPlansWithStatus", () => {
  test("read error -> ok=false, empty map", async () => {
    const r = quiet(); const out = await loadDailyRentPlansWithStatus(fake(() => ({ error: { message: "x" } }))); r();
    expect(out.ok).toBe(false); expect(out.plans.size).toBe(0);
  });
  test("throw -> ok=false", async () => {
    const r = quiet(); const out = await loadDailyRentPlansWithStatus(fake(() => { throw new Error("boom"); })); r();
    expect(out.ok).toBe(false);
  });
  test("missing row -> ok=true", async () => {
    const out = await loadDailyRentPlansWithStatus(fake(() => ({ data: null, error: null })));
    expect(out.ok).toBe(true); expect(out.plans.size).toBe(0);
  });
  test("wrapper still returns an empty Map on failure", async () => {
    const r = quiet(); const m = await loadDailyRentPlans(fake(() => { throw new Error("boom"); })); r();
    expect(m).toBeInstanceOf(Map); expect(m.size).toBe(0);
  });
});

describe("DailyPlansWarningView", () => {
  test("hidden when ok", () => {
    expect(renderToStaticMarkup(<DailyPlansWarningView ok onRetry={() => {}} />)).toBe("");
  });
  test("shows exact text and Retry when not ok", () => {
    const html = renderToStaticMarkup(<DailyPlansWarningView ok={false} onRetry={() => {}} />);
    expect(DAILY_PLANS_WARNING_TEXT).toBe("Daily rent plans couldn't load, so amounts on this page may assume weekly billing.");
    expect(html).toContain("Daily rent plans couldn&#x27;t load, so amounts on this page may assume weekly billing.");
    expect(html).toContain('role="status"');
    expect(html).toContain(">Retry</button>");
  });
});

test("checkDailyRentPlans enforces auth and staff tier, no plan contents", () => {
  const src = readFileSync("src/lib/daily-rent-plans.functions.ts", "utf8");
  expect(src).toContain(".middleware([requireSupabaseAuth])");
  expect(src).toMatch(/await requireStaff\(context\.userId\)/);
  expect(src).toContain("return { ok, checkedAt");
  expect(src).not.toMatch(/plans[,}]/);
});
