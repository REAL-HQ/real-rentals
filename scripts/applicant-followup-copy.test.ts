// New Applicant Follow-Up copy (5-minute and day 1/2/3 messages). The live
// copy sits in public.automation_steps; this checks the reviewed copy in code
// and the proposed SQL that would write it. Nothing here touches a database.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  APPLICANT_FOLLOWUP_COPY as COPY, APPLICANT_FOLLOWUP_COPY_BEFORE as BEFORE, APPLICANT_FOLLOWUP_WORKFLOW_ID as WF,
} from "@/lib/applicant-followup-copy";
import { renderTemplate } from "@/lib/sms.server";

const SQL = readFileSync("proposed/applicant-followup-insurance-upfront-2026-11-29.sql", "utf8");
const BANNED = /progressive|geico|state farm|allstate|liberty mutual|hagerty|buckle|broker|carrier|underwrit|no extra cost|no surprise fee|free insurance|deposit|\u2014/i;
const CHANGED = COPY.filter((s) => s.stepOrder !== 3);
const bodies = (s: { body: string; bodyNotDriving: string }) => [s.body, s.bodyNotDriving];
const LINK = "https://drivereal.com/thank-you?t=" + "a".repeat(43); // a real resume link is this long

describe("follow-up copy", () => {
  test("all five steps, same ids, order, channels and delays as live", () => {
    expect(COPY.map((s) => [s.stepOrder, s.channel, s.delayMinutes])).toEqual([[1, "email", 5], [2, "sms", 5], [3, "sms", 1440], [4, "email", 2880], [5, "sms", 4320]]);
    expect(Object.keys(BEFORE).sort()).toEqual(COPY.map((s) => s.id).sort());
  });
  test("step 3 (day 1 text, turned off) is left exactly as is", () => {
    const s = COPY.find((x) => x.stepOrder === 3)!;
    expect([s.subject, s.body, s.bodyNotDriving]).toEqual([BEFORE[s.id].subject, BEFORE[s.id].body, BEFORE[s.id].bodyNotDriving]);
  });
  test("every live step says upfront that insurance is included, in plain words", () => {
    for (const s of CHANGED) for (const b of bodies(s)) {
      expect(b).toContain("Insurance is included in your weekly rental");
      expect(b).not.toMatch(/big news|now included/i);
    }
    // ...and none of the old copy said it (so this is a change, not a no-op).
    for (const s of CHANGED) for (const b of bodies(BEFORE[s.id])) expect(b).not.toMatch(/insurance/i);
  });
  test("the day 0 text and the 5-minute email ask how soon they need a car", () => {
    for (const n of [1, 2]) for (const b of bodies(COPY.find((s) => s.stepOrder === n)!)) {
      expect(b).toContain("how soon do you need a car?".replace(/^h/, n === 2 ? "H" : "h"));
      expect(b).toContain("this week, next week, or later");
    }
    for (const n of [4, 5]) for (const b of bodies(COPY.find((s) => s.stepOrder === n)!)) expect(b).not.toMatch(/how soon/i);
  });
  test("still asks for the gig app profile screenshot, or proof of income when not driving yet", () => {
    for (const s of CHANGED) {
      expect(s.body).toMatch(/gig app profile/i);
      expect(s.body).toMatch(/trips(\/| or )deliveries/i);
      expect(s.body).toMatch(/rating/i);
      expect(s.bodyNotDriving).toMatch(/proof of income/i);
      expect(s.bodyNotDriving).not.toMatch(/gig app profile/i);
    }
  });
  test("texts keep the brand and STOP, stay within three segments, keep the link", () => {
    for (const s of COPY.filter((x) => x.channel === "sms")) for (const b of bodies(s)) {
      expect(b.startsWith("Hi {{first_name}}, ")).toBe(true);
      expect(b).toContain("REAL RENTALS");
      expect(b.endsWith("Reply STOP to opt out.")).toBe(true);
      expect(b).toContain("{{resume_link}}");
      const rendered = renderTemplate(b, { first_name: "Jordan", resume_link: LINK, company_phone: "(888) 833-8280" });
      expect(rendered.length).toBeLessThanOrEqual(s.stepOrder === 2 ? 459 : 306); // day 0 is 3 segments, the rest 2
    }
  });
  test("emails keep their subjects, links and sign-off; no broker, carrier, deposit or em dash anywhere", () => {
    for (const s of COPY) {
      for (const b of bodies(s)) expect(BANNED.test(b)).toBe(false);
      if (s.channel === "email") {
        expect(s.subject).toBe(BEFORE[s.id].subject);
        for (const b of bodies(s)) expect(b.trim().split("\n").includes("REAL RENTALS")).toBe(true);
      }
      for (const b of bodies(s)) expect(b.includes("{{resume_link}}")).toBe(BEFORE[s.id].body.includes("{{resume_link}}"));
    }
  });
});

