import { describe, expect, test } from "bun:test";
import {
  buildRenewals,
  daysLeftText,
  parseEstimateInput,
  readRenewalSettings,
  reminderBucket,
  reminderKey,
  renewalBadges,
  type RenewalsInput,
  type RenewalSourceVehicle,
} from "../src/lib/renewals";
import { runRenewalReminders, renewalDigestHtml } from "../src/lib/renewals.server";
import { AUTOMATIONS, isAutomationOn, settingKeyForEmailWorkflow } from "../src/lib/automation-catalog";
import { visibleTabs } from "../src/components/admin/nav-config";

const car = (id: string, over: Partial<RenewalSourceVehicle> = {}): RenewalSourceVehicle => ({
  id,
  year: 2015,
  make: "Ford",
  model: "Fusion",
  plate: "TEST" + id.slice(-2),
  vin: "1FA6P0G78E53801" + id.slice(-2),
  unitNumber: "RR-" + id.slice(-2),
  status: "rented",
  registrationExpiresOn: null,
  insuranceExpiresOn: null,
  currentOdometer: 100_000,
  lastOilChangeMiles: null,
  oilIntervalMiles: 5000,
  ...over,
});

const base = (over: Partial<RenewalsInput> = {}): RenewalsInput => ({
  today: "2027-01-02",
  vehicles: [],
  renters: [],
  schedules: [],
  registrationExpenses: [],
  services: [],
  settings: { registrationEstimateCents: null },
  ...over,
});

