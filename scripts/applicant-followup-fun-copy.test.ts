// New Applicant Follow-Up texts, fun versions (t859u). Checks the code copy
// and the proposed SQL that would write it. Nothing here touches a database.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { APPLICANT_FOLLOWUP_FUN_COPY as FUN, APPLICANT_FOLLOWUP_FUN_BEFORE as BEFORE } from "@/lib/applicant-followup-fun-copy";
import { APPLICANT_FOLLOWUP_COPY as LIVE, APPLICANT_FOLLOWUP_WORKFLOW_ID as WF } from "@/lib/applicant-followup-copy";
import { renderTemplate } from "@/lib/sms.server";

const SQL = readFileSync("proposed/applicant-followup-fun-texts-2026-11-29.sql", "utf8");
const BANNED = /progressive|geico|state farm|allstate|liberty mutual|hagerty|buckle|broker|carrier|underwrit|no extra cost|no surprise fee|free insurance|deposit|kill switch|\u2014|\u2013/i;
const LINK = "https://drivereal.com/thank-you?t=" + "a".repeat(43);
const bodies = (s: { body: string; bodyNotDriving: string }) => [s.body, s.bodyNotDriving];

describe("fun follow-up texts", () => {
  test("only the three text steps, before = the live copy", () => {
    expect(FUN.map((s) => s.stepOrder)).toEqual([2, 3, 5]);
    for (const s of FUN) {
      const live = LIVE.find((c) => c.id === s.id)!;
      expect(live.channel).toBe("sms");
      expect(live.stepOrder).toBe(s.stepOrder);
      expect(BEFORE[s.id]).toEqual({ body: live.body, bodyNotDriving: live.bodyNotDriving });
      expect(s.body).not.toBe(live.body);
    }
  });
  test("brand, STOP, link, required lines, length, no banned words, no emoji", () => {
    for (const s of FUN) for (const b of bodies(s)) {
      expect(b.startsWith("Hi {{first_name}}, ")).toBe(true);
      expect(b).toContain("REAL RENTALS");
      expect(b.endsWith("Reply STOP to opt out.")).toBe(true);
      expect(b).toContain("{{resume_link}}");
      expect(BANNED.test(b)).toBe(false);
      expect(/[^\x20-\x7e]/.test(b)).toBe(false);
      if (s.stepOrder !== 3) expect(b).toContain("Insurance is included in your weekly rental");
      const r = renderTemplate(b, { first_name: "Jordan", resume_link: LINK, company_phone: "(888) 833-8280" });
      expect(r.length).toBeLessThanOrEqual(s.stepOrder === 2 ? 459 : 306);
    }
    for (const b of bodies(FUN[0])) expect(b).toContain("How soon do you need a car? Reply this week, next week, or later.");
    expect(FUN.every((s) => /gig app profile/.test(s.body) && /proof of income/.test(s.bodyNotDriving))).toBe(true);
  });
});

describe("proposed SQL", () => {
  const updates = [...SQL.matchAll(/UPDATE public\.automation_steps SET\n  body = \$b\$([\s\S]*?)\$b\$,\n  body_not_driving = \$n\$([\s\S]*?)\$n\$\nWHERE id = '([0-9a-f-]+)' AND workflow_id = '([0-9a-f-]+)'\n  AND body = \$old\$([\s\S]*?)\$old\$\n  AND body_not_driving = \$oldn\$([\s\S]*?)\$oldn\$;/g)];
  test("one guarded UPDATE per step, writing exactly the code copy", () => {
    expect(updates.length).toBe(3);
    for (const u of updates) {
      const s = FUN.find((x) => x.id === u[3])!;
      expect([u[1], u[2], u[4], u[5], u[6]]).toEqual([s.body, s.bodyNotDriving, WF, BEFORE[s.id].body, BEFORE[s.id].bodyNotDriving]);
    }
  });
  test("copy only, prepared not run", () => {
    const writes = SQL.split("\n").filter((l) => !l.startsWith("--")).join("\n");
    expect(writes).not.toMatch(/subject\s*=|is_active\s*=|delay_minutes\s*=|step_order\s*=|skip_when_profile_complete\s*=|automation_workflows|DELETE|DROP|INSERT/i);
    expect(SQL.startsWith("-- PREPARED, NOT RUN. Needs Dolmar's approval.")).toBe(true);
    expect(SQL).toContain("BEGIN;");
    expect(SQL.trim().endsWith("COMMIT;")).toBe(true);
  });
  test("runs in Postgres: updates unedited steps, keeps step 3 off, skips an edited step, idempotent", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = new PGlite();
    await pg.exec(`CREATE TABLE automation_steps (id uuid primary key, workflow_id uuid, step_order int, channel text, is_active boolean, subject text, body text, body_not_driving text);`);
    for (const s of LIVE) {
      await pg.query(`INSERT INTO automation_steps VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [s.id, WF, s.stepOrder, s.channel, s.stepOrder !== 3, s.subject, s.stepOrder === 5 ? s.body + " (edited)" : s.body, s.bodyNotDriving]);
    }
    await pg.exec(SQL);
    const rows = (await pg.query<any>(`SELECT * FROM automation_steps ORDER BY step_order`)).rows;
    for (const r of rows) {
      const live = LIVE.find((c) => c.id === r.id)!;
      const fun = FUN.find((c) => c.id === r.id);
      if (r.step_order === 2 || r.step_order === 3) expect([r.body, r.body_not_driving]).toEqual([fun!.body, fun!.bodyNotDriving]);
      else if (r.step_order === 5) expect(r.body).toBe(live.body + " (edited)");
      else expect([r.body, r.subject]).toEqual([live.body, live.subject]);
    }
    expect(rows.find((r: any) => r.step_order === 3).is_active).toBe(false);
    await pg.exec(SQL);
    expect((await pg.query<any>(`SELECT body FROM automation_steps WHERE step_order = 2`)).rows[0].body).toBe(FUN[0].body);
  });
});
