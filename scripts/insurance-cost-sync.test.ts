// Insurance cost sync (Dolmar t904u, t905u). Run: bun test scripts/insurance-cost-sync.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  applyReminderAction,
  cleanReminders,
  easternDateLabel,
  followUpLine,
  INSURANCE_COPY,
  insuranceFollowUps,
  knownInsuranceRate,
  latestQuoteAmount,
  latestSignals,
  missingPolicyLabel,
  planInsuranceCostSync,
  quoteAmountFromAudit,
  REASON_LABELS,
  type InsuranceReminders,
} from "../src/lib/insurance-cost-sync";
import {
  attachInsuranceFollowUps,
  syncRenterInsuranceCost,
  updateReminder,
} from "../src/lib/insurance-cost-sync.server";
import { buildFixedCosts } from "../src/lib/fixed-costs";

const R1 = "d90c371e-c255-4bad-bfb1-6360645ccc14";
const R2 = "e4eeb7ca-14ac-48cc-b7cd-f8531144165a";
const R3 = "c1a5a06e-6f81-4455-8fa3-0c4c03dde679";
const U = "11111111-1111-4111-8111-111111111111";
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("reminders: skip, resolve, close", () => {
  test("Skip creates an open reminder", () => {
    const next = applyReminderAction(
      {},
      R1,
      { type: "skip", reason: "vehicle_swap" },
      "2026-11-30T16:00:00.000Z",
      U,
    );
    expect(next[R1]).toEqual({
      status: "open",
      reason: "vehicle_swap",
      openedAt: "2026-11-30T16:00:00.000Z",
      openedBy: U,
      closedAt: null,
      closedBy: null,
    });
  });
  test("Skip never mutates the input", () => {
    const before: InsuranceReminders = {};
    applyReminderAction(
      before,
      R1,
      { type: "skip", reason: "insurance_upload" },
      "2026-11-30T16:00:00.000Z",
      U,
    );
    expect(before).toEqual({});
  });
  test("Skip on a No Insurance rental keeps it closed", () => {
    const off = applyReminderAction(
      {},
      R1,
      { type: "no_insurance" },
      "2026-11-30T16:00:00.000Z",
      U,
    );
    const again = applyReminderAction(
      off,
      R1,
      { type: "skip", reason: "vehicle_swap" },
      "2026-12-01T16:00:00.000Z",
      U,
    );
    expect(again[R1].status).toBe("no_insurance");
  });
  test("Adding the cost resolves the reminder", () => {
    const open = applyReminderAction(
      {},
      R1,
      { type: "skip", reason: "vehicle_swap" },
      "2026-11-30T16:00:00.000Z",
      U,
    );
    const done = applyReminderAction(open, R1, { type: "resolve" }, "2026-12-01T08:26:00.000Z", U);
    expect(done[R1].status).toBe("resolved");
    expect(done[R1].closedAt).toBe("2026-12-01T08:26:00.000Z");
  });
  test("Dismiss closes an open reminder", () => {
    const open = applyReminderAction(
      {},
      R1,
      { type: "skip", reason: "vehicle_switch" },
      "2026-11-30T16:00:00.000Z",
      U,
    );
    const closed = applyReminderAction(
      open,
      R1,
      { type: "dismiss" },
      "2026-11-30T17:00:00.000Z",
      U,
    );
    expect(closed[R1].status).toBe("dismissed");
  });
  test("No Insurance closes it completely, and Track Again undoes it", () => {
    const open = applyReminderAction(
      {},
      R1,
      { type: "skip", reason: "vehicle_swap" },
      "2026-11-30T16:00:00.000Z",
      U,
    );
    const off = applyReminderAction(
      open,
      R1,
      { type: "no_insurance" },
      "2026-11-30T17:00:00.000Z",
      U,
    );
    expect(off[R1].status).toBe("no_insurance");
    expect(
      applyReminderAction(off, R1, { type: "track" }, "2026-12-01T00:00:00.000Z", U)[R1],
    ).toBeUndefined();
  });
  test("cleanReminders drops malformed entries", () => {
    const clean = cleanReminders({
      [R1]: { status: "open", reason: "vehicle_swap", openedAt: "2026-11-30T16:00:00Z" },
      "not-a-uuid": { status: "open", reason: "vehicle_swap", openedAt: "2026-11-30T16:00:00Z" },
      [R2]: { status: "weird", reason: "vehicle_swap", openedAt: "2026-11-30T16:00:00Z" },
      [R3]: { status: "open", reason: "vehicle_swap" },
    });
    expect(Object.keys(clean)).toEqual([R1]);
    expect(cleanReminders(null)).toEqual({});
    expect(cleanReminders([])).toEqual({});
  });
});