describe("buildRenewals", () => {
  test("status, days left and soonest-first order across item types", () => {
    const r = buildRenewals(
      base({
        vehicles: [
          car("v01", { registrationExpiresOn: "2027-06-30", insuranceExpiresOn: "2027-07-01" }),
          car("v02", { registrationExpiresOn: "2026-12-20" }),
          car("v03", { registrationExpiresOn: "2027-01-20" }),
        ],
        renters: [{ applicationId: "a1", vehicleId: "v01", name: "Sample Renter", licenseExpiration: "2027-02-10", insuranceExpiresOn: null, licenseDocExpiresAt: "2027-01-27", insuranceDocExpiresAt: "2027-05-27" }],
      }),
    );
    expect(r.items.map((i) => [i.kind, i.vehicleId, i.status, i.daysLeft])).toEqual([
      ["registration", "v02", "expired", -13],
      ["registration", "v03", "due", 18],
      ["renter_license", "v01", "due", 25],
      ["renter_insurance", "v01", "ok", 145],
      ["registration", "v01", "ok", 179],
      ["fleet_insurance", "v01", "ok", 180],
    ]);
    const lic = r.items.find((i) => i.kind === "renter_license")!;
    expect(lic.renterName).toBe("Sample Renter");
    expect(lic.dueOn).toBe("2027-01-27");
    expect(daysLeftText(r.items[0])).toBe("13 Days Ago");
  });

  test("registration cost: last renewal expense, else the staff estimate, else Set Estimate; the first tag (onboarding) never counts", () => {
    const vehicles = [car("v01", { registrationExpiresOn: "2027-03-01" }), car("v02", { registrationExpiresOn: "2027-03-15" })];
    const registrationExpenses = [
      { vehicleId: "v01", category: "registration", amount: "250.00", incurredOn: "2025-03-01" },
      { vehicleId: "v01", category: "registration", amount: "260.50", incurredOn: "2026-03-01" },
      { vehicleId: "v02", category: "onboarding", amount: "299.10", incurredOn: "2026-12-21" },
    ];
    const none = buildRenewals(base({ vehicles, registrationExpenses }));
    expect(none.registration.lines.map((l) => [l.vehicleId, l.estCostCents, l.costSource])).toEqual([
      ["v01", 26050, "last_renewal"],
      ["v02", null, "set_estimate"],
    ]);
    expect(none.registration.totalCents).toBe(26050);
    expect(none.registration.unpriced).toBe(1);
    const est = buildRenewals(base({ vehicles, registrationExpenses, settings: { registrationEstimateCents: 22500 } }));
    expect(est.registration.lines[1]).toMatchObject({ estCostCents: 22500, costSource: "estimate" });
    expect(est.registration.totalCents).toBe(48550);
    expect(est.windows.find((w) => w.days === 90)).toMatchObject({ count: 2, costCents: 48550 });
    expect(est.windows.find((w) => w.days === 30)).toMatchObject({ count: 0, costCents: 0 });
  });

  test("windows exclude expired; expired has its own total", () => {
    const r = buildRenewals(
      base({
        vehicles: [car("v01", { registrationExpiresOn: "2026-12-31" }), car("v02", { registrationExpiresOn: "2027-02-15" })],
        settings: { registrationEstimateCents: 10000 },
      }),
    );
    expect(r.expired).toMatchObject({ count: 1, costCents: 10000 });
    expect(r.windows.map((w) => [w.days, w.count])).toEqual([[30, 0], [60, 1], [90, 1]]);
  });

  test("service by date and by miles; inspection from the schedule; oil from vehicle miles when there is no schedule", () => {
    const r = buildRenewals(
      base({
        vehicles: [car("v01", { currentOdometer: 165_997 }), car("v02", { currentOdometer: 155_039 }), car("v03", { currentOdometer: 80_000, lastOilChangeMiles: 76_000 })],
        schedules: [
          { id: "s1", vehicleId: "v01", item: "Oil Change", category: "oil_change", nextDueOn: null, nextDueMiles: 166_869 },
          { id: "s2", vehicleId: "v02", item: "Oil Change", category: "oil_change", nextDueOn: "2027-03-31", nextDueMiles: 159_782 },
          { id: "s3", vehicleId: "v02", item: "Brake Inspection", category: "brakes", nextDueOn: "2027-01-05", nextDueMiles: null },
        ],
        services: [{ vehicleId: "v02", category: "oil_change", totalCost: "79.99", doneOn: "2026-10-01" }],
      }),
    );
    const s1 = r.items.find((i) => i.key === "service:s1")!;
    expect(s1).toMatchObject({ status: "due", milesLeft: 872, daysLeft: null, dueMiles: 166_869 });
    expect(daysLeftText(s1)).toBe("872 mi Left");
    const s2 = r.items.find((i) => i.key === "service:s2")!;
    expect(s2).toMatchObject({ status: "ok", daysLeft: 88, milesLeft: 4743, estCostCents: 7999, costSource: "last_service" });
    expect(r.items.find((i) => i.key === "inspection:s3")).toMatchObject({ kind: "inspection", label: "Brake Inspection", status: "due" });
    expect(r.items.find((i) => i.key === "service:oil:v03")).toMatchObject({ label: "Oil Change", dueMiles: 81_000, milesLeft: 1000, status: "due" });
    // No oil schedule row is duplicated from vehicle miles.
    expect(r.items.filter((i) => i.vehicleId === "v01" && i.kind === "service").length).toBe(1);
  });

  test("missing registration list skips archived and retired cars; typed text kept as entered", () => {
    const r = buildRenewals(
      base({
        vehicles: [
          car("v01", { make: "Lincoln", model: "MKX", registrationExpiresOn: null }),
          car("v02", { registrationExpiresOn: "2027-06-30" }),
          car("v03", { status: "retired" }),
          car("v04", { status: "archived" }),
        ],
      }),
    );
    expect(r.missingRegistration.map((v) => [v.id, v.model])).toEqual([["v01", "MKX"]]);
    expect(r.vehicles.map((v) => v.id)).toEqual(["v01", "v02"]);
  });

  test("vehicle badge only within 30 days or expired", () => {
    const r = buildRenewals(
      base({ vehicles: [car("v01", { registrationExpiresOn: "2027-01-20" }), car("v02", { registrationExpiresOn: "2027-06-30" }), car("v03", { insuranceExpiresOn: "2026-12-01" })] }),
    );
    const badges = renewalBadges(r.items);
    expect(Object.keys(badges).sort()).toEqual(["v01", "v03"]);
    expect(badges.v01).toMatchObject({ status: "due", label: "Expiring" });
    expect(badges.v03).toMatchObject({ status: "expired", label: "Expired" });
    expect(badges.v01.title).toBe("Registration Jan 20, 2027");
  });
});

