/**
 * An approved applicant waits without an account invitation until Reserved.
 * Confirmed pickup provisioning and activation share one idempotent path,
 * identity conflicts refuse access, and there is a way back in when a
 * password is lost.
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let fail = 0;
const ok = (cond, label) => {
  if (!cond) fail++;
  console.log(`  ${cond ? "ok  " : "FAIL"} ${label}`);
};
const read = (p) => readFileSync(p, "utf8");
/**
 * Prose that names a banned string in order to ban it is not an occurrence of
 * it. These checks are about what renders, so comments come out first.
 */
const code = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ACCOUNT = "src/lib/driver-account.server.ts";
const APPS = "src/lib/applications.functions.ts";
const RENTALS = "src/lib/rentals.functions.ts";
const RESERVATIONS = "src/lib/reservations.functions.ts";
const PORTAL = "src/routes/portal.tsx";
const LOGIN = "src/routes/login.tsx";
const SETPW = "src/routes/set-password.tsx";
const ADMIN = "src/routes/admin.tsx";
const EMAIL = "src/lib/email.server.ts";

const account = read(ACCOUNT);
const apps = read(APPS);
const rentals = read(RENTALS);
const reservations = read(RESERVATIONS);
const portal = read(PORTAL);
const login = read(LOGIN);
const setpw = read(SETPW);
const admin = read(ADMIN);
const email = read(EMAIL);

/* ------------------------------------------------- one provisioning path -- */
console.log("\none way to get a login");

ok(existsSync(ACCOUNT), "the shared provisioning module exists");
ok(
  /export async function provisionDriverAccount/.test(account),
  "it exports provisionDriverAccount",
);
ok(
  /\.from\("user_roles"\)[\s\S]{0,80}role: "driver"/.test(account),
  "it grants the driver role",
);
ok(
  /\.from\("applications"\)[\s\S]{0,80}update\(\{ user_id: userId \}\)/.test(account),
  "it links the application to the account — every driver read resolves through this",
);
ok(
  /duplicate key/.test(account),
  "a repeated role grant is tolerated, so the function is safe to call twice",
);
// Match the import, not the identifier: a local stub of the same name would
// satisfy a name check while quietly provisioning nobody.
const IMPORTS_PROVISIONER =
  /const \{ provisionDriverAccount \} = await import\("@\/lib\/driver-account\.server"\)/;
ok(!IMPORTS_PROVISIONER.test(apps), "approval does not provision or invite");
ok(IMPORTS_PROVISIONER.test(reservations), "Reserved imports and calls the real provisioner");
ok(
  IMPORTS_PROVISIONER.test(rentals),
  "activation does too, as the repair path for older approvals",
);
// There must be exactly one implementation.
ok(
  !/async function ensureDriverAccount/.test(rentals),
  "activation no longer carries its own copy of the logic",
);
ok(
  !/auth\.admin\.createUser/.test(rentals) && !/auth\.admin\.createUser/.test(apps),
  "neither caller creates auth users directly",
);

/* ------------------------------------------- login waits for Reserved ---- */
console.log("\napproval and signing never send account login details");

