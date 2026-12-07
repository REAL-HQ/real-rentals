/**
 * proposed/start-reservation-in-place-v1.sql against a throwaway Postgres.
 * Starting a renter's own Pending Reservation / Reserved rental converts that
 * row in place (same id) and keeps its Stripe, autopay and Reservation Fee
 * fields. Never reads production env.
 * Run: bun test scripts/start-reservation-in-place-postgres.test.ts
 * Uses PG_BIN, else pg_config --bindir, else /usr/lib/postgresql/<v>/bin, else PATH. Skips when no initdb.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function candidates(): string[] {
  const out: string[] = [];
  if (process.env.PG_BIN) out.push(process.env.PG_BIN);
  const r = spawnSync("pg_config", ["--bindir"], { encoding: "utf8" });
  if (r.status === 0 && r.stdout.trim()) out.push(r.stdout.trim());
  if (existsSync("/usr/lib/postgresql")) for (const v of readdirSync("/usr/lib/postgresql")) out.push(`/usr/lib/postgresql/${v}/bin`);
  for (const d of (process.env.PATH ?? "").split(":")) if (d) out.push(d);
  return out;
}
const BIN = candidates().find((d) => existsSync(join(d, "initdb")) && existsSync(join(d, "pg_ctl")));
const DIR = mkdtempSync(join(tmpdir(), "rr-sip-pg-"));
const PORT = String(52000 + Math.floor(Math.random() * 3000));
const PSQL = BIN && existsSync(join(BIN, "psql")) ? join(BIN, "psql") : "psql";
const ARGS = ["-h", DIR, "-p", PORT, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-q"];

// Postgres refuses to run as root. As root, the server runs as PG_RUN_UID (default 1000) when that user exists.
const ROOT = typeof process.getuid === "function" && process.getuid() === 0;
const RUN_UID = Number(process.env.PG_RUN_UID ?? 1000);
const HAS_USER = !ROOT || readFileSync("/etc/passwd", "utf8").split("\n").some((l) => l.split(":")[2] === String(RUN_UID));
const AS = ROOT ? { uid: RUN_UID, gid: RUN_UID } : {};
if (ROOT && HAS_USER) chownSync(DIR, RUN_UID, RUN_UID);

function run(bin: string, args: string[]) {
  const r = spawnSync(bin, args, { encoding: "utf8", ...AS });
  if (r.status !== 0) throw new Error(`${bin} ${args.join(" ")} failed\n${r.stdout}\n${r.stderr}`);
}
function psql(sql: string) {
  const r = spawnSync(PSQL, ARGS, { input: sql, encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: r.stderr ?? "" };
}
function must(sql: string) {
  const r = psql(sql);
  if (!r.ok) throw new Error(r.err);
  return r.out;
}

const FILE = readFileSync("proposed/start-reservation-in-place-v1.sql", "utf8");
/** The definition in production on Dec 7 2026, kept in the file's rollback block. */
const BEFORE = FILE.slice(FILE.indexOf("/*") + 2, FILE.lastIndexOf("*/"));

const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const APP2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DRIVER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const DRIVER2 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const VEH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const HOLD = "11111111-1111-4111-8111-111111111111";
const ACTOR = "99999999-9999-4999-8999-999999999999";

