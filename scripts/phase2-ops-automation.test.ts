// Phase 2 P1 operational automation: Pause / Arrangement, one-click Repo,
// daily plans + single Stripe customer, past_due Autopay stays On.
// Synthetic data only. No live database or live Stripe.
//
// Run: bun test scripts/phase2-ops-automation.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
process.env.SUPABASE_URL ??= "http://127.0.0.1:9";
process.env.SUPABASE_PUBLISHABLE_KEY ??= "dummy";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "dummy";

import { pauseBlockers, pauseFromRental, stripePauseParams, etMidnightUnix } from "../src/lib/rental-pause";
import { pauseRentalArrangement, resumeRentalArrangement, loadPausedRentalIds } from "../src/lib/rental-pause.server";
import { DEFAULT_VEHICLE_RECOVERY_FEE, isOffSiteReturn, isRecoveryFeeRow, normalizeRecoveryFee } from "../src/lib/vehicle-recovery-fee";
import { ensureRecoveryFee, loadRecoveryFeeAmount } from "../src/lib/vehicle-recovery-fee.server";
import { runOneClickRepo, applyOffSiteRecoveryFee } from "../src/lib/one-click-repo.server";
import { dailyPlanFromRental, parseDailyPlanInput, PUBLIC_DAILY_COPY } from "../src/lib/daily-plan";
import { saveDailyPlan, clearDailyPlan } from "../src/lib/daily-plan.server";
import { withBoundCustomer, customerToKeep } from "../src/lib/stripe-customer-bind";
import { autopayActiveFromSubscription } from "../src/lib/autopay-status";
import { applyLateFees } from "../src/lib/late-fees.server";

