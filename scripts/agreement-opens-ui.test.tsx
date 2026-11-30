/**
 * Agreement opens badge (t854u): "Opened 3x", last open in the tooltip,
 * nothing when tracking is not set up. Run: bun test scripts/agreement-opens-ui.test.tsx
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AgreementOpensBadge } from "../src/components/admin/AgreementOpensBadge";
import { SameCarAgreementsView } from "../src/components/admin/SameCarAgreements";

const TZ = "America/New_York";
const opens = { count: 3, firstAt: "2026-12-20T15:00:00Z", lastAt: "2026-12-25T00:40:00Z" };

describe("badge", () => {
  test("count and last open tooltip", () => {
    const html = renderToStaticMarkup(<AgreementOpensBadge opens={opens} status="viewed" timeZone={TZ} />);
    expect(html).toContain("Opened 3x");
    expect(html).toContain("Last Opened Dec 24, 2026 7:40 PM");
    expect(html).toContain("First Opened Dec 20, 2026 10:00 AM");
    expect(html).toContain('data-count="3"');
    expect(html).not.toContain("—");
  });
  test("Not Opened for a sent agreement nobody opened", () => {
    const html = renderToStaticMarkup(<AgreementOpensBadge opens={{ count: 0, firstAt: null, lastAt: null }} status="sent" />);
    expect(html).toContain("Not Opened");
  });
  test("nothing before the migration, for drafts, or for a voided one never opened", () => {
    expect(renderToStaticMarkup(<AgreementOpensBadge opens={null} status="sent" />)).toBe("");
    expect(renderToStaticMarkup(<AgreementOpensBadge opens={undefined} />)).toBe("");
    expect(renderToStaticMarkup(<AgreementOpensBadge opens={opens} status="draft" />)).toBe("");
    expect(renderToStaticMarkup(<AgreementOpensBadge opens={{ count: 0, firstAt: null, lastAt: null }} status="voided" />)).toBe("");
    expect(renderToStaticMarkup(<AgreementOpensBadge opens={opens} status="signed" timeZone={TZ} />)).toContain("Opened 3x");
  });
});

describe("Same Car", () => {
  const summary = {
    show: true,
    count: 2,
    rows: [
      { agreementId: "a1", applicationId: "p1", name: "Ana Diaz", state: "Viewed", sentLabel: "Dec 20, 2026" },
      { agreementId: "a2", applicationId: "p2", name: "Ben Ruiz", state: "Sent", sentLabel: "Dec 21, 2026" },
    ],
  } as any;
  test("each applicant shows their opens", () => {
    const html = renderToStaticMarkup(<SameCarAgreementsView summary={summary} opens={new Map([["a1", opens]])} />);
    expect(html).toContain("Opened 3x");
    expect(html).toContain("Not Opened");
  });
  test("no opens map, no badge", () => {
    const html = renderToStaticMarkup(<SameCarAgreementsView summary={summary} />);
    expect(html).not.toContain("agreement-opens");
  });
});