// The parts of production this function touches (columns, guards and unique indexes as of Dec 7 2026).
const STUBS = `
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA private;
CREATE TABLE public.applications (id uuid PRIMARY KEY, status text, user_id uuid, vehicle_id uuid);
CREATE TABLE public.vehicles (id uuid PRIMARY KEY, status text, archived_at timestamptz);
CREATE TABLE public.rentals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL, vehicle_id uuid, application_id uuid,
  start_date date NOT NULL DEFAULT CURRENT_DATE, end_date date, status text NOT NULL DEFAULT 'active',
  weekly_rate numeric NOT NULL DEFAULT 0, deposit_amount numeric NOT NULL DEFAULT 0, deposit_held boolean NOT NULL DEFAULT false,
  next_payment_due date, created_at timestamptz NOT NULL DEFAULT now(),
  stripe_customer_id text, stripe_subscription_id text, stripe_payment_method_id text, card_last4 text, card_on_file_at timestamptz,
  autopay_active boolean NOT NULL DEFAULT false, autopay_next_charge_on date, pickup_reading_id uuid, reservation_note text,
  reservation_deposit_required boolean NOT NULL DEFAULT false, reservation_deposit_amount numeric NOT NULL DEFAULT 0,
  reservation_deposit_status text NOT NULL DEFAULT 'not_required', reservation_deposit_payment_id uuid);
CREATE UNIQUE INDEX rentals_stripe_subscription_id_key ON public.rentals (stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
CREATE UNIQUE INDEX rentals_one_active_per_vehicle_idx ON public.rentals (vehicle_id) WHERE status = 'active';
CREATE UNIQUE INDEX rentals_one_active_per_driver_idx ON public.rentals (driver_id) WHERE status = 'active';
CREATE UNIQUE INDEX rentals_one_holding_per_vehicle_idx ON public.rentals (vehicle_id) WHERE status = ANY (ARRAY['pending_reservation','reserved','on_hold','active']);
CREATE TABLE public.agreements (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid, rental_id uuid);
CREATE TABLE public.payments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), rental_id uuid, amount numeric, status text);
CREATE TABLE public.odometer_readings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vehicle_id uuid, mileage integer, status text DEFAULT 'valid', rental_id uuid, driver_id uuid);
CREATE TABLE public.audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_user_id uuid, actor_email text, actor_role text,
  action text NOT NULL, entity_type text, entity_id text, summary text NOT NULL, metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION public.vehicle_rental_ready_missing(_vehicle_id uuid) RETURNS text[] LANGUAGE sql AS $$ SELECT ARRAY[]::text[] $$;
CREATE FUNCTION private.rental_mileage_reading(_vehicle uuid, _rental uuid, _driver uuid, _miles integer, _kind text, _insp_type text, _actor uuid)
 RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE v uuid; BEGIN
  INSERT INTO public.odometer_readings(vehicle_id, mileage, rental_id, driver_id) VALUES (_vehicle, _miles, _rental, _driver) RETURNING id INTO v; RETURN v; END $$;
CREATE FUNCTION public.guard_rental_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.rental_tx', true) = 'on' THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'active' THEN RAISE EXCEPTION 'rental_lifecycle_guard: start a rental through activation'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND (OLD.status = 'active' OR NEW.status = 'active') THEN
    RAISE EXCEPTION 'rental_lifecycle_guard: rentals start and end only through activation / End Rental';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER guard_rental_lifecycle BEFORE INSERT OR DELETE OR UPDATE ON public.rentals FOR EACH ROW EXECUTE FUNCTION public.guard_rental_lifecycle();
CREATE FUNCTION public.guard_vehicle_rented_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'rented'
     AND NOT EXISTS (SELECT 1 FROM public.rentals r WHERE r.vehicle_id = NEW.id AND r.status = 'active') THEN
    RAISE EXCEPTION 'vehicle_status_guard: Rented is set only by activating a rental';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_vehicle_rented_status BEFORE UPDATE ON public.vehicles FOR EACH ROW EXECUTE FUNCTION public.guard_vehicle_rented_status();
`;

