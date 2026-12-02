/**
 * No applicant-facing surface may state a trip threshold.
 *
 * 200 completed trips is an internal readiness signal, not a published
 * requirement — REAL RENTALS may be flexible on it, and an applicant should
 * never read that a specific number decides whether they qualify or how
 * quickly they get called. The submission gate that used to say so is gone;
 * this keeps it gone.
 *
 * Deliberately a copy test and not a readiness test: readiness.ts still bands
 * trip volume, still weights it, and must keep doing so. The rule is about
 * what we tell people, not what we measure.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let fail = 0;
const ok = (cond, label) => {
  if (!cond) fail++;
  console.log(`  ${cond ? "ok  " : "FAIL"} ${label}`);
};

/** Everything an applicant or a member of the public can read. */
const PUBLIC_ROOTS = ["src/components/site", "src/components/portal", "src/routes"];
/** Staff-only, and legitimately full of trip counts and thresholds. */
const STAFF = /^src\/routes\/admin\.tsx$|^src\/components\/admin\//;

function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(tsx?|mdx?)$/.test(name)) out.push(p);
  }
  return out;
}

const files = PUBLIC_ROOTS.flatMap(walk).filter((f) => !STAFF.test(f));

/**
 * Only the rendered words count. A `trips_completed` field name or a comment
 * explaining why the gate went away is not something an applicant reads, and a
 * test that flagged them would be noise nobody keeps passing.
 */
function visibleText(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*\/\/.*$/gm, " ")
    .replace(/\b[a-z_]+_[a-z_]+\b/g, " ");
}

const THRESHOLD = [
  [/\b\d{2,}\s*\+?\s*(completed\s+)?(trips|deliveries)\b/i, "a specific trip count"],
  [
    /\b(minimum|at least|must have|need|require[sd]?)\b[^.]{0,40}\b(trips|deliveries)\b/i,
    "a trip requirement",
  ],
  [
    /\b(trips|deliveries)\b[^.]{0,40}\b(required|minimum|threshold|to qualify)\b/i,
    "a trip threshold",
  ],
  [/\b(priorit|preferred)[a-z]*\b[^.]{0,40}\b(trips|deliveries)\b/i, "trip-based priority"],
  [/\b(trips|deliveries)\b[^.]{0,40}\b(priorit|preferred)/i, "trip-based priority"],
];

console.log("NO TRIP THRESHOLD ON ANY APPLICANT-FACING SURFACE");
const offenders = [];
for (const file of files) {
  const text = visibleText(readFileSync(file, "utf8"));
  for (const [re, what] of THRESHOLD) {
    const m = text.match(re);
    if (m) offenders.push(`${file}: ${what} — ${JSON.stringify(m[0].trim())}`);
  }
}
ok(offenders.length === 0, `${files.length} public files carry no trip threshold`);
for (const o of offenders) console.log(`       ${o}`);

console.log("\nNO JV OR 'NO MANAGEMENT FEE' WORDING ON ANY PUBLIC OR OWNER-FACING SURFACE");
{
  // Our 50% after expenses is our management fee (Dolmar, Dec 1 2026), and the
  // owner program is never called a JV or joint venture in public copy.
  const ownerFiles = [...files, "src/lib/owner-faq.ts"];
  const hits = [];
  for (const file of ownerFiles) {
    const src = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/^\s*\/\/.*$/gm, " ");
    for (const [re, what] of [
      [/\bJV\b/i, "JV"],
      [/joint[\s-]+venture/i, "joint venture"],
      [/no management fees?/i, "no management fee"],
    ]) {
      const m = src.match(re);
      if (m) hits.push(`${file}: ${what} (${JSON.stringify(m[0])})`);
    }
  }
  ok(hits.length === 0, `${ownerFiles.length} public files carry no JV, joint venture, or 'no management fee' wording`);
  for (const h of hits) console.log(`       ${h}`);
}