const TODAY = "2026-12-19";
const RENTAL = "83668a8d-1868-45c5-bb20-38f54491ab6c";
const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VEH = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ACTOR = { userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", email: "heather@drivereal.com", tier: "manager" as const };

type Row = Record<string, any>;

function fakeDb(seed: Record<string, Row[]> = {}) {
  const state: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  let n = 1;
  const rpcCalls: Array<{ name: string; args: any }> = [];
  function from(table: string) {
    state[table] ??= [];
    let op = "select";
    let payload: any = null;
    let single = false;
    let lim: number | null = null;
    const f: ((r: Row) => boolean)[] = [];
    const q: any = {
      select: () => q,
      insert: (r: Row) => { op = "insert"; payload = r; return q; },
      update: (r: Row) => { op = "update"; payload = r; return q; },
      upsert: (r: Row) => { op = "upsert"; payload = r; return q; },
      eq: (c: string, v: any) => { f.push((r) => r[c] === v); return q; },
      neq: (c: string, v: any) => { f.push((r) => r[c] !== v); return q; },
      is: (c: string, v: any) => { f.push((r) => (r[c] ?? null) === v); return q; },
      in: (c: string, v: any[]) => { f.push((r) => v.includes(r[c])); return q; },
      not: (c: string, _op: string, v: any) => { f.push((r) => (r[c] ?? null) !== v); return q; },
      lte: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") <= String(v)); return q; },
      lt: (c: string, v: any) => { f.push((r) => String(r[c] ?? "") < String(v)); return q; },
      limit: (x: number) => { lim = x; return q; },
      order: () => q,
      maybeSingle: () => { single = true; return q; },
      single: () => { single = true; return q; },
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    };
    function run() {
      const rows = state[table];
      if (op === "insert") {
        const r = { id: payload.id ?? `${table}-${n++}`, ...payload };
        rows.push(r);
        return { data: single ? r : [r], error: null };
      }
      if (op === "upsert") {
        const key = payload.key;
        const i = rows.findIndex((r) => r.key === key);
        if (i >= 0) rows[i] = { ...rows[i], ...payload };
        else rows.push({ ...payload });
        return { data: payload, error: null };
      }
      let m = rows.filter((r) => f.every((x) => x(r)));
      if (op === "update") {
        for (const r of m) Object.assign(r, payload);
        return { data: m, error: null };
      }
      if (lim != null) m = m.slice(0, lim);
      return { data: single ? m[0] ?? null : m, error: null };
    }
    return q;
  }
  async function rpc(name: string, args: any) {
    rpcCalls.push({ name, args });
    if (name === "end_rental_tx") {
      const r = (state.rentals ?? []).find((x) => x.id === args._rental_id);
      if (r) { r.status = "closed"; r.end_date = args._end; r.autopay_active = false; }
      return { data: "closed", error: null };
    }
    if (name === "record_rental_repossession") {
      const r = (state.rentals ?? []).find((x) => x.id === args._rental_id);
      if (r?.status === "active") return { data: null, error: { message: "rental_still_active" } };
      if (r) { r.close_reason = "repossessed"; r.repossessed_on = args._repo_date; }
      return { data: { days_late: 3, moved: 1 }, error: null };
    }
    if (name === "move_rental_to_collections") {
      let moved = 0;
      for (const p of state.payments ?? []) {
        if (p.rental_id === args._rental_id && !["paid", "void", "waived", "collections"].includes(String(p.status))) {
          p.status = "collections";
          moved++;
          state.collection_items ??= [];
          state.collection_items.push({
            id: `col-${n++}`,
            rental_id: p.rental_id,
            application_id: APP,
            amount: p.amount,
            reason: p.reason === "vehicle_recovery_fee" ? "towing_repo" : "unpaid_rent",
            status: "open",
          });
        }
      }
      return { data: moved, error: null };
    }
    return { data: null, error: { message: `unknown rpc ${name}` } };
  }
  return { from, rpc, state, rpcCalls };
}

function fakeStripe() {
  const calls: Array<[string, ...any[]]> = [];
  const invoices = [
    { id: "in_open", status: "open" },
    { id: "in_draft", status: "draft" },
    { id: "in_paid", status: "paid" },
  ];
  return {
    calls,
    subscriptions: {
      update: async (id: string, params: any) => { calls.push(["subscriptions.update", id, params]); return { id, ...params }; },
      retrieve: async (id: string) => { calls.push(["subscriptions.retrieve", id]); return { id, status: "canceled", items: { data: [{ id: "si_1", price: { product: "prod_1" } }] } }; },
      cancel: async (id: string) => { calls.push(["subscriptions.cancel", id]); return { id, status: "canceled" }; },
    },
    invoices: {
      list: async () => ({ data: invoices }),
      voidInvoice: async (id: string) => { calls.push(["invoices.voidInvoice", id]); return { id, status: "void" }; },
      del: async (id: string) => { calls.push(["invoices.del", id]); return { id }; },
    },
  };
}

function rental(extra: Row = {}): Row {
  return {
    id: RENTAL,
    status: "active",
    application_id: APP,
    driver_id: APP,
    vehicle_id: VEH,
    weekly_rate: 350,
    next_payment_due: "2026-12-17",
    stripe_subscription_id: "sub_ADAM",
    stripe_customer_id: "cus_ADAM",
    stripe_payment_method_id: "pm_ADAM",
    autopay_active: true,
    pause_resume_on: null,
    pause_started_on: null,
    pause_reason: null,
    pause_notes: null,
    next_payment_due_before_pause: null,
    billing_cadence: "weekly",
    daily_rate: null,
    recovery_fee_payment_id: null,
    close_reason: null,
    repossessed_on: null,
    ...extra,
  };
}

describe("Item 6: three-way Pause / Arrangement", () => {
  test("pause updates Stripe, due date, and reminder/late-fee hold; resume clears all three", async () => {
    const db = fakeDb({ rentals: [rental()], payments: [] });
    const stripe = fakeStripe();
    const paused = await pauseRentalArrangement(db, stripe, { rentalId: RENTAL, resumeOn: "2026-12-26", reason: "Arrangement", notes: "Pays after Christmas", today: TODAY });
    expect(paused.ok).toBe(true);
    if (!paused.ok) return;
    expect(paused.resumeOn).toBe("2026-12-26");
    expect(paused.nextPaymentDue).toBe("2026-12-26");
    expect(stripe.calls[0]).toEqual(["subscriptions.update", "sub_ADAM", stripePauseParams("2026-12-26")]);
    expect(db.state.rentals[0].pause_resume_on).toBe("2026-12-26");
    expect(db.state.rentals[0].next_payment_due).toBe("2026-12-26");
    expect(db.state.rentals[0].next_payment_due_before_pause).toBe("2026-12-17");
    expect((await loadPausedRentalIds(db, [RENTAL], TODAY)).has(RENTAL)).toBe(true);

    const resumed = await resumeRentalArrangement(db, stripe, { rentalId: RENTAL, today: TODAY });
    expect(resumed.ok).toBe(true);
    expect(stripe.calls.some((c) => c[0] === "subscriptions.update" && c[2]?.pause_collection === null)).toBe(true);
    expect(db.state.rentals[0].pause_resume_on).toBeNull();
    expect(db.state.rentals[0].next_payment_due).toBe("2026-12-17");
    expect((await loadPausedRentalIds(db, [RENTAL], TODAY)).has(RENTAL)).toBe(false);
  });

  test("late fees do not accrue during the pause window", async () => {
    const db = fakeDb({
      rentals: [rental({ pause_resume_on: "2026-12-26", pause_started_on: TODAY })],
      payments: [{ id: "p1", rental_id: RENTAL, driver_id: APP, type: "rent", amount: 350, balance_due: 350, late_fees: 0, due_date: "2026-12-17", status: "failed", late_fee_applied_through: null }],
      rent_late_fee_waivers: [],
      payment_text_pauses: [],
      rent_reminder_log: [],
      return_checklists: [],
      late_fee_forgiveness: [],
      rent_late_fee_caps: [],
      app_settings: [],
    });
    const run = await applyLateFees(TODAY, { admin: db, policy: { enabled: true, grace_days: 0, flat_fee: 0, daily_fee: 50, max_fee: 0, rent_only: true } });
    expect(run.details?.some((d) => d.reason === "arrangement pause")).toBe(true);
    expect(db.state.payments[0].late_fees).toBe(0);
  });

  test("resume date must be after today; pause state expires on the resume date", () => {
    expect(pauseBlockers({ resumeOn: TODAY, today: TODAY, status: "active" }).length).toBeGreaterThan(0);
    expect(pauseFromRental({ pause_resume_on: "2026-12-26" }, TODAY)?.resumeOn).toBe("2026-12-26");
    expect(pauseFromRental({ pause_resume_on: TODAY }, TODAY)).toBeNull();
    expect(etMidnightUnix("2026-12-26")).toBeGreaterThan(0);
  });
});

describe("Item 7: one-click Repo and recovery fee", () => {
  test("default fee is $250 and is configurable", async () => {
    expect(normalizeRecoveryFee(null).amount).toBe(DEFAULT_VEHICLE_RECOVERY_FEE);
    expect(normalizeRecoveryFee({ amount: 300 }).amount).toBe(300);
    const db = fakeDb({ app_settings: [{ key: "vehicle_recovery_fee", value: { amount: 275 } }] });
    expect(await loadRecoveryFeeAmount(db)).toBe(275);
  });

  test("repo adds the fee once, voids invoices, cancels Stripe, blacklists, and moves Collections", async () => {
    const db = fakeDb({
      rentals: [rental()],
      payments: [{ id: "rent-1", rental_id: RENTAL, type: "rent", amount: 350, balance_due: 350, status: "failed", due_date: "2026-12-17" }],
      applications: [{ id: APP, full_name: "Heather Bell", notes: "" }],
      renter_blacklist: [],
      app_settings: [{ key: "vehicle_recovery_fee", value: { amount: 250 } }],
      collection_items: [],
      audit_log: [],
    });
    const stripe = fakeStripe();
    const first = await runOneClickRepo(db, stripe, ACTOR, { rentalId: RENTAL, repoDate: TODAY, note: "Heather Bell repo", today: TODAY });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.recoveryFee.added).toBe(true);
    expect(first.recoveryFee.amount).toBe(250);
    expect(first.invoicesVoided).toBeGreaterThan(0);
    expect(first.subscription).toBe("canceled");
    expect(first.blacklisted).toBe(true);
    expect(db.state.rentals[0].stripe_customer_id).toBe("cus_ADAM");
    expect(db.state.rentals[0].stripe_payment_method_id).toBe("pm_ADAM");
    expect(db.state.rentals[0].stripe_subscription_id).toBeNull();
    expect(db.state.payments.some((p) => isRecoveryFeeRow(p) && Number(p.amount) === 250)).toBe(true);
    expect(db.state.collection_items.some((i) => i.reason === "towing_repo" && Number(i.amount) === 250)).toBe(true);
    expect(db.rpcCalls.map((c) => c.name)).toContain("end_rental_tx");
    expect(db.rpcCalls.map((c) => c.name)).toContain("record_rental_repossession");

    const second = await runOneClickRepo(db, stripe, ACTOR, { rentalId: RENTAL, repoDate: TODAY, today: TODAY });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.recoveryFee.added).toBe(false);
    expect(db.state.payments.filter((p) => isRecoveryFeeRow(p)).length).toBe(1);
  });

  test("off-site return adds the same fee once; office return does not", async () => {
    expect(isOffSiteReturn("off_site")).toBe(true);
    expect(isOffSiteReturn("office")).toBe(false);
    const db = fakeDb({ rentals: [rental()], payments: [], app_settings: [] });
    const a = await applyOffSiteRecoveryFee(db, { rentalId: RENTAL, applicationId: APP, vehicleId: VEH, today: TODAY });
    const b = await applyOffSiteRecoveryFee(db, { rentalId: RENTAL, applicationId: APP, vehicleId: VEH, today: TODAY });
    expect(a.added).toBe(true);
    expect(b.added).toBe(false);
    expect(db.state.payments.filter((p) => isRecoveryFeeRow(p)).length).toBe(1);
    expect(db.state.rentals[0].return_location).toBe("off_site");
  });
});

