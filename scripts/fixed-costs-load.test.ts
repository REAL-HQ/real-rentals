import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { FIXED_COSTS_LOAD_ERROR, isNetworkError, loadWithRetry } from "../src/lib/fixed-costs-load";

const noSleep = async () => {};

describe("Fixed Costs load retry (t906u)", () => {
  test("network errors are recognized, server errors are not", () => {
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new TypeError("NetworkError when attempting to fetch resource."))).toBe(true);
    expect(isNetworkError(new TypeError("Load failed"))).toBe(true);
    expect(isNetworkError(new Error("Unauthorized: No authorization header provided"))).toBe(false);
    expect(isNetworkError(new Error("Owner only"))).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });

  test("retries once after a network error, then succeeds", async () => {
    let calls = 0;
    const waits: number[] = [];
    const out = await loadWithRetry(async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return "ok";
    }, { delayMs: 1500, sleep: async (ms) => { waits.push(ms); } });
    expect(out).toBe("ok");
    expect(calls).toBe(2);
    expect(waits).toEqual([1500]);
  });

  test("gives up after the second network error", async () => {
    let calls = 0;
    await expect(loadWithRetry(async () => { calls += 1; throw new TypeError("Failed to fetch"); }, { sleep: noSleep })).rejects.toThrow("Failed to fetch");
    expect(calls).toBe(2);
  });

  test("server errors fail at once without a retry", async () => {
    let calls = 0;
    await expect(loadWithRetry(async () => { calls += 1; throw new Error("Owner only"); }, { sleep: noSleep })).rejects.toThrow("Owner only");
    expect(calls).toBe(1);
  });

  test("panel shows Could Not Load with Retry, never the raw error", () => {
    const src = readFileSync(new URL("../src/components/admin/FixedCostsPanel.tsx", import.meta.url), "utf8");
    expect(FIXED_COSTS_LOAD_ERROR).toBe("Could Not Load");
    expect(src).toContain("loadWithRetry(() => load())");
    expect(src).toContain("setError(FIXED_COSTS_LOAD_ERROR)");
    expect(src).toContain('data-testid="fixed-costs-retry"');
    expect(src).not.toMatch(/setError\(e instanceof Error \? e\.message/);
    expect(src).not.toContain("\u2014");
  });
});
