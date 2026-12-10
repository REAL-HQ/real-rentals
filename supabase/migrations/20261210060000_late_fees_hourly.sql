-- Late fees run hourly instead of once a day at 6:30 AM ET (Dolmar t1050u, Dec 10 2026).
-- The new Eastern day's fee then lands just after midnight, not six hours later.
-- Safe to run every hour: the sweep (src/lib/late-fees.server.ts) computes the total that
-- should be owed and adds only the difference, and records late_fee_applied_through, so a repeat
-- run in the same Eastern day adds nothing. The command and its token are unchanged.
DO $$
DECLARE jid bigint;
BEGIN
  SELECT jobid INTO jid FROM cron.job WHERE jobname = 'late-fees-daily';
  IF jid IS NOT NULL THEN PERFORM cron.alter_job(jid, schedule := '10 * * * *'); END IF;
END $$;
