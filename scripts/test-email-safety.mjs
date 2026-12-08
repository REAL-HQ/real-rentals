// Import this FIRST in any test that can reach the email code:
//   import "./test-email-safety.mjs";
// 1. Marks the run as a test, so sendEmail's guard (src/lib/email-test-guard.ts)
//    skips every send before any database write or provider call.
// 2. Puts a tripwire on fetch: a request to the email provider from a test
//    throws and fails the run, loudly, instead of sending.
// It never sets ALLOW_TEST_EMAIL_SEND. A test that needs the real templates to
// run against its own fake provider sets that itself, after replacing fetch.
process.env.NODE_ENV ??= "test";

const EMAIL_PROVIDER = /(^|\/\/|\.)api\.resend\.com/i;

if (!globalThis.fetch?.__liveEmailTripwire) {
  const realFetch = globalThis.fetch;
  const tripwire = function liveEmailTripwire(input, init) {
    const url = String(input && typeof input === "object" && "url" in input ? input.url : input);
    if (EMAIL_PROVIDER.test(url)) {
      process.exitCode = 1;
      const error = new Error("LIVE EMAIL BLOCKED: a test tried to reach the email provider. Inject a no-op sender instead.");
      console.error(error.stack);
      throw error;
    }
    return realFetch.call(globalThis, input, init);
  };
  tripwire.__liveEmailTripwire = true;
  globalThis.fetch = tripwire;
}