describe("Item 8: daily plans and single Stripe customer", () => {
  test("saves a first-class daily plan and switches Stripe to daily billing", async () => {
    const db = fakeDb({ rentals: [rental()], app_settings: [] });
    const stripe = fakeStripe();
    stripe.subscriptions.retrieve = async (id: string) => ({ id, status: "active", items: { data: [{ id: "si_1", price: { product: "prod_1" } }] } });
    const saved = await saveDailyPlan(db, stripe, { rentalId: RENTAL, dailyRate: 50, startsOn: TODAY, note: "Regina" });
    expect(saved.ok).toBe(true);
    expect(db.state.rentals[0].billing_cadence).toBe("daily");
    expect(db.state.rentals[0].daily_rate).toBe(50);
    expect(dailyPlanFromRental(db.state.rentals[0])?.dailyRate).toBe(50);
    const settings = db.state.app_settings.find((s) => s.key === "daily_rent_plans");
    expect(settings?.value?.[RENTAL]?.dailyRate).toBe(50);
    expect(stripe.calls.some((c) => c[0] === "subscriptions.update" && c[2]?.items?.[0]?.price_data?.recurring?.interval === "day")).toBe(true);

    const cleared = await clearDailyPlan(db, stripe, RENTAL);
    expect(cleared.ok).toBe(true);
    expect(db.state.rentals[0].billing_cadence).toBe("weekly");
  });

  test("Checkout binds the existing customer; Payment Link keeps that customer", () => {
    const params = withBoundCustomer({ mode: "payment", customer_email: "regina@example.com", customer_creation: "always" }, "cus_REGINA");
    expect(params.customer).toBe("cus_REGINA");
    expect(params.customer_email).toBeUndefined();
    expect(params.customer_creation).toBeUndefined();
    expect(customerToKeep("cus_REGINA", "cus_NEW")).toBe("cus_REGINA");
    expect(readFileSync("src/lib/custom-payment-link.server.ts", "utf8")).toContain("stripe_customer_id");
    expect(readFileSync("src/lib/initial-payment.server.ts", "utf8")).toContain("ensureApplicationStripeCustomer");
    expect(readFileSync("src/lib/initial-payment.server.ts", "utf8")).not.toContain("customer_email: customerId ? undefined");
  });

  test("public pages stay weekly-only", () => {
    const roots = ["src/components/site", "src/routes"];
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|mdx?)$/.test(name) && !p.includes("/admin") && !p.includes("/api/")) {
          const text = readFileSync(p, "utf8");
          if (PUBLIC_DAILY_COPY.test(text)) hits.push(p);
        }
      }
    };
    for (const r of roots) walk(r);
    expect(hits).toEqual([]);
    expect(parseDailyPlanInput({ dailyRate: 50, startsOn: TODAY }).ok).toBe(true);
  });
});

