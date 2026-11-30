/**
 * 20261130004500_agreement_open_events.sql against a throwaway Postgres.
 * Debounce, concurrency, RLS (renters see nothing) and the staff stats read.
 * Never reads production env.
 * Run: bun test scripts/agreement-opens-postgres.test.ts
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
const DIR = mkdtempSync(join(tmpdir(), "rr-aopen-pg-"));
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
CREATE SCHEMA private;
GRANT USAGE ON SCHEMA public, private TO anon, authenticated, service_role;
-- Test stand-in for the real private.is_staff(): a session setting says who is staff.
CREATE FUNCTION private.is_staff() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.staff', true), '') = 'on' $$;
GRANT EXECUTE ON FUNCTION private.is_staff() TO authenticated, service_role;
CREATE TABLE public.agreements (id uuid PRIMARY KEY, application_id uuid, rental_id uuid);
INSERT INTO public.agreements VALUES
  ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
  ('a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2', '22222222-2222-4222-8222-222222222222', null);
`;
const AG = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const AG2 = "a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2";
const S1 = "1".repeat(64);
const S2 = "2".repeat(64);
const MIGRATION = "supabase/migrations/20261130004500_agreement_open_events.sql";
const rec = (ag: string, s: string, win = 120) => must(`SET ROLE service_role; SELECT public.record_agreement_open('${ag}', null, '${s}', 'Mozilla/5.0', ${win});`);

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

describe("agreement opens migration", () => {
  test("applies cleanly and twice", () => {
    if (!ready) return;
    const sql = readFileSync(MIGRATION, "utf8");
    must(sql);
    must(sql);
  });

  test("first open counts and copies the applicant and rental; a refresh in the same session within 2 minutes does not", () => {
    if (!ready) return;
    expect(rec(AG, S1)).toBe("t");
    expect(rec(AG, S1)).toBe("f");
    expect(rec(AG, S1)).toBe("f");
    expect(must(`SELECT count(*) || ':' || max(application_id::text) || ':' || max(rental_id::text) || ':' || max(user_agent) FROM public.agreement_open_events WHERE agreement_id = '${AG}';`))
      .toBe("1:11111111-1111-4111-8111-111111111111:eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee:Mozilla/5.0");
  });

  test("another session counts; after the window the same session counts again", () => {
    if (!ready) return;
    expect(rec(AG, S2)).toBe("t");
    must(`UPDATE public.agreement_open_events SET opened_at = opened_at - interval '3 minutes' WHERE session_hash = '${S1}';`);
    expect(rec(AG, S1)).toBe("t");
    expect(must(`SELECT count(*) FROM public.agreement_open_events WHERE agreement_id = '${AG}';`)).toBe("3");
  });

  test("unknown agreement is ignored; a bad session hash is refused", () => {
    if (!ready) return;
    expect(rec("99999999-9999-4999-8999-999999999999", S1)).toBe("f");
    expect(psql(`SET ROLE service_role; SELECT public.record_agreement_open('${AG}', null, 'not-a-hash', null, 120);`).ok).toBe(false);
  });

  test("two refreshes at the same moment from one session count once", { timeout: 20_000 }, async () => {
    if (!ready) return;
    const s = "3".repeat(64);
    const q = `SET ROLE service_role; SELECT public.record_agreement_open('${AG2}', null, '${s}', null, 120);`;
    const [a, b] = await Promise.all([psqlAsync(q), psqlAsync(q)]);
    expect([a.out, b.out].sort()).toEqual(["f", "t"]);
    expect(must(`SELECT count(*) FROM public.agreement_open_events WHERE agreement_id = '${AG2}';`)).toBe("1");
  });

  test("renters and anon cannot write or read; only the service role records", () => {
    if (!ready) return;
    expect(psql(`SET ROLE anon; SELECT public.record_agreement_open('${AG}', null, '${S1}', null, 0);`).ok).toBe(false);
    expect(psql(`SET ROLE authenticated; SELECT public.record_agreement_open('${AG}', null, '${S1}', null, 0);`).ok).toBe(false);
    expect(psql(`SET ROLE authenticated; INSERT INTO public.agreement_open_events (agreement_id, session_hash) VALUES ('${AG}', '${S1}');`).ok).toBe(false);
    expect(psql(`SET ROLE anon; SELECT count(*) FROM public.agreement_open_events;`).ok).toBe(false);
    expect(psql(`SET ROLE anon; SELECT * FROM public.agreement_open_stats(ARRAY['${AG}']::uuid[]);`).ok).toBe(false);
    // A signed-in renter (not staff): RLS hides every row.
    expect(must(`SET ROLE authenticated; SELECT count(*) FROM public.agreement_open_events;`)).toBe("0");
    expect(must(`SET ROLE authenticated; SELECT count(*) FROM public.agreement_open_stats(ARRAY['${AG}']::uuid[]);`)).toBe("0");
    expect(psql(`SET ROLE authenticated; UPDATE public.agreement_open_events SET opened_at = now();`).out).toBe("");
    expect(must(`SELECT count(*) FROM public.agreement_open_events WHERE agreement_id = '${AG}';`)).toBe("3");
  });

  test("staff read the count, first and last open", () => {
    if (!ready) return;
    const out = must(`SET test.staff = 'on'; SET ROLE authenticated; SELECT open_count || ':' || (last_opened_at >= first_opened_at) FROM public.agreement_open_stats(ARRAY['${AG}', '${AG2}']::uuid[]) ORDER BY agreement_id;`);
    expect(out.split("\n")).toEqual(["3:true", "1:true"]);
  });

  test("deleting an agreement removes its opens", () => {
    if (!ready) return;
    must(`DELETE FROM public.agreements WHERE id = '${AG2}';`);
    expect(must(`SELECT count(*) FROM public.agreement_open_events WHERE agreement_id = '${AG2}';`)).toBe("0");
  });
});
