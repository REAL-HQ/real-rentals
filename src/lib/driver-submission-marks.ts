/**
 * Marks beside a name on the Drivers list.
 *
 * The yellow ×N badge used to add `resubmission_count` to the number of
 * linked duplicate rows. That counter also goes up when the same person
 * starts the public apply form again and the existing application is
 * resumed — one record, not a second submission. The yellow badge is only
 * for application rows actually linked by `primary_application_id`. Coming
 * back through the form is the separate gray chip: a return icon and ×N.
 *
 * Counts are display-only. Resume, dedupe and Merge Duplicates are unchanged,
 * and the profile's resubmission history is a different surface.
 */

export const DUPLICATE_SUBMISSION_TOOLTIP = "Duplicate submissions from same phone/email";
export const RETURNED_APPLICATION_TOOLTIP = "Started the application again; same application resumed";

export type DuplicateSubmissionMark = {
  /** Linked rows plus the primary, shown as ×N. */
  count: number;
  tooltip: string;
};

export type ReturnedApplicationMark = {
  /** Times the form was started, including the original. Shown as an icon and ×N. */
  count: number;
  /** Accessible name. The chip itself does not spell out the word Returned. */
  ariaLabel: string;
  tooltip: string;
};

export type DriverSubmissionMarks = {
  duplicate: DuplicateSubmissionMark | null;
  returned: ReturnedApplicationMark | null;
};

function wholeCount(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function driverSubmissionMarks(input: {
  /** Other application rows linked to this one (`history.length`). */
  linkedDuplicateCount: number;
  /** Times save (or a merge) recorded a repeat on this same row. */
  resubmissionCount?: number | null;
}): DriverSubmissionMarks {
  const linked = wholeCount(input.linkedDuplicateCount);
  const returned = wholeCount(input.resubmissionCount);
  return {
    duplicate:
      linked > 0
        ? { count: linked + 1, tooltip: DUPLICATE_SUBMISSION_TOOLTIP }
        : null,
    returned:
      returned > 0
        ? {
            count: returned + 1,
            ariaLabel: `Returned ${returned + 1} times`,
            tooltip: RETURNED_APPLICATION_TOOLTIP,
          }
        : null,
  };
}