/** Adam's shape: fee paid, pickup booked, pickup rent paid, card + subscription saved, no insurance card. */
function seed(hold: { status: string; application?: string; driver?: string; nextDue?: string | null; reading?: number | null } | null) {
  const h = hold;
  return `
TRUNCATE public.rentals, public.applications, public.vehicles, public.agreements, public.payments, public.odometer_readings, public.audit_log;
INSERT INTO public.applications (id, status, user_id, vehicle_id) VALUES ('${APP}', 'approved', '${DRIVER}', '${VEH}'), ('${APP2}', 'approved', '${DRIVER2}', '${VEH}');
INSERT INTO public.vehicles (id, status) VALUES ('${VEH}', '${h ? (h.status === "on_hold" ? "reserved" : h.status) : "available"}');
INSERT INTO public.agreements (application_id) VALUES ('${APP}');
${h ? `INSERT INTO public.rentals (id, driver_id, vehicle_id, application_id, start_date, status, weekly_rate, next_payment_due,
  stripe_customer_id, stripe_subscription_id, stripe_payment_method_id, card_last4, card_on_file_at, autopay_active, autopay_next_charge_on,
  reservation_note, reservation_deposit_required, reservation_deposit_amount, reservation_deposit_status, reservation_deposit_payment_id)
 VALUES ('${HOLD}', '${h.driver ?? DRIVER}', '${VEH}', '${h.application ?? APP}', '2026-12-07', '${h.status}', 350, ${h.nextDue === null ? "NULL" : `'${h.nextDue ?? "2026-12-14"}'`},
  'cus_TEST', 'sub_TEST', 'pm_TEST', '4242', '2026-12-07T15:30:55Z', true, '2026-12-14',
  '{"reservation_details":1,"pickup_time":"10:30"}', true, 50, 'applied', '77777777-7777-4777-8777-777777777777');
INSERT INTO public.payments (rental_id, amount, status) VALUES ('${HOLD}', 50, 'paid'), ('${HOLD}', 300, 'paid');` : ""}
${h?.reading != null ? `INSERT INTO public.odometer_readings (id, vehicle_id, mileage, rental_id) VALUES ('22222222-2222-4222-8222-222222222222', '${VEH}', ${h.reading}, '${HOLD}');
UPDATE public.rentals SET pickup_reading_id = '22222222-2222-4222-8222-222222222222' WHERE id = '${HOLD}';` : ""}
`;
}
const start = (o: { app?: string; driver?: string; miles?: number | null; start?: string } = {}) =>
  `SELECT public.activate_rental_tx('${o.app ?? APP}', '${VEH}', '${o.driver ?? DRIVER}', 350, 0, false, '${o.start ?? "2026-12-07"}', NULL, ${o.miles ?? "NULL"}, '${ACTOR}');`;
const row = (cols: string, where = `id = '${HOLD}'`) => must(`SELECT ${cols} FROM public.rentals WHERE ${where};`);