describe("settings and inputs", () => {
  test("Registration Estimate is empty by default and only a positive whole-cent number counts", () => {
    expect(readRenewalSettings(null)).toEqual({ registrationEstimateCents: null });
    expect(readRenewalSettings({ registrationEstimateCents: -5 })).toEqual({ registrationEstimateCents: null });
    expect(readRenewalSettings({ registrationEstimateCents: 28910 })).toEqual({ registrationEstimateCents: 28910 });
    expect(parseEstimateInput("$289.10")).toBe(28910);
    expect(parseEstimateInput("1,250")).toBe(125000);
    expect(parseEstimateInput("")).toBeNull();
    expect(() => parseEstimateInput("abc")).toThrow();
    expect(() => parseEstimateInput("0")).toThrow();
  });
});

describe("reminders", () => {
  const at = (d: number) => {
    const today = new Date(Date.UTC(2027, 0, 2));
    today.setUTCDate(today.getUTCDate() + d);
    return today.toISOString().slice(0, 10);
  };
  test("one threshold per item: 60, 30, 7, expiry day", () => {
    const r = buildRenewals(base({ vehicles: [61, 60, 31, 30, 8, 7, 1, 0, -3].map((d, i) => car("v" + String(i).padStart(2, "0"), { registrationExpiresOn: at(d) })) }));
    const byDays = new Map(r.items.map((i) => [i.daysLeft, reminderBucket(i)]));
    expect([61, 60, 31, 30, 8, 7, 1, 0, -3].map((d) => byDays.get(d))).toEqual([null, 60, 60, 30, 30, 7, 7, 0, 0]);
  });

  function fakeAdmin(existing: string[] = []) {
    const rows = new Map<string, any>(existing.map((k) => [k, { key: k, status: "sent" }]));
    const calls: string[] = [];
    const admin = {
      rows,
      calls,
      from(table: string) {
        if (table !== "team_alert_sends") throw new Error("unexpected table " + table);
        return {
          insert(row: any) {
            calls.push("insert");
            if (rows.has(row.key)) return Promise.resolve({ error: { code: "23505", message: "duplicate key" } });
            rows.set(row.key, { ...row });
            return Promise.resolve({ error: null });
          },
          update(patch: any) {
            return { in: (_c: string, keys: string[]) => { keys.forEach((k) => Object.assign(rows.get(k), patch)); return Promise.resolve({ error: null }); } };
          },
          delete() {
            return { in: (_c: string, keys: string[]) => ({ eq: () => { keys.forEach((k) => rows.delete(k)); return Promise.resolve({ error: null }); } }) };
          },
        };
      },
    };
    return admin;
  }

  const report = () =>
    buildRenewals(
      base({
        vehicles: [car("v01", { registrationExpiresOn: at(7) }), car("v02", { registrationExpiresOn: at(200) })],
        renters: [{ applicationId: "a1", vehicleId: "v01", name: "Sample Renter", licenseExpiration: at(25), insuranceExpiresOn: null, licenseDocExpiresAt: null, insuranceDocExpiresAt: null }],
      }),
    );

  test("one digest to the team inbox; each item and threshold once", async () => {
    const admin = fakeAdmin();
    const sent: any[] = [];
    const sendEmail = async (a: any) => { sent.push(a); return { ok: true }; };
    const first = await runRenewalReminders(admin, { report: report(), sendEmail, to: "team@example.com" });
    expect(first.status).toBe("sent");
    expect(first.items).toBe(2);
    expect(sent.length).toBe(1);
    expect(sent[0].to).toBe("team@example.com");
    expect(sent[0].track.workflow).toBe("renewal_reminders");
    expect(sent[0].subject).toBe("Renewals Due: 2 Items");
    expect(sent[0].html).toContain("Registration");
    expect(sent[0].html).toContain("License");
    expect(sent[0].html).not.toContain("—");
    const again = await runRenewalReminders(admin, { report: report(), sendEmail, to: "team@example.com" });
    expect(again.status).toBe("nothing_due");
    expect(sent.length).toBe(1);
    expect([...admin.rows.values()].every((r) => r.status === "sent" && r.kind === "renewal_reminder")).toBe(true);
  });

  test("a failed send releases its claims so the next run retries", async () => {
    const admin = fakeAdmin();
    const res = await runRenewalReminders(admin, { report: report(), sendEmail: async () => ({ ok: false }), to: "team@example.com" });
    expect(res.status).toBe("failed");
    expect(admin.rows.size).toBe(0);
  });

  test("already-sent keys are skipped", async () => {
    const r = report();
    const reg = r.items.find((i) => i.kind === "registration" && i.daysLeft === 7)!;
    const admin = fakeAdmin([reminderKey(reg, 7)]);
    const sent: any[] = [];
    const res = await runRenewalReminders(admin, { report: r, sendEmail: async (a: any) => { sent.push(a); return { ok: true }; }, to: "team@example.com" });
    expect(res.items).toBe(1);
    expect(sent[0].subject).toBe("Renewals Due: 1 Item");
  });

  test("digest shows no insurance company names and typed text as entered", () => {
    const r = buildRenewals(base({ vehicles: [car("v01", { make: "Lincoln", model: "MKX", insuranceExpiresOn: at(5) })] }));
    const html = renewalDigestHtml(r, r.items.map((item) => ({ item, bucket: 7 as const })));
    expect(html).toContain("Lincoln MKX");
    expect(html).toContain("Fleet Insurance");
    expect(html).not.toMatch(/Roamly|Bristol|Progressive/);
  });
});

