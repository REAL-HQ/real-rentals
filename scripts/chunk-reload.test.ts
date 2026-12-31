import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CHUNK_RELOAD_KEY, isChunkLoadError, loadWithChunkReload, reloadOnceForChunkError } from "../src/lib/chunk-reload";

function env(start = 1_000_000) {
  const store = new Map<string, string>();
  let reloads = 0;
  let now = start;
  return {
    storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    reload: () => { reloads++; },
    now: () => now,
    tick: (ms: number) => { now += ms; },
    get reloads() { return reloads; },
    store,
  };
}

describe("chunk reload after a publish", () => {
  test("recognizes missing-chunk errors from each browser", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: https://drivereal.com/assets/BookingsWorkspace-Ch1Yj24B.js"))).toBe(true);
    expect(isChunkLoadError(new TypeError("error loading dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/x.css"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'tier')"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  test("refreshes once, then not again within a minute", () => {
    const e = env();
    const err = new TypeError("Failed to fetch dynamically imported module: /assets/BookingsWorkspace-old.js");
    expect(reloadOnceForChunkError(err, e)).toBe(true);
    expect(e.reloads).toBe(1);
    expect(e.store.get(CHUNK_RELOAD_KEY)).toBe("1000000");
    e.tick(5_000);
    expect(reloadOnceForChunkError(err, e)).toBe(false);
    expect(e.reloads).toBe(1);
    e.tick(60_000);
    expect(reloadOnceForChunkError(err, e)).toBe(true);
    expect(e.reloads).toBe(2);
  });

  test("other errors never refresh", () => {
    const e = env();
    expect(reloadOnceForChunkError(new Error("boom"), e)).toBe(false);
    expect(e.reloads).toBe(0);
  });

  test("a lazy tab import that hits a missing chunk refreshes instead of throwing", async () => {
    const e = env();
    const pending = loadWithChunkReload(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/old.js")), e);
    const settled = await Promise.race([pending.then(() => "resolved", () => "rejected"), new Promise((r) => setTimeout(() => r("pending"), 20))]);
    expect(settled).toBe("pending");
    expect(e.reloads).toBe(1);
  });

  test("a lazy import with a real error still throws so the tab shows it", async () => {
    const e = env();
    await expect(loadWithChunkReload(() => Promise.reject(new Error("boom")), e)).rejects.toThrow("boom");
    expect(e.reloads).toBe(0);
  });

  test("admin tabs load through the chunk reload and sit inside a tab boundary", () => {
    const admin = readFileSync(new URL("../src/routes/admin.tsx", import.meta.url), "utf8");
    expect(admin).toContain("loadWithChunkReload(load)");
    expect(admin).toMatch(/<AdminTabBoundary tab=\{tab\}>\s*<Suspense/);
    const root = readFileSync(new URL("../src/routes/__root.tsx", import.meta.url), "utf8");
    expect(root).toContain("installChunkReloadListener()");
    expect(root).toContain("reloadOnceForChunkError(error)");
  });
});