describe("Item 9: past_due keeps Autopay On", () => {
  test("past_due is On; canceled and paused are Off", () => {
    expect(autopayActiveFromSubscription({ status: "past_due" })).toBe(true);
    expect(autopayActiveFromSubscription({ status: "past_due", collection_method: "charge_automatically" })).toBe(true);
    expect(autopayActiveFromSubscription({ status: "active" })).toBe(true);
    expect(autopayActiveFromSubscription({ status: "canceled" })).toBe(false);
    expect(autopayActiveFromSubscription({ status: "past_due", pause_collection: { behavior: "void" } })).toBe(false);
  });

  test("invoice.payment_failed re-reads the subscription and keeps Autopay On", () => {
    const hook = readFileSync("src/routes/api/public/payments/webhook.ts", "utf8");
    expect(hook).toContain("invoice.payment_failed");
    expect(hook).toContain("past_due. Stripe is still");
    expect(hook).toContain("handleSubscriptionUpdated(sub)");
    expect(hook).toContain("autopayActiveFromSubscription(sub)");
  });
});

describe("Admin UI and Fleet API wiring", () => {
  test("booking actions, return location, settings, and Fleet routes exist", () => {
    const actions = readFileSync("src/components/admin/BookingActions.tsx", "utf8");
    expect(actions).toContain("action-pause-arrangement");
    expect(actions).toContain("action-one-click-repo");
    expect(actions).toContain("action-daily-plan");
    expect(actions).toContain("PauseArrangementDialog");
    const ret = readFileSync("src/components/admin/ReturnFlowDialog.tsx", "utf8");
    expect(ret).toContain("Office/Shop");
    expect(ret).toContain("Off-Site");
    expect(ret).not.toMatch(/\d{2,5}\s+\w+\s+(St|Street|Ave|Road)/);
    const settings = readFileSync("src/components/admin/SettingsPanel.tsx", "utf8");
    expect(settings).toContain("Vehicle Recovery Fee");
    expect(readFileSync("src/routes/api/public/fleet/rental-pause.ts", "utf8")).toContain("rental-pause");
    expect(readFileSync("src/routes/api/public/fleet/repo.ts", "utf8")).toContain("/repo");
    expect(readFileSync("supabase/migrations/20261219150000_phase2_ops_automation.sql", "utf8")).toContain("pause_resume_on");
  });
});
