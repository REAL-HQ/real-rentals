/**
 * 20261220180000_manual_payment_collections.sql against a throwaway Postgres.
 * Never reads production env.
 * Run: bun test scripts/manual-payments-postgres.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function candidates(): string[] {
  const out: string[] = [];
  if (process.env.PG_BIN) out.push(process.env.PG_BIN);
  const r = spawnSync("pg_config", ["--bindir"], { encoding: "utf8" });
  if (r.status === 0 && r.stdout.trim()) out.push(r.stdout.trim());
  if (existsSync("/usr/lib/postgresql")) for (const v of readdirSync("/usr/lib/postgresql")) out.push(`/usr/lib/postgresql/${v}/bin`);
  return out;
}
const BIN = candidates().find((d) => existsSync(join(d, "initdb")) && existsSync(join(d, "pg_ctl")));
const DIR = mkdtempSync(join(tmpdir(), "rr-manual-pay-pg-"));
const PORT = String(53000 + Math.floor(Math.random() * 4000));
const PSQL = BIN && existsSync(join(BIN, "psql")) ? join(BIN, "psql") : "psql";

function run(bin: string, args: string[]) {
  const r = spawnSync(bin, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${bin} ${args.join(" ")} failed\n${r.stdout}\n${r.stderr}`);
}
function psql(sql: string) {
  const r = spawnSync(PSQL, ["-h", DIR, "-p", PORT, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-q"], { input: sql, encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: r.stderr ?? "" };
}
function must(sql: string) {
  const r = psql(sql);
  if (!r.ok) throw new Error(r.err + "\n" + sql);
  return r.out;
}

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MANAGER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MIGRATION = readFileSync(new URL("../supabase/migrations/20261220180000_manual_payment_collections.sql", import.meta.url), "utf8");

const STUBS = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb DEFAULT '{}'::jsonb);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE SCHEMA private;
CREATE TABLE public.user_roles (user_id uuid, role text);
CREATE FUNCTION private.is_owner() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'admin') $$;
CREATE FUNCTION private.is_manager() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role IN ('admin','team')) $$;
CREATE FUNCTION private.is_staff() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role IN ('admin','team','coordinator')) $$;
CREATE TABLE public.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_user_id uuid, actor_email text, actor_role text,
  action text, entity_type text, entity_id text, summary text, metadata jsonb DEFAULT '{}'::jsonb, created_at timestamptz DEFAULT now()
);
CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), amount numeric(10,2) NOT NULL, balance_due numeric(10,2),
  late_fees numeric(10,2) DEFAULT 0, status text NOT NULL, due_date date, paid_date date, payment_method text,
  stripe_payment_intent_id text
);
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
  ('${OWNER}','owner@fixture.example','{"full_name":"Morgan Admin"}'),
  ('${MANAGER}','mgr@fixture.example','{"full_name":"Jordan Lee"}');
INSERT INTO public.user_roles VALUES ('${OWNER}','admin'), ('${MANAGER}','team');
`;

const skip = !BIN;
beforeAll(() => {
  if (skip) return;
  run(join(BIN!, "initdb"), ["-D", join(DIR, "data"), "-U", "postgres", "-A", "trust"]);
  run(join(BIN!, "pg_ctl"), ["-D", join(DIR, "data"), "-l", join(DIR, "pg.log"), "-o", `-k ${DIR} -p ${PORT} -c listen_addresses=''`, "-w", "start"]);
  must(STUBS);
  must(MIGRATION);
  must(MIGRATION);
});
afterAll(() => {
  if (skip) return;
  spawnSync(join(BIN!, "pg_ctl"), ["-D", join(DIR, "data"), "-m", "fast", "stop"]);
  rmSync(DIR, { recursive: true, force: true });
});

function asUser(id: string, sql: string) {
  return must(`SELECT set_config('request.jwt.claim.sub', '${id}', false);\n${sql}`);
}

describe.skipIf(skip)("manual payment collections migration", () => {
  test("Admin Record & Verify pays the charge; reverse restores balance", () => {
    const pay = must(`INSERT INTO payments(amount,balance_due,status,due_date) VALUES (350,350,'current','2026-11-17') RETURNING id;`);
    const coll = asUser(OWNER, `SELECT record_manual_payment_collection('${pay}'::uuid,'zelle',150,current_date,'ZL-LIVE-1',NULL,false,NULL,NULL,'idem-1',true,true,'Matched Zelle');`).split("\n").at(-1)!;
    expect(must(`SELECT status||'/'||balance_due||'/'||coalesce(paid_date::text,'')||'/'||payment_method FROM payments WHERE id='${pay}'`)).toBe(`current/200.00/${must("SELECT current_date;")}/zelle`);
    expect(must(`SELECT status FROM manual_payment_collections WHERE id='${coll}'`)).toBe("verified");
    asUser(OWNER, `SELECT reverse_manual_payment_collection('${coll}'::uuid,'Entered twice');`);
    expect(must(`SELECT status||'/'||balance_due FROM payments WHERE id='${pay}'`)).toBe("current/350.00");
    expect(must(`SELECT status FROM manual_payment_collections WHERE id='${coll}'`)).toBe("reversed");
  });

  test("full verify marks paid; manager cannot self-verify", () => {
    const pay = must(`INSERT INTO payments(amount,balance_due,status,due_date) VALUES (100,100,'unpaid',current_date) RETURNING id;`);
    const coll = asUser(MANAGER, `SELECT record_manual_payment_collection('${pay}'::uuid,'venmo',100,current_date,'VM-1',NULL,false,NULL,NULL,'idem-2',false,false,NULL);`).split("\n").at(-1)!;
    const self = psql(`SELECT set_config('request.jwt.claim.sub', '${MANAGER}', false);\nSELECT verify_manual_payment_collection('${coll}'::uuid,true,'Seen in Venmo',NULL);`);
    expect(self.ok).toBe(false);
    asUser(OWNER, `SELECT verify_manual_payment_collection('${coll}'::uuid,true,'Venmo deposit matched',NULL);`);
    expect(must(`SELECT status||'/'||balance_due FROM payments WHERE id='${pay}'`)).toBe("paid/0.00");
  });
});