describe("proposed SQL", () => {
  const updates = [...SQL.matchAll(/UPDATE public\.automation_steps SET\n  body = \$b\$([\s\S]*?)\$b\$,\n  body_not_driving = \$n\$([\s\S]*?)\$n\$\nWHERE id = '([0-9a-f-]+)' AND workflow_id = '([0-9a-f-]+)'\n  AND body = \$old\$([\s\S]*?)\$old\$\n  AND body_not_driving = \$oldn\$([\s\S]*?)\$oldn\$;/g)];
  test("one guarded UPDATE per changed step (1, 2, 4, 5), writing exactly the code copy", () => {
    expect(updates.length).toBe(4);
    for (const u of updates) {
      const step = COPY.find((s) => s.id === u[3])!;
      expect(step.stepOrder).not.toBe(3);
      expect(u[4]).toBe(WF);
      expect(u[1]).toBe(step.body);
      expect(u[2]).toBe(step.bodyNotDriving);
      expect(u[5]).toBe(BEFORE[step.id].body);
      expect(u[6]).toBe(BEFORE[step.id].bodyNotDriving);
    }
  });
  test("copy only: never touches subject, on/off, delays, order, skip flags or other tables; not a migration", () => {
    const writes = SQL.split("\n").filter((l) => !l.startsWith("--")).join("\n");
    expect(writes).not.toMatch(/subject\s*=|is_active\s*=|delay_minutes\s*=|step_order\s*=|skip_when_profile_complete\s*=|automation_workflows|DELETE|DROP|INSERT/i);
    expect(SQL.startsWith("-- PREPARED, NOT RUN. Needs Dolmar's approval.")).toBe(true);
    expect(SQL).toContain("BEGIN;");
    expect(SQL.trim().endsWith("COMMIT;")).toBe(true);
  });
  test("before and after are both written out for review", () => {
    expect((SQL.match(/^-- BEFORE:/gm) ?? []).length).toBe(4);
    expect((SQL.match(/^-- AFTER:/gm) ?? []).length).toBe(4);
    expect((SQL.match(/^-- AFTER \(not driving yet\):/gm) ?? []).length).toBe(4);
  });
});

describe("staff wording", () => {
  test("the skip option describes Step 2, not license/insurance/address", () => {
    const p = readFileSync("src/components/admin/AutomationsPanel.tsx", "utf8");
    expect(p).not.toContain("finished their license, insurance and address");
    expect(p).toContain("Applicants who already finished Step 2 don't get this message.");
  });
});

describe("proposed SQL runs (in-memory Postgres)", () => {
  test("updates exactly the unedited changed steps; step 3, an edited step and a re-run are no-ops", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = new PGlite();
    await pg.exec(`CREATE TABLE automation_steps (id uuid primary key, workflow_id uuid, step_order int, channel text, delay_minutes int,
      is_active boolean default true, skip_when_profile_complete boolean, subject text, body text, body_not_driving text);`);
    for (const s of COPY) {
      const b = BEFORE[s.id];
      await pg.query(`INSERT INTO automation_steps VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [s.id, WF, s.stepOrder, s.channel, s.delayMinutes, s.stepOrder !== 3, s.stepOrder !== 4, b.subject, s.stepOrder === 5 ? b.body + " (edited)" : b.body, b.bodyNotDriving]);
    }
    await pg.exec(SQL);
    const rows = (await pg.query<any>(`SELECT id, step_order, subject, body, body_not_driving, is_active FROM automation_steps ORDER BY step_order`)).rows;
    for (const r of rows.filter((x) => [1, 2, 4].includes(x.step_order))) {
      const c = COPY.find((s) => s.id === r.id)!;
      expect([r.body, r.body_not_driving, r.subject]).toEqual([c.body, c.bodyNotDriving, c.subject]);
    }
    const s3 = rows.find((r) => r.step_order === 3);
    expect([s3.body, s3.is_active]).toEqual([BEFORE[s3.id].body, false]);
    const s5 = rows.find((r) => r.step_order === 5);
    expect(s5.body).toBe(BEFORE[s5.id].body + " (edited)"); // guarded
    expect(s5.body_not_driving).toBe(BEFORE[s5.id].bodyNotDriving);
    await pg.exec(SQL); // idempotent
    expect((await pg.query<any>(`SELECT body FROM automation_steps WHERE step_order = 2`)).rows[0].body).toBe(COPY[1].body);
  });
});