const approveBody = apps.slice(
  apps.indexOf("export const approveApplication"),
  apps.indexOf("export const", apps.indexOf("export const approveApplication") + 10),
);
ok(approveBody.length > 500, "found the approveApplication handler");
ok(!/provisionDriverAccount|sendPortalInviteEmail/.test(approveBody), "approval neither provisions nor emails a login");
ok(/portalAccount = "deferred"/.test(approveBody), "approval explicitly defers account delivery to Reserved");
ok(/newlyApproved[\s\S]*sendApprovalConfirmationEmail/.test(approveBody), "approval sends its separate confirmation only on a new approval");
ok(/idempotencyKey: `approval-confirmation-\$\{args\.applicationId\}`/.test(email), "the approval confirmation has a stable per-application idempotency key");
ok(/if \(data\.sendAgreement !== true\)/.test(approveBody) && !/data\.sendAgreement !== false/.test(approveBody), "approval never sends an agreement unless explicitly requested");
// t466u: Reserved confirms the pickup but never sends login details. The one
// login email is the Driver Portal welcome, after the pickup payment.
const pickupBooked = email.slice(email.indexOf("export async function sendPickupBookedEmail"), email.indexOf("export async function sendPortalWelcomeEmail"));
ok(pickupBooked.length > 100 && /pickupLocation/.test(pickupBooked), "the Reserved email confirms pickup details");
ok(!/set-password|setPasswordUrl|\/login/.test(pickupBooked.slice(0, pickupBooked.indexOf('"Welcome To Your Driver Portal."') > 0 ? pickupBooked.indexOf('"Welcome To Your Driver Portal."') : undefined)), "the Reserved email carries no login");
ok(/sendPickupBookedEmail/.test(reservations) && !/sendPortalInviteEmail|provisionDriverAccount\([^)]*\)[\s\S]{0,200}inviteUrl/.test(reservations), "Reserved sends the pickup email, not a login");
ok(/export async function sendPortalWelcomeEmail/.test(email) && /idempotencyKey: `portal-welcome-\$\{args\.applicationId\}`/.test(email), "the one welcome email has a per-application idempotency key");
const agreements = read("src/lib/agreements.functions.ts");
const signAt = agreements.indexOf("export const signAgreement");
const signBody = agreements.slice(signAt, agreements.indexOf("export const", signAt + 10));
ok(
  signBody.indexOf('result === "already_signed"') < signBody.indexOf("sendSignedEmails"),
  "a repeat signature returns before another login or payment email",
);
ok(!/provisionDriverAccount|sendPortalInviteEmail/.test(agreements), "agreement signing never provisions or emails a login");
ok(
  /recoveryUrlFromGenerateLink/.test(account) && /publicAppUrl\("\/set-password"\)/.test(account) && /auth\/confirm/.test(read("src/lib/public-app-url.ts")),
  "the recovery link opens /set-password",
);

/* ---------------------------------- identity linking is never silent ----- */
console.log("\nan application is never handed to a different identity");