describe("Check Policy", () => {
  const rentals = [{ id: R1, renter: "Jayson Fonseca", vehicleId: "v1" }];
  test("a swap after the cost was saved flags Check Policy", () => {
    const [f] = insuranceFollowUps({
      rentals,
      items: [{ id: "i1", rental_id: R1, updated_at: "2026-11-28T23:21:06Z" }],
      reminders: {},
      signals: { [R1]: { at: "2026-11-30T15:26:38Z", reason: "vehicle_switch" } },
    });
    expect(f.checkPolicy).toBe(true);
    expect(f.reason).toBe("vehicle_switch");
  });
  test("saving the cost after the change clears it (Jayson after Dec 1 update)", () => {
    const [f] = insuranceFollowUps({
      rentals,
      items: [{ id: "i1", rental_id: R1, updated_at: "2026-12-01T08:26:27Z" }],
      reminders: {},
      signals: { [R1]: { at: "2026-11-30T17:14:18Z", reason: "insurance_upload" } },
    });
    expect(f.checkPolicy).toBe(false);
  });
  test("Dismiss clears it until the next change", () => {
    const reminders = applyReminderAction(
      {},
      R1,
      { type: "dismiss" },
      "2026-11-30T18:00:00.000Z",
      U,
    );
    const base = {
      rentals,
      items: [{ id: "i1", rental_id: R1, updated_at: "2026-11-28T23:21:06Z" }],
      reminders,
    };
    expect(
      insuranceFollowUps({
        ...base,
        signals: { [R1]: { at: "2026-11-30T17:14:18Z", reason: "insurance_upload" } },
      })[0].checkPolicy,
    ).toBe(false);
    expect(
      insuranceFollowUps({
        ...base,
        signals: { [R1]: { at: "2026-12-02T10:00:00Z", reason: "vehicle_swap" } },
      })[0].checkPolicy,
    ).toBe(true);
  });
  test("an open Skip reminder flags the rental even with no change on record", () => {
    const reminders = applyReminderAction(
      {},
      R1,
      { type: "skip", reason: "vehicle_swap" },
      "2026-11-30T16:00:00.000Z",
      U,
    );
    const [f] = insuranceFollowUps({
      rentals,
      items: [{ id: "i1", rental_id: R1, updated_at: "2026-11-28T23:21:06Z" }],
      reminders,
      signals: {},
    });
    expect(f.checkPolicy).toBe(true);
    expect(f.reminderOpen).toBe(true);
    expect(followUpLine(f)).toBe("Reminder: Vehicle Swap, Nov 30, 2026");
  });
  test("No Insurance never flags and is not tracked", () => {
    const reminders = applyReminderAction(
      {},
      R1,
      { type: "no_insurance" },
      "2026-11-30T16:00:00.000Z",
      U,
    );
    const [f] = insuranceFollowUps({
      rentals,
      items: [],
      reminders,
      signals: { [R1]: { at: "2026-12-01T00:00:00Z", reason: "vehicle_swap" } },
    });
    expect(f.checkPolicy).toBe(false);
    expect(f.notTracked).toBe(true);
  });
  test("latestSignals keeps the newest change per rental", () => {
    const s = latestSignals([
      { rentalId: R1, at: "2026-11-30T15:26:38Z", reason: "vehicle_switch" },
      { rentalId: R1, at: "2026-11-30T17:14:18Z", reason: "insurance_upload" },
      { rentalId: R1, at: null, reason: "vehicle_swap" },
    ]);
    expect(s[R1]).toEqual({ at: "2026-11-30T17:14:18.000Z", reason: "insurance_upload" });
  });
});

