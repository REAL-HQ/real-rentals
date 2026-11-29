/**
 * 20261129220000_first_to_pay_reservations.sql against a throwaway Postgres.
 * Two Reservation Fee holds committed at the same moment: one wins, the other
 * gets 23505. Never reads production env.
 * Run: bun test scripts/first-to-pay-postgres.test.ts
 * Uses PG_BIN, else pg_config --bindir, else /usr/lib/postgresql/<v>/bin. Skips when no initdb.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function candidates(): string[] {
  const out: string[] = [];
  if (process.env.PG_BIN) out.push(process.env.PG_BIN);
  const r = spawnSync("pg_config", ["--bindir"], { encoding: "utf8" });
  if (r.status === 0 && r.stdout.trim()) out.push(r.stdout.trim());
  if (existsSync("/usr/lib/postgresql")) for (const v of readdirSync("/usr/lib/postgresql")) out.push(`/usr/lib/postgresql/${v}/bin`);
  out.push("/workspace/pg17/node_modules/@embedded-postgres/linux-x64/native/bin");
  return out;
}
const BIN = candidates().find((d) => existsSync(join(d, "initdb")) && existsSync(join(d, "pg_ctl")));
const DIR = mkdtempSync(join(tmpdir(), "rr-ftp-pg-"));
const PORT = String(56000 + Math.floor(Math.random() * 3000));
const PSQL = BIN && existsSync(join(BIN, "psql")) ? join(BIN, "psql") : "psql";
const ARGS = ["-h", DIR, "-p", PORT, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-q"];

function run(bin: string, args: string[]) {
  const r = spawnSync(bin, args, { encoding: "utf8" });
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
function psqlAsync(sql: string): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(PSQL, ARGS);
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => resolve({ ok: code === 0, out: out.trim(), err }));
    p.stdin.end(sql);
  });
}

const STUBS = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE public.applications (id uuid PRIMARY KEY, vehicle_id uuid, status text, deleted_at timestamptz);
CREATE TABLE public.vehicles (id uuid PRIMARY KEY);
CREATE TABLE public.rentals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vehicle_id uuid, application_id uuid, status text);
CREATE TABLE public.agreements (id uuid PRIMARY KEY);
-- What production has today (checked Nov 29 2026).
CREATE UNIQUE INDEX applications_one_approved_per_vehicle ON public.applications (vehicle_id) WHERE vehicle_id IS NOT NULL AND status = 'approved' AND deleted_at IS NULL;
CREATE UNIQUE INDEX rentals_one_active_per_vehicle_idx ON public.rentals (vehicle_id) WHERE status = 'active';
CREATE UNIQUE INDEX rentals_one_on_hold_per_vehicle_idx ON public.rentals (vehicle_id) WHERE status = 'on_hold';
CREATE UNIQUE INDEX rentals_one_pending_reservation_per_vehicle_idx ON public.rentals (vehicle_id) WHERE status = 'pending_reservation';
CREATE UNIQUE INDEX rentals_one_reserved_per_vehicle_idx ON public.rentals (vehicle_id) WHERE status = 'reserved';
INSERT INTO public.vehicles VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
INSERT INTO public.applications VALUES
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'approved', null),
  ('22222222-2222-4222-8222-222222222222', null, 'approved', null);
INSERT INTO public.agreements VALUES ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1');
`;
const CAR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

let ready = false;
beforeAll(() => {
  if (!BIN) return;
  run(join(BIN, "initdb"), ["-D", join(DIR, "data"), "-U", "postgres", "-A", "trust"]);
  run(join(BIN, "pg_ctl"), ["-D", join(DIR, "data"), "-l", join(DIR, "pg.log"), "-o", `-k ${DIR} -p ${PORT} -c listen_addresses=''`, "-w", "start"]);
  must(STUBS);
  ready = true;
}, 120_000);
afterAll(() => {
  if (BIN && ready) spawnSync(join(BIN, "pg_ctl"), ["-D", join(DIR, "data"), "-m", "immediate", "stop"]);
  rmSync(DIR, { recursive: true, force: true });
});

describe("first to pay migration", () => {
  test("before: a second Approved applicant cannot have the same car (the void problem)", () => {
    if (!ready) return;
    const r = psql(`UPDATE public.applications SET vehicle_id = '${CAR}' WHERE id = '${B}';`);
    expect(r.ok).toBe(false);
    expect(r.err).toContain("applications_one_approved_per_vehicle");
  });

  test("applies cleanly and twice", () => {
    if (!ready) return;
    const sql = readFileSync("supabase/migrations/20261129220000_first_to_pay_reservations.sql", "utf8");
    must(sql);
    must(sql.replace(/COMMENT ON[\s\S]*?;\n/g, ""));
  });

  test("after: two Approved applicants can have agreements on the same car", () => {
    if (!ready) return;
    must(`UPDATE public.applications SET vehicle_id = '${CAR}' WHERE id = '${B}';`);
    expect(must(`SELECT count(*) FROM public.applications WHERE vehicle_id = '${CAR}' AND status = 'approved';`)).toBe("2");
  });

  test("two holds committed at the same moment: exactly one wins, the other gets 23505", { timeout: 20_000 }, async () => {
    if (!ready) return;
    // A's Pending Reservation and B's Reserved (insurance card already on file)
    // are different statuses, so the old per-status indexes allowed both.
    const first = psqlAsync(`BEGIN; INSERT INTO public.rentals (vehicle_id, application_id, status) VALUES ('${CAR}', '${A}', 'pending_reservation'); SELECT pg_sleep(1.0); COMMIT;`);
    await new Promise((r) => setTimeout(r, 300));
    const second = psqlAsync(`\\set VERBOSITY verbose\nBEGIN; INSERT INTO public.rentals (vehicle_id, application_id, status) VALUES ('${CAR}', '${B}', 'reserved'); COMMIT;`);
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(false);
    expect(r2.err).toContain("23505");
    expect(r2.err).toContain("rentals_one_holding_per_vehicle_idx");
    expect(must(`SELECT string_agg(application_id::text || ':' || status, ',') FROM public.rentals WHERE vehicle_id = '${CAR}';`)).toBe(`${A}:pending_reservation`);
  });

  test("a cancelled hold frees the car; an active rental also holds it", () => {
    if (!ready) return;
    must(`UPDATE public.rentals SET status = 'cancelled' WHERE vehicle_id = '${CAR}';`);
    must(`INSERT INTO public.rentals (vehicle_id, application_id, status) VALUES ('${CAR}', '${B}', 'active');`);
    expect(psql(`INSERT INTO public.rentals (vehicle_id, application_id, status) VALUES ('${CAR}', '${A}', 'pending_reservation');`).ok).toBe(false);
  });

  test("one Car Taken text per agreement, staff-only table", () => {
    if (!ready) return;
    const ins = `INSERT INTO public.car_taken_notice_jobs (agreement_id, application_id, vehicle_id, scheduled_for) VALUES ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', '${A}', '${CAR}', now());`;
    must(ins);
    const dup = psql(ins);
    expect(dup.ok).toBe(false);
    expect(dup.err).toContain("car_taken_notice_jobs_one_per_agreement");
    const anon = psql(`SET ROLE authenticated; SELECT count(*) FROM public.car_taken_notice_jobs;`);
    expect(anon.ok).toBe(false);
    expect(must(`SET ROLE service_role; SELECT count(*) FROM public.car_taken_notice_jobs;`)).toBe("1");
  });
});