// Found in review: provisioning resolved an identity from the application's
// email and wrote applications.user_id unconditionally. Change the email and
// re-approve, and the original driver lost their documents, agreement and
// payments to whatever account the new address resolved to — and if that
// address had no account, one was created and sent a set-password email for
// an application that person never filed.
ok(
  /\.select\("user_id"\)[\s\S]{0,120}\.eq\("id", args\.applicationId\)/.test(account),
  "the current owner is read before anything is created",
);
ok(
  account.indexOf('.select("user_id")') < account.indexOf("ensureAuthUser(admin"),
  "and read BEFORE the auth user is found or created, so a conflict creates nothing",
);
ok(
  /if \(ownerEmail && ownerEmail !== target\)[\s\S]{0,260}return \{[\s\S]{0,120}conflict: true/.test(account),
  "a mismatch returns a conflict instead of relinking",
);
ok(
  /conflict: true[\s\S]{0,80}inviteUrl: null/.test(account),
  "and mints no set-password link for the new address",
);
ok(
  /if \(account\.conflict\) throw new Error/.test(reservations),
  "Reserved refuses a conflicting identity instead of linking the reservation",
);
ok(
  /code: "account_conflict"/.test(rentals) && !/overrideBlockers[\s\S]{0,200}account_conflict/.test(rentals),
  "activation returns account_conflict directly, outside the overridable path",
);

// Anyone can register an account for any address through the public sign-up
// forms. Adopting one on trust hands the applicant's documents, agreement and
// vehicle to whoever got there first.
//
// The one account that may be adopted without already owning an application
// is one passwordless sign-in has flagged portal_verified: that flag is set
// only after the code or link proves control of the inbox, so it is the same
// person rather than whoever registered the address first. An unverified
// pre-existing account is still a conflict, and the check has to name that
// flag — `verified` alone would let a hardcoded true through.
ok(
  /portal_verified/.test(account) &&
    /if \(!created && !ownerId && !verified\)[\s\S]{0,700}conflict: true/.test(account),
  "an unverified pre-existing account with no application of its own is not adopted",
);
ok(
  /\.eq\("user_id", userId\)[\s\S]{0,60}\.limit\(1\)/.test(account),
  "adoption requires that account to already own an application",
);

// Reporting success for a login that cannot open the portal sends somebody a
// set-password email for a dead end.
ok(
  /throw new Error\(`Driver role could not be granted/.test(account),
  "a failed role grant fails the call instead of logging and returning success",
);
ok(
  /throw new Error\(`Application could not be linked/.test(account),
  "so does a failed application link",
);

// The driver-editable half of the same hole.
const portalFnsSrc = read("src/lib/portal.functions.ts");
const updateBody = portalFnsSrc.slice(
  portalFnsSrc.indexOf("export const updateDriverProfile"),
  portalFnsSrc.indexOf("export const", portalFnsSrc.indexOf("export const updateDriverProfile") + 10),
);
ok(updateBody.length > 400, "found updateDriverProfile");
ok(
  !/out\.email\s*=/.test(updateBody),
  "a driver cannot change the email their account identity resolves from",
);
ok(
  !/email\?: string;/.test(updateBody),
  "the field is not even accepted, so a crafted request cannot set it",
);

/* ------------------------------- the profile write must actually write --- */
console.log("\nSettings saves what it says it saved");

// public.applications has exactly one UPDATE policy and it is is_staff(), so
// this statement through the caller's own session matched zero rows, returned
// no error, and the UI reported success.
ok(
  /supabaseAdmin[\s\S]{0,200}\.from\("applications"\)[\s\S]{0,120}\.update\(patch as any\)/.test(updateBody),
  "the update runs with the service role, after ownership is proved through RLS",
);
ok(
  /\.eq\("id", app\.id\)[\s\S]{0,40}\.select\("id"\)/.test(updateBody),
  "scoped to the one application, and the write is read back",
);
ok(
  /if \(!updated \|\| updated\.length === 0\) return \{ error:/.test(updateBody),
  "a write that changed nothing is reported as a failure, not as success",
);
const migrationSql = (function walkSqlFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const f = join(dir, name);
    if (statSync(f).isDirectory()) out.push(...walkSqlFiles(f));
    else if (/\.sql$/.test(name)) out.push(f);
  }
  return out;
})("supabase");
const appUpdatePolicies = migrationSql
  .map(read)
  .filter((sql) => /CREATE POLICY[^;]{0,200}ON public\.applications[\s\S]{0,200}FOR UPDATE/i.test(sql));
ok(
  appUpdatePolicies.every((sql) => !/FOR UPDATE[\s\S]{0,160}user_id = auth\.uid\(\)/i.test(sql)),
  "no self-update policy was added to applications — the allow-list stays in code",
);

/* ------------------------------------- the panel claims only what it knows */
console.log("\nthe pre-rental panel does not invent a status");

ok(
  /applicationStatus/.test(portalFnsSrc),
  "the dashboard returns the application status",
);
ok(
  /const approved = status === "approved" \|\| status === "active"/.test(portal),
  "the panel decides from that status, not from the absence of a rental",
);
ok(
  /\{approved \? "You're Approved" : "Your Application"\}/.test(portal),
  "a rejected or finished applicant is not told they are approved",
);

/* --------------------------------------- nothing driver-facing needs a car */
console.log("\nan approved applicant can use the portal before a vehicle exists");

const portalFns = read("src/lib/portal.functions.ts");
const docFns = read("src/lib/documents.functions.ts");
for (const [label, src, fn] of [
  ["getMyVault", docFns, "getMyVault"],
  ["updateDriverProfile", portalFns, "updateDriverProfile"],
  ["getDriverProfile", portalFns, "getDriverProfile"],
  ["getDriverDocuments", portalFns, "getDriverDocuments"],
]) {
  const start = src.indexOf(`export const ${fn}`);
  const body = src.slice(start, src.indexOf("export const", start + 10));
  ok(start !== -1 && !/from\("rentals"\)/.test(body), `${label} does not require a rental`);
}
// The RLS policy that backs all of it scopes by application ownership only.
const policy = readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .map((f) => read(join("supabase/migrations", f)))
  .find((sql) => sql.includes('"Drivers view their own documents"'));
ok(!!policy, "found the drivers-own-documents policy");
ok(
  /a\.user_id = auth\.uid\(\)/.test(policy ?? "") && !/rentals/.test(policy ?? ""),
  "the policy keys on applications.user_id, never on an active rental",
);

/* -------------------------------------------------------- the portal nav -- */
console.log("\nthe portal shows only what is true yet");

ok(
  /const RENTAL_TABS = new Set<Tab>\(\["vehicle", "maintenance"\]\)/.test(portal),
  "the rental-only tabs are named explicitly (Photos is open before pickup for pre-rental pickup photos)",
);
ok(
  /hasRental \|\| !RENTAL_TABS\.has\(t\.id\)/.test(portal),
  "they are filtered out until a rental exists",
);
ok(
  /tabs=\{visibleTabs\}/.test(portal) && !/\{TABS\.map/.test(portal) && !/tabs=\{TABS\}/.test(portal),
  "both the sidebar and the mobile pills use the filtered list",
);
ok(
  /if \(!visibleTabs\.some\(\(t\) => t\.id === tab\)\) setTab\("dashboard"\)/.test(portal),
  "a tab that disappears cannot strand the viewer on it",
);
ok(
  /function PreRentalPanel/.test(portal),
  "the pre-rental dashboard points at the work instead of reporting an absence",
);
ok(
  !/No Active Rental/.test(code(portal)),
  "the old dead-end copy is gone",
);
// Nothing may be claimed about queue position or timing — we do not know it.
ok(
  !/position|queue|estimated|in line|days away/i.test(
    portal.slice(portal.indexOf("function PreRentalPanel"), portal.indexOf("function DashboardView")),
  ),
  "the pre-rental panel promises no timeline it cannot know",
);

/* ------------------------------------------------------- the way back in -- */
console.log("\nlosing a password is recoverable");

ok(existsSync(LOGIN) && existsSync(SETPW), "a driver sign-in page and a set-password page exist");
ok(
  /requestPasswordReset/.test(login),
  "the driver page can send a reset link",
);
ok(
  /requestPasswordReset/.test(admin),
  "so can the staff page — it had no recovery either",
);
ok(
  /requestPasswordReset/.test(login) && /requestPasswordReset/.test(admin) &&
    /auth\/confirm/.test(read("src/lib/public-app-url.ts")) &&
    /token_hash/.test(setpw),
  "both send a drivereal.com confirm link that lands on the same set-password page",
);
ok(
  /auth\.updateUser\(\{ password: pw \}\)/.test(setpw),
  "that page actually sets the password",
);
// An account-existence oracle is a way to enumerate who rents from us.
ok(
  /If an account exists for/.test(login) && !/\bif \(error\) return setErr\(error\.message\)[\s\S]{0,80}resetPassword/.test(login),
  "the reset box answers the same way whether or not the address is known",
);
ok(
  /If that address has an account/.test(admin),
  "the staff reset says the same",
);
ok(
  /to="\/login"/.test(portal) && !/to="\/admin"[\s\S]{0,120}Sign In/.test(portal),
  "the portal sends drivers to their own sign-in, not the back office",
);
ok(
  !/Create Account/.test(code(login)) && !/auth\.signUp/.test(code(login)),
  "there is no self-signup — an account comes from being approved",
);

/* --------------------------------------------- session isolation --------- */
console.log("\nnothing cached survives a change of identity");

const isolation = existsSync("src/lib/session-isolation.ts") ? read("src/lib/session-isolation.ts") : "";
const root = read("src/routes/__root.tsx");
ok(isolation.length > 0, "the isolation module exists");
ok(
  /useSessionIsolation\(queryClient\)/.test(root) &&
    /from "@\/lib\/session-isolation"/.test(root),
  "and is wired in at the root, above every route",
);
ok(
  /queryClient\.clear\(\)/.test(isolation),
  "an identity change empties the query cache",
);
ok(
  /previous === undefined \|\| previous === userId/.test(isolation),
  "keyed on the user id, so a token refresh does not throw away a working cache",
);
ok(
  /if \(userId === null\) clearResumeToken\(\)/.test(isolation),
  "the applicant resume token — a bearer credential — is cleared on the way out",
);
ok(
  !/admin-sidebar-collapsed|rr_attribution/.test(isolation),
  "harmless preferences are left alone",
);

/* ------------------------------------- account creation is not public ---- */
console.log("\nno uncontrolled public account creation");

const adminSrc = read("src/routes/admin.tsx");
ok(!/auth\.signUp/.test(adminSrc), "the back-office form offers no Create Account");
ok(/signInWithPassword/.test(adminSrc), "but still signs people in");
ok(/requestPasswordReset/.test(adminSrc), "and still resets passwords");
ok(
  /requestEmailSignup/.test(read("src/routes/invite.tsx")) &&
    !/auth\.signUp/.test(read("src/routes/invite.tsx")),
  "team members still create their account from an invitation, through a drivereal.com confirm email",
);
ok(
  !/requestEmailSignup/.test(read("src/routes/owner.tsx")) &&
    !/auth\.signUp/.test(read("src/routes/owner.tsx")) &&
    /to: "\/login"/.test(read("src/routes/owner.tsx")),
  "partner sign-up is closed until staff approve them; they sign in at /login",
);

console.log(`\n${fail === 0 ? "PASS" : `FAIL — ${fail} assertion(s)`}`);
process.exit(fail === 0 ? 0 : 1);