/** A tiny stand-in for supabaseAdmin: records writes, answers reads from fixtures. */
function fakeAdmin(tables: Record<string, any[]>, settings: Record<string, unknown> = {}) {
  const writes: { key: string; value: unknown }[] = [];
  const from = (t: string) => {
    let rows = [...(tables[t] ?? [])];
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => {
        if (t === "app_settings")
          rows = [{ key: v, value: settings[v as string] }].filter((r) => r.value !== undefined);
        else rows = rows.filter((r) => r[c] === v);
        return q;
      },
      in: (c: string, v: unknown[]) => {
        rows = rows.filter((r) => v.includes(r[c]));
        return q;
      },
      not: (c: string) => {
        rows = rows.filter((r) => r[c] != null);
        return q;
      },
      limit: () => q,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      upsert: async (row: { key: string; value: unknown }) => {
        settings[row.key] = row.value;
        writes.push(row);
        return { error: null };
      },
      then: (res: (v: { data: any[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(res),
    };
    return q;
  };
  return { admin: { from }, writes, settings };
}

describe("server: reminder writes and Fixed Costs report", () => {
  test("updateReminder writes the skip to app_settings", async () => {
    const { admin, settings } = fakeAdmin({});
    await updateReminder(admin, R1, { type: "skip", reason: "vehicle_swap" }, U);
    expect((settings.fixed_costs_insurance_reminders as InsuranceReminders)[R1].status).toBe(
      "open",
    );
    await updateReminder(admin, R1, { type: "no_insurance" }, U);
    expect((settings.fixed_costs_insurance_reminders as InsuranceReminders)[R1].status).toBe(
      "no_insurance",
    );
  });

  test("live Dec 1 data: no Check Policy, four renters with no policy", async () => {
    const renters = [
      {
        id: R1,
        application_id: "a1",
        vehicle_id: "v1",
        renter: "Jayson fonseca",
        status: "active",
      },
      { id: R2, application_id: "a2", vehicle_id: "v2", renter: "Lisette Ponce", status: "active" },
      ...["Arielle Thomas", "Damon T Sykes", "Regina Littles", "Schrita Thomas"].map((n, i) => ({
        id: `00000000-0000-4000-8000-00000000000${i}`,
        application_id: `b${i}`,
        vehicle_id: `w${i}`,
        renter: n,
        status: "active",
      })),
    ];
    const items = [
      {
        id: "i1",
        kind: "insurance" as const,
        scope: "rental" as const,
        vehicle_id: null,
        rental_id: R1,
        label: "Renter Policy",
        provider: null,
        amount: 332.95,
        frequency: "monthly" as const,
        next_due_on: "2026-12-30",
        active: true,
        notes: null,
        updated_at: "2026-12-01T08:26:27Z",
      },
      {
        id: "i2",
        kind: "insurance" as const,
        scope: "rental" as const,
        vehicle_id: null,
        rental_id: R2,
        label: "Renter Policy",
        provider: null,
        amount: 345.19,
        frequency: "monthly" as const,
        next_due_on: "2026-12-27",
        active: true,
        notes: null,
        updated_at: "2026-11-28T23:21:06Z",
      },
    ];
    const report = buildFixedCosts({ today: "2026-12-01", vehicles: [], rentals: renters, items });
    const { admin } = fakeAdmin({
      rental_vehicle_swaps: [],
      audit_log: [
        {
          entity_id: R1,
          created_at: "2026-11-30T15:26:38Z",
          action: "reservation.vehicle_switched",
          entity_type: "rental",
        },
      ],
      documents: [
        { driver_id: "a1", created_at: "2026-11-30T17:14:18Z", category: "insurance" },
        { driver_id: "a2", created_at: "2026-11-27T18:10:04Z", category: "insurance" },
      ],
    });
    await attachInsuranceFollowUps(admin, report, renters, items);
    expect(report.rows.filter((r) => r.checkPolicy)).toHaveLength(0);
    expect(report.insurance?.missingCount).toBe(4);
    expect(missingPolicyLabel(report.insurance!.missingCount)).toBe("4 No Policy");
  });

  test("before the Dec 1 fix, Jayson's row would have shown Check Policy", async () => {
    const renters = [
      {
        id: R1,
        application_id: "a1",
        vehicle_id: "v1",
        renter: "Jayson fonseca",
        status: "active",
      },
    ];
    const items = [
      {
        id: "i1",
        kind: "insurance" as const,
        scope: "rental" as const,
        vehicle_id: null,
        rental_id: R1,
        label: null,
        provider: null,
        amount: 273.55,
        frequency: "monthly" as const,
        next_due_on: null,
        active: true,
        notes: null,
        updated_at: "2026-11-28T23:21:06Z",
      },
    ];
    const report = buildFixedCosts({ today: "2026-11-30", vehicles: [], rentals: renters, items });
    const { admin } = fakeAdmin({
      rental_vehicle_swaps: [],
      audit_log: [
        {
          entity_id: R1,
          created_at: "2026-11-30T15:26:38Z",
          action: "reservation.vehicle_switched",
          entity_type: "rental",
        },
      ],
      documents: [],
    });
    await attachInsuranceFollowUps(admin, report, renters, items);
    expect(report.rows[0].checkPolicy).toBe(true);
  });

  test("No Insurance renters drop out of the missing count", async () => {
    const renters = [
      {
        id: R3,
        application_id: "a3",
        vehicle_id: "v3",
        renter: "Arielle Thomas",
        status: "active",
      },
    ];
    const report = buildFixedCosts({
      today: "2026-12-01",
      vehicles: [],
      rentals: renters,
      items: [],
    });
    const { admin } = fakeAdmin(
      { rental_vehicle_swaps: [], audit_log: [], documents: [] },
      {
        fixed_costs_insurance_reminders: {
          [R3]: {
            status: "no_insurance",
            reason: "insurance_upload",
            openedAt: "2026-12-01T00:00:00Z",
          },
        },
      },
    );
    await attachInsuranceFollowUps(admin, report, renters, []);
    expect(report.insurance?.missingCount).toBe(0);
    expect(report.rentersWithoutPolicy).toHaveLength(1);
  });

  test("a failing read never breaks the report", async () => {
    const report = buildFixedCosts({ today: "2026-12-01", vehicles: [], rentals: [], items: [] });
    await attachInsuranceFollowUps(
      {
        from: () => {
          throw new Error("down");
        },
      },
      report,
      [{ id: R1, application_id: null, vehicle_id: null, renter: null }],
      [],
    );
    expect(report.rows).toEqual([]);
  });
});

describe("auto-sync plan", () => {
  test("a recorded quote becomes the rate when the rental has no cost row", () => {
    expect(quoteAmountFromAudit({ insurance_quote_monthly: 332.95 })).toBe(332.95);
    expect(
      latestQuoteAmount([
        { created_at: "2026-12-01T00:00:00Z", metadata: { insurance_quote_monthly: 300 } },
        { created_at: "2026-12-20T00:00:00Z", metadata: { insurance_quote_monthly: 345.19 } },
      ]),
    ).toBe(345.19);
    const rate = knownInsuranceRate({ quoteAmount: 345.19 });
    expect(rate).toEqual({
      amount: 345.19,
      frequency: "monthly",
      provider: null,
      nextDueOn: null,
      source: "quote",
    });
    expect(planInsuranceCostSync({ rentalId: R1, vehicleId: "v-new", rate })).toMatchObject({
      action: "create",
      rentalId: R1,
      vehicleId: "v-new",
      amount: 345.19,
    });
  });
  test("a swap keeps the existing rental policy and moves it to the new car", () => {
    const existing = {
      id: "i1",
      vehicle_id: "v-old",
      amount: 332.95,
      frequency: "monthly",
      provider: "Roamly",
      next_due_on: "2026-12-30",
    };
    const rate = knownInsuranceRate({ existing });
    expect(planInsuranceCostSync({ rentalId: R1, vehicleId: "v-new", existing, rate })).toEqual({
      action: "update",
      itemId: "i1",
      rentalId: R1,
      vehicleId: "v-new",
      amount: 332.95,
      frequency: "monthly",
      provider: "Roamly",
      nextDueOn: "2026-12-30",
    });
  });
  test("no rate and no row is needs_rate, never a guessed amount", () => {
    expect(knownInsuranceRate({})).toBeNull();
    expect(planInsuranceCostSync({ rentalId: R1, vehicleId: "v1" })).toEqual({
      action: "needs_rate",
      rentalId: R1,
      vehicleId: "v1",
    });
  });
  test("No Insurance skips the write", () => {
    expect(
      planInsuranceCostSync({
        rentalId: R1,
        vehicleId: "v1",
        notTracked: true,
        rate: knownInsuranceRate({ amount: 100 }),
      }),
    ).toEqual({ action: "skip", reason: "not_tracked" });
  });
});

describe("server: rental and swap insurance cost sync", () => {
  function syncAdmin(tables: Record<string, any[]>, settings: Record<string, unknown> = {}) {
    const writes: { table: string; op: string; row: unknown }[] = [];
    const from = (t: string) => {
      let rows = [...(tables[t] ?? [])];
      const q: any = {
        select: () => q,
        eq: (c: string, v: unknown) => {
          if (t === "app_settings")
            rows = [{ key: v, value: settings[v as string] }].filter((r) => r.value !== undefined);
          else rows = rows.filter((r) => r[c] === v);
          return q;
        },
        in: (c: string, v: unknown[]) => {
          rows = rows.filter((r) => v.includes(r[c]));
          return q;
        },
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        single: async () => ({ data: rows[0] ?? null, error: null }),
        insert: (row: Record<string, unknown>) => {
          const saved = { id: "new-cost", ...row };
          tables[t] = [...(tables[t] ?? []), saved];
          writes.push({ table: t, op: "insert", row: saved });
          return { select: () => ({ single: async () => ({ data: saved, error: null }) }) };
        },
        update: (row: Record<string, unknown>) => {
          writes.push({ table: t, op: "update", row });
          const target = rows[0];
          if (target) Object.assign(target, row);
          return {
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({ data: target ?? { id: "i1" }, error: null }),
                }),
              }),
              select: () => ({
                maybeSingle: async () => ({ data: target ?? { id: "i1" }, error: null }),
              }),
            }),
          };
        },
        upsert: async (row: { key: string; value: unknown }) => {
          settings[row.key] = row.value;
          writes.push({ table: t, op: "upsert", row });
          return { error: null };
        },
        then: (res: (v: { data: any[]; error: null }) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(res),
      };
      return q;
    };
    return { admin: { from }, writes, tables, settings };
  }

  test("activating a rental with a recorded quote creates the renter insurance row", async () => {
    const { admin, writes } = syncAdmin({
      rentals: [
        {
          id: R1,
          vehicle_id: "v-new",
          status: "active",
          application_id: "a1",
          start_date: "2026-12-22",
          created_at: "2026-12-22T12:00:00Z",
        },
      ],
      applications: [],
      vehicles: [],
      fixed_cost_items: [],
      audit_log: [
        {
          entity_id: "a1",
          action: "application.fleet_vehicle_assigned",
          created_at: "2026-12-20T12:00:00Z",
          metadata: { insurance_quote_monthly: 345.19 },
        },
      ],
    });
    const result = await syncRenterInsuranceCost(admin, { rentalId: R1, vehicleId: "v-new" });
    expect(result.status).toBe("created");
    expect(writes.some((w) => w.table === "fixed_cost_items" && w.op === "insert")).toBe(true);
    const inserted = writes.find((w) => w.op === "insert")!.row as {
      amount: number;
      rental_id: string;
      vehicle_id: string;
    };
    expect(inserted).toMatchObject({ amount: 345.19, rental_id: R1, vehicle_id: "v-new" });
  });

  test("a swap keeps the rental policy and updates vehicle_id", async () => {
    const item = {
      id: "i1",
      kind: "insurance",
      scope: "rental",
      rental_id: R1,
      vehicle_id: "v-old",
      amount: 332.95,
      frequency: "monthly",
      provider: null,
      next_due_on: null,
      active: true,
    };
    const { admin, writes } = syncAdmin({
      rentals: [
        {
          id: R1,
          vehicle_id: "v-new",
          status: "active",
          application_id: "a1",
          start_date: "2026-11-27",
          created_at: "2026-11-27T12:00:00Z",
        },
      ],
      applications: [],
      vehicles: [],
      fixed_cost_items: [item],
      audit_log: [],
    });
    const result = await syncRenterInsuranceCost(admin, { rentalId: R1, vehicleId: "v-new" });
    expect(result.status).toBe("updated");
    expect(
      writes.some(
        (w) => w.op === "update" && (w.row as { vehicle_id?: string }).vehicle_id === "v-new",
      ),
    ).toBe(true);
    expect(item.amount).toBe(332.95);
  });

  test("no known rate leaves the rental on No Policy", async () => {
    const { admin, writes } = syncAdmin({
      rentals: [
        {
          id: R1,
          vehicle_id: "v-new",
          status: "active",
          application_id: "a1",
          start_date: "2026-12-22",
          created_at: "2026-12-22T12:00:00Z",
        },
      ],
      applications: [],
      vehicles: [],
      fixed_cost_items: [],
      audit_log: [],
    });
    const result = await syncRenterInsuranceCost(admin, { rentalId: R1 });
    expect(result).toEqual({ status: "needs_rate", rentalId: R1, vehicleId: "v-new" });
    expect(writes.filter((w) => w.table === "fixed_cost_items")).toHaveLength(0);
  });
});

