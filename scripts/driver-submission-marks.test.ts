// Drivers list: the yellow ×N badge counts linked duplicate rows only.
// Coming back through the apply form is a separate gray chip: return icon and ×N.
// Run: bun test scripts/driver-submission-marks.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  driverSubmissionMarks,
  DUPLICATE_SUBMISSION_TOOLTIP,
  RETURNED_APPLICATION_TOOLTIP,
} from "../src/lib/driver-submission-marks";
import { DUPLICATE_BADGE_CLASS, RETURNED_LABEL_CLASS } from "../src/components/admin/DriverSubmissionMarks";

describe("driverSubmissionMarks", () => {
  test("a first application shows neither mark", () => {
    expect(driverSubmissionMarks({ linkedDuplicateCount: 0, resubmissionCount: 0 })).toEqual({
      duplicate: null,
      returned: null,
    });
    expect(driverSubmissionMarks({ linkedDuplicateCount: 0, resubmissionCount: null }).returned).toBeNull();
    expect(driverSubmissionMarks({ linkedDuplicateCount: 0 }).duplicate).toBeNull();
  });

  test("coming back through the form is a return chip, not a duplicate", () => {
    const marks = driverSubmissionMarks({ linkedDuplicateCount: 0, resubmissionCount: 1 });
    expect(marks.duplicate).toBeNull();
    expect(marks.returned).toEqual({
      count: 2,
      ariaLabel: "Returned 2 times",
      tooltip: RETURNED_APPLICATION_TOOLTIP,
    });
  });

  test("the accessible name counts the original start plus each resume", () => {
    expect(driverSubmissionMarks({ linkedDuplicateCount: 0, resubmissionCount: 4 }).returned?.ariaLabel).toBe(
      "Returned 5 times",
    );
    expect(driverSubmissionMarks({ linkedDuplicateCount: 0, resubmissionCount: 4 }).returned?.count).toBe(5);
  });

  test("linked duplicate rows keep the yellow badge and its tooltip", () => {
    const marks = driverSubmissionMarks({ linkedDuplicateCount: 2, resubmissionCount: 0 });
    expect(marks.returned).toBeNull();
    expect(marks.duplicate).toEqual({ count: 3, tooltip: DUPLICATE_SUBMISSION_TOOLTIP });
    expect(DUPLICATE_SUBMISSION_TOOLTIP).toBe("Duplicate submissions from same phone/email");
  });

  test("a resumed application that also has linked rows shows both, uncombined", () => {
    // The old badge was ×(history.length + resubmission_count + 1) = ×4.
    const marks = driverSubmissionMarks({ linkedDuplicateCount: 1, resubmissionCount: 2 });
    expect(marks.duplicate?.count).toBe(2);
    expect(marks.returned).toEqual({
      count: 3,
      ariaLabel: "Returned 3 times",
      tooltip: "Started the application again; same application resumed",
    });
  });

  test("a non-positive or non-numeric counter shows nothing", () => {
    expect(driverSubmissionMarks({ linkedDuplicateCount: -1, resubmissionCount: 0 }).duplicate).toBeNull();
    expect(driverSubmissionMarks({ linkedDuplicateCount: Number.NaN, resubmissionCount: -3 }).returned).toBeNull();
  });
});

describe("Drivers list wiring", () => {
  const panel = readFileSync("src/components/admin/DriversPanel.tsx", "utf8");
  const marks = readFileSync("src/components/admin/DriverSubmissionMarks.tsx", "utf8");

  test("the list passes linked rows and the form counter in separately", () => {
    expect(panel).not.toContain("history.length + (a.resubmission_count");
    expect(panel).not.toContain("dupeCount");
    expect(panel).toContain("linkedDuplicateCount={history.length}");
    expect(panel).toContain("resubmissionCount={a.resubmission_count}");
    expect(panel).toContain("<DriverSubmissionMarks");
  });

  test("the yellow badge keeps its icon, colors and copy", () => {
    expect(DUPLICATE_BADGE_CLASS).toBe(
      "inline-flex shrink-0 items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-[rgba(255,204,51,0.20)] text-[#946800] hover:bg-[#FFCC33]",
    );
    expect(marks).toContain("<Copy className=\"w-3 h-3\" />");
    expect(marks).toContain("title={marks.duplicate.tooltip}");
  });

  test("the return chip matches the yellow badge size and stays flat", () => {
    expect(RETURNED_LABEL_CLASS).toContain("bg-[#F4F4F6]");
    expect(RETURNED_LABEL_CLASS).toContain("text-[#55555E]");
    expect(RETURNED_LABEL_CLASS).toContain("gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded");
    expect(RETURNED_LABEL_CLASS).not.toContain("amber");
    expect(RETURNED_LABEL_CLASS).not.toMatch(/gradient|border/);
    expect(marks).toContain('<RotateCcw className="w-3 h-3" aria-hidden="true" />');
    expect(marks).toContain("×{marks.returned.count}");
    expect(marks).not.toContain("Returned ×");
    expect(marks).toContain("aria-label={marks.returned.ariaLabel}");
    expect(marks).toContain("title={marks.returned.tooltip}");
  });

  test("the profile resubmission chip is unchanged", () => {
    expect(panel).toContain("Merged {driver.resubmission_count} Duplicate");
    expect(panel).toContain('{driver.resubmission_count === 1 ? "" : "s"}');
  });
});
