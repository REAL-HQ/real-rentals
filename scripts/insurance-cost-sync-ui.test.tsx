// Insurance cost sync UI. Run: bun test scripts/insurance-cost-sync-ui.test.tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { InsuranceCostForm, type InsurancePromptValue } from "../src/components/admin/InsuranceCostPrompt";
import { InsuranceReminderBannerView } from "../src/components/admin/InsuranceReminderBanner";
import { RenterInsuranceReminders } from "../src/components/admin/RenterInsuranceReminders";
import type { InsuranceFollowUp } from "../src/lib/insurance-cost-sync";

const R1 = "d90c371e-c255-4bad-bfb1-6360645ccc14";
const value: InsurancePromptValue = {
  prompt: { status: "ok", canEdit: true, notTracked: false, rental: { id: R1, renter: "Jayson Fonseca", vehicleId: "v1", vehicle: { year: 2015, make: "Ford", model: "Fusion", plate: "EC20LK", vin: "1FA6P0G70F5131701" } }, current: null },
  reason: "vehicle_swap",
  amount: "",
  frequency: "monthly",
  nextDueOn: "",
  notes: "",
};
const follow: InsuranceFollowUp = { rentalId: R1, renter: "Jayson Fonseca", vehicleId: "v1", itemId: "i1", checkPolicy: true, reason: "vehicle_swap", since: "2026-11-30T16:00:00.000Z", reminderOpen: true, notTracked: false };
const noop = () => {};

describe("prompt form", () => {
  const html = renderToStaticMarkup(<InsuranceCostForm value={value} busy={false} onChange={noop} onSkip={noop} onSave={noop} />);
  test("Skip and Save, Skip enabled with an empty amount", () => {
    expect(html).toContain('data-testid="insurance-cost-skip"');
    expect(html).toContain('data-testid="insurance-cost-save"');
    expect(html).not.toMatch(/data-testid="insurance-cost-skip"[^>]* disabled=""/);
  });
  test("says the change is already saved", () => {
    expect(html).toContain("Vehicle Swap for Jayson Fonseca on EC20LK. The change is already saved.");
  });
  test("uses the shared white dropdown, not a native select", () => {
    expect(html).toMatch(/role="combobox"[^>]*white-popup|white-popup[^>]*role="combobox"|role="combobox"[\s\S]*?white-popup/);
    expect(html).not.toMatch(/<select(?![^>]*aria-hidden="true")/);
    expect(html).toMatch(/Monthly/);
  });
});

describe("renter profile banner", () => {
  test("Owner sees Add Cost, Dismiss and No Insurance", () => {
    const html = renderToStaticMarkup(<InsuranceReminderBannerView followUp={follow} plate="EC20LK" canClose isOwner busy={false} onAct={noop} />);
    expect(html).toContain("Reminder: Vehicle Swap, Nov 30, 2026");
    expect(html).toContain("Add Cost");
    expect(html).toContain('data-testid="insurance-reminder-dismiss"');
    expect(html).toContain('data-testid="insurance-reminder-none"');
    expect(html).not.toMatch(/\$\d/);
  });
  test("Coordinator sees the reminder but cannot close it or see amounts", () => {
    const html = renderToStaticMarkup(<InsuranceReminderBannerView followUp={follow} plate="EC20LK" canClose={false} isOwner={false} busy={false} onAct={noop} />);
    expect(html).toContain("Reminder");
    expect(html).not.toContain("Add Cost");
    expect(html).not.toContain("insurance-reminder-dismiss");
  });
});

describe("Fixed Costs reminders", () => {
  test("lists each follow-up with Add Cost, Dismiss and No Insurance", () => {
    const html = renderToStaticMarkup(<RenterInsuranceReminders items={[{ followUp: follow, plate: "EC20LK" }]} busy={false} disabled={false} onAdd={noop} onAct={noop} />);
    expect(html).toContain("Reminders (1)");
    expect(html).toContain("Jayson Fonseca");
    expect(html).toContain("No Insurance");
  });
  test("renders nothing when there is nothing to check", () => {
    expect(renderToStaticMarkup(<RenterInsuranceReminders items={[]} busy={false} disabled={false} onAdd={noop} onAct={noop} />)).toBe("");
  });
});
