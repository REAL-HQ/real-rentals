// Phase 9 dry run. Reads proposed/deals-migration-v1.input.json (a read-only look at the live data, no contact details),
// writes proposed/deals-migration-v1.sql, proposed/deals-activate-v1.sql and proposed/deals-migration-v1-report.md.
// It never connects to a database and never applies anything.   Run: bun scripts/migrate-deals.ts
import { readFileSync, writeFileSync } from "node:fs";
import { activationSql, buildMigration, migrationReport, type MigrationInput } from "@/lib/deal-migration";
import { checkAgainstSnapshot } from "./deal-migration-check";

const input = JSON.parse(readFileSync("proposed/deals-migration-v1.input.json", "utf8")) as MigrationInput;
const result = buildMigration(input);
const checks = checkAgainstSnapshot(result);
writeFileSync("proposed/deals-migration-v1.sql", result.sql);
writeFileSync("proposed/deals-activate-v1.sql", activationSql());
writeFileSync("proposed/deals-migration-v1-report.md", migrationReport(input, result, checks));
console.log("deals proposed: " + result.deals.length + ", skipped: " + result.skipped.length + ". Nothing was applied.");
