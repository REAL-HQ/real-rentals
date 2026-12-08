// Stops automated tests and reserved test addresses from ever reaching the
// email provider or the email_deliveries log. Pure: no database, no network,
// no imports, so sendEmail can call it before anything else and any module
// (or test) can import it without pulling in the email code.

/** Reserved for documentation and testing (RFC 2606 / RFC 6761). Mail to them can never be delivered. */
const RESERVED_HOSTS = ["example.com", "example.net", "example.org"];
const RESERVED_TLDS = ["invalid", "test", "example", "localhost"];

/** "Name <a@b.com>" and "a@b.com" both give "b.com"; no "@" gives "". */
function domainOf(addr: string): string {
  const raw = String(addr ?? "").trim().toLowerCase();
  const inner = /<([^<>]*)>\s*$/.exec(raw)?.[1] ?? raw;
  const at = inner.lastIndexOf("@");
  if (at < 0) return "";
  return inner.slice(at + 1).trim().replace(/\.+$/, "");
}

export function isReservedEmailDomain(addr: string): boolean {
  const domain = domainOf(addr);
  if (!domain) return false;
  if (domain === "localhost") return true;
  if (RESERVED_HOSTS.some((host) => domain === host || domain.endsWith(`.${host}`))) return true;
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  return RESERVED_TLDS.includes(tld);
}

export type TestEmailEnv = Record<string, string | undefined>;
export type TestEmailContext = {
  /** The script being run (process.argv[1]). A *.test.* file counts as a test run. */
  script?: string | undefined;
  /** False when global fetch is still the real network fetch. Tests may only opt back in against a fake. */
  fetchIsStub?: boolean | undefined;
};

/** True inside a test runner: bun test, vitest, node --test, or a *.test.* script run directly. */
export function isTestRun(env: TestEmailEnv, script?: string): boolean {
  if (env["NODE_ENV"] === "test") return true;
  if (env["BUN_TEST"] || env["VITEST"] || env["NODE_TEST_CONTEXT"]) return true;
  return !!script && /\.test\.[cm]?[jt]sx?$/.test(script);
}

/**
 * Whether a send must be skipped before anything is written or sent.
 * - In a test run: always, unless ALLOW_TEST_EMAIL_SEND is exactly "1" AND
 *   fetch has been replaced by a fake (a test can never opt in to the real network).
 * - Outside a test run: only when a recipient (To or Cc) is a reserved test address.
 */
export function shouldSkipTestEmail(recipients: readonly string[], env: TestEmailEnv, context: TestEmailContext = {}): boolean {
  if (isTestRun(env, context.script)) {
    const allowed = env["ALLOW_TEST_EMAIL_SEND"] === "1" && context.fetchIsStub !== false;
    return !allowed;
  }
  return recipients.some(isReservedEmailDomain);
}

/** True when global fetch is a test fake: not the built-in fetch and not the test tripwire. */
export function fetchIsStubbed(): boolean {
  const f = (globalThis as { fetch?: unknown }).fetch;
  if (typeof f !== "function") return false;
  if ((f as { __liveEmailTripwire?: boolean }).__liveEmailTripwire) return false;
  try {
    return !/\[native code\]/.test(Function.prototype.toString.call(f));
  } catch {
    return false;
  }
}

export const TEST_EMAIL_SKIPPED_ERROR = "Skipped: test or reserved address. Nothing was sent.";

/**
 * Test-only recorder. When a send is skipped by the guard and a test has set a
 * sink, the sink receives the arguments instead (so a spy can record the call).
 * It is consulted ONLY on a skipped send, so it can never replace a real send.
 */
export type TestEmailSink = (args: any) => Promise<any>;
let sink: TestEmailSink | null = null;
export function setTestEmailSink(next: TestEmailSink | null): TestEmailSink | null {
  const previous = sink;
  sink = next;
  return previous;
}
export function testEmailSink(): TestEmailSink | null {
  return sink;
}