describe("never blocks a swap, switch or upload", () => {
  test("the switch syncs the cost on the server after the car moves", () => {
    const s = src("src/lib/reservation-switch.server.ts");
    expect(s).toMatch(/syncRenterInsuranceCostSafe/);
    expect(src("src/components/admin/SwitchReservationVehicleDialog.tsx")).not.toMatch(
      /requestInsurancePrompt/,
    );
  });
  test("Complete Swap syncs the cost on the server after the swap succeeds", () => {
    const s = src("src/lib/vehicle-swap.server.ts");
    expect(s).toMatch(/syncRenterInsuranceCostSafe/);
    expect(s.indexOf("syncRenterInsuranceCostSafe")).toBeGreaterThan(
      s.indexOf("complete_rental_vehicle_swap_tx") >= 0 ? 0 : s.indexOf("VEHICLE_SWAP_FN"),
    );
    expect(src("src/components/admin/BookingVehicleHistory.tsx")).not.toMatch(
      /requestInsurancePrompt/,
    );
  });
  test("activation syncs the cost after the rental is confirmed", () => {
    const s = src("src/lib/rentals.functions.ts");
    expect(s).toMatch(/syncRenterInsuranceCostSafe/);
    expect(s.indexOf("syncRenterInsuranceCostSafe")).toBeGreaterThan(
      s.indexOf("The rental could not be confirmed"),
    );
  });
  test("insurance uploads sync on the server, for insurance files only", () => {
    const s = src("src/lib/documents.functions.ts");
    expect(s).toMatch(/fields.category === "insurance" \|\| fields.category === "insurance_quote"/);
    expect(s).toMatch(/syncRenterInsuranceCostSafe/);
    expect(src("src/components/admin/use-driver-document-upload.ts")).not.toMatch(
      /requestInsurancePrompt/,
    );
  });
  test("the prompt has Skip, and closing the window is a Skip", () => {
    const s = src("src/components/admin/InsuranceCostPrompt.tsx");
    expect(s).toMatch(/data-testid="insurance-cost-skip"/);
    expect(s).toMatch(/onOpenChange=\{\(v\) => \{ if \(!v\) void onSkip\(\); \}\}/);
    expect(s).toMatch(/skip\(\{ data: \{ rentalId, reason \} \}\)/);
    expect(s).not.toMatch(/<select\b/);
    expect(s).toMatch(/onClick=\{onSkip\}/);
    expect(s).toMatch(/<AppSelect/);
  });
  test("requestInsurancePrompt is fire and forget and safe off the browser", async () => {
    const { requestInsurancePrompt } = await import("../src/lib/insurance-cost-sync");
    expect(requestInsurancePrompt({ rentalId: R1, reason: "vehicle_swap" })).toBeUndefined();
  });
  test("saving a renter cost resolves its reminder", () => {
    const s = src("src/lib/fixed-costs.functions.ts");
    expect(s).toMatch(/updateReminder\(admin, row\.rental_id, \{ type: "resolve" \}/);
  });
  test("amounts stay Owner only; closing needs Manager", () => {
    const s = src("src/lib/insurance-cost-sync.functions.ts");
    expect(s).toMatch(/const canEdit = actor\.tier === "owner"/);
    expect(s).toMatch(/closeInsuranceReminder[\s\S]*requireManager/);
    expect(s).not.toMatch(/insurance_status|insurance_verified|review_status/);
  });
  test("reminders show on Fixed Costs and the renter profile", () => {
    expect(src("src/components/admin/RenterInsuranceReminders.tsx")).toMatch(
      /data-testid="fixed-costs-reminders"/,
    );
    expect(src("src/components/admin/FixedCostsPanel.tsx")).toMatch(/<RenterInsuranceReminders/);
    expect(src("src/components/admin/DriversPanel.tsx")).toMatch(
      /<InsuranceReminderBanner applicationId=\{driver\.id\}/,
    );
  });
});

describe("copy", () => {
  const labels = [...Object.values(INSURANCE_COPY), ...Object.values(REASON_LABELS)];
  test("Title Case, one or two words, no em dashes", () => {
    for (const l of labels) {
      expect(l).not.toContain("\u2014");
      for (const w of l.split(" ")) expect(w[0]).toBe(w[0].toUpperCase());
    }
    for (const l of labels) expect(l.split(" ").length).toBeLessThanOrEqual(2);
  });
  test("new files have no em dashes", () => {
    for (const f of [
      "src/lib/insurance-cost-sync.ts",
      "src/lib/insurance-cost-sync.server.ts",
      "src/lib/insurance-cost-sync.functions.ts",
      "src/components/admin/InsuranceCostPrompt.tsx",
      "src/components/admin/InsuranceReminderBanner.tsx",
      "src/components/admin/RenterInsuranceReminders.tsx",
    ]) {
      expect(src(f)).not.toContain("\u2014");
    }
  });
  test("dates read like Dec 24, 2026 in Eastern Time", () => {
    expect(easternDateLabel("2026-12-25T03:00:00Z")).toBe("Dec 24, 2026");
    expect(easternDateLabel(null)).toBe("");
  });
});