describe("wiring", () => {
  test("Renewal Reminders: Team, email, default Off, gated by its own switch", () => {
    const def = AUTOMATIONS.find((a) => a.key === "renewal_reminders")!;
    expect(def).toMatchObject({ title: "Renewal Reminders", audience: "Team", channels: ["Email"], defaultOn: false, cronJob: "ops-reminders-daily" });
    expect(settingKeyForEmailWorkflow("renewal_reminders")).toBe("renewal_reminders");
    expect(isAutomationOn({ off: {} }, "renewal_reminders")).toBe(false);
    expect(isAutomationOn({ off: {}, on: { renewal_reminders: { at: "x", by: null } } }, "renewal_reminders")).toBe(true);
  });

  test("Renewals tab: Fleet group, Managers and Owners only", () => {
    expect(visibleTabs("manager").some((t) => t.id === "renewals" && t.group === "FLEET" && t.label === "Renewals")).toBe(true);
    expect(visibleTabs("owner").some((t) => t.id === "renewals")).toBe(true);
    expect(visibleTabs("coordinator").some((t) => t.id === "renewals")).toBe(false);
  });
});

describe("vehicle renewal indicator options (Dolmar t1553u)", () => {
  test("option A names the soonest item and counts the rest; option B lists each item and date", () => {
    const r = buildRenewals(
      base({
        vehicles: [
          car("v01", { registrationExpiresOn: "2027-01-20", insuranceExpiresOn: "2027-01-25" }),
          car("v02", { registrationExpiresOn: "2026-12-20" }),
          car("v03", { currentOdometer: 100_000, lastOilChangeMiles: 95_500, oilIntervalMiles: 5000 }),
        ],
      }),
    );
    const b = renewalBadges(r.items);
    expect(b.v01.namedLabel).toBe("Reg Expiring +1");
    expect(b.v01.lines).toEqual(["Registration · Jan 20", "Fleet Insurance · Jan 25"]);
    expect(b.v02.namedLabel).toBe("Reg Expired");
    expect(b.v02.lines).toEqual(["Registration · Dec 20"]);
    expect(b.v03.namedLabel).toBe("Oil Due");
    expect(b.v03.lines[0]).toMatch(/^Oil Change · /);
    for (const x of Object.values(b)) for (const l of [x.namedLabel, ...x.lines]) expect(l).not.toMatch(/\u2014/);
  });
  test("the icon is the default indicator", async () => {
    const { RENEWAL_VEHICLE_INDICATOR } = await import("../src/lib/renewals");
    expect(RENEWAL_VEHICLE_INDICATOR).toBe("icon");
  });
});