console.log("\nPUBLIC AND OWNER-FACING COPY SAYS OWNER, NEVER PARTNER OR JV");
{
  // Dolmar, Dec 1 2026: replace "Partner" with "Owner" and drop JV wording, for
  // legal reasons. Ported from PR 662. Only rendered words are checked: string
  // literals and JSX text. Paths (/partners, /partner), identifiers, test ids
  // and query keys stay as they are.
  const STAFF_ONLY = /^src\/routes\/api\//;
  const ownerFiles = [
    ...[...PUBLIC_ROOTS, "src/components/partner"].flatMap(walk).filter((f) => !STAFF.test(f) && !STAFF_ONLY.test(f)),
    "src/lib/owner-faq.ts",
    "src/lib/partner-portal.ts",
    "src/lib/partner-invite.ts",
    "src/lib/login-roles.ts",
  ];
  /** Not about vehicle owners: an emergency contact relationship. */
  const ALLOWED = ["Spouse, Partner, Parent"];
  const WORD = /(?<![\/\w.-])(partners?|partnering|partnership|JV|joint[\s-]+ventures?)(?![\w\-\/])/i;
  const hits = [];
  for (const file of ownerFiles) {
    const src = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
    for (const m of src.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`|>([^<>]+)</g)) {
      let text = m[1] ?? m[2] ?? m[3] ?? m[4];
      text = text.replace(/\{[^{}]*\}/g, " ");
      if (/;|=>|\(\s*\)/.test(text)) continue; // code between tags, not copy
      if (/^[\w\-./:${}?=&@#]*$/.test(text.trim())) continue; // a path, key or identifier
      if (!WORD.test(text) || ALLOWED.some((a) => text.includes(a))) continue;
      hits.push(`${file}: ${JSON.stringify(text.trim().slice(0, 100))}`);
    }
  }
  ok(hits.length === 0, `${ownerFiles.length} public and owner-facing files never say partner or JV`);
  for (const h of hits) console.log(`       ${h}`);
  const nav = readFileSync("src/components/site/Nav.tsx", "utf8");
  ok(nav.includes('{ to: "/partners", label: "Vehicle Owners" }'), "  nav link reads Vehicle Owners and still goes to /partners");
  ok(nav.includes('"Owner Portal"'), "  signed-in owners see Owner Portal");
  ok(readFileSync("src/components/site/Footer.tsx", "utf8").includes("Become An Owner"), "  footer button reads Become An Owner");
  ok(readFileSync("src/routes/partner.tsx", "utf8").includes('{ title: "Owner Portal | REAL RENTALS" }'), "  owner portal title has no em dash");
  ok(readFileSync("src/lib/login-roles.ts", "utf8").includes('{ id: "partner", label: "Owner", href: "/partner" }'), "  Sign In As shows Owner, role id unchanged");
}

console.log("\nTHE APPLICANT IS STILL ASKED FOR THEIR TRIP COUNT");
const wizard = readFileSync("src/components/site/ApplicationWizard.tsx", "utf8");
ok(/How Many Trips Have You Completed/i.test(wizard), "the question is still there");
ok(/Leave blank if you're not sure/i.test(wizard), "  and answering is optional");
ok(!/canNext[^;]*trips/s.test(wizard), "  and no Next/Submit button depends on it");

console.log("\nTRIP VOLUME IS STILL AN INTERNAL READINESS FACTOR");
const readiness = readFileSync("src/lib/readiness.ts", "utf8");
ok(/key:\s*"trip_volume"/.test(readiness), "the factor still exists");
ok(
  /n >= 1000 \? 1 : n >= 500 \? 0\.8 : n >= 200 \? 0\.6 : n >= 50 \? 0\.3 : 0/.test(readiness),
  "  with its approved bands unchanged",
);

console.log("\nTHE AI SECOND OPINION CARRIES NO ELIGIBILITY CLIFF");
const scoring = readFileSync("src/lib/scoring.functions.ts", "utf8");
const rubric = scoring.slice(
  scoring.indexOf("const rubric ="),
  scoring.indexOf("`;", scoring.indexOf("const rubric =")),
);
ok(!/<\s*200\s*=\s*0/.test(rubric), "no '<200 = 0' cliff in the rubric");
ok(/not provided = 0/.test(rubric), "  a missing answer scores as absent");
ok(
  /Do NOT state or imply any eligibility threshold/.test(rubric),
  "  and the model is told not to write a threshold into its summary",
);
ok(/You are NOT deciding anything/.test(rubric), "  nor to decide anything");

console.log("\nEVERY WRITE TO ai_summary / ai_flags GOES THROUGH THE GUARD");
{
  // Source-level, because a runtime test cannot enumerate write paths. The
  // database backs this up: authenticated holds no UPDATE privilege on these
  // columns at all (20260927010000_ai_columns_service_role_only.sql).
  const writes = [];
  // The generated schema file declares these columns as types; it contains no
  // executable code and cannot write anything.
  const GENERATED = "src/integrations/supabase/types.ts";
  for (const file of walk("src").filter((f) => f !== GENERATED)) {
    const src = readFileSync(file, "utf8");
    src.split("\n").forEach((line, i) => {
      if (/^\s*ai_(summary|flags)\s*:/.test(line))
        writes.push({ file, line: i + 1, text: line.trim() });
    });
  }
  const outside = writes.filter((w) => w.file !== "src/lib/scoring.functions.ts");
  ok(
    outside.length === 0,
    `no ai_summary/ai_flags write outside scoring.functions.ts (found ${outside.length})`,
  );
  for (const w of outside) console.log(`       ${w.file}:${w.line} ${w.text}`);

  const scoring = readFileSync("src/lib/scoring.functions.ts", "utf8");
  ok(/sanitizeAssessment\(/.test(scoring), "the scorer calls the guard");
  // The only persisted write of a non-null summary must come from the guarded
  // result object, never from the raw parse.
  ok(!/ai_summary:\s*(rawSummary|parsed)/.test(scoring), "no raw model text is persisted");
  ok(!/ai_flags:\s*(rawFlags|parsed)/.test(scoring), "no raw model flags are persisted");
  ok(
    /ai_summary:\s*(result\.summary|null)/.test(scoring),
    "ai_summary is written from the guarded result, or nulled",
  );
  ok(
    /ai_flags:\s*(result\.flags|null|\[\])/.test(scoring),
    "ai_flags is written from the guarded result, or emptied",
  );
}

console.log("\nGUARD DIAGNOSTICS NEVER REACH THE DATABASE OR THE LOG VERBATIM");
{
  const scoring = readFileSync("src/lib/scoring.functions.ts", "utf8");
  ok(
    !/ai_removed|removed:\s*result\.removed/.test(scoring),
    "removals are not persisted on the row",
  );
  ok(/removals: result\.removed/.test(scoring), "  they are logged as structured diagnostics");
  const guard = readFileSync("src/lib/assessment-guard.ts", "utf8");
  // A Removal may carry field/reason/rule/index/length and nothing textual.
  const removalType = guard.slice(
    guard.indexOf("export type Removal"),
    guard.indexOf("export type SanitizedAssessment"),
  );
  ok(
    !/:\s*string(?!\s*\|)/.test(removalType.replace(/"[^"]*"/g, "")),
    "the Removal type carries no free-text field",
  );
}

console.log("\nNO MINIMUM-RENTAL LANGUAGE ON ANY APPLICANT SURFACE");
{
  /*
   * These rentals normally run a month or more, and the duration options say
   * so by what they offer. That is a business shape, not a qualification
   * rule: somebody who needs three weeks still applies, and the team decides.
   * So the wording must never appear on a screen an applicant sees.
   */
  const PHRASES = [
    /minimum month/i,
    /\b(1|one) month minimum\b/i,
    /minimum rental/i,
    /at least (1|one) month/i,
    /must rent for/i,
    /minimum of (1|one) month/i,
  ];
  const offenders = [];
  for (const file of walk("src")) {
    if (/\/components\/admin\//.test(file) || /\/routes\/admin/.test(file)) continue;
    // Owner Agreement legal text (t956u) says owners get "no fixed or minimum monthly payment"; not renter copy.
    if (/owner-agreement-v1\.ts$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const re of PHRASES) {
      const m = text.match(re);
      if (m) offenders.push(`${file}: ${m[0]}`);
    }
  }
  ok(offenders.length === 0, `no minimum-rental wording (${offenders.length} found)`);
  for (const o of offenders) console.log(`       ${o}`);

  // And the options themselves are the month scale, with no old value left.
  const wiz = readFileSync("src/components/site/ApplicationWizard.tsx", "utf8");
  const opts = wiz.slice(wiz.indexOf("DURATION_OPTS"), wiz.indexOf("DURATION_OPTS") + 800);
  for (const label of ["1 Month", "2 Months", "3 Months", "4+ Months", "Not Sure Yet"]) {
    ok(opts.includes(label), `applicant is offered: ${label}`);
  }
  for (const gone of ["1–2 Weeks", "3–4 Weeks", "2+ Months", "Ongoing"]) {
    ok(!opts.includes(gone), `  withdrawn from the form: ${gone}`);
  }
}

console.log(fail ? `\n${fail} FAILURE(S)` : "\nall assertions passed");
process.exit(fail ? 1 : 0);