describe.skipIf(!BIN || !HAS_USER)("start a reservation in place (throwaway Postgres)", () => {
  beforeAll(() => {
    run(join(BIN!, "initdb"), ["-D", DIR, "-U", "postgres", "-A", "trust", "-E", "UTF8"]);
    run(join(BIN!, "pg_ctl"), ["-D", DIR, "-o", `-p ${PORT} -k ${DIR} -c listen_addresses=''`, "-w", "-l", join(DIR, "log"), "start"]);
    must(STUBS);
  }, 120_000);
  afterAll(() => {
    try { run(join(BIN!, "pg_ctl"), ["-D", DIR, "-m", "immediate", "stop"]); } catch { /* already stopped */ }
    rmSync(DIR, { recursive: true, force: true });
  });

  test("before the update: the renter's own reservation blocks the start and nothing is written", () => {
    must(BEFORE + ";");
    must(seed({ status: "pending_reservation" }));
    const r = psql(start());
    expect(r.ok).toBe(false);
    expect(r.err).toContain("rentals_one_holding_per_vehicle_idx");
    expect(row("status")).toBe("pending_reservation");
    expect(must("SELECT count(*) FROM public.rentals;")).toBe("1");
    expect(must(`SELECT status FROM public.vehicles WHERE id = '${VEH}';`)).toBe("pending_reservation");
  });

  test("the proposed file applies cleanly and keeps the signature", () => {
    must(FILE);
    expect(must("SELECT count(*) FROM pg_proc WHERE proname = 'activate_rental_tx';")).toBe("1");
  });

  for (const status of ["pending_reservation", "reserved"]) {
    test(`${status}: same rental id becomes active; Stripe, autopay, due date and fee fields are kept; no new rental or payment`, () => {
      must(seed({ status }));
      expect(must(start())).toBe(HOLD);
      expect(must("SELECT count(*) FROM public.rentals;")).toBe("1");
      expect(row("status, start_date, weekly_rate, driver_id")).toBe(`active|2026-12-07|350|${DRIVER}`);
      expect(row("stripe_customer_id, stripe_subscription_id, stripe_payment_method_id, card_last4, autopay_active, autopay_next_charge_on"))
        .toBe("cus_TEST|sub_TEST|pm_TEST|4242|t|2026-12-14");
      // The later due date is kept, not reset to the start date.
      expect(row("next_payment_due")).toBe("2026-12-14");
      expect(row("reservation_deposit_required, reservation_deposit_amount, reservation_deposit_status, reservation_deposit_payment_id"))
        .toBe("t|50|applied|77777777-7777-4777-8777-777777777777");
      expect(row("reservation_note")).toContain("10:30");
      // No charge: the two payments that were there are the only ones, still on this rental.
      expect(must(`SELECT count(*) || ':' || sum(amount) FROM public.payments WHERE rental_id = '${HOLD}';`)).toBe("2:350");
      expect(must("SELECT count(*) FROM public.payments;")).toBe("2");
      expect(must(`SELECT status FROM public.vehicles WHERE id = '${VEH}';`)).toBe("rented");
      expect(must(`SELECT status || ':' || vehicle_id FROM public.applications WHERE id = '${APP}';`)).toBe(`active:${VEH}`);
      expect(must(`SELECT rental_id FROM public.agreements WHERE application_id = '${APP}';`)).toBe(HOLD);
      expect(must(`SELECT action || ':' || entity_id || ':' || (metadata->>'from_status') || ':' || actor_user_id FROM public.audit_log;`))
        .toBe(`rental.reservation_started_in_place:${HOLD}:${status}:${ACTOR}`);
    });
  }

  test("a due date that is missing or not later than the start becomes the start date", () => {
    must(seed({ status: "reserved", nextDue: null }));
    must(start({ start: "2026-12-08" }));
    expect(row("next_payment_due, start_date")).toBe("2026-12-08|2026-12-08");
    must(seed({ status: "reserved", nextDue: "2026-12-01" }));
    must(start());
    expect(row("next_payment_due")).toBe("2026-12-07");
  });

  test("pickup mileage: the same reading already on the reservation is kept; a different one is recorded", () => {
    must(seed({ status: "pending_reservation", reading: 199456 }));
    must(start({ miles: 199456 }));
    expect(row("pickup_reading_id")).toBe("22222222-2222-4222-8222-222222222222");
    expect(must("SELECT count(*) FROM public.odometer_readings;")).toBe("1");
    must(seed({ status: "pending_reservation", reading: 199456 }));
    must(start({ miles: 199470 }));
    expect(row("pickup_reading_id")).not.toBe("22222222-2222-4222-8222-222222222222");
    expect(must(`SELECT o.mileage FROM public.odometer_readings o JOIN public.rentals r ON r.pickup_reading_id = o.id WHERE r.id = '${HOLD}';`)).toBe("199470");
  });

  test("no reservation: a new active rental is inserted, as before", () => {
    must(seed(null));
    const id = must(start());
    expect(id).not.toBe(HOLD);
    expect(must("SELECT count(*) || ':' || min(status) || ':' || min(next_payment_due::text) FROM public.rentals;")).toBe("1:active:2026-12-07");
    expect(must("SELECT count(*) FROM public.audit_log;")).toBe("0");
  });

  test("another renter's reservation, or this renter's On Hold rental, still refuses the start", () => {
    must(seed({ status: "reserved", application: APP2, driver: DRIVER2 }));
    const other = psql(start());
    expect(other.ok).toBe(false);
    expect(other.err).toContain("vehicle_held");
    expect(row("status, application_id")).toBe(`reserved|${APP2}`);
    must(seed({ status: "on_hold" }));
    const held = psql(start());
    expect(held.ok).toBe(false);
    expect(held.err).toContain("vehicle_held");
    expect(must("SELECT count(*) || ':' || min(status) FROM public.rentals;")).toBe("1:on_hold");
  });

  test("a status change to active outside the function is still refused", () => {
    must(seed({ status: "reserved" }));
    const r = psql(`UPDATE public.rentals SET status = 'active' WHERE id = '${HOLD}';`);
    expect(r.ok).toBe(false);
    expect(r.err).toContain("rental_lifecycle_guard");
  });
});
