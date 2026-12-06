import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { filledSegmentCount, GAUGE_SEGMENTS, gaugeTone } from "../src/components/SegmentedGauge";

describe("segmented gauge", () => {
  test("fills a share of the arc and keeps a sliver for a small percent", () => {
    expect(GAUGE_SEGMENTS).toBe(13);
    expect(filledSegmentCount(null)).toBe(0);
    expect(filledSegmentCount(0)).toBe(0);
    expect(filledSegmentCount(1)).toBe(1);
    expect(filledSegmentCount(86)).toBe(11);
    expect(filledSegmentCount(100)).toBe(13);
    expect(filledSegmentCount(140)).toBe(13);
  });

  test("green, amber, and red follow the thresholds", () => {
    expect(gaugeTone(null)).toBe("good");
    expect(gaugeTone(86)).toBe("good");
    expect(gaugeTone(70)).toBe("good");
    expect(gaugeTone(55)).toBe("warn");
    expect(gaugeTone(40)).toBe("warn");
    expect(gaugeTone(12)).toBe("bad");
  });

  test("the meter is flat token colors with a label under the arc", () => {
    const src = readFileSync("src/components/SegmentedGauge.tsx", "utf8");
    expect(src).toContain('role="meter"');
    expect(src).toContain("aria-valuemin={0}");
    expect(src).toContain("aria-valuemax={100}");
    expect(src).toContain("var(--success)");
    expect(src).toContain("var(--success-soft)");
    expect(src).toContain("var(--warning)");
    expect(src).toContain("var(--destructive)");
    expect(src).not.toContain("gradient");
    expect(src).not.toContain("shadow");
    expect(src).not.toContain("uppercase");
  });
});
